-- E-Logistika initial schema. Safe to run again; future schema changes need migrations.
BEGIN;
CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, password_hash text,
 telegram_id bigint UNIQUE, name text NOT NULL, phone text NOT NULL DEFAULT '',
 role text NOT NULL DEFAULT 'shipper' CHECK(role IN ('driver','shipper','dispatcher')),
 verified boolean NOT NULL DEFAULT false, admin boolean NOT NULL DEFAULT false,
 suspended boolean NOT NULL DEFAULT false, tracking_trip uuid,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days'
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS listings (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('cargo','truck')),
 title text NOT NULL, origin text NOT NULL, destination text NOT NULL,
 pickup jsonb NOT NULL, dropoff jsonb NOT NULL, position jsonb NOT NULL, route jsonb NOT NULL,
 route_kind text NOT NULL CHECK(route_kind IN ('road','approximate')), distance_km double precision NOT NULL,
 weight double precision NOT NULL CHECK(weight>0 AND weight<=100), volume double precision NOT NULL CHECK(volume>0 AND volume<=300), length double precision NOT NULL CHECK(length>0 AND length<=30),
 free_weight double precision NOT NULL CHECK(free_weight>=0 AND free_weight<=weight),
 free_volume double precision NOT NULL CHECK(free_volume>=0 AND free_volume<=volume),
 free_length double precision NOT NULL CHECK(free_length>=0 AND free_length<=length),
 body text NOT NULL, vehicle text NOT NULL, payment text NOT NULL, payment_term text NOT NULL,
 price integer NOT NULL CHECK(price>=0), departure timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 dogruz boolean NOT NULL DEFAULT false, urgent boolean NOT NULL DEFAULT false,
 description text NOT NULL DEFAULT '', plate text NOT NULL DEFAULT '', loading text NOT NULL DEFAULT 'rear',
 temp_min double precision, temp_max double precision, gps_at timestamptz,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','booked','delivered','closed')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listings_owner ON listings(owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS listings_feed ON listings(kind,created_at DESC) WHERE status='active';
CREATE INDEX IF NOT EXISTS listings_expiry ON listings(expires_at) WHERE status='active';
CREATE TABLE IF NOT EXISTS bookings (
 id uuid PRIMARY KEY, cargo_id uuid NOT NULL REFERENCES listings(id), truck_id uuid NOT NULL REFERENCES listings(id),
 requester_id uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'pending'
 CHECK(status IN ('pending','accepted','loaded','delivered','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bookings_pair ON bookings(cargo_id,truck_id) WHERE status IN ('pending','accepted','loaded');
CREATE UNIQUE INDEX IF NOT EXISTS bookings_cargo_reserved ON bookings(cargo_id) WHERE status IN ('accepted','loaded');
CREATE INDEX IF NOT EXISTS bookings_truck ON bookings(truck_id,status);
CREATE INDEX IF NOT EXISTS bookings_requester ON bookings(requester_id);
CREATE TABLE IF NOT EXISTS events (
 user_id uuid NOT NULL REFERENCES users(id), event_id uuid NOT NULL, booking_id uuid NOT NULL REFERENCES bookings(id),
 action text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,event_id)
);
CREATE TABLE IF NOT EXISTS reviews (
 booking_id uuid NOT NULL REFERENCES bookings(id), author_id uuid NOT NULL REFERENCES users(id),
 target_id uuid NOT NULL REFERENCES users(id), rating integer NOT NULL CHECK(rating BETWEEN 1 AND 5),
 comment text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(booking_id,author_id)
);
CREATE INDEX IF NOT EXISTS reviews_target ON reviews(target_id);
CREATE TABLE IF NOT EXISTS reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES users(id), listing_id uuid NOT NULL REFERENCES listings(id),
 reason text NOT NULL, resolved boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reports_pending ON reports(created_at DESC) WHERE NOT resolved;
CREATE TABLE IF NOT EXISTS rate_limits (key text PRIMARY KEY, hits integer NOT NULL, reset_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(reset_at);

CREATE TABLE IF NOT EXISTS telegram_states (
 telegram_id bigint PRIMARY KEY, chat_id bigint NOT NULL,
 step text NOT NULL, challenge_id uuid,
 contact_prompt_message_id bigint, draft jsonb NOT NULL DEFAULT '{}'::jsonb,
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION offer_booking(p_id uuid,p_actor uuid,p_cargo uuid,p_truck uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c listings; t listings; b bookings;
BEGIN
 PERFORM id FROM listings WHERE id IN(p_cargo,p_truck) ORDER BY id FOR UPDATE;
 SELECT * INTO c FROM listings WHERE id=p_cargo;
 SELECT * INTO t FROM listings WHERE id=p_truck;
 IF c.id IS NULL OR t.id IS NULL OR c.kind<>'cargo' OR t.kind<>'truck' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF c.owner_id=t.owner_id OR p_actor NOT IN(c.owner_id,t.owner_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO b FROM bookings WHERE id=p_id;
 IF b.id IS NOT NULL THEN
  IF b.requester_id<>p_actor OR b.cargo_id<>p_cargo OR b.truck_id<>p_truck THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  RETURN to_jsonb(b);
 END IF;
 IF c.status<>'active' OR t.status<>'active' OR c.expires_at<=now() OR t.expires_at<=now() THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM users WHERE id IN(c.owner_id,t.owner_id) AND suspended) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF c.weight>t.free_weight+0.000001 OR c.volume>t.free_volume+0.000001 OR c.length>t.free_length+0.000001 THEN RAISE EXCEPTION 'CAPACITY'; END IF;
 IF c.body<>t.body OR c.loading<>t.loading OR c.payment<>t.payment THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 IF NOT t.dogruz AND EXISTS(SELECT 1 FROM bookings WHERE truck_id=t.id AND status IN('accepted','loaded')) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
 IF c.body='ref' AND (c.temp_min IS NULL OR c.temp_max IS NULL OR t.temp_min IS NULL OR t.temp_max IS NULL OR t.temp_min>c.temp_min OR t.temp_max<c.temp_max) THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 INSERT INTO bookings(id,cargo_id,truck_id,requester_id) VALUES(p_id,p_cargo,p_truck,p_actor) RETURNING * INTO b;
 RETURN to_jsonb(b);
END $$;

CREATE OR REPLACE FUNCTION change_booking(p_id uuid,p_actor uuid,p_action text,p_event uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b bookings; c listings; t listings; e events; result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||p_event::text,0));
 SELECT * INTO e FROM events WHERE user_id=p_actor AND event_id=p_event;
 IF FOUND THEN
  IF e.booking_id<>p_id OR e.action<>p_action THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  RETURN e.result;
 END IF;
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM id FROM listings WHERE id IN(b.cargo_id,b.truck_id) ORDER BY id FOR UPDATE;
 SELECT * INTO c FROM listings WHERE id=b.cargo_id;
 SELECT * INTO t FROM listings WHERE id=b.truck_id;
 IF p_actor NOT IN(c.owner_id,t.owner_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action='accepted' THEN
  IF p_actor=b.requester_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF b.status<>'pending' OR c.status<>'active' OR t.status<>'active' OR c.expires_at<=now() OR t.expires_at<=now() THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
  IF EXISTS(SELECT 1 FROM users WHERE id IN(c.owner_id,t.owner_id) AND suspended) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF c.weight>t.free_weight+0.000001 OR c.volume>t.free_volume+0.000001 OR c.length>t.free_length+0.000001 THEN RAISE EXCEPTION 'CAPACITY'; END IF;
  IF NOT t.dogruz AND EXISTS(SELECT 1 FROM bookings WHERE truck_id=t.id AND status IN('accepted','loaded')) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
  UPDATE listings SET free_weight=greatest(0,free_weight-c.weight),free_volume=greatest(0,free_volume-c.volume),free_length=greatest(0,free_length-c.length),updated_at=now() WHERE id=t.id;
  UPDATE listings SET status='booked',updated_at=now() WHERE id=c.id;
 ELSIF p_action='loaded' THEN
  IF p_actor<>t.owner_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF b.status<>'accepted' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_action='delivered' THEN
  IF p_actor<>c.owner_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF b.status<>'loaded' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  UPDATE listings SET status='delivered',updated_at=now() WHERE id=c.id;
 ELSIF p_action='cancelled' THEN
  IF b.status NOT IN('pending','accepted') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF b.status='accepted' THEN UPDATE listings SET status='active',updated_at=now() WHERE id=c.id; END IF;
 ELSE RAISE EXCEPTION 'CONFLICT';
 END IF;
 IF p_action='delivered' OR (p_action='cancelled' AND b.status='accepted') THEN
  UPDATE listings SET free_weight=least(weight,free_weight+c.weight),free_volume=least(volume,free_volume+c.volume),free_length=least(length,free_length+c.length),updated_at=now() WHERE id=t.id;
 END IF;
 UPDATE bookings SET status=p_action,updated_at=now() WHERE id=b.id RETURNING to_jsonb(bookings.*) INTO result;
 INSERT INTO events(user_id,event_id,booking_id,action,result) VALUES(p_actor,p_event,p_id,p_action,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION close_listing(p_id uuid,p_actor uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE l listings;
BEGIN
 SELECT * INTO l FROM listings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF l.owner_id<>p_actor AND NOT EXISTS(SELECT 1 FROM users WHERE id=p_actor AND admin AND NOT suspended) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF EXISTS(SELECT 1 FROM bookings WHERE (cargo_id=p_id OR truck_id=p_id) AND status IN('accepted','loaded')) THEN RAISE EXCEPTION 'ACTIVE_BOOKING'; END IF;
 UPDATE listings SET status='closed',updated_at=now(),gps_at=NULL WHERE id=p_id;
 UPDATE users SET tracking_trip=NULL WHERE tracking_trip=p_id;
 RETURN true;
END $$;
COMMIT;

-- POSTGIS: Neon supports this extension. Core transaction tests run the section above.
CREATE EXTENSION IF NOT EXISTS postgis;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS pickup_geom geometry(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint((pickup->>0)::float8,(pickup->>1)::float8),4326)) STORED;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS dropoff_geom geometry(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint((dropoff->>0)::float8,(dropoff->>1)::float8),4326)) STORED;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS route_geom geometry(LineString,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_GeomFromGeoJSON('{"type":"LineString","coordinates":'||route::text||'}'),4326)) STORED;
CREATE INDEX IF NOT EXISTS listings_pickup_geo ON listings USING gist((pickup_geom::geography)) WHERE status='active';
CREATE INDEX IF NOT EXISTS listings_dropoff_geo ON listings USING gist((dropoff_geom::geography)) WHERE status='active';
CREATE INDEX IF NOT EXISTS listings_route_geo ON listings USING gist((route_geom::geography)) WHERE kind='truck' AND status='active';
