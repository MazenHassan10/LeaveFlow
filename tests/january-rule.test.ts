import assert from "node:assert/strict";
import type { UserProfile } from "../src/lib/app-data";

process.env.DATABASE_URL = "";

const { createTimeOffRequest, ensureProfile, getSnapshot, setRequestStatus, updateProfile, updatePtoAllowance, verifyMakeup } =
  await import("../src/lib/app-data");
const { losAngelesYear } = await import("../src/lib/app-time");
const { canUsePriorYear, priorYearSplitLabel } = await import("../src/lib/pto");

const thisYear = losAngelesYear();
const nextYear = thisYear + 1;
const admin: UserProfile = {
  id: "jan-admin", authUserId: "jan-admin", email: "jan-admin@example.com", fullName: "Jan Admin",
  role: "Admin", status: "Active", protectedOwner: false
};

async function person(id: string, allowance: number) {
  const profile = await ensureProfile({ id, email: `${id}@example.com`, name: id });
  await updateProfile(admin, profile.id, "Employee", "Active");
  profile.status = "Active";
  await updatePtoAllowance(admin, profile.id, allowance);
  return profile;
}

function pto(reason: string, date: string, start: string, end: string, usePriorYear = false) {
  const data = new FormData();
  data.set("requestType", "PTO");
  data.set("reason", reason);
  data.set("segmentDate", date);
  data.set("segmentStart", start);
  data.set("segmentEnd", end);
  if (usePriorYear) data.set("usePriorYear", "on");
  return data;
}

function extra(reason: string, date: string, start: string, end: string) {
  const data = new FormData();
  data.set("requestType", "Extra Hours");
  data.set("reason", reason);
  data.append("makeupDate", date);
  data.append("makeupStart", start);
  data.append("makeupEnd", end);
  return data;
}

const find = async (reason: string) => (await getSnapshot()).requests.find((request) => request.reason === reason)!;

// Only January, and only when asked for before the year ends.
assert.equal(canUsePriorYear("2027-01-08", "2026-12-20"), true);
assert.equal(canUsePriorYear("2027-02-03", "2026-12-20"), false, "February never uses last year");
assert.equal(canUsePriorYear("2027-01-08", "2027-01-02"), false, "requested too late");

// Sara: 8h a year, all of it still unused.
const sara = await person("jan-sara", 8);
const balance = async () => (await getSnapshot()).balances[sara.id];

// Employees don't choose: last year's hours are lined up first, whatever the form sends.
await createTimeOffRequest(sara, pto("plain", `${nextYear}-01-06`, "09:00", "11:00"));
assert.equal((await find("plain")).priorYearHours, 2);

// February is always the new year only.
await createTimeOffRequest(sara, pto("feb", `${nextYear}-02-03`, "09:00", "11:00", true));
assert.equal((await find("feb")).priorYearHours, 0);

// A: 4h in January from last year's hours.
await createTimeOffRequest(sara, pto("jan-a", `${nextYear}-01-08`, "09:00", "13:00", true));
const a = await find("jan-a");
assert.equal(a.priorYearHours, 4);
assert.equal(priorYearSplitLabel(a), `4h from ${thisYear}`);
await setRequestStatus(admin, a.id, "Approved");
assert.equal((await balance()).usedHours, 4, "charged to the year before the day off");
assert.equal((await balance()).remainingHours, 4);

// C: 8h when only 4h is left from last year: one request, split 4 + 4.
await createTimeOffRequest(sara, pto("jan-c", `${nextYear}-01-09`, "09:00", "17:00", true));
const c = await find("jan-c");
assert.equal(c.priorYearHours, 4);
assert.equal(priorYearSplitLabel(c), `4h from ${thisYear} + 4h from ${nextYear}`);
await setRequestStatus(admin, c.id, "Approved");
assert.equal((await balance()).remainingHours, 0, "last year is used up");

// The new year has 8 - 4 = 4h left, and nothing remains from last year.
// The employee can still ask; the admin's approval is refused.
await createTimeOffRequest(sara, pto("too-much", `${nextYear}-01-12`, "09:00", "14:00"));
await assert.rejects(
  async () => setRequestStatus(admin, (await find("too-much")).id, "Approved"),
  new RegExp(`requires 5 hours, but only 4 hours are available for ${nextYear}`)
);

// "plain" lined up 2h from last year, but those hours have since been used and none are planned:
// approval works the split out again and takes it from the new year.
await setRequestStatus(admin, (await find("plain")).id, "Approved");
assert.equal((await find("plain")).priorYearHours, 0);
assert.equal((await balance()).remainingHours, 0, "last year is not overdrawn");

// Omar: no allowance, so everything depends on extra hours planned for the end of the year.
const omar = await person("jan-omar", 0);
await createTimeOffRequest(omar, extra("year-end push", `${thisYear}-12-31`, "22:00", "23:00"));
const push = await find("year-end push");
await setRequestStatus(admin, push.id, "Approved", null, new Date(`${thisYear}-01-01T12:00:00-08:00`));
assert.equal((await find("year-end push")).makeupEntries[0].verificationStatus, "Pending");

// He may request the January hour now, counting on the planned shift...
await createTimeOffRequest(omar, pto("jan-omar-off", `${nextYear}-01-05`, "09:00", "10:00", true));
const off = await find("jan-omar-off");
assert.equal(off.priorYearHours, 1);
// ...but it can only be approved once the shift is worked and marked.
await assert.rejects(() => setRequestStatus(admin, off.id, "Approved"), /must be completed and marked as Worked/);
assert.equal((await find("jan-omar-off")).status, "Pending");
await verifyMakeup(admin, push.makeupEntries[0].id, "Worked", new Date(`${nextYear}-01-01T12:00:00-08:00`));
await setRequestStatus(admin, off.id, "Approved");

// The earned hour is now spent, so it can't be taken back.
await assert.rejects(
  () => verifyMakeup(admin, push.makeupEntries[0].id, "Not Worked", new Date(`${nextYear}-01-01T12:00:00-08:00`)),
  new RegExp(`already been used in ${thisYear}`)
);

console.log("January rule (last year's hours) tests passed.");
