from __future__ import annotations
import os, sqlite3
from pathlib import Path
from contextlib import contextmanager

APP_DIR = Path(os.environ.get("AGENTIC_HOME", Path.home() / ".agentic"))
DB_PATH = APP_DIR / "agentic.db"
SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS providers (id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,base_url TEXT,credential_ref TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,last_status TEXT,last_checked TEXT);
CREATE TABLE IF NOT EXISTS models (id TEXT PRIMARY KEY,provider_id TEXT NOT NULL,model_key TEXT NOT NULL,display_name TEXT NOT NULL,capabilities TEXT NOT NULL DEFAULT '[]',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(provider_id,model_key),FOREIGN KEY(provider_id) REFERENCES providers(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,model_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'idle',current_task_id TEXT,context_json TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY,objective TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',agent_id TEXT,model_id TEXT,result TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,started_at TEXT,completed_at TEXT);
CREATE TABLE IF NOT EXISTS usage (id INTEGER PRIMARY KEY AUTOINCREMENT,provider_id TEXT NOT NULL,model_id TEXT NOT NULL,agent_id TEXT,task_id TEXT,input_tokens INTEGER NOT NULL DEFAULT 0,output_tokens INTEGER NOT NULL DEFAULT 0,total_tokens INTEGER NOT NULL DEFAULT 0,usage_source TEXT NOT NULL DEFAULT 'provider_reported',cost_usd REAL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,message TEXT NOT NULL,agent_id TEXT,task_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
"""
def init_db():
 APP_DIR.mkdir(parents=True,exist_ok=True)
 with connect() as c:
  c.executescript(SCHEMA)
  defaults={"onboarding_complete":"false","max_agents":"12","max_instances_per_model":"4","auto_spawn":"true","role_switching":"true","persistent_recovery":"true","idle_retirement":"true"}
  for k,v in defaults.items(): c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)",(k,v))
@contextmanager
def connect():
 APP_DIR.mkdir(parents=True,exist_ok=True); c=sqlite3.connect(DB_PATH,timeout=30); c.row_factory=sqlite3.Row; c.execute("PRAGMA foreign_keys=ON")
 try: yield c; c.commit()
 except Exception: c.rollback(); raise
 finally: c.close()
def rows(sql,args=()):
 with connect() as c: return [dict(r) for r in c.execute(sql,args).fetchall()]
def row(sql,args=()):
 with connect() as c:
  r=c.execute(sql,args).fetchone(); return dict(r) if r else None
def execute(sql,args=()):
 with connect() as c: return c.execute(sql,args).lastrowid
