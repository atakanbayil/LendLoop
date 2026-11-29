"use client";

import { Info } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";

export type Verdict =
  | { ok: true }
  | { ok: false; code: string; reason: string; nextStep?: string };

/**
 * INV-07: a button is enabled exactly when the server's policy verdict allows
 * the action. A refusal the viewer can't change by role (FORBIDDEN) hides the
 * button; any other refusal shows it disabled, with the reason and next step
 * right beside it and linked through aria-describedby.
 */
export function ActionButton({
  verdict,
  label,
  onClick,
  primary = false,
  danger = false,
}: {
  verdict: Verdict;
  label: string;
  onClick: () => void;
  primary?: boolean;
  danger?: boolean;
}) {
  const reasonId = useId();
  if (!verdict.ok && verdict.code === "FORBIDDEN") return null;
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        variant={primary ? "primary" : danger ? "danger" : "secondary"}
        disabled={!verdict.ok}
        aria-describedby={verdict.ok ? undefined : reasonId}
        onClick={onClick}
      >
        {label}
      </Button>
      {verdict.ok ? null : (
        <span id={reasonId} className="flex min-w-0 max-w-xs items-start gap-1.5 text-sm text-stone-700">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="break-words">
            {verdict.reason}
            {verdict.nextStep ? ` ${verdict.nextStep}` : ""}
          </span>
        </span>
      )}
    </span>
  );
}
