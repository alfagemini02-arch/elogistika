BEGIN;

CREATE TABLE IF NOT EXISTS password_resets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 code_hash text NOT NULL,
 attempts integer NOT NULL DEFAULT 0,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
 used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_resets_user
 ON password_resets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS password_resets_expiry
 ON password_resets(expires_at) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS admin_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 username text NOT NULL UNIQUE,
 name text NOT NULL,
 password_hash text NOT NULL,
 super_admin boolean NOT NULL DEFAULT false,
 disabled boolean NOT NULL DEFAULT false,
 last_login_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT admin_username_format CHECK(username ~ '^[a-z0-9._-]{3,40}$')
);

CREATE TABLE IF NOT EXISTS admin_sessions (
 token_hash text PRIMARY KEY,
 admin_id uuid NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '12 hours',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_sessions_admin ON admin_sessions(admin_id);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_audit (
 id bigserial PRIMARY KEY,
 admin_id uuid REFERENCES admin_accounts(id) ON DELETE SET NULL,
 action text NOT NULL,
 target_type text NOT NULL,
 target_id text,
 details jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_created ON admin_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_admin ON admin_audit(admin_id, created_at DESC);

COMMIT;
