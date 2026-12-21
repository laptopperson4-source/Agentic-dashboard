import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readProjectMedia } from './project-executor.ts';

export type PerceptionPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mimeType: string; data: string; timestampMs?: number }
  | { kind: 'audio'; mimeType: string; data: string };


const YOUTUBE_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'www.youtu.be',
]);

/** Accept only standard public YouTube video URL forms; never fetch or download the page here. */
export function normalizeYouTubeVideoUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error('A valid absolute YouTube video URL is required.'); }

  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
      !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error('Video watching currently accepts public HTTPS YouTube video URLs only.');
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let videoId = '';
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = segments[0] ?? '';
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v') ?? '';
  } else if (['shorts', 'embed', 'live'].includes(segments[0] ?? '')) {
    videoId = segments[1] ?? '';
  }

  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    throw new Error('The URL is not a recognized YouTube video, Shorts, live, or embed URL.');
  }
  return 'https://www.youtube.com/watch?v=' + videoId;
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif',
};
const AUDIO_TYPES: Record<string, string> = {
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
};

function runFfmpeg(args: string[], timeoutMs = 90_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Video frame extraction timed out.')); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); reject(new Error('FFmpeg is required for video perception but could not be started: ' + error.message)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('FFmpeg video extraction failed (' + code + '): ' + stderr.slice(-1200)));
    });
  });
}

/** Convert a project media file into bounded provider-neutral perception parts. */
export async function prepareProjectMedia(relativePath: string): Promise<{ path: string; mediaType: string; parts: PerceptionPart[]; note: string }> {
  const ext = path.extname(relativePath).toLowerCase();
  const file = await readProjectMedia(relativePath, 24 * 1024 * 1024);
  if (IMAGE_TYPES[ext]) {
    return { path: relativePath, mediaType: 'image', parts: [{ kind: 'image', mimeType: IMAGE_TYPES[ext], data: file.data.toString('base64') }], note: 'Image supplied at original resolution.' };
  }
  if (AUDIO_TYPES[ext]) {
    return { path: relativePath, mediaType: 'audio', parts: [{ kind: 'audio', mimeType: AUDIO_TYPES[ext], data: file.data.toString('base64') }], note: 'Audio supplied for model-native listening and analysis.' };
  }
  if (['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'].includes(ext)) {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-video-'));
    try {
      const inputPath = path.join(tempDir, 'source' + ext);
      await fs.writeFile(inputPath, file.data, { flag: 'wx' });
      const pattern = path.join(tempDir, 'frame-%03d.jpg');
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', inputPath, '-vf', 'fps=1/5,scale=1280:-2:force_original_aspect_ratio=decrease', '-frames:v', '12', '-q:v', '3', pattern]);
      const frames = (await fs.readdir(tempDir)).filter(name => /^frame-\d{3}\.jpg$/.test(name)).sort();
      if (!frames.length) throw new Error('No video frames could be extracted.');
      const parts: PerceptionPart[] = [];
      for (let i = 0; i < frames.length; i++) {
        const data = await fs.readFile(path.join(tempDir, frames[i]));
        parts.push({ kind: 'image', mimeType: 'image/jpeg', data: data.toString('base64'), timestampMs: i * 5000 });
      }
      // Extract a bounded mono audio track when the video contains audio.
      const audioPath = path.join(tempDir, 'audio.wav');
      try {
        await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-t', '60', '-f', 'wav', audioPath], 90_000);
        const audio = await fs.readFile(audioPath);
        if (audio.length <= 12 * 1024 * 1024) parts.push({ kind: 'audio', mimeType: 'audio/wav', data: audio.toString('base64') });
      } catch {
        // A video without an audio stream remains a valid visual-inspection input.
      }
      const includesAudio = parts.some(part => part.kind === 'audio');
      return { path: relativePath, mediaType: 'video', parts, note: 'Video sampled at five-second intervals; each frame carries its approximate timestamp. Up to 12 frames and up to 60 seconds of mono audio are supplied when present. ' + (includesAudio ? 'The audio track is included for listening and analysis.' : 'No audio track was extracted; visual frames are still available.') };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  throw new Error('Unsupported media type. Supported: PNG/JPEG/WebP/GIF images, WAV/MP3/M4A/AAC/OGG/FLAC audio, and MP4/MOV/MKV/WebM/AVI video.');
}
