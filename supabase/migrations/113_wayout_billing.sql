-- 113: Unstuck Map payments. The $19/month subscription, the friend's half-off
-- first month, and the inviter's 20% share, recorded so it can be paid out.
--
-- ⭐ ONE SWITCH, IN THE DATABASE. `wayout_billing_settings.payments_live` decides
-- whether the step-by-step needs a subscription. Off, everything behaves as it
-- did before this migration (finishing the questions is the entitlement, the
-- 055/102 rule). On, the guards below and the claude function both ask
-- `wayout_has_access()`. Turn it on with `select wayout_go_live(<free until>)`.
--
-- ⭐ STRIPE IS THE TRUTH; THESE TABLES ARE ITS RECORD. Only the
-- wayout-stripe-webhook function (service role) writes them. The browser can
-- read its own rows and nothing else.
--
-- The rules (Daniel, 17 Oct, 7 Nov, 8 Dec 2026; see src/lib/wayout/pricing.js):
--   - The inviter earns 20% of every payment the friend makes, from the
--     friend's SECOND paid month, for as long as they pay. No limit on friends.
--   - Nothing on a payment made with the inviter's own card (same Stripe card
--     fingerprint). The friend's discount still applies.
--   - Each share waits 30 days before it can be paid, so a refund or a
--     chargeback can take it back first.
--   - Paid out by Daniel (Interac e-Transfer) from the admin payouts page.
--     `payouts_live` keeps that page read-only until the lawyer has read the
--     invite terms; shares are recorded either way.

-- ── The switches ────────────────────────────────────────────────────────────
create table if not exists public.wayout_billing_settings (
  id              boolean primary key default true check (id),
  payments_live   boolean not null default false,
  payments_live_at timestamptz,
  -- People who were already using the steps when payments went live keep
  -- them free until this date (wayout_grandfathered).
  free_until      timestamptz,
  payouts_live    boolean not null default false,
  updated_at      timestamptz not null default now()
);
insert into public.wayout_billing_settings (id) values (true) on conflict do nothing;
alter table public.wayout_billing_settings enable row level security;
revoke all on public.wayout_billing_settings from anon, authenticated;

create table if not exists public.wayout_grandfathered (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.wayout_grandfathered enable row level security;
revoke all on public.wayout_grandfathered from anon, authenticated;

-- Who may see and record payouts. Rows are added by hand (SQL), never by the app.
create table if not exists public.wayout_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.wayout_admins enable row level security;
revoke all on public.wayout_admins from anon, authenticated;

-- ── The subscription, one row per person ───────────────────────────────────
create table if not exists public.wayout_subscriptions (
  user_id                uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id     text unique,
  stripe_subscription_id text unique,
  -- Stripe's own word: active, trialing, past_due, unpaid, canceled,
  -- incomplete, incomplete_expired, paused. 'none' before the first checkout.
  status                 text not null default 'none',
  currency               text,
  current_period_end     timestamptz,
  cancel_at_period_end   boolean not null default false,
  -- The card on their latest payment, so an inviter paying for "a friend"
  -- with their own card earns nothing (Stripe card fingerprint, not the number).
  card_fingerprint       text,
  updated_at             timestamptz not null default now()
);
alter table public.wayout_subscriptions enable row level security;
drop policy if exists wayout_subscriptions_own on public.wayout_subscriptions;
create policy wayout_subscriptions_own on public.wayout_subscriptions
  for select using (auth.uid() = user_id);
revoke all on public.wayout_subscriptions from anon, authenticated;
grant select on public.wayout_subscriptions to authenticated;

-- Every paid invoice, once. The month number of a share comes from here.
create table if not exists public.wayout_invoices (
  stripe_invoice_id text primary key,
  user_id           uuid not null references auth.users(id) on delete cascade,
  stripe_charge_id  text,
  amount_cents      integer not null,
  currency          text not null,
  card_fingerprint  text,
  paid_at           timestamptz not null,
  refunded          boolean not null default false
);
create index if not exists wayout_invoices_user on public.wayout_invoices (user_id, paid_at);
create index if not exists wayout_invoices_charge on public.wayout_invoices (stripe_charge_id);
alter table public.wayout_invoices enable row level security;
revoke all on public.wayout_invoices from anon, authenticated;

-- ── The inviter's shares ───────────────────────────────────────────────────
create table if not exists public.wayout_payouts (
  id           uuid primary key default gen_random_uuid(),
  inviter_id   uuid not null references auth.users(id) on delete cascade,
  currency     text not null,
  amount_cents integer not null check (amount_cents > 0),
  method       text not null default 'interac',
  reference    text check (reference is null or char_length(reference) <= 120),
  sent_at      timestamptz not null default now(),
  created_by   uuid references auth.users(id)
);
create index if not exists wayout_payouts_inviter on public.wayout_payouts (inviter_id, sent_at);
alter table public.wayout_payouts enable row level security;
drop policy if exists wayout_payouts_own on public.wayout_payouts;
create policy wayout_payouts_own on public.wayout_payouts
  for select using (auth.uid() = inviter_id);
revoke all on public.wayout_payouts from anon, authenticated;
grant select on public.wayout_payouts to authenticated;

create table if not exists public.wayout_referral_earnings (
  id                uuid primary key default gen_random_uuid(),
  inviter_id        uuid not null references auth.users(id) on delete cascade,
  friend_id         uuid not null references auth.users(id) on delete cascade,
  -- Null on a clawback row (a refund after the share was already paid out).
  stripe_invoice_id text unique,
  paid_month        integer not null,
  invoice_cents     integer not null,
  -- Negative on a clawback row: it comes off the next payout.
  share_cents       integer not null,
  currency          text not null,
  -- earned: counts, waiting for available_at, then payable
  -- same_card: the friend paid with the inviter's own card, nothing earned
  -- reversed: refunded or disputed before it was paid out
  status            text not null check (status in ('earned', 'same_card', 'reversed')),
  available_at      timestamptz not null,
  payout_id         uuid references public.wayout_payouts(id),
  created_at        timestamptz not null default now()
);
create index if not exists wayout_earnings_inviter on public.wayout_referral_earnings (inviter_id, currency);
alter table public.wayout_referral_earnings enable row level security;
drop policy if exists wayout_earnings_own on public.wayout_referral_earnings;
create policy wayout_earnings_own on public.wayout_referral_earnings
  for select using (auth.uid() = inviter_id);
revoke all on public.wayout_referral_earnings from anon, authenticated;
grant select on public.wayout_referral_earnings to authenticated;

-- ── Access ─────────────────────────────────────────────────────────────────
-- 🔴 The one question every gate asks. Payments off = everyone with a finished
-- plan has the steps, exactly as before.
create or replace function public.wayout_has_access(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    not b.payments_live
    or exists (select 1 from public.wayout_subscriptions w
                where w.user_id = p_user
                  and w.status in ('active', 'trialing', 'past_due'))
    or (b.free_until is not null and now() < b.free_until
        and exists (select 1 from public.wayout_grandfathered g where g.user_id = p_user))
  from public.wayout_billing_settings b
$$;
revoke all on function public.wayout_has_access(uuid) from public, anon, authenticated;

-- What the browser needs to draw the paywall and the "manage" link.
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
                       and not exists (select 1 from public.wayout_invoices i where i.user_id = auth.uid())
  )
  from public.wayout_billing_settings b
  left join public.wayout_subscriptions w on w.user_id = auth.uid()
$$;
revoke all on function public.wayout_billing_state() from public, anon;
grant execute on function public.wayout_billing_state() to authenticated;

-- Turning payments on: everyone already using the steps keeps them until
-- p_free_until. Run once, by hand: select public.wayout_go_live('2027-01-31');
create or replace function public.wayout_go_live(p_free_until timestamptz)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.wayout_grandfathered (user_id)
  select distinct s.user_id from public.wayout_sessions s
   where s.path is not null
      or exists (select 1 from public.wayout_playbooks p where p.session_id = s.id and p.play is not null)
  on conflict do nothing;
  get diagnostics n = row_count;
  update public.wayout_billing_settings
     set payments_live = true, payments_live_at = coalesce(payments_live_at, now()),
         free_until = p_free_until, updated_at = now();
  return n;
end $$;
revoke all on function public.wayout_go_live(timestamptz) from public, anon, authenticated;

-- ── The guards (055 and 102), now asking the one question ─────────────────
create or replace function public.wayout_playbook_guard()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_status public.wayout_status;
begin
  if auth.uid() is null then
    return new;                       -- service role
  end if;
  select s.status into v_status
    from public.wayout_sessions s
   where s.id = new.session_id
     and s.user_id = auth.uid();
  if v_status is null then
    raise exception 'wayout: no such session';
  end if;
  if new.play is not null and v_status = 'draft' then
    raise exception 'wayout: a play-by-play belongs to a finished intake';
  end if;
  if new.play is not null and new.play is distinct from old.play
     and not public.wayout_has_access(auth.uid()) then
    raise exception 'wayout: the step-by-step is part of the subscription';
  end if;
  return new;
end;
$$;

create or replace function public.wayout_path_guard()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if auth.uid() is null then
    return new;                       -- service role
  end if;
  if new.path is distinct from old.path and new.path is not null and new.status = 'draft' then
    raise exception 'wayout: a path belongs to a finished intake';
  end if;
  if new.path is distinct from old.path and new.path is not null
     and not public.wayout_has_access(auth.uid()) then
    raise exception 'wayout: the step-by-step is part of the subscription';
  end if;
  return new;
end;
$$;

-- ── Recording a paid invoice (called by the webhook, service role) ────────
-- Idempotent: Stripe retries, and the same invoice must count once.
create or replace function public.wayout_record_invoice(
  p_invoice text, p_user uuid, p_charge text, p_amount integer, p_currency text,
  p_fingerprint text, p_paid_at timestamptz
) returns text language plpgsql security definer set search_path = public as $$
declare
  v_month    integer;
  v_inviter  uuid;
  v_inv_card text;
  v_status   text;
begin
  insert into public.wayout_invoices
    (stripe_invoice_id, user_id, stripe_charge_id, amount_cents, currency, card_fingerprint, paid_at)
  values (p_invoice, p_user, p_charge, p_amount, lower(p_currency), p_fingerprint, p_paid_at)
  on conflict (stripe_invoice_id) do nothing;
  if not found then return 'already recorded'; end if;

  if p_fingerprint is not null then
    update public.wayout_subscriptions set card_fingerprint = p_fingerprint, updated_at = now()
     where user_id = p_user;
  end if;

  if p_amount <= 0 then return 'nothing paid'; end if;

  select count(*) into v_month from public.wayout_invoices
   where user_id = p_user and amount_cents > 0;

  select i.user_id into v_inviter
    from public.wayout_referrals r join public.wayout_invites i on i.id = r.invite_id
   where r.friend_id = p_user;
  if v_inviter is null then return 'no inviter'; end if;
  -- ⭐ The share starts at the friend's SECOND paid month (Daniel, 7 Nov).
  if v_month < 2 then return 'first month'; end if;

  -- Any card the inviter has paid with counts as theirs.
  select 'same_card' into v_status
   where p_fingerprint is not null and exists (
     select 1 from public.wayout_invoices x
      where x.user_id = v_inviter and x.card_fingerprint = p_fingerprint);

  insert into public.wayout_referral_earnings
    (inviter_id, friend_id, stripe_invoice_id, paid_month, invoice_cents, share_cents, currency, status, available_at)
  values (v_inviter, p_user, p_invoice, v_month, p_amount,
          case when v_status = 'same_card' then 0 else round(p_amount * 0.2)::integer end,
          lower(p_currency), coalesce(v_status, 'earned'), p_paid_at + interval '30 days')
  on conflict (stripe_invoice_id) do nothing;
  return coalesce(v_status, 'earned');
end $$;
revoke all on function public.wayout_record_invoice(text, uuid, text, integer, text, text, timestamptz) from public, anon, authenticated;

-- A refund or a dispute takes the share back. Before payout: reversed. After:
-- a negative row that comes off the next payout.
create or replace function public.wayout_reverse_charge(p_charge text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_inv public.wayout_invoices;
  v_e   public.wayout_referral_earnings;
begin
  update public.wayout_invoices set refunded = true where stripe_charge_id = p_charge
  returning * into v_inv;
  if v_inv.stripe_invoice_id is null then return 'unknown charge'; end if;
  select * into v_e from public.wayout_referral_earnings where stripe_invoice_id = v_inv.stripe_invoice_id;
  if v_e.id is null or v_e.status <> 'earned' then return 'no share'; end if;
  if v_e.payout_id is null then
    update public.wayout_referral_earnings set status = 'reversed' where id = v_e.id;
    return 'reversed';
  end if;
  insert into public.wayout_referral_earnings
    (inviter_id, friend_id, stripe_invoice_id, paid_month, invoice_cents, share_cents, currency, status, available_at)
  values (v_e.inviter_id, v_e.friend_id, null, v_e.paid_month, 0, -v_e.share_cents, v_e.currency, 'earned', now());
  return 'clawed back';
end $$;
revoke all on function public.wayout_reverse_charge(text) from public, anon, authenticated;

-- ── What the inviter sees ──────────────────────────────────────────────────
-- Per currency: waiting (inside the 30 days), ready, and paid so far.
create or replace function public.wayout_my_earnings()
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.currency), '[]'::json) from (
    select e.currency,
      coalesce(sum(e.share_cents) filter (where e.payout_id is null and e.available_at > now()), 0)  as waiting_cents,
      coalesce(sum(e.share_cents) filter (where e.payout_id is null and e.available_at <= now()), 0) as ready_cents,
      coalesce(sum(e.share_cents) filter (where e.payout_id is not null), 0)                          as paid_cents
    from public.wayout_referral_earnings e
    where e.inviter_id = auth.uid() and e.status = 'earned'
    group by e.currency
  ) x
$$;
revoke all on function public.wayout_my_earnings() from public, anon;
grant execute on function public.wayout_my_earnings() to authenticated;

-- The invites page, now with real paying and earned figures (was 'paying', false).
create or replace function public.wayout_my_invites()
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.is_main desc, x.created_at desc), '[]'::json)
  from (
    select i.label is null as is_main, i.label, i.code, i.opened, i.created_at,
      coalesce((
        select json_agg(json_build_object(
          'name', case when r.show_to_inviter then public.wayout_first_name(r.friend_id) end,
          'shared', r.show_to_inviter,
          'plan', coalesce(r.show_to_inviter, false) and exists (select 1 from public.wayout_sessions s where s.user_id = r.friend_id and s.map is not null),
          'paying', exists (select 1 from public.wayout_subscriptions w where w.user_id = r.friend_id and w.status in ('active', 'trialing', 'past_due')),
          'earned_cents', (select coalesce(sum(e.share_cents), 0) from public.wayout_referral_earnings e
                            where e.inviter_id = auth.uid() and e.friend_id = r.friend_id and e.status = 'earned'),
          -- Upper case: the browser's money() reads 'CAD' / 'USD'; Stripe sends lower.
          'currency', (select upper(e.currency) from public.wayout_referral_earnings e
                        where e.inviter_id = auth.uid() and e.friend_id = r.friend_id order by e.created_at desc limit 1),
          'joined', r.created_at) order by r.created_at desc)
        from public.wayout_referrals r where r.invite_id = i.id
      ), '[]'::json) as friends
    from public.wayout_invites i
    where i.user_id = auth.uid()
  ) x
$$;
grant execute on function public.wayout_my_invites() to authenticated;

-- ── The admin payouts page ─────────────────────────────────────────────────
create or replace function public.wayout_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wayout_admins a where a.user_id = auth.uid())
$$;
grant execute on function public.wayout_is_admin() to authenticated;

-- Everyone with a share, per currency. `year_paid_cents` is for the T4A
-- (Canada: a slip once one person is paid C$500 or more in a calendar year).
create or replace function public.wayout_admin_payouts()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.wayout_is_admin() then raise exception 'not allowed'; end if;
  return (
    select json_build_object(
      'payouts_live', (select payouts_live from public.wayout_billing_settings),
      'people', coalesce(json_agg(x order by x.ready_cents desc), '[]'::json))
    from (
      select e.inviter_id, e.currency,
        (select u.email from auth.users u where u.id = e.inviter_id) as email,
        public.wayout_first_name(e.inviter_id) as name,
        coalesce(sum(e.share_cents) filter (where e.payout_id is null and e.available_at <= now()), 0) as ready_cents,
        coalesce(sum(e.share_cents) filter (where e.payout_id is null and e.available_at > now()), 0)  as waiting_cents,
        (select coalesce(sum(p.amount_cents), 0) from public.wayout_payouts p
          where p.inviter_id = e.inviter_id and p.currency = e.currency
            and date_trunc('year', p.sent_at) = date_trunc('year', now())) as year_paid_cents,
        count(distinct e.friend_id) as friends
      from public.wayout_referral_earnings e
      where e.status = 'earned'
      group by e.inviter_id, e.currency
    ) x
  );
end $$;
revoke all on function public.wayout_admin_payouts() from public, anon;
grant execute on function public.wayout_admin_payouts() to authenticated;

-- "I sent it": records one payout and marks everything ready as paid by it.
create or replace function public.wayout_admin_mark_paid(p_inviter uuid, p_currency text, p_reference text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_total integer; v_id uuid;
begin
  if not public.wayout_is_admin() then raise exception 'not allowed'; end if;
  if not (select payouts_live from public.wayout_billing_settings) then
    raise exception 'payouts are not switched on yet';
  end if;
  select coalesce(sum(share_cents), 0) into v_total from public.wayout_referral_earnings
   where inviter_id = p_inviter and currency = lower(p_currency) and status = 'earned'
     and payout_id is null and available_at <= now();
  if v_total <= 0 then raise exception 'nothing ready to pay'; end if;
  insert into public.wayout_payouts (inviter_id, currency, amount_cents, reference, created_by)
  values (p_inviter, lower(p_currency), v_total, nullif(left(trim(p_reference), 120), ''), auth.uid())
  returning id into v_id;
  update public.wayout_referral_earnings set payout_id = v_id
   where inviter_id = p_inviter and currency = lower(p_currency) and status = 'earned'
     and payout_id is null and available_at <= now();
  return v_total;
end $$;
revoke all on function public.wayout_admin_mark_paid(uuid, text, text) from public, anon;
grant execute on function public.wayout_admin_mark_paid(uuid, text, text) to authenticated;

comment on table public.wayout_subscriptions is 'Unstuck Map $19/month subscription, mirrored from Stripe by wayout-stripe-webhook (113).';
comment on table public.wayout_referral_earnings is 'Inviter 20% shares from the friend''s second paid month; 30-day hold; same card earns nothing (113).';
