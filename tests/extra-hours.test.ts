import assert from "node:assert/strict";
import type { UserProfile } from "../src/lib/app-data";

process.env.DATABASE_URL = "";

const {
  createTimeOffRequest, deleteRequest, ensureProfile, getSnapshot, parseRequestPayload,
  setRequestStatus, updateProfile, updatePtoAllowance, verifyMakeup
} = await import("../src/lib/app-data");

const admin: UserProfile = {
  id: "xh-admin", authUserId: "xh-admin", email: "xh-admin@example.com", fullName: "Extra Admin",
  role: "Admin", status: "Active", protectedOwner: false
};

const employee = await ensureProfile({ id: "xh-emp", email: "xh-emp@example.com", name: "Extra Employee" });
await updateProfile(admin, employee.id, "Employee", "Active");
employee.status = "Active";
await updatePtoAllowance(admin, employee.id, 8);

type Shift = [string, string, string];

function timeOff(type: string, date: string, start: string, end: string, makeup: Shift[] = []) {
  const data = new FormData();
  data.set("requestType", type);
  data.set("reason", `${type} ${date}`);
  data.set("segmentDate", date);
  data.set("segmentStart", start);
  data.set("segmentEnd", end);
  for (const [makeupDate, makeupStart, makeupEnd] of makeup) {
    data.append("makeupDate", makeupDate);
    data.append("makeupStart", makeupStart);
    data.append("makeupEnd", makeupEnd);
  }
  return data;
}

function extraHours(reason: string, shifts: Shift[]) {
  const data = new FormData();
  data.set("requestType", "Extra Hours");
  data.set("reason", reason);
  for (const [date, start, end] of shifts) {
    data.append("makeupDate", date);
    data.append("makeupStart", start);
    data.append("makeupEnd", end);
  }
  return data;
}

const find = async (reason: string) => (await getSnapshot()).requests.find((request) => request.reason === reason)!;

// From 2027 the old make-up types are gone: time off is PTO only.
await assert.rejects(
  () => createTimeOffRequest(employee, timeOff("Additional Time Off", "2027-02-01", "09:00", "13:00", [["2027-02-06", "09:00", "13:00"]])),
  /time off is PTO only/
);
await assert.rejects(
  () => createTimeOffRequest(employee, timeOff("Emergency/Exception", "2027-01-04", "09:00", "13:00", [["2027-01-09", "09:00", "13:00"]])),
  /time off is PTO only/
);
// 2026 dates still work under the old rules, but the make-up must be done by January 31, 2027.
await assert.rejects(
  () => createTimeOffRequest(employee, timeOff("Additional Time Off", "2026-12-28", "09:00", "13:00", [["2027-02-02", "09:00", "13:00"]])),
  /finished by January 31, 2027/
);
assert.equal(
  parseRequestPayload(timeOff("Additional Time Off", "2026-12-28", "09:00", "13:00", [["2027-01-30", "09:00", "13:00"]])).requestType,
  "Additional Time Off"
);
// An admin fixing an already-existing old-type request keeps it.
assert.equal(
  parseRequestPayload(timeOff("Additional Time Off", "2027-02-01", "09:00", "13:00", [["2027-02-06", "09:00", "13:00"]]), { honorLegacy: true }).requestedHours,
  4
);
assert.throws(() => parseRequestPayload(timeOff("Vacation", "2027-02-01", "09:00", "13:00")), /Choose a request type/);

// The reason and the "working on" note are both optional on extra hours.
{
  const bare = new FormData();
  bare.set("requestType", "Extra Hours");
  bare.append("makeupDate", "2099-02-02");
  bare.append("makeupStart", "17:00");
  bare.append("makeupEnd", "18:00");
  await createTimeOffRequest(employee, bare);
  const noted = extraHours("with note", [["2099-02-03", "17:00", "18:00"]]);
  noted.set("workNote", "  Inventory count  ");
  await createTimeOffRequest(employee, noted);
  const all = (await getSnapshot()).requests;
  const saved = all.find((request) => request.makeupEntries[0]?.date === "2099-02-02")!;
  assert.equal(saved.reason, "");
  assert.equal(saved.workNote, "");
  assert.equal(all.find((request) => request.reason === "with note")!.workNote, "Inventory count");
  await deleteRequest(admin, saved.id);
  await deleteRequest(admin, all.find((request) => request.reason === "with note")!.id);
}

// Extra hours need at least one shift.
await assert.rejects(() => createTimeOffRequest(employee, extraHours("nothing", [])), /at least one Bankable PTO shift/);

// Hours already worked can be logged afterwards: approving them adds them to that year's PTO at once.
const balance = async () => (await getSnapshot()).balances[employee.id];
const { losAngelesDate } = await import("../src/lib/app-time");
const today = losAngelesDate();
await createTimeOffRequest(employee, extraHours("stayed late", [[today, "00:00", "00:15"], ["2099-01-05", "17:00", "19:00"]]));
const logged = await find("stayed late");
assert.equal((await balance()).earnedHours, 0, "nothing counts before approval");
await setRequestStatus(admin, logged.id, "Approved", null, new Date(`${today}T12:00:00-08:00`));
const loggedAfter = await find("stayed late");
assert.equal(loggedAfter.makeupEntries.find((entry) => entry.date === today)!.verificationStatus, "Worked");
assert.equal(loggedAfter.makeupEntries.find((entry) => entry.date === "2099-01-05")!.verificationStatus, "Pending", "future shifts still need marking");
assert.equal((await balance()).earnedHours, 0.25);
assert.equal((await balance()).remainingHours, 8.25);
await deleteRequest(admin, logged.id);

// 12h of PTO is more than the 8h allowance. The employee can still ask; approval is refused until
// the extra hours are worked.
const Y = Number(today.slice(0, 4));
const bigPto = () => timeOff("PTO", `${Y}-03-10`, "09:00", "21:00");
const approve = async (reason: string) => setRequestStatus(admin, (await find(reason)).id, "Approved");
await createTimeOffRequest(employee, bigPto());
await assert.rejects(() => approve(`PTO ${Y}-03-10`), /requires 12 hours, but only 8 hours are available for .*Bankable PTO hours/);

await createTimeOffRequest(employee, extraHours("campaign launch", [[`${Y}-03-01`, "17:00", "19:00"], [`${Y}-03-02`, "17:00", "19:00"]]));
const extra = await find("campaign launch");
assert.equal(extra.segments.length, 0, "extra hours take no time off");
assert.equal(extra.totalRequestedHours, 0);
assert.equal(extra.totalMakeupHours, 4);
assert.equal(extra.isLateNotice, false);

// Submitting it again is caught as a duplicate.
assert.equal((await createTimeOffRequest(employee, extraHours("campaign launch", [[`${Y}-03-02`, "17:00", "19:00"], [`${Y}-03-01`, "17:00", "19:00"]]))).status, "duplicate");

// Approved but not yet worked: nothing is earned.
await setRequestStatus(admin, extra.id, "Approved", null, new Date(`${Y}-01-01T12:00:00-08:00`));
await assert.rejects(() => approve(`PTO ${Y}-03-10`), /only 8 hours are available/);

// Worked and marked: the hours join the 2027 PTO balance.
const afterShifts = new Date(`${Y}-03-03T12:00:00-08:00`);
for (const entry of extra.makeupEntries) await verifyMakeup(admin, entry.id, "Worked", afterShifts);
await approve(`PTO ${Y}-03-10`);

// The balance is now 0h, so nothing more fits, and the earned hours can't be taken back.
await createTimeOffRequest(employee, timeOff("PTO", `${Y}-03-11`, "09:00", "10:00"));
await assert.rejects(() => approve(`PTO ${Y}-03-11`), /only 0 hours are available/);
await assert.rejects(() => verifyMakeup(admin, extra.makeupEntries[0].id, "Not Worked", afterShifts), /already been used in/);
assert.equal((await find("campaign launch")).makeupEntries[0].verificationStatus, "Worked");
await assert.rejects(() => deleteRequest(admin, extra.id), /already been used in/);
assert.ok(await find("campaign launch"), "a refused delete keeps the request");

// Used hours don't carry: next year is the plain 48h allowance.
await createTimeOffRequest(employee, timeOff("PTO", `${Y + 1}-01-05`, "00:00", "23:00"));
await createTimeOffRequest(employee, timeOff("PTO", `${Y + 1}-01-06`, "00:00", "23:00"));
await createTimeOffRequest(employee, timeOff("PTO", `${Y + 1}-01-07`, "09:00", "12:00"));
await approve(`PTO ${Y + 1}-01-05`);
await approve(`PTO ${Y + 1}-01-06`);
await assert.rejects(() => approve(`PTO ${Y + 1}-01-07`), new RegExp(`only 2 hours are available for ${Y + 1}`));

// Once the PTO is removed, the extra hours can be un-marked again.
await deleteRequest(admin, (await find(`PTO ${Y}-03-10`)).id);
await verifyMakeup(admin, extra.makeupEntries[0].id, "Not Worked", afterShifts);
await createTimeOffRequest(employee, bigPto());
await assert.rejects(() => approve(`PTO ${Y}-03-10`), /only 10 hours are available/);

console.log("Bankable PTO tests passed.");
