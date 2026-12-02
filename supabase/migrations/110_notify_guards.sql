-- Form emails: only our database can send them, and only so many an hour
-- (2 Dec 2026). Every row is still kept.
insert into public.internal_secrets (key, value)
values ('notify_email', gen_random_uuid()::text || gen_random_uuid()::text)
on conflict (key) do nothing;

create or replace function public.notify_headers() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret',
    (select value from internal_secrets where key = 'notify_email'))
$$;
revoke all on function public.notify_headers() from public, anon, authenticated;

create or replace function public.notify_gbp_audit_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from gbp_audit_requests where created_at > now() - interval '1 hour') > 10 then return NEW; end if;
  perform net.http_post(
    url := 'https://ufhduewbamnmoiksqgfq.supabase.co/functions/v1/gbp-audit-notify',
    headers := notify_headers(),
    body := jsonb_build_object('business_name', left(NEW.business_name, 200), 'email', left(NEW.email, 200),
      'city', left(NEW.city, 120), 'website', left(NEW.website, 300)));
  return NEW;
end $$;

create or replace function public.notify_support_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  co  record;
  who record;
begin
  select name, is_demo into co from companies where id = NEW.company_id;
  -- The public demo is toured by strangers. Their test messages are kept as
  -- rows and never emailed, or the demo becomes a way to fill an inbox.
  if coalesce(co.is_demo, false) then return NEW; end if;
  if (select count(*) from support_requests where company_id = NEW.company_id and created_at > now() - interval '1 hour') > 10 then return NEW; end if;
  select p.name, u.email into who from profiles p left join auth.users u on u.id = p.id where p.id = NEW.user_id;
  perform net.http_post(
    url     := 'https://ufhduewbamnmoiksqgfq.supabase.co/functions/v1/support-notify',
    headers := notify_headers(),
    body    := json_build_object(
      'kind', NEW.kind, 'question', NEW.question, 'solomon_answer', NEW.solomon_answer, 'page', NEW.page,
      'company', co.name, 'name', who.name, 'email', who.email
    )::jsonb
  );
  return NEW;
end;
$$;

create or replace function public.notify_client_error()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  demo boolean := false;
begin
  NEW.notified := false;   -- never trust the browser's value
  if NEW.company_id is not null then
    select coalesce(is_demo, false) into demo from companies where id = NEW.company_id;
  end if;
  -- One email per distinct crash per six hours, and never more than five an
  -- hour in total, so a looping page (or somebody posting junk with the public
  -- key) cannot fill the inbox. Every crash is still kept as a row.
  if exists (select 1 from client_errors where message = NEW.message and notified and created_at > now() - interval '6 hours')
     or (select count(*) from client_errors where notified and created_at > now() - interval '1 hour') >= 5 then
    return NEW;
  end if;
  NEW.notified := true;
  perform net.http_post(
    url     := 'https://ufhduewbamnmoiksqgfq.supabase.co/functions/v1/support-notify',
    headers := notify_headers(),
    body    := json_build_object(
      'kind', 'crash',
      'question', NEW.message || E'\n\n' || coalesce(NEW.stack, '(no stack)'),
      'page', NEW.page,
      'name', case when demo then 'a demo visitor' else 'a user' end,
      'company', case when demo then 'the public demo' else coalesce((select name from companies where id = NEW.company_id), 'not signed in (crew page or public page)') end
    )::jsonb
  );
  return NEW;
end;
$$;
