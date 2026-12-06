-- =====================================================================
-- Student ID format: YY-####-### (YY = last 2 digits of the year enrolled)
-- The alumni ID is the same number as the student ID (one ID per person).
-- Run in the Supabase SQL editor. Safe to re-run.
-- =====================================================================
begin;

-- The alumni number is now just a copy of the student ID. A student with two degrees
-- has two records with the same ID, so the alumni number can no longer be unique on its own.
drop index if exists public.uq_alumni_number;

-- 1) New student IDs and alumni numbers (generated once, listed here so the run is repeatable).
--    Where a record had no usable ID, the year enrolled was set 4 to 8 years before the batch year,
--    because not everyone graduates on time.
update public.alumni_profiles p
   set student_id = v.sid, alumni_number = v.alu, updated_at = now()
  from (values
  (3, '19-7867-566', '19-7867-566'),
  (7, '22-1602-992', '22-1602-992'),
  (8, '12-2437-262', '12-2437-262'),
  (9, '22-2755-927', '22-2755-927'),
  (10, '14-4927-938', '14-4927-938'),
  (11, '17-7725-555', '17-7725-555'),
  (12, '20-2693-333', '20-2693-333'),
  (25, '97-3748-356', '97-3748-356'),
  (26, '97-4738-246', '97-4738-246'),
  (46, '43-2437-262', null),
  (1001, '14-6210-657', '14-6210-657'),
  (1002, '17-5388-238', '17-5388-238'),
  (1003, '11-2188-301', '11-2188-301'),
  (1004, '03-6084-483', '03-6084-483'),
  (1005, '15-9005-213', '15-9005-213'),
  (1006, '99-7056-306', '99-7056-306'),
  (1007, '17-9763-467', '17-9763-467'),
  (1008, '19-2889-402', '19-2889-402'),
  (1009, '09-4951-758', '09-4951-758'),
  (1010, '19-2992-445', '19-2992-445'),
  (1011, '14-1967-184', '14-1967-184'),
  (1012, '92-7366-487', '92-7366-487'),
  (1013, '08-5497-057', '08-5497-057'),
  (1014, '85-7782-307', '85-7782-307'),
  (1015, '20-2290-495', '20-2290-495'),
  (1016, '00-3866-267', '00-3866-267'),
  (1017, '12-1306-700', '12-1306-700'),
  (1018, '07-7637-419', '07-7637-419'),
  (1019, '05-2198-041', '05-2198-041'),
  (1020, '21-7313-877', '21-7313-877'),
  (1021, '96-4627-541', '96-4627-541'),
  (1022, '06-1838-370', '06-1838-370'),
  (1023, '16-3893-680', '16-3893-680'),
  (1024, '19-8182-419', '19-8182-419'),
  (1025, '84-8197-423', '84-8197-423'),
  (1026, '18-6089-209', null),
  (1027, '20-1636-749', null),
  (1028, '18-3935-418', null),
  (1029, '21-7972-824', null),
  (1030, '13-1495-809', null),
  (1031, '07-4645-259', null),
  (1032, '81-2482-033', null),
  (1033, '82-7108-327', null),
  (1034, '86-9494-534', null),
  (1035, '84-8400-984', '84-8400-984'),
  (1036, '82-8594-472', null),
  (1037, '87-9205-117', '87-9205-117'),
  (1038, '85-9725-520', '85-9725-520'),
  (1039, '91-0057-895', null),
  (1040, '92-4911-572', null),
  (1041, '91-2632-582', null),
  (1042, '94-2270-475', '94-2270-475'),
  (1043, '94-9129-374', null),
  (1044, '91-8566-080', null),
  (1045, '94-6656-102', null),
  (1046, '89-5419-170', null)
  ) as v(id, sid, alu)
 where p.id = v.id
   and (p.student_id is distinct from v.sid or p.alumni_number is distinct from v.alu);

-- 2) Keep history readable: audit entries that recorded a student ID now show the new one
update public.audit_log a
   set details = jsonb_set(a.details, '{student_id}', to_jsonb(p.student_id))
  from public.alumni_profiles p
 where a.target_type = 'alumni_profile' and a.details ? 'student_id'
   and a.target_id = p.id::text and a.details->>'student_id' is distinct from p.student_id;

-- The rejected duplicate row in the 2nd import pointed at Ernesto Ingco's record
update public.import_batches
   set rejected_detail = '[{"line": 3, "student_id": "92-4911-572", "reason": "Already exists in the database."}]'::jsonb
 where filename = 'graduates-1996-1999-batch2.csv';

-- 3) Rules so the database never accepts another format
alter table public.alumni_profiles alter column student_id set not null;
alter table public.alumni_profiles drop constraint if exists alumni_profiles_student_id_format;
alter table public.alumni_profiles add constraint alumni_profiles_student_id_format
  check (student_id ~ '^[0-9]{2}-[0-9]{4}-[0-9]{3}$');
alter table public.alumni_profiles drop constraint if exists alumni_profiles_alumni_number_is_student_id;
alter table public.alumni_profiles add constraint alumni_profiles_alumni_number_is_student_id
  check (alumni_number is null or alumni_number = student_id);

-- 4) Claiming an old record verifies it, so it gets its alumni number (= student ID) right away.
--    Same function as in migration-features.sql plus the alumni_number line.
create or replace function public.claim_profile(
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
         alumni_number = student_id,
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
revoke execute on function public.claim_profile(bigint, text, text, text[]) from public, anon, authenticated;

commit;
