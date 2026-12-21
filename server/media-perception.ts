import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readProjectMedia } from './project-executor.ts';
import { ensureVideoToolchain } from './video-toolchain.ts';

export type PerceptionPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mimeType: string; data: string; timestampMs?: number }
  | { kind: 'audio'; mimeType: string; data: string };


const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif',
};
const AUDIO_TYPES: Record<string, string> = {
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
};

async function runFfmpeg(args: string[], timeoutMs = 90_000): Promise<void> {
  const tools = await ensureVideoToolchain();
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ffmpeg, args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Video frame extraction timed out.')); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); reject(new Error('Agentic could not start its managed FFmpeg binary: ' + error.message + '. Re-run npm install to repair the video tools.')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('FFmpeg video extraction failed (' + code + '): ' + stderr.slice(-1200)));
    });
  });
}

/** Run FFprobe and return the input's media duration in seconds. */
async function probeVideoDuration(inputPath: string): Promise<number> {
  const tools = await ensureVideoToolchain();
  return new Promise((resolve, reject) => {
    const child = spawn(tools.ffprobe, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      inputPath,
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Video metadata probing timed out.')); }, 30_000);
    child.stdout?.on('data', chunk => { stdout = (stdout + String(chunk)).slice(0, 2000); });
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-2000); });
    child.on('error', error => {
      clearTimeout(timer);
      reject(new Error('Agentic could not start its managed FFprobe binary: ' + error.message + '. Re-run npm install to repair the video tools.'));
    });
    child.on('close', code => {
      clearTimeout(timer);
      const duration = Number(stdout.trim());
      if (code === 0 && Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error('Could not determine video duration with FFprobe. ' + stderr.slice(-700)));
    });
  });
}

export function buildVideoFrameTimestamps(durationSeconds: number, maxFrames = 12, intervalSeconds = 5): number[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];
  const boundedMax = Math.max(1, Math.min(12, Math.floor(maxFrames) || 12));
  const boundedInterval = Math.max(1, intervalSeconds);
  const count = Math.max(1, Math.min(boundedMax, Math.ceil(durationSeconds / boundedInterval)));
  return Array.from({ length: count }, (_, index) => Math.round((durationSeconds * index / count) * 1000));
}

async function prepareVideoAtPath(inputPath: string, label: string): Promise<{ path: string; mediaType: string; parts: PerceptionPart[]; note: string; durationSeconds: number }> {
  const stat = await fs.stat(inputPath);
  if (!stat.isFile() || stat.size <= 0) throw new Error('The video file is empty or invalid.');
  if (stat.size > 160 * 1024 * 1024) throw new Error('Video exceeds the 160 MB processing limit.');

  const durationSeconds = await probeVideoDuration(inputPath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-video-'));
  try {
    const frameTimestamps = buildVideoFrameTimestamps(durationSeconds);
    const frameCount = frameTimestamps.length;
    const pattern = path.join(tempDir, 'frame-%03d.jpg');
    const fps = frameCount + '/' + durationSeconds.toFixed(3);
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-i', inputPath,
      '-vf', 'fps=' + fps + ',scale=1280:-2:force_original_aspect_ratio=decrease',
      '-frames:v', String(frameCount), '-q:v', '3', pattern,
    ]);
    const frames = (await fs.readdir(tempDir)).filter(name => /^frame-\d{3}\.jpg$/.test(name)).sort();
    if (!frames.length) throw new Error('No video frames could be extracted.');

    const parts: PerceptionPart[] = [];
    for (let i = 0; i < frames.length; i++) {
      const data = await fs.readFile(path.join(tempDir, frames[i]));
      parts.push({
        kind: 'image',
        mimeType: 'image/jpeg',
        data: data.toString('base64'),
        timestampMs: frameTimestamps[i] ?? 0,
      });
    }

    // Extract up to twenty minutes of compressed mono audio for provider-neutral transcription.
    let includesAudio = false;
    let audioLimited = false;
    const audioPath = path.join(tempDir, 'audio.mp3');
    try {
      await runFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-i', inputPath,
        '-vn', '-ac', '1', '-ar', '16000', '-t', '1200',
        '-codec:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', audioPath,
      ], 120_000);
      const audio = await fs.readFile(audioPath);
      if (audio.length > 8 * 1024 * 1024) throw new Error('Extracted audio exceeds the 8 MB transcription limit.');
      if (audio.length > 0) {
        parts.push({ kind: 'audio', mimeType: 'audio/mpeg', data: audio.toString('base64') });
        includesAudio = true;
        audioLimited = durationSeconds > 1200;
      }
    } catch (error) {
      if (error instanceof Error && /exceeds the 8 MB/.test(error.message)) throw error;
      // Silent videos remain valid visual-inspection inputs.
    }

    const sampling = frames.length === 1
      ? 'One representative frame was sampled.'
      : frames.length + ' frames were sampled across the full video duration at approximately even intervals.';
    const audioNote = includesAudio
      ? audioLimited
        ? 'Mono audio was extracted for the first twenty minutes only.'
        : 'Mono audio was extracted for transcription.'
      : 'No usable audio stream was extracted.';
    return {
      path: label,
      mediaType: 'video',
      parts,
      durationSeconds,
      note: sampling + ' ' + audioNote + ' Frame timestamps are approximate.',
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Process a downloaded video file using the same FFmpeg pipeline as local media. */
export async function prepareVideoFile(inputPath: string, label = path.basename(inputPath)) {
  return prepareVideoAtPath(inputPath, label);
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
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-video-source-'));
    try {
      const inputPath = path.join(tempDir, 'source' + ext);
      await fs.writeFile(inputPath, file.data, { flag: 'wx' });
      const prepared = await prepareVideoAtPath(inputPath, relativePath);
      return { path: prepared.path, mediaType: prepared.mediaType, parts: prepared.parts, note: prepared.note };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  throw new Error('Unsupported media type. Supported: PNG/JPEG/WebP/GIF images, WAV/MP3/M4A/AAC/OGG/FLAC audio, and MP4/MOV/MKV/WebM/AVI/M4V video.');
}
