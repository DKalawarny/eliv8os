-- How far people got through Unstuck Map in the last 30 days (migration 106).
-- Run: supabase db query --linked -f scripts/wayout-dropoff.sql
-- intake_card n = part × 100 + card (305 = part 3, card 6).
select step, n, visits
  from public.wayout_dropoff
 order by array_position(array['home','stuck','check_q','check_result','check_continue',
   'intake_card','intake_wall','enter_open','enter_sent','plan_seen','path_open'], step), n nulls first;
