import assert from "node:assert/strict";

process.env.DATABASE_URL = "";
const { addCompanyHoliday, ensureProfile, getCompanyHolidays, getSnapshot, removeCompanyHoliday, updateProfile } = await import("../src/lib/app-data");
const { describeAuditEvent } = await import("../src/lib/audit-labels");

const owner = await ensureProfile({ id: "hol-owner", email: "admin@leaveflow.local", name: "Owner" });
const employee = await ensureProfile({ id: "hol-emp", email: "hol.employee@example.com", name: "Hol Employee" });
await updateProfile(owner, employee.id, "Employee", "Active");
const activeEmployee = { ...employee, status: "Active" as const };

// Admins only.
await assert.rejects(() => addCompanyHoliday(activeEmployee, "2027-01-18", "Holiday"), /Admin access required/);
await assert.rejects(() => removeCompanyHoliday(activeEmployee, "2027-01-18"), /Admin access required/);

// A real date and a name are needed.
await assert.rejects(() => addCompanyHoliday(owner, "", "Holiday"), /Choose the date/);
await assert.rejects(() => addCompanyHoliday(owner, "2027-02-30", "Holiday"), /Choose the date/);
await assert.rejects(() => addCompanyHoliday(owner, "2027-01-18", "   "), /Enter the name/);
await assert.rejects(() => addCompanyHoliday(owner, "2027-01-18", "x".repeat(81)), /80 characters/);

await addCompanyHoliday(owner, "2027-05-31", "Memorial Day");
await addCompanyHoliday(owner, "2027-01-01", "  New  Year's Day ");
assert.deepEqual(await getCompanyHolidays(), [
  { date: "2027-01-01", name: "New Year's Day" },
  { date: "2027-05-31", name: "Memorial Day" },
], "sorted by date, spacing cleaned");
await assert.rejects(() => addCompanyHoliday(owner, "2027-05-31", "Other"), /Mon, May 31 is already on the holiday list/);

await removeCompanyHoliday(owner, "2027-05-31");
await assert.rejects(() => removeCompanyHoliday(owner, "2027-05-31"), /no longer exists/);
assert.equal((await getCompanyHolidays()).length, 1);

// Both changes are in the activity history, in plain words.
const snapshot = await getSnapshot();
const lines = snapshot.auditEvents.filter((event) => event.targetType === "company_holiday").map((event) => describeAuditEvent(event, snapshot));
assert.equal(lines.length, 3);
assert.equal(lines[0].text, "removed the company holiday Memorial Day");
assert.equal(lines[0].detail, "Mon, May 31");
assert.equal(lines[1].text, "added the company holiday New Year's Day");

console.log("Holiday tests passed.");
