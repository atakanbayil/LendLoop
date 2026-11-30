"use client";

import { Info } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/components/ui/field";
import { latestEnd } from "@/convex/lib/dates";
import { checkDates } from "@/convex/lib/policy";

export function DateRangeForm({
  today,
  onSubmit,
}: {
  /** From useToday (ADR-18), so the picker and the server agree on the date. */
  today: string;
  onSubmit: (startDate: string, endDate: string) => Promise<void>;
}) {
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [pending, setPending] = useState(false);
  const ruleId = useId();
  // The picker stops at the same last day checkDates allows (ADR-19).
  const maxEnd = latestEnd(startDate);
  // Same date rules the request mutation runs (INV-07, INV-12).
  const dates = checkDates(startDate, endDate, today);

  return (
    <form
      className="grid gap-3 rounded-lg border border-stone-200 bg-stone-50 p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending || !dates.ok) return;
        setPending(true);
        try {
          await onSubmit(startDate, endDate);
        } finally {
          setPending(false);
        }
      }}
    >
      <label className={labelClass}>
        Start
        <input
          className={fieldClass}
          type="date"
          required
          min={today}
          value={startDate}
          onChange={(event) => setStartDate(event.target.value)}
        />
      </label>
      <label className={labelClass}>
        End
        <input
          className={fieldClass}
          type="date"
          required
          min={startDate}
          max={maxEnd}
          value={endDate}
          onChange={(event) => setEndDate(event.target.value)}
        />
      </label>
      <Button
        variant="primary"
        type="submit"
        disabled={pending || !dates.ok}
        aria-describedby={dates.ok ? undefined : ruleId}
      >
        {pending ? "Sending…" : "Send request"}
      </Button>
      {dates.ok ? null : (
        <p id={ruleId} className="flex items-start gap-1.5 text-sm text-stone-700">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {dates.reason}
        </p>
      )}
    </form>
  );
}
