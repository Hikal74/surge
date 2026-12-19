CREATE TABLE api_keys (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('push', 'read', 'write')),
  hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX api_keys_ws ON api_keys(workspace_id);

CREATE TRIGGER api_keys_member_gone AFTER DELETE ON members
BEGIN
  DELETE FROM api_keys WHERE workspace_id = OLD.workspace_id AND user_id = OLD.user_id;
END;
