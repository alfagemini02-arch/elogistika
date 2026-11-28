BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_complete boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_username text;

-- Old versions allowed the same manually entered phone on several profiles.
-- Keep the oldest Telegram-linked owner first and require the others to verify again.
WITH ranked_phones AS (
 SELECT id,
        row_number() OVER (
         PARTITION BY phone
         ORDER BY (telegram_id IS NOT NULL) DESC, created_at, id
        ) AS position
 FROM users
 WHERE phone <> ''
)
UPDATE users u
SET phone = ''
FROM ranked_phones r
WHERE u.id = r.id AND r.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_unique
 ON users(phone) WHERE phone <> '';

UPDATE users
SET phone_verified_at = COALESCE(phone_verified_at, now()),
    onboarding_complete = true
WHERE telegram_id IS NOT NULL
  AND phone ~ '^\+998[0-9]{9}$';

CREATE TABLE IF NOT EXISTS phone_verifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 phone text NOT NULL,
 name text NOT NULL,
 password_hash text NOT NULL,
 link_token_hash text NOT NULL UNIQUE,
 code_hash text,
 telegram_id bigint,
 chat_id bigint,
 attempts integer NOT NULL DEFAULT 0,
 expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
 code_expires_at timestamptz,
 used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS phone_verifications_phone ON phone_verifications(phone, created_at DESC);
CREATE INDEX IF NOT EXISTS phone_verifications_expiry ON phone_verifications(expires_at) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS telegram_states (
 telegram_id bigint PRIMARY KEY,
 chat_id bigint NOT NULL,
 step text NOT NULL CHECK(step IN ('need_phone','need_name','need_role','verify_contact')),
 challenge_id uuid REFERENCES phone_verifications(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telegram_updates (
 update_id bigint PRIMARY KEY,
 processed_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
