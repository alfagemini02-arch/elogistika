-- Run only on an isolated database after schema.sql and all migrations.
-- psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/booking-regression.sql
BEGIN;
CREATE FUNCTION pg_temp.check_true(value boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'Test failed: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.expect_error(statement text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE caught text; BEGIN
 BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN caught:=SQLERRM; END;
 IF caught IS NULL OR position(expected IN caught)=0 THEN RAISE EXCEPTION 'Expected %, got %',expected,caught; END IF;
END $$;

DO $$
DECLARE driver uuid:=gen_random_uuid(); shipper uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
 truck uuid:=gen_random_uuid(); first_cargo uuid:=gen_random_uuid(); second_cargo uuid:=gen_random_uuid();
 overlap uuid:=gen_random_uuid(); multi uuid:=gen_random_uuid(); first_booking uuid:=gen_random_uuid();
 second_booking uuid:=gen_random_uuid(); multi_booking uuid:=gen_random_uuid(); event uuid:=gen_random_uuid();
 old_cargo uuid:=gen_random_uuid(); old_booking uuid:=gen_random_uuid();
 quoted_booking uuid:=gen_random_uuid(); terms jsonb;
BEGIN
 INSERT INTO users(id,name,role,phone_verified_at,onboarding_complete) VALUES
 (driver,'Test driver','driver',now(),true),(shipper,'Test shipper','shipper',now(),true),(stranger,'Test stranger','shipper',now(),true);
 INSERT INTO listings(id,owner_id,kind,title,origin,destination,pickup,dropoff,position,route,route_kind,distance_km,
 weight,volume,length,free_weight,free_volume,free_length,body,vehicle,payment,payment_term,price,departure,expires_at,dogruz,stops)
 VALUES(truck,driver,'truck','Test truck','A','C','[65,40]','[67,40]','[65,40]','[[65,40],[66,40],[67,40]]','approximate',170,
 10,30,10,10,30,10,'tent','fura','cash','Delivery',0,now()+interval '1 hour',now()+interval '2 days',true,
 '[{"label":"A","point":[65,40],"note":""},{"label":"B","point":[66,40],"note":""},{"label":"C","point":[67,40],"note":""}]');
 INSERT INTO listings(id,owner_id,kind,title,origin,destination,pickup,dropoff,position,route,route_kind,distance_km,
 weight,volume,length,free_weight,free_volume,free_length,body,vehicle,payment,payment_term,price,departure,expires_at,dogruz,stops,cargo_lots)
 SELECT id,shipper,'cargo','Test cargo','A','C',pickup,dropoff,pickup,jsonb_build_array(pickup,dropoff),'approximate',85,
 8,20,6,8,20,6,'tent','fura','cash','Delivery',0,now()+interval '1 hour',now()+interval '2 days',true,
 jsonb_build_array(jsonb_build_object('label','A','point',pickup,'note',''),jsonb_build_object('label','C','point',dropoff,'note','')),
 '[{"title":"Test","pickup_stop":0,"dropoff_stop":1,"weight":8,"volume":20,"length":6}]'
 FROM (VALUES(first_cargo,'[65,40]'::jsonb,'[66,40]'::jsonb),(second_cargo,'[66,40]'::jsonb,'[67,40]'::jsonb),
 (overlap,'[65.5,40]'::jsonb,'[66.5,40]'::jsonb),(multi,'[65,40]'::jsonb,'[67,40]'::jsonb),
 (old_cargo,'[65,42]'::jsonb,'[67,42]'::jsonb)) fixtures(id,pickup,dropoff);

 PERFORM pg_temp.expect_error(format('SELECT offer_booking(%L,%L,%L,%L)',gen_random_uuid(),stranger,first_cargo,truck),'FORBIDDEN');
 PERFORM offer_booking(first_booking,shipper,first_cargo,truck);
 PERFORM pg_temp.expect_error(format('SELECT change_booking(%L,%L,%L,%L)',first_booking,shipper,'accepted',gen_random_uuid()),'FORBIDDEN');
 PERFORM change_booking(first_booking,driver,'accepted',event);
 PERFORM change_booking(first_booking,driver,'accepted',event);
 PERFORM pg_temp.check_true((SELECT free_weight=2 AND free_volume=10 AND free_length=4 FROM listings WHERE id=truck),'idempotency / three capacity dimensions');
 PERFORM pg_temp.expect_error(format('SELECT change_booking(%L,%L,%L,%L)',first_booking,driver,'loaded',event),'CONFLICT');
 PERFORM pg_temp.expect_error(format('SELECT close_listing(%L,%L)',truck,driver),'ACTIVE_BOOKING');
 PERFORM pg_temp.expect_error(format('SELECT offer_booking(%L,%L,%L,%L)',gen_random_uuid(),shipper,overlap,truck),'CAPACITY');
 PERFORM offer_booking(second_booking,shipper,second_cargo,truck);
 PERFORM change_booking(second_booking,driver,'accepted',gen_random_uuid());
 PERFORM pg_temp.check_true((SELECT free_weight=2 FROM listings WHERE id=truck),'non-overlapping second cargo fits');
 PERFORM change_booking(first_booking,driver,'loaded',gen_random_uuid());
 PERFORM pg_temp.expect_error(format('SELECT change_booking(%L,%L,%L,%L)',first_booking,shipper,'cancelled',gen_random_uuid()),'CONFLICT');
 PERFORM pg_temp.expect_error(format('SELECT change_booking(%L,%L,%L,%L)',first_booking,driver,'delivered',gen_random_uuid()),'FORBIDDEN');
 PERFORM change_booking(first_booking,shipper,'delivered',gen_random_uuid());
 PERFORM pg_temp.check_true((SELECT free_weight=2 FROM listings WHERE id=truck),'remaining segment stays reserved');
 UPDATE listings SET expires_at=now()-interval '1 hour' WHERE id=second_cargo;
 PERFORM change_booking(second_booking,shipper,'cancelled',gen_random_uuid());
 PERFORM pg_temp.check_true((SELECT status='closed' FROM listings WHERE id=second_cargo),'expired cargo not reopened');
 PERFORM pg_temp.check_true((SELECT free_weight=weight AND free_volume=volume AND free_length=length FROM listings WHERE id=truck),'capacity fully restored');

 terms:=jsonb_build_object('price',120000,'payment','cash','payment_term','Yetkazilganda',
  'pickup_from',now()+interval '1 hour','pickup_until',now()+interval '2 hours','note','');
 PERFORM create_dispatch_offer(quoted_booking,shipper,overlap,truck,terms);
 PERFORM update_dispatch_terms(quoted_booking,driver,1,'propose',terms||'{"price":150000}'::jsonb);
 PERFORM pg_temp.expect_error(format('SELECT accept_dispatch_offer(%L,%L,%L,1)',quoted_booking,shipper,gen_random_uuid()),'CONFLICT');
 PERFORM pg_temp.expect_error(format('SELECT accept_dispatch_offer(%L,%L,%L,2)',quoted_booking,driver,gen_random_uuid()),'FORBIDDEN');
 PERFORM accept_dispatch_offer(quoted_booking,shipper,gen_random_uuid(),2);
 PERFORM pg_temp.check_true((SELECT status='accepted' AND quote->>'price'='150000' FROM bookings WHERE id=quoted_booking),'counter terms are agreed and retained');
 event:=gen_random_uuid();
 PERFORM add_logistics_record(event,quoted_booking,driver,'payment','{"amount":50000}'::jsonb);
 PERFORM add_logistics_record(event,quoted_booking,driver,'payment','{"amount":50000}'::jsonb);
 PERFORM pg_temp.check_true((SELECT count(*)=1 FROM trip_records WHERE booking_id=quoted_booking AND kind='payment'),'payment retry is idempotent');
 PERFORM pg_temp.expect_error(format('SELECT add_logistics_record(%L,%L,%L,%L,%L::jsonb)',gen_random_uuid(),quoted_booking,driver,'payment','{"amount":100001}'),'CONFLICT');
 PERFORM pg_temp.expect_error(format('SELECT add_logistics_record(%L,%L,%L,%L,%L::jsonb)',gen_random_uuid(),quoted_booking,shipper,'payment','{"amount":1}'),'FORBIDDEN');
 PERFORM add_logistics_record(gen_random_uuid(),quoted_booking,driver,'wait_start','{"stop":0}');
 PERFORM pg_temp.expect_error(format('SELECT add_logistics_record(%L,%L,%L,%L,%L::jsonb)',gen_random_uuid(),quoted_booking,driver,'wait_start','{"stop":0}'),'CONFLICT');
 PERFORM add_logistics_record(gen_random_uuid(),quoted_booking,driver,'wait_end','{"stop":0}');
 PERFORM pg_temp.check_true(NOT edit_dispatch_listing(truck,driver,0,now(),NULL,''),'active agreement protects listing edits');
 PERFORM change_booking(quoted_booking,driver,'loaded',gen_random_uuid());
 INSERT INTO trip_handover_codes(booking_id,code_hash) VALUES(quoted_booking,'test-code-hash');
 PERFORM pg_temp.check_true(NOT finish_dispatch_handover(quoted_booking,driver,gen_random_uuid(),'wrong'),'wrong handover code does not close the booking');
 event:=gen_random_uuid();
 PERFORM pg_temp.check_true(finish_dispatch_handover(quoted_booking,driver,event,'test-code-hash'),'handover code closes the loaded booking');
 PERFORM pg_temp.check_true(finish_dispatch_handover(quoted_booking,driver,event,'test-code-hash'),'handover retry is idempotent');

 UPDATE listings SET stops=(SELECT stops FROM listings WHERE id=truck),cargo_lots=
 '[{"title":"First","pickup_stop":0,"dropoff_stop":1,"weight":8,"volume":20,"length":6},{"title":"Second","pickup_stop":1,"dropoff_stop":2,"weight":8,"volume":20,"length":6}]' WHERE id=multi;
 PERFORM pg_temp.check_true(route_capacity_available(multi,truck),'multi-lot shipment uses peak, not total');
 PERFORM offer_booking(multi_booking,shipper,multi,truck);
 PERFORM change_booking(multi_booking,driver,'accepted',gen_random_uuid());
 PERFORM pg_temp.check_true((SELECT free_weight=2 FROM listings WHERE id=truck),'multi-lot reserve');
 PERFORM pg_temp.expect_error(format('SELECT add_logistics_record(%L,%L,%L,%L,%L::jsonb)',gen_random_uuid(),multi_booking,stranger,'picked','{"lot":0}'),'FORBIDDEN');
 PERFORM pg_temp.expect_error(format('SELECT add_logistics_record(%L,%L,%L,%L,%L::jsonb)',gen_random_uuid(),multi_booking,shipper,'dropped','{"lot":0}'),'CONFLICT');
 PERFORM add_logistics_record(gen_random_uuid(),multi_booking,driver,'picked','{"lot":0}');
 PERFORM add_logistics_record(gen_random_uuid(),multi_booking,shipper,'dropped','{"lot":0}');
 PERFORM pg_temp.expect_error(format('UPDATE bookings SET status=%L WHERE id=%L','delivered',multi_booking),'LOTS_INCOMPLETE');
 PERFORM change_booking(multi_booking,shipper,'cancelled',gen_random_uuid());
 UPDATE listings SET cargo_lots=jsonb_set(cargo_lots,'{0,dropoff_stop}','2') WHERE id=multi;
 PERFORM pg_temp.check_true(NOT route_capacity_available(multi,truck),'overlapping multi-lot rejected');
 UPDATE listings SET cargo_lots=jsonb_set(cargo_lots,'{0,dropoff_stop}','1'),departure=now()+interval '3 days' WHERE id=multi;
 PERFORM pg_temp.expect_error(format('SELECT offer_booking(%L,%L,%L,%L)',gen_random_uuid(),shipper,multi,truck),'DEPARTURE');
 PERFORM pg_temp.expect_error(format('SELECT offer_booking(%L,%L,%L,%L)',gen_random_uuid(),shipper,old_cargo,truck),'ROUTE');

 -- Simulate an old accepted booking with a route that predates corridor checks.
 INSERT INTO bookings(id,cargo_id,truck_id,requester_id,status) VALUES(old_booking,old_cargo,truck,shipper,'accepted');
 UPDATE listings SET status='booked' WHERE id=old_cargo;
 PERFORM refresh_truck_capacity(truck);
 PERFORM pg_temp.check_true((SELECT free_weight=2 FROM listings WHERE id=truck),'legacy incompatible load remains reserved');
 PERFORM change_booking(old_booking,shipper,'cancelled',gen_random_uuid());
 PERFORM pg_temp.expect_error(format('SELECT close_listing(%L,%L)',truck,stranger),'FORBIDDEN');
 UPDATE listings SET departure=now()+interval '1 hour' WHERE id=multi;
 PERFORM offer_booking(gen_random_uuid(),shipper,multi,truck);
 PERFORM close_listing(truck,driver);
 PERFORM pg_temp.check_true(NOT EXISTS(SELECT 1 FROM bookings WHERE truck_id=truck AND status='pending'),'closing cancels pending offers');
END $$;
ROLLBACK;
