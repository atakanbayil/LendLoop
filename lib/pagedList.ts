// What a paginated list does with a short or empty page (ADR-24). Pure, so the
// rule is tested against real Convex pages without rendering React.
//
// A server-side filter (available today, deleted owner) can remove some or all
// rows of a page while more pages follow. The list keeps fetching the next page
// by itself until a page's worth of rows is visible, the list is done, or it
// made MAX_AUTO_LOADS automatic loads; it says "nothing here" only once every
// page is read.
import type { PaginationStatus } from "convex/react";

/** Rows asked for per page by every list. */
export const PAGE_SIZE = 24;

/** Automatic loads a list makes on its own before it leaves the choice to the user. */
export const MAX_AUTO_LOADS = 10;

export type PageState = { status: PaginationStatus; visible: number; autoLoads: number; pageSize: number };

/** Whether the list should fetch the next page by itself, without a click. */
export function shouldAutoLoad(state: PageState): boolean {
  return state.status === "CanLoadMore" && state.visible < state.pageSize && state.autoLoads < MAX_AUTO_LOADS;
}

/** Whether to show "nothing here": only once every page is read and none had a row. */
export function isEmpty(state: Pick<PageState, "status" | "visible">): boolean {
  return state.status === "Exhausted" && state.visible === 0;
}

/** Whether the list stopped loading by itself with nothing to show yet; the UI says so next to "Load more". */
export function gaveUpLooking(state: Omit<PageState, "pageSize">): boolean {
  return state.status === "CanLoadMore" && state.visible === 0 && state.autoLoads >= MAX_AUTO_LOADS;
}
