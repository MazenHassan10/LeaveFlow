"use client";

import Link from "next/link";
import { cancelRequestAction } from "@/app/actions";
import type { TimeOffRequest } from "@/src/lib/app-data";
import {
  formatTimeRange12Hour,
  formatTimestampInLosAngeles,
  formatWeekdayDateLabel
} from "@/src/lib/app-time";
import { isExtraHours, priorYearSplitLabel, requestTypeLabel, shiftKindLabel } from "@/src/lib/pto";
import { ActionForm } from "./action-form";
import { LocalTimeRange } from "./local-time";
import { PendingSubmitButton } from "./pending-submit-button";
import { StatusBadge } from "./status-badge";

function ScheduleRow({ date, startTime, endTime, hours, badge }: {
  date: string;
  startTime: string;
  endTime: string;
  hours: number;
  badge?: string;
}) {
  return (
    <li className="schedule-row">
      <div>
        <strong>{formatWeekdayDateLabel(date)}</strong>
        <span>{formatTimeRange12Hour(startTime, endTime)} PT · {hours}h</span>
        <LocalTimeRange date={date} startTime={startTime} endTime={endTime} />
      </div>
      {badge ? <StatusBadge value={badge} /> : null}
    </li>
  );
}

function decisionLine(request: TimeOffRequest) {
  if (request.status === "Approved" && request.approvedAt) {
    return `Approved${request.approverEmail ? ` by ${request.approverEmail}` : ""} on ${formatTimestampInLosAngeles(request.approvedAt)}`;
  }
  if (request.status === "Rejected" && request.approvedAt) {
    return `Rejected${request.approverEmail ? ` by ${request.approverEmail}` : ""} on ${formatTimestampInLosAngeles(request.approvedAt)}`;
  }
  if (request.status === "Cancelled") {
    return `Cancelled by you${request.cancelledAt ? ` on ${formatTimestampInLosAngeles(request.cancelledAt)}` : ""}`;
  }
  return `Submitted ${formatTimestampInLosAngeles(request.submittedAt)}${request.editedAt ? ` · edited ${formatTimestampInLosAngeles(request.editedAt)}` : ""}`;
}

export function RequestCard({ request }: { request: TimeOffRequest }) {
  const isPending = request.status === "Pending";
  // Make-up verification only means something once the request is approved.
  const showVerification = request.status === "Approved";
  const extra = isExtraHours(request.requestType);
  const earned = request.makeupEntries
    .filter((entry) => entry.verificationStatus === "Worked")
    .reduce((total, entry) => total + entry.plannedHours, 0);

  return (
    <article className="request-card employee-request-card">
      <header className="employee-request-head">
        <div>
          <strong>{requestTypeLabel(request.requestType)}</strong>
          {extra ? (
            <span>
              {request.totalMakeupHours}h planned
              {showVerification ? ` · ${Number(earned.toFixed(2))}h added to PTO` : ""}
            </span>
          ) : (
            <span>
              {request.totalRequestedHours}h time off{request.totalMakeupHours ? ` · ${request.totalMakeupHours}h scheduled` : ""}
              {priorYearSplitLabel(request) ? ` · ${priorYearSplitLabel(request)}` : ""}
            </span>
          )}
        </div>
        <StatusBadge value={request.status} />
      </header>

      {request.segments.length ? (
      <section aria-label="Time off">
        <p className="schedule-label">Time off</p>
        <ul className="schedule-list">
          {request.segments.map((segment) => (
            <ScheduleRow
              key={segment.id}
              date={segment.date}
              startTime={segment.startTime}
              endTime={segment.endTime}
              hours={segment.requestedHours}
            />
          ))}
        </ul>
      </section>
      ) : null}

      {request.makeupEntries.length ? (
        <section aria-label={shiftKindLabel(request.requestType)}>
          <p className="schedule-label">{shiftKindLabel(request.requestType)}</p>
          <ul className="schedule-list">
            {request.makeupEntries.map((entry) => (
              <ScheduleRow
                key={entry.id}
                date={entry.date}
                startTime={entry.startTime}
                endTime={entry.endTime}
                hours={entry.plannedHours}
                badge={showVerification ? entry.verificationStatus : undefined}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {request.reason ? <p className="request-reason">{request.reason}</p> : null}
      {request.workNote ? <p className="request-reason">Working on: {request.workNote}</p> : null}
      {request.isLateNotice ? <p className="notice warning">Late notice: under 14 calendar days.</p> : null}
      <small className="request-decision">{decisionLine(request)}</small>
      {request.approverComment ? <p className="decision-note"><strong>Note from your admin:</strong> {request.approverComment}</p> : null}

      {isPending ? (
        <div className="actions">
          <Link className="btn-ghost compact" href={`/employee?edit=${request.id}#request-form`} scroll>
            Edit
          </Link>
          <ActionForm
            action={cancelRequestAction}
            confirmMessage="Cancel this request? Admins will be notified. You can submit a new one any time."
          >
            <input type="hidden" name="requestId" value={request.id} />
            <PendingSubmitButton className="secondary compact" pendingLabel="Cancelling...">Cancel request</PendingSubmitButton>
          </ActionForm>
        </div>
      ) : null}
    </article>
  );
}
