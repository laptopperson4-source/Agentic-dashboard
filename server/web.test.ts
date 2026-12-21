import test from 'node:test';
import assert from 'node:assert/strict';
import { openWeb, searchWeb, downloadWeb, parseDuckDuckGoResults, parseBingRssResults, parseTavilySearchResults, rankSearchResults } from './web.ts';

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

test('search ranking rejects single-token matches for multi-concept queries', () => {
  const candidates = [
    {
      title: 'Autonomous agent orchestration guide',
      url: 'https://example.com/agents',
      snippet: 'A practical overview of agent workflows.',
    },
    {
      title: 'Displaying YouTube LiveChat Comments on Stream',
      url: 'https://obsproject.com/forum/threads/example',
      snippet: 'A simple task with a few available tools.',
    },
  ];
  assert.deepEqual(rankSearchResults('multi-agent software development orchestration frameworks', candidates), []);
  assert.deepEqual(rankSearchResults('TypeScript autonomous AI agents', [
    {
      title: 'TypeScript tutorial',
      url: 'https://www.w3schools.com/typescript/index.php',
      snippet: 'Examples in each chapter.',
    },
  ]), []);
});


test('Tavily parser preserves semantic ranking, filters weak entries, and deduplicates URLs', () => {
  const payload = {
    results: [
      {
        title: 'Multi-agent software engineering systems',
        url: 'https://example.com/agents?utm_source=search',
        content: 'A relevant overview of autonomous software agents and orchestration.',
        score: 0.91,
      },
      {
        title: 'Duplicate result',
        url: 'https://www.example.com/agents',
        content: 'Duplicate canonical destination.',
        score: 0.88,
      },
      {
        title: 'Weak match',
        url: 'https://example.org/weak',
        content: 'Barely related content.',
        score: 0.08,
      },
      {
        title: 'Malformed score',
        url: 'https://example.net/bad',
        content: 'Missing score.',
      },
    ],
  };
  assert.deepEqual(parseTavilySearchResults(payload), [{
    title: 'Multi-agent software engineering systems',
    url: 'https://example.com/agents?utm_source=search',
    snippet: 'A relevant overview of autonomous software agents and orchestration.',
  }]);
});

test('Tavily parser handles malformed payloads and respects result limits', () => {
  assert.deepEqual(parseTavilySearchResults(null), []);
  assert.deepEqual(parseTavilySearchResults({ results: 'invalid' }), []);
  const payload = {
    results: Array.from({ length: 5 }, (_, index) => ({
      title: 'Search result ' + index,
      url: 'https://example.com/' + index,
      content: 'Search result content.',
      score: 0.8,
    })),
  };
  assert.equal(parseTavilySearchResults(payload, 2).length, 2);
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

