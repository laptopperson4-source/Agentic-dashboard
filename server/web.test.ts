import test from 'node:test';
import assert from 'node:assert/strict';
import { openWeb, searchWeb, downloadWeb, parseDuckDuckGoResults, parseBingRssResults, rankSearchResults } from './web.ts';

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


test('DuckDuckGo parser handles reordered attributes and varied snippet elements', () => {
  const html = [
    '<div class="result">',
    '<a rel="nofollow" href="https://example.com/one" class="result__a">First &amp; useful</a>',
    '<div class="result__snippet">A useful <b>summary</b>.</div>',
    '</div>',
    '<div class="result">',
    '<a class="result__a" href="https://example.org/two">Second result</a>',
    '<a href="https://example.org/two" class="result__snippet">Second summary</a>',
    '</div>',
  ].join('');
  assert.deepEqual(parseDuckDuckGoResults(html), [
    { title: 'First & useful', url: 'https://example.com/one', snippet: 'A useful summary.' },
    { title: 'Second result', url: 'https://example.org/two', snippet: 'Second summary' },
  ]);
});

test('DuckDuckGo parser decodes hexadecimal entities and reports empty pages', () => {
  assert.deepEqual(parseDuckDuckGoResults('<html><body>No results</body></html>'), []);
  assert.deepEqual(parseDuckDuckGoResults(
    '<a class="result__a" href="https://example.com">&#x41; result</a><span class="result__snippet">Value &#x26; details</span>',
  ), [{ title: 'A result', url: 'https://example.com', snippet: 'Value & details' }]);
});


test('Bing RSS parser handles CDATA, XML entities, and bounded result counts', () => {
  const xml = [
    '<?xml version="1.0"?><rss version="2.0"><channel>',
    '<item><title><![CDATA[TypeScript & AI agents]]></title>',
    '<link>https://example.com/agents?x=1&amp;y=2</link>',
    '<description><![CDATA[An overview of <b>autonomous</b> agents &amp; tools.]]></description></item>',
    '<item><title>Second result</title><link>https://example.org/second</link>',
    '<description>Second summary</description></item>',
    '</channel></rss>',
  ].join('');
  assert.deepEqual(parseBingRssResults(xml, 1), [{
    title: 'TypeScript & AI agents',
    url: 'https://example.com/agents?x=1&y=2',
    snippet: 'An overview of autonomous agents & tools.',
  }]);
  assert.deepEqual(parseBingRssResults('<html>not an RSS feed</html>'), []);
});

test('search ranking prioritizes multi-term relevance and filters weak matches', () => {
  const results = rankSearchResults('TypeScript autonomous AI agents', [
    {
      title: 'TypeScript: JavaScript With Syntax For Types',
      url: 'https://www.typescriptlang.org/',
      snippet: 'TypeScript is JavaScript with syntax for types.',
    },
    {
      title: 'Building autonomous AI agents with TypeScript',
      url: 'https://example.com/guides/agents',
      snippet: 'A practical guide to agent orchestration and tool use.',
    },
    {
      title: 'Autonomous AI agents',
      url: 'https://example.org/agents',
      snippet: 'Implementing agents in TypeScript applications.',
    },
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].url, 'https://example.com/guides/agents');
  assert.equal(results[1].url, 'https://example.org/agents');
});

test('search ranking removes duplicate URLs after choosing the strongest match', () => {
  const results = rankSearchResults('TypeScript AI agents', [
    {
      title: 'TypeScript tutorial',
      url: 'https://example.com/guide?utm_source=bing',
      snippet: 'A general programming guide.',
    },
    {
      title: 'Building AI agents with TypeScript',
      url: 'https://www.example.com/guide?ref=search',
      snippet: 'Autonomous agent workflows and tool orchestration.',
    },
    {
      title: 'Another AI agent framework',
      url: 'https://example.org/framework',
      snippet: 'A TypeScript framework for autonomous agents.',
    },
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].url, 'https://www.example.com/guide?ref=search');
  assert.equal(results[1].url, 'https://example.org/framework');
});

test('relaxed Bing ranking retains candidates with at least one query-term match', () => {
  const candidates = [
    {
      title: 'Autonomous agent orchestration guide',
      url: 'https://example.com/agents',
      snippet: 'A practical overview of agent workflows.',
    },
    {
      title: 'Cooking recipes and meal planning',
      url: 'https://example.org/food',
      snippet: 'Recipes for everyday meals.',
    },
  ];
  assert.deepEqual(rankSearchResults('multi-agent software development orchestration frameworks', candidates), []);
  assert.deepEqual(
    rankSearchResults('multi-agent software development orchestration frameworks', candidates, 8, {
      minimumCoverage: 1,
      minimumScore: 1,
    }),
    [candidates[0]],
  );
});

test('search ranking returns no results when candidates do not meet query coverage', () => {
  const results = rankSearchResults('TypeScript autonomous AI agents', [
    {
      title: 'TypeScript documentation',
      url: 'https://www.typescriptlang.org/docs/',
      snippet: 'Learn the language and compiler.',
    },
    {
      title: 'Autonomous vehicles',
      url: 'https://example.org/vehicles',
      snippet: 'Research into self-driving cars.',
    },
  ]);
  assert.deepEqual(results, []);
});

