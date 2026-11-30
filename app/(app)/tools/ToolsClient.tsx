"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Wrench } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { CategoryFilter, type Category } from "@/components/CategoryFilter";
import { DateRangeForm } from "@/components/DateRangeForm";
import { EmptyState } from "@/components/EmptyState";
import { LoadMore } from "@/components/LoadMore";
import { ToolCard } from "@/components/ToolCard";
import { Alert } from "@/components/ui/alert";
import { ErrorAlert } from "@/components/ErrorAlert";
import { readError, type Refusal } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

export function ToolsClient() {
  const [category, setCategory] = useState<Category | undefined>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const clock = useToday();
  const tools = usePaginatedQuery(api.tools.list, clock ? { category, today: clock.today } : "skip", { initialNumItems: 24 });
  const request = useMutation(api.loans.request);

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold text-stone-900">Tools</h1>
      <CategoryFilter value={category} onChange={setCategory} />
      {sent ? (
        <Alert tone="success" role="status">
          Request sent.
        </Alert>
      ) : null}
      {failure ? <ErrorAlert refusal={failure} /> : null}
      {tools.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading tools…</p> : null}
      {tools.status === "Exhausted" && tools.results.length === 0 ? <EmptyState icon={Wrench} title="No tools in this category." /> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.results.map((tool) => (
          <ToolCard key={tool._id} {...tool}>
            <div className="mt-auto">
              <ActionButton primary label="Request" verdict={tool.actions.request} onClick={() => setOpenId(tool._id)} />
            </div>
            {openId === tool._id && tool.actions.request.ok && clock ? (
              <DateRangeForm
                today={clock.today}
                onSubmit={async (startDate, endDate) => {
                  setSent(false);
                  setFailure(null);
                  try {
                    await request({ toolId: tool._id, startDate, endDate });
                    setOpenId(null);
                    setSent(true);
                  } catch (error) {
                    setFailure(readError(error));
                  }
                }}
              />
            ) : null}
          </ToolCard>
        ))}
      </div>
      <LoadMore status={tools.status} loadMore={tools.loadMore} />
    </main>
  );
}
