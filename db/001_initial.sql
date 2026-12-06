CREATE TABLE users (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,32}$'),
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE auth_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE problems (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,topic TEXT NOT NULL,difficulty TEXT NOT NULL,
 statement TEXT NOT NULL,starter_code TEXT NOT NULL,cases JSONB NOT NULL,hints JSONB NOT NULL
);
CREATE TABLE interview_sessions (
 id UUID PRIMARY KEY,user_id UUID NOT NULL REFERENCES users(id),problem_id TEXT NOT NULL REFERENCES problems(id),
 stage TEXT NOT NULL DEFAULT 'intro' CHECK(stage IN ('intro','approach','coding','followup','finished')),
 deadline TIMESTAMPTZ NOT NULL DEFAULT now()+interval '20 minutes',code TEXT NOT NULL CHECK(length(code)<=30000),
 answers JSONB NOT NULL DEFAULT '{}',hint_level INTEGER NOT NULL DEFAULT 0 CHECK(hint_level BETWEEN 0 AND 3),
 version INTEGER NOT NULL DEFAULT 1,feedback JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_owner_recent ON interview_sessions(user_id,created_at DESC);
CREATE TABLE submissions (
 id UUID PRIMARY KEY,user_id UUID NOT NULL REFERENCES users(id),session_id UUID NOT NULL REFERENCES interview_sessions(id),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','complete','cancelled','failed')),
 code TEXT NOT NULL,code_hash TEXT NOT NULL,snapshot_version INTEGER NOT NULL,cases JSONB NOT NULL,request_key UUID NOT NULL,
 lease_token UUID,lease_until TIMESTAMPTZ,attempt INTEGER NOT NULL DEFAULT 0,results JSONB,error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),finished_at TIMESTAMPTZ,UNIQUE(user_id,request_key)
);
CREATE UNIQUE INDEX one_active_submission ON submissions(session_id) WHERE state IN ('queued','running');
CREATE INDEX pending_submissions ON submissions(state,created_at) WHERE state IN ('queued','running');
CREATE TABLE runner_heartbeats(id TEXT PRIMARY KEY,seen_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE coach_questions (
 id UUID PRIMARY KEY,session_id UUID NOT NULL REFERENCES interview_sessions(id),source_version INTEGER NOT NULL,
 payload JSONB NOT NULL,provider TEXT NOT NULL,model TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
