import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_PAGE_BYTES = 2_000_000;
const MAX_DOWNLOAD_BYTES = 25_000_000;
const DOWNLOAD_DIR = path.resolve(process.cwd(), '.agentic', 'resources', 'downloads');

function isPrivateIpv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
    (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    (p[0] === 192 && (p[1] === 0 || p[1] === 88)) || (p[0] === 198 && (p[1] === 18 || p[1] === 19 || p[1] === 51)) || (p[0] === 203 && p[1] === 0);
}

function isPrivateIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) {
    const normalized = ip.toLowerCase();
    const firstHextet = Number.parseInt(normalized.split(':')[0] || '0', 16);
    if ((firstHextet & 0xe000) !== 0x2000 || normalized.startsWith('2001:db8:') || normalized.startsWith('::') || normalized.startsWith('fc') ||
        normalized.startsWith('fd') || normalized.startsWith('fe8') ||
        normalized.startsWith('fe9') || normalized.startsWith('fea') ||
        normalized.startsWith('feb') || normalized.startsWith('ff')) return true;
    const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIpv4(mapped[1]) : false;
  }
  return true;
}

export async function validatePublicWebUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('A valid absolute URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') {
    throw new Error('Only public HTTPS URLs on the default port are permitted.');
  }
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local')) {
    throw new Error('Local and private network destinations are blocked.');
  }
  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('The URL resolves to a private, reserved, or invalid network address.');
  }
  url.hash = '';
  return url;
}

async function safeFetch(raw: string, accept: string): Promise<{ response: Response; url: URL }> {
  let current = raw;
  for (let hop = 0; hop <= 4; hop += 1) {
    const url = await validatePublicWebUrl(current);
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { 'User-Agent': 'AgenticSystems/1.0 (+https://nexapulse.pro)', Accept: accept },
      signal: AbortSignal.timeout(20_000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('The remote server returned a redirect without a destination.');
      await response.body?.cancel();
      current = new URL(location, url).toString();
      continue;
    }
    return { response, url };
  }
  throw new Error('The URL exceeded the maximum of four redirects.');
}

function decodeHtml(value: string): string {
  return value.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_m, n: string) => String.fromCodePoint(Number.parseInt(n, 16)));
}

function htmlToText(html: string): string {
  return decodeHtml(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s+/g, '\n').replace(/\n{3,}/g, '\n\n')).trim().replace(/\s+([.,!?;:])/g, '$1');
}

async function readBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error(`Remote content exceeds the ${maxBytes} byte limit.`);
  if (!response.body) throw new Error('The remote server returned an empty response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Remote content exceeds the ${maxBytes} byte limit.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

export function parseDuckDuckGoResults(html: string, limit = 8): Array<{ title: string; url: string; snippet: string }> {
  const anchors: Array<{ href: string; title: string; start: number; end: number }> = [];
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const attributes = match[1];
    const className = /\bclass\s*=\s*["']([^"']*)["']/i.exec(attributes)?.[1] ?? '';
    if (!className.split(/\s+/).includes('result__a')) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1];
    if (!href) continue;
    const start = match.index ?? 0;
    anchors.push({
      href: decodeHtml(href),
      title: htmlToText(match[2]).slice(0, 240),
      start,
      end: start + match[0].length,
    });
  }

  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const max = Math.max(1, Math.min(20, limit));
  for (let i = 0; i < anchors.length && results.length < max; i += 1) {
    const regionEnd = anchors[i + 1]?.start ?? Math.min(html.length, anchors[i].end + 5000);
    const region = html.slice(anchors[i].end, regionEnd);
    const snippetPattern = /<([a-z][\w:-]*)\b([^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*)>([\s\S]*?)<\/\1>/i;
    const snippet = snippetPattern.exec(region)?.[3] ?? '';
    results.push({
      title: anchors[i].title,
      url: anchors[i].href,
      snippet: htmlToText(snippet).slice(0, 600),
    });
  }
  return results;
}

function decodeXmlText(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_m, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function xmlTagValue(xml: string, tag: string): string {
  return decodeXmlText(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '\\s*>', 'i').exec(xml)?.[1] ?? '');
}

export function parseBingRssResults(xml: string, limit = 8): Array<{ title: string; url: string; snippet: string }> {
  if (!/<rss\b|<feed\b/i.test(xml)) return [];
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const max = Math.max(1, Math.min(20, limit));
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = match[1];
    const title = xmlTagValue(item, 'title').slice(0, 240);
    const url = xmlTagValue(item, 'link');
    const snippet = xmlTagValue(item, 'description').slice(0, 600);
    if (!title || !url) continue;
    results.push({ title, url, snippet });
    if (results.length >= max) break;
  }
  return results;
}


const SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'for', 'from', 'how', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or',
  'the', 'their', 'this', 'that', 'these', 'those', 'to', 'using', 'was',
  'were', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
]);

function searchTokens(value: string): string[] {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter((token) => token.length > 1 && !SEARCH_STOP_WORDS.has(token))
    .map((token) => token.length > 4 && token.endsWith('ies')
      ? token.slice(0, -3) + 'y'
      : token.length > 4 && token.endsWith('s')
        ? token.slice(0, -1)
        : token);
}

function canonicalSearchUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|gclid|dclid|fbclid|msclkid|ref|ref_src|source)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

export function rankSearchResults(
  query: string,
  candidates: Array<{ title: string; url: string; snippet: string }>,
  limit = 8,
): Array<{ title: string; url: string; snippet: string }> {
  const terms = [...new Set(searchTokens(query))];
  if (!terms.length) return [];
  const minimumCoverage = terms.length === 1
    ? 1
    : Math.min(terms.length, Math.max(2, Math.ceil(terms.length * 0.4)));
  const ranked: Array<{
    item: { title: string; url: string; snippet: string };
    score: number;
    index: number;
    canonicalUrl: string;
  }> = [];
  const seen = new Set<string>();

  candidates.forEach((item, index) => {
    let canonicalUrl: string;
    try { canonicalUrl = canonicalSearchUrl(item.url); } catch { return; }
    let hostnameAndPath = '';
    try {
      const parsed = new URL(item.url);
      hostnameAndPath = parsed.hostname + ' ' + parsed.pathname;
    } catch { return; }

    const titleTokens = new Set(searchTokens(item.title));
    const snippetTokens = new Set(searchTokens(item.snippet));
    const urlTokens = new Set(searchTokens(hostnameAndPath));
    const titleHits = terms.filter((term) => titleTokens.has(term)).length;
    const snippetHits = terms.filter((term) => snippetTokens.has(term)).length;
    const urlHits = terms.filter((term) => urlTokens.has(term)).length;
    const coverage = terms.filter((term) =>
      titleTokens.has(term) || snippetTokens.has(term) || urlTokens.has(term)).length;
    const score = titleHits * 5 + snippetHits * 2 + urlHits;
    const phrase = searchTokens(query).join(' ');
    const titleAndSnippet = searchTokens(item.title + ' ' + item.snippet).join(' ');
    const phraseBonus = phrase.length > 0 && titleAndSnippet.includes(phrase) ? 3 : 0;
    const totalScore = score + phraseBonus;

    if (coverage < minimumCoverage || totalScore < 4) return;
    ranked.push({ item, score: totalScore, index, canonicalUrl });
  });

  const boundedLimit = Math.max(1, Math.min(20, Math.floor(limit) || 8));
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index)
    .filter(({ canonicalUrl }) => {
      if (seen.has(canonicalUrl)) return false;
      seen.add(canonicalUrl);
      return true;
    })
    .slice(0, boundedLimit).map(({ item }) => item);
}



const MIN_TAVILY_RELEVANCE_SCORE = 0.25;

/**
 * Tavily already returns semantically ranked results. Preserve that order and
 * only discard malformed entries, near-zero relevance scores, and duplicate URLs.
 */
export function parseTavilySearchResults(
  payload: unknown,
  limit = 8,
): Array<{ title: string; url: string; snippet: string }> {
  if (!payload || typeof payload !== 'object' || !('results' in payload) ||
      !Array.isArray((payload as { results?: unknown }).results)) return [];

  const max = Math.max(1, Math.min(20, Math.floor(limit) || 8));
  const seen = new Set<string>();
  const results: Array<{ title: string; url: string; snippet: string }> = [];

  for (const candidate of (payload as { results: unknown[] }).results) {
    if (!candidate || typeof candidate !== 'object') continue;
    const item = candidate as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 240) : '';
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    const snippet = typeof item.content === 'string' ? item.content.trim().slice(0, 1200) : '';
    const score = typeof item.score === 'number' ? item.score : Number.NaN;
    if (!title || !url || !Number.isFinite(score) || score < MIN_TAVILY_RELEVANCE_SCORE) continue;

    let canonicalUrl: string;
    try { canonicalUrl = canonicalSearchUrl(url); } catch { continue; }
    if (seen.has(canonicalUrl)) continue;
    seen.add(canonicalUrl);
    results.push({ title, url, snippet });
    if (results.length >= max) break;
  }
  return results;
}

function searchCandidateLimit(limit: number): number {
  const bounded = Math.max(1, Math.min(20, Math.floor(limit) || 8));
  return Math.min(20, Math.max(bounded, bounded * 3));
}

async function validateSearchResults(
  extracted: Array<{ title: string; url: string; snippet: string }>,
  baseUrl: string,
  limit: number,
): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  for (const item of extracted) {
    try {
      const parsed = new URL(item.url, baseUrl);
      const redirect = parsed.searchParams.get('uddg');
      const resultUrl = redirect ? decodeURIComponent(redirect) : parsed.toString();
      const checked = await validatePublicWebUrl(resultUrl);
      results.push({ title: item.title, url: checked.toString(), snippet: item.snippet });
    } catch { /* discard malformed, non-HTTPS, or private destinations */ }
    if (results.length >= Math.max(1, Math.min(20, limit))) break;
  }
  return results;
}



async function searchTavily(clean: string, limit: number, apiKey: string) {
  const candidateLimit = searchCandidateLimit(limit);
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query: clean,
      search_depth: 'basic',
      max_results: candidateLimit,
      include_answer: false,
      include_raw_content: false,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Tavily Search API returned HTTP ' + response.status + '.');
  }

  const raw = (await readBounded(response, MAX_PAGE_BYTES)).toString('utf8');
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new Error('Tavily Search API returned invalid JSON.'); }

  const extracted = parseTavilySearchResults(payload, candidateLimit);
  const validated = await validateSearchResults(extracted, 'https://api.tavily.com', candidateLimit);
  const results = validated.slice(0, Math.max(1, Math.min(20, limit)));
  if (!results.length) {
    throw new Error(`Tavily returned no relevant, usable results (parsed: ${extracted.length}, public HTTPS URLs: ${validated.length}).`);
  }
  return { provider: 'Tavily Search API', results };
}

async function searchDuckDuckGo(clean: string, limit: number) {
  const url = new URL('https://html.duckduckgo.com/html/');
  url.searchParams.set('q', clean);
  const { response } = await safeFetch(url.toString(), 'text/html');
  if (!response.ok) throw new Error('DuckDuckGo returned HTTP ' + response.status + '.');
  const html = (await readBounded(response, MAX_PAGE_BYTES)).toString('utf8');
  if (/anomaly-modal|captcha|challenge|unfortunately, bots/i.test(html)) {
    throw new Error('DuckDuckGo returned an anti-bot challenge.');
  }
  const candidateLimit = searchCandidateLimit(limit);
  const extracted = parseDuckDuckGoResults(html, candidateLimit);
  const validated = await validateSearchResults(extracted, 'https://duckduckgo.com', candidateLimit);
  const results = rankSearchResults(clean, validated, limit);
  if (!results.length) {
    throw new Error(`DuckDuckGo returned no relevant, usable search results (parsed: ${extracted.length}, public URLs: ${validated.length}, relevant: ${results.length}).`);
  }
  return { provider: 'DuckDuckGo HTML', results };
}

async function searchBingRss(clean: string, limit: number) {
  const url = new URL('https://www.bing.com/search');
  url.searchParams.set('q', clean);
  url.searchParams.set('format', 'rss');
  url.searchParams.set('setmkt', 'en-US');
  const { response } = await safeFetch(url.toString(), 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8');
  if (!response.ok) throw new Error('Bing RSS returned HTTP ' + response.status + '.');
  const xml = (await readBounded(response, MAX_PAGE_BYTES)).toString('utf8');
  const candidateLimit = searchCandidateLimit(limit);
  const extracted = parseBingRssResults(xml, candidateLimit);
  const validated = await validateSearchResults(extracted, 'https://www.bing.com', candidateLimit);
  const results = rankSearchResults(clean, validated, limit);
  if (!results.length) {
    const feedType = /<rss\b/i.test(xml) ? 'RSS' : /<feed\b/i.test(xml) ? 'Atom' : 'unrecognized';
    throw new Error(`Bing RSS returned no relevant, usable search results (feed: ${feedType}, parsed: ${extracted.length}, public URLs: ${validated.length}, relevant: ${results.length}).`);
  }
  return { provider: 'Bing RSS', results };
}

export async function searchWeb(query: string, limit = 8) {
  const clean = query.trim();
  if (!clean || clean.length > 500) throw new Error('Search query must contain 1–500 characters.');
  let tavilyError: string | null = null;
  const tavilyApiKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyApiKey) {
    try {
      const result = await searchTavily(clean, limit, tavilyApiKey);
      return { query: clean, ...result };
    } catch (error) {
      tavilyError = error instanceof Error ? error.message : String(error);
    }
  }

  let duckDuckGoError = 'unknown error';
  try {
    const result = await searchDuckDuckGo(clean, limit);
    return { query: clean, ...result };
  } catch (error) {
    duckDuckGoError = error instanceof Error ? error.message : String(error);
  }
  try {
    const result = await searchBingRss(clean, limit);
    return { query: clean, ...result };
  } catch (error) {
    const bingError = error instanceof Error ? error.message : String(error);
    const tavilyFailure = tavilyError ? 'Tavily Search API failed (' + tavilyError + '); ' : '';
    throw new Error(tavilyFailure + 'DuckDuckGo search failed (' + duckDuckGoError + '); Bing RSS fallback failed (' + bingError + ').');
  }
}

export async function openWeb(rawUrl: string) {
  const { response, url } = await safeFetch(rawUrl, 'text/html, text/plain;q=0.9');
  if (!response.ok) throw new Error(`Remote page returned HTTP ${response.status}.`);
  const type = response.headers.get('content-type') || '';
  if (!/text\/(html|plain)|application\/(xhtml\+xml|xml)/i.test(type)) {
    throw new Error('Only HTML and plain-text pages can be opened.');
  }
  const body = (await readBounded(response, MAX_PAGE_BYTES)).toString('utf8');
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1];
  return { url: url.toString(), title: title ? htmlToText(title).slice(0, 300) : url.hostname, content: htmlToText(body).slice(0, 30_000), truncated: body.length > 30_000 };
}

export async function downloadWeb(rawUrl: string) {
  const { response, url } = await safeFetch(rawUrl, '*/*');
  if (!response.ok) throw new Error(`Remote download returned HTTP ${response.status}.`);
  const bytes = await readBounded(response, MAX_DOWNLOAD_BYTES);
  await fs.mkdir(DOWNLOAD_DIR, { recursive: true, mode: 0o700 });
  const base = path.basename(decodeURIComponent(url.pathname)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const filename = base && base !== '.' ? base : 'download.bin';
  const target = path.join(DOWNLOAD_DIR, filename);
  try { await fs.access(target); throw new Error('A file with that name already exists. Rename or move it before downloading again.'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
  await fs.rename(temp, target);
  return { url: url.toString(), path: path.relative(process.cwd(), target), bytes: bytes.length, contentType: response.headers.get('content-type') || 'application/octet-stream' };
}
