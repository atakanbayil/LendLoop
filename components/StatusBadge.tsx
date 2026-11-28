const labels: Record<string, string> = {
  requested: "Requested",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  expired: "Expired",
  returned: "Returned",
  pending: "Pending",
  reserved: "Reserved",
  out: "On loan",
  overdue: "Overdue",
  sent: "Sent",
  failed: "Failed",
  skipped: "Skipped",
  claimed: "Claimed",
  uncertain: "Uncertain",
  trusted: "Trusted lender",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className="inline-flex min-h-7 items-center rounded-full bg-stone-200 px-3 text-sm text-stone-800">
      {labels[status] ?? status}
    </span>
  );
}
