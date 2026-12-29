export const ORIGINAL_ADMIN_EMAIL = "apatel@scopeshealthcare.com";
// Gets the whole team's schedule every Sunday (direct supervisor of all staff).
export const SCHEDULE_COPY_EMAIL = "mazen@scopeshealthcare.com";
export const PTO_ALLOWANCE_HOURS = 48;
export const ADVANCE_NOTICE_DAYS = 14;

export type AppRole = "Admin" | "Manager" | "Employee";
export type ProfileStatus = "Pending" | "Active" | "Disabled";

// A Manager has full admin privileges AND is tracked as an employee for PTO.
export function roleHasAdminAccess(role: AppRole) {
  return role === "Admin" || role === "Manager";
}

export function roleTracksPto(role: AppRole) {
  return role === "Employee" || role === "Manager";
}
export type RequestStatus = "Pending" | "Approved" | "Rejected" | "Cancelled";
// "Extra Hours": approved extra work that, once marked worked, is added to the person's PTO balance.
// "Additional Time Off" and "Emergency/Exception" are the old make-up-afterwards types; they end with 2026.
export type RequestType = "PTO" | "Extra Hours" | "Additional Time Off" | "Emergency/Exception";
export const REQUEST_TYPES: RequestType[] = ["PTO", "Extra Hours", "Additional Time Off", "Emergency/Exception"];

// The PTO-only policy: from this date, time off is PTO only and extra hours can be earned.
export const NEW_POLICY_START = "2027-01-01";
// Make-up hours agreed under the old rules must be finished by this date.
export const LEGACY_MAKEUP_DEADLINE = "2027-01-31";

export function isExtraHours(type: RequestType | string) {
  return type === "Extra Hours";
}

export function isLegacyRequestType(type: RequestType | string) {
  return type === "Additional Time Off" || type === "Emergency/Exception";
}

export function requestTypeLabel(type: RequestType | string) {
  return isExtraHours(type) ? "Bankable PTO" : type;
}

// What the shifts attached to a request are called. Bankable PTO is added to the balance once worked;
// "Scheduled hours" repay time already taken on an old 2026 request and add nothing to the balance.
export function shiftKindLabel(type: RequestType | string) {
  return isExtraHours(type) ? "Bankable PTO" : "Scheduled hours";
}
export type MakeupStatus = "Pending" | "Worked" | "Not Worked";

export function calculateHours(startTime: string, endTime: string) {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Number(((end - start) / 60).toFixed(2));
}

export function daysBetween(todayISO: string, targetISO: string) {
  const today = new Date(`${todayISO}T00:00:00`);
  const target = new Date(`${targetISO}T00:00:00`);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export function isLateNotice(todayISO: string, firstDate: string) {
  return daysBetween(todayISO, firstDate) < ADVANCE_NOTICE_DAYS;
}

// One PTO balance per calendar year. It starts with the yearly allowance, plus everything left unused
// from the year before ("carried"), plus hours earned this year, minus the time off taken.
export type YearBalance = {
  year: number;
  allowance: number;
  carried: number;
  earned: number;
  used: number;
  remaining: number;
};

const roundPto = (value: number) => Number(value.toFixed(2));

// Works out every year from the first one known up to `throughYear`, because what carries into a
// year depends on the year before. All unused hours move on, whether from the allowance or earned.
export function buildYearBalances(
  rows: Array<{ year: number; allowance: number; used: number }>,
  earned: Array<{ year: number; hours: number }>,
  throughYear?: number
): YearBalance[] {
  const years = [...rows.map((row) => row.year), ...earned.map((item) => item.year), ...(throughYear ? [throughYear] : [])];
  if (!years.length) return [];
  const balances: YearBalance[] = [];
  let carried = 0;
  for (let year = Math.min(...years); year <= Math.max(...years); year += 1) {
    const row = rows.find((item) => item.year === year);
    const allowance = row?.allowance ?? PTO_ALLOWANCE_HOURS;
    const used = row?.used ?? 0;
    const earnedHours = roundPto(earned.filter((item) => item.year === year).reduce((total, item) => total + item.hours, 0));
    const remaining = roundPto(allowance + carried + earnedHours - used);
    balances.push({ year, allowance, carried, earned: earnedHours, used, remaining });
    carried = Math.max(remaining, 0);
  }
  return balances;
}

export function roleForEmail(email: string) {
  return { role: "Employee" as AppRole, status: "Pending" as ProfileStatus, protectedOwner: false };
}
