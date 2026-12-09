-- 114: fixes from the 9 Dec 2026 audit of 113 (payments). Nothing here changes
-- who has access; payments are still off.
--
-- 1. A refund or dispute takes a share back ONCE. Before: every charge.refunded
--    (Stripe sends one per partial refund, and may resend) added another
--    negative row once the share had been paid out.
-- 2. "Mark as sent" cannot record the same money twice (two tabs, double tap):
--    the ready rows are locked before they are summed.
-- 3. Money records outlive a deleted account. A friend deleting their account
--    used to erase the inviter's earned shares and the invoice history (needed
--    for tax). Now the person link is cleared and the amounts stay.
-- 4. Logged-out visitors can no longer call wayout_is_admin / wayout_my_invites
--    (they returned nothing, but there is no reason to answer).

-- ── 1. Reverse once ─────────────────────────────────────────────────────────
create or replace function public.wayout_reverse_charge(p_charge text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_inv public.wayout_invoices;
  v_e   public.wayout_referral_earnings;
begin
  select * into v_inv from public.wayout_invoices where stripe_charge_id = p_charge for update;
  if v_inv.stripe_invoice_id is null then return 'unknown charge'; end if;
  if v_inv.refunded then return 'already reversed'; end if;
  update public.wayout_invoices set refunded = true where stripe_invoice_id = v_inv.stripe_invoice_id;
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

-- ── 2. Mark as sent, once ──────────────────────────────────────────────────
create or replace function public.wayout_admin_mark_paid(p_inviter uuid, p_currency text, p_reference text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_total integer; v_id uuid;
begin
  if not public.wayout_is_admin() then raise exception 'not allowed'; end if;
  if not (select payouts_live from public.wayout_billing_settings) then
    raise exception 'payouts are not switched on yet';
  end if;
  -- A second call waits here, then finds nothing left to pay.
  perform 1 from public.wayout_referral_earnings
   where inviter_id = p_inviter and currency = lower(p_currency) and status = 'earned'
     and payout_id is null and available_at <= now()
   for update;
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

-- ── 3. Amounts outlive a deleted account ───────────────────────────────────
alter table public.wayout_referral_earnings alter column friend_id drop not null;
alter table public.wayout_referral_earnings drop constraint if exists wayout_referral_earnings_friend_id_fkey;
alter table public.wayout_referral_earnings
  add constraint wayout_referral_earnings_friend_id_fkey
  foreign key (friend_id) references auth.users(id) on delete set null;

alter table public.wayout_invoices alter column user_id drop not null;
alter table public.wayout_invoices drop constraint if exists wayout_invoices_user_id_fkey;
alter table public.wayout_invoices
  add constraint wayout_invoices_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

-- ── 4. Nothing for logged-out visitors ─────────────────────────────────────
revoke execute on function public.wayout_is_admin() from public, anon;
grant execute on function public.wayout_is_admin() to authenticated;
revoke execute on function public.wayout_my_invites() from public, anon;
grant execute on function public.wayout_my_invites() to authenticated;
