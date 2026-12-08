-- Job offer details: company photo, map location, working days and hours
-- Run once in the Supabase SQL editor (safe to run again).
-- Run order: after migration.sql (which creates job_offers).

alter table job_offers add column if not exists company_photo_path text;   -- file path in the private job-photos bucket
alter table job_offers add column if not exists map_query text;            -- exact address or "lat, lng" shown on the map
alter table job_offers add column if not exists work_days text[] not null default '{}';  -- e.g. {Mon,Tue,Wed,Thu,Fri}
alter table job_offers add column if not exists work_start time;
alter table job_offers add column if not exists work_end time;

-- Private bucket: photos are shown through short-lived signed links, never public URLs
insert into storage.buckets (id, name, public)
values ('job-photos', 'job-photos', false)
on conflict (id) do nothing;
