begin;

alter table public.work_entries
  add column if not exists normal_hours numeric not null default 0,
  add column if not exists night_hours numeric not null default 0,
  add column if not exists night_hourly_rate numeric not null default 0 check (night_hourly_rate >= 0);

-- Historical entries were recorded as one daily total; preserve them as normal hours.
update public.work_entries
set normal_hours = hours,
    night_hours = 0
where normal_hours = 0
  and night_hours = 0
  and hours > 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_entries_day_night_hours_check'
      and conrelid = 'public.work_entries'::regclass
  ) then
    alter table public.work_entries
      add constraint work_entries_day_night_hours_check
      check (normal_hours >= 0 and night_hours >= 0 and normal_hours + night_hours <= 24);
  end if;
end;
$$;

commit;
