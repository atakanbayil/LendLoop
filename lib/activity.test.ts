import { describe, expect, test } from "vitest";
import { activitySentence, relativeTime } from "./activity";

describe("activity line", () => {
  test("T-UI-1-unit each outbox and reminder status has a sentence", () => {
    const at = Date.now() - 2 * 60 * 60 * 1000;
    const cases: Array<[Parameters<typeof activitySentence>[0], string]> = [
      [{ kind: "notification", status: "sent", type: "request.created", at }, "Owner notified"],
      [{ kind: "notification", status: "sent", type: "request.approved", at }, "Borrower notified: request approved"],
      [{ kind: "notification", status: "failed", at }, "Notification failed"],
      [{ kind: "notification", status: "skipped", at }, "Notification skipped: account deleted"],
      [{ kind: "notification", status: "pending", at }, "Notification pending"],
      [{ kind: "reminder", status: "sent", at }, "Reminder sent"],
      [{ kind: "reminder", status: "failed", at }, "Reminder failed"],
      [{ kind: "reminder", status: "uncertain", at }, "Reminder status uncertain"],
      [{ kind: "reminder", status: "skipped", at }, "Reminder skipped"],
      [{ kind: "reminder", status: "claimed", at }, "Reminder in progress"],
    ];
    for (const [entry, sentence] of cases) {
      expect(activitySentence(entry)).toBe(sentence);
    }
    expect(relativeTime(at, at + 2 * 60 * 60 * 1000)).toBe("2 h ago");
  });
});
