-- Events module
-- Run once in the Supabase SQL editor

create table if not exists events (
  id bigint generated always as identity primary key,
  title text not null,
  description text,
  location text,
  event_date timestamptz not null,
  registration_deadline timestamptz,
  capacity integer,
  created_by bigint references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_events_event_date on events(event_date);
create index if not exists idx_events_created_by on events(created_by);

create table if not exists event_registrations (
  id bigint generated always as identity primary key,
  event_id bigint not null references events(id) on delete cascade,
  user_id bigint not null references users(id) on delete cascade,
  registered_at timestamptz not null default now(),
  attended boolean not null default false,
  unique(event_id, user_id)
);

create index if not exists idx_event_registrations_event_id on event_registrations(event_id);
create index if not exists idx_event_registrations_user_id on event_registrations(user_id);
