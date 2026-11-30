// @vitest-environment node
// The bonus "recent automation activity on each loan": every screen that lists
// loans shows each row's activity line. The repo has no component tests, so
// this checks the wiring in the source; convex/reminders.test.ts checks what
// `loans.activity` returns and who may read it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Each screen, the loan query it pages through, and the row it renders per loan.
const screens: Array<[string, string]> = [
  ["app/(app)/requests/RequestsClient.tsx", "api.loans.mine"],
  ["app/(app)/incoming/IncomingClient.tsx", "api.loans.incoming"],
  ["app/(app)/admin/AdminClient.tsx", "api.admin.allLoans"],
];

describe("each loan row shows its latest automation activity", () => {
  test.each(screens)("%s renders an activity line per loan", (file, query) => {
    const source = readFileSync(join(root, file), "utf8");
    expect(source).toContain(query);
    // LoanRow always renders ActivityLine (components/LoanRow.tsx).
    const perRow = /<LoanRow[\s>]/.test(source) || /<ActivityLine loanId=\{loan\._id\}/.test(source);
    expect({ file, perRow }).toEqual({ file, perRow: true });
  });

  test("LoanRow renders ActivityLine for its loan", () => {
    expect(readFileSync(join(root, "components/LoanRow.tsx"), "utf8")).toContain("<ActivityLine loanId={loanId} />");
  });
});
