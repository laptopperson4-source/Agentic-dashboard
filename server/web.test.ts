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

test('DuckDuckGo parser handles reordered attributes and varied snippet elements', async () => {
  const { parseDuckDuckGoResults } = await import('./web.ts');
  const html = `
    <div class="result">
      <a rel="nofollow" href="https://example.com/one" class="result__a">First &amp; useful</a>
      <div class="result__snippet">A useful <b>summary</b>.</div>
    </div>
    <div class="result">
      <a class="result__a" href="https://example.org/two">Second result</a>
      <a href="https://example.org/two" class="result__snippet">Second summary</a>
    </div>`;
  assert.deepEqual(parseDuckDuckGoResults(html), [
    { title: 'First & useful', url: 'https://example.com/one', snippet: 'A useful summary.' },
    { title: 'Second result', url: 'https://example.org/two', snippet: 'Second summary' },
  ]);
});

test('DuckDuckGo parser returns an empty list for pages without result links', async () => {
  const { parseDuckDuckGoResults } = await import('./web.ts');
  assert.deepEqual(parseDuckDuckGoResults('<html><body>No results</body></html>'), []);
});
