import type { ReactNode } from "react";
import { StatusBadge } from "./StatusBadge";

const categoryLabels: Record<string, string> = {
  power_tools: "Power tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  other: "Other",
};

export function categoryLabel(category: string) {
  return categoryLabels[category] ?? category;
}

export function ToolCard({
  name,
  category,
  condition,
  ownerName,
  trustedLender,
  available,
  until,
  children,
}: {
  name: string;
  category: string;
  condition?: string;
  ownerName?: string;
  trustedLender?: boolean;
  available?: boolean;
  until?: string;
  children?: ReactNode;
}) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{name}</h2>
          <p className="text-sm text-stone-600">
            {categoryLabel(category)}
            {condition ? ` · ${condition}` : ""}
            {ownerName ? ` · ${ownerName}` : ""}
          </p>
        </div>
        {trustedLender ? <StatusBadge status="trusted" /> : null}
      </div>
      {available !== undefined ? (
        <p className="mt-2 text-sm">
          {available ? "Available" : `On loan until ${until}`}
        </p>
      ) : null}
      {children}
    </article>
  );
}
