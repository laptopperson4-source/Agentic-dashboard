import asyncio,uuid
from . import db
from .providers import complete
ROLE_PROMPTS={"coordinator":"Coordinate the objective. Return clear subtasks and verifiable acceptance criteria.","researcher":"Research the technical question. Separate verified facts, assumptions and recommendations.","developer":"Act as a software engineer. Propose precise code-level changes; never claim files were changed unless tools changed them.","tester":"Design tests and identify failure modes. Never claim tests ran unless execution tools ran them.","reviewer":"Review for correctness, security, integration and maintainability. Prioritise concrete defects."}
class Runtime:
 def __init__(self): self.tasks={}; self.global_sem=asyncio.Semaphore(12); self.model_sems={}
 def event(self,k,m,a=None,t=None): db.execute("INSERT INTO events(kind,message,agent_id,task_id) VALUES(?,?,?,?)",(k,m,a,t))
 async def submit(self,objective,model_id,role="developer"):
  m=db.row("SELECT m.*,p.kind,p.base_url,p.credential_ref,p.enabled provider_enabled FROM models m JOIN providers p ON p.id=m.provider_id WHERE m.id=? AND m.enabled=1",(model_id,))
  if not m or not m["provider_enabled"]: raise ValueError("Selected model or provider is unavailable.")
  aid,tid=str(uuid.uuid4()),str(uuid.uuid4()); name=role.title()+"-"+aid[:6]
  db.execute("INSERT INTO agents(id,name,role,model_id,status,current_task_id) VALUES(?,?,?,?,?,?)",(aid,name,role,model_id,"working",tid))
  db.execute("INSERT INTO tasks(id,objective,status,agent_id,model_id,started_at) VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)",(tid,objective,"running",aid,model_id)); self.event("task.started",name+" started: "+objective[:180],aid,tid)
  task=asyncio.create_task(self._run(m,aid,tid,role,objective)); self.tasks[tid]=task; return {"agent_id":aid,"task_id":tid,"status":"running"}
 async def _run(self,m,aid,tid,role,objective):
  sem=self.model_sems.setdefault(m["id"],asyncio.Semaphore(4))
  try:
   async with self.global_sem,sem: result=await complete(m["kind"],m["base_url"],m["credential_ref"],m["model_key"],[{"role":"system","content":ROLE_PROMPTS.get(role,ROLE_PROMPTS["developer"])},{"role":"user","content":objective}])
   db.execute("UPDATE tasks SET status='completed',result=?,completed_at=CURRENT_TIMESTAMP WHERE id=?",(result["text"],tid)); db.execute("UPDATE agents SET status='idle',current_task_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?",(aid,))
   inp,out=int(result["input_tokens"] or 0),int(result["output_tokens"] or 0); db.execute("INSERT INTO usage(provider_id,model_id,agent_id,task_id,input_tokens,output_tokens,total_tokens,usage_source) VALUES(?,?,?,?,?,?,?,?)",(m["provider_id"],m["id"],aid,tid,inp,out,inp+out,result["usage_source"])); self.event("task.completed","Task completed; %s reported tokens."%(inp+out),aid,tid)
  except Exception as e:
   db.execute("UPDATE tasks SET status='failed',error=?,completed_at=CURRENT_TIMESTAMP WHERE id=?",(str(e)[:1000],tid)); db.execute("UPDATE agents SET status='blocked',current_task_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?",(aid,)); self.event("task.failed",str(e)[:250],aid,tid)
runtime=Runtime()
