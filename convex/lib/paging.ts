// The server decides how much one page reads (ADR-24). Clients send
// paginationOpts; every paginated query passes them through capped().

/** Most rows one page returns, whatever a client asks for. Our client asks for 10 to 24. */
export const MAX_PAGE_SIZE = 100;

/** paginationOpts with numItems clamped to 1..MAX_PAGE_SIZE. */
export function capped<T extends { numItems: number }>(opts: T): T {
  const asked = Number.isFinite(opts.numItems) ? Math.floor(opts.numItems) : MAX_PAGE_SIZE;
  return { ...opts, numItems: Math.min(Math.max(asked, 1), MAX_PAGE_SIZE) };
}
