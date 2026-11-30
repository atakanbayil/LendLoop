import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, MouseEvent } from "react";
import { cn } from "@/lib/cn";

// Disabled is its own look, not a faded copy of the enabled one: pale fill,
// dashed border, no shadow, not-allowed cursor: a disabled button must never look clickable.
export const buttonVariants = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800",
  {
    variants: {
      variant: {
        primary: "bg-stone-900 text-white shadow-sm hover:bg-stone-700",
        secondary: "border border-stone-400 bg-white text-stone-900 shadow-sm hover:bg-stone-100",
        danger: "border border-red-700 bg-white text-red-700 shadow-sm hover:bg-red-50",
        disabled: "cursor-not-allowed border border-dashed border-stone-400 bg-stone-100 text-stone-600 shadow-none",
      },
    },
    defaultVariants: { variant: "secondary" },
  },
);

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> &
  Omit<VariantProps<typeof buttonVariants>, "variant"> & {
    variant?: "primary" | "secondary" | "danger";
    /** Rendered with aria-disabled so it stays focusable; clicks are ignored. */
    disabled?: boolean;
  };

export function Button({ className, variant, disabled = false, onClick, type = "button", ...props }: Props) {
  return (
    <button
      {...props}
      type={type}
      aria-disabled={disabled || undefined}
      className={cn(buttonVariants({ variant: disabled ? "disabled" : variant }), className)}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    />
  );
}
