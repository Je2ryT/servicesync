-- ServiceSync · Migration 017 — head counts and period reports
--
-- Run once in Supabase → SQL Editor, after 016. Safe to run again.
--
--   • Every service (English, French) and every special event gets a head count:
--     adults and kids, counted in the room — including people nobody checked in by name.
--     It lives on the service's report (service_reports) and is saved through save_headcount(),
--     by the same people who can write that report (administrators, or anyone on the roster
--     once the Sunday is published). An empty number clears it.
--   • report_period_summary(from, to): one row per service or event held in the period
--     (head count, people checked in, first visits) and one row per person added, so a
--     single download covers a day, a week, a month or a year.
--   • The summary can also be emailed every week (report_schedules).

alter table service_reports add column if not exists adults int check (adults between 0 and 100000);
alter table service_reports add column if not exists kids int check (kids between 0 and 100000);
alter table service_reports add column if not exists counted_by text;
alter table service_reports add column if not exists counted_at timestamptz;

/* Save a service's head count. Null (or an empty box) clears that number. */
create or replace function save_headcount(p_sunday text, p_svc text, p_adults int, p_kids int)
returns service_reports language plpgsql security definer set search_path = public as $$
declare t service_reports%rowtype;
begin
  if not (is_admin() or (
    my_coord() is not null and exists (select 1 from sundays s where s.id = p_sunday and s.published)
  )) then
    raise exception 'Only people on the roster can record a head count' using errcode = '42501';
  end if;
  if p_svc not in ('en', 'fr', 'ev') then raise exception 'Unknown service %', p_svc; end if;
  if not exists (select 1 from sundays s where s.id = p_sunday) then raise exception 'Unknown service date %', p_sunday; end if;
  if p_adults < 0 or p_kids < 0 or p_adults > 100000 or p_kids > 100000 then raise exception 'A head count must be between 0 and 100000'; end if;

  insert into service_reports (sunday_id, svc, adults, kids, counted_by, counted_at, updated_by, updated_at)
  values (p_sunday, p_svc, p_adults, p_kids, my_coord(), now(), my_coord(), now())
  on conflict (sunday_id, svc) do update
     set adults = excluded.adults, kids = excluded.kids, counted_by = excluded.counted_by, counted_at = excluded.counted_at
  returning * into t;
  return t;
end $$;
revoke all on function save_headcount(text, text, int, int) from public, anon;
grant execute on function save_headcount(text, text, int, int) to authenticated;

/* Everything in a period, one row each:
     kind 'service' — a Sunday service (name = 'en' or 'fr'),
     kind 'event'   — a special event (name = its title),
     kind 'person'  — someone added to the church directory (name = their name).
   Services and events are listed once published, or as soon as they have a head count or check-ins.
   Runs with the caller's own access, like the other reports. */
create or replace function report_period_summary(p_from date, p_to date)
returns table (date date, kind text, name text, sunday_id text, svc text, adults int, kids int, headcount int, checked_in int, first_time int, member_id text, by_whom text)
language sql stable set search_path = public as $$
  with svcs as (
    -- the same services the app shows: a special event has one ('ev'), a Sunday has English and French
    select s.id, s.date, s.special, s.title, s.published, k.svc
      from sundays s
     cross join lateral unnest(case when s.special then array['ev'] else array['en', 'fr'] end) as k(svc)
     where s.date between p_from and p_to
  ),
  first as (select a.member_id, min(a.date) as d from attendance a group by a.member_id),
  att as (
    select a.date, a.svc, count(*)::int as n, count(*) filter (where f.d = a.date)::int as first_n
      from attendance a left join first f on f.member_id = a.member_id
     where a.date between p_from and p_to
     group by a.date, a.svc
  ),
  held as (
    select v.date, case when v.special then 'event' else 'service' end as kind,
           case when v.special then coalesce(nullif(btrim(v.title), ''), 'ev') else v.svc end as name,
           v.id, v.svc, r.adults, r.kids,
           case when r.adults is null and r.kids is null then null else coalesce(r.adults, 0) + coalesce(r.kids, 0) end as headcount,
           coalesce(a.n, 0) as checked_in, coalesce(a.first_n, 0) as first_time, v.published
      from svcs v
      left join service_reports r on r.sunday_id = v.id and r.svc = v.svc
      left join att a on a.date = v.date and a.svc = v.svc
  )
  select * from (
    select h.date, h.kind, h.name, h.id, h.svc, h.adults, h.kids, h.headcount, h.checked_in, h.first_time, null::text, null::text
      from held h
     where h.published or h.headcount is not null or h.checked_in > 0
    union all
    select m.created_at::date, 'person', m.name, null, null, null, null, null, null, null, m.id, m.created_by
      from members m
     where m.created_at >= p_from and m.created_at < p_to + 1
  ) x (date, kind, name, sunday_id, svc, adults, kids, headcount, checked_in, first_time, member_id, by_whom)
  order by date, case kind when 'service' then 0 when 'event' then 1 else 2 end, svc, name
$$;
revoke all on function report_period_summary(date, date) from public;
grant execute on function report_period_summary(date, date) to authenticated;

-- The summary can be emailed every week too.
alter table report_schedules drop constraint if exists report_schedules_report_check;
alter table report_schedules add constraint report_schedules_report_check
  check (report in ('absentees', 'attendance', 'people-activity', 'volunteers', 'no-notes', 'category-history', 'sms-log', 'unsubscribes', 'summary'));
