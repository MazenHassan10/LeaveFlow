import assert from "node:assert/strict";
import { describePlan, planConversion, type LegacyRequest } from "../src/lib/policy-conversion";

function request(overrides: Partial<LegacyRequest> & Pick<LegacyRequest, "id" | "date" | "hours">): LegacyRequest {
  return {
    employeeId: "omar", employeeName: "Omar", requestType: "Additional Time Off", status: "Approved",
    submittedDate: "2026-12-01", shifts: [], ...overrides,
  };
}

// Balances today: nothing left from 2026 unless a test says so, a full 48h for 2027.
const balances = (left2026: number, left2027 = 48) => (_: string, year: number) => (year === 2026 ? left2026 : left2027);

// Omar: 8h off on January 12, both December make-up shifts already worked.
let [plan] = planConversion([request({
  id: "a", date: "2027-01-12", hours: 8,
  shifts: [{ id: "s1", date: "2026-12-20", hours: 4, status: "Worked" }, { id: "s2", date: "2026-12-27", hours: 4, status: "Worked" }],
})], balances(0));
assert.equal(plan.outcome, "ready");
assert.equal(plan.priorYearHours, 8, "paid by the hours he worked in December");
assert.equal(plan.sameYearHours, 0, "the 2027 allowance is untouched");
assert.match(describePlan(plan), /PTO paid with 8h from 2026\./);

// Only one shift worked so far on an approved day off: the rest comes out of 2027.
[plan] = planConversion([request({
  id: "b", date: "2027-01-12", hours: 8,
  shifts: [{ id: "s1", date: "2026-12-20", hours: 4, status: "Worked" }, { id: "s2", date: "2026-12-27", hours: 4, status: "Pending" }],
})], balances(0));
assert.equal(plan.outcome, "ready");
assert.deepEqual([plan.priorYearHours, plan.sameYearHours, plan.earnedLater], [4, 4, 4]);

// A missed shift earns nothing.
[plan] = planConversion([request({
  id: "c", date: "2027-01-12", hours: 8,
  shifts: [{ id: "s1", date: "2026-12-20", hours: 4, status: "Worked" }, { id: "s2", date: "2026-12-27", hours: 4, status: "Not Worked" }],
})], balances(0));
assert.deepEqual([plan.priorYearHours, plan.sameYearHours, plan.earnedLater], [4, 4, 0]);

// Leftover 2026 allowance counts too, and is used before 2027.
[plan] = planConversion([request({ id: "d", date: "2027-01-08", hours: 8 })], balances(6));
assert.deepEqual([plan.priorYearHours, plan.sameYearHours], [6, 2]);

// February never uses last year, even with hours left there.
[plan] = planConversion([request({ id: "e", date: "2027-02-03", hours: 8 })], balances(6));
assert.deepEqual([plan.priorYearHours, plan.sameYearHours], [0, 8]);

// A request still pending may count on December shifts not worked yet; approval waits for them.
[plan] = planConversion([request({
  id: "f", date: "2027-01-12", hours: 8, status: "Pending",
  shifts: [{ id: "s1", date: "2026-12-28", hours: 8, status: "Pending" }],
})], balances(0));
assert.equal(plan.outcome, "ready");
assert.deepEqual([plan.priorYearHours, plan.waitsForHours, plan.sameYearHours], [8, 8, 0]);
assert.match(describePlan(plan), /Approval waits for 8h of 2026 shifts/);

// Not enough anywhere: it goes back to the policy owner instead of being converted.
[plan] = planConversion([request({
  id: "g", date: "2027-03-10", hours: 8,
  shifts: [{ id: "s1", date: "2027-03-20", hours: 8, status: "Pending" }],
})], balances(0, 5));
assert.equal(plan.outcome, "short");
assert.equal(plan.shortBy, 3);
assert.equal(plan.coveredOnceWorked, true);
assert.match(describePlan(plan), /SHORT by 3h, covered once the remaining shifts are worked/);

// Two days off share one balance: the earlier day is paid first.
const plans = planConversion([
  request({ id: "late", date: "2027-01-20", hours: 8 }),
  request({ id: "early", date: "2027-01-05", hours: 8 }),
], balances(10, 4));
assert.deepEqual(plans.map((item) => item.request.id), ["early", "late"]);
assert.deepEqual([plans[0].priorYearHours, plans[0].sameYearHours], [8, 0]);
// 2h left from 2026 and 4h for 2027 can't pay for 8h: nothing is taken, and it is reported.
assert.equal(plans[1].outcome, "short");
assert.equal(plans[1].shortBy, 2);
assert.deepEqual([plans[1].priorYearHours, plans[1].sameYearHours], [0, 0]);

console.log("Policy conversion plan tests passed.");
