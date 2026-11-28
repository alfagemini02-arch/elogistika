BEGIN;

ALTER TABLE telegram_states
 DROP CONSTRAINT IF EXISTS telegram_states_step_check;

ALTER TABLE telegram_states
 ADD CONSTRAINT telegram_states_step_check
 CHECK(step IN ('need_phone','need_name','need_role','verify_contact'));

COMMIT;
