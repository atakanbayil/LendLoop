// One source of truth for what a loan is on a given day and who may act on it.
// Pure: no database, no clock. Callers pass `today` (YYYY-MM-DD in APP_TIMEZONE).
// Convex mutations use these verdicts as guards; the UI uses the same verdicts
// to label rows and to disable buttons with a reason (INV-07).

import type { ErrorCode } from "./functions";
import { addDays, isBefore, isISODate, isOnOrBefore, loanDays, MAX_LOAN_DAYS } from "./dates";

export { MAX_LOAN_DAYS };

export type LoanStatus =
  | "requested"
  | "approved"
  | "declined"
  | "cancelled"
  | "expired"
  | "returned";

export type LoanPhase =
  | "pending"
  | "expired"
  | "reserved"
  | "out"
  | "overdue"
  | "declined"
  | "cancelled"
  | "returned";

export type ToolPhase = "available" | "reserved" | "out" | "overdue" | "removed";

export type LoanDates = { status: LoanStatus; startDate: string; endDate: string };
export type LoanParties = LoanDates & { ownerId: string; borrowerId: string };
export type Actor = { id: string; role: "user" | "admin" };

export type Verdict =
  | { ok: true }
  | { ok: false; code: ErrorCode; reason: string; nextStep?: string };

const allow: Verdict = { ok: true };

function deny(code: ErrorCode, reason: string, nextStep?: string): Verdict {
  return nextStep === undefined
    ? { ok: false, code, reason }
    : { ok: false, code, reason, nextStep };
}

/** The phase of a loan on `today`. Time-based phases are derived, never stored. */
export function phaseOf(loan: LoanDates, today: string): LoanPhase {
  switch (loan.status) {
    case "requested":
      return isOnOrBefore(today, loan.startDate) ? "pending" : "expired";
    case "approved":
      if (isBefore(today, loan.startDate)) return "reserved";
      if (isOnOrBefore(today, loan.endDate)) return "out";
      return "overdue";
    default:
      return loan.status;
  }
}

const BUSY_ORDER = ["overdue", "out", "reserved"] as const;
type BusyPhase = (typeof BUSY_ORDER)[number];

function busiest(
  loans: LoanDates[],
  today: string,
): { phase: BusyPhase; loan: LoanDates } | null {
  const open = loans
    .filter((loan) => loan.status === "approved")
    .map((loan) => ({ loan, phase: phaseOf(loan, today) as BusyPhase }));
  for (const phase of BUSY_ORDER) {
    const hit = open.find((entry) => entry.phase === phase);
    if (hit) return hit;
  }
  return null;
}

/**
 * Availability of a tool on `today`, given its approved loans.
 * "available" means a request could be approved today (INV-01).
 */
export function toolPhaseOf(
  tool: { active: boolean; ownerDeleted?: boolean },
  approvedLoans: LoanDates[],
  today: string,
): ToolPhase {
  // ADR-03: a deleted owner can't lend, so the tool reads as removed. Derived, no write.
  if (!tool.active || tool.ownerDeleted) return "removed";
  return busiest(approvedLoans, today)?.phase ?? "available";
}

/** Refusal for approving on a tool that already has an approved, unreturned loan (INV-01). */
export function busyVerdict(loans: LoanDates[], today: string): Verdict | null {
  const hit = busiest(loans, today);
  if (!hit) return null;
  const { loan, phase } = hit;
  if (phase === "overdue") {
    return deny(
      "CONFLICT",
      `This tool is overdue with another borrower since ${addDays(loan.endDate, 1)}.`,
      "Mark it returned when you get it back, then approve.",
    );
  }
  if (phase === "out") {
    return deny(
      "CONFLICT",
      `This tool is on loan until ${loan.endDate}.`,
      "You can approve after it is marked returned.",
    );
  }
  return deny(
    "CONFLICT",
    `This tool is reserved from ${loan.startDate} to ${loan.endDate}.`,
    "One loan at a time: approve after that loan is returned, or cancel the reservation.",
  );
}

function closedVerdict(phase: LoanPhase): Verdict | null {
  switch (phase) {
    case "expired":
      return deny(
        "INVALID_STATE",
        "The start date passed before this request was approved.",
        "Send a new request.",
      );
    case "declined":
      return deny("INVALID_STATE", "This request was declined.");
    case "cancelled":
      return deny("INVALID_STATE", "This request was cancelled.");
    case "returned":
      return deny("INVALID_STATE", "This loan is already returned.");
    default:
      return null;
  }
}

export function checkDates(
  startDate: string,
  endDate: string,
  today: string,
): Verdict {
  if (!isISODate(startDate) || !isISODate(endDate)) {
    return deny("INVALID_INPUT", "Use a real calendar date.");
  }
  if (isBefore(endDate, startDate)) {
    return deny("INVALID_INPUT", "The end date is before the start date.");
  }
  if (isBefore(startDate, today)) {
    return deny("INVALID_INPUT", "The start date is in the past.");
  }
  return lengthVerdict(startDate, endDate, "INVALID_INPUT");
}

/** The 30-day rule (ADR-19), checked at request and again at approval. */
function lengthVerdict(startDate: string, endDate: string, code: ErrorCode): Verdict {
  if (loanDays(startDate, endDate) > MAX_LOAN_DAYS) {
    return deny(code, `A loan can last at most ${MAX_LOAN_DAYS} days, counting the first and last day.`, code === "INVALID_STATE" ? "Decline it and ask for shorter dates." : undefined);
  }
  return allow;
}

/** The part of canRequest that does not depend on the chosen dates (shown on the Request button). */
export function canRequestTool(args: {
  actor: Actor;
  tool: { ownerId: string; active: boolean; ownerDeleted?: boolean };
}): Verdict {
  if (!args.tool.active || args.tool.ownerDeleted) {
    return deny("NOT_FOUND", "This listing has been removed.");
  }
  if (args.tool.ownerId === args.actor.id) {
    return deny("INVALID_INPUT", "This is your listing.", "Manage it under My listings.");
  }
  return allow;
}

export function canRequest(args: {
  actor: Actor;
  tool: { ownerId: string; active: boolean; ownerDeleted?: boolean };
  startDate: string;
  endDate: string;
  today: string;
  /** True when the actor already has an open request on this tool for overlapping dates. */
  duplicateOpenRequest: boolean;
}): Verdict {
  const toolVerdict = canRequestTool(args);
  if (!toolVerdict.ok) return toolVerdict;
  const dates = checkDates(args.startDate, args.endDate, args.today);
  if (!dates.ok) return dates;
  if (args.duplicateOpenRequest) {
    return deny(
      "CONFLICT",
      "You already asked for overlapping dates.",
      "Wait for the owner, or withdraw that request first.",
    );
  }
  return allow;
}

export function canApprove(args: {
  actor: Actor;
  loan: LoanParties;
  toolActive: boolean;
  /** ADR-03: the borrower's account was deleted. */
  borrowerDeleted?: boolean;
  /** Approved loans of the same tool, excluding this one. */
  otherApproved: LoanDates[];
  today: string;
}): Verdict {
  if (args.loan.ownerId !== args.actor.id) {
    return deny("FORBIDDEN", "Only the owner can approve this request.");
  }
  const phase = phaseOf(args.loan, args.today);
  const closed = closedVerdict(phase);
  if (closed) return closed;
  if (phase !== "pending") {
    return deny("INVALID_STATE", "This request is already approved.");
  }
  if (!args.toolActive) {
    return deny("INVALID_STATE", "This tool is no longer listed.");
  }
  if (args.borrowerDeleted) {
    return deny("INVALID_STATE", "The borrower's account was deleted.", "Decline the request.");
  }
  const length = lengthVerdict(args.loan.startDate, args.loan.endDate, "INVALID_STATE");
  if (!length.ok) return length;
  return busyVerdict(args.otherApproved, args.today) ?? allow;
}

export function canDecline(args: {
  actor: Actor;
  loan: LoanParties;
  today: string;
}): Verdict {
  if (args.loan.ownerId !== args.actor.id) {
    return deny("FORBIDDEN", "Only the owner can decline this request.");
  }
  const phase = phaseOf(args.loan, args.today);
  const closed = closedVerdict(phase);
  if (closed) return closed;
  if (phase !== "pending") {
    return deny(
      "INVALID_STATE",
      "This request is already approved.",
      "Cancel the reservation before it starts instead.",
    );
  }
  return allow;
}

export function canCancel(args: {
  actor: Actor;
  loan: LoanParties;
  today: string;
}): Verdict {
  const { actor, loan, today } = args;
  const isBorrower = loan.borrowerId === actor.id;
  const isOwner = loan.ownerId === actor.id;
  if (!isBorrower && !isOwner) {
    return deny("FORBIDDEN", "Only the borrower or the owner can cancel.");
  }
  const phase = phaseOf(loan, today);
  const closed = closedVerdict(phase);
  if (closed) return closed;
  if (phase === "pending") {
    return isBorrower
      ? allow
      : deny("FORBIDDEN", "Only the borrower can withdraw a request.", "Decline it instead.");
  }
  if (phase === "reserved") return allow;
  return deny(
    "INVALID_STATE",
    "This loan has already started.",
    "The owner marks it returned when the tool is back.",
  );
}

/** ADR-15: only the owner declares a return, and only once the loan has started. */
export function canMarkReturned(args: {
  actor: Actor;
  loan: LoanParties;
  today: string;
}): Verdict {
  if (args.loan.ownerId !== args.actor.id) {
    return deny(
      "FORBIDDEN",
      "Only the owner can mark this loan returned.",
      "The owner marks it returned when they get it back.",
    );
  }
  const phase = phaseOf(args.loan, args.today);
  const closed = closedVerdict(phase);
  if (closed) return closed;
  if (phase === "pending") {
    return deny("INVALID_STATE", "This request has not been approved.");
  }
  if (phase === "reserved") {
    return deny(
      "INVALID_STATE",
      "This loan has not started yet.",
      "Cancel the reservation instead.",
    );
  }
  return allow;
}

/** ADR-17: an owner can't delete a tool while any approved loan is unreturned. */
export function canDeleteTool(args: {
  actor: Actor;
  tool: { ownerId: string; active: boolean };
  approvedLoans: LoanDates[];
  today: string;
}): Verdict {
  if (args.tool.ownerId !== args.actor.id) {
    return deny("FORBIDDEN", "Only the owner can delete this listing.");
  }
  if (!args.tool.active) {
    return deny("INVALID_STATE", "This listing has been removed.");
  }
  const hit = busiest(args.approvedLoans, args.today);
  if (!hit) return allow;
  return hit.phase === "reserved"
    ? deny(
        "CONFLICT",
        "This tool has an upcoming reservation.",
        "Cancel the reservation first.",
      )
    : deny(
        "CONFLICT",
        "This tool is still out on loan.",
        "Mark it returned first.",
      );
}

export function canEditTool(args: {
  actor: Actor;
  tool: { ownerId: string; active: boolean };
}): Verdict {
  if (args.tool.ownerId !== args.actor.id) {
    return deny("FORBIDDEN", "Only the owner can edit this listing.");
  }
  if (!args.tool.active) {
    return deny("INVALID_STATE", "This listing has been removed.");
  }
  return allow;
}

/** Admin pages and admin-only functions. The server wrappers and the admin page both ask this. */
export function canAdminister(actor: { role: Actor["role"] }): Verdict {
  // One sentence that reads right both as the admin page's heading and as an API refusal.
  if (actor.role !== "admin") return deny("FORBIDDEN", "Only admins can use this.");
  return allow;
}

export function canRemoveTool(args: {
  actor: Actor;
  tool: { active: boolean };
}): Verdict {
  if (args.actor.role !== "admin") {
    return deny("FORBIDDEN", "Only an admin can remove a listing.");
  }
  if (!args.tool.active) {
    return deny("INVALID_STATE", "This listing has been removed.");
  }
  return allow;
}
