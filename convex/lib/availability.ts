export type LoanWindow = {
  status: string;
  startDate: string;
  endDate: string;
};

export function isAvailableOn(
  tool: { active: boolean },
  loans: LoanWindow[],
  day: string,
): boolean {
  if (!tool.active) return false;
  return !loans.some(
    (loan) =>
      loan.status === "approved" &&
      loan.startDate <= day &&
      day <= loan.endDate,
  );
}

export function coveringLoan(
  loans: LoanWindow[],
  day: string,
): LoanWindow | undefined {
  return loans.find(
    (loan) =>
      loan.status === "approved" &&
      loan.startDate <= day &&
      day <= loan.endDate,
  );
}
