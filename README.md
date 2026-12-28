# Time-Off Tracker

Hour-based PTO and extra-hours approval platform for Preet Patel MD, A PMC.

## What is implemented

- Real Google OAuth route using Better Auth.
- First-admin bootstrap for `apatel@scopeshealthcare.com`.
- Pending access state for unknown Google users.
- Admin and Employee roles.
- Hour-based PTO balance: a yearly allowance (48 hours by default) plus hours earned from extra work.
- Time-off requests with dated from/to time blocks.
- PTO-only policy from January 1, 2027: time off is PTO only. To take more than the balance, an employee
  logs extra hours (already worked, or planned ahead). Hours already worked are added to that calendar
  year's PTO when an admin approves them; planned hours are added once an admin marks the shift worked. Earned hours have no cap and, like the allowance, do not carry into the next year.
- The old Additional Time Off and Emergency/Exception types (make-up worked afterwards) can only be used
  for 2026 dates, and their make-up hours must be finished by January 31, 2027.
- January rule: hours are yearly, with one exception. A day off in January can be paid from last year's
  leftover hours (allowance and earned) when it was requested before that year ended. Last year's hours
  are used first and the rest comes from the new year, in one request ("6h from 2026 + 2h from 2027").
  It may count on extra hours still to be worked; it can only be approved once they are.
- Employees only ask for time off: they are never refused for the balance and don't choose which year
  pays. The balance is checked, and the year split worked out, when an admin approves or edits a request.
- `bun scripts/convert-legacy-requests.ts` reports the days off from January 1, 2027 that were agreed
  under the old rules and how each would move to PTO plus extra hours. It changes nothing unless run
  with `--apply`, and never converts a request the person can't pay for.
- Admin approval/rejection flow.
- Admin verification of extra-hours and make-up shifts: Worked or Not Worked.
- Admin reports for extra hours, make-up work and audit events.
- Gmail API notifications for submitted, approved, and rejected requests.
- Vercel Cron reminders for tomorrow's approved days off and make-up plans.
- PostgreSQL schema for Better Auth and PTO data in `sql/schema.sql`.

## Local demo

Run:

```bash
bun install
bun run dev
```

Then open:

```text
http://localhost:3000/
```

Google login requires Better Auth environment variables and a PostgreSQL database.

## Google OAuth setup

1. Copy `.env.example` to `.env.local`.
2. Set `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `DATABASE_URL`.
3. In Google Cloud Console, add this local redirect URI:

```text
http://localhost:3000/api/auth/callback/google
```

4. Run `sql/schema.sql` against the PostgreSQL database.
5. Start the app with `./dev.sh`.

The first login from `apatel@scopeshealthcare.com` becomes the protected Admin. Other Google accounts start as Pending until an admin activates them.

## Gmail notifications and weekly schedules

LeaveFlow sends email through the Gmail API. Configure these server-side environment variables:

```text
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
GMAIL_REFRESH_TOKEN=
GMAIL_FROM_EMAIL=
NEXT_PUBLIC_APP_URL=
CRON_SECRET=
```

Use a Google Cloud OAuth client with the Gmail API enabled and a refresh token created with offline access and the Gmail send scope. The app sends from `GMAIL_FROM_EMAIL`.

Request notifications:

- New non-duplicate requests email all Active Admins.
- Approved or rejected requests email the employee who submitted the request.

Weekly schedule emails:

- Every Sunday at 7 PM Pacific, each active Employee and Manager gets their schedule for the next two weeks, and one email with everyone's schedule goes to `SCHEDULE_COPY_EMAIL` (`src/lib/pto.ts`).
- Regular hours are Monday to Friday, 9 AM to 5 PM Pacific. Company holidays (Admin dashboard, Holidays tab), approved time off and approved shifts are applied on top.
- `vercel.json` calls `/api/cron/weekly-schedule` on Mondays at 02:00 and 03:00 UTC. The route only sends when it is Sunday 7 PM in Los Angeles, which handles Pacific daylight saving time.
- Sends are recorded in `email_notifications`, so nobody gets the same schedule twice.

`/api/cron/daily` runs once a day and creates the new year's PTO balances on January 1. Both routes use `CRON_SECRET` for authorization.

## Tests

Run:

```bash
bun run test
```

The test suite checks PTO hour math, first-admin role assignment, pending users, approval balance deduction, late notice detection, shift confirmation, and the weekly schedule emails.
