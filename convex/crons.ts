import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

// Convex runs crons in UTC. No job here is pinned to a UTC hour (ADR-19): each
// runs often, works out "today" in APP_TIMEZONE itself and is idempotent, so a
// change of APP_TIMEZONE or a DST switch never moves or skips a run.
const crons = cronJobs();

// Requests whose start day has passed in APP_TIMEZONE become `expired`. Hourly,
// so the row follows the derived phase within an hour of local midnight.
crons.interval("expireRequests", { hours: 1 }, internal.loans.expireRequests, {});

crons.interval("reminderWatchdog", { hours: 1 }, internal.reminders.watchdog, {});

crons.interval("purgeReceipts", { minutes: 10 }, internal.receipts.purge, {});

// Deletes photo uploads no tool points at once they are older than 24 hours.
// Age-based, not calendar-based, so the hour of day does not matter.
crons.interval("purgeOrphanImages", { hours: 24 }, internal.tools.purgeOrphanImages, {});

export default crons;
