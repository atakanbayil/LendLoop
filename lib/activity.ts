export type ActivityEntry = {
  kind: "notification" | "reminder";
  status: string;
  type?: string;
  at: number;
  detail?: string;
};

export function activitySentence(entry: ActivityEntry): string {
  if (entry.kind === "reminder") {
    if (entry.status === "sent") return "Reminder sent";
    if (entry.status === "failed") return "Reminder failed";
    if (entry.status === "uncertain") return "Reminder status uncertain";
    if (entry.status === "skipped") return "Reminder skipped";
    return "Reminder in progress";
  }
  if (entry.status === "skipped") return "Notification skipped: account deleted";
  if (entry.status === "failed") return "Notification failed";
  if (entry.status === "pending") return "Notification pending";
  if (entry.type === "request.created") return "Owner notified";
  if (entry.type === "request.approved") return "Borrower notified: request approved";
  if (entry.type === "request.declined") return "Borrower notified: request declined";
  if (entry.type === "request.cancelled") return "Cancellation notified";
  if (entry.type === "request.expired") return "Borrower notified: request expired";
  if (entry.type === "loan.returned") return "Borrower notified: return confirmed";
  return "Notification sent";
}

export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}
