-- 2 Dec 2026. The daily run starts at 17:00:00 and stamps each send a few
-- seconds later, so "7 days" was always seconds short and went out on day 8
-- (3 days on day 4). Two hours of slack fixes it. example.com is our own audit
-- account: mail there only bounces.
create or replace view public.wayout_checkin_due as
 select s.id as session_id, s.user_id, u.email, (s.answers ->> 'name'::text) as name, s.checkin_count,
    greatest(coalesce(s.checkin_at, '1970-01-01 00:00:00+00'::timestamptz), coalesce(s.updated_at, '1970-01-01 00:00:00+00'::timestamptz)) as last_touch
   from public.wayout_sessions s join auth.users u on u.id = s.user_id
  where s.status = 'complete'::public.wayout_status and s.checkin_opted_out = false and u.email is not null and s.map is not null
    and u.email not like '%@example.com'
    and greatest(coalesce(s.checkin_at, '1970-01-01 00:00:00+00'::timestamptz), coalesce(s.updated_at, '1970-01-01 00:00:00+00'::timestamptz)) < (now() -
        case
            when s.checkin_count = 0 then '20:00:00'::interval
            when s.checkin_count = 1 then '3 days'::interval - '2 hours'::interval
            when s.checkin_count < 6 then '7 days'::interval - '2 hours'::interval
            else '30 days'::interval - '2 hours'::interval
        end);
revoke all on public.wayout_checkin_due from anon, authenticated, public;
grant select on public.wayout_checkin_due to service_role;

-- The database stopped listening after 5 seconds and logged a failure even when
-- the job was fine. Give the three jobs a minute.
select cron.alter_job(jobid, command := replace(command, 'headers :=', 'timeout_milliseconds := 60000, headers :='))
from cron.job where jobname in ('ops-check', 'wayout-checkin', 'daily-log-reminders') and command not like '%timeout_milliseconds%';
