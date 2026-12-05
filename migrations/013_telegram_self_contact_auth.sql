BEGIN;

ALTER TABLE telegram_states
 ADD COLUMN IF NOT EXISTS contact_prompt_message_id bigint;

ALTER TABLE telegram_states
 DROP CONSTRAINT IF EXISTS telegram_states_contact_prompt_message_id_check;

ALTER TABLE telegram_states
 ADD CONSTRAINT telegram_states_contact_prompt_message_id_check
 CHECK(contact_prompt_message_id IS NULL OR contact_prompt_message_id > 0);

COMMIT;
