import assert from "node:assert/strict";
import type { ReportCalendarEvent } from "../src/lib/report-calendar";
import { buildSchedule, scheduleHoursLabel, totalHours } from "../src/lib/work-schedule";

const MONDAY = "2027-01-04";
let id = 0;
function event(type: "off" | "makeup", date: string, startTime: string, endTime: string, extra: Partial<ReportCalendarEvent> = {}): ReportCalendarEvent {
  id += 1;
  return {
    id: String(id), date, type, requestId: "r", employeeId: "e", employeeName: "Maya", employeeEmail: "maya@example.com",
    startTime, endTime, hours: 0, requestType: type === "off" ? "PTO" : "Extra Hours", reason: "", ...extra
  };
}
const day = (date: string, events: ReportCalendarEvent[], holidays = [] as Array<{ date: string; name: string }>) =>
  buildSchedule(MONDAY, holidays, events).find((item) => item.date === date)!;
const summary = (item: ReturnType<typeof day>) => [scheduleHoursLabel(item), item.hours, item.notes.join("; ")];

// Two regular weeks: Monday to Friday 9 to 5, weekends off.
const regular = buildSchedule(MONDAY, [], []);
assert.equal(regular.length, 14);
assert.equal(regular[0].date, "2027-01-04");
assert.equal(regular[13].date, "2027-01-17");
assert.equal(totalHours(regular), 80);
assert.deepEqual(regular.slice(0, 7).map((item) => item.hours), [8, 8, 8, 8, 8, 0, 0]);
assert.ok(regular.every((item) => !item.changed));
assert.equal(scheduleHoursLabel(regular[0]), "9:00 AM-5:00 PM");
assert.equal(scheduleHoursLabel(regular[5]), "Off");

// Time off: full day, half day, and an hour in the middle.
assert.deepEqual(summary(day("2027-01-05", [event("off", "2027-01-05", "09:00", "17:00")])), ["Off", 0, "PTO"]);
assert.deepEqual(summary(day("2027-01-05", [event("off", "2027-01-05", "09:00", "13:00")])),
  ["1:00 PM-5:00 PM", 4, "PTO 9:00 AM-1:00 PM"]);
assert.deepEqual(summary(day("2027-01-05", [event("off", "2027-01-05", "12:00", "13:00")])),
  ["9:00 AM-12:00 PM, 1:00 PM-5:00 PM", 7, "PTO 12:00 PM-1:00 PM"]);
// Two halves add up to a full day off.
assert.deepEqual(summary(day("2027-01-05", [event("off", "2027-01-05", "09:00", "13:00"), event("off", "2027-01-05", "13:00", "17:00")])), ["Off", 0, "PTO"]);

// Holidays remove the regular hours; PTO on a holiday changes nothing.
const holidays = [{ date: "2027-01-06", name: "Test Day" }];
assert.deepEqual(summary(day("2027-01-06", [], holidays)), ["Off", 0, "Holiday: Test Day"]);
assert.deepEqual(summary(day("2027-01-06", [event("off", "2027-01-06", "09:00", "17:00")], holidays)), ["Off", 0, "Holiday: Test Day"]);
// Someone scheduled on a holiday still sees their hours.
assert.deepEqual(summary(day("2027-01-06", [event("makeup", "2027-01-06", "09:00", "17:00")], holidays)),
  ["9:00 AM-5:00 PM", 8, "Holiday: Test Day; Bankable PTO 9:00 AM-5:00 PM"]);

// Bankable PTO before work joins the regular day; on a weekend it stands alone.
assert.deepEqual(summary(day("2027-01-07", [event("makeup", "2027-01-07", "07:00", "09:00")])),
  ["7:00 AM-5:00 PM", 10, "Bankable PTO 7:00 AM-9:00 AM"]);
assert.deepEqual(summary(day("2027-01-09", [event("makeup", "2027-01-09", "10:00", "12:30")])),
  ["10:00 AM-12:30 PM", 2.5, "Bankable PTO 10:00 AM-12:30 PM"]);
assert.deepEqual(summary(day("2027-01-07", [event("makeup", "2027-01-07", "18:00", "20:00")])),
  ["9:00 AM-5:00 PM, 6:00 PM-8:00 PM", 10, "Bankable PTO 6:00 PM-8:00 PM"]);

// Overlapping hours are counted once.
assert.equal(day("2027-01-07", [event("makeup", "2027-01-07", "08:00", "10:00")]).hours, 9);
// Bankable PTO before work on a day off.
assert.deepEqual(summary(day("2027-01-07", [event("off", "2027-01-07", "09:00", "17:00"), event("makeup", "2027-01-07", "07:00", "09:00")])),
  ["7:00 AM-9:00 AM", 2, "PTO; Bankable PTO 7:00 AM-9:00 AM"]);

// Shifts on old 2026 requests do not earn PTO, so they have their own name; "Not Worked" ones are gone.
assert.deepEqual(summary(day("2027-01-09", [event("makeup", "2027-01-09", "09:00", "11:00", { requestType: "Additional Time Off" })])),
  ["9:00 AM-11:00 AM", 2, "Scheduled hours 9:00 AM-11:00 AM"]);
assert.equal(day("2027-01-09", [event("makeup", "2027-01-09", "09:00", "11:00", { makeupStatus: "Not Worked" })]).hours, 0);

console.log("Work schedule tests passed.");
