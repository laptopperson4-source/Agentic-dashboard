import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { validatePublicWebUrl } from './web.ts';
import { ensureVideoToolchain } from './video-toolchain.ts';

const MAX_VIDEO_DURATION_SECONDS = 20 * 60;
const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
const VIDEO_PLATFORM_DOMAINS = [
  'youtube.com', 'youtu.be',
  'vimeo.com',
  'dailymotion.com', 'dai.ly',
  'twitch.tv',
  'tiktok.com',
  'instagram.com',
  'facebook.com', 'fb.watch',
  'x.com', 'twitter.com',
  'reddit.com',
  'streamable.com',
  'bilibili.com', 'b23.tv',
];

export function normalizeSupportedVideoSourceUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error('A valid absolute video URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('Video sources must use public HTTPS without embedded credentials or custom ports.');
  }
  const host = url.hostname.toLowerCase();
  const supported = VIDEO_PLATFORM_DOMAINS.some(domain => host === domain || host.endsWith('.' + domain));
  if (!supported) throw new Error('This video platform is not enabled yet. Supported sources include YouTube, Vimeo, Dailymotion, Twitch, TikTok, Instagram, Facebook, X, Reddit, Streamable and Bilibili.');
  url.hash = '';
  return url.toString();
}

async function runYtDlp(args: string[], timeoutMs: number, maxStdoutBytes = 1_000_000): Promise<{ stdout: string; stderr: string }> {
  const tools = await ensureVideoToolchain();
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ytDlp, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let outputTooLarge = false;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Video download timed out. Reduce the video length or try again later.'));
    }, timeoutMs);

    child.stdout?.on('data', chunk => {
      stdout += String(chunk);
      if (Buffer.byteLength(stdout, 'utf8') > maxStdoutBytes) {
        outputTooLarge = true;
        child.kill();
      }
    });
    child.stderr?.on('data', chunk => {
      stderr = (stderr + String(chunk)).slice(-5000);
    });
    child.on('error', error => {
      clearTimeout(timer);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new Error('yt-dlp is required for online video perception but was not found on PATH. Install yt-dlp, then restart Agentic.'));
      } else {
        reject(new Error('Could not start yt-dlp: ' + error.message));
      }
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (outputTooLarge) {
        reject(new Error('Video metadata output exceeded the safety limit.'));
      } else if (code !== 0) {
        reject(new Error('yt-dlp could not retrieve this video: ' + (stderr.trim().slice(-1800) || 'extraction failed.')));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

export interface DownloadedVideo {
  url: string;
  title: string;
  durationSeconds: number;
  filePath: string;
  tempDir: string;
}

/**
 * Download one publicly accessible video through yt-dlp.
 * No cookies, login credentials, DRM workarounds, playlists, or config plugins are used.
 */
export async function downloadPublicVideo(rawUrl: string): Promise<DownloadedVideo> {
  const normalizedUrl = normalizeSupportedVideoSourceUrl(rawUrl);
  const checked = await validatePublicWebUrl(normalizedUrl);
  const url = checked.toString();
  const commonArgs = [
    '--ignore-config',
    '--no-plugin-dirs',
    '--js-runtimes', 'node',
    '--no-cache-dir',
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout', '20',
    '--retries', '1',
    '--fragment-retries', '1',
  ];

  const metadataResult = await runYtDlp([
    ...commonArgs,
    '--skip-download',
    '--dump-single-json',
    url,
  ], 45_000);

  let metadata: Record<string, unknown>;
  try {
    metadata = JSON.parse(metadataResult.stdout.trim()) as Record<string, unknown>;
  } catch {
    throw new Error('yt-dlp returned invalid video metadata.');
  }

  const durationSeconds = typeof metadata.duration === 'number' ? metadata.duration : Number.NaN;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error('The video duration is unavailable; live streams and videos without a known duration are not supported.');
  }
  if (durationSeconds > MAX_VIDEO_DURATION_SECONDS) {
    throw new Error('Video is longer than the current 20-minute limit.');
  }
  if (metadata.is_live === true || metadata.live_status === 'is_live') {
    throw new Error('Live streams are not supported. Use a completed video or stream recording.');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-remote-video-'));
  try {
    await runYtDlp([
      ...commonArgs,
      '--match-filters', 'duration <= ' + MAX_VIDEO_DURATION_SECONDS + ' & !is_live',
      '--max-filesize', '150M',
      '--format', 'bv*[height<=720]+ba/b[height<=720]/b',
      '--merge-output-format', 'mp4',
      '--output', path.join(tempDir, 'source.%(ext)s'),
      url,
    ], 5 * 60_000, 64_000);

    const entries = await fs.readdir(tempDir, { withFileTypes: true });
    const files = entries.filter(entry => entry.isFile() && /^source\.(mp4|mkv|webm|mov|m4v)$/i.test(entry.name));
    if (files.length !== 1) {
      throw new Error('yt-dlp did not produce one supported video file. The source may require login, DRM, or an unsupported extractor.');
    }
    const filePath = path.join(tempDir, files[0].name);
    const stat = await fs.stat(filePath);
    if (stat.size <= 0 || stat.size > MAX_VIDEO_BYTES) {
      throw new Error('Downloaded video is empty or exceeds the 150 MB processing limit.');
    }

    return {
      url,
      title: typeof metadata.title === 'string' ? metadata.title.slice(0, 300) : checked.hostname,
      durationSeconds,
      filePath,
      tempDir,
    };
  } catch (error) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

export async function cleanupDownloadedVideo(video: DownloadedVideo): Promise<void> {
  await fs.rm(video.tempDir, { recursive: true, force: true }).catch(() => undefined);
}
