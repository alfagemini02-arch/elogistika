BEGIN;

ALTER TABLE listings
 ADD COLUMN IF NOT EXISTS price_currency text NOT NULL DEFAULT 'UZS'
  CHECK(price_currency IN ('UZS','USD','EUR','RUB','KZT')),
 ADD COLUMN IF NOT EXISTS price_label text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS vehicle_count integer NOT NULL DEFAULT 1
  CHECK(vehicle_count BETWEEN 1 AND 100),
 ADD COLUMN IF NOT EXISTS weight_scope text NOT NULL DEFAULT 'total'
  CHECK(weight_scope IN ('total','per_vehicle')),
 ADD COLUMN IF NOT EXISTS requirements jsonb NOT NULL DEFAULT '{}'::jsonb,
 ADD COLUMN IF NOT EXISTS source_text text NOT NULL DEFAULT '';

ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_volume_check;
ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_length_check;
ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_free_volume_check;
ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_free_length_check;
ALTER TABLE listings ADD CONSTRAINT listings_volume_check CHECK(volume>=0 AND volume<=300);
ALTER TABLE listings ADD CONSTRAINT listings_length_check CHECK(length>=0 AND length<=30);
ALTER TABLE listings ADD CONSTRAINT listings_free_volume_check CHECK(free_volume>=0 AND free_volume<=volume);
ALTER TABLE listings ADD CONSTRAINT listings_free_length_check CHECK(free_length>=0 AND free_length<=length);

CREATE TABLE IF NOT EXISTS contact_requests (
 id uuid PRIMARY KEY,
 listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
 requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 message text NOT NULL CHECK(length(message) BETWEEN 1 AND 500),
 status text NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','read','replied','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(requester_id<>owner_id)
);
CREATE INDEX IF NOT EXISTS contact_requests_owner ON contact_requests(owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS contact_requests_requester ON contact_requests(requester_id,created_at DESC);

ALTER TABLE telegram_states DROP CONSTRAINT IF EXISTS telegram_states_step_check;
ALTER TABLE telegram_states ADD CONSTRAINT telegram_states_step_check CHECK(step IN (
 'need_phone','need_name','need_role','verify_contact',
 'bot_origin','bot_destination','bot_title','bot_weight','bot_body',
 'bot_vehicle_count','bot_price','bot_payment','bot_details','bot_confirm',
 'contact_reply'
));

CREATE TABLE IF NOT EXISTS driver_tracking_sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 truck_listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
 booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
 token_hash text NOT NULL UNIQUE,
 visibility text NOT NULL DEFAULT 'market' CHECK(visibility IN ('market','trip')),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','stopped')),
 started_at timestamptz NOT NULL DEFAULT now(),
 ended_at timestamptz,
 last_point jsonb,
 last_at timestamptz,
 last_speed double precision,
 last_heading double precision
);

CREATE UNIQUE INDEX IF NOT EXISTS driver_tracking_one_active
 ON driver_tracking_sessions(user_id,truck_listing_id)
 WHERE status='active';

CREATE TABLE IF NOT EXISTS driver_location_points (
 session_id uuid NOT NULL REFERENCES driver_tracking_sessions(id) ON DELETE CASCADE,
 recorded_at timestamptz NOT NULL,
 point jsonb NOT NULL,
 speed double precision,
 heading double precision,
 accuracy double precision,
 PRIMARY KEY(session_id,recorded_at)
);
CREATE INDEX IF NOT EXISTS driver_location_points_recent
 ON driver_location_points(session_id,recorded_at DESC);

COMMIT;
