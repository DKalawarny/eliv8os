-- Two reporting views (065) could be read by anyone with the public key, and
-- anon held delete on them. Only the service role needs them (2 Dec 2026).
revoke all on public.wayout_where_from from anon, authenticated, public;
revoke all on public.wayout_locations_written from anon, authenticated, public;
