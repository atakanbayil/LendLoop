import { cva, type VariantProps } from "class-variance-authority";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const alertVariants = cva("flex items-start gap-2 rounded-lg border p-3 text-sm", {
  variants: {
    tone: {
      info: "border-stone-300 bg-stone-50 text-stone-800",
      success: "border-emerald-300 bg-emerald-50 text-emerald-900",
      error: "border-red-300 bg-red-50 text-red-900",
    },
  },
  defaultVariants: { tone: "info" },
});

const icons = { info: Info, success: CircleCheck, error: CircleAlert };

export function Alert({ className, tone, children, ...props }: HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>) {
  const Icon = icons[tone ?? "info"];
  return (
    <div className={cn(alertVariants({ tone }), className)} {...props}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
