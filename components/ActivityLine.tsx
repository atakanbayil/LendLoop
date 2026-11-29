"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { activitySentence, relativeTime } from "@/lib/activity";

export function ActivityLine({ loanId }: { loanId: Id<"loans"> }) {
  const entries = useQuery(api.loans.activity, { loanId });
  const [open, setOpen] = useState(false);
  if (entries === undefined) {
    return <p className="py-2 text-sm text-stone-600">Loading activity…</p>;
  }
  if (entries.length === 0) {
    return <p className="py-2 text-sm text-stone-600">No automation activity yet.</p>;
  }
  const newest = entries[0];
  return (
    <div className="text-sm text-stone-700">
      <button
        type="button"
        className="min-h-11 text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-800"
        onClick={() => setOpen((value) => !value)}
      >
        {activitySentence(newest)} {relativeTime(newest.at)}
      </button>
      {open ? (
        <ul className="mt-2 space-y-1">
          {entries.map((entry, index) => (
            <li key={`${entry.kind}-${entry.at}-${index}`}>
              {activitySentence(entry)} {relativeTime(entry.at)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
