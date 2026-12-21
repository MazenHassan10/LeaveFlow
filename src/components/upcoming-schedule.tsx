import type { ReportCalendarEvent } from "@/src/lib/report-calendar";
import { formatTimeRange12Hour, formatWeekdayDateLabel } from "@/src/lib/app-time";
import { UPCOMING_WINDOW_DAYS } from "@/src/lib/employee-schedule";
import { shiftKindLabel } from "@/src/lib/pto";
import { Badge } from "./ui/badge";
import { LocalTimeRange } from "./local-time";

export function UpcomingSchedule({ events }: { events: ReportCalendarEvent[] }) {
  return (
    <section className="upcoming-schedule" aria-label="Upcoming schedule">
      <h2>Upcoming</h2>
      {events.length ? (
        <ul className="schedule-list">
          {events.map((event) => {
            return (
              <li className="schedule-row" key={event.id}>
                <div>
                  <strong>{formatWeekdayDateLabel(event.date)}</strong>
                  <span>{formatTimeRange12Hour(event.startTime, event.endTime)} PT · {event.hours}h</span>
                  <LocalTimeRange date={event.date} startTime={event.startTime} endTime={event.endTime} />
                </div>
                <Badge variant={event.type === "off" ? "violet" : "success"}>
                  {event.type === "off" ? "Time off" : shiftKindLabel(event.requestType)}
                </Badge>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty">Nothing approved in the next {UPCOMING_WINDOW_DAYS} days.</p>
      )}
    </section>
  );
}
