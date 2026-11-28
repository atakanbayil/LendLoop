"use client";

import { useState } from "react";
import { addDays } from "@/convex/lib/dates";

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
        disabled={pending}
      >
        {pending ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}
