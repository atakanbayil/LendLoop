"use client";

import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { todayIn } from "@/convex/lib/dates";

/**
 * ADR-18: "today" in the app timezone, as the argument for time-dependent queries.
 * The timezone comes from Convex so there is one source of truth. The value is
 * re-checked every 30 s, so it rolls over within a minute of midnight (and
 * after the laptop wakes up), which re-runs every query that depends on it.
 * Returns undefined until the timezone has loaded; pass "skip" to queries then.
 */
export function useToday(): { today: string; timeZone: string } | undefined {
  const timeZone = useQuery(api.public.timeZone, {});
  const [today, setToday] = useState<string | undefined>();

  useEffect(() => {
    if (timeZone === undefined) return;
    const tick = () => setToday(todayIn(timeZone));
    tick();
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, [timeZone]);

  return timeZone !== undefined && today !== undefined ? { today, timeZone } : undefined;
}
