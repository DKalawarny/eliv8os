-- A plain counter for the public sites, so each one can be marketed on
-- evidence: visits to the PUBLIC pages, who pressed play and how far they
-- watched, who opened the demo, and who signed up (with where they came from).
--
-- 27 Nov 2026, Daniel: "how about video watched". Nothing answered it. Eliv8 OS
-- has no analytics at all (by choice, see index.html), Plausible on Unstuck Map
-- counts page views only, and /demo visitors vanish with their 6-hour clone.
--
-- ⭐ WHAT A ROW HOLDS, AND WHAT IT NEVER DOES
--   site, event, which video, the page, where the visitor came from (a host
--   name like google.com or a utm tag, never a full URL), and phone or not.
--   No user id, no IP, no cookie, no email. Nobody can be picked out of it.
--
-- Visitors are anonymous, so anonymous inserts are allowed (same reasoning as
-- client_errors, 099). That is why every column is bounded, the event names
-- are a fixed list, and nothing can be read back through the public key.
create table if not exists public.site_events (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site       text not null check (site in ('eliv8', 'unstuck')),
  event      text not null check (event in (
               'page_view',
               'video_start', 'video_half', 'video_end',
               'demo_open', 'demo_loaded', 'demo_failed',
               'signup_done')),
  label      text check (label is null or length(label) <= 40),
  path       text check (path is null or length(path) <= 200),
  source     text check (source is null or length(source) <= 100),
  mobile     boolean
);
create index if not exists site_events_created_idx on public.site_events (created_at desc);

alter table public.site_events enable row level security;

-- 🔴 Supabase's default grants hand anon + authenticated SELECT/UPDATE/DELETE
-- on every new table (see 105). Take them all back, then give INSERT on the
-- named columns only, so id and created_at cannot be forged.
revoke all on public.site_events from anon, authenticated;
grant insert (site, event, label, path, source, mobile) on public.site_events to anon, authenticated;

drop policy if exists site_events_insert on public.site_events;
create policy site_events_insert on public.site_events
  for insert to anon, authenticated with check (true);
-- no select / update / delete policy: write-only from the browser

-- Flood cap, same as 106: no more than 600 rows across everyone in a minute.
create or replace function public.site_events_flood_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.site_events where created_at > now() - interval '1 minute') >= 600 then
    raise exception 'too many events just now' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists site_events_flood_cap on public.site_events;
create trigger site_events_flood_cap before insert on public.site_events
  for each row execute function public.site_events_flood_cap();
