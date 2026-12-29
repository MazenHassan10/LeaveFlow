# Time-Off Tracker

Hour-based PTO and extra-hours approval platform for Preet Patel MD, A PMC.

## What is implemented

- Real Google OAuth route using Better Auth.
- First-admin bootstrap for `apatel@scopeshealthcare.com`.
- Pending access state for unknown Google users.
- Admin and Employee roles.
- One hour-based PTO balance per year: the yearly allowance (every year starts at 48 hours), plus unused
  hours carried over from the year before, plus hours earned from extra work this year, minus time off.
- Time-off requests with dated from/to time blocks.
- PTO-only policy from January 1, 2027: time off is PTO only. To take more than the balance, an employee
  logs extra hours (already worked, or planned ahead). Hours already worked are added to that calendar
  year's PTO when an admin approves them; planned hours are added once an admin marks the shift worked. Earned hours have no cap.
- The old Additional Time Off and Emergency/Exception types (make-up worked afterwards) can only be used
  for 2026 dates, and their make-up hours must be finished by January 31, 2027.
- New year: all PTO not used by December 31, allowance and earned, moves into the next year's balance. A day off is always charged to
  the year it falls in, never split between two years. See `buildYearBalances` in `src/lib/pto.ts`.
- Employees only ask for time off: they are never refused for the balance. It is checked when an admin
  approves or edits a request, and a change that would leave a later year short is refused.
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
