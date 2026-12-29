-- One PTO balance per year. Run this right BEFORE deploying the code that uses it.
-- Safe to run twice before January 1, 2027. Don't re-run it later: step 2 would undo a 2027
-- allowance an admin set on purpose to the same number as 2026.

-- 1. A day off is charged only to the year it falls in, never split with the year before.
update time_off_requests set prior_year_hours = 0 where prior_year_hours <> 0;

-- 2. 2027 starts at the full 48h. Rows made so far copied the person's reduced 2026 allowance.
update pto_balances next
set annual_allowance_hours = 48
from pto_balances last
where next.calendar_year = 2027 and last.calendar_year = 2026
  and last.employee_id = next.employee_id
  and next.annual_allowance_hours = last.annual_allowance_hours;

-- 3. Used hours follow from step 1.
update pto_balances b
set used_hours = coalesce((
  select sum(s.requested_hours)
  from time_off_request_segments s
  join time_off_requests r on r.id = s.request_id
  where r.employee_id = b.employee_id and r.request_type = 'PTO' and r.status = 'Approved'
    and extract(year from s.request_date)::int = b.calendar_year
), 0)
where b.calendar_year in (2026, 2027);

-- 4. Bankable PTO requests made from converted requests stand on their own, not tied to a day off.
update time_off_requests
set reason = 'Bankable PTO hours'
where request_type = 'Extra Hours'
  and reason ~ '^Bankable PTO hours for the time off on \d{4}-\d{2}-\d{2}\.$';
