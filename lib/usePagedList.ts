"use client";

import { usePaginatedQuery } from "convex/react";
import type { PaginatedQueryArgs, PaginatedQueryReference } from "convex/react";
import { useEffect, useState } from "react";
import { gaveUpLooking, isEmpty, PAGE_SIZE, shouldAutoLoad } from "@/lib/pagedList";

/**
 * usePaginatedQuery plus the list rules in lib/pagedList.ts (ADR-24): while a
 * server-side filter leaves fewer than a page of visible rows, the next page is
 * fetched automatically, up to MAX_AUTO_LOADS pages; `empty` is true only once
 * every page is read with no row; `gaveUp` says the automatic pages found
 * nothing and more remain.
 */
export function usePagedList<Query extends PaginatedQueryReference>(
  query: Query,
  args: PaginatedQueryArgs<Query> | "skip",
  pageSize = PAGE_SIZE,
) {
  const list = usePaginatedQuery(query, args, { initialNumItems: pageSize });
  // The count restarts whenever the arguments change (a new category, a new day).
  const key = args === "skip" ? "skip" : JSON.stringify(args);
  const [auto, setAuto] = useState({ key, count: 0 });
  const state = { status: list.status, visible: list.results.length, autoLoads: auto.key === key ? auto.count : 0, pageSize };
  const { loadMore } = list;
  const next = shouldAutoLoad(state);
  useEffect(() => {
    if (!next) return;
    loadMore(pageSize);
    // The effect drives Convex's pagination (an external system); the count can
    // only grow after the request went out, and `next` turns false right after,
    // so this renders once more per automatic page, at most MAX_AUTO_LOADS times.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAuto((previous) => ({ key, count: (previous.key === key ? previous.count : 0) + 1 }));
  }, [next, key, loadMore, pageSize]);
  return { ...list, empty: isEmpty(state), gaveUp: gaveUpLooking(state) };
}
