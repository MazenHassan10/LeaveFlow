"use client";

import { useState } from "react";
import { addHolidayAction, removeHolidayAction } from "@/app/actions";
import type { CompanyHoliday } from "@/src/lib/app-data";
import { formatWeekdayDateLabel } from "@/src/lib/app-time";
import { ActionForm } from "./action-form";
import { DatePickerInput } from "./date-picker-input";
import { IconPlus } from "./icons";
import { PendingSubmitButton } from "./pending-submit-button";

export function AdminHolidaysTab({ holidays, today }: { holidays: CompanyHoliday[]; today: string }) {
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  // What's ahead first (soonest at the top), then past holidays, most recent first.
  const ahead = holidays.filter((holiday) => holiday.date >= today);
  const past = holidays.filter((holiday) => holiday.date < today).reverse();

  return (
    <div className="holidays-tab">
      <p className="form-hint">
        Company holidays appear as time off in the schedule email sent every Sunday at 7:00 PM Pacific.
        They do not use PTO.
      </p>
      <ActionForm action={addHolidayAction} className="holiday-form" onDone={() => { setDate(""); setName(""); }}>
        <label>
          Date
          <DatePickerInput name="holidayDate" required value={date} onChange={setDate} />
        </label>
        <label>
          Holiday name
          <input
            name="holidayName"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={80}
            autoComplete="off"
            placeholder="Memorial Day"
          />
        </label>
        <PendingSubmitButton pendingLabel="Adding...">
          <IconPlus />
          Add holiday
        </PendingSubmitButton>
      </ActionForm>

      {holidays.length ? (
        <div className="data-table holiday-table" role="table" aria-label="Company holidays">
          <div className="data-row data-head" role="row">
            <span role="columnheader">Date</span>
            <span role="columnheader">Holiday</span>
            <span role="columnheader" className="align-end">Actions</span>
          </div>
          {[...ahead, ...past].map((holiday) => (
            <div className="data-row" role="row" key={holiday.date}>
              <span role="cell">{formatWeekdayDateLabel(holiday.date)}, {holiday.date.slice(0, 4)}</span>
              <span role="cell"><strong>{holiday.name}</strong></span>
              <span role="cell" className="align-end row-actions">
                <ActionForm
                  action={removeHolidayAction}
                  confirmMessage={`Remove ${holiday.name} (${formatWeekdayDateLabel(holiday.date)}) from the holiday list?`}
                >
                  <input type="hidden" name="holidayDate" value={holiday.date} />
                  <PendingSubmitButton className="btn-ghost compact" pendingLabel="Removing...">Remove</PendingSubmitButton>
                </ActionForm>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="empty">No holidays yet. Add the first one above.</p>
      )}
    </div>
  );
}
