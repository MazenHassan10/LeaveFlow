import assert from "node:assert/strict";
import type { UserProfile } from "../src/lib/app-data";

process.env.DATABASE_URL = "";

const { createTimeOffRequest, ensureProfile, getSnapshot, setRequestStatus, updateProfile, updatePtoAllowance, verifyMakeup } =
  await import("../src/lib/app-data");
const { losAngelesYear } = await import("../src/lib/app-time");
const { buildYearBalances } = await import("../src/lib/pto");

// ---- The yearly roll ----
const roll = (rows: Array<[number, number, number]>, earned: Array<[number, number]>, through?: number) =>
  buildYearBalances(rows.map(([year, allowance, used]) => ({ year, allowance, used })), earned.map(([year, hours]) => ({ year, hours })), through)
    .map(({ year, carried, remaining }) => [year, carried, remaining]);

// Allowance used up, 24h earned and unused: all 24h move on, and 56h of January time off leaves 16h.
assert.deepEqual(roll([[2026, 17, 17], [2027, 48, 56]], [[2026, 24]]), [[2026, 0, 24], [2027, 24, 16]]);
// Everything unused moves on: the yearly allowance and earned hours alike.
assert.deepEqual(roll([[2026, 48, 8]], [[2026, 5]], 2027), [[2026, 0, 45], [2027, 45, 93]]);
assert.deepEqual(roll([[2026, 48, 8]], [], 2027), [[2026, 0, 40], [2027, 40, 88]]);
// Time off beyond the allowance uses earned hours, so less moves on.
assert.deepEqual(roll([[2026, 8, 12]], [[2026, 10]], 2027), [[2026, 0, 6], [2027, 6, 54]]);
// An overdrawn year never takes hours from the next one.
assert.deepEqual(roll([[2026, 8, 12]], [], 2027), [[2026, 0, -4], [2027, 0, 48]]);
// Unused hours keep moving until they are used, also across a year with no record.
assert.deepEqual(roll([[2026, 0, 0]], [[2026, 3]], 2028), [[2026, 0, 3], [2027, 3, 51], [2028, 51, 99]]);
assert.deepEqual(roll([], []), []);

// ---- Through the app ----
const thisYear = losAngelesYear();
const nextYear = thisYear + 1;
const admin: UserProfile = {
  id: "co-admin", authUserId: "co-admin", email: "co-admin@example.com", fullName: "Carry Admin",
  role: "Admin", status: "Active", protectedOwner: false
};
const omar = await ensureProfile({ id: "co-omar", email: "co-omar@example.com", name: "Omar" });
await updateProfile(admin, omar.id, "Employee", "Active");
omar.status = "Active";
await updatePtoAllowance(admin, omar.id, 0);

function pto(date: string, start: string, end: string) {
  const data = new FormData();
  data.set("requestType", "PTO");
  data.set("reason", `off ${date}`);
  data.set("segmentDate", date);
  data.set("segmentStart", start);
  data.set("segmentEnd", end);
  return data;
}
const find = async (reason: string) => (await getSnapshot()).requests.find((request) => request.reason === reason)!;
const approve = async (date: string) => setRequestStatus(admin, (await find(`off ${date}`)).id, "Approved");

const extra = new FormData();
extra.set("requestType", "Extra Hours");
extra.set("reason", "december push");
extra.append("makeupDate", `${thisYear}-12-31`);
extra.append("makeupStart", "09:00");
extra.append("makeupEnd", "13:00");
await createTimeOffRequest(omar, extra);
const push = await find("december push");
await setRequestStatus(admin, push.id, "Approved", null, new Date(`${thisYear}-01-01T12:00:00-08:00`));

// 46h of next year's 48h, then 6h more: only fits with the 4h earned in December.
for (const day of ["05", "06"]) {
  await createTimeOffRequest(omar, pto(`${nextYear}-01-${day}`, "00:00", "23:00"));
  await approve(`${nextYear}-01-${day}`);
}
await createTimeOffRequest(omar, pto(`${nextYear}-01-07`, "09:00", "15:00"));
await assert.rejects(() => approve(`${nextYear}-01-07`), new RegExp(`requires 6 hours, but only 2 hours are available for ${nextYear}`));

const january = new Date(`${nextYear}-01-01T12:00:00-08:00`);
await verifyMakeup(admin, push.makeupEntries[0].id, "Worked", january);
assert.equal((await getSnapshot()).balances[omar.id].earnedHours, 4);
await approve(`${nextYear}-01-07`);

// The carried hours are now spent: the shift can't be un-marked, and this year can't use them again.
await assert.rejects(() => verifyMakeup(admin, push.makeupEntries[0].id, "Not Worked", january), new RegExp(`already been used in ${nextYear}`));
assert.equal((await find("december push")).makeupEntries[0].verificationStatus, "Worked");
await createTimeOffRequest(omar, pto(`${thisYear}-12-30`, "09:00", "11:00"));
await assert.rejects(() => approve(`${thisYear}-12-30`), new RegExp(`already been used for time off in ${nextYear}`));
assert.equal((await find(`off ${thisYear}-12-30`)).status, "Pending", "a refused approval must not change the request");
assert.equal((await getSnapshot()).balances[omar.id].usedHours, 0);

console.log("PTO carry-over tests passed.");
