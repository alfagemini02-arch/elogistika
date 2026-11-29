BEGIN;
CREATE OR REPLACE FUNCTION close_listing(p_id uuid,p_actor uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE l listings;
BEGIN
 SELECT * INTO l FROM listings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF l.owner_id<>p_actor THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF EXISTS(SELECT 1 FROM bookings WHERE (cargo_id=p_id OR truck_id=p_id) AND status IN('accepted','loaded')) THEN RAISE EXCEPTION 'ACTIVE_BOOKING'; END IF;
 UPDATE listings SET status='closed',updated_at=now(),gps_at=NULL WHERE id=p_id;
 UPDATE users SET tracking_trip=NULL WHERE tracking_trip=p_id;
 UPDATE bookings SET status='cancelled',updated_at=now() WHERE (cargo_id=p_id OR truck_id=p_id) AND status='pending';
 RETURN true;
END $$;
COMMIT;
