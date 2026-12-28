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
// "Extra Hours": approved extra work that, once marked worked, is added to the person's PTO for that year.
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

// A January day off can be paid from last year's leftover hours (allowance and earned), as long as
// it was requested before that year ended. `submittedISO` is the Pacific date the request was made.
export function canUsePriorYear(segmentDate: string, submittedISO: string) {
  return segmentDate.slice(5, 7) === "01" && Number(submittedISO.slice(0, 4)) < Number(segmentDate.slice(0, 4));
}

// "6h from 2026 + 2h from 2027" for a January day off that uses last year's hours; null otherwise.
export function priorYearSplitLabel(request: { priorYearHours?: number; totalRequestedHours: number; segments: Array<{ date: string }> }) {
  const prior = request.priorYearHours ?? 0;
  const date = request.segments[0]?.date;
  if (!prior || !date) return null;
  const year = Number(date.slice(0, 4));
  const rest = Number((request.totalRequestedHours - prior).toFixed(2));
  return rest > 0 ? `${prior}h from ${year - 1} + ${rest}h from ${year}` : `${prior}h from ${year - 1}`;
}

export function roleForEmail(email: string) {
  return { role: "Employee" as AppRole, status: "Pending" as ProfileStatus, protectedOwner: false };
}
