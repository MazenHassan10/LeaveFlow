import type { AppSnapshot, TimeOffRequest } from "./app-data";
import { addCivilDays } from "./app-time";
import { buildReportCalendarEvents, type ReportCalendarEvent } from "./report-calendar";

export const UPCOMING_WINDOW_DAYS = 30;

// Approved days off and make-up shifts from today through the next `days` days, soonest first.
// Uses the same events as the reminder emails so the page and the emails always agree.
export function buildUpcomingEvents(snapshot: AppSnapshot, today: string, days = UPCOMING_WINDOW_DAYS): ReportCalendarEvent[] {
  const lastDay = addCivilDays(today, days);
  return buildReportCalendarEvents(snapshot).filter((event) => event.date >= today && event.date <= lastDay);
}

function requestDates(request: TimeOffRequest) {
  return [...request.segments.map((segment) => segment.date), ...request.makeupEntries.map((entry) => entry.date)].sort();
}

function firstDate(request: TimeOffRequest) {
  return requestDates(request)[0] || "";
}

// Extra hours a person has asked for in a year that are not marked yet. A January day off may count
// on them when it is requested; it can only be approved once they are worked.
export function plannedExtraHours(requests: TimeOffRequest[], employeeId: string, year: number) {
  return Number(requests
    .filter((request) => request.employeeId === employeeId && request.requestType === "Extra Hours"
      && (request.status === "Pending" || request.status === "Approved"))
    .flatMap((request) => request.makeupEntries)
    .filter((entry) => entry.verificationStatus === "Pending" && entry.date.startsWith(String(year)))
    .reduce((total, entry) => total + entry.plannedHours, 0)
    .toFixed(2));
}

export type EmployeeRequestGroups = {
  pending: TimeOffRequest[];
  upcoming: TimeOffRequest[];
  past: TimeOffRequest[];
};

// Pending first, then approved requests with anything still ahead, then everything else.
export function groupEmployeeRequests(requests: TimeOffRequest[], today: string): EmployeeRequestGroups {
  const byFirstDate = (left: TimeOffRequest, right: TimeOffRequest) => firstDate(left).localeCompare(firstDate(right));
  const pending = requests.filter((request) => request.status === "Pending").sort(byFirstDate);
  const upcoming = requests
    .filter((request) => request.status === "Approved" && requestDates(request).some((date) => date >= today))
    .sort(byFirstDate);
  const shown = new Set([...pending, ...upcoming]);
  const past = requests
    .filter((request) => !shown.has(request))
    .sort((left, right) => String(right.submittedAt).localeCompare(String(left.submittedAt)));
  return { pending, upcoming, past };
}
