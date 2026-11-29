"use client";

import { cn } from "@/lib/cn";
import { categoryLabel } from "./ToolCard";

export const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;
export type Category = (typeof categories)[number];

export function CategoryFilter({ value, onChange }: { value: Category | undefined; onChange: (next: Category | undefined) => void }) {
  const chip = (active: boolean) =>
    cn(
      "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800",
      active ? "border-stone-900 bg-stone-900 text-white" : "border-stone-400 bg-white text-stone-800 hover:bg-stone-100",
    );
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
      <button type="button" className={chip(value === undefined)} aria-pressed={value === undefined} onClick={() => onChange(undefined)}>
        All
      </button>
      {categories.map((item) => (
        <button key={item} type="button" className={chip(value === item)} aria-pressed={value === item} onClick={() => onChange(item)}>
          {categoryLabel(item)}
        </button>
      ))}
    </div>
  );
}
