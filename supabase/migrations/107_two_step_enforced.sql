-- 107: optional two-step sign-in, enforced by the database for whoever turns it on.
--
-- Two-step (an authenticator-app code) is OPTIONAL: nobody is made to use it.
-- But for someone who HAS turned it on, a password-only session must not be
-- able to read or write anything. A code screen in the app alone would be a
-- curtain: the same password-only token could call the API directly.
--
-- mfa_ok() is true when:
--   - nobody is signed in (anon: public forms keep working), or
--   - this session passed the code check (aal2), or
--   - this person has no verified authenticator (two-step is off for them).
--
-- It is added as a RESTRICTIVE policy, so it narrows every existing policy and
-- changes nothing for people who have two-step off. service_role bypasses RLS,
-- so server jobs (crons, the staff portal, QuickBooks sync) are unaffected.
--
-- ⚠️ Applies to every public table AND storage.objects (Library files).
-- ⚠️ A new table added later needs the same policy: see the DO block below.

create or replace function public.mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() is null
    or coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    )
$$;

revoke all on function public.mfa_ok() from public;
grant execute on function public.mfa_ok() to anon, authenticated;

do $$
declare t record;
begin
  for t in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists two_step_required on public.%I', t.relname);
    execute format(
      'create policy two_step_required on public.%I as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()))',
      t.relname
    );
  end loop;
end $$;

drop policy if exists two_step_required on storage.objects;
create policy two_step_required on storage.objects
  as restrictive for all to authenticated
  using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
