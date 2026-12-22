CREATE TABLE automations (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  trigger TEXT NOT NULL,
  conditions TEXT NOT NULL DEFAULT '[]',
  steps TEXT NOT NULL DEFAULT '[]',
  hook_hash TEXT UNIQUE,
  hook_hint TEXT,
  state TEXT NOT NULL DEFAULT '{}',
  next_at TEXT,
  paused_reason TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX automations_ws ON automations(workspace_id, enabled);
CREATE INDEX automations_due ON automations(next_at) WHERE next_at IS NOT NULL;

CREATE TABLE automation_runs (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'skipped')),
  cause TEXT NOT NULL,
  steps TEXT NOT NULL DEFAULT '[]',
  ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX automation_runs_a ON automation_runs(automation_id, id);

ALTER TABLE comments ADD COLUMN automation_id INTEGER REFERENCES automations(id) ON DELETE SET NULL;

CREATE TRIGGER automations_member_gone AFTER DELETE ON members
BEGIN
  UPDATE automations SET enabled = 0, paused_reason = 'Its creator left the workspace'
  WHERE workspace_id = OLD.workspace_id AND created_by = OLD.user_id;
END;

DROP TRIGGER notifications_member_gone;
CREATE TABLE notifications_v2 (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mention', 'reply', 'assign', 'automation')),
  ref TEXT,
  summary TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO notifications_v2 SELECT * FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_v2 RENAME TO notifications;
CREATE INDEX notifications_user ON notifications(user_id, workspace_id, id);
CREATE TRIGGER notifications_member_gone AFTER DELETE ON members
BEGIN
  DELETE FROM notifications WHERE workspace_id = OLD.workspace_id AND user_id = OLD.user_id;
END;
