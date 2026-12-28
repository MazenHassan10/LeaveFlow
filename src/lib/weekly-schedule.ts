import {
  claimEmailNotification,
  getCompanyHolidays,
  getSnapshot,
  markEmailNotification
} from "./app-data";
import { addCivilDays, losAngelesDate, losAngelesHour } from "./app-time";
import {
  buildStaffScheduleEmail,
  buildTeamScheduleEmail,
  sendEmail,
  type EmailMessage,
  type EmailSendResult,
  type PersonSchedule
} from "./email";
import { SCHEDULE_COPY_EMAIL, roleTracksPto } from "./pto";
import { buildReportCalendarEvents } from "./report-calendar";
import { buildSchedule } from "./work-schedule";

// Every Sunday at 7 PM Pacific, each staff member gets their schedule for the two weeks starting
// the next day, and one email with everyone's schedule goes to SCHEDULE_COPY_EMAIL.
const SEND_HOUR = 19;
const STAFF_NOTIFICATION_TYPE = "weekly_schedule";
const TEAM_NOTIFICATION_TYPE = "weekly_schedule_team";

export function shouldSendWeeklySchedules(now = new Date()) {
  const isSunday = new Date(`${losAngelesDate(now)}T12:00:00Z`).getUTCDay() === 0;
  return isSunday && losAngelesHour(now) === SEND_HOUR;
}

type Send = (message: EmailMessage) => Promise<EmailSendResult>;
type Outcome = "sent" | "skipped" | "failed";

// Claims the (type, key, recipient) slot so an email is sent at most once, then sends and records
// the outcome. A failure for one recipient never stops the others.
async function sendOnce(notificationType: string, eventKey: string, recipientEmail: string, work: () => Promise<EmailSendResult>): Promise<Outcome> {
  try {
    const claimed = await claimEmailNotification(notificationType, eventKey, recipientEmail);
    if (!claimed) return "skipped";
  } catch (error) {
    console.error(`Could not claim ${notificationType} for ${recipientEmail}`, error);
    return "failed";
  }

  try {
    const result = await work();
    await markEmailNotification(notificationType, eventKey, recipientEmail, result.sent ? "Sent" : "Failed", result.reason);
    return result.sent ? "sent" : "failed";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email error";
    await markEmailNotification(notificationType, eventKey, recipientEmail, "Failed", message).catch(() => {});
    console.error(`Failed to send ${notificationType} to ${recipientEmail}`, error);
    return "failed";
  }
}

// Everyone with regular hours: active Employees and Managers, by name.
export async function buildTeamSchedules(monday: string): Promise<PersonSchedule[]> {
  const [snapshot, holidays] = await Promise.all([getSnapshot(), getCompanyHolidays()]);
  const events = buildReportCalendarEvents(snapshot);
  return snapshot.profiles
    .filter((profile) => profile.status === "Active" && roleTracksPto(profile.role))
    .sort((left, right) => left.fullName.localeCompare(right.fullName))
    .map((profile) => ({
      name: profile.fullName,
      email: profile.email,
      days: buildSchedule(monday, holidays, events.filter((event) => event.employeeId === profile.id)),
    }));
}

export async function sendWeeklySchedules(now = new Date(), send: Send = sendEmail) {
  if (!shouldSendWeeklySchedules(now)) {
    return { skipped: true, reason: "outside-los-angeles-send-hour", monday: null, sent: 0, failed: 0 };
  }

  const monday = addCivilDays(losAngelesDate(now), 1);
  const team = await buildTeamSchedules(monday);
  const result = { skipped: false, monday, sent: 0, failed: 0 };
  const tally = (outcome: Outcome) => {
    if (outcome === "sent") result.sent += 1;
    if (outcome === "failed") result.failed += 1;
  };

  const notDelivered: PersonSchedule[] = [];
  for (const person of team) {
    const outcome = await sendOnce(STAFF_NOTIFICATION_TYPE, monday, person.email, () => send(buildStaffScheduleEmail(person)));
    if (outcome === "failed") notDelivered.push(person);
    tally(outcome);
  }

  if (team.length) {
    tally(await sendOnce(TEAM_NOTIFICATION_TYPE, monday, SCHEDULE_COPY_EMAIL, () =>
      send(buildTeamScheduleEmail(SCHEDULE_COPY_EMAIL, team, notDelivered.map((person) => person.name)))
    ));
  }
  return result;
}
