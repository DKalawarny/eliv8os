-- 115: codes Daniel can hand to friends (21 Dec 2026). Two kinds:
--
--   free_days  "3 months free, no card". Unlocks the step-by-step for N days
--              straight from this database. No Stripe, no card. When the days
--              run out they see the normal paywall. Nothing renews.
--   stripe     "first month free, with a card". Only REMEMBERS the code here;
--              wayout-billing applies the matching Stripe promotion code at
--              checkout, and Stripe enforces its own limits on top of ours.
--
-- ⚠️ Why the no-card one is NOT a Stripe subscription: one with no card goes
-- past_due when the free months end, and past_due still counts as access in
-- wayout_has_access(). It would stay free indefinitely.
--
-- Safeguards (all in the database, the browser decides nothing):
--   - One code per person, ever (wayout_code_redemptions.user_id is the key).
--   - New people only: anyone who has paid, or has an open subscription, is refused.
--   - Every code has a use cap and an end date; the cap is counted under a row
--     lock, so two people redeeming the last use at once cannot both get it.
--   - Wrong guesses are limited to 10 a day per account.
--   - Codes are created by hand in SQL. The app cannot read or list them.

create table if not exists public.wayout_codes (
  code         text primary key check (code = upper(code) and char_length(code) between 6 and 40),
  kind         text not null check (kind in ('free_days', 'stripe')),
  free_days    integer check (free_days between 1 and 365),
  -- For kind 'stripe': the customer-facing Stripe promotion code (same text).
  stripe_code  text,
  max_uses     integer not null check (max_uses > 0),
  used         integer not null default 0,
  expires_at   timestamptz not null,
  active       boolean not null default true,
  note         text,
  created_at   timestamptz not null default now(),
  check ((kind = 'free_days' and free_days is not null and stripe_code is null)
      or (kind = 'stripe' and stripe_code is not null and free_days is null))
);
alter table public.wayout_codes enable row level security;
revoke all on public.wayout_codes from anon, authenticated;

create table if not exists public.wayout_code_redemptions (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  code        text not null references public.wayout_codes(code),
  kind        text not null,
  -- free_days: when the free access ends. stripe: null.
  free_until  timestamptz,
  redeemed_at timestamptz not null default now()
);
alter table public.wayout_code_redemptions enable row level security;
revoke all on public.wayout_code_redemptions from anon, authenticated;

create table if not exists public.wayout_code_attempts (
  id      bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists wayout_code_attempts_user on public.wayout_code_attempts (user_id, at);
alter table public.wayout_code_attempts enable row level security;
revoke all on public.wayout_code_attempts from anon, authenticated;

-- ── Redeem ──────────────────────────────────────────────────────────────────
-- Returns json { ok, result, free_until? }. result is one of:
--   free | card_month | invalid | used_up | already | paying | too_many
create or replace function public.wayout_redeem_code(p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_code public.wayout_codes;
  v_until timestamptz;
begin
  if v_user is null then raise exception 'not signed in'; end if;

  if (select count(*) from public.wayout_code_attempts
       where user_id = v_user and at > now() - interval '1 day') >= 10 then
    return json_build_object('ok', false, 'result', 'too_many');
  end if;

  if exists (select 1 from public.wayout_code_redemptions where user_id = v_user) then
    return json_build_object('ok', false, 'result', 'already');
  end if;

  -- New people only.
  if exists (select 1 from public.wayout_invoices where user_id = v_user and amount_cents > 0)
     or exists (select 1 from public.wayout_subscriptions where user_id = v_user
                 and status in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete')) then
    return json_build_object('ok', false, 'result', 'paying');
  end if;

  select * into v_code from public.wayout_codes
   where code = upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'))
   for update;

  if v_code.code is null or not v_code.active then
    insert into public.wayout_code_attempts (user_id) values (v_user);
    return json_build_object('ok', false, 'result', 'invalid');
  end if;
  if v_code.expires_at <= now() or v_code.used >= v_code.max_uses then
    insert into public.wayout_code_attempts (user_id) values (v_user);
    return json_build_object('ok', false, 'result', 'used_up');
  end if;

  if v_code.kind = 'free_days' then
    v_until := now() + make_interval(days => v_code.free_days);
  end if;
  insert into public.wayout_code_redemptions (user_id, code, kind, free_until)
  values (v_user, v_code.code, v_code.kind, v_until);
  update public.wayout_codes set used = used + 1 where code = v_code.code;

  return json_build_object('ok', true,
    'result', case when v_code.kind = 'free_days' then 'free' else 'card_month' end,
    'free_until', v_until);
end $$;
revoke all on function public.wayout_redeem_code(text) from public, anon;
grant execute on function public.wayout_redeem_code(text) to authenticated;

-- ── Access: a free_days code counts until its date ─────────────────────────
create or replace function public.wayout_has_access(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    not b.payments_live
    or exists (select 1 from public.wayout_subscriptions w
                where w.user_id = p_user
                  and w.status in ('active', 'trialing', 'past_due'))
    or (b.free_until is not null and now() < b.free_until
        and exists (select 1 from public.wayout_grandfathered g where g.user_id = p_user))
    or exists (select 1 from public.wayout_code_redemptions r
                where r.user_id = p_user and r.free_until is not null and now() < r.free_until)
  from public.wayout_billing_settings b
$$;
revoke all on function public.wayout_has_access(uuid) from public, anon, authenticated;

-- ── What the browser sees ──────────────────────────────────────────────────
create or replace function public.wayout_billing_state()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'payments_live', b.payments_live,
    'has_access', public.wayout_has_access(auth.uid()),
    'free_until', case when exists (select 1 from public.wayout_grandfathered g where g.user_id = auth.uid())
                       then b.free_until end,
    'status', coalesce(w.status, 'none'),
    'currency', w.currency,
    'current_period_end', w.current_period_end,
    'cancel_at_period_end', coalesce(w.cancel_at_period_end, false),
    'has_customer', w.stripe_customer_id is not null,
    -- The friend's half-off is for a first payment only.
    'friend_discount', exists (select 1 from public.wayout_referrals r where r.friend_id = auth.uid())
                       and not exists (select 1 from public.wayout_invoices i where i.user_id = auth.uid()),
    -- 115: a code they redeemed. code_free_until = free access end (no card);
    -- card_month = first month free at checkout, until they have paid once.
    'code_free_until', (select r.free_until from public.wayout_code_redemptions r
                         where r.user_id = auth.uid() and r.kind = 'free_days'),
    'card_month', exists (select 1 from public.wayout_code_redemptions r
                           where r.user_id = auth.uid() and r.kind = 'stripe')
                  and not exists (select 1 from public.wayout_invoices i where i.user_id = auth.uid()),
    'has_code', exists (select 1 from public.wayout_code_redemptions r where r.user_id = auth.uid())
  )
  from public.wayout_billing_settings b
  left join public.wayout_subscriptions w on w.user_id = auth.uid()
$$;
revoke all on function public.wayout_billing_state() from public, anon;
grant execute on function public.wayout_billing_state() to authenticated;
