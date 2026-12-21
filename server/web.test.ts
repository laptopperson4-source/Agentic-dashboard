import test from 'node:test';
import assert from 'node:assert/strict';
import { openWeb, searchWeb, downloadWeb } from './web.ts';

test('web search rejects empty and oversized queries before network access', async () => {
  await assert.rejects(() => searchWeb('   '), /1–500 characters/);
  await assert.rejects(() => searchWeb('x'.repeat(501)), /1–500 characters/);
});

test('web open rejects non-HTTPS URLs', async () => {
  await assert.rejects(() => openWeb('http://example.com'), /Only public HTTPS URLs/);
});

test('web open rejects localhost destinations', async () => {
  await assert.rejects(() => openWeb('https://localhost/private'), /Local and private network destinations/);
});

test('web download rejects loopback IP destinations', async () => {
  await assert.rejects(() => downloadWeb('https://127.0.0.1/secret'), /private, reserved, or invalid network address/);
});
