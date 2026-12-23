CREATE TABLE links (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  label TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (a < b),
  UNIQUE (workspace_id, a, b)
);
CREATE INDEX links_a ON links(workspace_id, a);
CREATE INDEX links_b ON links(workspace_id, b);
