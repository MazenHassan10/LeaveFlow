import { createHash } from "crypto";
import { Pool } from "pg";
import { normalizeDatabaseUrl } from "./database";
import {
  formatCivilDate,
  formatTime12Hour,
  formatWeekdayDateLabel,
  isCivilDate,
  losAngelesDate,
  losAngelesDateTime,
  losAngelesYear,
  shiftHasEnded
} from "./app-time";
import { planConversion, type ConversionPlan, type LegacyRequest } from "./policy-conversion";
import { sendNewRequestEmail, sendRequestChangedEmail, sendRequestDecisionEmail, sendSignInEmailChangedEmail, type RequestEmailKind } from "./email";
import {
  AppRole,
  LEGACY_MAKEUP_DEADLINE,
  MakeupStatus,
  NEW_POLICY_START,
  ORIGINAL_ADMIN_EMAIL,
  PTO_ALLOWANCE_HOURS,
  ProfileStatus,
  REQUEST_TYPES,
  RequestStatus,
  RequestType,
  calculateHours,
  canUsePriorYear,
  isExtraHours,
  isLateNotice,
  isLegacyRequestType,
  roleForEmail,
  roleHasAdminAccess,
  roleTracksPto
} from "./pto";

export type UserProfile = {
  id: string;
  authUserId: string;
  email: string;
  fullName: string;
  role: AppRole;
  status: ProfileStatus;
  protectedOwner: boolean;
};

export type PtoBalance = {
  employeeId: string;
  calendarYear: number;
  annualAllowanceHours: number;
  // PTO earned this year from approved extra hours that were marked worked.
  earnedHours: number;
  usedHours: number;
  // Allowance + earned - used.
  remainingHours: number;
  expiresOn: string;
};

export type TimeOffSegment = {
  id: string;
  requestId: string;
  date: string;
  startTime: string;
  endTime: string;
  requestedHours: number;
  note?: string;
};

export type MakeupEntry = {
  id: string;
  requestId: string;
  date: string;
  startTime: string;
  endTime: string;
  plannedHours: number;
  verificationStatus: MakeupStatus;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
};

export type TimeOffRequest = {
  id: string;
  employeeId: string;
  requestType: RequestType;
  reason: string;
  totalRequestedHours: number;
  totalMakeupHours: number;
  isLateNotice: boolean;
  requiresMakeupPlan: boolean;
  // January PTO only: how many of its hours come out of the previous year's balance.
  priorYearHours?: number;
  // Extra hours only, optional: what the hours are for or what will be worked on.
  workNote?: string;
  status: RequestStatus;
  approverEmail?: string | null;
  approverComment?: string | null;
  approvedAt?: string | null;
  editedAt?: string | null;
  cancelledAt?: string | null;
  submittedAt: string;
  segments: TimeOffSegment[];
  makeupEntries: MakeupEntry[];
};

export type AuditEvent = {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  createdAt: string;
  // Extra facts kept with the event (old and new values, who it was about) so the log still
  // reads well after the record itself is changed or deleted.
  metadata?: AuditMetadata | null;
};

export type AuditMetadata = Record<string, string | number | null>;

export type AppSnapshot = {
  profiles: UserProfile[];
  balances: Record<string, PtoBalance>;
  requests: TimeOffRequest[];
  auditEvents: AuditEvent[];
};

export type CompanyHoliday = {
  date: string; // YYYY-MM-DD
  name: string;
};

type AuthUser = {
  id: string;
  email: string;
  name?: string | null;
};

type ParsedMakeupEntry = {
  date: string;
  startTime: string;
  endTime: string;
  plannedHours: number;
};

export type RequestPayload = {
  requestType: RequestType;
  reason: string;
  segmentDate: string;
  segmentStart: string;
  segmentEnd: string;
  requestedHours: number;
  makeupEntries: ParsedMakeupEntry[];
  // January PTO: take last year's leftover hours first.
  usePriorYear?: boolean;
  // Extra hours only, optional.
  workNote?: string;
};

export type CreateRequestResult = {
  status: "created" | "duplicate";
};

const pool = process.env.DATABASE_URL ? new Pool({ connectionString: normalizeDatabaseUrl(process.env.DATABASE_URL) }) : null;

type EmailNotificationStatus = "Sending" | "Sent" | "Failed";

const memoryEmailNotifications = new Set<string>();
let memoryHolidays: CompanyHoliday[] = [];

const memory: AppSnapshot = {
  profiles: [
    {
      id: "owner",
      authUserId: "owner",
      email: "admin@leaveflow.local",
      fullName: "LeaveFlow Admin",
      role: "Admin",
      status: "Active",
      protectedOwner: true
    }
  ],
  balances: {},
  requests: [],
  auditEvents: []
};

function notificationKey(notificationType: string, eventKey: string, recipientEmail: string) {
  return `${notificationType}:${eventKey}:${recipientEmail.toLowerCase()}`;
}

function uuid() {
  return crypto.randomUUID();
}

function mapProfile(row: Record<string, any>): UserProfile {
  return {
    id: row.id,
    authUserId: row.auth_user_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    status: row.status,
    protectedOwner: row.protected_owner
  };
}

function formatDateValue(value: unknown) {
  if (value instanceof Date) return formatCivilDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  return String(value || "");
}

function mapBalance(row: Record<string, any>): PtoBalance {
  return {
    employeeId: row.employee_id,
    calendarYear: row.calendar_year,
    annualAllowanceHours: Number(row.annual_allowance_hours),
    earnedHours: Number(row.earned_hours ?? 0),
    usedHours: Number(row.used_hours),
    remainingHours: Number(row.remaining_hours),
    expiresOn: formatDateValue(row.expires_on)
  };
}

function mapSegment(row: Record<string, any>): TimeOffSegment {
  return {
    id: row.id,
    requestId: row.request_id,
    date: formatDateValue(row.request_date),
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
    requestedHours: Number(row.requested_hours),
    note: row.note
  };
}

function mapMakeupEntry(row: Record<string, any>): MakeupEntry {
  return {
    id: row.id,
    requestId: row.request_id,
    date: formatDateValue(row.makeup_date),
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
    plannedHours: Number(row.planned_hours),
    verificationStatus: row.verification_status,
    verifiedBy: row.verified_by,
    verifiedAt: row.verified_at?.toISOString?.() || row.verified_at
  };
}

function mapRequest(row: Record<string, any>, segments: TimeOffSegment[], makeupEntries: MakeupEntry[]): TimeOffRequest {
  return {
    id: row.id,
    employeeId: row.employee_id,
    requestType: row.request_type,
    reason: row.reason || "",
    totalRequestedHours: Number(row.total_requested_hours),
    totalMakeupHours: Number(row.total_makeup_hours),
    isLateNotice: row.is_late_notice,
    requiresMakeupPlan: row.requires_makeup_plan,
    priorYearHours: Number(row.prior_year_hours ?? 0),
    workNote: row.work_note || "",
    status: row.status,
    approverEmail: row.approver_email,
    approverComment: row.approver_comment,
    approvedAt: row.approved_at?.toISOString?.() || row.approved_at,
    editedAt: row.edited_at?.toISOString?.() || row.edited_at || null,
    cancelledAt: row.cancelled_at?.toISOString?.() || row.cancelled_at || null,
    submittedAt: row.submitted_at?.toISOString?.() || row.submitted_at,
    segments,
    makeupEntries
  };
}

function groupByRequestId<T extends { requestId: string }>(items: T[]) {
  return items.reduce<Record<string, T[]>>((groups, item) => {
    groups[item.requestId] ||= [];
    groups[item.requestId].push(item);
    return groups;
  }, {});
}

function mapRequestRows(
  requestRows: Record<string, any>[],
  segmentRows: Record<string, any>[],
  makeupRows: Record<string, any>[]
) {
  const segmentsByRequestId = groupByRequestId(segmentRows.map(mapSegment));
  const makeupByRequestId = groupByRequestId(makeupRows.map(mapMakeupEntry));

  return requestRows.map((row) => mapRequest(
    row,
    segmentsByRequestId[row.id] || [],
    makeupByRequestId[row.id] || []
  ));
}

function cloneMemorySnapshot(filter?: { employeeId?: string; includeAudit?: boolean }): AppSnapshot {
  for (const balance of Object.values(memory.balances)) recalculateMemoryPtoBalance(balance.employeeId, balance.calendarYear);
  const snapshot = structuredClone(memory);
  if (!filter?.employeeId) {
    if (filter?.includeAudit === false) snapshot.auditEvents = [];
    return snapshot;
  }

  return {
    profiles: snapshot.profiles.filter((profile) => profile.id === filter.employeeId),
    balances: snapshot.balances[filter.employeeId] ? { [filter.employeeId]: snapshot.balances[filter.employeeId] } : {},
    requests: snapshot.requests.filter((request) => request.employeeId === filter.employeeId),
    auditEvents: filter.includeAudit ? snapshot.auditEvents : []
  };
}

async function audit(actorEmail: string, action: string, targetType: string, targetId: string | null, metadata?: AuditMetadata | null) {
  const details = metadata && Object.keys(metadata).length ? metadata : null;
  if (!pool) {
    memory.auditEvents.unshift({ id: uuid(), actorEmail, action, targetType, targetId, createdAt: new Date().toISOString(), metadata: details });
    return;
  }
  await pool.query(
    // metadata is NOT NULL in the schema (default '{}'), so events without details store an empty object.
    "insert into audit_events (actor_email, action, target_type, target_id, metadata) values ($1, $2, $3, $4, $5::jsonb)",
    [actorEmail, action, targetType, targetId, JSON.stringify(details ?? {})]
  );
}

function mapAuditEvent(row: Record<string, any>): AuditEvent {
  return {
    id: row.id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    createdAt: row.created_at?.toISOString?.() || row.created_at,
    metadata: row.metadata ?? null
  };
}

// Every audit event whose time falls in the given Pacific month (YYYY-MM), newest first.
export async function getAuditEventsForMonth(month: string, limit = 1000): Promise<AuditEvent[]> {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  if (!pool) {
    return memory.auditEvents
      .filter((event) => losAngelesDate(new Date(event.createdAt)).startsWith(month))
      .slice(0, limit)
      .map((event) => structuredClone(event));
  }
  const [year, monthNumber] = month.split("-").map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const result = await pool.query(
    `select * from audit_events
     where created_at >= ($1::timestamp at time zone 'America/Los_Angeles')
       and created_at < ($2::timestamp at time zone 'America/Los_Angeles')
     order by created_at desc
     limit $3`,
    [`${month}-01 00:00:00`, `${next}-01 00:00:00`, limit]
  );
  return result.rows.map(mapAuditEvent);
}

// "Thu, Nov 12" (or "Thu, Nov 12 + 1 more") and the person, for audit details.
function requestAuditSubject(request: Pick<TimeOffRequest, "segments" | "makeupEntries">, employeeName?: string): AuditMetadata {
  const dates = (request.segments.length ? request.segments : request.makeupEntries).map((block) => block.date).sort();
  return {
    employee: employeeName ?? null,
    date: dates[0] ?? null,
    extraDays: dates.length > 1 ? dates.length - 1 : null,
  };
}

function scheduleText(request: Pick<TimeOffRequest, "segments" | "makeupEntries">) {
  // Extra-hours requests have no time off; their schedule is the shifts themselves.
  const blocks = request.segments.length ? request.segments : request.makeupEntries;
  return blocks
    .map((block) => `${block.date} ${block.startTime}-${block.endTime}`)
    .join(", ");
}

// PTO earned in a year: approved extra hours marked worked, counted in the year they were worked.
const EARNED_HOURS_SQL = `coalesce((
  select sum(m.planned_hours)
  from makeup_plan_entries m
  join time_off_requests r on r.id = m.request_id
  where r.employee_id = b.employee_id and r.request_type = 'Extra Hours' and r.status = 'Approved'
    and m.verification_status = 'Worked'
    and extract(year from m.makeup_date)::int = b.calendar_year
), 0)`;

const BALANCE_SELECT = `select b.*, ${EARNED_HOURS_SQL} as earned_hours,
  (b.annual_allowance_hours + ${EARNED_HOURS_SQL} - b.used_hours) as remaining_hours
  from pto_balances b`;

export async function ensureProfile(user: AuthUser): Promise<UserProfile> {
  const email = user.email.toLowerCase();
  const bootstrap = roleForEmail(email);

  if (!pool) {
    let profile = memory.profiles.find((item) => item.email.toLowerCase() === email || item.authUserId === user.id);
    if (!profile) {
      profile = {
        id: uuid(),
        authUserId: user.id,
        email,
        fullName: user.name || email,
        role: bootstrap.role,
        status: bootstrap.status,
        protectedOwner: bootstrap.protectedOwner
      };
      memory.profiles.push(profile);
      await audit(email, "user.profile_created", "user_profile", profile.id);
    }
    if (email === ORIGINAL_ADMIN_EMAIL && profile.protectedOwner) {
      profile.role = "Employee";
      profile.status = "Pending";
      profile.protectedOwner = false;
    }
    return profile;
  }

  const result = await pool.query(
    `insert into user_profiles (auth_user_id, email, full_name, role, status, protected_owner, role_assigned_at)
     values ($1, $2, $3, $4, $5, $6, case when $6 then now() else null end)
     on conflict (email) do update
       set auth_user_id = excluded.auth_user_id,
           role = case when excluded.email = $7 and user_profiles.protected_owner then 'Employee' else user_profiles.role end,
           status = case when excluded.email = $7 and user_profiles.protected_owner then 'Pending' else user_profiles.status end,
           protected_owner = case when excluded.email = $7 then false else user_profiles.protected_owner or excluded.protected_owner end,
           updated_at = now()
     returning *`,
    [user.id, email, user.name || email, bootstrap.role, bootstrap.status, bootstrap.protectedOwner, ORIGINAL_ADMIN_EMAIL]
  );
  const profile = mapProfile(result.rows[0]);

  if (roleTracksPto(profile.role)) {
    await ensureBalanceRow(pool, profile.id, currentBalanceYear());
  }
  return profile;
}

export async function getSnapshot(): Promise<AppSnapshot> {
  if (!pool) return cloneMemorySnapshot();

  const [profiles, balances, requests, segments, makeupEntries, auditEvents] = await Promise.all([
    pool.query("select * from user_profiles order by protected_owner desc, full_name asc"),
    pool.query(`${BALANCE_SELECT} where b.calendar_year = $1`, [currentBalanceYear()]),
    pool.query("select * from time_off_requests order by submitted_at desc"),
    pool.query("select * from time_off_request_segments order by request_date asc, start_time asc"),
    pool.query("select * from makeup_plan_entries order by makeup_date asc, start_time asc"),
    pool.query("select * from audit_events order by created_at desc limit 100")
  ]);

  const balanceMap: Record<string, PtoBalance> = {};
  balances.rows.forEach((row) => {
    balanceMap[row.employee_id] = mapBalance(row);
  });

  return {
    profiles: profiles.rows.map(mapProfile),
    balances: balanceMap,
    requests: mapRequestRows(requests.rows, segments.rows, makeupEntries.rows),
    auditEvents: auditEvents.rows.map(mapAuditEvent)
  };
}

export async function getEmployeeSnapshot(employeeId: string): Promise<AppSnapshot> {
  if (!pool) return cloneMemorySnapshot({ employeeId, includeAudit: false });

  const [profile, balance, requests, segments, makeupEntries] = await Promise.all([
    pool.query("select * from user_profiles where id = $1", [employeeId]),
    pool.query(`${BALANCE_SELECT} where b.employee_id = $1 and b.calendar_year = $2`, [employeeId, currentBalanceYear()]),
    pool.query("select * from time_off_requests where employee_id = $1 order by submitted_at desc", [employeeId]),
    pool.query(
      `select s.*
       from time_off_request_segments s
       join time_off_requests r on r.id = s.request_id
       where r.employee_id = $1
       order by s.request_date asc, s.start_time asc`,
      [employeeId]
    ),
    pool.query(
      `select m.*
       from makeup_plan_entries m
       join time_off_requests r on r.id = m.request_id
       where r.employee_id = $1
       order by m.makeup_date asc, m.start_time asc`,
      [employeeId]
    )
  ]);

  const balances: Record<string, PtoBalance> = {};
  balance.rows.forEach((row) => {
    balances[row.employee_id] = mapBalance(row);
  });

  return {
    profiles: profile.rows.map(mapProfile),
    balances,
    requests: mapRequestRows(requests.rows, segments.rows, makeupEntries.rows),
    auditEvents: []
  };
}

export async function getAdminSnapshot() {
  if (!pool) {
    const snapshot = cloneMemorySnapshot({ includeAudit: false });
    snapshot.auditEvents = [];
    return snapshot;
  }

  const [profiles, balances, requests, segments, makeupEntries] = await Promise.all([
    pool.query("select * from user_profiles order by protected_owner desc, full_name asc"),
    pool.query(`${BALANCE_SELECT} where b.calendar_year = $1`, [currentBalanceYear()]),
    pool.query("select * from time_off_requests order by submitted_at desc"),
    pool.query("select * from time_off_request_segments order by request_date asc, start_time asc"),
    pool.query("select * from makeup_plan_entries order by makeup_date asc, start_time asc")
  ]);

  const balanceMap: Record<string, PtoBalance> = {};
  balances.rows.forEach((row) => {
    balanceMap[row.employee_id] = mapBalance(row);
  });

  return {
    profiles: profiles.rows.map(mapProfile),
    balances: balanceMap,
    requests: mapRequestRows(requests.rows, segments.rows, makeupEntries.rows),
    auditEvents: []
  };
}

export async function getReportsSnapshot() {
  return getSnapshot();
}

export function isAdmin(profile: UserProfile) {
  return roleHasAdminAccess(profile.role) && profile.status === "Active";
}

export type RequestDetails = {
  request: TimeOffRequest;
  employee: UserProfile;
};

export async function getActiveAdminProfiles() {
  if (!pool) return memory.profiles.filter(isAdmin);

  const result = await pool.query(
    "select * from user_profiles where role in ('Admin', 'Manager') and status = 'Active' order by protected_owner desc, full_name asc"
  );
  return result.rows.map(mapProfile);
}

export async function getRequestDetails(requestId: string): Promise<RequestDetails | null> {
  if (!pool) {
    const request = memory.requests.find((item) => item.id === requestId);
    if (!request) return null;
    const employee = memory.profiles.find((profile) => profile.id === request.employeeId);
    return employee ? { request: structuredClone(request), employee: structuredClone(employee) } : null;
  }

  const [request, segments, makeupEntries] = await Promise.all([
    pool.query("select * from time_off_requests where id = $1", [requestId]),
    pool.query("select * from time_off_request_segments where request_id = $1 order by request_date asc, start_time asc", [requestId]),
    pool.query("select * from makeup_plan_entries where request_id = $1 order by makeup_date asc, start_time asc", [requestId])
  ]);
  if (!request.rows[0]) return null;

  const employee = await pool.query("select * from user_profiles where id = $1", [request.rows[0].employee_id]);
  if (!employee.rows[0]) return null;

  return {
    request: mapRequest(request.rows[0], segments.rows.map(mapSegment), makeupEntries.rows.map(mapMakeupEntry)),
    employee: mapProfile(employee.rows[0])
  };
}

export async function getCompanyHolidays(): Promise<CompanyHoliday[]> {
  if (!pool) return structuredClone(memoryHolidays);
  const result = await pool.query("select holiday_date, name from company_holidays order by holiday_date asc");
  return result.rows.map((row) => ({ date: formatDateValue(row.holiday_date), name: row.name }));
}

const MAX_HOLIDAY_NAME_LENGTH = 80;

export async function addCompanyHoliday(actor: UserProfile, date: string, rawName: string) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  if (!isCivilDate(date)) throw new Error("Choose the date of the holiday.");
  const name = rawName.replace(/\s+/g, " ").trim();
  if (!name) throw new Error("Enter the name of the holiday.");
  if (name.length > MAX_HOLIDAY_NAME_LENGTH) throw new Error(`The name must be ${MAX_HOLIDAY_NAME_LENGTH} characters or fewer.`);
  const duplicate = `${formatWeekdayDateLabel(date)} is already on the holiday list. Remove it first to change it.`;

  if (!pool) {
    if (memoryHolidays.some((holiday) => holiday.date === date)) throw new Error(duplicate);
    memoryHolidays = [...memoryHolidays, { date, name }].sort((left, right) => left.date.localeCompare(right.date));
  } else {
    const result = await pool.query(
      "insert into company_holidays (holiday_date, name) values ($1, $2) on conflict (holiday_date) do nothing returning holiday_date",
      [date, name]
    );
    if (!result.rows[0]) throw new Error(duplicate);
  }
  await audit(actor.email, "admin.holiday_added", "company_holiday", date, { name, date });
}

export async function removeCompanyHoliday(actor: UserProfile, date: string) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  if (!isCivilDate(date)) throw new Error("That holiday no longer exists.");
  let name: string | undefined;
  if (!pool) {
    name = memoryHolidays.find((holiday) => holiday.date === date)?.name;
    memoryHolidays = memoryHolidays.filter((holiday) => holiday.date !== date);
  } else {
    const result = await pool.query("delete from company_holidays where holiday_date = $1 returning name", [date]);
    name = result.rows[0]?.name;
  }
  if (name === undefined) throw new Error("That holiday no longer exists.");
  await audit(actor.email, "admin.holiday_removed", "company_holiday", date, { name, date });
}

export async function claimEmailNotification(notificationType: string, eventKey: string, recipientEmail: string) {
  if (!pool) {
    const key = notificationKey(notificationType, eventKey, recipientEmail);
    if (memoryEmailNotifications.has(key)) return false;
    memoryEmailNotifications.add(key);
    return true;
  }

  const result = await pool.query(
    `insert into email_notifications (event_key, notification_type, recipient_email, status)
     values ($1, $2, $3, 'Sending')
     on conflict (event_key, notification_type, recipient_email) do nothing
     returning id`,
    [eventKey, notificationType, recipientEmail.toLowerCase()]
  );
  return Boolean(result.rows[0]);
}

export async function markEmailNotification(
  notificationType: string,
  eventKey: string,
  recipientEmail: string,
  status: EmailNotificationStatus,
  errorMessage?: string
) {
  if (!pool) return;

  await pool.query(
    `update email_notifications
     set status = $1,
         sent_at = case when $1 = 'Sent' then now() else sent_at end,
         error_message = $2
     where event_key = $3 and notification_type = $4 and recipient_email = $5`,
    [status, errorMessage || null, eventKey, notificationType, recipientEmail.toLowerCase()]
  );
}

async function notifyAdminsOfSubmittedRequest(employee: UserProfile, requestId: string, kind: RequestEmailKind = "new") {
  try {
    const [admins, details] = await Promise.all([
      getActiveAdminProfiles(),
      getRequestDetails(requestId)
    ]);
    if (!details) return;
    // A Manager is both an admin and an employee; don't email them about their own request.
    const recipients = admins.filter((admin) => admin.id !== employee.id);
    if (recipients.length === 0) return;
    await sendNewRequestEmail(recipients, employee, details.request, kind);
  } catch (error) {
    console.error("Failed to send new request notification", error);
  }
}

async function notifyEmployeeOfRequestDecision(requestId: string, approverName?: string) {
  try {
    const details = await getRequestDetails(requestId);
    if (!details) return;
    await sendRequestDecisionEmail(details.employee, details.request, approverName);
  } catch (error) {
    console.error("Failed to send request decision notification", error);
  }
}

function formValues(formData: FormData, name: string) {
  return formData.getAll(name).map((value) => String(value || "").trim());
}

export function parseMakeupEntries(formData: FormData): ParsedMakeupEntry[] {
  const dates = formValues(formData, "makeupDate");
  const starts = formValues(formData, "makeupStart");
  const ends = formValues(formData, "makeupEnd");
  const rowCount = Math.max(dates.length, starts.length, ends.length);
  const entries: ParsedMakeupEntry[] = [];

  for (let index = 0; index < rowCount; index += 1) {
    const date = dates[index] || "";
    const startTime = starts[index] || "";
    const endTime = ends[index] || "";
    const hasAnyValue = Boolean(date || startTime || endTime);

    if (!hasAnyValue) continue;
    if (!date || !startTime || !endTime) {
      throw new Error("Each shift needs a date, start time, and end time.");
    }

    const plannedHours = calculateHours(startTime, endTime);
    if (!plannedHours) throw new Error("Each shift must have a valid start and end.");

    entries.push({ date, startTime, endTime, plannedHours });
  }

  return entries;
}

function normalizeReason(reason: string) {
  return reason.trim();
}

function sortedMakeupEntries(entries: ParsedMakeupEntry[]) {
  return [...entries].sort((left, right) => {
    return `${left.date}|${left.startTime}|${left.endTime}|${left.plannedHours}`.localeCompare(
      `${right.date}|${right.startTime}|${right.endTime}|${right.plannedHours}`
    );
  });
}

export function canonicalDuplicateKey(employeeId: string, payload: RequestPayload) {
  return JSON.stringify({
    employeeId,
    requestType: payload.requestType,
    reason: payload.reason,
    segmentDate: payload.segmentDate,
    segmentStart: payload.segmentStart,
    segmentEnd: payload.segmentEnd,
    requestedHours: payload.requestedHours,
    makeupEntries: sortedMakeupEntries(payload.makeupEntries)
  });
}

function advisoryLockKeys(key: string) {
  const digest = createHash("sha256").update(key).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)] as const;
}

function makeupEntriesMatch(left: ParsedMakeupEntry[], right: ParsedMakeupEntry[]) {
  const sortedLeft = sortedMakeupEntries(left);
  const sortedRight = sortedMakeupEntries(right);
  if (sortedLeft.length !== sortedRight.length) return false;

  return sortedLeft.every((entry, index) => {
    const other = sortedRight[index];
    return entry.date === other.date
      && entry.startTime === other.startTime
      && entry.endTime === other.endTime
      && entry.plannedHours === other.plannedHours;
  });
}

function memoryRequestMatchesPayload(request: TimeOffRequest, payload: RequestPayload) {
  const segment = request.segments[0];
  const extra = isExtraHours(payload.requestType);
  if ((!segment && !extra) || request.status === "Cancelled") return false;

  return request.requestType === payload.requestType
    && normalizeReason(request.reason) === payload.reason
    && (extra || (segment.date === payload.segmentDate
      && segment.startTime === payload.segmentStart
      && segment.endTime === payload.segmentEnd
      && segment.requestedHours === payload.requestedHours))
    && makeupEntriesMatch(request.makeupEntries.map((entry) => ({
      date: entry.date,
      startTime: entry.startTime,
      endTime: entry.endTime,
      plannedHours: entry.plannedHours
    })), payload.makeupEntries);
}

async function hasDuplicateRequest(client: Pick<Pool, "query">, employeeId: string, payload: RequestPayload, excludeRequestId?: string) {
  const candidates = isExtraHours(payload.requestType) ? await client.query(
    `select r.id
     from time_off_requests r
     where r.employee_id = $1
       and r.request_type = $2
       and coalesce(trim(r.reason), '') = $3
       and r.status <> 'Cancelled'
       and ($4::uuid is null or r.id <> $4::uuid)`,
    [employeeId, payload.requestType, payload.reason, excludeRequestId ?? null]
  ) : await client.query(
    `select r.id
     from time_off_requests r
     join time_off_request_segments s on s.request_id = r.id
     where r.employee_id = $1
       and r.request_type = $2
       and coalesce(trim(r.reason), '') = $3
       and s.request_date = $4
       and s.start_time = $5
       and s.end_time = $6
       and s.requested_hours = $7
       and r.status <> 'Cancelled'
       and ($8::uuid is null or r.id <> $8::uuid)`,
    [employeeId, payload.requestType, payload.reason, payload.segmentDate, payload.segmentStart, payload.segmentEnd, payload.requestedHours, excludeRequestId ?? null]
  );

  for (const candidate of candidates.rows) {
    const makeupRows = await client.query(
      `select makeup_date, start_time, end_time, planned_hours
       from makeup_plan_entries
       where request_id = $1`,
      [candidate.id]
    );
    const existingMakeupEntries = makeupRows.rows.map((row) => ({
      date: formatDateValue(row.makeup_date),
      startTime: String(row.start_time).slice(0, 5),
      endTime: String(row.end_time).slice(0, 5),
      plannedHours: Number(row.planned_hours)
    }));

    if (makeupEntriesMatch(existingMakeupEntries, payload.makeupEntries)) return true;
  }

  return false;
}

async function lockDuplicatePayload(client: Pick<Pool, "query">, employeeId: string, payload: RequestPayload) {
  const [firstKey, secondKey] = advisoryLockKeys(canonicalDuplicateKey(employeeId, payload));
  await client.query("select pg_advisory_xact_lock($1::int, $2::int)", [firstKey, secondKey]);
}

const MAX_FULL_NAME_LENGTH = 100;

export function normalizeFullName(value: string) {
  const name = value.replace(/\s+/g, " ").trim();
  if (!name) throw new Error("Name is required.");
  if (name.length > MAX_FULL_NAME_LENGTH) throw new Error(`Name must be ${MAX_FULL_NAME_LENGTH} characters or fewer.`);
  return name;
}

// Email is intentionally not editable here: it is the sign-in identity.
export async function updateProfile(actor: UserProfile, id: string, role: AppRole, status: ProfileStatus, fullName?: string) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  const name = fullName === undefined ? undefined : normalizeFullName(fullName);
  if (!pool) {
    const profile = memory.profiles.find((item) => item.id === id);
    if (!profile || profile.protectedOwner) return;
    profile.role = role;
    profile.status = status;
    if (name) profile.fullName = name;
    if (roleTracksPto(role) && !memory.balances[id]) {
      const calendarYear = currentBalanceYear();
      memory.balances[id] = {
        employeeId: id,
        calendarYear,
        annualAllowanceHours: PTO_ALLOWANCE_HOURS,
        earnedHours: 0,
        usedHours: 0,
        remainingHours: PTO_ALLOWANCE_HOURS,
        expiresOn: yearEnd(calendarYear)
      };
    }
    await audit(actor.email, "admin.profile_updated", "user_profile", id, { name: profile.fullName, role, status });
    return;
  }
  await pool.query(
    `update user_profiles
     set role = $1, status = $2, role_assigned_by = $3, role_assigned_at = now(), updated_at = now(),
         full_name = coalesce($5, full_name)
     where id = $4 and protected_owner = false`,
    [role, status, actor.id, id, name ?? null]
  );
  // Ensure PTO-tracked roles (Employee, Manager) have a balance without waiting for re-login.
  if (roleTracksPto(role)) {
    await ensureBalanceRow(pool, id, currentBalanceYear());
  }
  await audit(actor.email, "admin.profile_updated", "user_profile", id, { name: name ?? null, role, status });
}

export async function deleteProfile(actor: UserProfile, id: string) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  if (actor.id === id) throw new Error("You cannot delete your own account.");

  if (!pool) {
    const profileIndex = memory.profiles.findIndex((item) => item.id === id);
    if (profileIndex === -1 || memory.profiles[profileIndex].protectedOwner) return;

    const [removed] = memory.profiles.splice(profileIndex, 1);
    delete memory.balances[id];
    memory.requests = memory.requests.filter((request) => request.employeeId !== id);

    await audit(actor.email, "admin.profile_deleted", "user_profile", id, { name: removed.fullName, email: removed.email });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    const target = await client.query(
      "select auth_user_id, full_name, email from user_profiles where id = $1 and protected_owner = false for update",
      [id]
    );
    if (target.rows.length === 0) {
      await client.query("commit");
      return;
    }

    const authUserId = target.rows[0].auth_user_id as string | null;

    // Clear the self-referential FK (role_assigned_by has no ON DELETE action).
    await client.query("update user_profiles set role_assigned_by = null where role_assigned_by = $1", [id]);
    // Cascades pto_balances, time_off_requests, segments and makeup entries.
    await client.query("delete from user_profiles where id = $1", [id]);
    // Remove the Better Auth login identity (cascades session and account rows).
    if (authUserId) {
      await client.query('delete from "user" where id = $1', [authUserId]);
    }

    await client.query("commit");
    await audit(actor.email, "admin.profile_deleted", "user_profile", id, { name: target.rows[0].full_name, email: target.rows[0].email });
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new Error("Enter a valid email address.");
  return email;
}

export type ChangeEmailResult = { oldEmail: string; newEmail: string; removedEmptyProfile: boolean };

// Moves a person's whole profile (requests, make-ups, PTO, history) to a new Google sign-in email.
// The old Google account is signed out and unlinked. If the person already signed in with the new
// email, the empty profile that created is removed; a profile with requests is never removed.
export async function changeProfileEmail(actor: UserProfile, id: string, newEmailInput: string): Promise<ChangeEmailResult> {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  if (actor.id === id) throw new Error("Another admin needs to change your own sign-in email.");
  const newEmail = normalizeEmail(newEmailInput);

  if (!pool) {
    const target = memory.profiles.find((item) => item.id === id);
    if (!target || target.protectedOwner) throw new Error("User not found.");
    const oldEmail = target.email;
    if (oldEmail.toLowerCase() === newEmail) throw new Error("That is already their sign-in email.");
    const other = memory.profiles.find((item) => item.id !== id && item.email.toLowerCase() === newEmail);
    if (other) assertRemovableDuplicate(other, actor, memory.requests.filter((request) => request.employeeId === other.id).length);
    if (other) {
      memory.profiles = memory.profiles.filter((item) => item.id !== other.id);
      delete memory.balances[other.id];
    }
    target.email = newEmail;
    target.authUserId = other?.authUserId ?? "";
    await audit(actor.email, "admin.profile_email_changed", "user_profile", id, { from: oldEmail, to: newEmail });
    await notifyOfEmailChange(id, oldEmail, newEmail, actor);
    return { oldEmail, newEmail, removedEmptyProfile: Boolean(other) };
  }

  const client = await pool.connect();
  let result: ChangeEmailResult;
  try {
    await client.query("begin");
    const targetRows = await client.query(
      "select id, email, auth_user_id, protected_owner from user_profiles where id = $1 for update",
      [id]
    );
    const target = targetRows.rows[0];
    if (!target || target.protected_owner) throw new Error("User not found.");
    const oldEmail = String(target.email);
    if (oldEmail.toLowerCase() === newEmail) throw new Error("That is already their sign-in email.");

    const otherRows = await client.query(
      `select p.*, (select count(*)::int from time_off_requests r where r.employee_id = p.id) as request_count
       from user_profiles p where lower(p.email) = $1 and p.id <> $2 for update`,
      [newEmail, id]
    );
    const other = otherRows.rows[0];
    let newAuthUserId: string | null = null;
    if (other) {
      assertRemovableDuplicate(mapProfile(other), actor, Number(other.request_count));
      // Keep the new Google login itself; only its empty profile goes. Their next page load lands on this profile.
      newAuthUserId = other.auth_user_id ?? null;
      await client.query("update user_profiles set role_assigned_by = null where role_assigned_by = $1", [other.id]);
      await client.query("delete from user_profiles where id = $1", [other.id]);
    }

    await client.query(
      "update user_profiles set email = $2, auth_user_id = $3, updated_at = now() where id = $1",
      [id, newEmail, newAuthUserId]
    );
    // Sign out and unlink the old Google account (cascades its sessions and linked account rows).
    if (target.auth_user_id) {
      await client.query('delete from "user" where id = $1', [target.auth_user_id]);
    }
    await client.query("commit");
    result = { oldEmail, newEmail, removedEmptyProfile: Boolean(other) };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }

  await audit(actor.email, "admin.profile_email_changed", "user_profile", id, { from: result.oldEmail, to: result.newEmail });
  await notifyOfEmailChange(id, result.oldEmail, result.newEmail, actor);
  return result;
}

async function notifyOfEmailChange(id: string, oldEmail: string, newEmail: string, admin: UserProfile) {
  try {
    const profile = pool
      ? (await pool.query("select * from user_profiles where id = $1", [id])).rows.map(mapProfile)[0]
      : memory.profiles.find((item) => item.id === id);
    if (profile) await sendSignInEmailChangedEmail(profile, oldEmail, newEmail, admin);
  } catch (error) {
    console.error("Failed to send sign-in email change notification", error);
  }
}

function assertRemovableDuplicate(other: UserProfile, actor: UserProfile, requestCount: number) {
  if (other.protectedOwner || other.id === actor.id || requestCount > 0) {
    throw new Error(
      `${other.fullName} (${other.email}) already uses that email` +
      (requestCount > 0 ? ` and has ${requestCount} request${requestCount === 1 ? "" : "s"}.` : ".") +
      " Pick a different email, or delete that user first."
    );
  }
}

function normalizeAllowanceHours(value: string | number) {
  const allowance = Number(value);
  if (!Number.isFinite(allowance) || allowance < 0) {
    throw new Error("PTO allowance must be a valid non-negative number.");
  }
  return Number(allowance.toFixed(2));
}

function currentBalanceYear() {
  return losAngelesYear();
}

function yearEnd(year: number) {
  return `${year}-12-31`;
}

type Queryable = { query: Pool["query"] };

// Creates the employee's balance row for a year if missing, carrying forward their most
// recent earlier allowance (so custom allowances survive the new year) or the default.
async function ensureBalanceRow(db: Queryable, employeeId: string, year: number) {
  await db.query(
    `insert into pto_balances (employee_id, calendar_year, annual_allowance_hours, used_hours, expires_on)
     select $1, $2::int,
       coalesce((select annual_allowance_hours from pto_balances
                 where employee_id = $1 and calendar_year < $2::int
                 order by calendar_year desc limit 1), $3),
       0, make_date($2::int, 12, 31)
     on conflict (employee_id, calendar_year) do nothing`,
    [employeeId, year, PTO_ALLOWANCE_HOURS]
  );
}

// PTO counts against the year the time off is taken, not the year it was approved.
// A January day off may be charged partly to the year before (prior_year_hours), so a change to a
// request can move both its own year and the previous one: both are recalculated.
async function recalculatePtoUsed(db: Queryable, employeeId: string, year: number) {
  const approvedPtoIn = (yearSql: string) => `r.employee_id = b.employee_id and r.request_type = 'PTO' and r.status = 'Approved'
         and exists (select 1 from time_off_request_segments s
                     where s.request_id = r.id and extract(year from s.request_date)::int = ${yearSql})`;
  await db.query(
    `update pto_balances b
     set used_hours = greatest(0, coalesce((
       select sum(s.requested_hours)
       from time_off_request_segments s
       join time_off_requests r on r.id = s.request_id
       where r.employee_id = b.employee_id and r.request_type = 'PTO' and r.status = 'Approved'
         and extract(year from s.request_date)::int = b.calendar_year
     ), 0)
     - coalesce((select sum(r.prior_year_hours) from time_off_requests r where ${approvedPtoIn("b.calendar_year")}), 0)
     + coalesce((select sum(r.prior_year_hours) from time_off_requests r where ${approvedPtoIn("b.calendar_year + 1")}), 0))
     where b.employee_id = $1 and b.calendar_year in ($2::int, $2::int - 1)`,
    [employeeId, year]
  );
}

// Extra hours asked for in a year that are not marked yet. A January request may count on them when
// it is submitted; approval only goes through once they are actually worked.
async function plannedExtraHours(db: Queryable, employeeId: string, year: number) {
  const result = await db.query(
    `select coalesce(sum(m.planned_hours), 0)::float as hours
     from makeup_plan_entries m
     join time_off_requests r on r.id = m.request_id
     where r.employee_id = $1 and r.request_type = 'Extra Hours' and r.status in ('Pending', 'Approved')
       and m.verification_status = 'Pending'
       and extract(year from m.makeup_date)::int = $2::int`,
    [employeeId, year]
  );
  return Number(result.rows[0]?.hours ?? 0);
}

type BalanceReader = {
  remaining: (year: number) => Promise<number> | number;
  planned: (year: number) => Promise<number> | number;
};

function dbBalanceReader(db: Queryable, employeeId: string): BalanceReader {
  return {
    remaining: (year) => remainingPto(db, employeeId, year),
    planned: (year) => plannedExtraHours(db, employeeId, year),
  };
}

function memoryBalanceReader(employeeId: string): BalanceReader {
  return {
    remaining: (year) => memoryRemainingPto(employeeId, year),
    planned: (year) => memoryPlannedExtraHours(employeeId, year),
  };
}

// Hours an approved PTO request already holds, so editing it doesn't count them twice.
type OwnPtoHours = { year: number; hours: number; prior: number };

function ownPtoHours(request: TimeOffRequest): OwnPtoHours | undefined {
  const date = request.segments[0]?.date;
  if (request.status !== "Approved" || request.requestType !== "PTO" || !date) return undefined;
  return { year: yearOf(date), hours: request.totalRequestedHours, prior: request.priorYearHours ?? 0 };
}

// Checks a PTO request against the balance and returns how many of its hours come from last year.
// Last year's hours are only used for a January day off requested before that year ended, and only
// when the person asked for it; they are taken first and the rest comes from the day's own year.
async function resolvePriorYearHours(
  reader: BalanceReader,
  payload: RequestPayload,
  submittedDate: string,
  // enforce: refuse when the hours aren't there. Employees are never refused: they only ask for the
  // time off, and the balance is checked when an admin approves or edits it.
  options: { countPlanned: boolean; own?: OwnPtoHours; enforce: boolean }
) {
  if (payload.requestType !== "PTO") return 0;
  const year = payloadYear(payload);
  const { own } = options;
  const credit = (target: number) => own
    ? (own.year === target ? own.hours - own.prior : 0) + (own.year - 1 === target ? own.prior : 0)
    : 0;
  const available = roundHours(await reader.remaining(year) + credit(year));
  const wantsPrior = Boolean(payload.usePriorYear) && canUsePriorYear(payload.segmentDate, submittedDate);
  const priorAvailable = wantsPrior
    ? roundHours(await reader.remaining(year - 1) + credit(year - 1) + (options.countPlanned ? await reader.planned(year - 1) : 0))
    : 0;
  const prior = roundHours(Math.min(payload.requestedHours, Math.max(priorAvailable, 0)));
  if (options.enforce && roundHours(payload.requestedHours - prior) > available) {
    throw new Error(prior > 0
      ? `Insufficient PTO balance. This request requires ${hoursText(payload.requestedHours)}, but only ${hoursText(prior)} from ${year - 1} and ${hoursText(Math.max(available, 0))} for ${year} are available. ` +
        "Additional PTO must first be earned by working approved Bankable PTO hours."
      : insufficientPtoMessage(payload.requestedHours, available, year));
  }
  return prior;
}

// Employees don't choose which year pays for a January day off: last year's hours always go first.
function employeePayload(payload: RequestPayload): RequestPayload {
  return { ...payload, usePriorYear: true };
}

function priorYearNotReadyMessage(prior: number, remaining: number, year: number) {
  return `This request uses ${hoursText(prior)} from ${year}, but only ${hoursText(Math.max(remaining, 0))} are available. ` +
    "The associated Bankable PTO hours must be completed and marked as Worked before this request can be approved.";
}

async function ptoHoursByYear(db: Queryable, requestId: string) {
  const result = await db.query(
    `select extract(year from request_date)::int as year, sum(requested_hours)::float as hours
     from time_off_request_segments where request_id = $1 group by 1`,
    [requestId]
  );
  return result.rows as Array<{ year: number; hours: number }>;
}

async function remainingPto(db: Queryable, employeeId: string, year: number) {
  await ensureBalanceRow(db, employeeId, year);
  const result = await db.query(
    `select (b.annual_allowance_hours + ${EARNED_HOURS_SQL} - b.used_hours)::float as remaining
     from pto_balances b where b.employee_id = $1 and b.calendar_year = $2`,
    [employeeId, year]
  );
  return Number(Number(result.rows[0]?.remaining ?? PTO_ALLOWANCE_HOURS).toFixed(2));
}

function insufficientPtoMessage(needed: number, remaining: number, year: number) {
  return `Insufficient PTO balance. This request requires ${hoursText(needed)}, but only ${hoursText(Math.max(remaining, 0))} are available for ${year}. ` +
    "Additional PTO must first be earned by working approved Bankable PTO hours.";
}

function hoursText(hours: number) {
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

function earnedPtoInUseMessage(year: number) {
  return `PTO earned from these Bankable PTO hours has already been used in ${year}. ` +
    "Change or remove that time off first.";
}

// Taking earned hours away (un-marking, editing or deleting extra hours) must not leave PTO overdrawn.
async function assertPtoNotOverdrawn(db: Queryable, employeeId: string, year: number) {
  if (await remainingPto(db, employeeId, year) < 0) throw new Error(earnedPtoInUseMessage(year));
}

// Makes sure every active PTO-tracked person has a balance row for the current year.
// Idempotent; run by the daily cron so January balances exist before anyone signs in.
export async function ensureCurrentYearBalances() {
  if (!pool) return;
  const year = currentBalanceYear();
  await pool.query(
    `insert into pto_balances (employee_id, calendar_year, annual_allowance_hours, used_hours, expires_on)
     select p.id, $1::int,
       coalesce((select b.annual_allowance_hours from pto_balances b
                 where b.employee_id = p.id and b.calendar_year < $1::int
                 order by b.calendar_year desc limit 1), $2),
       0, make_date($1::int, 12, 31)
     from user_profiles p
     where p.role in ('Employee', 'Manager') and p.status = 'Active'
     on conflict (employee_id, calendar_year) do nothing`,
    [year, PTO_ALLOWANCE_HOURS]
  );
}

export async function updatePtoAllowance(actor: UserProfile, employeeId: string, annualAllowanceHours: string | number) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");

  const allowance = normalizeAllowanceHours(annualAllowanceHours);
  const calendarYear = currentBalanceYear();

  if (!pool) {
    const profile = memory.profiles.find((item) => item.id === employeeId);
    if (!profile) throw new Error("Employee profile not found.");

    const previousAllowance = memory.balances[employeeId]?.annualAllowanceHours ?? null;
    const balance = memory.balances[employeeId] || {
      employeeId,
      calendarYear,
      annualAllowanceHours: allowance,
      earnedHours: 0,
      usedHours: 0,
      remainingHours: allowance,
      expiresOn: yearEnd(calendarYear)
    };

    memory.balances[employeeId] = {
      ...balance,
      calendarYear,
      annualAllowanceHours: allowance,
      remainingHours: Number((allowance - balance.usedHours).toFixed(2)),
      expiresOn: balance.expiresOn || yearEnd(calendarYear)
    };
    recalculateMemoryPtoBalance(employeeId, calendarYear);

    await audit(actor.email, "admin.pto_allowance_updated", "pto_balance", employeeId, { from: previousAllowance, to: allowance, year: calendarYear });
    return;
  }

  const profile = await pool.query("select id from user_profiles where id = $1", [employeeId]);
  if (!profile.rows[0]) throw new Error("Employee profile not found.");
  const previous = await pool.query(
    "select annual_allowance_hours::float as allowance from pto_balances where employee_id = $1 and calendar_year = $2",
    [employeeId, calendarYear]
  );

  await pool.query(
    `insert into pto_balances (employee_id, calendar_year, annual_allowance_hours, used_hours, expires_on)
     values ($1, $2, $3, 0, $4)
     on conflict (employee_id, calendar_year) do update
       set annual_allowance_hours = excluded.annual_allowance_hours`,
    [employeeId, calendarYear, allowance, yearEnd(calendarYear)]
  );

  await audit(actor.email, "admin.pto_allowance_updated", "pto_balance", employeeId, {
    from: previous.rows[0]?.allowance ?? null, to: allowance, year: calendarYear
  });
}

function roundHours(value: number) {
  return Number(value.toFixed(2));
}

// Shared by submit and edit so both enforce the same rules.
// honorLegacy: an admin fixing a request that already uses one of the old make-up types keeps
// that type even for 2027 dates, since time off approved before the policy change is honored.
export function parseRequestPayload(formData: FormData, options: { honorLegacy?: boolean } = {}): RequestPayload {
  const requestType = String(formData.get("requestType")) as RequestType;
  if (!REQUEST_TYPES.includes(requestType)) throw new Error("Choose a request type.");
  const reason = normalizeReason(String(formData.get("reason") || ""));
  const makeupEntries = parseMakeupEntries(formData);

  if (isExtraHours(requestType)) {
    if (!makeupEntries.length) throw new Error("Add at least one Bankable PTO shift.");
    const workNote = String(formData.get("workNote") || "").trim().slice(0, 500);
    return { requestType, reason, segmentDate: "", segmentStart: "", segmentEnd: "", requestedHours: 0, makeupEntries, usePriorYear: false, workNote };
  }

  const segmentDate = String(formData.get("segmentDate") || "");
  const segmentStart = String(formData.get("segmentStart") || "");
  const segmentEnd = String(formData.get("segmentEnd") || "");
  const requestedHours = calculateHours(segmentStart, segmentEnd);
  const makeupHours = roundHours(makeupEntries.reduce((total, entry) => total + entry.plannedHours, 0));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(segmentDate)) throw new Error("Pick the date of the time off.");
  if (!requestedHours) throw new Error("Requested time must have a valid start and end.");
  if (requestType === "PTO" && makeupEntries.length) {
    throw new Error("PTO requests can't include scheduled hours.");
  }
  if (isLegacyRequestType(requestType) && !options.honorLegacy) {
    if (segmentDate >= NEW_POLICY_START) {
      throw new Error(
        "From January 1, 2027 time off is PTO only. If you need more PTO, request Bankable PTO and work those hours first."
      );
    }
    if (makeupEntries.some((entry) => entry.date > LEGACY_MAKEUP_DEADLINE)) {
      throw new Error("Scheduled hours must be finished by January 31, 2027.");
    }
  }
  if (requestType !== "PTO") {
    if (!makeupHours) throw new Error("Additional time off requires scheduled hours to cover it.");
    if (makeupHours < requestedHours) {
      throw new Error(
        `Your scheduled hours cover ${makeupHours}h but you're taking ${requestedHours}h off. ` +
        `Add ${roundHours(requestedHours - makeupHours)}h more.`
      );
    }
  }
  const usePriorYear = requestType === "PTO" && ["on", "true", "1"].includes(String(formData.get("usePriorYear") ?? ""));
  return { requestType, reason, segmentDate, segmentStart, segmentEnd, requestedHours, makeupEntries, usePriorYear, workNote: "" };
}

function payloadMakeupHours(payload: RequestPayload) {
  return roundHours(payload.makeupEntries.reduce((total, entry) => total + entry.plannedHours, 0));
}

function payloadYear(payload: RequestPayload) {
  return Number(payload.segmentDate.slice(0, 4));
}

function payloadLateNotice(payload: RequestPayload, todayISO: string) {
  return isExtraHours(payload.requestType) ? false : isLateNotice(todayISO, payload.segmentDate);
}

function yearOf(date: string) {
  return Number(date.slice(0, 4));
}

function buildMemoryChildren(requestId: string, payload: RequestPayload) {
  return {
    segments: isExtraHours(payload.requestType) ? [] : [{
      id: uuid(), requestId, date: payload.segmentDate, startTime: payload.segmentStart,
      endTime: payload.segmentEnd, requestedHours: payload.requestedHours
    }],
    makeupEntries: payload.makeupEntries.map((entry) => ({ id: uuid(), requestId, ...entry, verificationStatus: "Pending" as MakeupStatus }))
  };
}

async function insertSegment(client: Queryable, requestId: string, payload: RequestPayload) {
  if (isExtraHours(payload.requestType)) return;
  await client.query(
    `insert into time_off_request_segments (request_id, request_date, start_time, end_time, requested_hours)
     values ($1, $2, $3, $4, $5)`,
    [requestId, payload.segmentDate, payload.segmentStart, payload.segmentEnd, payload.requestedHours]
  );
}

async function insertRequestChildren(client: Queryable, requestId: string, payload: RequestPayload) {
  await insertSegment(client, requestId, payload);
  for (const entry of payload.makeupEntries) {
    await client.query(
      `insert into makeup_plan_entries (request_id, makeup_date, start_time, end_time, planned_hours)
       values ($1, $2, $3, $4, $5)`,
      [requestId, entry.date, entry.startTime, entry.endTime, entry.plannedHours]
    );
  }
}

export async function createTimeOffRequest(actor: UserProfile, formData: FormData): Promise<CreateRequestResult> {
  if (actor.status !== "Active") throw new Error("Active profile required.");
  const payload = parseRequestPayload(formData);
  const { requestType, reason, requestedHours } = payload;
  const makeupHours = payloadMakeupHours(payload);
  const segmentYear = payloadYear(payload);
  const lateNotice = payloadLateNotice(payload, losAngelesDate());

  if (!pool) {
    const duplicate = memory.requests.some((request) => request.employeeId === actor.id && memoryRequestMatchesPayload(request, payload));
    if (duplicate) return { status: "duplicate" };
    const priorYearHours = await resolvePriorYearHours(memoryBalanceReader(actor.id), employeePayload(payload), losAngelesDate(), { countPlanned: true, enforce: false });

    const requestId = uuid();
    memory.requests.unshift({
      id: requestId,
      employeeId: actor.id,
      requestType,
      reason,
      totalRequestedHours: requestedHours,
      totalMakeupHours: makeupHours,
      isLateNotice: lateNotice,
      requiresMakeupPlan: requestType !== "PTO",
      priorYearHours,
      workNote: payload.workNote,
      status: "Pending",
      submittedAt: new Date().toISOString(),
      ...buildMemoryChildren(requestId, payload)
    });
    await audit(actor.email, "employee.request_submitted", "time_off_request", requestId);
    await notifyAdminsOfSubmittedRequest(actor, requestId);
    return { status: "created" };
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockDuplicatePayload(client, actor.id, payload);
    if (await hasDuplicateRequest(client, actor.id, payload)) {
      await client.query("commit");
      return { status: "duplicate" };
    }
    const priorYearHours = await resolvePriorYearHours(dbBalanceReader(client, actor.id), employeePayload(payload), losAngelesDate(), { countPlanned: true, enforce: false });

    const request = await client.query(
      `insert into time_off_requests
       (employee_id, request_type, reason, total_requested_hours, total_makeup_hours, is_late_notice, requires_makeup_plan, prior_year_hours, work_note)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id`,
      [actor.id, requestType, reason, requestedHours, makeupHours, lateNotice, requestType !== "PTO", priorYearHours, payload.workNote || null]
    );
    const requestId = request.rows[0].id;
    await insertRequestChildren(client, requestId, payload);
    await client.query("commit");
    await audit(actor.email, "employee.request_submitted", "time_off_request", requestId);
    await notifyAdminsOfSubmittedRequest(actor, requestId);
    return { status: "created" };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function assertOwnPendingRequest(actor: UserProfile, request: { employeeId: string; status: RequestStatus } | undefined, verb: string) {
  if (!request) throw new Error("Request not found.");
  if (request.employeeId !== actor.id) throw new Error(`You can only ${verb} your own requests.`);
  if (request.status !== "Pending") throw new Error(`Only pending requests can be ${verb === "edit" ? "edited" : "cancelled"}.`);
}

// Employees may cancel their own request while it is still pending. It is kept, marked Cancelled.
export async function cancelRequest(actor: UserProfile, requestId: string) {
  if (actor.status !== "Active") throw new Error("Active profile required.");

  if (!pool) {
    const request = memory.requests.find((item) => item.id === requestId);
    assertOwnPendingRequest(actor, request, "cancel");
    request!.status = "Cancelled";
    request!.cancelledAt = new Date().toISOString();
  } else {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await client.query("select employee_id, status from time_off_requests where id = $1 for update", [requestId]);
      const row = result.rows[0];
      assertOwnPendingRequest(actor, row && { employeeId: row.employee_id, status: row.status }, "cancel");
      await client.query("update time_off_requests set status = 'Cancelled', cancelled_at = now() where id = $1", [requestId]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  await audit(actor.email, "employee.request_cancelled", "time_off_request", requestId);
  await notifyAdminsOfSubmittedRequest(actor, requestId, "cancelled");
}

export type UpdateRequestResult = { status: "updated" | "duplicate" };

// Employees may change their own pending request; it is re-validated and stays pending.
export async function updatePendingRequest(actor: UserProfile, requestId: string, formData: FormData): Promise<UpdateRequestResult> {
  if (actor.status !== "Active") throw new Error("Active profile required.");
  const payload = parseRequestPayload(formData);
  const { requestType, reason, requestedHours } = payload;
  const makeupHours = payloadMakeupHours(payload);
  const segmentYear = payloadYear(payload);
  const lateNotice = payloadLateNotice(payload, losAngelesDate());

  if (!pool) {
    const request = memory.requests.find((item) => item.id === requestId);
    assertOwnPendingRequest(actor, request, "edit");
    const duplicate = memory.requests.some((item) =>
      item.id !== requestId && item.employeeId === actor.id && memoryRequestMatchesPayload(item, payload)
    );
    if (duplicate) return { status: "duplicate" };
    const priorYearHours = await resolvePriorYearHours(
      memoryBalanceReader(actor.id), employeePayload(payload), losAngelesDate(new Date(request!.submittedAt)), { countPlanned: true, enforce: false }
    );
    Object.assign(request!, {
      workNote: payload.workNote,
      priorYearHours,
      requestType,
      reason,
      totalRequestedHours: requestedHours,
      totalMakeupHours: makeupHours,
      isLateNotice: lateNotice,
      requiresMakeupPlan: requestType !== "PTO",
      editedAt: new Date().toISOString(),
      ...buildMemoryChildren(requestId, payload)
    });
  } else {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await client.query("select employee_id, status, submitted_at from time_off_requests where id = $1 for update", [requestId]);
      const row = result.rows[0];
      assertOwnPendingRequest(actor, row && { employeeId: row.employee_id, status: row.status }, "edit");
      await lockDuplicatePayload(client, actor.id, payload);
      if (await hasDuplicateRequest(client, actor.id, payload, requestId)) {
        await client.query("commit");
        return { status: "duplicate" };
      }
      const priorYearHours = await resolvePriorYearHours(
        dbBalanceReader(client, actor.id), employeePayload(payload), losAngelesDate(new Date(row.submitted_at)), { countPlanned: true, enforce: false }
      );
      await client.query(
        `update time_off_requests
         set request_type = $2, reason = $3, total_requested_hours = $4, total_makeup_hours = $5,
             is_late_notice = $6, requires_makeup_plan = $7, prior_year_hours = $8, work_note = $9, edited_at = now()
         where id = $1`,
        [requestId, requestType, reason, requestedHours, makeupHours, lateNotice, requestType !== "PTO", priorYearHours, payload.workNote || null]
      );
      await client.query("delete from time_off_request_segments where request_id = $1", [requestId]);
      await client.query("delete from makeup_plan_entries where request_id = $1", [requestId]);
      await insertRequestChildren(client, requestId, payload);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  await audit(actor.email, "employee.request_updated", "time_off_request", requestId);
  await notifyAdminsOfSubmittedRequest(actor, requestId, "updated");
  return { status: "updated" };
}

export type AdminUpdateRequestResult = { status: "updated" | "duplicate"; notified: "employee" | "admins" | "none" };

const makeupKey = (entry: { date: string; startTime: string; endTime: string }) => `${entry.date} ${entry.startTime} ${entry.endTime}`;

// Admins and Managers can fix a pending or approved request in place. The status stays the same,
// make-up shifts that didn't change keep their Worked / Not worked marks, and PTO balances follow.
export async function adminUpdateRequest(actor: UserProfile, requestId: string, formData: FormData): Promise<AdminUpdateRequestResult> {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  const before = await getRequestDetails(requestId);
  if (!before) throw new Error("Request not found.");
  assertEditableByAdmin(before.request.status);
  const payload = parseRequestPayload(formData, {
    honorLegacy: before.request.requestType === String(formData.get("requestType"))
  });
  const note = normalizeDecisionNote("Approved", String(formData.get("note") ?? ""));
  const { requestType, reason, requestedHours } = payload;
  const makeupHours = payloadMakeupHours(payload);
  const segmentYear = payloadYear(payload);
  const employeeId = before.request.employeeId;
  const submittedDate = losAngelesDate(new Date(before.request.submittedAt));
  const lateNotice = payloadLateNotice(payload, submittedDate);
  // Years whose earned PTO may shrink when approved extra hours are changed.
  const earnedYears = before.request.status === "Approved" && isExtraHours(before.request.requestType)
    ? [...new Set(before.request.makeupEntries.map((entry) => yearOf(entry.date)))]
    : [];

  if (!pool) {
    const request = memory.requests.find((item) => item.id === requestId)!;
    assertEditableByAdmin(request.status);
    const duplicate = memory.requests.some((item) =>
      item.id !== requestId && item.employeeId === employeeId && memoryRequestMatchesPayload(item, payload)
    );
    if (duplicate) return { status: "duplicate", notified: "none" };
    const oldYears = [...memoryPtoHoursByYear(request).keys()];
    const priorYearHours = await resolvePriorYearHours(memoryBalanceReader(employeeId), payload, submittedDate, {
      countPlanned: request.status === "Pending", own: ownPtoHours(before.request), enforce: true
    });
    const kept = new Map(request.makeupEntries.map((entry) => [makeupKey(entry), entry]));
    const children = buildMemoryChildren(requestId, payload);
    children.makeupEntries = children.makeupEntries.map((entry) => kept.get(makeupKey(entry)) ?? entry);
    Object.assign(request, {
      workNote: payload.workNote,
      priorYearHours,
      requestType,
      reason,
      totalRequestedHours: requestedHours,
      totalMakeupHours: makeupHours,
      isLateNotice: lateNotice,
      requiresMakeupPlan: requestType !== "PTO",
      editedAt: new Date().toISOString(),
      ...children
    });
    if (request.status === "Approved") {
      for (const year of new Set([...oldYears, segmentYear])) recalculateMemoryPtoBalance(employeeId, year);
    }
    for (const year of earnedYears) {
      if (memoryRemainingPto(employeeId, year) < 0) {
        Object.assign(request, structuredClone(before.request));
        throw new Error(earnedPtoInUseMessage(year));
      }
    }
  } else {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await client.query("select employee_id, status, request_type from time_off_requests where id = $1 for update", [requestId]);
      const row = result.rows[0];
      if (!row) throw new Error("Request not found.");
      assertEditableByAdmin(row.status);
      await lockDuplicatePayload(client, employeeId, payload);
      if (await hasDuplicateRequest(client, employeeId, payload, requestId)) {
        await client.query("commit");
        return { status: "duplicate", notified: "none" };
      }
      const isApproved = row.status === "Approved";
      const oldYears = await ptoHoursByYear(client, requestId);
      const priorYearHours = await resolvePriorYearHours(dbBalanceReader(client, employeeId), payload, submittedDate, {
        countPlanned: !isApproved, own: ownPtoHours(before.request), enforce: true
      });
      await client.query(
        `update time_off_requests
         set request_type = $2, reason = $3, total_requested_hours = $4, total_makeup_hours = $5,
             is_late_notice = $6, requires_makeup_plan = $7, prior_year_hours = $8, work_note = $9, edited_at = now()
         where id = $1`,
        [requestId, requestType, reason, requestedHours, makeupHours, lateNotice, requestType !== "PTO", priorYearHours, payload.workNote || null]
      );
      await client.query("delete from time_off_request_segments where request_id = $1", [requestId]);
      await insertSegment(client, requestId, payload);
      // Keep make-up shifts that didn't change (and their verification); replace the rest.
      const wanted = new Set(payload.makeupEntries.map(makeupKey));
      const existing = new Set<string>();
      for (const entry of before.request.makeupEntries) {
        if (wanted.has(makeupKey(entry)) && !existing.has(makeupKey(entry))) existing.add(makeupKey(entry));
        else await client.query("delete from makeup_plan_entries where id = $1", [entry.id]);
      }
      for (const entry of payload.makeupEntries) {
        if (existing.delete(makeupKey(entry))) continue;
        await client.query(
          `insert into makeup_plan_entries (request_id, makeup_date, start_time, end_time, planned_hours)
           values ($1, $2, $3, $4, $5)`,
          [requestId, entry.date, entry.startTime, entry.endTime, entry.plannedHours]
        );
      }
      if (isApproved) {
        const years = new Set([...oldYears.map((item) => Number(item.year)), ...(segmentYear ? [segmentYear] : [])]);
        for (const year of years) {
          await ensureBalanceRow(client, employeeId, year);
          await recalculatePtoUsed(client, employeeId, year);
        }
      }
      for (const year of earnedYears) await assertPtoNotOverdrawn(client, employeeId, year);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  const newSchedule = isExtraHours(requestType)
    ? payload.makeupEntries.map((entry) => `${entry.date} ${entry.startTime}-${entry.endTime}`).join(", ")
    : `${payload.segmentDate} ${payload.segmentStart}-${payload.segmentEnd}`;
  const oldSchedule = scheduleText(before.request);
  await audit(actor.email, "admin.request_updated", "time_off_request", requestId, {
    ...requestAuditSubject(before.request, before.employee.fullName),
    from: oldSchedule !== newSchedule ? oldSchedule : null,
    to: oldSchedule !== newSchedule ? newSchedule : null,
    note,
  });
  const notified = await notifyOfAdminEdit(actor, before.request, requestId, note);
  return { status: "updated", notified };
}

function assertEditableByAdmin(status: RequestStatus) {
  if (status !== "Pending" && status !== "Approved") throw new Error("Only pending or approved requests can be edited.");
}

// The employee hears about the change; if a Manager edited their own request, the other admins do.
async function notifyOfAdminEdit(actor: UserProfile, before: TimeOffRequest, requestId: string, note: string | null) {
  try {
    const after = await getRequestDetails(requestId);
    if (!after) return "none" as const;
    if (after.employee.id !== actor.id) {
      await sendRequestChangedEmail([after.employee], { employee: after.employee, before, after: after.request, editor: actor, note, audience: "employee" });
      return "employee" as const;
    }
    const admins = (await getActiveAdminProfiles()).filter((admin) => admin.id !== actor.id);
    if (!admins.length) return "none" as const;
    await sendRequestChangedEmail(admins, { employee: after.employee, before, after: after.request, editor: actor, note, audience: "admins" });
    return "admins" as const;
  } catch (error) {
    console.error("Failed to send request change notification", error);
    return "none" as const;
  }
}

const MAX_DECISION_NOTE_LENGTH = 500;

// The note an admin attaches to a decision. Required when rejecting, optional when approving.
export function normalizeDecisionNote(status: "Approved" | "Rejected", value: string | null | undefined) {
  const note = (value ?? "").replace(/\s+/g, " ").trim();
  if (status === "Rejected" && !note) throw new Error("Please add a short reason for the rejection.");
  if (note.length > MAX_DECISION_NOTE_LENGTH) throw new Error(`Notes must be ${MAX_DECISION_NOTE_LENGTH} characters or fewer.`);
  return note || null;
}

export async function setRequestStatus(
  actor: UserProfile,
  requestId: string,
  status: Extract<RequestStatus, "Approved" | "Rejected">,
  note?: string | null,
  // Only overridden by tests.
  now = new Date()
) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  const decisionNote = normalizeDecisionNote(status, note);
  if (!pool) {
    const request = memory.requests.find((item) => item.id === requestId);
    if (!request) return;
    if (request.employeeId === actor.id) throw new Error("Self-approval is not permitted. Another authorized administrator must review and approve this request.");
    if (request.status !== "Pending") throw new Error("This request has already been decided.");
    const isPtoApproval = status === "Approved" && request.requestType === "PTO";
    const hoursByYear = isPtoApproval ? memoryPtoHoursByYear(request) : new Map<number, number>();
    let priorHours = isPtoApproval ? request.priorYearHours ?? 0 : 0;
    for (const [year, hours] of hoursByYear) {
      // Hours taken from last year must really be there by now. If extra hours are still planned
      // for that year the approval waits for them; otherwise the split is worked out again.
      const priorRemaining = priorHours ? memoryRemainingPto(request.employeeId, year - 1) : 0;
      if (priorHours > priorRemaining) {
        if (memoryPlannedExtraHours(request.employeeId, year - 1) > 0) throw new Error(priorYearNotReadyMessage(priorHours, priorRemaining, year - 1));
        priorHours = roundHours(Math.max(priorRemaining, 0));
      }
      const needed = roundHours(hours - priorHours);
      const remaining = memoryRemainingPto(request.employeeId, year);
      if (needed > remaining) throw new Error(insufficientPtoMessage(needed, remaining, year));
    }
    if (isPtoApproval) request.priorYearHours = priorHours;
    request.status = status;
    request.approverEmail = actor.email;
    request.approverComment = decisionNote;
    request.approvedAt = new Date().toISOString();
    // Approving extra hours that were already worked confirms them, so they count as PTO right away.
    if (status === "Approved" && isExtraHours(request.requestType)) {
      for (const entry of request.makeupEntries) {
        if (entry.verificationStatus !== "Pending" || !shiftHasEnded(entry.date, entry.endTime, now)) continue;
        entry.verificationStatus = "Worked";
        entry.verifiedBy = actor.email;
        entry.verifiedAt = new Date().toISOString();
      }
    }
    for (const year of hoursByYear.keys()) {
      memory.balances[request.employeeId] ||= {
        employeeId: request.employeeId,
        calendarYear: year,
        annualAllowanceHours: PTO_ALLOWANCE_HOURS,
        earnedHours: 0,
        usedHours: 0,
        remainingHours: PTO_ALLOWANCE_HOURS,
        expiresOn: yearEnd(year)
      };
      recalculateMemoryPtoBalance(request.employeeId, year);
    }
    await audit(actor.email, `admin.request_${status.toLowerCase()}`, "time_off_request", requestId, { note: decisionNote ?? null });
    await notifyEmployeeOfRequestDecision(requestId, actor.fullName);
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    const request = await client.query("select * from time_off_requests where id = $1 for update", [requestId]);
    if (!request.rows[0]) {
      await client.query("commit");
      return;
    }
    if (request.rows[0].employee_id === actor.id) {
      await client.query("rollback");
      throw new Error("Self-approval is not permitted. Another authorized administrator must review and approve this request.");
    }
    if (request.rows[0].status !== "Pending") {
      await client.query("rollback");
      throw new Error("This request has already been decided.");
    }
    const employeeId = request.rows[0].employee_id;
    const isPtoApproval = status === "Approved" && request.rows[0].request_type === "PTO";
    const hoursByYear = isPtoApproval ? await ptoHoursByYear(client, requestId) : [];
    let priorHours = isPtoApproval ? Number(request.rows[0].prior_year_hours ?? 0) : 0;
    for (const { year, hours } of hoursByYear) {
      // Hours taken from last year must really be there by now. If extra hours are still planned
      // for that year the approval waits for them; otherwise the split is worked out again.
      const priorRemaining = priorHours ? await remainingPto(client, employeeId, year - 1) : 0;
      if (priorHours > priorRemaining) {
        if (await plannedExtraHours(client, employeeId, year - 1) > 0) throw new Error(priorYearNotReadyMessage(priorHours, priorRemaining, year - 1));
        priorHours = roundHours(Math.max(priorRemaining, 0));
      }
      const needed = roundHours(hours - priorHours);
      const remaining = await remainingPto(client, employeeId, year);
      if (needed > remaining) throw new Error(insufficientPtoMessage(needed, remaining, year));
    }
    await client.query(
      `update time_off_requests set status = $1, approver_email = $2, approver_comment = $4, approved_at = now(),
         prior_year_hours = case when $5::boolean then $6::numeric else prior_year_hours end
       where id = $3`,
      [status, actor.email, requestId, decisionNote, isPtoApproval, priorHours]
    );
    // Approving extra hours that were already worked confirms them, so they count as PTO right away.
    if (status === "Approved" && isExtraHours(request.rows[0].request_type)) {
      await client.query(
        `update makeup_plan_entries
         set verification_status = 'Worked', verified_by = $2, verified_at = now()
         where request_id = $1 and verification_status = 'Pending'
           and (makeup_date + end_time) <= $3::timestamp`,
        [requestId, actor.email, `${losAngelesDateTime(now)}:00`]
      );
    }
    for (const { year } of hoursByYear) {
      await recalculatePtoUsed(client, employeeId, year);
    }
    await client.query("commit");
    await audit(actor.email, `admin.request_${status.toLowerCase()}`, "time_off_request", requestId, { note: decisionNote ?? null });
    await notifyEmployeeOfRequestDecision(requestId, actor.fullName);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function memoryPtoHoursByYear(request: TimeOffRequest) {
  const hoursByYear = new Map<number, number>();
  for (const segment of request.segments) {
    const year = Number(segment.date.slice(0, 4));
    hoursByYear.set(year, (hoursByYear.get(year) || 0) + segment.requestedHours);
  }
  return hoursByYear;
}

function memoryApprovedPtoUsed(employeeId: string, year: number) {
  return Number(memory.requests
    .filter((request) => request.employeeId === employeeId && request.requestType === "PTO" && request.status === "Approved")
    .reduce((total, request) => {
      const byYear = memoryPtoHoursByYear(request);
      const prior = request.priorYearHours ?? 0;
      // A January day off may take some of its hours from the year before.
      return total + (byYear.get(year) || 0) - (byYear.has(year) ? prior : 0) + (byYear.has(year + 1) ? prior : 0);
    }, 0)
    .toFixed(2));
}

function memoryPlannedExtraHours(employeeId: string, year: number) {
  return Number(memory.requests
    .filter((request) => request.employeeId === employeeId && isExtraHours(request.requestType)
      && (request.status === "Pending" || request.status === "Approved"))
    .flatMap((request) => request.makeupEntries)
    .filter((entry) => entry.verificationStatus === "Pending" && yearOf(entry.date) === year)
    .reduce((total, entry) => total + entry.plannedHours, 0)
    .toFixed(2));
}

function memoryEarnedHours(employeeId: string, year: number) {
  return Number(memory.requests
    .filter((request) => request.employeeId === employeeId && isExtraHours(request.requestType) && request.status === "Approved")
    .flatMap((request) => request.makeupEntries)
    .filter((entry) => entry.verificationStatus === "Worked" && yearOf(entry.date) === year)
    .reduce((total, entry) => total + entry.plannedHours, 0)
    .toFixed(2));
}

function memoryRemainingPto(employeeId: string, year: number) {
  const allowance = memory.balances[employeeId]?.annualAllowanceHours ?? PTO_ALLOWANCE_HOURS;
  return Number((allowance + memoryEarnedHours(employeeId, year) - memoryApprovedPtoUsed(employeeId, year)).toFixed(2));
}

function recalculateMemoryPtoBalance(employeeId: string, calendarYear: number) {
  const balance = memory.balances[employeeId];
  // The in-memory store keeps one balance per employee; only touch the matching year.
  if (!balance || balance.calendarYear !== calendarYear) return;

  const usedHours = memoryApprovedPtoUsed(employeeId, calendarYear);
  balance.usedHours = usedHours;
  balance.earnedHours = memoryEarnedHours(employeeId, calendarYear);
  balance.remainingHours = Number((balance.annualAllowanceHours + balance.earnedHours - usedHours).toFixed(2));
}

export async function deleteRequest(actor: UserProfile, requestId: string) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  // Remember who and when, so the activity log can still say what was deleted.
  const details = await getRequestDetails(requestId);
  const deletedMeta: AuditMetadata | null = details
    ? { ...requestAuditSubject(details.request, details.employee.fullName), status: details.request.status }
    : null;

  if (!pool) {
    const requestIndex = memory.requests.findIndex((request) => request.id === requestId);
    if (requestIndex === -1) return;

    const [request] = memory.requests.splice(requestIndex, 1);
    if (isExtraHours(request.requestType) && request.status === "Approved") {
      for (const year of new Set(request.makeupEntries.map((entry) => yearOf(entry.date)))) {
        if (memoryRemainingPto(request.employeeId, year) < 0) {
          memory.requests.splice(requestIndex, 0, request);
          throw new Error(earnedPtoInUseMessage(year));
        }
      }
    }
    if (request.requestType === "PTO" && request.status === "Approved") {
      for (const year of memoryPtoHoursByYear(request).keys()) recalculateMemoryPtoBalance(request.employeeId, year);
    }

    await audit(actor.email, "admin.request_deleted", "time_off_request", requestId, deletedMeta);
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    const request = await client.query("select * from time_off_requests where id = $1 for update", [requestId]);
    const deletedRequest = request.rows[0];
    if (!deletedRequest) {
      await client.query("commit");
      return;
    }

    const affectedYears = deletedRequest.request_type === "PTO" && deletedRequest.status === "Approved"
      ? (await ptoHoursByYear(client, requestId)).map(({ year }) => year)
      : [];

    const earnedYears = isExtraHours(deletedRequest.request_type) && deletedRequest.status === "Approved"
      ? [...new Set((details?.request.makeupEntries ?? []).map((entry) => yearOf(entry.date)))]
      : [];

    await client.query("delete from time_off_requests where id = $1", [requestId]);

    for (const year of affectedYears) {
      await recalculatePtoUsed(client, deletedRequest.employee_id, year);
    }
    for (const year of earnedYears) await assertPtoNotOverdrawn(client, deletedRequest.employee_id, year);

    await client.query("commit");
    await audit(actor.email, "admin.request_deleted", "time_off_request", requestId, deletedMeta);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// Worked / Not worked can only be recorded once the shift is over in Pacific time.
function assertShiftEnded(date: string, endTime: string, status: MakeupStatus, now: Date) {
  if (status === "Pending" || shiftHasEnded(date, endTime, now)) return;
  throw new Error(
    `That shift hasn't ended yet. You can mark it after ${formatTime12Hour(endTime)} PT on ${formatWeekdayDateLabel(date)}.`
  );
}

// `now` is only overridden by tests.
export async function verifyMakeup(actor: UserProfile, entryId: string, status: MakeupStatus, now = new Date()) {
  if (!isAdmin(actor)) throw new Error("Admin access required.");
  if (!pool) {
    if (!memory.requests.some((request) => request.makeupEntries.some((item) => item.id === entryId))) {
      throw new Error("That shift no longer exists.");
    }
    for (const request of memory.requests) {
      const entry = request.makeupEntries.find((item) => item.id === entryId);
      if (entry) {
        if (request.employeeId === actor.id) throw new Error("You cannot confirm your own shifts.");
        assertShiftEnded(entry.date, entry.endTime, status, now);
        const previous = entry.verificationStatus;
        entry.verificationStatus = status;
        if (isExtraHours(request.requestType) && request.status === "Approved" && previous === "Worked" && status !== "Worked"
          && memoryRemainingPto(request.employeeId, yearOf(entry.date)) < 0) {
          entry.verificationStatus = previous;
          throw new Error(earnedPtoInUseMessage(yearOf(entry.date)));
        }
        entry.verifiedBy = actor.email;
        entry.verifiedAt = new Date().toISOString();
      }
    }
    await audit(actor.email, `admin.makeup_${status.toLowerCase().replace(" ", "_")}`, "makeup_plan_entry", entryId);
    return;
  }
  const owner = await pool.query(
    `select r.employee_id, r.request_type, r.status, e.makeup_date, e.end_time, e.verification_status
     from makeup_plan_entries e
     join time_off_requests r on r.id = e.request_id
     where e.id = $1`,
    [entryId]
  );
  if (!owner.rows[0]) throw new Error("That shift no longer exists.");
  if (owner.rows[0].employee_id === actor.id) {
    throw new Error("You cannot confirm your own shifts.");
  }
  assertShiftEnded(formatDateValue(owner.rows[0].makeup_date), String(owner.rows[0].end_time).slice(0, 5), status, now);
  const makeupDate = formatDateValue(owner.rows[0].makeup_date);
  const takesEarnedPtoAway = isExtraHours(owner.rows[0].request_type) && owner.rows[0].status === "Approved"
    && owner.rows[0].verification_status === "Worked" && status !== "Worked";
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "update makeup_plan_entries set verification_status = $1, verified_by = $2, verified_at = now() where id = $3",
      [status, actor.email, entryId]
    );
    if (takesEarnedPtoAway) await assertPtoNotOverdrawn(client, owner.rows[0].employee_id, yearOf(makeupDate));
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  await audit(actor.email, `admin.makeup_${status.toLowerCase().replace(" ", "_")}`, "makeup_plan_entry", entryId);
}

// ---- Moving requests made under the old rules onto the 2027 PTO policy ----
// A day off from January 1, 2027 that was agreed with make-up hours becomes a PTO day, and its
// make-up shifts become an extra-hours request that earns PTO. See policy-conversion.ts for how
// each one is worked out; requests that can't be paid for are left alone and reported.

async function loadLegacyRequests(db: Queryable): Promise<LegacyRequest[]> {
  const requests = await db.query(
    `select r.id, r.employee_id, p.full_name, r.request_type, r.status,
            to_char(r.submitted_at at time zone 'America/Los_Angeles', 'YYYY-MM-DD') as submitted_date,
            to_char(s.request_date, 'YYYY-MM-DD') as request_date, s.requested_hours::float as hours
     from time_off_requests r
     join time_off_request_segments s on s.request_id = r.id
     join user_profiles p on p.id = r.employee_id
     where r.request_type in ('Additional Time Off', 'Emergency/Exception')
       and r.status in ('Pending', 'Approved') and s.request_date >= $1::date
     order by s.request_date`,
    [NEW_POLICY_START]
  );
  const ids = requests.rows.map((row) => row.id);
  if (new Set(ids).size !== ids.length) throw new Error("A request has more than one day off; convert it by hand.");
  const shifts = await db.query(
    `select id, request_id, to_char(makeup_date, 'YYYY-MM-DD') as makeup_date, planned_hours::float as hours, verification_status
     from makeup_plan_entries where request_id = any($1::uuid[]) order by makeup_date, start_time`,
    [ids]
  );
  return requests.rows.map((row) => ({
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.full_name,
    requestType: row.request_type,
    status: row.status,
    submittedDate: row.submitted_date,
    date: row.request_date,
    hours: Number(row.hours),
    shifts: shifts.rows
      .filter((shift) => shift.request_id === row.id)
      .map((shift) => ({ id: shift.id, date: shift.makeup_date, hours: Number(shift.hours), status: shift.verification_status })),
  }));
}

// What each person has left per year, read without creating anything. A year with no balance row
// yet starts from the person's latest allowance, as it will when the row is made.
async function remainingLookup(db: Queryable, employeeIds: string[]) {
  const result = await db.query(
    `select b.employee_id, b.calendar_year, b.annual_allowance_hours::float as allowance,
            (b.annual_allowance_hours + ${EARNED_HOURS_SQL} - b.used_hours)::float as remaining
     from pto_balances b where b.employee_id = any($1::uuid[])`,
    [employeeIds]
  );
  return (employeeId: string, year: number) => {
    const own = result.rows.filter((row) => row.employee_id === employeeId);
    const exact = own.find((row) => Number(row.calendar_year) === year);
    if (exact) return roundHours(Number(exact.remaining));
    const earlier = own.filter((row) => Number(row.calendar_year) < year).sort((a, b) => Number(b.calendar_year) - Number(a.calendar_year))[0];
    return earlier ? Number(earlier.allowance) : PTO_ALLOWANCE_HOURS;
  };
}

async function buildConversionPlan(db: Queryable) {
  const requests = await loadLegacyRequests(db);
  const remaining = await remainingLookup(db, [...new Set(requests.map((request) => request.employeeId))]);
  return planConversion(requests, remaining);
}

// The report: what would happen to each request. Reads only; the transaction can't write.
export async function planLegacyConversion(): Promise<ConversionPlan[]> {
  if (!pool) throw new Error("Set DATABASE_URL to read the requests.");
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");
    return await buildConversionPlan(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

// Converts every request the plan marks "ready", all together or not at all. Short ones are
// returned untouched so the policy owner can decide.
export async function applyLegacyConversion(actorEmail: string): Promise<ConversionPlan[]> {
  if (!pool) throw new Error("Set DATABASE_URL to convert the requests.");
  const client = await pool.connect();
  let plans: ConversionPlan[];
  try {
    await client.query("begin");
    await client.query(
      `select id from time_off_requests
       where request_type in ('Additional Time Off', 'Emergency/Exception') and status in ('Pending', 'Approved')
       for update`
    );
    plans = await buildConversionPlan(client);
    for (const plan of plans) {
      if (plan.outcome !== "ready") continue;
      const { request } = plan;
      if (request.shifts.length) {
        const extra = await client.query(
          `insert into time_off_requests
             (employee_id, request_type, reason, total_requested_hours, total_makeup_hours, is_late_notice,
              requires_makeup_plan, status, approver_email, approved_at, submitted_at)
           select employee_id, 'Extra Hours', $2, 0, total_makeup_hours, false, true, status, approver_email, approved_at, submitted_at
           from time_off_requests where id = $1
           returning id`,
          [request.id, `Bankable PTO hours for the time off on ${request.date}.`]
        );
        await client.query("update makeup_plan_entries set request_id = $2 where request_id = $1", [request.id, extra.rows[0].id]);
      }
      await client.query(
        `update time_off_requests
         set request_type = 'PTO', total_makeup_hours = 0, requires_makeup_plan = false, prior_year_hours = $2, edited_at = now()
         where id = $1`,
        [request.id, plan.priorYearHours]
      );
      const year = yearOf(request.date);
      await ensureBalanceRow(client, request.employeeId, year);
      if (plan.priorYearHours) await ensureBalanceRow(client, request.employeeId, year - 1);
      for (const shiftYear of new Set(request.shifts.map((shift) => yearOf(shift.date)))) {
        await ensureBalanceRow(client, request.employeeId, shiftYear);
      }
      // Also recalculates the year before, where last year's hours were taken from.
      if (request.status === "Approved") await recalculatePtoUsed(client, request.employeeId, year);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  for (const plan of plans) {
    if (plan.outcome !== "ready") continue;
    await audit(actorEmail, "admin.request_converted", "time_off_request", plan.request.id, {
      employee: plan.request.employeeName, date: plan.request.date, hours: plan.request.hours,
      priorYearHours: plan.priorYearHours, extraHours: roundHours(plan.earnedNow + plan.earnedLater),
    });
  }
  return plans;
}
