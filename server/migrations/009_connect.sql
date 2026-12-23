CREATE TABLE connections (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  secret BLOB,
  hint TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)),
  every TEXT NOT NULL DEFAULT 'off' CHECK (every IN ('off', 'hour', 'day')),
  state TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'ok', 'failed')),
  last_sync_at TEXT,
  last_error TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX connections_ws ON connections(workspace_id);

CREATE TABLE connection_items (
  connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  ext TEXT NOT NULL,
  record_id INTEGER NOT NULL REFERENCES app_records(id) ON DELETE CASCADE,
  PRIMARY KEY (connection_id, ext)
);

CREATE TABLE spaces (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  layout TEXT NOT NULL DEFAULT '{"windows":[],"wires":[]}',
  position REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX spaces_ws ON spaces(workspace_id, position);

CREATE TABLE media (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml')),
  data BLOB NOT NULL,
  prompt TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX media_ws ON media(workspace_id);
