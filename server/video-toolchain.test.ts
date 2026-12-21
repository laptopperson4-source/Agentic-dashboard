import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveVideoToolPaths } from './video-toolchain.ts';

function validManifest() {
  return {
    schemaVersion: 1,
    platform: process.platform,
    arch: process.arch,
    files: {
      ytDlp: 'yt-dlp' + (process.platform === 'win32' ? '.exe' : ''),
      ffmpeg: path.join('ffmpeg-build', 'bin', 'ffmpeg' + (process.platform === 'win32' ? '.exe' : '')),
      ffprobe: path.join('ffmpeg-build', 'bin', 'ffprobe' + (process.platform === 'win32' ? '.exe' : '')),
    },
  };
}

test('resolves all installed video tools inside the per-user tool directory', () => {
  const root = path.join(osTmpDir(), 'agentic-video-tools');
  const paths = resolveVideoToolPaths(root, validManifest());
  assert.ok(paths);
  assert.equal(paths.ytDlp, path.join(root, validManifest().files.ytDlp));
  assert.equal(paths.ffmpeg, path.join(root, validManifest().files.ffmpeg));
  assert.equal(paths.ffprobe, path.join(root, validManifest().files.ffprobe));
});

test('rejects malformed, mismatched and traversal-bearing tool manifests', () => {
  const root = path.join(osTmpDir(), 'agentic-video-tools');
  assert.equal(resolveVideoToolPaths(root, null), null);
  assert.equal(resolveVideoToolPaths(root, { ...validManifest(), schemaVersion: 2 }), null);
  assert.equal(resolveVideoToolPaths(root, { ...validManifest(), platform: 'another-os' }), null);
  assert.equal(resolveVideoToolPaths(root, {
    ...validManifest(),
    files: { ...validManifest().files, ytDlp: '../outside/yt-dlp' },
  }), null);
  assert.equal(resolveVideoToolPaths(root, {
    ...validManifest(),
    files: { ...validManifest().files, ffmpeg: path.resolve(root, 'outside-ffmpeg') },
  }), null);
  assert.equal(resolveVideoToolPaths(root, {
    ...validManifest(),
    files: { ytDlp: 'yt-dlp', ffmpeg: 'ffmpeg' },
  }), null);
});

function osTmpDir() {
  return process.env.TMPDIR || process.env.TEMP || '/tmp';
}
