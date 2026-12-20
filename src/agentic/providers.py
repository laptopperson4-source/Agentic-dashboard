import httpx
from .vault import retrieve
DEFAULTS={"openai":{"base_url":"https://api.openai.com/v1"},"openai_compatible":{"base_url":""},"groq":{"base_url":"https://api.groq.com/openai/v1"},"openrouter":{"base_url":"https://openrouter.ai/api/v1"},"nvidia":{"base_url":"https://integrate.api.nvidia.com/v1"},"cloudflare":{"base_url":""}}
class ProviderError(RuntimeError): pass
def _headers(ref): return {"Authorization":"Bearer "+retrieve(ref),"Content-Type":"application/json"}
async def discover(kind,base_url,ref):
 if kind=="google":
  async with httpx.AsyncClient(timeout=25) as c:
   r=await c.get("https://generativelanguage.googleapis.com/v1beta/models",params={"key":retrieve(ref)})
   if r.is_error: raise ProviderError("Google discovery failed (%s): %s"%(r.status_code,r.text[:300]))
   return [{"model_key":m["name"].removeprefix("models/"),"display_name":m.get("displayName",m["name"]),"capabilities":["text","generation"]} for m in r.json().get("models",[]) if "generateContent" in m.get("supportedGenerationMethods",[])]
 base=(base_url or DEFAULTS.get(kind,{}).get("base_url","")).rstrip("/")
 if not base: raise ProviderError("A base URL is required for this provider.")
 async with httpx.AsyncClient(timeout=25) as c:
  r=await c.get(base+"/models",headers=_headers(ref))
  if r.is_error: raise ProviderError("Model discovery failed (%s): %s"%(r.status_code,r.text[:300]))
  return [{"model_key":m["id"],"display_name":m.get("name") or m["id"],"capabilities":["text","chat"]} for m in r.json().get("data",[]) if m.get("id")]
async def complete(kind,base_url,ref,model,messages,max_tokens=2048):
 if kind=="google":
  contents=[{"role":"model" if m["role"]=="assistant" else "user","parts":[{"text":m["content"]}]} for m in messages]
  async with httpx.AsyncClient(timeout=120) as c:
   r=await c.post("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",params={"key":retrieve(ref)},json={"contents":contents,"generationConfig":{"maxOutputTokens":max_tokens}})
   if r.is_error: raise ProviderError("Google generation failed (%s): %s"%(r.status_code,r.text[:400]))
   d=r.json(); text="".join(p.get("text","") for p in d.get("candidates",[{}])[0].get("content",{}).get("parts",[])); u=d.get("usageMetadata",{})
   return {"text":text,"input_tokens":u.get("promptTokenCount",0),"output_tokens":u.get("candidatesTokenCount",0),"usage_source":"provider_reported" if u else "unreported"}
 base=(base_url or DEFAULTS.get(kind,{}).get("base_url","")).rstrip("/")
 async with httpx.AsyncClient(timeout=120) as c:
  r=await c.post(base+"/chat/completions",headers=_headers(ref),json={"model":model,"messages":messages,"max_tokens":max_tokens})
  if r.is_error: raise ProviderError("Completion failed (%s): %s"%(r.status_code,r.text[:500]))
  d=r.json(); u=d.get("usage") or {}; choices=d.get("choices") or []; content=(choices[0].get("message") or {}).get("content","") if choices else ""
  if isinstance(content,list): content="".join(p.get("text","") for p in content if isinstance(p,dict))
  return {"text":content,"input_tokens":u.get("prompt_tokens",0),"output_tokens":u.get("completion_tokens",0),"usage_source":"provider_reported" if u else "unreported"}
