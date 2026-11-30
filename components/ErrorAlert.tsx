import { Alert } from "@/components/ui/alert";
import type { Refusal } from "@/lib/errors";

/**
 * Shows a refusal the same way a disabled ActionButton does: the reason, then
 * the next step. Used for every error a mutation or upload throws (ADR-20).
 */
export function ErrorAlert({ refusal, lead }: { refusal: Refusal; lead?: string }) {
  return (
    <Alert tone="error" role="alert">
      {lead ? `${lead} ` : ""}
      {refusal.reason}
      {refusal.nextStep ? ` ${refusal.nextStep}` : ""}
    </Alert>
  );
}
