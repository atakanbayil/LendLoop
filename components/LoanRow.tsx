"use client";

import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import type { Id } from "@/convex/_generated/dataModel";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ActivityLine } from "./ActivityLine";
import { StatusBadge } from "./StatusBadge";

export function LoanRow({
  loanId,
  toolName,
  startDate,
  endDate,
  status,
  actions,
}: {
  loanId: Id<"loans">;
  toolName: string;
  startDate: string;
  endDate: string;
  status: string;
  actions?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>{toolName}</CardTitle>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-stone-700">
            <CalendarDays aria-hidden className="size-4 shrink-0" />
            {startDate} to {endDate}
          </p>
        </div>
        <StatusBadge status={status} />
      </CardHeader>
      {actions ? <CardContent className="flex flex-wrap items-center gap-3 pt-1">{actions}</CardContent> : null}
      <CardFooter>
        <ActivityLine loanId={loanId} />
      </CardFooter>
    </Card>
  );
}
