BEGIN;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS stops jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE listings SET stops=jsonb_build_array(jsonb_build_object('label',origin,'point',pickup,'note',''),jsonb_build_object('label',destination,'point',dropoff,'note','')) WHERE stops='[]'::jsonb;
COMMIT;
