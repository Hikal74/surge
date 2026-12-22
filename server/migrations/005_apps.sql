ALTER TABLE activity ADD COLUMN source TEXT NOT NULL DEFAULT 'user';
ALTER TABLE activity ADD COLUMN data TEXT;
CREATE INDEX activity_ref ON activity(workspace_id, entity, entity_id);

CREATE TABLE apps (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'squares',
  color TEXT NOT NULL DEFAULT 'sky',
  description TEXT,
  source TEXT NOT NULL DEFAULT 'custom' CHECK (source IN ('custom', 'template', 'mod')),
  template TEXT,
  position REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, name)
);

CREATE TABLE app_types (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '[]',
  title_field TEXT,
  views TEXT NOT NULL DEFAULT '[]',
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (app_id, name)
);
CREATE INDEX app_types_ws ON app_types(workspace_id);

CREATE TABLE app_records (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES app_types(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  position REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX app_records_type ON app_records(type_id, position);
CREATE INDEX app_records_ws ON app_records(workspace_id);
