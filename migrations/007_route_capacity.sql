BEGIN;

CREATE OR REPLACE FUNCTION route_capacity_available(p_cargo uuid,p_truck uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c listings; t listings; start_at float8; end_at float8; fits boolean;
BEGIN
 SELECT * INTO c FROM listings WHERE id=p_cargo;
 SELECT * INTO t FROM listings WHERE id=p_truck;
 IF c.id IS NULL OR t.id IS NULL THEN RETURN false; END IF;
 start_at:=ST_LineLocatePoint(t.route_geom,c.pickup_geom);
 end_at:=ST_LineLocatePoint(t.route_geom,c.dropoff_geom);
 IF end_at<=start_at OR NOT ST_DWithin(c.pickup_geom::geography,t.route_geom::geography,15000)
 OR NOT ST_DWithin(c.dropoff_geom::geography,t.route_geom::geography,15000) THEN RETURN false; END IF;
 WITH loads AS (
 SELECT ST_LineLocatePoint(t.route_geom,l.pickup_geom) a,ST_LineLocatePoint(t.route_geom,l.dropoff_geom) b,
 l.weight,l.volume,l.length
 FROM bookings booking JOIN listings l ON l.id=booking.cargo_id
 WHERE booking.truck_id=p_truck AND booking.status IN('accepted','loaded') AND l.id<>p_cargo
 ), boundaries AS (
 SELECT start_at p UNION SELECT a FROM loads WHERE a>start_at AND a<end_at
 UNION SELECT b FROM loads WHERE b>start_at AND b<end_at
 )
 SELECT NOT EXISTS(
 SELECT 1 FROM boundaries point
 WHERE c.weight+coalesce((SELECT sum(weight) FROM loads WHERE a<=point.p AND b>point.p),0)>t.weight+0.000001
 OR c.volume+coalesce((SELECT sum(volume) FROM loads WHERE a<=point.p AND b>point.p),0)>t.volume+0.000001
 OR c.length+coalesce((SELECT sum(length) FROM loads WHERE a<=point.p AND b>point.p),0)>t.length+0.000001
 ) INTO fits;
 RETURN fits;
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
 IF c.status<>'active' OR t.status<>'active' OR c.expires_at<=now() OR t.expires_at<=now() THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM users WHERE id IN(c.owner_id,t.owner_id) AND suspended) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF NOT route_capacity_available(c.id,t.id) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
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
  IF NOT route_capacity_available(c.id,t.id) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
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
  IF b.status='accepted' THEN UPDATE listings SET status=CASE WHEN expires_at>now() THEN 'active' ELSE 'closed' END,updated_at=now() WHERE id=c.id; END IF;
 ELSE RAISE EXCEPTION 'CONFLICT';
 END IF;
 IF p_action='delivered' OR (p_action='cancelled' AND b.status='accepted') THEN
  UPDATE listings SET free_weight=least(weight,free_weight+c.weight),free_volume=least(volume,free_volume+c.volume),free_length=least(length,free_length+c.length),updated_at=now() WHERE id=t.id;
 END IF;
 UPDATE bookings SET status=p_action,updated_at=now() WHERE id=b.id RETURNING to_jsonb(bookings.*) INTO result;

 WITH loads AS (
 SELECT ST_LineLocatePoint(t.route_geom,l.pickup_geom) a,
 ST_LineLocatePoint(t.route_geom,l.dropoff_geom) finish,l.weight,l.volume,l.length
 FROM bookings reservation JOIN listings l ON l.id=reservation.cargo_id
 WHERE reservation.truck_id=t.id AND reservation.status IN('accepted','loaded')
 ), peaks AS (
 SELECT coalesce(max((SELECT sum(x.weight) FROM loads x WHERE x.a<=point.a AND x.finish>point.a)),0) weight,
 coalesce(max((SELECT sum(x.volume) FROM loads x WHERE x.a<=point.a AND x.finish>point.a)),0) volume,
 coalesce(max((SELECT sum(x.length) FROM loads x WHERE x.a<=point.a AND x.finish>point.a)),0) length FROM loads point
 )
 UPDATE listings SET free_weight=greatest(0,t.weight-peaks.weight),
 free_volume=greatest(0,t.volume-peaks.volume),free_length=greatest(0,t.length-peaks.length),updated_at=now()
 FROM peaks WHERE listings.id=t.id;

 INSERT INTO events(user_id,event_id,booking_id,action,result) VALUES(p_actor,p_event,p_id,p_action,result);
 RETURN result;
END $$;


COMMIT;
