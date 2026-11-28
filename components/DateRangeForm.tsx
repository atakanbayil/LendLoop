"use client";

import { useState } from "react";
import { addDays } from "@/convex/lib/dates";
import { checkDates } from "@/convex/lib/policy";

export function DateRangeForm({
  today,
  onSubmit,
}: {
  /** From useToday (D-13), so the picker and the server agree on the date. */
  today: string;
  onSubmit: (startDate: string, endDate: string) => Promise<void>;
}) {
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [pending, setPending] = useState(false);
  const maxEnd = addDays(startDate, 30);
  // Same date rules the request mutation runs (INV-07, INV-12).
  const dates = checkDates(startDate, endDate, today);

  return (
    <form
      className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        try {
          await onSubmit(startDate, endDate);
        } finally {
          setPending(false);
        }
      }}
    >
      <label className="grid gap-1 text-sm">
        Start
        <input
          className="min-h-11 rounded border border-stone-300 px-3"
          type="date"
          required
          min={today}
          value={startDate}
          onChange={(event) => setStartDate(event.target.value)}
        />
      </label>
      <label className="grid gap-1 text-sm">
        End
        <input
          className="min-h-11 rounded border border-stone-300 px-3"
          type="date"
          required
          min={startDate}
          max={maxEnd}
          value={endDate}
          onChange={(event) => setEndDate(event.target.value)}
        />
      </label>
      <button
        className="min-h-11 self-end rounded bg-emerald-800 px-4 text-white disabled:opacity-50"
        type="submit"
        disabled={pending || !dates.ok}
        aria-describedby={dates.ok ? undefined : "date-rule"}
      >
        {pending ? "Sending…" : "Send request"}
      </button>
      {dates.ok ? null : (
        <p id="date-rule" className="text-sm text-stone-600 sm:col-span-3">
          {dates.reason}
        </p>
      )}
    </form>
  );
}
