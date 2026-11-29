BEGIN;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS cargo_lots jsonb NOT NULL DEFAULT '[]'::jsonb;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='listings'::regclass AND conname='listings_cargo_lots_array') THEN
  ALTER TABLE listings ADD CONSTRAINT listings_cargo_lots_array CHECK (jsonb_typeof(cargo_lots)='array' AND jsonb_array_length(cargo_lots)<=24);
 END IF;
END $$;

-- Old cargo listings keep their original dimensions and form one end-to-end lot.
UPDATE listings SET cargo_lots=jsonb_build_array(jsonb_build_object(
 'title',title,'pickup_stop',0,'dropoff_stop',jsonb_array_length(stops)-1,
 'weight',weight,'volume',volume,'length',length)) WHERE kind='cargo' AND cargo_lots='[]';

CREATE OR REPLACE FUNCTION cargo_route_compatible(p_cargo uuid,p_truck uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH points AS (
  SELECT s.ordinality, t.route_geom,
   ST_SetSRID(ST_MakePoint((s.value->'point'->>0)::float8,(s.value->'point'->>1)::float8),4326) geom
  FROM listings c JOIN listings t ON t.id=p_truck,
   LATERAL jsonb_array_elements(c.stops) WITH ORDINALITY s
  WHERE c.id=p_cargo AND c.kind='cargo' AND t.kind='truck'
 ), positions AS (
  SELECT *,ST_LineLocatePoint(route_geom,geom) fraction FROM points
 ), ordered AS (
  SELECT *,lag(fraction) OVER(ORDER BY ordinality) previous FROM positions
 )
 SELECT count(*)>=2 AND coalesce(bool_and(ST_DWithin(geom::geography,route_geom::geography,15000)
  AND (previous IS NULL OR fraction>previous)),false) FROM ordered
$$;

CREATE OR REPLACE FUNCTION cargo_intervals(p_cargo uuid,p_truck uuid)
 RETURNS TABLE(a float8,b float8,weight float8,volume float8,length float8) LANGUAGE sql STABLE AS $$
 SELECT ST_LineLocatePoint(t.route_geom,ST_SetSRID(ST_MakePoint((endpoints.pickup->>0)::float8,(endpoints.pickup->>1)::float8),4326)),
  ST_LineLocatePoint(t.route_geom,ST_SetSRID(ST_MakePoint((endpoints.dropoff->>0)::float8,(endpoints.dropoff->>1)::float8),4326)),
  (lot->>'weight')::float8,(lot->>'volume')::float8,(lot->>'length')::float8
 FROM listings c JOIN listings t ON t.id=p_truck,
 LATERAL jsonb_array_elements(c.cargo_lots) lot,
 LATERAL (SELECT c.stops->(lot->>'pickup_stop')::int->'point' pickup,
                 c.stops->(lot->>'dropoff_stop')::int->'point' dropoff) endpoints
 WHERE c.id=p_cargo
$$;

-- Historical reservations that do not follow the truck route remain reserved
-- conservatively along the whole trip. A migration must never free their load.
CREATE OR REPLACE FUNCTION truck_load_intervals(p_truck uuid)
 RETURNS TABLE(a float8,b float8,weight float8,volume float8,length float8) LANGUAGE sql STABLE AS $$
 SELECT i.* FROM bookings r CROSS JOIN LATERAL cargo_intervals(r.cargo_id,p_truck) i
 WHERE r.truck_id=p_truck AND r.status IN('accepted','loaded') AND cargo_route_compatible(r.cargo_id,p_truck)
 UNION ALL
 SELECT 0::float8,1::float8,c.weight,c.volume,c.length FROM bookings r JOIN listings c ON c.id=r.cargo_id
 WHERE r.truck_id=p_truck AND r.status IN('accepted','loaded') AND NOT cargo_route_compatible(r.cargo_id,p_truck)
$$;

CREATE OR REPLACE FUNCTION route_capacity_available(p_cargo uuid,p_truck uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t listings; fits boolean;
BEGIN
 SELECT * INTO t FROM listings WHERE id=p_truck AND kind='truck';
 IF NOT FOUND OR NOT cargo_route_compatible(p_cargo,p_truck) THEN RETURN false; END IF;
 WITH loads AS (
  SELECT * FROM truck_load_intervals(p_truck)
  UNION ALL SELECT * FROM cargo_intervals(p_cargo,p_truck)
 ), boundaries AS (SELECT DISTINCT a FROM loads)
 SELECT NOT EXISTS(SELECT 1 FROM boundaries p WHERE
  coalesce((SELECT sum(weight) FROM loads WHERE a<=p.a AND b>p.a),0)>t.weight+0.000001 OR
  coalesce((SELECT sum(volume) FROM loads WHERE a<=p.a AND b>p.a),0)>t.volume+0.000001 OR
  coalesce((SELECT sum(length) FROM loads WHERE a<=p.a AND b>p.a),0)>t.length+0.000001) INTO fits;
 RETURN fits;
END $$;

CREATE OR REPLACE FUNCTION refresh_truck_capacity(p_truck uuid) RETURNS void LANGUAGE sql AS $$
 WITH loads AS (SELECT * FROM truck_load_intervals(p_truck)), peaks AS (
  SELECT coalesce(max((SELECT sum(x.weight) FROM loads x WHERE x.a<=p.a AND x.b>p.a)),0) weight,
   coalesce(max((SELECT sum(x.volume) FROM loads x WHERE x.a<=p.a AND x.b>p.a)),0) volume,
   coalesce(max((SELECT sum(x.length) FROM loads x WHERE x.a<=p.a AND x.b>p.a)),0) length FROM loads p
 )
 UPDATE listings t SET free_weight=greatest(0,t.weight-p.weight),free_volume=greatest(0,t.volume-p.volume),
  free_length=greatest(0,t.length-p.length),updated_at=now() FROM peaks p WHERE t.id=p_truck
$$;

CREATE OR REPLACE FUNCTION assert_booking_available(p_cargo uuid,p_truck uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c listings; t listings;
BEGIN
 SELECT * INTO c FROM listings WHERE id=p_cargo;
 SELECT * INTO t FROM listings WHERE id=p_truck;
 IF c.status<>'active' OR t.status<>'active' OR c.expires_at<=now() OR t.expires_at<=now() THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM users WHERE id IN(c.owner_id,t.owner_id) AND (suspended OR phone_verified_at IS NULL OR NOT onboarding_complete)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF abs(extract(epoch FROM(c.departure-t.departure)))>86400 THEN RAISE EXCEPTION 'DEPARTURE'; END IF;
 IF c.body<>t.body OR c.loading<>t.loading OR c.payment<>t.payment THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 IF c.body='ref' AND (c.temp_min IS NULL OR c.temp_max IS NULL OR t.temp_min IS NULL OR t.temp_max IS NULL OR t.temp_min>c.temp_min OR t.temp_max<c.temp_max) THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 IF EXISTS(SELECT 1 FROM bookings r JOIN listings other ON other.id=r.cargo_id WHERE r.truck_id=t.id AND r.status IN('accepted','loaded') AND (NOT t.dogruz OR NOT c.dogruz OR NOT other.dogruz)) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
 IF NOT cargo_route_compatible(c.id,t.id) THEN RAISE EXCEPTION 'ROUTE'; END IF;
 IF NOT route_capacity_available(c.id,t.id) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
END $$;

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
 PERFORM assert_booking_available(c.id,t.id);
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
 SELECT * INTO b FROM bookings WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 -- Same lock order as offer_booking and close_listing: listings, then bookings.
 PERFORM id FROM listings WHERE id IN(b.cargo_id,b.truck_id) ORDER BY id FOR UPDATE;
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 SELECT * INTO c FROM listings WHERE id=b.cargo_id;
 SELECT * INTO t FROM listings WHERE id=b.truck_id;
 IF p_actor NOT IN(c.owner_id,t.owner_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_action='accepted' THEN
  IF p_actor=b.requester_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF b.status<>'pending' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  PERFORM assert_booking_available(c.id,t.id);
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
  IF b.status='accepted' THEN UPDATE listings SET status=CASE WHEN expires_at>now() THEN 'active' ELSE 'closed' END,updated_at=now() WHERE id=c.id; END IF;
 ELSE RAISE EXCEPTION 'CONFLICT';
 END IF;
 UPDATE bookings SET status=p_action,updated_at=now() WHERE id=b.id RETURNING to_jsonb(bookings.*) INTO result;
 PERFORM refresh_truck_capacity(t.id);
 INSERT INTO events(user_id,event_id,booking_id,action,result) VALUES(p_actor,p_event,p_id,p_action,result);
 RETURN result;
END $$;

DO $$ DECLARE trip record; BEGIN
 FOR trip IN SELECT id FROM listings WHERE kind='truck' LOOP PERFORM refresh_truck_capacity(trip.id); END LOOP;
END $$;
COMMIT;
