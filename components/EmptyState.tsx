import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-stone-300 bg-white px-4 py-10 text-center">
      <Icon aria-hidden className="size-8 text-stone-500" />
      <p className="font-medium text-stone-900">{title}</p>
      {children ? <div className="text-sm text-stone-700">{children}</div> : null}
    </div>
  );
}
