import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoFrameTimestamps } from './media-perception.ts';

test('samples timestamps evenly across the entire video duration', () => {
  const timestamps = buildVideoFrameTimestamps(600);
  assert.equal(timestamps.length, 12);
  assert.equal(timestamps[0], 0);
  assert.ok(timestamps.at(-1)! > 540_000);
  assert.ok(timestamps.at(-1)! < 600_000);
});

test('uses fewer frames for short clips and respects the configured cap', () => {
  assert.deepEqual(buildVideoFrameTimestamps(20), [0, 5000, 10000, 15000]);
  assert.deepEqual(buildVideoFrameTimestamps(3), [0]);
  assert.equal(buildVideoFrameTimestamps(3600, 24).length, 12);
});

test('returns no timestamps for invalid media durations', () => {
  assert.deepEqual(buildVideoFrameTimestamps(0), []);
  assert.deepEqual(buildVideoFrameTimestamps(Number.NaN), []);
  assert.deepEqual(buildVideoFrameTimestamps(-2), []);
});
