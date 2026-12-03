BEGIN;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS handling jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS private_handling jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS quote jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS amendment jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS terms_revision integer NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancellation_reason text;

CREATE TABLE IF NOT EXISTS logistics_preferences (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 vehicle jsonb,
 route_alert jsonb,
 notify_trips boolean NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS logistics_route_alert_kind ON logistics_preferences((route_alert->>'kind')) WHERE route_alert IS NOT NULL;

CREATE TABLE IF NOT EXISTS trip_updates (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK (kind IN ('at_pickup','late','at_dropoff','handed_over','partial','damaged','recipient_absent','message','payment_received')),
 note text NOT NULL DEFAULT '' CHECK (length(note)<=700),
 photo text CHECK (length(photo)<=355000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_updates_booking ON trip_updates(booking_id,created_at DESC,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS trip_milestone_once ON trip_updates(booking_id,kind)
 WHERE kind IN ('at_pickup','at_dropoff','handed_over','payment_received');

CREATE TABLE IF NOT EXISTS trip_notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 booking_id uuid REFERENCES bookings(id) ON DELETE CASCADE,
 listing_id uuid REFERENCES listings(id) ON DELETE CASCADE,
 kind text NOT NULL,
 attempts integer NOT NULL DEFAULT 0,
 ready_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS trip_notifications_ready ON trip_notifications(ready_at,id) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS trip_notifications_booking ON trip_notifications(booking_id,id);
CREATE INDEX IF NOT EXISTS trip_notifications_listing ON trip_notifications(listing_id,id);
CREATE INDEX IF NOT EXISTS trip_notifications_recipient ON trip_notifications(recipient_id,id);

CREATE TABLE IF NOT EXISTS trip_handover_codes (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
 code_hash text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '30 minutes'),
 attempts integer NOT NULL DEFAULT 0,
 used_event uuid
);

CREATE OR REPLACE FUNCTION assert_booking_available(p_cargo uuid,p_truck uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c listings; t listings;
BEGIN
 SELECT * INTO c FROM listings WHERE id=p_cargo;
 SELECT * INTO t FROM listings WHERE id=p_truck;
 IF c.status<>'active' OR t.status<>'active' OR c.expires_at<=now() OR t.expires_at<=now() THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM users WHERE id IN(c.owner_id,t.owner_id) AND (suspended OR phone_verified_at IS NULL OR NOT onboarding_complete)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF c.departure>coalesce((t.handling->>'pickup_until')::timestamptz,t.departure+interval '24 hours')
    OR t.departure>coalesce((c.handling->>'pickup_until')::timestamptz,c.departure+interval '24 hours')
 THEN RAISE EXCEPTION 'DEPARTURE'; END IF;
 IF c.body<>t.body OR (c.loading<>t.loading AND NOT c.handling @> '{"flexible_loading":true}')
   OR (c.payment<>t.payment AND NOT c.handling @> '{"flexible_payment":true}' AND NOT t.handling @> '{"flexible_payment":true}')
 THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 IF c.body='ref' AND (c.temp_min IS NULL OR c.temp_max IS NULL OR t.temp_min IS NULL OR t.temp_max IS NULL OR t.temp_min>c.temp_min OR t.temp_max<c.temp_max)
 THEN RAISE EXCEPTION 'INCOMPATIBLE'; END IF;
 IF EXISTS(SELECT 1 FROM bookings r JOIN listings other ON other.id=r.cargo_id
 WHERE r.truck_id=t.id AND r.status IN('accepted','loaded') AND (NOT t.dogruz OR NOT c.dogruz OR NOT other.dogruz))
 THEN RAISE EXCEPTION 'CAPACITY'; END IF;
 IF NOT cargo_route_compatible(c.id,t.id) THEN RAISE EXCEPTION 'ROUTE'; END IF;
 IF NOT route_capacity_available(c.id,t.id) THEN RAISE EXCEPTION 'CAPACITY'; END IF;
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
  IF p_actor=coalesce((b.quote->>'by')::uuid,b.requester_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF b.status<>'pending' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
   IF b.quote IS NOT NULL AND least((b.quote->>'expires_at')::timestamptz,(b.quote->>'pickup_until')::timestamptz)<=now()
   THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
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

CREATE OR REPLACE FUNCTION create_dispatch_offer(p_id uuid,p_actor uuid,p_cargo uuid,p_truck uuid,p_terms jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
 result:=offer_booking(p_id,p_actor,p_cargo,p_truck);
 IF p_terms IS NOT NULL THEN
  UPDATE bookings SET terms_revision=1,quote=p_terms||jsonb_build_object('by',p_actor,'revision',1,'expires_at',now()+interval '12 hours')
  WHERE id=p_id AND quote IS NULL AND status='pending'
  RETURNING to_jsonb(bookings.*) INTO result;
  IF NOT FOUND THEN SELECT to_jsonb(b) INTO result FROM bookings b WHERE id=p_id; END IF;
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION update_dispatch_terms(p_id uuid,p_actor uuid,p_revision int,p_mode text,p_terms jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b bookings; c listings; t listings; current_terms jsonb; next_terms jsonb; version int;
BEGIN
 SELECT * INTO b FROM bookings WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM id FROM listings WHERE id IN(b.cargo_id,b.truck_id) ORDER BY id FOR UPDATE;
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 SELECT * INTO c FROM listings WHERE id=b.cargo_id;
 SELECT * INTO t FROM listings WHERE id=b.truck_id;
 IF p_actor NOT IN(c.owner_id,t.owner_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF b.status NOT IN('pending','accepted') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 current_terms:=CASE WHEN b.status='pending' THEN b.quote ELSE b.amendment END;
 version:=coalesce((current_terms->>'revision')::int,(b.quote->>'revision')::int,0);
 IF version<>p_revision THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 IF p_mode IN('approve','decline') THEN
  IF b.status<>'accepted' OR current_terms IS NULL
     OR (current_terms->>'by')::uuid=p_actor THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF least((current_terms->>'expires_at')::timestamptz,(current_terms->>'pickup_until')::timestamptz)<=now() THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
  UPDATE bookings SET quote=CASE WHEN p_mode='approve' THEN current_terms ELSE b.quote END,
   amendment=NULL,updated_at=now() WHERE id=p_id;
  INSERT INTO trip_notifications(recipient_id,booking_id,kind)
  VALUES((current_terms->>'by')::uuid,p_id,CASE WHEN p_mode='approve' THEN 'amendment_approved' ELSE 'amendment_declined' END);
 ELSE
  IF p_terms IS NULL OR p_mode<>'propose' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF b.status='pending' AND p_actor=coalesce((current_terms->>'by')::uuid,b.requester_id)
     AND (current_terms IS NULL OR least((current_terms->>'expires_at')::timestamptz,(current_terms->>'pickup_until')::timestamptz)>now())
  THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  version:=greatest(version,b.terms_revision)+1;
  next_terms:=p_terms||jsonb_build_object('by',p_actor,'revision',version,'expires_at',now()+interval '12 hours');
  IF b.status='pending' THEN
   PERFORM assert_booking_available(b.cargo_id,b.truck_id);
   UPDATE bookings SET quote=next_terms,terms_revision=version,updated_at=now() WHERE id=p_id;
  ELSE
   UPDATE bookings SET amendment=next_terms,terms_revision=version,updated_at=now() WHERE id=p_id;
  END IF;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION accept_dispatch_offer(p_id uuid,p_actor uuid,p_event uuid,p_revision int)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE b bookings; old_event events;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||p_event::text,0));
 SELECT * INTO old_event FROM events WHERE user_id=p_actor AND event_id=p_event;
 IF FOUND THEN
  IF old_event.booking_id<>p_id OR old_event.action<>'accepted' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  RETURN old_event.result;
 END IF;
 SELECT * INTO b FROM bookings WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 PERFORM id FROM listings WHERE id IN(b.cargo_id,b.truck_id) ORDER BY id FOR UPDATE;
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 IF coalesce((b.quote->>'revision')::int,0)<>p_revision THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 RETURN change_booking(p_id,p_actor,'accepted',p_event);
END $$;

CREATE OR REPLACE FUNCTION notify_dispatch_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_cargo uuid; owner_truck uuid; sender uuid; event_kind text;
BEGIN
 SELECT owner_id INTO owner_cargo FROM listings WHERE id=NEW.cargo_id;
 SELECT owner_id INTO owner_truck FROM listings WHERE id=NEW.truck_id;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  INSERT INTO trip_notifications(recipient_id,booking_id,kind)
  VALUES(owner_cargo,NEW.id,NEW.status),(owner_truck,NEW.id,NEW.status);
 ELSE
  IF NEW.amendment IS NOT NULL AND NEW.amendment IS DISTINCT FROM OLD.amendment THEN
   sender:=(NEW.amendment->>'by')::uuid; event_kind:='amendment';
  ELSIF NEW.status='pending' AND NEW.quote IS NOT NULL AND NEW.quote IS DISTINCT FROM OLD.quote THEN
   sender:=(NEW.quote->>'by')::uuid; event_kind:=CASE WHEN OLD.quote IS NULL THEN 'offer' ELSE 'counter' END;
  ELSE RETURN NEW;
  END IF;
  INSERT INTO trip_notifications(recipient_id,booking_id,kind)
  VALUES(CASE WHEN sender=owner_cargo THEN owner_truck ELSE owner_cargo END,NEW.id,event_kind);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dispatch_change_notification ON bookings;
CREATE TRIGGER dispatch_change_notification AFTER UPDATE OF quote,amendment,status ON bookings
FOR EACH ROW EXECUTE FUNCTION notify_dispatch_change();

CREATE OR REPLACE FUNCTION notify_dispatch_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO trip_notifications(recipient_id,booking_id,kind)
 SELECT CASE WHEN c.owner_id=NEW.actor_id THEN t.owner_id ELSE c.owner_id END,NEW.booking_id,NEW.kind
 FROM bookings b JOIN listings c ON c.id=b.cargo_id JOIN listings t ON t.id=b.truck_id
 WHERE b.id=NEW.booking_id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dispatch_update_notification ON trip_updates;
CREATE TRIGGER dispatch_update_notification AFTER INSERT ON trip_updates FOR EACH ROW EXECUTE FUNCTION notify_dispatch_update();

CREATE OR REPLACE FUNCTION add_dispatch_update(p_event uuid,p_id uuid,p_actor uuid,p_kind text,p_note text,p_photo text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b bookings; cargo_owner uuid; truck_owner uuid; old trip_updates;
BEGIN
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT owner_id INTO cargo_owner FROM listings WHERE id=b.cargo_id;
 SELECT owner_id INTO truck_owner FROM listings WHERE id=b.truck_id;
 IF p_actor NOT IN(cargo_owner,truck_owner) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT * INTO old FROM trip_updates WHERE id=p_event;
 IF FOUND THEN
  IF old.booking_id<>p_id OR old.actor_id<>p_actor OR old.kind<>p_kind THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  RETURN;
 END IF;
 IF p_kind='payment_received' THEN
  IF b.status<>'delivered' OR p_actor<>truck_owner THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 ELSIF p_kind='message' THEN
  IF b.status NOT IN('pending','accepted','loaded','delivered') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind='at_pickup' THEN
  IF p_actor<>truck_owner OR b.status<>'accepted' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind IN('at_dropoff','handed_over','partial','damaged','recipient_absent') THEN
  IF b.status<>'loaded' OR (p_kind IN('at_dropoff','handed_over') AND p_actor<>truck_owner) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSIF p_kind='late' THEN
  IF p_actor<>truck_owner OR b.status NOT IN('accepted','loaded') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 ELSE RAISE EXCEPTION 'CONFLICT';
 END IF;
 IF p_photo IS NOT NULL AND (SELECT count(*) FROM trip_updates WHERE booking_id=p_id AND photo IS NOT NULL)>=12
 THEN RAISE EXCEPTION 'PHOTO_LIMIT'; END IF;
 INSERT INTO trip_updates(id,booking_id,actor_id,kind,note,photo)
 VALUES(p_event,p_id,p_actor,p_kind,p_note,p_photo) ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION notify_dispatch_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO trip_notifications(recipient_id,listing_id,kind)
 SELECT p.user_id,NEW.id,'search_match'
 FROM logistics_preferences p JOIN users u ON u.id=p.user_id
 WHERE p.route_alert->>'kind'=NEW.kind AND p.user_id<>NEW.owner_id AND NOT u.suspended AND u.telegram_id IS NOT NULL
  AND (p.route_alert->>'from'='' OR lower(p.route_alert->>'from')=lower(NEW.origin))
  AND (p.route_alert->>'to'='' OR lower(p.route_alert->>'to')=lower(NEW.destination))
  AND NOT EXISTS(SELECT 1 FROM trip_notifications n
   WHERE n.recipient_id=p.user_id AND n.kind='search_match' AND n.ready_at>now()-interval '30 minutes');
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dispatch_search_notification ON listings;
CREATE TRIGGER dispatch_search_notification AFTER INSERT ON listings FOR EACH ROW EXECUTE FUNCTION notify_dispatch_search();

CREATE OR REPLACE FUNCTION cancel_dispatch_booking(p_id uuid,p_actor uuid,p_event uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
 result:=change_booking(p_id,p_actor,'cancelled',p_event);
 UPDATE bookings SET cancellation_reason=p_reason WHERE id=p_id AND cancellation_reason IS NULL AND p_reason<>'';
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION finish_dispatch_handover(p_id uuid,p_driver uuid,p_event uuid,p_hash text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE b bookings; c_owner uuid; t_owner uuid; entry trip_handover_codes;
BEGIN
 SELECT * INTO b FROM bookings WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT owner_id INTO c_owner FROM listings WHERE id=b.cargo_id;
 SELECT owner_id INTO t_owner FROM listings WHERE id=b.truck_id;
 IF p_driver<>t_owner THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(c_owner::text||p_event::text,0));
 PERFORM id FROM listings WHERE id IN(b.cargo_id,b.truck_id) ORDER BY id FOR UPDATE;
 SELECT * INTO b FROM bookings WHERE id=p_id FOR UPDATE;
 SELECT * INTO entry FROM trip_handover_codes WHERE booking_id=p_id FOR UPDATE;
 IF entry.used_event=p_event THEN RETURN true; END IF;
 IF b.status<>'loaded' OR entry.booking_id IS NULL OR entry.used_event IS NOT NULL OR entry.expires_at<=now() OR entry.attempts>=5
 THEN RETURN false; END IF;
 UPDATE trip_handover_codes SET attempts=attempts+1 WHERE booking_id=p_id;
 IF entry.code_hash<>p_hash THEN RETURN false; END IF;
 PERFORM change_booking(p_id,c_owner,'delivered',p_event);
 UPDATE trip_handover_codes SET used_event=p_event WHERE booking_id=p_id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION edit_dispatch_listing(p_id uuid,p_actor uuid,p_price int,p_departure timestamptz,p_until text,p_desc text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE l listings;
BEGIN
 SELECT * INTO l FROM listings WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
 IF NOT FOUND OR l.status<>'active' OR EXISTS(
  SELECT 1 FROM bookings b WHERE (b.cargo_id=p_id OR b.truck_id=p_id) AND b.status IN ('accepted','loaded')
 ) THEN RETURN false; END IF;
 UPDATE listings SET price=p_price,departure=p_departure,expires_at=p_departure+interval '48 hours',
  description=p_desc,updated_at=now(),handling=jsonb_strip_nulls(handling||jsonb_build_object('pickup_until',p_until))
 WHERE id=p_id;
 RETURN true;
END $$;

COMMIT;
