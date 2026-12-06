BEGIN;

CREATE TABLE IF NOT EXISTS telegram_destinations (
 kind text PRIMARY KEY CHECK(kind IN ('channel','group')),
 chat_id bigint NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 255),
 username text,
 enabled boolean NOT NULL DEFAULT true,
 is_forum boolean NOT NULL DEFAULT false,
 settings jsonb NOT NULL DEFAULT '{}'::jsonb,
 last_error text,
 last_posted_at timestamptz,
 updated_by uuid REFERENCES admin_accounts(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_destinations_chat_id_uidx
 ON telegram_destinations(chat_id);

CREATE TABLE IF NOT EXISTS telegram_listing_posts (
 listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
 destination_kind text NOT NULL REFERENCES telegram_destinations(kind) ON DELETE CASCADE,
 chat_id bigint NOT NULL,
 message_id bigint NOT NULL CHECK(message_id > 0),
 thread_id bigint,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','closed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(listing_id,destination_kind)
);

CREATE INDEX IF NOT EXISTS telegram_listing_posts_active_idx
 ON telegram_listing_posts(listing_id) WHERE state='active';

COMMIT;
