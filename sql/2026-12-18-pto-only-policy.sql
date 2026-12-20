-- PTO-only policy (effective 2027-01-01). Run this BEFORE deploying the code that uses it. Idempotent.

-- 1. The "Extra Hours" request type: approved extra hours that are marked worked are added to
--    that year's PTO balance.
alter table time_off_requests drop constraint if exists time_off_requests_request_type_check;
alter table time_off_requests add constraint time_off_requests_request_type_check
  check (request_type in ('PTO', 'Extra Hours', 'Additional Time Off', 'Emergency/Exception'));

-- 2. January exception: how many hours of a January PTO day come out of the previous year's balance.
alter table time_off_requests add column if not exists prior_year_hours numeric(6,2) not null default 0;

-- 3. Extra hours: an optional note on what the hours are for or what will be worked on.
alter table time_off_requests add column if not exists work_note text;
