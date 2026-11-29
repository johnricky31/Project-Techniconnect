-- =====================================================================
-- TechniConnect feature migration
-- Run ONCE in the Supabase SQL Editor (shared project), BEFORE merging the code.
-- Safe to re-run: everything uses "if not exists" or "create or replace".
--
-- Also create ONE storage bucket by hand (Dashboard > Storage > New bucket):
--   name: claim-documents    Public: OFF (private)    size limit: 5 MB
-- =====================================================================

-- ---------------------------------------------------------------------
-- A. users: allow an account to be disabled (used when a claim is revoked)
-- ---------------------------------------------------------------------
alter table users add column if not exists is_active boolean not null default true;

-- ---------------------------------------------------------------------
-- B. alumni_profiles: new columns
--    Existing rows keep working: claim_status defaults to 'active'.
-- ---------------------------------------------------------------------
alter table alumni_profiles add column if not exists program text;
alter table alumni_profiles add column if not exists alumni_number text;
alter table alumni_profiles add column if not exists birthdate date;
alter table alumni_profiles add column if not exists name_at_graduation text;   -- full name used during or before graduation
alter table alumni_profiles add column if not exists current_name text;          -- only filled if the name changed (marriage, etc.)
alter table alumni_profiles add column if not exists also_known_as text[] not null default '{}';
alter table alumni_profiles add column if not exists source text not null default 'self_registered';
alter table alumni_profiles add column if not exists claim_status text not null default 'active';
alter table alumni_profiles add column if not exists claimed_at timestamptz;
alter table alumni_profiles add column if not exists privacy_accepted_at timestamptz;
alter table alumni_profiles add column if not exists allow_chat boolean not null default false;
alter table alumni_profiles add column if not exists allow_entry_tracking boolean not null default false;

-- normalized student id so "2005-0123" and "20050123" match
alter table alumni_profiles add column if not exists student_id_norm text
  generated always as (regexp_replace(lower(coalesce(student_id, '')), '[^a-z0-9]', '', 'g')) stored;

alter table alumni_profiles drop constraint if exists alumni_profiles_claim_status_check;
alter table alumni_profiles add constraint alumni_profiles_claim_status_check
  check (claim_status in ('unclaimed','claim_pending','active','rejected','locked','deceased','merged'));

alter table alumni_profiles drop constraint if exists alumni_profiles_source_check;
alter table alumni_profiles add constraint alumni_profiles_source_check
  check (source in ('self_registered','staff_created','csv_import'));

-- Old student id formats changed over the decades, so student_id alone is NOT unique.
-- Use student id + program + batch together instead.
alter table alumni_profiles drop constraint if exists alumni_profiles_student_id_key;
create unique index if not exists uq_alumni_student_program_batch
  on alumni_profiles (student_id_norm, lower(coalesce(program, '')), coalesce(batch_year, 0))
  where student_id_norm <> '';
create unique index if not exists uq_alumni_number on alumni_profiles (alumni_number) where alumni_number is not null;
create index if not exists idx_alumni_claim_status on alumni_profiles (claim_status);
create index if not exists idx_alumni_student_norm on alumni_profiles (student_id_norm);

-- ---------------------------------------------------------------------
-- C. Targeted announcements
-- ---------------------------------------------------------------------
alter table announcements add column if not exists target_colleges text[] not null default '{}';
alter table announcements add column if not exists target_batches integer[] not null default '{}';
alter table announcements add column if not exists recipients_count integer not null default 0;
alter table announcements add column if not exists emailed_count integer not null default 0;

-- ---------------------------------------------------------------------
-- D. Gate scans (campus entry notifications)
-- ---------------------------------------------------------------------
create table if not exists gate_entries (
  id bigint generated always as identity primary key,
  profile_id bigint not null references alumni_profiles(id) on delete cascade,
  gate text not null default 'Main Gate',
  scanned_at timestamptz not null default now(),
  acknowledged boolean not null default false,
  acknowledged_by bigint references users(id)
);
create index if not exists idx_gate_entries_time on gate_entries (scanned_at desc);
create index if not exists idx_gate_entries_profile on gate_entries (profile_id, scanned_at desc);
alter table gate_entries enable row level security;

-- ---------------------------------------------------------------------
-- E. Alumni chat
-- ---------------------------------------------------------------------
create table if not exists chat_messages (
  id bigint generated always as identity primary key,
  sender_id bigint not null references alumni_profiles(id) on delete cascade,
  recipient_id bigint not null references alumni_profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> recipient_id)
);
create index if not exists idx_chat_recipient_unread on chat_messages (recipient_id, read_at);
create index if not exists idx_chat_pair on chat_messages (sender_id, recipient_id, created_at);
alter table chat_messages enable row level security;

-- ---------------------------------------------------------------------
-- F. Feedback and support tickets
-- ---------------------------------------------------------------------
create table if not exists support_tickets (
  id bigint generated always as identity primary key,
  profile_id bigint not null references alumni_profiles(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 150),
  category text not null default 'general',
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tickets_profile on support_tickets (profile_id, updated_at desc);
create index if not exists idx_tickets_status on support_tickets (status, updated_at desc);

create table if not exists ticket_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references support_tickets(id) on delete cascade,
  sender_role text not null check (sender_role in ('alumni','staff')),
  sender_user_id bigint references users(id),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists idx_ticket_messages_ticket on ticket_messages (ticket_id, created_at);
alter table support_tickets enable row level security;
alter table ticket_messages enable row level security;

-- ---------------------------------------------------------------------
-- G. Claiming old records
-- ---------------------------------------------------------------------
-- one-time codes (Tier 1 and the email check of Tier 2). Only hashes are stored.
create table if not exists claim_codes (
  id bigint generated always as identity primary key,
  ticket_hash text not null unique,
  profile_id bigint not null references alumni_profiles(id) on delete cascade,
  purpose text not null check (purpose in ('tier1','tier2_email')),
  channel text not null check (channel in ('email','mobile')),
  destination text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table claim_codes enable row level security;

-- Tier 2: claim waiting for staff review
create table if not exists claim_requests (
  id bigint generated always as identity primary key,
  profile_id bigint not null references alumni_profiles(id) on delete cascade,
  email text not null,
  password_hash text not null,
  id_document_path text,          -- path inside the PRIVATE bucket claim-documents; cleared after the decision
  supporting_doc_path text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  admin_notes text,
  reviewed_by bigint references users(id),
  reviewed_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_claim_requests_status on claim_requests (status, created_at desc);
alter table claim_requests enable row level security;

-- ---------------------------------------------------------------------
-- H. Audit trail and import log
-- ---------------------------------------------------------------------
create table if not exists audit_log (
  id bigint generated always as identity primary key,
  actor_user_id bigint references users(id),
  action text not null,
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_time on audit_log (created_at desc);
alter table audit_log enable row level security;

create table if not exists import_batches (
  id bigint generated always as identity primary key,
  uploaded_by bigint references users(id),
  filename text,
  total_rows integer not null default 0,
  imported_rows integer not null default 0,
  rejected_rows integer not null default 0,
  rejected_detail jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table import_batches enable row level security;

-- ---------------------------------------------------------------------
-- I. Atomic claim: create the user and link the record in ONE transaction.
--    Locks the record row first, so two people can never claim the same record.
--    Raises RECORD_NOT_AVAILABLE if the record is already taken.
--    A duplicate login email raises unique_violation (23505).
-- ---------------------------------------------------------------------
create or replace function claim_profile(
  p_profile_id bigint,
  p_email text,
  p_password_hash text,
  p_allowed_status text[]
) returns bigint
language plpgsql
as $$
declare
  v_user_id bigint;
begin
  perform 1 from alumni_profiles where id = p_profile_id for update;

  if not exists (
    select 1 from alumni_profiles
    where id = p_profile_id and user_id is null and claim_status = any (p_allowed_status)
  ) then
    raise exception 'RECORD_NOT_AVAILABLE';
  end if;

  insert into users (email, password_hash, role)
  values (lower(trim(p_email)), p_password_hash, 'alumni')
  returning id into v_user_id;

  -- claimed records start with the MOST private settings
  update alumni_profiles
     set user_id = v_user_id,
         claim_status = 'active',
         is_verified = true,
         claimed_at = now(),
         privacy_accepted_at = now(),
         show_in_directory = false,
         allow_chat = false,
         allow_entry_tracking = false,
         privacy_settings = '{"batch_year":false,"college":false,"program":false,"email":false,"contact_number":false}'::jsonb,
         email = coalesce(nullif(email, ''), lower(trim(p_email))),
         updated_at = now()
   where id = p_profile_id;

  return v_user_id;
end;
$$;

-- only the server (service role key) may call it
revoke execute on function claim_profile(bigint, text, text, text[]) from public, anon, authenticated;
