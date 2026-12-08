-- Alumni profile photos
-- Run once in the Supabase SQL editor (safe to run again).
-- Run order: after post-photos.sql.

alter table alumni_profiles add column if not exists photo_path text;                     -- file path in the private profile-photos bucket
alter table alumni_profiles add column if not exists show_photo boolean not null default false; -- off unless the owner turns it on

-- Private bucket: photos are shown through 1-hour signed links, never public URLs
insert into storage.buckets (id, name, public)
values ('profile-photos', 'profile-photos', false)
on conflict (id) do nothing;
