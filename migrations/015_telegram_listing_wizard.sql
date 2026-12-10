BEGIN;

ALTER TABLE telegram_states
 ADD COLUMN IF NOT EXISTS draft jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE telegram_states
 DROP CONSTRAINT IF EXISTS telegram_states_step_check;

ALTER TABLE telegram_states
 ADD CONSTRAINT telegram_states_step_check CHECK(step IN (
  'need_phone','need_name','need_role','verify_contact',
  'bot_origin','bot_destination','bot_title','bot_weight','bot_body',
  'bot_vehicle_count','bot_price','bot_payment','bot_details','bot_confirm'
 ));

CREATE INDEX IF NOT EXISTS telegram_states_updated
 ON telegram_states(updated_at);

COMMIT;
