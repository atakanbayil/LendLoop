"use client";

import type { PaginationStatus } from "convex/react";
import { Button } from "@/components/ui/button";

/**
 * "Load more" for a paginated list (ADR-21, ADR-24); renders nothing once every
 * page is loaded. `gaveUp` is set when the list fetched its automatic pages and
 * still has nothing to show: it says so instead of looking empty.
 */
export function LoadMore({
  status,
  loadMore,
  step = 24,
  gaveUp = false,
}: {
  status: PaginationStatus;
  loadMore: (n: number) => void;
  step?: number;
  gaveUp?: boolean;
}) {
  if (status === "LoadingMore") return <p className="text-sm text-stone-700">Loading more…</p>;
  if (status !== "CanLoadMore") return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {gaveUp ? <p className="text-sm text-stone-700">Nothing to show in the pages checked so far.</p> : null}
      <Button className="w-fit" onClick={() => loadMore(step)}>
        Load more
      </Button>
    </div>
  );
}
