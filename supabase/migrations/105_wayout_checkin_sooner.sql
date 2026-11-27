-- The first check-in comes the day after the plan, not a week later.
--
-- ⭐ Daniel, 26 Nov 2026: "we need it ways sooner". The first stranger from
-- Google to finish a plan (23 Nov) made it and never came back; under the old
-- rule nothing would have reached them for seven days.
--
-- New rhythm, still ONE view deciding who is due:
--   first check-in   after 20 quiet hours (the 9am run catches yesterday's plans)
--   second           after 3 quiet days
--   third onward     after 7 quiet days, as before
-- Still stops itself after 6, still skips anyone who just did something.
create or replace view public.wayout_checkin_due as
select
  s.id                as session_id,
  s.user_id,
  u.email,
  s.answers ->> 'name' as name,
  s.checkin_count,
  greatest(
    coalesce(s.checkin_at,   'epoch'::timestamptz),
    coalesce(s.updated_at,   'epoch'::timestamptz)
  )                   as last_touch
from public.wayout_sessions s
join auth.users u on u.id = s.user_id
where s.status = 'complete'
  and s.checkin_opted_out = false
  and u.email is not null
  and s.map is not null
  and greatest(
        coalesce(s.checkin_at, 'epoch'::timestamptz),
        coalesce(s.updated_at, 'epoch'::timestamptz)
      ) < now() - case
            when s.checkin_count = 0 then interval '20 hours'
            when s.checkin_count = 1 then interval '3 days'
            else interval '7 days'
          end
  and s.checkin_count < 6;

comment on view public.wayout_checkin_due is
  'Plans quiet for 20h (first), 3 days (second), then 7 days; not opted out; fewer than 6 sent.';

-- 🔴 SECURITY (found 26 Nov 2026): this view reads auth.users as its owner, and
-- Supabase's default grants gave anon + authenticated SELECT on it, so anyone
-- with the public site key could list the email of every person due a check-in.
-- Only the edge function (service role) reads it.
revoke all on public.wayout_checkin_due from anon, authenticated;
