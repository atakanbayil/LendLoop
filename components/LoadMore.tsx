"use client";

import type { PaginationStatus } from "convex/react";
import { Button } from "@/components/ui/button";

/** "Load more" for a paginated list (ADR-21); renders nothing once every page is loaded. */
export function LoadMore({ status, loadMore, step = 24 }: { status: PaginationStatus; loadMore: (n: number) => void; step?: number }) {
  if (status === "LoadingMore") return <p className="text-sm text-stone-700">Loading more…</p>;
  if (status !== "CanLoadMore") return null;
  return (
    <Button className="w-fit" onClick={() => loadMore(step)}>
      Load more
    </Button>
  );
}
