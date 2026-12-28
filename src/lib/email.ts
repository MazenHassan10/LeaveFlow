import { formatTimeRange12Hour, formatWeekdayDateLabel } from "./app-time";
import type { TimeOffRequest, UserProfile } from "./app-data";
import { isExtraHours, priorYearSplitLabel, requestTypeLabel } from "./pto";
import { REGULAR_END, REGULAR_START, scheduleHoursLabel, totalHours, type ScheduleDay } from "./work-schedule";

// The hours of a request's shifts: "Bankable PTO hours", or "Scheduled hours" on an old 2026 request.
function shiftHoursLabel(type: string) {
  return isExtraHours(type) ? "Bankable PTO hours" : "Scheduled hours";
}

function shiftSectionTitle(request: TimeOffRequest, suffix = "") {
  return `${shiftHoursLabel(request.requestType)}${suffix}`;
}

export type EmailMessage = {
  to: string[];
  subject: string;
  text: string;
  html: string;
};

type TableColumn<T> = {
  label: string;
  // A list is joined with commas, and each part stays on one line.
  value: (item: T) => string | number | string[];
  // A quieter second line under the value.
  detail?: (item: T) => string;
  align?: "left" | "right";
  width?: string;
  nowrap?: boolean;
};

function columnStyle<T>(column: TableColumn<T>) {
  return `${column.width ? `width:${column.width};` : ""}${column.nowrap ? "white-space:nowrap;" : ""}`;
}

type SummaryMetric = {
  label: string;
  value: string | number;
};

function configuredSender() {
  return process.env.GMAIL_FROM_EMAIL?.trim() || "";
}

function isLocalhostUrl(url: string) {
  return /\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);
}

// Public production deployment. Emailed links are opened on phones and other
// machines, so they must never point at localhost; local dev shares the
// production database, so linking to production is correct from there too.
export const PRODUCTION_APP_URL = "https://leave-flow-seven.vercel.app";

export function resolveBaseUrl(env: Record<string, string | undefined> = process.env) {
  const vercelProd = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const candidates = [
    env.NEXT_PUBLIC_APP_URL,
    vercelProd ? `https://${vercelProd}` : undefined,
    env.BETTER_AUTH_URL,
  ];

  for (const candidate of candidates) {
    const url = candidate?.trim();
    if (url && !isLocalhostUrl(url)) return url;
  }
  return PRODUCTION_APP_URL;
}

function appUrl(path: string) {
  const baseUrl = resolveBaseUrl().replace(/\/$/, "");
  return `${baseUrl}${path}`;
}

function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMetricCards(metrics: SummaryMetric[]) {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:18px 0 0;">
      <tr>
        ${metrics.map((metric) => `
          <td style="width:${Math.floor(100 / metrics.length)}%;padding:0 6px 12px 0;vertical-align:top;">
            <div style="border:1px solid #e6edf2;border-radius:12px;background:#ffffff;padding:14px 16px;">
              <div style="font-size:22px;line-height:1.1;font-weight:800;color:#11131a;">${escapeHtml(metric.value)}</div>
              <div style="margin-top:5px;font-size:12px;line-height:1.4;font-weight:700;color:#697386;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(metric.label)}</div>
            </div>
          </td>
        `).join("")}
      </tr>
    </table>
  `;
}

function renderDetailsTable(rows: Array<[string, string | number]>) {
  return `
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e6edf2;border-radius:12px;overflow:hidden;background:#ffffff;">
      <tbody>
        ${rows.map(([label, value], index) => `
          <tr>
            <th align="left" style="width:38%;padding:13px 16px;border-top:${index ? "1px solid #eef3f7" : "0"};font-size:13px;line-height:1.4;color:#697386;background:#f8fbfc;font-weight:700;">${escapeHtml(label)}</th>
            <td style="padding:13px 16px;border-top:${index ? "1px solid #eef3f7" : "0"};font-size:14px;line-height:1.4;color:#11131a;font-weight:700;">${escapeHtml(value)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderCellValue<T>(column: TableColumn<T>, row: T) {
  const value = column.value(row);
  const main = Array.isArray(value)
    ? value.map((part) => `<span style="white-space:nowrap;">${escapeHtml(part)}</span>`).join(", ")
    : escapeHtml(value);
  const detail = column.detail?.(row);
  return detail
    ? `${main}<div style="margin-top:2px;font-size:12px;line-height:1.4;font-weight:500;color:#697386;">${escapeHtml(detail)}</div>`
    : main;
}

function renderDataTable<T>(columns: TableColumn<T>[], rows: T[], empty: string) {
  if (!rows.length) {
    return `<div style="padding:14px 16px;border:1px solid #e6edf2;border-radius:12px;background:#ffffff;color:#697386;font-size:14px;line-height:1.5;">${escapeHtml(empty)}</div>`;
  }

  return `
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e6edf2;border-radius:12px;overflow:hidden;background:#ffffff;">
      <thead>
        <tr>
          ${columns.map((column) => `
            <th align="${column.align || "left"}" style="${columnStyle(column)}padding:12px 10px;background:#11131a;color:#ffffff;font-size:12px;line-height:1.4;font-weight:800;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(column.label)}</th>
          `).join("")}
        </tr>
      </thead>
      <tbody>
        ${rows.map((row, rowIndex) => `
          <tr>
            ${columns.map((column) => `
              <td align="${column.align || "left"}" style="${columnStyle(column)}padding:13px 10px;border-top:${rowIndex ? "1px solid #eef3f7" : "0"};font-size:14px;line-height:1.45;color:#11131a;font-weight:600;">${renderCellValue(column, row)}</td>
            `).join("")}
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderSection(title: string, content: string) {
  return `
    <div style="margin-top:22px;">
      <h2 style="margin:0 0 10px;font-size:15px;line-height:1.35;color:#11131a;font-weight:800;">${escapeHtml(title)}</h2>
      ${content}
    </div>
  `;
}

function renderCta(label: string, href: string) {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:24px;">
      <tr>
        <td style="border-radius:999px;background:#00c2ff;">
          <a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 20px;border-radius:999px;background:linear-gradient(135deg,#00c2ff,#b6ff4d);color:#11131a;font-size:14px;font-weight:800;text-decoration:none;">${escapeHtml(label)}</a>
        </td>
      </tr>
    </table>
  `;
}

function renderReason(reason: string | null | undefined) {
  return `
    <div style="padding:15px 16px;border:1px solid #e6edf2;border-radius:12px;background:#ffffff;color:#11131a;font-size:14px;line-height:1.55;font-weight:600;">
      ${escapeHtml(reason || "None provided")}
    </div>
  `;
}

function renderEmailLayout({
  eyebrow,
  title,
  intro,
  badge,
  badgeTone = "info",
  greeting,
  body,
}: {
  eyebrow: string;
  title: string;
  greeting?: string;
  intro: string;
  badge?: string;
  badgeTone?: "info" | "success" | "danger";
  body: string;
}) {
  const badgeStyles = {
    info: "background:#e8f8ff;color:#007fb0;border-color:#b8ecff;",
    success: "background:#ecffde;color:#4c8f00;border-color:#c9f7a6;",
    danger: "background:#fff0f3;color:#c6233d;border-color:#ffc9d2;",
  }[badgeTone];

  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f3f7f8;font-family:Arial,Helvetica,sans-serif;color:#11131a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f3f7f8;padding:0;">
      <tr>
        <td align="center" style="padding:28px 14px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;border-collapse:collapse;">
            <tr>
              <td style="border-radius:18px;overflow:hidden;background:#ffffff;box-shadow:0 18px 48px rgba(17,19,26,.12);">
                <div style="height:6px;background:linear-gradient(90deg,#00c2ff,#b6ff4d,#6d4cff);"></div>
                <div style="padding:28px 24px 30px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                    <tr>
                      <td style="vertical-align:top;">
                        <div style="font-size:12px;line-height:1.2;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#5b2bd6;">${escapeHtml(eyebrow)}</div>
                        <h1 style="margin:8px 0 0;font-size:28px;line-height:1.15;font-weight:900;color:#11131a;">${escapeHtml(title)}</h1>
                      </td>
                      ${badge ? `<td align="right" style="vertical-align:top;padding-left:12px;"><span style="display:inline-block;border:1px solid;border-radius:999px;padding:7px 11px;font-size:12px;line-height:1;font-weight:800;${badgeStyles}">${escapeHtml(badge)}</span></td>` : ""}
                    </tr>
                  </table>
                  ${greeting ? `<p style="margin:16px 0 0;font-size:16px;line-height:1.5;font-weight:700;color:#11131a;">${escapeHtml(greeting)}</p>` : ""}
                  <p style="margin:${greeting ? "6px" : "16px"} 0 0;font-size:15px;line-height:1.55;color:#3d4653;">${escapeHtml(intro)}</p>
                  ${body}
                </div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:16px 10px 0;color:#697386;font-size:12px;line-height:1.5;">
                LeaveFlow keeps time off, approvals, and Bankable PTO in one place.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function requestedTimeRows(request: TimeOffRequest) {
  return request.segments.map((segment) => ({
    date: formatWeekdayDateLabel(segment.date),
    time: formatTimeRange12Hour(segment.startTime, segment.endTime),
    hours: segment.requestedHours,
  }));
}

function makeupRows(request: TimeOffRequest) {
  return request.makeupEntries.map((entry) => ({
    date: formatWeekdayDateLabel(entry.date),
    time: formatTimeRange12Hour(entry.startTime, entry.endTime),
    hours: entry.plannedHours,
    status: entry.verificationStatus,
  }));
}

function requestedTimeTable(request: TimeOffRequest) {
  return renderDataTable(
    [
      { label: "Date", value: (row) => row.date },
      { label: "Time", value: (row) => row.time },
      { label: "Hours", value: (row) => `${row.hours}h`, align: "right" },
    ],
    requestedTimeRows(request),
    "No requested time recorded."
  );
}

function makeupPlanTable(request: TimeOffRequest) {
  return renderDataTable(
    [
      { label: "Date", value: (row) => row.date },
      { label: "Time", value: (row) => row.time },
      { label: "Hours", value: (row) => `${row.hours}h`, align: "right" },
      { label: "Status", value: (row) => row.status },
    ],
    makeupRows(request),
    "No scheduled hours."
  );
}

function requestTimeSummary(request: TimeOffRequest) {
  return request.segments
    .map((segment) => {
      return `${formatWeekdayDateLabel(segment.date)}, ${formatTimeRange12Hour(segment.startTime, segment.endTime)} (${segment.requestedHours}h)`;
    })
    .join("\n");
}

function makeupSummary(request: TimeOffRequest) {
  if (!request.makeupEntries.length) return "None";
  return request.makeupEntries
    .map((entry) => {
      return `${formatWeekdayDateLabel(entry.date)}, ${formatTimeRange12Hour(entry.startTime, entry.endTime)} (${entry.plannedHours}h)`;
    })
    .join("\n");
}

export type RequestEmailKind = "new" | "updated" | "cancelled";

const REQUEST_EMAIL_COPY: Record<RequestEmailKind, {
  title: string;
  subject: (name: string) => string;
  lead: (name: string, email: string) => string;
  intro: (name: string, type: string) => string;
  cta: string;
}> = {
  new: {
    title: "New request submitted",
    subject: (name) => `New LeaveFlow request from ${name}`,
    lead: (name, email) => `A new LeaveFlow request was submitted by ${name} (${email}).`,
    intro: (name, type) => `${name} submitted a ${type} request for review.`,
    cta: "Review in admin dashboard",
  },
  updated: {
    title: "Request updated",
    subject: (name) => `Updated LeaveFlow request from ${name}`,
    lead: (name, email) => `${name} (${email}) updated a pending LeaveFlow request. Please review the new details.`,
    intro: (name, type) => `${name} changed their pending ${type} request. These are the new details.`,
    cta: "Review in admin dashboard",
  },
  cancelled: {
    title: "Request cancelled",
    subject: (name) => `${name} cancelled a LeaveFlow request`,
    lead: (name, email) => `${name} (${email}) cancelled a pending LeaveFlow request. No action is needed.`,
    intro: (name, type) => `${name} cancelled this pending ${type} request. No action is needed.`,
    cta: "Open admin dashboard",
  },
};

export function buildNewRequestEmail(
  admins: UserProfile[],
  employee: UserProfile,
  request: TimeOffRequest,
  kind: RequestEmailKind = "new"
): EmailMessage | null {
  const to = admins.map((admin) => admin.email).filter(Boolean);
  if (!to.length) return null;
  const copy = REQUEST_EMAIL_COPY[kind];
  const reviewUrl = appUrl("/admin");
  const extra = isExtraHours(request.requestType);
  const text = [
    copy.lead(employee.fullName, employee.email),
    "",
    `Request type: ${requestTypeLabel(request.requestType)}`,
    ...(extra ? [] : [`Requested time:`, requestTimeSummary(request), `Requested hours: ${request.totalRequestedHours}`]),
    `${shiftHoursLabel(request.requestType)}: ${request.totalMakeupHours}`,
    "Shifts:",
    makeupSummary(request),
    request.reason ? `Reason: ${request.reason}` : "Reason: None provided",
    "",
    `Review it here: ${reviewUrl}`
  ].join("\n");
  const html = renderEmailLayout({
    eyebrow: kind === "cancelled" ? "For your records" : "Admin review",
    title: copy.title,
    intro: copy.intro(employee.fullName, requestTypeLabel(request.requestType)),
    badge: requestTypeLabel(request.requestType),
    body: [
      renderMetricCards(extra ? [
        { label: "Bankable PTO", value: `${request.totalMakeupHours}h` },
        { label: "PTO if worked", value: `+${request.totalMakeupHours}h` },
        { label: "Shifts", value: request.makeupEntries.length },
      ] : [
        { label: "Requested", value: `${request.totalRequestedHours}h` },
        { label: "Scheduled", value: `${request.totalMakeupHours}h` },
        { label: "Segments", value: request.segments.length },
      ]),
      renderSection("Employee", renderDetailsTable([
        ["Name", employee.fullName],
        ["Email", employee.email],
        ["Role", employee.role],
      ])),
      renderSection("Request details", renderDetailsTable(extra ? [
        ["Request type", requestTypeLabel(request.requestType)],
        ["Bankable PTO hours", `${request.totalMakeupHours}h`],
      ] : [
        ["Request type", request.requestType],
        ["Requested hours", `${request.totalRequestedHours}h`],
        ["Scheduled hours", `${request.totalMakeupHours}h`],
        ["Late notice", request.isLateNotice ? "Yes" : "No"],
        ...(priorYearSplitLabel(request) ? [["Charged to", priorYearSplitLabel(request)!] as [string, string]] : []),
      ])),
      extra ? "" : renderSection("Requested time", requestedTimeTable(request)),
      renderSection(shiftSectionTitle(request), makeupPlanTable(request)),
      renderSection("Reason", renderReason(request.reason)),
      request.workNote ? renderSection("Working on", renderReason(request.workNote)) : "",
      renderCta(copy.cta, reviewUrl),
    ].join(""),
  });

  return {
    to,
    subject: copy.subject(employee.fullName),
    text,
    html
  };
}

export function buildRequestDecisionEmail(employee: UserProfile, request: TimeOffRequest, approverName?: string): EmailMessage {
  const status = request.status.toLowerCase();
  const decidedBy = approverName || request.approverEmail || "Not recorded";
  const note = request.approverComment?.trim();
  const noteHeading = `Note from ${approverName || "your admin"}`;
  const employeeUrl = appUrl("/employee");
  const approved = request.status === "Approved";
  const extra = isExtraHours(request.requestType);
  const title = approved ? "Request approved" : request.status === "Rejected" ? "Request rejected" : `Request ${status}`;
  const text = [
    `Your LeaveFlow request was ${status}.`,
    "",
    `Request type: ${requestTypeLabel(request.requestType)}`,
    ...(extra
      ? [`Bankable PTO hours:`, makeupSummary(request), ...(approved ? ["Hours you already worked are now in your PTO; later shifts are added once an admin marks them worked."] : [])]
      : [`Requested time:`, requestTimeSummary(request), `Requested hours: ${request.totalRequestedHours}`]),
    `Decided by: ${decidedBy}`,
    ...(note ? ["", `${noteHeading}:`, note] : []),
    "",
    `View your requests here: ${employeeUrl}`
  ].join("\n");
  const html = renderEmailLayout({
    eyebrow: "Request update",
    title,
    greeting: `Hi ${employee.fullName},`,
    intro: approved
      ? `Your ${requestTypeLabel(request.requestType)} request has been approved.${extra ? " Hours you already worked are now in your PTO; later shifts are added once an admin marks them worked." : ""}`
      : `Your ${requestTypeLabel(request.requestType)} request has been ${status}.`,
    badge: request.status,
    badgeTone: approved ? "success" : request.status === "Rejected" ? "danger" : "info",
    body: [
      renderMetricCards(extra ? [
        { label: "Bankable PTO", value: `${request.totalMakeupHours}h` },
        { label: "Status", value: request.status },
      ] : [
        { label: "Requested", value: `${request.totalRequestedHours}h` },
        { label: "Scheduled", value: `${request.totalMakeupHours}h` },
        { label: "Status", value: request.status },
      ]),
      renderSection("Request summary", renderDetailsTable(extra ? [
        ["Request type", requestTypeLabel(request.requestType)],
        ["Bankable PTO hours", `${request.totalMakeupHours}h`],
        ["Decided by", decidedBy],
      ] : [
        ["Request type", request.requestType],
        ["Requested hours", `${request.totalRequestedHours}h`],
        ["Scheduled hours", `${request.totalMakeupHours}h`],
        ["Decided by", decidedBy],
      ])),
      note ? renderSection(noteHeading, renderReason(note)) : "",
      extra ? "" : renderSection("Requested time", requestedTimeTable(request)),
      request.makeupEntries.length ? renderSection(shiftSectionTitle(request), makeupPlanTable(request)) : "",
      renderCta("View my requests", employeeUrl),
    ].join(""),
  });

  return {
    to: [employee.email],
    subject: `Your LeaveFlow request was ${status}`,
    text,
    html
  };
}

export type RequestChangedEmailInput = {
  employee: UserProfile;
  before: TimeOffRequest;
  after: TimeOffRequest;
  editor: UserProfile;
  note?: string | null;
  // "employee": tell the employee an admin changed their request.
  // "admins": a Manager changed their own request; tell the other admins.
  audience: "employee" | "admins";
};

function timeOffLine(request: TimeOffRequest) {
  return request.segments
    .map((segment) => `${formatWeekdayDateLabel(segment.date)}, ${formatTimeRange12Hour(segment.startTime, segment.endTime)} PT (${segment.requestedHours}h)`)
    .join("; ") || "None";
}

function makeupLine(request: TimeOffRequest) {
  return request.makeupEntries
    .map((entry) => `${formatWeekdayDateLabel(entry.date)}, ${formatTimeRange12Hour(entry.startTime, entry.endTime)} PT (${entry.plannedHours}h)`)
    .join("; ") || "None";
}

// Only the parts that actually changed, as [what, before, after].
export function requestChanges(before: TimeOffRequest, after: TimeOffRequest) {
  const rows: Array<{ label: string; before: string; after: string }> = [
    { label: "Type", before: requestTypeLabel(before.requestType), after: requestTypeLabel(after.requestType) },
    { label: "Time off", before: timeOffLine(before), after: timeOffLine(after) },
    { label: isExtraHours(after.requestType) ? "Bankable PTO shifts" : "Scheduled shifts", before: makeupLine(before), after: makeupLine(after) },
    { label: "Reason", before: before.reason?.trim() || "None", after: after.reason?.trim() || "None" },
    { label: "Working on", before: before.workNote?.trim() || "None", after: after.workNote?.trim() || "None" },
  ];
  return rows.filter((row) => row.before !== row.after);
}

export function buildRequestChangedEmail(recipients: UserProfile[], input: RequestChangedEmailInput): EmailMessage | null {
  const to = recipients.map((recipient) => recipient.email).filter(Boolean);
  if (!to.length) return null;
  const { employee, before, after, editor, audience } = input;
  const note = input.note?.trim();
  const changes = requestChanges(before, after);
  const approved = after.status === "Approved";
  const statusLine = approved ? "It is still approved." : "It is still waiting for a decision.";
  const forEmployee = audience === "employee";
  const url = appUrl(forEmployee ? "/employee" : "/admin");
  const intro = forEmployee
    ? `${editor.fullName} updated your ${requestTypeLabel(after.requestType)} request. ${statusLine}`
    : `${editor.fullName} updated their own ${approved ? "approved" : "pending"} ${requestTypeLabel(after.requestType)} request.`;
  const what = isExtraHours(after.requestType) ? "Bankable PTO" : "time-off";
  const subject = forEmployee
    ? `Your ${what} request was updated`
    : `${editor.fullName} updated their own ${what} request`;

  const text = [
    intro,
    "",
    ...(changes.length
      ? changes.flatMap((change) => [`${change.label}`, `  Before: ${change.before}`, `  After:  ${change.after}`])
      : ["No details changed."]),
    ...(note ? ["", `Note from ${editor.fullName}:`, note] : []),
    "",
    `${forEmployee ? "View your requests" : "Open the admin dashboard"}: ${url}`,
  ].join("\n");

  const html = renderEmailLayout({
    eyebrow: "Request update",
    title: "Request updated",
    greeting: forEmployee ? `Hi ${employee.fullName},` : undefined,
    intro,
    badge: after.status,
    badgeTone: approved ? "success" : "info",
    body: [
      renderSection("What changed", renderDataTable(
        [
          { label: "", value: (row) => row.label, width: "22%" },
          { label: "Before", value: (row) => row.before },
          { label: "After", value: (row) => row.after },
        ],
        changes,
        "No details changed."
      )),
      note ? renderSection(`Note from ${editor.fullName}`, renderReason(note)) : "",
      isExtraHours(after.requestType) ? "" : renderSection("Time off now", requestedTimeTable(after)),
      after.makeupEntries.length ? renderSection(shiftSectionTitle(after, " now"), makeupPlanTable(after)) : "",
      renderCta(forEmployee ? "View my requests" : "Open admin dashboard", url),
    ].join(""),
  });

  return { to, subject, text, html };
}

// Sent to both the old and the new address, so a change nobody asked for gets noticed.
export function buildSignInEmailChangedEmail(person: UserProfile, oldEmail: string, newEmail: string, admin: UserProfile): EmailMessage {
  const url = appUrl("/");
  const intro = `${admin.fullName} changed the Google account you use to sign in to LeaveFlow. Your requests, shifts and PTO balance stay the same.`;
  const text = [
    `Hi ${person.fullName},`,
    "",
    intro,
    "",
    `Old sign-in email: ${oldEmail}`,
    `New sign-in email: ${newEmail}`,
    "",
    `From now on, sign in with Google using ${newEmail}.`,
    `If you didn't ask for this, reply to your admin right away.`,
    "",
    `Sign in here: ${url}`,
  ].join("\n");
  const html = renderEmailLayout({
    eyebrow: "Account update",
    title: "Sign-in email changed",
    greeting: `Hi ${person.fullName},`,
    intro,
    badge: "Account",
    body: [
      renderSection("Your sign-in", renderDetailsTable([
        ["Old sign-in email", oldEmail],
        ["New sign-in email", newEmail],
        ["Changed by", admin.fullName],
      ])),
      renderSection("What to do", renderReason(`Sign in with Google using ${newEmail}. If you didn't ask for this, contact your admin right away.`)),
      renderCta("Sign in to LeaveFlow", url),
    ].join(""),
  });
  return { to: [...new Set([oldEmail, newEmail])], subject: "Your LeaveFlow sign-in email was changed", text, html };
}

export type PersonSchedule = { name: string; email: string; days: ScheduleDay[] };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function scheduleWeeks(days: ScheduleDay[]) {
  return [days.slice(0, 7), days.slice(7, 14)];
}

function weekRange(week: ScheduleDay[]) {
  return `${formatWeekdayDateLabel(week[0].date)} to ${formatWeekdayDateLabel(week[week.length - 1].date)}`;
}

const REGULAR_HOURS_LABEL = `Monday to Friday, ${formatTimeRange12Hour(REGULAR_START, REGULAR_END)} Pacific`;

export function buildStaffScheduleEmail(person: PersonSchedule): EmailMessage {
  const weeks = scheduleWeeks(person.days);
  const calendarUrl = appUrl("/employee/calendar");
  const range = weekRange(person.days);
  const intro = `This is your schedule for the next two weeks, ${range}. All times are Pacific Time.`;
  const pendingNote = "Only approved time off and approved Bankable PTO hours are included. Requests still waiting for a decision are not shown.";
  const text = [
    `Hi ${person.name},`,
    "",
    intro,
    ...weeks.flatMap((week, index) => [
      "",
      `Week ${index + 1} (${weekRange(week)}): ${totalHours(week)}h`,
      ...week.map((day) =>
        `- ${formatWeekdayDateLabel(day.date)}: ${scheduleHoursLabel(day)}${day.hours ? ` (${day.hours}h)` : ""}${day.notes.length ? ` - ${day.notes.join("; ")}` : ""}`
      ),
    ]),
    "",
    pendingNote,
    "",
    `Open My Calendar: ${calendarUrl}`,
  ].join("\n");
  const html = renderEmailLayout({
    eyebrow: "Weekly schedule",
    title: "Your next two weeks",
    greeting: `Hi ${person.name},`,
    intro,
    body: [
      renderMetricCards(weeks.map((week, index) => ({ label: `Week ${index + 1}`, value: `${totalHours(week)}h` }))),
      ...weeks.map((week, index) => renderSection(`Week ${index + 1}: ${weekRange(week)}`, renderDataTable(
        [
          { label: "Day", value: (day) => formatWeekdayDateLabel(day.date), width: "28%", nowrap: true },
          { label: "Hours (PT)", value: (day) => scheduleHoursLabel(day).split(", "), detail: (day) => day.notes.join("; ") },
          { label: "Total", value: (day) => `${day.hours}h`, align: "right", nowrap: true },
        ],
        week,
        "Nothing scheduled."
      ))),
      `<p style="margin:18px 0 0;font-size:13px;line-height:1.55;color:#697386;">${escapeHtml(pendingNote)}</p>`,
      renderCta("Open My Calendar", calendarUrl),
    ].join(""),
  });
  return { to: [person.email], subject: `Your LeaveFlow schedule: ${range}`, text, html };
}

// One week at a glance: a row per person, a column per day, hours in each cell.
function renderTeamWeek(team: PersonSchedule[], weekIndex: number) {
  const week = (person: PersonSchedule) => scheduleWeeks(person.days)[weekIndex];
  const cell = "padding:9px 3px;font-size:12px;line-height:1.35;text-align:center;";
  const dates = week(team[0]);
  return `
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e6edf2;border-radius:12px;overflow:hidden;background:#ffffff;">
      <thead>
        <tr>
          <th align="left" style="padding:9px 6px 9px 12px;background:#11131a;color:#ffffff;font-size:11px;line-height:1.35;">Name</th>
          ${dates.map((day, index) => `
            <th style="${cell}background:#11131a;color:#ffffff;font-size:11px;">${WEEKDAYS[index]}<br>${Number(day.date.slice(8))}</th>
          `).join("")}
          <th style="${cell}background:#11131a;color:#ffffff;font-size:11px;padding-right:10px;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${team.map((person, rowIndex) => {
          const border = `border-top:${rowIndex ? "1px solid #eef3f7" : "0"};`;
          return `
          <tr>
            <td style="${border}padding:9px 6px 9px 12px;font-size:13px;line-height:1.35;color:#11131a;font-weight:700;">${escapeHtml(person.name)}</td>
            ${week(person).map((day) => `
              <td style="${border}${cell}font-weight:${day.changed ? "800" : "500"};color:${day.hours ? "#11131a" : "#697386"};background:${day.changed ? "#e8f8ff" : "#ffffff"};">${day.hours ? `${day.hours}h` : "Off"}</td>
            `).join("")}
            <td style="${border}${cell}padding-right:10px;font-weight:800;color:#11131a;">${totalHours(week(person))}h</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>
  `;
}

export function buildTeamScheduleEmail(to: string, team: PersonSchedule[], notDelivered: string[] = []): EmailMessage {
  const range = weekRange(team[0].days);
  const reportsUrl = appUrl("/reports");
  const holidays = team[0].days.filter((day) => day.holiday);
  // Everything that differs from regular hours, except that everyone is off on a holiday.
  const changes = team.flatMap((person) => person.days
    .filter((day) => day.notes.length > (day.holiday ? 1 : 0))
    .map((day) => ({ name: person.name, day })));
  const intro = `Everyone's schedule for the next two weeks, ${range}. Regular hours are ${REGULAR_HOURS_LABEL}. Shaded days differ from regular hours and are listed under "Changes from regular hours."`;
  const holidayLine = holidays.map((day) => `${formatWeekdayDateLabel(day.date)}: ${day.holiday}`);
  const failedLine = `The schedule email could not be sent to: ${notDelivered.join(", ")}.`;
  const text = [
    intro,
    ...(notDelivered.length ? ["", failedLine] : []),
    ...(holidayLine.length ? ["", "Holidays:", ...holidayLine.map((line) => `- ${line}`)] : []),
    ...[0, 1].flatMap((index) => [
      "",
      `Week ${index + 1} (${weekRange(scheduleWeeks(team[0].days)[index])}):`,
      ...team.map((person) => {
        const week = scheduleWeeks(person.days)[index];
        return `- ${person.name}: ${week.map((day, dayIndex) => `${WEEKDAYS[dayIndex]} ${day.hours ? `${day.hours}h` : "Off"}`).join(", ")} (${totalHours(week)}h)`;
      }),
    ]),
    "",
    "Changes from regular hours:",
    ...(changes.length
      ? changes.map(({ name, day }) => `- ${name}, ${formatWeekdayDateLabel(day.date)}: ${scheduleHoursLabel(day)} - ${day.notes.join("; ")}`)
      : ["None"]),
    "",
    `Open reports: ${reportsUrl}`,
  ].join("\n");
  const html = renderEmailLayout({
    eyebrow: "Weekly schedule",
    title: "Team schedule",
    intro,
    badge: `${team.length} ${team.length === 1 ? "person" : "people"}`,
    body: [
      notDelivered.length ? renderSection("Not delivered", renderReason(failedLine)) : "",
      holidayLine.length ? renderSection("Holidays", renderReason(holidayLine.join("; "))) : "",
      ...[0, 1].map((index) => renderSection(
        `Week ${index + 1}: ${weekRange(scheduleWeeks(team[0].days)[index])}`,
        renderTeamWeek(team, index)
      )),
      renderSection("Changes from regular hours", renderDataTable(
        [
          { label: "Name", value: (row) => row.name, detail: (row) => formatWeekdayDateLabel(row.day.date), width: "36%" },
          { label: "Hours (PT)", value: (row) => scheduleHoursLabel(row.day).split(", "), detail: (row) => row.day.notes.join("; ") },
        ],
        changes,
        "Everyone works regular hours."
      )),
      renderCta("Open reports", reportsUrl),
    ].join(""),
  });
  return { to: [to], subject: `LeaveFlow team schedule: ${range}`, text, html };
}

function missingGmailConfig() {
  return [
    "GMAIL_CLIENT_ID",
    "GMAIL_CLIENT_SECRET",
    "GMAIL_REFRESH_TOKEN",
    "GMAIL_FROM_EMAIL"
  ].filter((key) => !process.env[key]);
}

function encodeBase64Url(value: string) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function mimeMessage(message: EmailMessage) {
  const boundary = `leaveflow-${Date.now().toString(36)}`;

  return [
    `From: ${configuredSender()}`,
    `To: ${message.to.join(", ")}`,
    `Subject: ${message.subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    message.text,
    "",
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    message.html,
    "",
    `--${boundary}--`
  ].join("\r\n");
}

export type EmailSendResult = { sent: boolean; skipped: boolean; reason?: string };

export async function sendEmail(message: EmailMessage): Promise<EmailSendResult> {
  if (process.env.DATABASE_URL === "") {
    return { sent: false, skipped: true, reason: "in-memory-data-store" };
  }

  const missing = missingGmailConfig();
  if (missing.length) {
    console.warn(`Skipping email send because Gmail is not configured: ${missing.join(", ")}`);
    return { sent: false, skipped: true, reason: "gmail-not-configured" };
  }

  const { google } = await import("googleapis");
  const auth = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET
  );
  auth.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });

  const gmail = google.gmail({ version: "v1", auth });
  await gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw: encodeBase64Url(mimeMessage(message))
    }
  });

  return { sent: true, skipped: false };
}

export async function sendNewRequestEmail(
  admins: UserProfile[],
  employee: UserProfile,
  request: TimeOffRequest,
  kind: RequestEmailKind = "new"
) {
  const message = buildNewRequestEmail(admins, employee, request, kind);
  if (!message) return { sent: false, skipped: true, reason: "no-admin-recipients" };
  return sendEmail(message);
}

export async function sendRequestDecisionEmail(employee: UserProfile, request: TimeOffRequest, approverName?: string) {
  return sendEmail(buildRequestDecisionEmail(employee, request, approverName));
}

export async function sendRequestChangedEmail(recipients: UserProfile[], input: RequestChangedEmailInput) {
  const message = buildRequestChangedEmail(recipients, input);
  if (!message) return { sent: false, skipped: true, reason: "no-recipients" };
  return sendEmail(message);
}

export async function sendSignInEmailChangedEmail(person: UserProfile, oldEmail: string, newEmail: string, admin: UserProfile) {
  return sendEmail(buildSignInEmailChangedEmail(person, oldEmail, newEmail, admin));
}
