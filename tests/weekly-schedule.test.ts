import assert from "node:assert/strict";
import type { EmailMessage } from "../src/lib/email";
import type { RequestType } from "../src/lib/pto";

process.env.DATABASE_URL = "";
const { addCompanyHoliday, createTimeOffRequest, ensureProfile, getSnapshot, setRequestStatus, updateProfile } = await import("../src/lib/app-data");
const { sendWeeklySchedules, shouldSendWeeklySchedules } = await import("../src/lib/weekly-schedule");
const { SCHEDULE_COPY_EMAIL } = await import("../src/lib/pto");

// Sunday 7 PM Pacific: Monday 03:00 UTC in winter (PST), Monday 02:00 UTC in summer (PDT).
assert.equal(shouldSendWeeklySchedules(new Date("2027-01-04T03:00:00Z")), true);
assert.equal(shouldSendWeeklySchedules(new Date("2027-01-04T03:59:00Z")), true, "a late start within the hour still sends");
assert.equal(shouldSendWeeklySchedules(new Date("2027-01-04T02:00:00Z")), false);
assert.equal(shouldSendWeeklySchedules(new Date("2027-07-05T02:00:00Z")), true);
assert.equal(shouldSendWeeklySchedules(new Date("2027-07-05T03:00:00Z")), false);
assert.equal(shouldSendWeeklySchedules(new Date("2027-01-05T03:00:00Z")), false, "Monday evening");
// Exactly one of the two cron times sends, also on the Sundays the clocks change.
for (const monday of ["2027-03-15", "2027-11-08"]) {
  const sends = ["02", "03"].filter((hour) => shouldSendWeeklySchedules(new Date(`${monday}T${hour}:00:00Z`)));
  assert.equal(sends.length, 1, monday);
}

const owner = await ensureProfile({ id: "ws-owner", email: "admin@leaveflow.local", name: "Owner" });
async function person(id: string, name: string, role: "Admin" | "Manager" | "Employee", status: "Active" | "Pending" | "Disabled") {
  const profile = await ensureProfile({ id, email: `${id}@example.com`, name });
  await updateProfile(owner, profile.id, role, status);
  return { ...profile, role, status };
}
const maya = await person("ws-maya", "Maya Rivera", "Employee", "Active");
await person("ws-jon", "Jon Chen", "Manager", "Active");
await person("ws-new", "New Person", "Employee", "Pending");
await person("ws-gone", "Gone Person", "Employee", "Disabled");
await person("ws-admin", "Only Admin", "Admin", "Active");

async function request(type: RequestType, reason: string, date: string, start: string, end: string, approve: boolean) {
  const form = new FormData();
  form.set("requestType", type);
  form.set("reason", reason);
  const prefix = type === "PTO" ? "segment" : "makeup";
  form.set(`${prefix}Date`, date);
  form.set(`${prefix}Start`, start);
  form.set(`${prefix}End`, end);
  await createTimeOffRequest(maya, form);
  if (!approve) return;
  const saved = (await getSnapshot()).requests.find((item) => item.reason === reason)!;
  await setRequestStatus(owner, saved.id, "Approved");
}
await addCompanyHoliday(owner, "2027-01-15", "Test Holiday");
await request("PTO", "approved off", "2027-01-05", "09:00", "17:00", true);
await request("Extra Hours", "approved shift", "2027-01-06", "07:00", "09:00", true);
await request("PTO", "still pending", "2027-01-07", "09:00", "17:00", false);

const sent: EmailMessage[] = [];
const now = new Date("2027-01-04T03:00:00Z");

// Wrong time: nothing happens, and nothing is marked as sent.
assert.equal((await sendWeeklySchedules(new Date("2027-01-04T02:00:00Z"), async (message) => { sent.push(message); return { sent: true, skipped: false }; })).skipped, true);
assert.equal(sent.length, 0);

// One recipient fails; the others and the team email still go out.
const first = await sendWeeklySchedules(now, async (message) => {
  if (message.to[0] === "ws-jon@example.com") throw new Error("mailbox unavailable");
  sent.push(message);
  return { sent: true, skipped: false };
});
assert.deepEqual(first, { skipped: false, monday: "2027-01-04", sent: 2, failed: 1 });
assert.deepEqual(sent.map((message) => message.to), [["ws-maya@example.com"], [SCHEDULE_COPY_EMAIL]], "active Employees and Managers only");

const [staff, team] = sent;
assert.equal(staff.subject, "Your LeaveFlow schedule: Mon, Jan 4 to Sun, Jan 17");
assert.match(staff.text, /Week 1 \(Mon, Jan 4 to Sun, Jan 10\): 34h/);
assert.match(staff.text, /Week 2 \(Mon, Jan 11 to Sun, Jan 17\): 32h/);
assert.match(staff.text, /Tue, Jan 5: Off - PTO/);
assert.match(staff.text, /Wed, Jan 6: 7:00 AM-5:00 PM \(10h\) - Bankable PTO 7:00 AM-9:00 AM/);
assert.match(staff.text, /Thu, Jan 7: 9:00 AM-5:00 PM \(8h\)\n/, "pending time off is not applied");
assert.match(staff.text, /Fri, Jan 15: Off - Holiday: Test Holiday/);
assert.match(staff.html, /Your next two weeks/);

assert.equal(team.subject, "LeaveFlow team schedule: Mon, Jan 4 to Sun, Jan 17");
assert.match(team.text, /could not be sent to: Jon Chen\./);
assert.match(team.text, /Fri, Jan 15: Test Holiday/);
assert.match(team.text, /Maya Rivera: Mon 8h, Tue Off, Wed 10h, Thu 8h, Fri 8h, Sat Off, Sun Off \(34h\)/);
assert.match(team.text, /Maya Rivera, Tue, Jan 5: Off - PTO/);
assert.doesNotMatch(team.text, /New Person|Gone Person|Only Admin/);
assert.doesNotMatch(team.text.split("Changes from regular hours:")[1], /Jon Chen/, "a holiday alone is not a personal change");

// A second run in the same hour sends nothing again.
const second = await sendWeeklySchedules(now, async (message) => { sent.push(message); return { sent: true, skipped: false }; });
assert.deepEqual(second, { skipped: false, monday: "2027-01-04", sent: 0, failed: 0 });
assert.equal(sent.length, 2);

console.log("Weekly schedule tests passed.");
