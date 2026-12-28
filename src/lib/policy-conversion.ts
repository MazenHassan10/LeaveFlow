import { canUsePriorYear } from "./pto";

// Turns requests made under the old rules (a day off paid back with make-up hours) into the new
// ones: the make-up shifts become extra hours that earn PTO, and the day off becomes a PTO day
// paid from what the person has. Nothing here touches the database; it only works out the plan.

export type LegacyShift = { id: string; date: string; hours: number; status: "Pending" | "Worked" | "Not Worked" };

export type LegacyRequest = {
  id: string;
  employeeId: string;
  employeeName: string;
  requestType: string;
  status: "Pending" | "Approved";
  // Pacific date the request was made: a January day off can only use last year's hours when it
  // was requested before that year ended.
  submittedDate: string;
  date: string;
  hours: number;
  shifts: LegacyShift[];
};

export type ConversionPlan = {
  request: LegacyRequest;
  // "ready" can be converted as is; "short" has to go back to the policy owner first.
  outcome: "ready" | "short";
  // How the day off is paid.
  priorYearHours: number;
  sameYearHours: number;
  // Make-up hours already worked: they count as PTO straight away.
  earnedNow: number;
  // Make-up hours still to be worked (or on a request not approved yet).
  earnedLater: number;
  // Pending requests only: last year's hours it counts on that are not worked yet. It can be
  // approved once they are.
  waitsForHours: number;
  shortBy: number;
  // When short: would the shifts still to be worked cover the gap?
  coveredOnceWorked: boolean;
};

const round = (value: number) => Number(value.toFixed(2));
const yearOf = (date: string) => Number(date.slice(0, 4));

export function planConversion(
  requests: LegacyRequest[],
  // Hours the person has left for a year today (allowance + earned - used).
  remaining: (employeeId: string, year: number) => number
): ConversionPlan[] {
  const confirmed = new Map<string, number>();
  const planned = new Map<string, number>();
  const key = (employeeId: string, year: number) => `${employeeId}:${year}`;
  const have = (employeeId: string, year: number) => {
    const id = key(employeeId, year);
    if (!confirmed.has(id)) confirmed.set(id, remaining(employeeId, year));
    return confirmed.get(id)!;
  };

  // Earliest day off first, so earlier days get first call on the hours.
  const ordered = [...requests].sort((a, b) =>
    a.employeeId.localeCompare(b.employeeId) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  return ordered.map((request) => {
    const { employeeId } = request;
    const year = yearOf(request.date);
    const approved = request.status === "Approved";
    const now = new Map<number, number>();
    const later = new Map<number, number>();
    for (const shift of request.shifts) {
      if (shift.status === "Not Worked") continue;
      const bucket = approved && shift.status === "Worked" ? now : later;
      bucket.set(yearOf(shift.date), round((bucket.get(yearOf(shift.date)) ?? 0) + shift.hours));
    }
    const sum = (bucket: Map<number, number>) => round([...bucket.values()].reduce((total, hours) => total + hours, 0));
    const there = (target: number) => Math.max(round(have(employeeId, target) + (now.get(target) ?? 0)), 0);
    const coming = (target: number) => round((planned.get(key(employeeId, target)) ?? 0) + (later.get(target) ?? 0));

    const january = canUsePriorYear(request.date, request.submittedDate);
    let need = request.hours;
    // Last year's hours first: they end otherwise, and it leaves the new year's allowance alone.
    const priorThere = january ? round(Math.min(need, there(year - 1))) : 0;
    need = round(need - priorThere);
    // A request still waiting for approval may count on last year's shifts that aren't worked yet.
    const waitsForHours = january && !approved ? round(Math.min(need, coming(year - 1))) : 0;
    need = round(need - waitsForHours);
    const sameYearHours = round(Math.min(need, there(year)));
    need = round(need - sameYearHours);

    const base = { request, earnedNow: sum(now), earnedLater: sum(later) };
    if (need > 0) {
      const unusedComing = round(coming(year) + (january ? coming(year - 1) - waitsForHours : 0));
      return {
        ...base, outcome: "short" as const, priorYearHours: 0, sameYearHours: 0, waitsForHours: 0,
        shortBy: need, coveredOnceWorked: need <= unusedComing,
      };
    }

    // Converted: its shifts now earn PTO, and the day off takes its hours.
    for (const [shiftYear, hours] of now) confirmed.set(key(employeeId, shiftYear), round(have(employeeId, shiftYear) + hours));
    for (const [shiftYear, hours] of later) planned.set(key(employeeId, shiftYear), round((planned.get(key(employeeId, shiftYear)) ?? 0) + hours));
    if (priorThere) confirmed.set(key(employeeId, year - 1), round(have(employeeId, year - 1) - priorThere));
    if (waitsForHours) planned.set(key(employeeId, year - 1), round((planned.get(key(employeeId, year - 1)) ?? 0) - waitsForHours));
    if (sameYearHours) confirmed.set(key(employeeId, year), round(have(employeeId, year) - sameYearHours));
    return {
      ...base, outcome: "ready" as const, priorYearHours: round(priorThere + waitsForHours), sameYearHours,
      waitsForHours, shortBy: 0, coveredOnceWorked: false,
    };
  });
}

// One plain sentence per request, for the report.
export function describePlan(plan: ConversionPlan) {
  const { request } = plan;
  const year = yearOf(request.date);
  const shifts = request.shifts.length
    ? `${request.shifts.length} scheduled shift${request.shifts.length === 1 ? "" : "s"} (${plan.earnedNow}h worked, ${plan.earnedLater}h still to work)`
    : "no scheduled shifts";
  const head = `${request.employeeName}: ${request.hours}h off on ${request.date} (${request.requestType}, ${request.status}), ${shifts}`;
  if (plan.outcome === "short") {
    return `${head}. SHORT by ${plan.shortBy}h${plan.coveredOnceWorked ? ", covered once the remaining shifts are worked" : ""}.`;
  }
  const parts = [
    plan.priorYearHours ? `${plan.priorYearHours}h from ${year - 1}` : "",
    plan.sameYearHours ? `${plan.sameYearHours}h from ${year}` : "",
  ].filter(Boolean).join(" + ");
  const waits = plan.waitsForHours ? ` Approval waits for ${plan.waitsForHours}h of ${year - 1} shifts to be worked.` : "";
  return `${head}. PTO paid with ${parts}.${waits}`;
}
