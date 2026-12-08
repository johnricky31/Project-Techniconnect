-- Document requests with QR Ph payment (Xendit, test mode for now)
-- Run once in the Supabase SQL editor, after supabase-schema.sql and migration-features.sql.

create table if not exists document_requests (
  id bigint generated always as identity primary key,
  profile_id bigint not null references alumni_profiles(id) on delete cascade,
  document_type text not null,
  copies integer not null default 1 check (copies between 1 and 5),
  purpose text not null,
  unit_fee numeric(10,2) not null check (unit_fee > 0),
  amount numeric(10,2) not null check (amount > 0),
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'paid', 'processing', 'ready', 'released', 'cancelled')),

  -- payment
  payment_provider text check (payment_provider in ('xendit', 'demo')),
  payment_request_id text unique,   -- Xendit payment request id (pr-...) for the current QR code
  qr_string text,                   -- the QR Ph code shown to the alumna; cleared once paid or expired
  payment_id text unique,           -- Xendit payment id (py-...) once paid; stops a webhook counting twice
  paid_via text check (paid_via in ('qrph', 'manual')),
  paid_at timestamptz,

  staff_note text,
  handled_by bigint references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_doc_requests_profile on document_requests (profile_id, created_at desc);
create index if not exists idx_doc_requests_status on document_requests (status, created_at desc);

-- The server uses the service role key, so no one reads this table from the browser.
alter table document_requests enable row level security;
