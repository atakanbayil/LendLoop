import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "./StatusBadge";
import { ToolPhoto, type ToolImage } from "./ToolPhoto";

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
  status,
  image,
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
  /** Badge to show when the card is not about availability (My listings). */
  status?: string;
  image?: ToolImage | null;
  children?: ReactNode;
}) {
  const badge = status ?? (available === undefined ? null : available ? "available" : phase === "out" || phase === undefined ? "out" : phase);
  return (
    <Card>
      <ToolPhoto image={image} alt={name} />
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>{name}</CardTitle>
          <CardDescription>
            {categoryLabel(category)}
            {condition ? ` · ${condition}` : ""}
            {ownerName ? ` · ${ownerName}` : ""}
          </CardDescription>
        </div>
        <div className="flex flex-col items-end gap-1">
          {badge ? <StatusBadge status={badge} /> : null}
          {trustedLender ? <StatusBadge status="trusted" /> : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {available !== undefined && !available ? (
          <p className="text-sm text-stone-700">{availabilityLabel(available, phase, from, until)}</p>
        ) : null}
        {children}
      </CardContent>
    </Card>
  );
}
