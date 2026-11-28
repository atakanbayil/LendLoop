import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// 00:05 Europe/Istanbul is 21:05 UTC. Istanbul is UTC+3 all year.
crons.cron("expireRequests", "5 21 * * *", internal.loans.expireRequests, {});

crons.interval(
  "reminderWatchdog",
  { hours: 1 },
  internal.reminders.watchdog,
  {},
);

crons.interval("purgeReceipts", { minutes: 10 }, internal.receipts.purge, {});

export default crons;
