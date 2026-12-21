import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export interface VideoToolPaths {
  ytDlp: string;
  ffmpeg: string;
  ffprobe: string;
}

interface VideoToolManifest {
  schemaVersion: number;
  platform: string;
  arch: string;
  ytDlpVersion: string;
  ffmpegVersion: string;
  files: {
    ytDlp: string;
    ffmpeg: string;
    ffprobe: string;
  };
}

export function getVideoToolInstallDirectory(): string {
  return path.join(os.homedir(), '.agentic', 'tools', 'video', process.platform + '-' + process.arch);
}

const CURRENT_YTDLP_VERSION = '2026.12.12';
const CURRENT_FFMPEG_VERSION: Record<string, string> = {
  'win32-x64': '8.1.2',
  'win32-arm64': '8.1.2 (x64 under Windows emulation)',
  'darwin-x64': '8.1.2',
  'darwin-arm64': '8.1.2',
  'linux-x64': 'n9.1',
  'linux-arm64': 'n9.1',
};

export function resolveVideoToolPaths(root: string, manifest: unknown): VideoToolPaths | null {
  if (!manifest || typeof manifest !== 'object') return null;
  const value = manifest as Partial<VideoToolManifest>;
  if (
    value.schemaVersion !== 2 ||
    value.platform !== process.platform ||
    value.arch !== process.arch ||
    value.ytDlpVersion !== CURRENT_YTDLP_VERSION ||
    value.ffmpegVersion !== CURRENT_FFMPEG_VERSION[process.platform + '-' + process.arch] ||
    !value.files ||
    typeof value.files !== 'object'
  ) return null;

  const base = path.resolve(root);
  const resolveFile = (relative: unknown): string | null => {
    if (typeof relative !== 'string' || !relative.trim() || path.isAbsolute(relative)) return null;
    const resolved = path.resolve(base, relative);
    if (!resolved.startsWith(base + path.sep)) return null;
    return resolved;
  };

  const ytDlp = resolveFile(value.files.ytDlp);
  const ffmpeg = resolveFile(value.files.ffmpeg);
  const ffprobe = resolveFile(value.files.ffprobe);
  return ytDlp && ffmpeg && ffprobe ? { ytDlp, ffmpeg, ffprobe } : null;
}

async function readInstalledVideoToolPaths(): Promise<VideoToolPaths | null> {
  const root = getVideoToolInstallDirectory();
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8')) as unknown;
    const paths = resolveVideoToolPaths(root, manifest);
    if (!paths) return null;
    const stats = await Promise.all([paths.ytDlp, paths.ffmpeg, paths.ffprobe].map(file => fs.stat(file)));
    return stats.every(stat => stat.isFile() && stat.size > 0) ? paths : null;
  } catch {
    return null;
  }
}

function runInstaller(scriptPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, '--force'], {
      shell: false,
      windowsHide: true,
      stdio: 'inherit',
    });
    child.once('error', error => reject(new Error('Could not start the Agentic video-tool installer: ' + error.message)));
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error('The Agentic video-tool installer exited with code ' + String(code) + '.'));
    });
  });
}

let installPromise: Promise<VideoToolPaths> | null = null;

/** Ensure the CLI-managed yt-dlp, FFmpeg and FFprobe binaries are installed for this user. */
export function ensureVideoToolchain(): Promise<VideoToolPaths> {
  if (!installPromise) {
    installPromise = (async () => {
      const existing = await readInstalledVideoToolPaths();
      if (existing) return existing;

      const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
      const installerPath = path.resolve(moduleDirectory, '..', 'scripts', 'install-video-tools.mjs');
      await runInstaller(installerPath);

      const installed = await readInstalledVideoToolPaths();
      if (!installed) {
        throw new Error('The video tools did not install correctly. Run npm install again and check the installer output.');
      }
      return installed;
    })().catch(error => {
      installPromise = null;
      throw error;
    });
  }
  return installPromise;
}
