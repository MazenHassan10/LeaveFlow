import type { CompanyHoliday } from "./app-data";
import { addCivilDays, formatTimeRange12Hour } from "./app-time";
import { shiftKindLabel } from "./pto";
import type { ReportCalendarEvent } from "./report-calendar";

// Everyone's regular hours: Monday to Friday, 9:00 AM to 5:00 PM Pacific.
export const REGULAR_START = "09:00";
export const REGULAR_END = "17:00";
export const SCHEDULE_DAYS = 14;

export type TimeRange = { startTime: string; endTime: string };

export type ScheduleDay = {
  date: string;
  // When the person works that day, merged and in order. Empty when they are off.
  ranges: TimeRange[];
  hours: number;
  holiday: string | null;
  // What makes the day different from a regular one: holiday, time off, added hours.
  notes: string[];
  // False when the day is exactly a regular working day or a regular weekend day.
  changed: boolean;
};

type Span = [start: number, end: number];

function toMinutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function toTime(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

// The parts of `span` left after taking `cut` out of it.
function subtract([start, end]: Span, [cutStart, cutEnd]: Span): Span[] {
  const left: Span = [start, Math.min(end, cutStart)];
  const right: Span = [Math.max(start, cutEnd), end];
  return [left, right].filter(([from, to]) => to > from);
}

// Joins overlapping and touching spans, so no hour is counted twice and 7-9 plus 9-5 reads as 7-5.
function merge(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const [start, end] of [...spans].sort((left, right) => left[0] - right[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function isWeekend(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function eventSpan(event: ReportCalendarEvent): Span {
  return [toMinutes(event.startTime), toMinutes(event.endTime)];
}

function buildDay(date: string, holiday: string | null, events: ReportCalendarEvent[]): ScheduleDay {
  const regular: Span = [toMinutes(REGULAR_START), toMinutes(REGULAR_END)];
  const hasRegularHours = !holiday && !isWeekend(date);
  const off = events.filter((event) => event.type === "off");
  const shifts = events.filter((event) => event.type === "makeup" && event.makeupStatus !== "Not Worked");
  const notes: string[] = [];

  let working: Span[] = hasRegularHours ? [regular] : [];
  if (holiday) notes.push(`Holiday: ${holiday}`);

  // Time off only means something against regular hours: on a holiday or a weekend there are none.
  if (hasRegularHours) {
    for (const event of off) working = working.flatMap((span) => subtract(span, eventSpan(event)));
    for (const event of off) {
      const label = event.requestType === "PTO" ? "PTO" : "Time off";
      notes.push(working.length ? `${label} ${formatTimeRange12Hour(event.startTime, event.endTime)}` : label);
    }
  }

  for (const event of shifts) {
    working.push(eventSpan(event));
    notes.push(`${shiftKindLabel(event.requestType)} ${formatTimeRange12Hour(event.startTime, event.endTime)}`);
  }

  const merged = merge(working);
  const minutes = merged.reduce((total, [start, end]) => total + end - start, 0);
  return {
    date,
    ranges: merged.map(([start, end]) => ({ startTime: toTime(start), endTime: toTime(end) })),
    hours: Number((minutes / 60).toFixed(2)),
    holiday,
    notes: [...new Set(notes)],
    changed: notes.length > 0,
  };
}

// One person's next two weeks, starting on `monday`. `events` are approved time off and shifts
// (see buildReportCalendarEvents); pending requests are never part of a schedule.
export function buildSchedule(
  monday: string,
  holidays: CompanyHoliday[],
  events: ReportCalendarEvent[],
  days = SCHEDULE_DAYS
): ScheduleDay[] {
  const holidayByDate = new Map(holidays.map((holiday) => [holiday.date, holiday.name]));
  return Array.from({ length: days }, (_, index) => {
    const date = addCivilDays(monday, index);
    return buildDay(date, holidayByDate.get(date) ?? null, events.filter((event) => event.date === date));
  });
}

export function totalHours(days: ScheduleDay[]) {
  return Number(days.reduce((total, day) => total + day.hours, 0).toFixed(2));
}

// "7:00 AM-5:00 PM", "9:00 AM-11:00 AM, 1:00 PM-5:00 PM" or "Off".
export function scheduleHoursLabel(day: ScheduleDay) {
  if (!day.ranges.length) return "Off";
  return day.ranges.map((range) => formatTimeRange12Hour(range.startTime, range.endTime)).join(", ");
}
