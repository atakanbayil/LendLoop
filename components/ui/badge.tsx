import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

// Each tone is a 100-tint background with 800/900 text, at least 8:1 contrast
// (WCAG AA needs 4.5:1). Tone is never the only cue: StatusBadge adds an icon
// and a text label.
export const badgeVariants = cva(
  "inline-flex min-h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-sm font-medium",
  {
    variants: {
      tone: {
        amber: "bg-amber-100 text-amber-900",
        sky: "bg-sky-100 text-sky-900",
        indigo: "bg-indigo-100 text-indigo-900",
        red: "bg-red-100 text-red-900",
        emerald: "bg-emerald-100 text-emerald-900",
        stone: "bg-stone-100 text-stone-800",
      },
    },
    defaultVariants: { tone: "stone" },
  },
);

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
