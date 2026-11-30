import { v } from "convex/values";

export const category = v.union(
  v.literal("power_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const condition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("expired"),
  v.literal("returned"),
);

export const eventType = v.union(
  v.literal("request.created"),
  v.literal("request.approved"),
  v.literal("request.declined"),
  v.literal("request.cancelled"),
  v.literal("request.expired"),
  v.literal("loan.returned"),
);

export const role = v.union(v.literal("user"), v.literal("admin"));

/** Attribution for a seed photo (Wikimedia Commons). User uploads have none. */
export const imageCredit = v.object({
  author: v.string(),
  license: v.string(),
  source: v.string(),
});
