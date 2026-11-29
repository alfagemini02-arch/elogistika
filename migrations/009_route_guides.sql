BEGIN;

ALTER TABLE listings
  ADD COLUMN IF NOT EXISTS route_guides jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE listings
SET route_guides='[]'::jsonb
WHERE route_guides IS NULL;

DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='listings'::regclass AND conname='listings_route_guides_array') THEN
  ALTER TABLE listings ADD CONSTRAINT listings_route_guides_array
   CHECK (jsonb_typeof(route_guides)='array' AND jsonb_array_length(route_guides)<=20);
 END IF;
END $$;

COMMIT;
