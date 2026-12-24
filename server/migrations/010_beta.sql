ALTER TABLE users ADD COLUMN beta_key TEXT;
CREATE UNIQUE INDEX users_beta_key ON users(beta_key) WHERE beta_key IS NOT NULL;
