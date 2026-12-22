import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgentCompletionCall, runAudioTranscriptionCall } from './providers.ts';

const base = {
  provider: 'groq' as const,
  apiKey: 'test-api-key',
  baseUrl: 'https://api.groq.com/openai/v1',
  modelId: 'whisper-large-v3',
  audio: new Uint8Array([1, 2, 3, 4]),
  filename: 'video-audio.mp3',
  mimeType: 'audio/mpeg',
  allowLoopback: false,
  timeoutMs: 5000,
};

test('audio transcription uses the configured OpenAI-compatible provider and multipart audio upload', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ text: 'The video transcript.' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const result = await runAudioTranscriptionCall(base);
    assert.equal(result.ok, true);
    assert.equal(result.text, 'The video transcript.');
    assert.equal(requestUrl, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(requestInit?.method, 'POST');
    const headers = new Headers(requestInit?.headers);
    assert.equal(headers.get('authorization'), 'Bearer test-api-key');
    assert.ok(requestInit?.body instanceof FormData);
    const form = requestInit.body as FormData;
    assert.equal(form.get('model'), 'whisper-large-v3');
    assert.equal(form.get('response_format'), 'json');
    const file = form.get('file') as File;
    assert.equal(file.name, 'video-audio.mp3');
    assert.equal(file.type, 'audio/mpeg');
    assert.equal(file.size, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('audio transcription classifies provider rate limits', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('rate limited', { status: 429 })) as typeof fetch;
  try {
    const result = await runAudioTranscriptionCall(base);
    assert.equal(result.ok, false);
    assert.equal(result.rateLimited, true);
    assert.match(result.error ?? '', /HTTP 429/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('agent completion requests honor an external abort signal', async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let observedSignal: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    observedSignal = init?.signal ?? undefined;
    return await new Promise<Response>((_resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
    });
  }) as typeof fetch;
  try {
    const request = runAgentCompletionCall({
      provider: 'groq',
      apiKey: 'test-api-key',
      baseUrl: 'https://api.groq.com/openai/v1',
      modelId: 'test-model',
      messages: [{ role: 'user', content: 'test cancellation' }],
      allowLoopback: false,
      timeoutMs: 5000,
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    const result = await request;
    assert.equal(result.ok, false);
    assert.ok(observedSignal?.aborted);
    assert.match(result.error ?? '', /abort/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
