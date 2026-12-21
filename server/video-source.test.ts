import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSupportedVideoSourceUrl } from './video-source.ts';

test('accepts supported video platform URL hosts and canonicalizes fragments', () => {
  const urls = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ#comments',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://vimeo.com/123456789',
    'https://www.dailymotion.com/video/x123',
    'https://www.twitch.tv/videos/123',
    'https://www.tiktok.com/@creator/video/123456789',
    'https://www.instagram.com/reel/ABC123/',
    'https://www.facebook.com/watch/?v=123',
    'https://x.com/user/status/123',
    'https://www.reddit.com/r/videos/comments/abc/example',
    'https://streamable.com/abc123',
    'https://www.bilibili.com/video/BV123',
  ];
  for (const url of urls) {
    assert.ok(normalizeSupportedVideoSourceUrl(url).startsWith('https://'));
  }
  assert.equal(
    normalizeSupportedVideoSourceUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ#comments'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  );
});

test('rejects non-HTTPS, credentialed, custom-port and lookalike hosts', () => {
  assert.throws(() => normalizeSupportedVideoSourceUrl('http://youtube.com/watch?v=dQw4w9WgXcQ'), /public HTTPS/);
  assert.throws(() => normalizeSupportedVideoSourceUrl('https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ'), /public HTTPS/);
  assert.throws(() => normalizeSupportedVideoSourceUrl('https://youtube.com:8443/watch?v=dQw4w9WgXcQ'), /public HTTPS/);
  assert.throws(() => normalizeSupportedVideoSourceUrl('https://youtube.com.attacker.example/watch?v=dQw4w9WgXcQ'), /platform is not enabled/);
  assert.throws(() => normalizeSupportedVideoSourceUrl('https://example.com/video.mp4'), /platform is not enabled/);
});
