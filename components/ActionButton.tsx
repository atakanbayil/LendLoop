"use client";

import { useId } from "react";

export type Verdict =
  | { ok: true }
  | { ok: false; code: string; reason: string; nextStep?: string };

/**
 * INV-07: a button is enabled exactly when the server's policy verdict allows
 * the action. A refusal the viewer can't change by role (FORBIDDEN) hides the
 * button; any other refusal shows it disabled, with the reason and next step.
 */
export function ActionButton({
  verdict,
  label,
  onClick,
  primary = false,
}: {
  verdict: Verdict;
  label: string;
  onClick: () => void;
  primary?: boolean;
}) {
  const reasonId = useId();
  if (!verdict.ok && verdict.code === "FORBIDDEN") return null;
  const style = primary
    ? "min-h-11 rounded bg-emerald-800 px-3 text-white disabled:opacity-50"
    : "min-h-11 rounded border border-stone-300 px-3 disabled:opacity-50";
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        className={style}
        type="button"
        disabled={!verdict.ok}
        aria-describedby={verdict.ok ? undefined : reasonId}
        onClick={onClick}
      >
        {label}
      </button>
      {verdict.ok ? null : (
        <span id={reasonId} className="max-w-xs text-sm text-stone-600">
          {verdict.reason}
          {verdict.nextStep ? ` ${verdict.nextStep}` : ""}
        </span>
      )}
    </span>
  );
}
