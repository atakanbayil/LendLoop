/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as crons from "../crons.js";
import type * as http from "../http.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_automation from "../lib/automation.js";
import type * as lib_availability from "../lib/availability.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_hmac from "../lib/hmac.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_paging from "../lib/paging.js";
import type * as lib_photos from "../lib/photos.js";
import type * as lib_policy from "../lib/policy.js";
import type * as lib_today from "../lib/today.js";
import type * as lib_validators from "../lib/validators.js";
import type * as loans from "../loans.js";
import type * as mockInbox from "../mockInbox.js";
import type * as outbox from "../outbox.js";
import type * as public_ from "../public.js";
import type * as receipts from "../receipts.js";
import type * as reminders from "../reminders.js";
import type * as testing from "../testing.js";
import type * as tools from "../tools.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  crons: typeof crons;
  http: typeof http;
  "lib/audit": typeof lib_audit;
  "lib/automation": typeof lib_automation;
  "lib/availability": typeof lib_availability;
  "lib/dates": typeof lib_dates;
  "lib/functions": typeof lib_functions;
  "lib/hmac": typeof lib_hmac;
  "lib/http": typeof lib_http;
  "lib/paging": typeof lib_paging;
  "lib/photos": typeof lib_photos;
  "lib/policy": typeof lib_policy;
  "lib/today": typeof lib_today;
  "lib/validators": typeof lib_validators;
  loans: typeof loans;
  mockInbox: typeof mockInbox;
  outbox: typeof outbox;
  public: typeof public_;
  receipts: typeof receipts;
  reminders: typeof reminders;
  testing: typeof testing;
  tools: typeof tools;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  notifyPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"notifyPool">;
};
