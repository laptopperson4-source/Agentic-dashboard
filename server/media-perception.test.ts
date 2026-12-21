import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeYouTubeVideoUrl } from './media-perception.ts';

test('normalizes public YouTube watch, short-link, Shorts, embed and live URLs', () => {
  const expected = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://youtu.be/dQw4w9WgXcQ?t=12'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/live/dQw4w9WgXcQ'), expected);
});

test('rejects non-YouTube, non-HTTPS and malformed video URLs', () => {
  assert.throws(() => normalizeYouTubeVideoUrl('http://www.youtube.com/watch?v=dQw4w9WgXcQ'), /public HTTPS YouTube/);
  assert.throws(() => normalizeYouTubeVideoUrl('https://youtube.example.com/watch?v=dQw4w9WgXcQ'), /public HTTPS YouTube/);
  assert.throws(() => normalizeYouTubeVideoUrl('https://www.youtube.com/watch?v=not-a-video'), /not a recognized YouTube video/);
  assert.throws(() => normalizeYouTubeVideoUrl('https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ'), /public HTTPS YouTube/);
});
