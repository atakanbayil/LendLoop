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

// 00:15 Europe/Istanbul: delete photo uploads no tool points at (older than 24 h).
crons.cron("purgeOrphanImages", "15 21 * * *", internal.tools.purgeOrphanImages, {});

export default crons;
