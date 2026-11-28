"use client";

import { SignInButton } from "@clerk/nextjs";
import { useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { categoryLabel } from "@/components/ToolCard";
import { useToday } from "@/lib/useToday";

const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;

export default function Home() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [category, setCategory] = useState<(typeof categories)[number] | undefined>();
  const clock = useToday();
  const tools = useQuery(api.public.listAvailableTools, clock ? { category, today: clock.today } : "skip");

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">LendLoop</h1>
          <p className="mt-2 text-lg">Borrow what you need. Lend what you don&apos;t.</p>
        </div>
        {isLoading ? null : isAuthenticated ? (
          <Link className="inline-flex min-h-11 items-center rounded bg-emerald-800 px-4 text-white" href="/tools">
            Open the board
          </Link>
        ) : (
          <SignInButton mode="modal">
            <button className="min-h-11 rounded bg-emerald-800 px-4 text-white" type="button">
              Sign in to lend or borrow
            </button>
          </SignInButton>
        )}
      </header>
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
      {tools === undefined ? <p>Loading tools…</p> : null}
      {tools?.length === 0 ? <p>No tools are available right now.</p> : null}
      <ul className="grid gap-3">
        {tools?.map((tool) => (
          <li key={tool._id} className="rounded-lg border border-stone-200 bg-white p-4">
            <p className="font-semibold">{tool.name}</p>
            <p className="text-sm text-stone-600">{categoryLabel(tool.category)}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
