"use client";

import { useState } from "react";
import { bulkDecideAction } from "@/app/actions";
import type { AppSnapshot, TimeOffRequest } from "@/src/lib/app-data";
import { PTO_ALLOWANCE_HOURS, isExtraHours, priorYearSplitLabel } from "@/src/lib/pto";
import { plannedExtraHours } from "@/src/lib/employee-schedule";
import { groupByPersonAndReason, requestMatches, type AdminFilters } from "@/src/lib/admin-workspace";
import { addCivilDays, shiftHasEnded, formatTimeRange12Hour, formatTimestampInLosAngeles, formatWeekdayDateLabel } from "@/src/lib/app-time";
import { RECENT_WINDOW_DAYS, requestEventDates } from "@/src/lib/approval-groups";
import { ActionForm } from "./action-form";
import { AdminRequestCard } from "./admin-request-card";
import { IconEdit } from "./icons";
import { RequestForm } from "./request-form";
import { DecisionControls } from "./decision-controls";
import { DeleteRequestForm } from "./delete-request-form";
import { PendingSubmitButton } from "./pending-submit-button";
import { StatusBadge } from "./status-badge";

export type RequestView = "Pending" | "Approved" | "Rejected" | "Cancelled";
const VIEWS: RequestView[] = ["Pending", "Approved", "Rejected", "Cancelled"];

type AdminRequestsTabProps = {
  snapshot: AppSnapshot;
  filters: AdminFilters;
  viewerId?: string;
  today: string;
  now: string; // Pacific "YYYY-MM-DD HH:MM": make-up shifts can be marked once they have ended
  view: RequestView;
  onViewChange: (view: RequestView) => void;
};

// PTO the employee has left this year. An approved PTO request being edited gets its own hours back.
function ptoRemainingFor(snapshot: AppSnapshot, request: TimeOffRequest) {
  const remaining = snapshot.balances[request.employeeId]?.remainingHours ?? PTO_ALLOWANCE_HOURS;
  const own = request.status === "Approved" && request.requestType === "PTO" ? request.totalRequestedHours : 0;
  return Number((remaining + own).toFixed(2));
}

export function AdminRequestsTab({ snapshot, filters, viewerId, today, now, view, onViewChange }: AdminRequestsTabProps) {
  const [showOlder, setShowOlder] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const byId = new Map(snapshot.profiles.map((profile) => [profile.id, profile]));
  const matching = snapshot.requests.filter((request) => requestMatches(request, filters, byId.get(request.employeeId)));
  const countFor = (status: RequestView) => matching.filter((request) => request.status === status).length;

  const pending = matching.filter((request) => request.status === "Pending");
  const selectableIds = new Set(pending.filter((request) => request.employeeId !== viewerId).map((request) => request.id));
  // Drop selections that are no longer pending (decided elsewhere, or filtered out).
  const activeSelection = [...selected].filter((id) => selectableIds.has(id));

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const recentFrom = addCivilDays(today, -RECENT_WINDOW_DAYS);
  const decided = matching
    .filter((request) => request.status === view)
    .filter((request) => showOlder || requestEventDates(request).some((date) => date >= recentFrom));
  const hiddenOlder = countFor(view) - decided.length;

  return (
    <div className="requests-tab">
      <div className="segmented" role="group" aria-label="Request status">
        {VIEWS.map((status) => (
          <button key={status} type="button" aria-pressed={view === status} className="segment" onClick={() => onViewChange(status)}>
            {status} <span className="segment-count">{countFor(status)}</span>
          </button>
        ))}
      </div>

      {view === "Pending" ? (
        pending.length ? (
          <>
            {groupByPersonAndReason(pending, snapshot.profiles).map((group) => {
              const groupIds = group.requests.map((request) => request.id).filter((id) => selectableIds.has(id));
              const allChecked = groupIds.length > 0 && groupIds.every((id) => activeSelection.includes(id));
              const name = group.employee?.fullName ?? "Unknown employee";
              return (
                <section className="request-group" key={group.key} aria-label={`${name}: ${group.reason || "no reason"}`}>
                  <header className="request-group-head">
                    {/* A single request is selected from its own row; the group box is for 2+. */}
                    {groupIds.length > 1 ? (
                      <label className="check-hit">
                        <input
                          type="checkbox"
                          checked={allChecked}
                          aria-label={`Select all of ${name}'s requests`}
                          onChange={(event) => toggle(groupIds, event.target.checked)}
                        />
                      </label>
                    ) : <span />}
                    <div className="request-group-title">
                      <strong>{name}</strong>
                      <span>
                        {group.reason ? `${group.reason} · ` : ""}
                        {group.requests.length} request{group.requests.length === 1 ? "" : "s"}
                        {group.offHours ? ` · ${group.offHours}h time off` : ""}
                        {group.makeupHours ? ` · ${group.makeupHours}h scheduled` : ""}
                        {group.extraHours ? ` · ${group.extraHours}h Bankable PTO` : ""}
                      </span>
                    </div>
                    {groupIds.length > 1 ? (
                      <ActionForm action={bulkDecideAction} className="request-group-approve">
                        {groupIds.map((id) => <input key={id} type="hidden" name="requestId" value={id} />)}
                        <input type="hidden" name="status" value="Approved" />
                        <PendingSubmitButton className="compact" pendingLabel="Approving...">Approve all {groupIds.length}</PendingSubmitButton>
                      </ActionForm>
                    ) : null}
                  </header>
                  {group.requests.map((request) => (
                    <PendingRow
                      key={request.id}
                      request={request}
                      isOwn={request.employeeId === viewerId}
                      ptoRemaining={ptoRemainingFor(snapshot, request)}
                      plannedExtraHours={plannedExtraHours(snapshot.requests, request.employeeId, Number(today.slice(0, 4)))}
                      checked={activeSelection.includes(request.id)}
                      onCheck={(on) => toggle([request.id], on)}
                    />
                  ))}
                </section>
              );
            })}
            {activeSelection.length ? (
              <BulkDecisionBar ids={activeSelection} onDone={() => setSelected(new Set())} onClear={() => setSelected(new Set())} />
            ) : null}
          </>
        ) : (
          <p className="empty">No requests are waiting for a decision{filters.employeeId !== "all" || filters.month !== "any" || filters.query ? " for these filters" : ""}.</p>
        )
      ) : (
        <>
          <div className="requests-tab-toolbar">
            <label className="checkbox-label">
              <input type="checkbox" checked={showOlder} onChange={(event) => setShowOlder(event.target.checked)} />
              Include older {view.toLowerCase()} requests
            </label>
            {!showOlder && hiddenOlder > 0 ? <small>{hiddenOlder} older hidden · showing the last {RECENT_WINDOW_DAYS} days and upcoming</small> : null}
          </div>
          {decided.length ? (
            <div className="stack">
              {decided.map((request) => (
                <AdminRequestCard key={request.id} request={request} profiles={snapshot.profiles} viewerId={viewerId} now={now} ptoRemaining={ptoRemainingFor(snapshot, request)} />
              ))}
            </div>
          ) : (
            <p className="empty">No {view.toLowerCase()} requests {showOlder ? "match these filters" : "in the last 30 days or coming up"}.</p>
          )}
        </>
      )}
    </div>
  );
}

function PendingRow({ request, isOwn, checked, onCheck, ptoRemaining, plannedExtraHours: planned }: {
  plannedExtraHours: number;
  request: TimeOffRequest;
  isOwn: boolean;
  checked: boolean;
  onCheck: (on: boolean) => void;
  ptoRemaining: number;
}) {
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const firstMakeup = request.makeupEntries[0];
  const extra = isExtraHours(request.requestType);
  // Extra-hours requests have no time off, so their shifts are the headline.
  const headline = extra ? request.makeupEntries.map((entry) => ({ ...entry, hours: entry.plannedHours })) : request.segments.map((segment) => ({ ...segment, hours: segment.requestedHours }));

  if (editing) {
    return (
      <div className="pending-row-edit">
        <RequestForm
          mode="admin"
          editRequest={request}
          ptoRemaining={ptoRemaining}
          plannedExtraHours={planned}
          onCancel={() => setEditing(false)}
          onDone={(message) => { setEditing(false); setNotice(message); }}
        />
      </div>
    );
  }

  return (
    <div className="pending-row">
      {notice ? <p className="notice success pending-row-notice" role="status">{notice}</p> : null}
      {isOwn ? <span /> : (
        <label className="check-hit">
          <input type="checkbox" checked={checked} aria-label={`Select request for ${headline.map((s) => formatWeekdayDateLabel(s.date)).join(", ")}`} onChange={(event) => onCheck(event.target.checked)} />
        </label>
      )}
      <div className="pending-row-main">
        <div className="pending-row-when">
          {headline.map((block) => (
            <span key={block.id}>
              <strong>{formatWeekdayDateLabel(block.date)}</strong> · {formatTimeRange12Hour(block.startTime, block.endTime)} PT · {block.hours}h
              {extra ? (shiftHasEnded(block.date, block.endTime) ? " · Shift ended. Hours are credited upon approval." : " · Upcoming shift. Confirm once completed.") : ""}
            </span>
          ))}
          <span className="pill-row">
            <StatusBadge value={request.requestType === "PTO" ? "PTO" : extra ? "Bankable PTO" : request.requestType === "Emergency/Exception" ? "Emergency" : "Additional"} />
            {request.isLateNotice ? <StatusBadge value="Late notice" /> : null}
            {request.editedAt ? <StatusBadge value="Updated" /> : null}
          </span>
        </div>
        {priorYearSplitLabel(request) ? <small>Charged: {priorYearSplitLabel(request)}</small> : null}
        {request.workNote ? <small>Working on: {request.workNote}</small> : null}
        {extra ? (
          <small>Adds {request.totalMakeupHours}h of PTO. Shifts that have ended are marked as Worked upon approval.</small>
        ) : firstMakeup ? (
          <small>
            Scheduled hours: {formatWeekdayDateLabel(firstMakeup.date)} {formatTimeRange12Hour(firstMakeup.startTime, firstMakeup.endTime)}
            {request.makeupEntries.length > 1 ? ` + ${request.makeupEntries.length - 1} more` : ""} · {request.totalMakeupHours}h total
          </small>
        ) : null}
        <details className="pending-row-details">
          <summary>Details</summary>
          {request.makeupEntries.length && !extra ? (
            <ul className="schedule-list">
              {request.makeupEntries.map((entry) => (
                <li className="schedule-row" key={entry.id}>
                  <div>
                    <strong>{formatWeekdayDateLabel(entry.date)}</strong>
                    <span>{formatTimeRange12Hour(entry.startTime, entry.endTime)} PT · {entry.plannedHours}h scheduled</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <small className="request-decision">
            Submitted {formatTimestampInLosAngeles(request.submittedAt)}
            {request.editedAt ? ` · edited ${formatTimestampInLosAngeles(request.editedAt)}` : ""}
          </small>
          <div className="pending-row-tools">
            <button type="button" className="btn-ghost compact" onClick={() => { setNotice(""); setEditing(true); }}>
              <IconEdit />
              Edit
            </button>
            <DeleteRequestForm requestId={request.id} />
          </div>
        </details>
      </div>
      <div className="pending-row-actions">
        {isOwn ? <small className="form-hint">Your request · another admin decides</small> : <DecisionControls requestId={request.id} />}
      </div>
    </div>
  );
}

function BulkDecisionBar({ ids, onDone, onClear }: { ids: string[]; onDone: () => void; onClear: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const hidden = ids.map((id) => <input key={id} type="hidden" name="requestId" value={id} />);

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk actions">
      <span className="bulk-bar-count">{ids.length} selected</span>
      {rejecting ? (
        <ActionForm action={bulkDecideAction} className="bulk-bar-reject" onDone={onDone}>
          {hidden}
          <input type="hidden" name="status" value="Rejected" />
          <label>
            Reason for rejecting (sent to each employee)
            <textarea name="note" required maxLength={500} rows={2} autoFocus placeholder="We're short-staffed that week. Could you move it to the following week?" />
          </label>
          <div className="decision-buttons">
            <PendingSubmitButton className="btn-danger" pendingLabel="Rejecting...">Reject {ids.length}</PendingSubmitButton>
            <button type="button" className="btn-ghost compact" onClick={() => setRejecting(false)}>Back</button>
          </div>
        </ActionForm>
      ) : (
        <div className="decision-buttons">
          <ActionForm action={bulkDecideAction} onDone={onDone}>
            {hidden}
            <input type="hidden" name="status" value="Approved" />
            <PendingSubmitButton pendingLabel="Approving...">Approve {ids.length}</PendingSubmitButton>
          </ActionForm>
          <button type="button" className="secondary" onClick={() => setRejecting(true)}>Reject {ids.length}</button>
          <button type="button" className="btn-ghost compact" onClick={onClear}>Clear</button>
        </div>
      )}
    </div>
  );
}

