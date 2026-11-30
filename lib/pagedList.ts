// What a paginated list does with a short or empty page. Pure, so the rule is
// tested against real Convex pages without rendering React. This file states
// today's behaviour (no automatic loads; "empty" as soon as a page arrived with
// no rows, the rule half of the lists use) so the next commit can fix it.
import type { PaginationStatus } from "convex/react";

/** Rows asked for per page by every list. */
export const PAGE_SIZE = 24;

/** Automatic loads a list makes on its own before it leaves the choice to the user. */
export const MAX_AUTO_LOADS = 0;

export type PageState = { status: PaginationStatus; visible: number; autoLoads: number };

/** Whether the list should fetch the next page by itself, without a click. */
export function shouldAutoLoad(state: PageState): boolean {
  return state.status === "CanLoadMore" && state.visible === 0 && state.autoLoads < MAX_AUTO_LOADS;
}

/** Whether to show "nothing here": only once every page is read and none had a row. */
export function isEmpty(state: Pick<PageState, "status" | "visible">): boolean {
  return state.status !== "LoadingFirstPage" && state.visible === 0;
}
