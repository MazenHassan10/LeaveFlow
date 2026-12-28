"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { adminUpdateRequestAction, submitTimeOffRequest, updateTimeOffRequest, type SubmitRequestState } from "@/app/actions";
import type { TimeOffRequest } from "@/src/lib/app-data";
import { losAngelesDate } from "@/src/lib/app-time";
import { calculateHours, canUsePriorYear, isExtraHours, isLegacyRequestType, NEW_POLICY_START } from "@/src/lib/pto";
import { SHIFT_PRESETS, shiftPresetFor, type ShiftPresetValue } from "@/src/lib/shift-presets";
import { DatePickerInput } from "./date-picker-input";
import { DropdownField } from "./dropdown-field";
import { LocalTimeRange } from "./local-time";
import { IconPlus, IconX } from "./icons";
import { PendingSubmitButton } from "./pending-submit-button";
import { TimeSelect } from "./time-select";

type MakeupRow = {
  id: number;
  date: string;
  preset: ShiftPresetValue;
  startTime: string;
  endTime: string;
};

type TimeSelection = {
  preset: ShiftPresetValue;
  startTime: string;
  endTime: string;
};

const BANKABLE_DEFAULT_PRESET: ShiftPresetValue = "before-work";

const initialState: SubmitRequestState = {
  status: "idle",
  message: ""
};

// The old make-up types can only be picked for 2026 dates, so they disappear once 2026 is over
// (an existing request of that type keeps it while being edited).
function requestTypeOptionsFor(today: string, currentType?: string) {
  const options = [
    { value: "PTO", label: "PTO" },
    { value: "Extra Hours", label: "Bankable PTO (work hours to earn PTO)" },
  ];
  for (const legacy of ["Additional Time Off", "Emergency/Exception"]) {
    if (today < NEW_POLICY_START) options.push({ value: legacy, label: `${legacy} (2026 dates only)` });
    else if (currentType === legacy) options.push({ value: legacy, label: legacy });
  }
  return options;
}

const bankablePresetOptions = SHIFT_PRESETS.map((preset) => ({
  value: preset.value,
  label: `${preset.label}${preset.hours ? ` (${preset.hours}h)` : ""}`,
}));
const shiftPresetOptions = bankablePresetOptions.filter((option) => option.value !== BANKABLE_DEFAULT_PRESET);

// A new Bankable PTO row starts on 7:00 to 9:00 AM; the old request types start empty.
function newShiftTimes(requestType: string): TimeSelection {
  const preset = shiftPresetFor(isExtraHours(requestType) ? BANKABLE_DEFAULT_PRESET : "custom");
  return { preset: preset.value, startTime: preset.startTime, endTime: preset.endTime };
}

function presetForTimes(startTime: string, endTime: string): ShiftPresetValue {
  return SHIFT_PRESETS.find((preset) => preset.value !== "custom" && preset.startTime === startTime && preset.endTime === endTime)?.value ?? "custom";
}

function initialMakeupRows(request?: TimeOffRequest | null): MakeupRow[] {
  if (!request?.makeupEntries.length) return [{ id: 1, date: "", preset: "custom", startTime: "", endTime: "" }];
  return request.makeupEntries.map((entry, index) => ({
    id: index + 1,
    date: entry.date,
    preset: presetForTimes(entry.startTime, entry.endTime),
    startTime: entry.startTime,
    endTime: entry.endTime
  }));
}

function roundHours(value: number) {
  return Number(value.toFixed(2));
}

function LocalTimeHint({ date, startTime, endTime }: { date: string; startTime: string; endTime: string }) {
  return <LocalTimeRange as="p" className="form-hint tz-hint" prefix="= " date={date} startTime={startTime} endTime={endTime} />;
}

type RequestFormProps = {
  // Remaining PTO for the current year, used to warn before submitting.
  ptoRemaining: number;
  // Extra hours asked for this year that are not marked worked yet.
  plannedExtraHours?: number;
  // When set, the form edits this pending request instead of creating a new one.
  editRequest?: TimeOffRequest | null;
  // "admin": an Admin or Manager fixing someone's pending or approved request from the dashboard.
  mode?: "employee" | "admin";
  onCancel?: () => void;
  onDone?: (message: string) => void;
};

// Adapts the admin action's { done | error } result to this form's state shape.
async function adminSave(_previousState: SubmitRequestState, formData: FormData): Promise<SubmitRequestState> {
  const result = await adminUpdateRequestAction({ status: "idle", message: "" }, formData);
  return result.status === "done" ? { status: "updated", message: result.message } : { status: "error", message: result.message };
}

export function RequestForm({ ptoRemaining, plannedExtraHours = 0, editRequest, mode = "employee", onCancel, onDone }: RequestFormProps) {
  const isAdmin = mode === "admin" && Boolean(editRequest);
  const router = useRouter();
  const editSegment = editRequest?.segments[0];
  const [requestType, setRequestType] = useState<string>(editRequest?.requestType ?? "PTO");
  const [segmentDate, setSegmentDate] = useState(editSegment?.date ?? "");
  const [timeOff, setTimeOff] = useState<TimeSelection>(editSegment
    ? { preset: presetForTimes(editSegment.startTime, editSegment.endTime), startTime: editSegment.startTime, endTime: editSegment.endTime }
    : { preset: "custom", startTime: "", endTime: "" });
  const [makeupRows, setMakeupRows] = useState<MakeupRow[]>(() => initialMakeupRows(editRequest));
  // January days off can use last year's leftover hours first. On by default: those hours expire otherwise.
  const [usePriorYear, setUsePriorYear] = useState(editRequest ? (editRequest.priorYearHours ?? 0) > 0 : true);
  const [state, formAction] = useActionState(isAdmin ? adminSave : editRequest ? updateTimeOffRequest : submitTimeOffRequest, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const previousRowCount = useRef(makeupRows.length);

  const requestedHours = calculateHours(timeOff.startTime, timeOff.endTime);
  const makeupHours = roundHours(makeupRows.reduce((total, row) => total + calculateHours(row.startTime, row.endTime), 0));
  const earnsPto = isExtraHours(requestType);
  const needsMakeup = isLegacyRequestType(requestType);
  const hasShiftRows = earnsPto || needsMakeup;
  const makeupCovered = makeupHours >= requestedHours && makeupHours > 0;
  const today = losAngelesDate();
  const balanceYear = Number(today.slice(0, 4));
  const dateYear = segmentDate ? Number(segmentDate.slice(0, 4)) : balanceYear;
  // The balance we know is this year's, so the warning only applies to days off taken this year.
  const exceedsPto = requestType === "PTO" && dateYear === balanceYear && requestedHours > ptoRemaining;
  const submittedDate = editRequest ? losAngelesDate(new Date(editRequest.submittedAt)) : today;
  const priorYearOffered = requestType === "PTO" && Boolean(segmentDate) && canUsePriorYear(segmentDate, submittedDate);
  // Last year's balance is only known while that year is still running.
  const priorKnown = priorYearOffered && dateYear - 1 === balanceYear;
  const priorOwn = editRequest?.status === "Approved" && editRequest.requestType === "PTO" ? editRequest.priorYearHours ?? 0 : 0;
  const priorAvailable = roundHours(Math.max(ptoRemaining + plannedExtraHours + priorOwn, 0));
  const fromPrior = roundHours(Math.min(requestedHours, priorAvailable));
  const requestTypeOptions = requestTypeOptionsFor(today, editRequest?.requestType);
  // Only an admin fixing an existing old-type request may keep it on a 2027 date.
  const legacyTooLate = needsMakeup && segmentDate >= NEW_POLICY_START && !(isAdmin && editRequest?.requestType === requestType);

  useEffect(() => {
    if (state.status !== "updated") return;
    if (isAdmin) {
      router.refresh();
      onDone?.(state.message);
    } else {
      router.replace("/employee?updated=1");
    }
    // onDone is intentionally not a dependency: it should run once per result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, router, isAdmin]);

  function addMakeupRow() {
    setMakeupRows((rows) => [
      ...rows,
      { id: Math.max(...rows.map((row) => row.id)) + 1, date: "", ...newShiftTimes(requestType) }
    ]);
  }

  // Rows nobody has filled in yet follow the type's usual time; anything typed is kept.
  function changeRequestType(next: string) {
    const previousTimes = newShiftTimes(requestType);
    setMakeupRows((rows) => rows.map((row) => !row.date && row.startTime === previousTimes.startTime && row.endTime === previousTimes.endTime
      ? { ...row, ...newShiftTimes(next) }
      : row
    ));
    setRequestType(next);
  }

  function removeMakeupRow(id: number) {
    setMakeupRows((rows) => rows.filter((row) => row.id !== id));
  }

  function applyTimeOffPreset(value: ShiftPresetValue) {
    const preset = shiftPresetFor(value);
    setTimeOff({ preset: preset.value, startTime: preset.startTime, endTime: preset.endTime });
  }

  function applyMakeupPreset(id: number, value: ShiftPresetValue) {
    const preset = shiftPresetFor(value);
    setMakeupRows((rows) => rows.map((row) => row.id === id
      ? { ...row, preset: preset.value, startTime: preset.startTime, endTime: preset.endTime }
      : row
    ));
  }

  useEffect(() => {
    if (makeupRows.length <= previousRowCount.current) {
      previousRowCount.current = makeupRows.length;
      return;
    }

    let cleanup: (() => void) | undefined;
    let active = true;

    import("gsap").then(({ default: gsap }) => {
      if (!active || !formRef.current) return;

      const context = gsap.context(() => {
        const mm = gsap.matchMedia();

        mm.add("(prefers-reduced-motion: no-preference)", () => {
          gsap.from(".makeup-plan-row:last-child", {
            autoAlpha: 0,
            y: -10,
            scale: 0.98,
            duration: 0.28,
            ease: "power2.out",
          });
        });
      }, formRef);

      cleanup = () => context.revert();
    });

    previousRowCount.current = makeupRows.length;
    return () => {
      active = false;
      cleanup?.();
    };
  }, [makeupRows.length]);

  return (
    <form action={formAction} className={isAdmin ? "admin-edit-form" : "panel form-panel"} ref={formRef} id={isAdmin ? undefined : "request-form"}>
      <div className="split">
        {isAdmin ? <h3>Edit request</h3> : <h2>{editRequest ? "Edit request" : "New request"}</h2>}
        {isAdmin
          ? <button type="button" className="btn-ghost compact" onClick={onCancel}>Cancel</button>
          : editRequest ? <Link className="btn-ghost compact" href="/employee">Cancel editing</Link> : null}
      </div>
      {editRequest ? <input type="hidden" name="requestId" value={editRequest.id} /> : null}
      <p className="form-hint">
        All requests are submitted in <strong>Pacific Time (PT)</strong>. The corresponding time in your local time zone is displayed below each entry for your convenience.
      </p>
      {state.status !== "idle" ? (
        <p className={`notice ${state.status === "error" ? "warning" : "success"}`}>{state.message}</p>
      ) : null}
      <label>
        Request type
        <DropdownField
          name="requestType"
          value={requestType}
          options={requestTypeOptions}
          placeholder="Choose request type"
          onChange={changeRequestType}
        />
      </label>
      <label>
        {earnsPto ? "Reason (optional)" : "Reason"}
        <textarea
          name="reason"
          placeholder={earnsPto ? "Briefly explain why you are requesting Bankable PTO hours." : "Briefly describe the reason for your time off."}
          defaultValue={editRequest?.reason ?? ""}
        />
      </label>
      {earnsPto ? (
        <label>
          What {isAdmin ? "they" : "you"}'ll work on (optional)
          <textarea
            name="workNote"
            maxLength={500}
            placeholder="Describe the tasks or projects associated with the Bankable PTO hours, or the time off these hours are intended to cover."
            defaultValue={editRequest?.workNote ?? ""}
          />
        </label>
      ) : null}
      {earnsPto ? (
        <p className="notice info">
          Schedule Bankable PTO hours in advance, or log approved hours that have already been worked. Completed hours
          will be credited to {isAdmin ? "the user's" : "your"} PTO balance upon administrative approval. Upcoming hours will be credited once
          the shift has been completed and confirmed by an administrator. All Bankable PTO is applied to the calendar
          year in which the hours were worked.
        </p>
      ) : (
      <>
      <h3>Time off</h3>
      <div className="field-grid shift-grid">
        <label>
          Date
          <DatePickerInput name="segmentDate" required value={segmentDate} onChange={setSegmentDate} />
        </label>
        <label>
          Shift
          <DropdownField
            value={timeOff.preset}
            options={shiftPresetOptions}
            placeholder="Choose shift"
            onChange={(value) => applyTimeOffPreset(value as ShiftPresetValue)}
          />
        </label>
        <label>
          From
          <TimeSelect
            name="segmentStart"
            required
            disabled={timeOff.preset !== "custom"}
            value={timeOff.startTime}
            onChange={(value) => setTimeOff((current) => ({ ...current, startTime: value }))}
          />
        </label>
        <label>
          To
          <TimeSelect
            name="segmentEnd"
            required
            disabled={timeOff.preset !== "custom"}
            value={timeOff.endTime}
            onChange={(value) => setTimeOff((current) => ({ ...current, endTime: value }))}
          />
        </label>
      </div>
      <LocalTimeHint date={segmentDate} startTime={timeOff.startTime} endTime={timeOff.endTime} />
      </>
      )}
      {legacyTooLate ? (
        <p className="notice warning" role="alert">
          From January 1, 2027 time off is PTO only, so this will be refused. Choose PTO, or request Bankable PTO first to earn more.
        </p>
      ) : null}
      {/* Only admins see the balance and choose which year pays; employees just ask for the time off. */}
      {isAdmin && priorYearOffered ? (
        <>
          <label className="checkbox-label">
            <input type="checkbox" name="usePriorYear" checked={usePriorYear} onChange={(event) => setUsePriorYear(event.target.checked)} />
            Use {isAdmin ? "their" : "my"} {dateYear - 1} hours first for this January time off
          </label>
          {usePriorYear && priorKnown && requestedHours > 0 ? (
            <p className="notice info" aria-live="polite">
              <strong>{fromPrior}h</strong> from {dateYear - 1}
              {requestedHours > fromPrior ? <> and <strong>{roundHours(requestedHours - fromPrior)}h</strong> from {dateYear}</> : null}.
              {" "}{priorAvailable}h {priorAvailable === 1 ? "is" : "are"} available from {dateYear - 1}
              {plannedExtraHours > 0 ? `, counting ${plannedExtraHours}h of Bankable PTO that still have to be worked before this can be approved` : ""}.
            </p>
          ) : null}
          {!usePriorYear ? <p className="form-hint">This will come out of {dateYear} PTO only. Unused {dateYear - 1} hours end on December 31.</p> : null}
        </>
      ) : null}
      {isAdmin && requestType === "PTO" && dateYear === balanceYear ? (
        <p className={`notice ${exceedsPto ? "warning" : "info"}`} role={exceedsPto ? "alert" : undefined}>
          {exceedsPto
            ? `This needs ${requestedHours}h of PTO but ${isAdmin ? "they" : "you"} only have ${ptoRemaining}h remaining, so it will be refused. More PTO is earned by working approved Bankable PTO hours first.`
            : `${isAdmin ? "They have" : "You have"} ${ptoRemaining}h of PTO remaining this year${isAdmin && editRequest?.status === "Approved" && editRequest.requestType === "PTO" ? ", counting this request's own hours" : ""}.`}
        </p>
      ) : null}
      {hasShiftRows ? (
        <>
        <div className="split">
          <h3>{earnsPto ? "Bankable PTO hours" : "Scheduled hours"}</h3>
          <button className="btn-ghost compact" type="button" onClick={addMakeupRow}>
            <IconPlus />
            Add row
          </button>
        </div>
        {earnsPto ? (
          <p className="form-hint">
            Bankable PTO hours are normally scheduled from 7:00 to 9:00 AM Pacific and must be approved by
            Mazen Hassan before {isAdmin ? "they are worked" : "you work them"}.
          </p>
        ) : null}
        <div className="makeup-plan-rows">
          {makeupRows.map((row) => (
            <div className="makeup-plan-row" key={row.id}>
              <div className="field-grid shift-grid">
                <label>
                  Date
                  <DatePickerInput
                    name="makeupDate"
                    value={row.date}
                    onChange={(value) => setMakeupRows((rows) => rows.map((item) => item.id === row.id
                      ? { ...item, date: value }
                      : item
                    ))}
                  />
                </label>
                <label>
                  Shift
                  <DropdownField
                    value={row.preset}
                    options={earnsPto ? bankablePresetOptions : shiftPresetOptions}
                    placeholder="Choose shift"
                    onChange={(value) => applyMakeupPreset(row.id, value as ShiftPresetValue)}
                  />
                </label>
                <label>
                  From
                  <TimeSelect
                    name="makeupStart"
                    range="full-day"
                    disabled={row.preset !== "custom"}
                    value={row.startTime}
                    onChange={(value) => setMakeupRows((rows) => rows.map((item) => item.id === row.id
                      ? { ...item, startTime: value }
                      : item
                    ))}
                  />
                </label>
                <label>
                  To
                  <TimeSelect
                    name="makeupEnd"
                    range="full-day"
                    disabled={row.preset !== "custom"}
                    value={row.endTime}
                    onChange={(value) => setMakeupRows((rows) => rows.map((item) => item.id === row.id
                      ? { ...item, endTime: value }
                      : item
                    ))}
                  />
                </label>
                <LocalTimeHint date={row.date} startTime={row.startTime} endTime={row.endTime} />
              </div>
              {makeupRows.length > 1 ? (
                <button
                  aria-label={earnsPto ? "Remove Bankable PTO row" : "Remove scheduled hours row"}
                  className="btn-ghost compact icon-only"
                  type="button"
                  onClick={() => removeMakeupRow(row.id)}
                >
                  <IconX />
                </button>
              ) : null}
            </div>
          ))}
        </div>
        </>
      ) : null}
      {earnsPto && makeupHours > 0 ? (
        <p className="notice success" aria-live="polite">
          <span>Adds <strong>{makeupHours}h</strong> of PTO once approved and worked.</span>
        </p>
      ) : null}
      {needsMakeup && requestedHours > 0 ? (
        <p className={`notice ${makeupCovered ? "success" : "warning"}`} aria-live="polite">
          Scheduled: <strong>{makeupHours}h</strong> of <strong>{requestedHours}h</strong> needed
          {makeupCovered ? " ✓" : ` (add ${roundHours(requestedHours - makeupHours)}h more)`}
        </p>
      ) : null}
      {isAdmin ? (
        <label>
          Note for the email (optional)
          <textarea name="note" maxLength={500} rows={2} placeholder="Fixed the date to match what we agreed on the phone." />
        </label>
      ) : null}
      <PendingSubmitButton pendingLabel={editRequest ? "Saving..." : "Submitting..."}>
        {editRequest ? "Save changes" : "Submit request"}
      </PendingSubmitButton>
    </form>
  );
}
