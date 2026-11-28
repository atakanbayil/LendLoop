"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { ActionButton } from "@/components/ActionButton";
import { DateRangeForm } from "@/components/DateRangeForm";
import { ToolCard, categoryLabel } from "@/components/ToolCard";
import { friendlyError } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;

export default function ToolsPage() {
  const [category, setCategory] = useState<(typeof categories)[number] | undefined>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const clock = useToday();
  const tools = useQuery(api.tools.list, clock ? { category, today: clock.today } : "skip");
  const request = useMutation(api.loans.request);

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">Tools</h1>
      <div className="flex flex-wrap gap-2">
        <button className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => setCategory(undefined)}>
          All
        </button>
        {categories.map((item) => (
          <button key={item} className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => setCategory(item)}>
            {categoryLabel(item)}
          </button>
        ))}
      </div>
      {message ? <p role="alert">{message}</p> : null}
      {tools === undefined ? <p>Loading tools…</p> : null}
      {tools?.length === 0 ? <p>No tools in this category.</p> : null}
      {tools?.map((tool) => (
        <ToolCard key={tool._id} {...tool}>
          <div className="mt-3">
            <ActionButton label="Request" verdict={tool.actions.request} onClick={() => setOpenId(tool._id)} />
          </div>
          {openId === tool._id && tool.actions.request.ok && clock ? (
            <DateRangeForm
              today={clock.today}
              onSubmit={async (startDate, endDate) => {
                setMessage(null);
                try {
                  await request({ toolId: tool._id, startDate, endDate });
                  setOpenId(null);
                  setMessage("Request sent.");
                } catch (error) {
                  setMessage(friendlyError(error));
                }
              }}
            />
          ) : null}
        </ToolCard>
      ))}
    </main>
  );
}
