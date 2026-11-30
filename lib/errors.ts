import { ConvexError } from "convex/values";

/** The one refusal shape (ADR-20): what a `can*` verdict says no with, and what the server throws. */
export type Refusal = { code: string; reason: string; nextStep?: string };

const UNKNOWN: Refusal = { code: "UNKNOWN", reason: "Something went wrong. Try again." };

/**
 * Reads any error a Convex call (or our own client code) throws into the
 * refusal shape. A server refusal is shown as sent; anything else gets a
 * generic sentence, so no internal message reaches the screen.
 */
export function readError(error: unknown): Refusal {
  const data = error instanceof ConvexError ? (error.data as unknown) : (error as { data?: unknown } | null)?.data;
  if (data && typeof data === "object") {
    const { code, reason, nextStep } = data as Partial<Refusal>;
    if (typeof code === "string" && typeof reason === "string") {
      return typeof nextStep === "string" ? { code, reason, nextStep } : { code, reason };
    }
  }
  return UNKNOWN;
}

/** A refusal raised in the browser (an upload that failed before the server saw it). */
export function clientRefusal(reason: string, nextStep?: string): ConvexError<Refusal> {
  return new ConvexError<Refusal>(nextStep ? { code: "CLIENT", reason, nextStep } : { code: "CLIENT", reason });
}
