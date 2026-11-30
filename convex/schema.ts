import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  category,
  condition,
  eventType,
  loanStatus,
  imageCredit,
  role,
} from "./lib/validators";

export default defineSchema({
  users: defineTable({
    externalId: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role,
    trustedLender: v.boolean(),
    deletedAt: v.optional(v.number()),
    clerkVersion: v.number(),
  })
    .index("byExternalId", ["externalId"])
    .index("byEmail", ["email"]),

  webhookReceipts: defineTable({
    svixId: v.string(),
    receivedAt: v.number(),
  })
    .index("bySvixId", ["svixId"])
    .index("byReceivedAt", ["receivedAt"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    active: v.boolean(),
    removedBy: v.optional(v.string()),
    imageId: v.optional(v.id("_storage")),
    imageCredit: v.optional(imageCredit),
    createdAt: v.number(),
  })
    .index("byOwner", ["ownerId"])
    .index("byActiveCategory", ["active", "category"])
    .index("byImage", ["imageId"]),

  loans: defineTable({
    toolId: v.id("tools"),
    toolName: v.string(),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    decidedBy: v.optional(v.id("users")),
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("byToolStatus", ["toolId", "status"])
    // Existence check for a duplicate request: one borrower, one tool, by start (ADR-21).
    .index("byToolBorrowerStatusStart", ["toolId", "borrowerId", "status", "startDate"])
    .index("byBorrower", ["borrowerId"])
    .index("byOwner", ["ownerId"])
    .index("byBorrowerStatus", ["borrowerId", "status"])
    .index("byOwnerStatus", ["ownerId", "status"])
    .index("byStatusEnd", ["status", "endDate"])
    .index("byStatusStart", ["status", "startDate"]),

  outbox: defineTable({
    eventId: v.string(),
    type: eventType,
    loanId: v.id("loans"),
    recipientId: v.id("users"),
    status: v.union(
      v.literal("pending"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("byEventId", ["eventId"])
    .index("byLoan", ["loanId"])
    .index("byStatus", ["status"]),

  reminders: defineTable({
    key: v.string(),
    loanId: v.id("loans"),
    date: v.string(),
    status: v.union(
      v.literal("claimed"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("uncertain"),
      v.literal("skipped"),
    ),
    leaseUntil: v.optional(v.number()),
    runId: v.optional(v.string()),
    detail: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("byKey", ["key"])
    .index("byLoan", ["loanId"])
    .index("byStatusLease", ["status", "leaseUntil"]),

  requestReceipts: defineTable({
    requestId: v.string(),
    receivedAt: v.number(),
    response: v.any(),
  })
    .index("byRequestId", ["requestId"])
    .index("byReceivedAt", ["receivedAt"]),

  automationRuns: defineTable({
    runId: v.string(),
    date: v.string(),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    due: v.optional(v.number()),
    sent: v.optional(v.number()),
    failed: v.optional(v.number()),
    uncertain: v.optional(v.number()),
    /** True when WF2 stopped at its page limit with overdue loans left (ADR-21). */
    hasMore: v.optional(v.boolean()),
  })
    .index("byRunId", ["runId"])
    .index("byDate", ["date"]),

  mockInbox: defineTable({
    idempotencyKey: v.string(),
    to: v.string(),
    subject: v.string(),
    text: v.string(),
    at: v.number(),
  })
    .index("byKey", ["idempotencyKey"])
    .index("byAt", ["at"]),
});
