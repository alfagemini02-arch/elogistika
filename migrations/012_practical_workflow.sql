BEGIN;
CREATE TABLE IF NOT EXISTS logistics_assets (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('vehicle','address','partner','template')), data jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS logistics_assets_owner ON logistics_assets(owner_id,kind);
CREATE TABLE IF NOT EXISTS listing_questions (
 id uuid PRIMARY KEY, listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
 asker_id uuid NOT NULL REFERENCES users(id), question text NOT NULL CHECK(length(question) BETWEEN 3 AND 1000),
 answer text NOT NULL DEFAULT '' CHECK(length(answer)<=1000), created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_questions_listing ON listing_questions(listing_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS listing_questions_asker ON listing_questions(asker_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS trip_records (
 id uuid PRIMARY KEY, booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES users(id),kind text NOT NULL CHECK(kind IN ('picked','dropped','wait_start','wait_end','payment','document','issue')),
 data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),resolution text,resolved_at timestamptz,resolved_by uuid REFERENCES admin_accounts(id)
);
CREATE INDEX IF NOT EXISTS trip_records_booking ON trip_records(booking_id,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS trip_records_lot ON trip_records(booking_id,kind,(data->>'lot')) WHERE kind IN ('picked','dropped');
CREATE INDEX IF NOT EXISTS trip_records_issues ON trip_records(created_at) WHERE kind='issue' AND resolved_at IS NULL;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;

-- Geographic matching uses coordinates, with text only as a fallback for legacy rows.
CREATE OR REPLACE FUNCTION logistics_place_matches(p_text text,p_point jsonb,p_name text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT p_name='' OR lower(p_text) LIKE '%'||lower(p_name)||'%' OR EXISTS (
 SELECT 1 FROM (VALUES
 ('Toshkent',69.2401,41.2995),('Samarqand',66.9597,39.6542),('Buxoro',64.4286,39.7681),('Jizzax',67.8422,40.1158),
 ('Guliston',68.7842,40.4897),('Qo‘qon',70.9428,40.5286),('Farg‘ona',71.7864,40.3864),('Andijon',72.3442,40.7821),
 ('Namangan',71.6726,40.9983),('Navoiy',65.3792,40.1039),('Qarshi',65.7887,38.8606),('Termiz',67.2783,37.2242),
 ('Urganch',60.6312,41.5506),('Nukus',59.6103,42.4619),('Angren',70.1436,41.0167)) city(name,lon,lat)
 WHERE city.name=p_name AND ST_DWithin(ST_SetSRID(ST_MakePoint((p_point->>0)::float8,(p_point->>1)::float8),4326)::geography,
 ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326)::geography,30000));
$$;
CREATE OR REPLACE FUNCTION notify_dispatch_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO trip_notifications(recipient_id,listing_id,kind)
 SELECT p.user_id,NEW.id,'search_match' FROM logistics_preferences p JOIN users u ON u.id=p.user_id
 WHERE p.route_alert->>'kind'=NEW.kind AND p.user_id<>NEW.owner_id AND NOT u.suspended AND u.telegram_id IS NOT NULL
 AND logistics_place_matches(NEW.origin,NEW.pickup,coalesce(p.route_alert->>'from',''))
 AND logistics_place_matches(NEW.destination,NEW.dropoff,coalesce(p.route_alert->>'to',''));
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION notify_logistics_question() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient uuid;
BEGIN
 IF TG_OP='INSERT' THEN SELECT owner_id INTO recipient FROM listings WHERE id=NEW.listing_id;
 ELSE recipient:=NEW.asker_id; END IF;
 INSERT INTO trip_notifications(recipient_id,listing_id,kind) VALUES(recipient,NEW.listing_id,'question');
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS logistics_question_notification ON listing_questions;
CREATE TRIGGER logistics_question_notification AFTER INSERT OR UPDATE OF answer ON listing_questions FOR EACH ROW EXECUTE FUNCTION notify_logistics_question();
CREATE OR REPLACE FUNCTION notify_logistics_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO trip_notifications(recipient_id,booking_id,kind)
 SELECT CASE WHEN c.owner_id=NEW.actor_id THEN t.owner_id ELSE c.owner_id END,NEW.booking_id,'message'
 FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id WHERE b.id=NEW.booking_id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS logistics_record_notification ON trip_records;
CREATE TRIGGER logistics_record_notification AFTER INSERT ON trip_records FOR EACH ROW EXECUTE FUNCTION notify_logistics_record();
CREATE OR REPLACE FUNCTION add_logistics_record(p_event uuid,p_id uuid,p_actor uuid,p_kind text,p_data jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE b bookings; c listings; t listings; old trip_records; lot int; paid numeric;
BEGIN
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT * INTO c FROM listings WHERE id=b.cargo_id; SELECT * INTO t FROM listings WHERE id=b.truck_id;
 IF p_actor NOT IN(c.owner_id,t.owner_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO old FROM trip_records WHERE id=p_event;
 IF FOUND THEN IF old.booking_id<>p_id OR old.actor_id<>p_actor OR old.kind<>p_kind OR old.data<>p_data THEN RAISE EXCEPTION 'CONFLICT'; END IF; RETURN; END IF;
 IF b.status NOT IN('accepted','loaded','delivered') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 IF (SELECT count(*) FROM trip_records WHERE booking_id=p_id)>=500 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 IF p_kind IN('picked','dropped') THEN
  lot:=(p_data->>'lot')::int;
  IF lot<0 OR lot>=greatest(1,jsonb_array_length(c.cargo_lots)) OR b.status='delivered' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF p_kind='picked' AND p_actor<>t.owner_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_kind='dropped' AND NOT EXISTS(SELECT 1 FROM trip_records WHERE booking_id=p_id AND kind='picked' AND data->>'lot'=p_data->>'lot') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind IN('wait_start','wait_end') THEN
  IF EXISTS(SELECT 1 FROM trip_records WHERE booking_id=p_id AND kind=p_kind AND data->>'stop'=p_data->>'stop') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF p_actor<>t.owner_id OR b.status='delivered' OR (p_data->>'stop')::int>=greatest(2,jsonb_array_length(c.stops)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_kind='wait_end' AND NOT EXISTS(SELECT 1 FROM trip_records WHERE booking_id=p_id AND kind='wait_start' AND data->>'stop'=p_data->>'stop') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind='payment' THEN
  IF p_actor<>t.owner_id OR (p_data->>'amount')::numeric<=0 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT coalesce(sum((data->>'amount')::numeric),0) INTO paid FROM trip_records WHERE booking_id=p_id AND kind='payment';
  IF paid+(p_data->>'amount')::numeric>coalesce((b.quote->>'price')::numeric,c.price) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind='document' THEN
  IF (SELECT count(*) FROM trip_records WHERE booking_id=p_id AND kind='document')>=12 THEN RAISE EXCEPTION 'PHOTO_LIMIT'; END IF;
 ELSIF p_kind<>'issue' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 INSERT INTO trip_records(id,booking_id,actor_id,kind,data) VALUES(p_event,p_id,p_actor,p_kind,p_data);
END $$;
CREATE OR REPLACE FUNCTION replace_logistics_listing(p_id uuid,p_actor uuid,p_revision int,p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE current_row listings; n listings;
BEGIN
 SELECT * INTO current_row FROM listings WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF current_row.revision<>p_revision OR current_row.status<>'active' OR current_row.expires_at<=now() OR p->>'kind'<>current_row.kind THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 IF EXISTS(SELECT 1 FROM bookings WHERE (cargo_id=p_id OR truck_id=p_id) AND status IN('accepted','loaded')) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 n:=jsonb_populate_record(current_row,p);
 UPDATE listings SET title=n.title,origin=n.origin,destination=n.destination,pickup=n.pickup,dropoff=n.dropoff,position=n.pickup,
 stops=n.stops,route_guides=coalesce(p->'route_guides','[]'::jsonb),cargo_lots=coalesce(p->'cargo_lots','[]'::jsonb),route=n.route,route_kind='road',distance_km=n.distance_km,
 weight=n.weight,volume=n.volume,length=n.length,free_weight=n.weight,free_volume=n.volume,free_length=n.length,
 body=n.body,vehicle=n.vehicle,payment=n.payment,payment_term=n.payment_term,price=n.price,departure=n.departure,expires_at=n.departure+interval '48 hours',
 dogruz=n.dogruz,urgent=n.urgent,description=n.description,plate=n.plate,loading=n.loading,temp_min=n.temp_min,temp_max=n.temp_max,
 handling=n.handling,private_handling=n.private_handling,photos=n.photos,revision=current_row.revision+1,updated_at=now() WHERE id=p_id;
 UPDATE bookings SET status='cancelled',cancellation_reason='E’lon ma’lumotlari yangilandi. Yangi shartlar bilan qayta taklif yuboring.',updated_at=now() WHERE (cargo_id=p_id OR truck_id=p_id) AND status='pending';
 SELECT * INTO n FROM listings WHERE id=p_id; RETURN to_jsonb(n);
END $$;
CREATE OR REPLACE FUNCTION guard_logistics_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lot_count int;
BEGIN
 IF NEW.status='delivered' AND OLD.status<>'delivered' THEN
  SELECT jsonb_array_length(cargo_lots) INTO lot_count FROM listings WHERE id=NEW.cargo_id;
  IF lot_count>1 AND (SELECT count(*) FROM trip_records WHERE booking_id=NEW.id AND kind='dropped')<lot_count THEN RAISE EXCEPTION 'LOTS_INCOMPLETE'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS logistics_delivery_guard ON bookings;
CREATE TRIGGER logistics_delivery_guard BEFORE UPDATE OF status ON bookings FOR EACH ROW EXECUTE FUNCTION guard_logistics_delivery();
COMMIT;
