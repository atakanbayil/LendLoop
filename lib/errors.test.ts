// @vitest-environment node
import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { clientRefusal, readError } from "./errors";

describe("readError: one refusal shape for the UI (ADR-20)", () => {
  test("a server refusal is shown as sent, next step included", () => {
    const error = new ConvexError({ code: "CONFLICT", reason: "This tool is on loan until 2026-12-12.", nextStep: "You can approve after it is marked returned." });
    expect(readError(error)).toEqual({
      code: "CONFLICT",
      reason: "This tool is on loan until 2026-12-12.",
      nextStep: "You can approve after it is marked returned.",
    });
  });

  test("a refusal without a next step has none", () => {
    expect(readError(new ConvexError({ code: "NOT_FOUND", reason: "That could not be found." }))).toEqual({
      code: "NOT_FOUND",
      reason: "That could not be found.",
    });
  });

  test("anything else becomes a generic sentence, never the internal message", () => {
    for (const error of [new Error("Server Error: stack at convex/loans.ts:42"), "boom", null, new ConvexError({ code: "X" })]) {
      expect(readError(error)).toEqual({ code: "UNKNOWN", reason: "Something went wrong. Try again." });
    }
  });

  test("a refusal raised in the browser reads the same way", () => {
    expect(readError(clientRefusal("The upload failed.", "Try again."))).toEqual({ code: "CLIENT", reason: "The upload failed.", nextStep: "Try again." });
  });
});
