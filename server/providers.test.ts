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


const chatBase = {
  provider: 'groq' as const,
  apiKey: 'test-chat-key',
  baseUrl: 'https://api.groq.com/openai/v1',
  modelId: 'llama-3.3-70b-versatile',
  messages: [
    { role: 'system' as const, content: 'You are the Agentic developer agent.' },
    { role: 'user' as const, content: 'Explain the current task state.' },
  ],
  allowLoopback: false,
  timeoutMs: 5000,
};

test('agent completion uses the assigned OpenAI-compatible model and preserves role-scoped conversation context', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'The task is waiting for approval.' } }],
      usage: { prompt_tokens: 31, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 4 } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const result = await runAgentCompletionCall(chatBase);
    assert.equal(result.ok, true);
    assert.equal(result.text, 'The task is waiting for approval.');
    assert.equal(result.inputTokens, 31);
    assert.equal(result.outputTokens, 12);
    assert.equal(result.cachedTokens, 4);
    assert.equal(result.usageSource, 'provider-reported');
    assert.equal(requestUrl, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(requestInit?.method, 'POST');
    const headers = new Headers(requestInit?.headers);
    assert.equal(headers.get('authorization'), 'Bearer test-chat-key');
    const payload = JSON.parse(String(requestInit?.body)) as { model: string; messages: Array<{ role: string; content: string }> };
    assert.equal(payload.model, chatBase.modelId);
    assert.deepEqual(payload.messages, chatBase.messages);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('agent completion reports provider rate limits without fabricating a response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('rate limited', { status: 429 })) as typeof fetch;
  try {
    const result = await runAgentCompletionCall(chatBase);
    assert.equal(result.ok, false);
    assert.equal(result.text, null);
    assert.equal(result.rateLimited, true);
    assert.match(result.error ?? '', /HTTP 429/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
