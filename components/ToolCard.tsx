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

// Labels come from the server's derived phase, never from local date math (INV-07).
function availabilityLabel(
  available: boolean,
  phase: string | undefined,
  from: string | undefined,
  until: string | undefined,
) {
  if (available) return "Available";
  switch (phase) {
    case "reserved":
      return `Reserved ${from} to ${until}`;
    case "overdue":
      return `Overdue: was due back ${until}`;
    case "removed":
      return "No longer listed";
    default:
      return `On loan until ${until}`;
  }
}

export function ToolCard({
  name,
  category,
  condition,
  ownerName,
  trustedLender,
  available,
  phase,
  from,
  until,
  children,
}: {
  name: string;
  category: string;
  condition?: string;
  ownerName?: string;
  trustedLender?: boolean;
  available?: boolean;
  phase?: "available" | "reserved" | "out" | "overdue" | "removed";
  from?: string;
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
        <p className="mt-2 text-sm">{availabilityLabel(available, phase, from, until)}</p>
      ) : null}
      {children}
    </article>
  );
}
