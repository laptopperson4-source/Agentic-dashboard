#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const YTDLP_VERSION = '2026.12.12';
const FFMPEG_VERSION = '8.1.2 / 9.1';
const MAX_YTDLP_BYTES = 50 * 1024 * 1024;
const MAX_FFMPEG_ARCHIVE_BYTES = 75 * 1024 * 1024;

const YTDLP_ASSETS = {
  'win32-x64': {
    name: 'yt-dlp.exe',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe',
    sha256: '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
  },
  'win32-arm64': {
    name: 'yt-dlp.exe',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_arm64.exe',
    sha256: '3d672ebda85418e572033f6239c9f93f1c93b0db4f85460a84e62333e3e2a229',
  },
  'darwin-x64': {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_macos',
    sha256: '1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619',
  },
  'darwin-arm64': {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_macos',
    sha256: '1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619',
  },
  'linux-x64': {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_linux',
    sha256: '57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a',
  },
  'linux-arm64': {
    name: 'yt-dlp',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_linux_aarch64',
    sha256: '13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a',
  },
};

const FFMPEG_ASSETS = {
  'win32-x64': {
    archive: 'ffmpeg.tar.gz',
    url: 'https://github.com/serversideup/ffmpeg-lgpl-builds/releases/download/v8.1.2-27/ffmpeg-8.1.2-x86_64-pc-windows-msvc.tar.gz',
    sha256: 'fb2de01912edb449a5eba1cc487696c7f71ebb7b325e5c5c69434642ec2ba6b0',
    version: '8.1.2',
  },
  'win32-arm64': {
    archive: 'ffmpeg.tar.gz',
    url: 'https://github.com/serversideup/ffmpeg-lgpl-builds/releases/download/v8.1.2-27/ffmpeg-8.1.2-x86_64-pc-windows-msvc.tar.gz',
    sha256: 'fb2de01912edb449a5eba1cc487696c7f71ebb7b325e5c5c69434642ec2ba6b0',
    version: '8.1.2 (x64 under Windows emulation)',
  },
  'darwin-x64': {
    archive: 'ffmpeg.tar.gz',
    url: 'https://github.com/serversideup/ffmpeg-lgpl-builds/releases/download/v8.1.2-27/ffmpeg-8.1.2-x86_64-apple-darwin.tar.gz',
    sha256: '51ac761dde58a600bb685a5d2510ae38d6ade1f62ef2ef556263c67cb69f2b00',
    version: '8.1.2',
  },
  'darwin-arm64': {
    archive: 'ffmpeg.tar.gz',
    url: 'https://github.com/serversideup/ffmpeg-lgpl-builds/releases/download/v8.1.2-27/ffmpeg-8.1.2-aarch64-apple-darwin.tar.gz',
    sha256: 'ac0babf65798bf681da1dc81c4fe4ae049d0d26e161410174b0e120e3e783332',
    version: '8.1.2',
  },
  'linux-x64': {
    archive: 'ffmpeg.tar.xz',
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-20-12-53/ffmpeg-n9.1-55-g7b14643730-linux64-lgpl-9.1.tar.xz',
    sha256: '55cfe5680ac9c1319e11d7f1023e88fd5e7c8d3dfbcb8e50ea419a7785fe0a31',
    version: 'n9.1',
  },
  'linux-arm64': {
    archive: 'ffmpeg.tar.xz',
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-20-12-53/ffmpeg-n9.1-55-g7b14643730-linuxarm64-lgpl-9.1.tar.xz',
    sha256: 'e74c562b706e12e00b62430942608bd8023e19e631c0b6674ee85e8547d0ffd2',
    version: 'n9.1',
  },
};

const key = process.platform + '-' + process.arch;
const force = process.argv.includes('--force');
const quiet = process.argv.includes('--quiet');
const inCi = /^(1|true)$/i.test(process.env.CI ?? '');

function log(message) {
  if (!quiet) console.log('[Agentic video tools] ' + message);
}

function getInstallDirectory() {
  return path.join(os.homedir(), '.agentic', 'tools', 'video', key);
}

async function fileExists(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

async function isAlreadyInstalled() {
  const root = getInstallDirectory();
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
    const ffmpegAsset = FFMPEG_ASSETS[key];
    if (
      !ffmpegAsset ||
      manifest.schemaVersion !== 2 ||
      manifest.platform !== process.platform ||
      manifest.arch !== process.arch ||
      manifest.ytDlpVersion !== YTDLP_VERSION ||
      manifest.ffmpegVersion !== ffmpegAsset.version
    ) return false;
    const files = manifest.files;
    if (!files || typeof files.ytDlp !== 'string' || typeof files.ffmpeg !== 'string' || typeof files.ffprobe !== 'string') return false;
    const resolve = relative => {
      if (path.isAbsolute(relative)) return null;
      const full = path.resolve(root, relative);
      return full.startsWith(root + path.sep) ? full : null;
    };
    const binaries = [files.ytDlp, files.ffmpeg, files.ffprobe].map(resolve);
    return binaries.every(Boolean) && (await Promise.all(binaries.map(fileExists))).every(Boolean);
  } catch {
    return false;
  }
}

async function downloadVerified(asset, destination, maxBytes) {
  if (!asset.url.startsWith('https://github.com/')) {
    throw new Error('Refusing to download a video tool from an unapproved host.');
  }
  log('Downloading ' + path.basename(destination) + ' ...');
  const response = await fetch(asset.url, {
    headers: { 'User-Agent': 'Agentic-Systems-video-tool-installer/1.0', Accept: 'application/octet-stream' },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error('Download failed with HTTP ' + response.status + ': ' + asset.url);
  const finalUrl = new URL(response.url);
  if (!['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(finalUrl.hostname)) {
    throw new Error('The download redirected to an unapproved host.');
  }
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) throw new Error('The video tool archive exceeds its download-size limit.');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length <= 0 || data.length > maxBytes) throw new Error('The downloaded video tool has an invalid size.');
  const digest = crypto.createHash('sha256').update(data).digest('hex');
  if (digest !== asset.sha256) {
    throw new Error('SHA-256 verification failed for ' + path.basename(destination) + '. No unverified binary was installed.');
  }
  await fs.writeFile(destination, data, { flag: 'wx' });
}

function runCommand(command, args, timeoutMs = 180_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(command + ' timed out while installing or verifying video tools.'));
    }, timeoutMs);
    child.stdout?.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-4000); });
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
    child.once('error', error => {
      clearTimeout(timer);
      reject(new Error('Could not run ' + command + ': ' + error.message + '. This operating system must provide the standard tar utility.'));
    });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(command + ' exited with code ' + String(code) + ': ' + stderr.slice(-1200)));
    });
  });
}

async function findBinary(root, names, depth = 0) {
  if (depth > 8) return null;
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && names.includes(entry.name.toLowerCase())) return path.join(root, entry.name);
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const found = await findBinary(path.join(root, entry.name), names, depth + 1);
    if (found) return found;
  }
  return null;
}

async function verifyExecutable(file, args, label) {
  const result = await runCommand(file, args, 30_000);
  const output = (result.stdout + result.stderr).trim();
  if (!output) throw new Error(label + ' returned no version information.');
}

async function install() {
  const ytDlpAsset = YTDLP_ASSETS[key];
  const ffmpegAsset = FFMPEG_ASSETS[key];
  if (!ytDlpAsset || !ffmpegAsset) {
    throw new Error('Automatic video-tool installation is not yet supported for ' + key + '. Supported targets: Windows x64/ARM64, macOS x64/ARM64, and Linux x64/ARM64.');
  }

  const base = path.dirname(getInstallDirectory());
  await fs.mkdir(base, { recursive: true });
  const stage = await fs.mkdtemp(path.join(base, '.video-stage-'));
  const ytDlpName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const ffmpegExtractDir = path.join(stage, 'ffmpeg-build');
  await fs.mkdir(ffmpegExtractDir, { recursive: true });

  try {
    const ytDlpPath = path.join(stage, ytDlpName);
    const ytDlpDownload = path.join(stage, 'yt-dlp.download');
    await downloadVerified(ytDlpAsset, ytDlpDownload, MAX_YTDLP_BYTES);
    await fs.rename(ytDlpDownload, ytDlpPath);

    const ffmpegArchive = path.join(stage, ffmpegAsset.archive);
    await downloadVerified(ffmpegAsset, ffmpegArchive, MAX_FFMPEG_ARCHIVE_BYTES);
    const extractArgs = ffmpegAsset.archive.endsWith('.xz')
      ? ['-xJf', ffmpegArchive, '-C', ffmpegExtractDir]
      : ['-xzf', ffmpegArchive, '-C', ffmpegExtractDir];
    await runCommand('tar', extractArgs, 180_000);

    const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
    const ffmpegPath = await findBinary(ffmpegExtractDir, [ffmpegName]);
    const ffprobePath = await findBinary(ffmpegExtractDir, [ffprobeName]);
    if (!ffmpegPath || !ffprobePath) {
      throw new Error('The verified FFmpeg archive did not contain both FFmpeg and FFprobe executables.');
    }

    if (process.platform !== 'win32') {
      await fs.chmod(ytDlpPath, 0o755);
      await fs.chmod(ffmpegPath, 0o755);
      await fs.chmod(ffprobePath, 0o755);
    }

    await verifyExecutable(ytDlpPath, ['--version'], 'yt-dlp');
    await verifyExecutable(ffmpegPath, ['-version'], 'FFmpeg');
    await verifyExecutable(ffprobePath, ['-version'], 'FFprobe');

    const manifest = {
      schemaVersion: 2,
      platform: process.platform,
      arch: process.arch,
      ytDlpVersion: YTDLP_VERSION,
      ffmpegVersion: ffmpegAsset.version,
      files: {
        ytDlp: path.relative(stage, ytDlpPath),
        ffmpeg: path.relative(stage, ffmpegPath),
        ffprobe: path.relative(stage, ffprobePath),
      },
      installedAt: new Date().toISOString(),
    };
    await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });

    const destination = getInstallDirectory();
    const previous = destination + '.previous';
    await fs.rm(previous, { recursive: true, force: true });
    try {
      await fs.rename(destination, previous);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    try {
      await fs.rename(stage, destination);
      await fs.rm(previous, { recursive: true, force: true });
    } catch (error) {
      try { await fs.rename(previous, destination); } catch {}
      throw error;
    }

    log('Installed yt-dlp ' + YTDLP_VERSION + ', FFmpeg ' + ffmpegAsset.version + ', and FFprobe for ' + key + '.');
    log('Tools are stored in ' + destination);
    log('No Python, administrator privileges, Homebrew, winget or system PATH changes are required.');
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (inCi && process.env.AGENTIC_FORCE_VIDEO_TOOL_INSTALL !== '1' && !force) {
  log('Skipping binary downloads in CI. Runtime use will install them on demand.');
} else {
  try {
    if (!force && await isAlreadyInstalled()) {
      log('Video tools are already installed.');
    } else {
      await install();
    }
  } catch (error) {
    console.warn('[Agentic video tools] Automatic installation failed: ' + (error instanceof Error ? error.message : String(error)));
    console.warn('[Agentic video tools] Agentic can still start. It will retry automatically when an agent first watches a video.');
    if (force) process.exitCode = 1;
  }
}
