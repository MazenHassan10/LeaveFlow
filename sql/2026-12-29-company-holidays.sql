-- Company holidays and the "Bankable PTO" wording. Run this BEFORE deploying the code that uses it. Idempotent.

-- 1. Company holidays, entered by admins. The Sunday schedule email shows these days as holidays.
create table if not exists company_holidays (
  holiday_date date primary key,
  name text not null,
  created_at timestamptz not null default now()
);

-- 2. Reasons written by the 2027 policy conversion (never by a person) used the old term.
--    Only that exact sentence is changed; hours, dates and statuses are not touched.
update time_off_requests
set reason = regexp_replace(
  reason,
  '^Make-up hours for the day off on (\d{4}-\d{2}-\d{2}), now extra hours under the 2027 PTO policy\.$',
  'Bankable PTO hours for the time off on \1.'
)
where request_type = 'Extra Hours'
  and reason ~ '^Make-up hours for the day off on \d{4}-\d{2}-\d{2}, now extra hours under the 2027 PTO policy\.$';
