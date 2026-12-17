CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE rate_hits (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX rate_hits_key_at ON rate_hits(key, at);

CREATE TABLE workspaces (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  tagline TEXT,
  stage TEXT NOT NULL DEFAULT 'idea' CHECK (stage IN ('idea', 'validation', 'mvp', 'launch', 'growth')),
  currency TEXT NOT NULL DEFAULT 'KZT' CHECK (length(currency) = 3),
  cash REAL NOT NULL DEFAULT 0,
  cash_on TEXT,
  share_token TEXT UNIQUE,
  ics_token TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE members (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX members_user ON members(user_id);

CREATE TABLE invites (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX activity_ws ON activity(workspace_id, id);

CREATE TABLE ideas (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  problem TEXT,
  solution TEXT,
  audience TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'exploring', 'validated', 'parked', 'killed')),
  pain INTEGER NOT NULL DEFAULT 0 CHECK (pain BETWEEN 0 AND 5),
  market INTEGER NOT NULL DEFAULT 0 CHECK (market BETWEEN 0 AND 5),
  edge INTEGER NOT NULL DEFAULT 0 CHECK (edge BETWEEN 0 AND 5),
  feasibility INTEGER NOT NULL DEFAULT 0 CHECK (feasibility BETWEEN 0 AND 5),
  passion INTEGER NOT NULL DEFAULT 0 CHECK (passion BETWEEN 0 AND 5),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ideas_ws ON ideas(workspace_id);

CREATE TABLE canvases (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('lean', 'bmc')),
  title TEXT NOT NULL,
  blocks TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(blocks)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX canvases_ws ON canvases(workspace_id);

CREATE TABLE canvas_versions (
  id INTEGER PRIMARY KEY,
  canvas_id INTEGER NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  blocks TEXT NOT NULL CHECK (json_valid(blocks)),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX canvas_versions_canvas ON canvas_versions(canvas_id);

CREATE TABLE contacts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  company TEXT,
  title TEXT,
  email TEXT,
  phone TEXT,
  segment TEXT,
  stage TEXT NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'interviewed', 'pilot', 'customer', 'lost')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contacts_ws ON contacts(workspace_id);

CREATE TABLE hypotheses (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  statement TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'problem' CHECK (kind IN ('problem', 'solution', 'pricing', 'channel', 'other')),
  status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'testing', 'validated', 'invalidated')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX hypotheses_ws ON hypotheses(workspace_id);

CREATE TABLE interviews (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  held_on TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'call' CHECK (channel IN ('call', 'in_person', 'video', 'chat')),
  summary TEXT,
  pains TEXT,
  quotes TEXT,
  signal TEXT NOT NULL DEFAULT 'none' CHECK (signal IN ('strong', 'weak', 'none')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX interviews_ws ON interviews(workspace_id);

CREATE TABLE evidence (
  interview_id INTEGER NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  hypothesis_id INTEGER NOT NULL REFERENCES hypotheses(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL CHECK (verdict IN ('supports', 'refutes')),
  PRIMARY KEY (interview_id, hypothesis_id)
);
CREATE INDEX evidence_hypothesis ON evidence(hypothesis_id);

CREATE TABLE experiments (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  hypothesis_id INTEGER REFERENCES hypotheses(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  method TEXT,
  metric TEXT,
  target REAL,
  result REAL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'running', 'done')),
  outcome TEXT CHECK (outcome IN ('win', 'loss', 'inconclusive')),
  starts_on TEXT,
  ends_on TEXT,
  learnings TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX experiments_ws ON experiments(workspace_id);

CREATE TABLE milestones (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  due_on TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'done')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX milestones_ws ON milestones(workspace_id);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
  due_on TEXT,
  position REAL NOT NULL DEFAULT 0,
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tasks_ws ON tasks(workspace_id, status, position);

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'meeting' CHECK (kind IN ('meeting', 'deadline', 'launch', 'other')),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  location TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (ends_at IS NULL OR ends_at >= starts_at)
);
CREATE INDEX events_ws ON events(workspace_id, starts_at);

CREATE TABLE metrics (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'count' CHECK (unit IN ('count', 'currency', 'percent')),
  goal REAL,
  direction TEXT NOT NULL DEFAULT 'up' CHECK (direction IN ('up', 'down')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, name)
);

CREATE TABLE metric_points (
  id INTEGER PRIMARY KEY,
  metric_id INTEGER NOT NULL REFERENCES metrics(id) ON DELETE CASCADE,
  on_date TEXT NOT NULL,
  value REAL NOT NULL,
  UNIQUE (metric_id, on_date)
);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  on_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount REAL NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL,
  note TEXT,
  recurring INTEGER NOT NULL DEFAULT 0 CHECK (recurring IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX transactions_ws ON transactions(workspace_id, on_date);

CREATE TABLE investors (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  firm TEXT,
  kind TEXT NOT NULL DEFAULT 'angel' CHECK (kind IN ('angel', 'vc', 'accelerator', 'grant', 'other')),
  stage TEXT NOT NULL DEFAULT 'target' CHECK (stage IN ('target', 'contacted', 'meeting', 'diligence', 'committed', 'passed')),
  amount REAL CHECK (amount IS NULL OR amount >= 0),
  email TEXT,
  link TEXT,
  next_step TEXT,
  next_on TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX investors_ws ON investors(workspace_id);

CREATE TABLE slides (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE playbook_steps (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  playbook TEXT NOT NULL,
  step TEXT NOT NULL,
  done_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, playbook, step)
);

CREATE TABLE docs (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES docs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  emoji TEXT,
  position REAL NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX docs_ws ON docs(workspace_id, parent_id);
