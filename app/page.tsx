"use client";

import { SignInButton } from "@clerk/nextjs";
import { useConvexAuth, usePaginatedQuery } from "convex/react";
import { Wrench } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CategoryFilter, type Category } from "@/components/CategoryFilter";
import { EmptyState } from "@/components/EmptyState";
import { LoadMore } from "@/components/LoadMore";
import { categoryLabel } from "@/components/ToolCard";
import { ToolPhoto } from "@/components/ToolPhoto";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToday } from "@/lib/useToday";

export default function Home() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [category, setCategory] = useState<Category | undefined>();
  const clock = useToday();
  // Pages over active tools; a page can come back with fewer available ones (ADR-21).
  const tools = usePaginatedQuery(api.public.listAvailableTools, clock ? { category, today: clock.today } : "skip", { initialNumItems: 24 });

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold text-stone-900">LendLoop</h1>
          <p className="mt-2 text-lg text-stone-700">Borrow what you need. Lend what you don&apos;t.</p>
        </div>
        {isLoading ? null : isAuthenticated ? (
          <Link className={buttonVariants({ variant: "primary" })} href="/tools">
            Open the board
          </Link>
        ) : (
          <SignInButton mode="modal">
            <Button variant="primary">Sign in to lend or borrow</Button>
          </SignInButton>
        )}
      </header>
      <CategoryFilter value={category} onChange={setCategory} />
      {tools.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading tools…</p> : null}
      {tools.status === "Exhausted" && tools.results.length === 0 ? (
        <EmptyState icon={Wrench} title="No tools are available right now.">
          {isAuthenticated ? (
            <Link className="font-medium text-emerald-800 underline underline-offset-2" href="/listings">
              List a tool
            </Link>
          ) : null}
        </EmptyState>
      ) : null}
      {tools.results.length > 0 ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.results.map((tool) => (
            <li key={tool._id} className="min-w-0">
              <Card className="h-full">
                <ToolPhoto image={tool.image} alt={tool.name} />
                <CardHeader className="pb-4">
                  <div className="min-w-0">
                    <CardTitle>{tool.name}</CardTitle>
                    <CardDescription>{categoryLabel(tool.category)}</CardDescription>
                  </div>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      <LoadMore status={tools.status} loadMore={tools.loadMore} />
    </main>
  );
}
