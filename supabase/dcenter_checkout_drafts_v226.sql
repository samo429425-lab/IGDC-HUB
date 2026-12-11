-- Run in the same database selected by distribution-center-db-config.js.
-- New preparation metadata only; does not replace the existing order or payment ledger.
begin;
create table if not exists public.dcenter_checkout_drafts_v226 (
  id uuid primary key,
  buyer_id text not null check (char_length(buyer_id) between 1 and 200),
  country text not null check (country = 'KR'),
  quote jsonb not null check (jsonb_typeof(quote) = 'object'),
  delivery jsonb not null check (jsonb_typeof(delivery) = 'object'),
  remember_delivery boolean not null default false,
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at and expires_at <= created_at + interval '30 days 5 minutes')
);
create index if not exists dcenter_checkout_drafts_v226_buyer_idx on public.dcenter_checkout_drafts_v226 (buyer_id, created_at desc);
create index if not exists dcenter_checkout_drafts_v226_expiry_idx on public.dcenter_checkout_drafts_v226 (expires_at);
alter table public.dcenter_checkout_drafts_v226 enable row level security;
revoke all on public.dcenter_checkout_drafts_v226 from public, anon, authenticated;
grant select, insert, delete on public.dcenter_checkout_drafts_v226 to service_role;
-- Run this cleanup regularly via existing database maintenance. No extension or schedule installed automatically.
-- delete from public.dcenter_checkout_drafts_v226 where expires_at <= now();
commit;
