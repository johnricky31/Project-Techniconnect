-- Photos for announcements and events
-- Run once in the Supabase SQL editor (safe to run again).
-- Run order: after job-offer-details.sql.

alter table announcements add column if not exists photo_path text;  -- file path in the private post-photos bucket
alter table events add column if not exists photo_path text;

-- Private bucket: photos are shown through 1-hour signed links, never public URLs
insert into storage.buckets (id, name, public)
values ('post-photos', 'post-photos', false)
on conflict (id) do nothing;
