-- The marketing funnel per site, last 30 days (migration 107).
-- Run: supabase db query --linked -f scripts/site-events-report.sql
-- Visits → pressed play → watched half → watched to the end → demo → sign-up,
-- split by where people came from.
select site,
       coalesce(source, 'direct') as came_from,
       count(*) filter (where event = 'page_view')   as page_views,
       count(*) filter (where event = 'video_start') as pressed_play,
       count(*) filter (where event = 'video_half')  as watched_half,
       count(*) filter (where event = 'video_end')   as watched_to_end,
       count(*) filter (where event = 'demo_open')   as demo_opened,
       count(*) filter (where event = 'demo_failed') as demo_failed,
       count(*) filter (where event = 'signup_done') as signed_up
from public.site_events
where created_at > now() - interval '30 days'
group by 1, 2
order by 1, page_views desc;
