-- ⭐ How far people get through Unstuck Map (26 Nov 2026), see src/lib/wayout/steps.js.
-- About 7 free checks a week and 14 sessions ever: almost everybody stops
-- between the free result and the sign-in at the end, and nothing said where.
--
-- A row is a random visit id, a step name, an optional number and the domain
-- that brought them. No answers, no account, no email.
--
--   • anyone may INSERT (the screens are public); nobody may read through the API
--   • step names are a closed list; numbers and source are bounded
--   • a flood cap: no more than 300 rows across everyone in a minute
--   • the readout view is service-role only (the 26 Nov leak: a view is readable
--     by the public key unless it is revoked)

create table if not exists public.wayout_steps (
  id         bigint generated always as identity primary key,
  visit      uuid not null,
  step       text not null check (step in (
               'home','stuck','check_q','check_result','check_continue',
               'intake_card','intake_wall','enter_open','enter_sent',
               'plan_seen','path_open')),
  n          smallint check (n between 0 and 9999),
  src        text check (src is null or length(src) <= 60),
  created_at timestamptz not null default now()
);
create index if not exists wayout_steps_created on public.wayout_steps (created_at);

alter table public.wayout_steps enable row level security;
revoke all on public.wayout_steps from anon, authenticated;
grant insert (visit, step, n, src) on public.wayout_steps to anon, authenticated;

drop policy if exists "wayout: anyone may record a step" on public.wayout_steps;
create policy "wayout: anyone may record a step" on public.wayout_steps
  for insert to anon, authenticated with check (true);

create or replace function public.wayout_steps_flood_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.wayout_steps where created_at > now() - interval '1 minute') >= 300 then
    raise exception 'too many steps just now' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists wayout_steps_flood_cap on public.wayout_steps;
create trigger wayout_steps_flood_cap before insert on public.wayout_steps
  for each row execute function public.wayout_steps_flood_cap();

-- The readout: distinct visits reaching each step in the last 30 days.
create or replace view public.wayout_dropoff as
  select step, n, count(distinct visit) as visits
    from public.wayout_steps
   where created_at > now() - interval '30 days'
   group by step, n;
revoke all on public.wayout_dropoff from anon, authenticated;
