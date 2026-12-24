-- 117: company history from QuickBooks (23 Dec 2026).
--
-- The owner asked to see "history of jobs, pricing, P&L over the company
-- history". financial_snapshots holds one report per pull and everything reads
-- it newest-pulled first, capped at four, so a history cannot live there.
--
--   financial_history  one row per year and per month: the P&L totals, plus
--                      every line, from one multi-column QuickBooks report.
--   qbo_jobs           every invoice and sales receipt: date, customer, what
--                      was sold and for how much. This is the pricing history.
--
-- Both are written only by the qbo-history Edge Function (service role) and
-- read by the company's office roles, exactly like financial_snapshots.
-- Re-pulling replaces rows in place (unique keys below), never duplicates.

create table if not exists public.financial_history (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  source          text not null default 'quickbooks',
  granularity     text not null check (granularity in ('year', 'month')),
  period_start    date not null,
  period_end      date not null,
  label           text not null,
  income          numeric,
  cogs            numeric,
  gross_profit    numeric,
  expenses        numeric,
  net_income      numeric,
  lines           jsonb not null default '[]'::jsonb,
  synced_at       timestamptz not null default now(),
  unique (company_id, source, granularity, period_start)
);

create index if not exists financial_history_company_idx
  on public.financial_history (company_id, granularity, period_start);

create table if not exists public.qbo_jobs (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  kind            text not null check (kind in ('invoice', 'sales_receipt')),
  qbo_id          text not null,
  txn_date        date not null,
  doc_number      text,
  customer        text,
  total           numeric not null default 0,
  balance         numeric,
  lines           jsonb not null default '[]'::jsonb,
  synced_at       timestamptz not null default now(),
  unique (company_id, kind, qbo_id)
);

create index if not exists qbo_jobs_company_date_idx
  on public.qbo_jobs (company_id, txn_date desc);

alter table public.financial_history enable row level security;
alter table public.qbo_jobs          enable row level security;

drop policy if exists financial_history_read on public.financial_history;
create policy financial_history_read on public.financial_history
  for select to authenticated
  using (company_id = public.current_company_id() and public.can_area('office'));

drop policy if exists qbo_jobs_read on public.qbo_jobs;
create policy qbo_jobs_read on public.qbo_jobs
  for select to authenticated
  using (company_id = public.current_company_id() and public.can_area('office'));

-- Same restrictive two-step rule every other company table carries (107).
drop policy if exists two_step_required on public.financial_history;
create policy two_step_required on public.financial_history as restrictive
  for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

drop policy if exists two_step_required on public.qbo_jobs;
create policy two_step_required on public.qbo_jobs as restrictive
  for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

-- No insert/update/delete policies: only the service role writes.
