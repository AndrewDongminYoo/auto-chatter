-- Carry recent campaign calls across delivery deletion (#60) without retaining recipient data.
ALTER TABLE public.instagram_connections ADD COLUMN IF NOT EXISTS campaign_carried_calls integer NOT NULL DEFAULT 0;
ALTER TABLE public.instagram_connections ADD COLUMN IF NOT EXISTS campaign_carried_until timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.instagram_connections'::regclass AND conname='instagram_connections_campaign_carried_calls') THEN
    ALTER TABLE public.instagram_connections ADD CONSTRAINT instagram_connections_campaign_carried_calls
      CHECK(campaign_carried_calls>=0);
  END IF;
END $$;
-- As with private reply carry, the deletion functions already lock the connection and the server roles cannot
-- delete delivery rows directly. This updates only non-key columns and the carry leaves with the connection
-- on whole-workspace deletion. Until the latest carried call expires, all calls in the aggregate count.
CREATE OR REPLACE FUNCTION public.carry_deleted_campaign_calls()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.instagram_connections connection
  SET campaign_carried_calls=CASE WHEN connection.campaign_carried_until>now()
      THEN connection.campaign_carried_calls ELSE 0 END+recent.calls,
    campaign_carried_until=greatest(
      CASE WHEN connection.campaign_carried_until>now() THEN connection.campaign_carried_until END,
      recent.until)
  FROM (
    SELECT deleted_row.connection_id,count(*)::integer AS calls,
      max(deleted_row.provider_called_at)+interval '1 hour' AS until
    FROM deleted_campaign_deliveries deleted_row
    WHERE deleted_row.provider_called_at>now()-interval '1 hour'
    GROUP BY deleted_row.connection_id
  ) recent
  WHERE connection.id=recent.connection_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.carry_deleted_campaign_calls() FROM PUBLIC;
DROP TRIGGER IF EXISTS carry_deleted_campaign_calls ON public.campaign_deliveries;
CREATE TRIGGER carry_deleted_campaign_calls
AFTER DELETE ON public.campaign_deliveries
REFERENCING OLD TABLE AS deleted_campaign_deliveries
FOR EACH STATEMENT EXECUTE FUNCTION public.carry_deleted_campaign_calls();
