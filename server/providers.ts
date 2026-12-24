import type { ModelCapability, ProviderKind } from '../src/shared/types.ts';
import { validateProviderBaseUrl } from '../src/shared/logic.ts';
import { inferModelCapabilities } from './model-routing.ts';

export interface DiscoveredModel {
  modelId: string;
  displayName: string;
  contextWindow: number | null;
  capabilities: ModelCapability[];
  capabilitiesSource: 'provider-reported' | 'inferred' | 'unknown';
}

export interface ProviderVerifyResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
  rateLimited: boolean;
  models: DiscoveredModel[];
}

export interface ProviderCompletionResult {
  reasoning?: string;
  ok: boolean;
  text: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  usageSource: 'provider-reported' | 'locally-estimated';
  latencyMs: number;
  statusCode: number | null;
  rateLimited: boolean;
  error: string | null;
}

const REQUEST_TIMEOUT_MS = 15_000;

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildAuthHeaders(provider: ProviderKind, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'agentic-systems-local/0.1.0',
  };
  if (provider === 'google-gemini') {
    headers['x-goog-api-key'] = apiKey;
  } else {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS, externalSignal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
  try {
    return await fetch(url, { ...init, signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseGeminiModels(payload: unknown): DiscoveredModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const models = (payload as { models?: unknown[] }).models;
  if (!Array.isArray(models)) return [];
  const out: DiscoveredModel[] = [];
  for (const item of models) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as {
      name?: string;
      displayName?: string;
      inputTokenLimit?: number;
      supportedGenerationMethods?: string[];
    };
    if (!rec.name) continue;
    const methods = Array.isArray(rec.supportedGenerationMethods) ? rec.supportedGenerationMethods : [];
    const modelId = rec.name.replace(/^models\//, '');
    const caps: ModelCapability[] = [];
    if (methods.includes('generateContent')) caps.push('general-text');
    if (typeof rec.inputTokenLimit === 'number' && rec.inputTokenLimit >= 100_000) {
      caps.push('long-context');
    }
    out.push({
      modelId,
      displayName: rec.displayName || modelId,
      contextWindow: typeof rec.inputTokenLimit === 'number' ? rec.inputTokenLimit : null,
      capabilities: inferModelCapabilities(modelId, caps),
      capabilitiesSource: caps.length > 0 ? 'provider-reported' : 'inferred',
    });
  }
  return out;
}

function parseOpenAiStyleModels(payload: unknown): DiscoveredModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const list = (payload as { data?: unknown[] }).data;
  if (!Array.isArray(list)) return [];
  const out: DiscoveredModel[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as {
      id?: string;
      name?: string;
      context_length?: number;
      architecture?: { modality?: string; input_modalities?: string[]; output_modalities?: string[] };
      supported_parameters?: string[];
    };
    if (!rec.id) continue;
    const caps: ModelCapability[] = [];
    let reported = false;
    if (Array.isArray(rec.supported_parameters)) {
      reported = true;
      if (rec.supported_parameters.includes('tools') || rec.supported_parameters.includes('tool_choice')) {
        caps.push('tool-calling');
      }
      if (rec.supported_parameters.includes('reasoning') || rec.supported_parameters.includes('include_reasoning')) {
        caps.push('reasoning');
      }
    }
    if (rec.architecture?.input_modalities && Array.isArray(rec.architecture.input_modalities)) {
      reported = true;
      if (rec.architecture.input_modalities.includes('image')) caps.push('vision');
      if (rec.architecture.input_modalities.includes('text')) caps.push('general-text');
    }
    const outputs = rec.architecture?.output_modalities;
    if (Array.isArray(outputs) && outputs.includes('audio')) {
      reported = true;
      caps.push('audio-output');
    }
    if (typeof rec.context_length === 'number' && rec.context_length >= 100_000) {
      reported = true;
      caps.push('long-context');
    }
    out.push({
      modelId: rec.id,
      displayName: rec.name || rec.id,
      contextWindow: typeof rec.context_length === 'number' ? rec.context_length : null,
      capabilities: inferModelCapabilities(rec.id, caps, rec.architecture?.input_modalities ?? []),
      capabilitiesSource: reported && caps.length > 0 ? 'provider-reported' : 'inferred',
    });
  }
  return out;
}

export async function verifyAndDiscoverProvider(params: {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  allowLoopback: boolean;
}): Promise<ProviderVerifyResult> {
  const checked = validateProviderBaseUrl(params.baseUrl, { allowLoopback: params.allowLoopback });
  if (!checked.valid) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: 0,
      error: checked.error,
      rateLimited: false,
      models: [],
    };
  }

  const startedAt = Date.now();
  const url = `${checked.normalized}/models`;

  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: buildAuthHeaders(params.provider, params.apiKey),
    });
    const latencyMs = Date.now() - startedAt;

    if (res.status === 429) {
      return {
        ok: false,
        statusCode: 429,
        latencyMs,
        error: 'Rate limited by provider (HTTP 429).',
        rateLimited: true,
        models: [],
      };
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        statusCode: res.status,
        latencyMs,
        error: `Provider returned HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 220)}` : ''}`,
        rateLimited: false,
        models: [],
      };
    }

    const payload = await res.json().catch(() => null);
    const models =
      params.provider === 'google-gemini'
        ? parseGeminiModels(payload)
        : parseOpenAiStyleModels(payload);

    return {
      ok: true,
      statusCode: res.status,
      latencyMs,
      error: null,
      rateLimited: false,
      models,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'Network request failed.';
    return {
      ok: false,
      statusCode: null,
      latencyMs,
      error: message.includes('aborted') ? 'Connection timed out while contacting provider.' : message,
      rateLimited: false,
      models: [],
    };
  }
}

export async function runObjectiveDecompositionCall(params: {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  objectiveTitle: string;
  objectiveDescription: string;
  allowLoopback: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ProviderCompletionResult> {
  const checked = validateProviderBaseUrl(params.baseUrl, { allowLoopback: params.allowLoopback });
  if (!checked.valid) {
    return {
      ok: false,
      text: null,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      usageSource: 'locally-estimated',
      latencyMs: 0,
      statusCode: null,
      rateLimited: false,
      error: checked.error,
    };
  }

  const prompt = [
    'Decompose this engineering objective into 3 to 6 concrete, ordered tasks.',
    'Return ONLY a JSON array of objects with fields: title (string), description (string), requiredRole (one of architect, researcher, developer, reviewer, tester, debugger, coordinator), dependsOnIndexes (array of 0-based integers).',
    `Objective: ${params.objectiveTitle}`,
    params.objectiveDescription ? `Context: ${params.objectiveDescription}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const startedAt = Date.now();
  try {
    if (params.provider === 'google-gemini') {
      const url = `${checked.normalized}/models/${encodeURIComponent(params.modelId)}:generateContent`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            ...buildAuthHeaders(params.provider, params.apiKey),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        },
        params.timeoutMs ?? 30_000,
      );
      const latencyMs = Date.now() - startedAt;
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          text: null,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          usageSource: 'locally-estimated',
          latencyMs,
          statusCode: res.status,
          rateLimited: res.status === 429,
          error: `Provider returned HTTP ${res.status}: ${body.slice(0, 220)}`,
        };
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          cachedContentTokenCount?: number;
        };
      };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      const hasReported =
        typeof data.usageMetadata?.promptTokenCount === 'number' ||
        typeof data.usageMetadata?.candidatesTokenCount === 'number';
      return {
        ok: true,
        text,
        inputTokens: hasReported ? (data.usageMetadata?.promptTokenCount ?? 0) : estimateTokens(prompt),
        outputTokens: hasReported ? (data.usageMetadata?.candidatesTokenCount ?? 0) : estimateTokens(text),
        cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
        usageSource: hasReported ? 'provider-reported' : 'locally-estimated',
        latencyMs,
        statusCode: res.status,
        rateLimited: false,
        error: null,
      };
    }

    const url = `${checked.normalized}/chat/completions`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          ...buildAuthHeaders(params.provider, params.apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: params.modelId,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
        }),
      },
      params.timeoutMs ?? 30_000,
    );
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return {
        ok: false,
        text: null,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        usageSource: 'locally-estimated',
        latencyMs,
        statusCode: res.status,
        rateLimited: res.status === 429,
        error: `Provider returned HTTP ${res.status}: ${body.slice(0, 220)}`,
      };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    const hasReported =
      typeof data.usage?.prompt_tokens === 'number' ||
      typeof data.usage?.completion_tokens === 'number';
    return {
      ok: true,
      text,
      inputTokens: hasReported ? (data.usage?.prompt_tokens ?? 0) : estimateTokens(prompt),
      outputTokens: hasReported ? (data.usage?.completion_tokens ?? 0) : estimateTokens(text),
      cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      usageSource: hasReported ? 'provider-reported' : 'locally-estimated',
      latencyMs,
      statusCode: res.status,
      rateLimited: false,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      text: null,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      usageSource: 'locally-estimated',
      latencyMs: Date.now() - startedAt,
      statusCode: null,
      rateLimited: false,
      error: err instanceof Error ? err.message : 'Request failed.',
    };
  }
}


export type ProviderMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mimeType: string; data: string; timestampMs?: number }
  | { kind: 'audio'; mimeType: string; data: string };

export type ProviderMessage = { role: 'system' | 'user' | 'assistant'; content: string | ProviderMessagePart[] };

/** Transcribe an extracted audio track through an OpenAI-compatible speech endpoint. */
export async function runAudioTranscriptionCall(params: {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  audio: Uint8Array;
  filename: string;
  mimeType: string;
  allowLoopback: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ProviderCompletionResult> {
  const checked = validateProviderBaseUrl(params.baseUrl, { allowLoopback: params.allowLoopback });
  if (!checked.valid) {
    return {
      ok: false, text: null, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
      usageSource: 'locally-estimated', latencyMs: 0, statusCode: null,
      rateLimited: false, error: checked.error,
    };
  }

  const startedAt = Date.now();
  try {
    const form = new FormData();
    form.set('model', params.modelId);
    form.set('response_format', 'json');
    form.set('temperature', '0');
    form.set('file', new Blob([new Uint8Array(params.audio)], { type: params.mimeType }), params.filename);
    const response = await fetchWithTimeout(
      checked.normalized + '/audio/transcriptions',
      {
        method: 'POST',
        headers: buildAuthHeaders(params.provider, params.apiKey),
        body: form,
      },
      params.timeoutMs ?? 120_000,
      params.signal,
    );
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        ok: false, text: null, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
        usageSource: 'locally-estimated', latencyMs, statusCode: response.status,
        rateLimited: response.status === 429,
        error: 'Audio transcription provider returned HTTP ' + response.status + ': ' + body.slice(0, 260),
      };
    }

    const payload = await response.json() as { text?: unknown };
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text) {
      return {
        ok: false, text: null, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
        usageSource: 'locally-estimated', latencyMs, statusCode: response.status,
        rateLimited: false, error: 'Audio transcription provider returned no transcript text.',
      };
    }
    return {
      ok: true, text, inputTokens: 0, outputTokens: estimateTokens(text), cachedTokens: 0,
      usageSource: 'locally-estimated', latencyMs, statusCode: response.status,
      rateLimited: false, error: null,
    };
  } catch (error) {
    return {
      ok: false, text: null, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
      usageSource: 'locally-estimated', latencyMs: Date.now() - startedAt,
      statusCode: null, rateLimited: false,
      error: error instanceof Error ? error.message : 'Audio transcription request failed.',
    };
  }
}


/** Execute one agent turn with provider-neutral text, image, and Gemini-native audio input. */
export async function runAgentCompletionCall(params: { provider: ProviderKind; apiKey: string; baseUrl: string; modelId: string; messages: ProviderMessage[]; allowLoopback: boolean; timeoutMs?: number; signal?: AbortSignal }): Promise<ProviderCompletionResult> {
 const checked=validateProviderBaseUrl(params.baseUrl,{allowLoopback:params.allowLoopback});
 if(!checked.valid)return {ok:false,text:null,inputTokens:0,outputTokens:0,cachedTokens:0,usageSource:'locally-estimated',latencyMs:0,statusCode:null,rateLimited:false,error:checked.error};
 const started=Date.now();
 const estimateInput=()=>params.messages.reduce((n,m)=>n+(typeof m.content==='string'?estimateTokens(m.content):m.content.reduce((sum,p)=>sum+(p.kind==='text'?estimateTokens(p.text):Math.ceil(p.data.length/4)),0)),0);
 try {
  if(params.provider==='google-gemini'){
   const contents=params.messages.filter(m=>m.role!=='system').map(m=>({role:m.role==='assistant'?'model':'user',parts:typeof m.content==='string'?[{text:m.content}]:m.content.map(p=>p.kind==='text'?{text:p.text}:{inline_data:{mime_type:p.mimeType,data:p.data}})}));
   const system=params.messages.find(m=>m.role==='system')?.content;
   const systemText=typeof system==='string'?system:system?.map(p=>p.kind==='text'?p.text:'').join('\n')??'';
   const res=await fetchWithTimeout(checked.normalized+'/models/'+encodeURIComponent(params.modelId)+':generateContent',{method:'POST',headers:{...buildAuthHeaders(params.provider,params.apiKey),'Content-Type':'application/json'},body:JSON.stringify({systemInstruction:systemText?{parts:[{text:systemText}]}:undefined,contents,generationConfig:{temperature:0.2}} )},params.timeoutMs??60000,params.signal);
   const latencyMs=Date.now()-started;
   if(!res.ok){const body=await res.text().catch(()=>'');return {ok:false,text:null,inputTokens:0,outputTokens:0,cachedTokens:0,usageSource:'locally-estimated',latencyMs,statusCode:res.status,rateLimited:res.status===429,error:'Provider returned HTTP '+res.status+': '+body.slice(0,300)};}
   const d=await res.json() as {candidates?:Array<{content?:{parts?:Array<{text?:string}>}}> ;usageMetadata?:{promptTokenCount?:number;candidatesTokenCount?:number;cachedContentTokenCount?:number}};
   const text=d.candidates?.[0]?.content?.parts?.map(p=>p.text??'').join('')??'';
   const u=d.usageMetadata;const reported=typeof u?.promptTokenCount==='number'||typeof u?.candidatesTokenCount==='number';
   return {ok:true,text,inputTokens:reported?(u?.promptTokenCount??0):estimateInput(),outputTokens:reported?(u?.candidatesTokenCount??0):estimateTokens(text),cachedTokens:u?.cachedContentTokenCount??0,usageSource:reported?'provider-reported':'locally-estimated',latencyMs,statusCode:res.status,rateLimited:false,error:null};
  }
  const hasAudio=params.messages.some(m=>Array.isArray(m.content)&&m.content.some(p=>p.kind==='audio'));
  if(hasAudio)return {ok:false,text:null,inputTokens:0,outputTokens:0,cachedTokens:0,usageSource:'locally-estimated',latencyMs:Date.now()-started,statusCode:null,rateLimited:false,error:'This provider adapter does not expose a verified audio-input format. Select a Gemini model for native audio perception.'};
  const messages=params.messages.map(m=>({role:m.role,content:typeof m.content==='string'?m.content:m.content.map(p=>p.kind==='text'?{type:'text',text:p.text}:p.kind==='image'?{type:'image_url',image_url:{url:'data:'+p.mimeType+';base64,'+p.data}}:{type:'text',text:'Audio input is unsupported by this adapter.'})}));
  const res=await fetchWithTimeout(checked.normalized+'/chat/completions',{method:'POST',headers:{...buildAuthHeaders(params.provider,params.apiKey),'Content-Type':'application/json'},body:JSON.stringify({model:params.modelId,messages,temperature:0.2})},params.timeoutMs??60000,params.signal);
  const latencyMs=Date.now()-started;
  if(!res.ok){const body=await res.text().catch(()=>'');return {ok:false,text:null,inputTokens:0,outputTokens:0,cachedTokens:0,usageSource:'locally-estimated',latencyMs,statusCode:res.status,rateLimited:res.status===429,error:'Provider returned HTTP '+res.status+': '+body.slice(0,300)};}
  const d=await res.json() as {choices?:Array<{message?:{content?:string|Array<{text?:string}>}}> ;usage?:{prompt_tokens?:number;completion_tokens?:number;prompt_tokens_details?:{cached_tokens?:number}}};
  const message=d.choices?.[0]?.message as {reasoning?:unknown;reasoning_content?:unknown}|undefined;const raw=d.choices?.[0]?.message?.content??'';const text=typeof raw==='string'?raw:raw.map(p=>p.text??'').join('');
  const u=d.usage;const reported=typeof u?.prompt_tokens==='number'||typeof u?.completion_tokens==='number';
  return {reasoning:[message?.reasoning,message?.reasoning_content].find((v):v is string=>typeof v==='string'&&v.length>0),ok:true,text,inputTokens:reported?(u?.prompt_tokens??0):estimateInput(),outputTokens:reported?(u?.completion_tokens??0):estimateTokens(text),cachedTokens:u?.prompt_tokens_details?.cached_tokens??0,usageSource:reported?'provider-reported':'locally-estimated',latencyMs,statusCode:res.status,rateLimited:false,error:null};
 }catch(err){return {ok:false,text:null,inputTokens:0,outputTokens:0,cachedTokens:0,usageSource:'locally-estimated',latencyMs:Date.now()-started,statusCode:null,rateLimited:false,error:err instanceof Error?err.message:'Provider request failed.'};}
}
