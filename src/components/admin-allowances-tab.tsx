"use client";

import { useState } from "react";
import { updatePtoAllowanceAction } from "@/app/actions";
import type { AppSnapshot, PtoBalance, UserProfile } from "@/src/lib/app-data";
import { profileMatches, type AdminFilters } from "@/src/lib/admin-workspace";
import { PTO_ALLOWANCE_HOURS, roleTracksPto } from "@/src/lib/pto";
import { ActionForm } from "./action-form";
import { PendingSubmitButton } from "./pending-submit-button";

export function AdminAllowancesTab({ snapshot, filters, thisYear }: { snapshot: AppSnapshot; filters: AdminFilters; thisYear: number }) {
  const [year, setYear] = useState(thisYear);
  const byYear = snapshot.balancesByYear ?? {};
  const years = Object.keys(byYear).map(Number).sort((left, right) => left - right);
  const balances = byYear[year] ?? {};
  const people = snapshot.profiles
    .filter((profile) => !profile.protectedOwner && roleTracksPto(profile.role) && profileMatches(profile, filters))
    // A past year only lists people who had PTO that year.
    .filter((profile) => year >= thisYear || balances[profile.id])
    .sort((left, right) => left.fullName.localeCompare(right.fullName));

  return (
    <div className="allowances-tab">
      {years.length > 1 ? (
        <div className="segmented" role="group" aria-label="PTO year">
          {years.map((option) => (
            <button key={option} type="button" className="segment" aria-pressed={year === option} onClick={() => setYear(option)}>
              {option}
            </button>
          ))}
        </div>
      ) : null}
      {year > thisYear ? (
        <p className="form-hint">Unused {year - 1} PTO carries into {year}, so the {year} hours can still change until {year - 1} ends.</p>
      ) : null}
      {year < thisYear ? (
        <p className="form-hint">Changing a {year} allowance also changes the hours carried into {year + 1}.</p>
      ) : null}
      {people.length ? (
        <div className="data-table allowance-table" role="table" aria-label={`PTO allowances, ${year}`}>
          <div className="data-row data-head" role="row">
            <span role="columnheader">Employee</span>
            <span role="columnheader">{year} PTO allowance (h)</span>
            <span role="columnheader">PTO used, earned, and remaining ({year})</span>
            <span role="columnheader" className="align-end"><span className="sr-only">Save</span></span>
          </div>
          {people.map((profile) => (
            <AllowanceRow key={`${profile.id}-${year}`} profile={profile} year={year} balance={balances[profile.id]} />
          ))}
        </div>
      ) : (
        <p className="empty">No employees with PTO match these filters.</p>
      )}
    </div>
  );
}

function AllowanceRow({ profile, year, balance }: { profile: UserProfile; year: number; balance?: PtoBalance }) {
  const saved = balance?.annualAllowanceHours ?? PTO_ALLOWANCE_HOURS;
  const used = balance?.usedHours ?? 0;
  const earned = balance?.earnedHours ?? 0;
  const carried = balance?.carriedHours ?? 0;
  const [value, setValue] = useState(String(saved));
  const allowance = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(allowance) && allowance >= 0;
  const dirty = valid && allowance !== saved;
  // Preview with the value being typed so the bar reacts before saving.
  const shownAllowance = valid ? allowance : saved;
  // Hours earned by extra work (this year, or carried over from last year) add to the same balance.
  const available = Number((shownAllowance + carried + earned).toFixed(2));
  const left = Number((available - used).toFixed(2));
  const ratio = available > 0 ? Math.min(1, used / available) : used > 0 ? 1 : 0;
  const tone = left <= 0 ? "is-empty" : ratio >= 0.75 ? "is-low" : "";

  return (
    <ActionForm action={updatePtoAllowanceAction} className="data-row">
      <input type="hidden" name="employeeId" value={profile.id} />
      <input type="hidden" name="calendarYear" value={year} />
      <span role="cell" className="data-primary">
        <strong>{profile.fullName}</strong>
        <small>{profile.email}</small>
      </span>
      <span role="cell">
        <label>
          <span className="sr-only">{year} PTO allowance for {profile.fullName}</span>
          <input
            name="annualAllowanceHours"
            type="number"
            min="0"
            step="0.25"
            inputMode="decimal"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            required
            className="allowance-input"
          />
        </label>
      </span>
      <span role="cell" className="usage">
        <span className={`usage-bar ${tone}`} role="img" aria-label={`${used} of ${available} hours used`}>
          <span style={{ width: `${Math.round(ratio * 100)}%` }} />
        </span>
        <small className={tone === "is-empty" ? "usage-empty" : undefined}>{used}h used{earned ? ` · ${earned}h earned` : ""}{carried ? ` · ${carried}h carried over` : ""} · {Math.max(left, 0)}h remaining</small>
      </span>
      <span role="cell" className="align-end row-actions">
        {dirty ? (
          <>
            <PendingSubmitButton className="compact" pendingLabel="Saving...">Save</PendingSubmitButton>
            <button type="button" className="btn-ghost compact" onClick={() => setValue(String(saved))}>Undo</button>
          </>
        ) : null}
      </span>
    </ActionForm>
  );
}
