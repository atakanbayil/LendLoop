import {
  ArrowLeftRight,
  CalendarCheck,
  CircleCheck,
  CircleHelp,
  CircleSlash,
  Clock,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";

type Tone = "amber" | "sky" | "indigo" | "red" | "emerald" | "stone";

// Colour + icon + text for every status, so colour is never the only cue.
const styles: Record<string, { label: string; tone: Tone; icon: LucideIcon }> = {
  requested: { label: "Requested", tone: "amber", icon: Clock },
  pending: { label: "Pending", tone: "amber", icon: Clock },
  approved: { label: "Approved", tone: "sky", icon: CalendarCheck },
  reserved: { label: "Reserved", tone: "sky", icon: CalendarCheck },
  out: { label: "On loan", tone: "indigo", icon: ArrowLeftRight },
  overdue: { label: "Overdue", tone: "red", icon: TriangleAlert },
  returned: { label: "Returned", tone: "emerald", icon: CircleCheck },
  available: { label: "Available", tone: "emerald", icon: CircleCheck },
  active: { label: "Active", tone: "emerald", icon: CircleCheck },
  declined: { label: "Declined", tone: "stone", icon: CircleSlash },
  cancelled: { label: "Cancelled", tone: "stone", icon: CircleSlash },
  expired: { label: "Expired", tone: "stone", icon: CircleSlash },
  removed: { label: "Removed", tone: "stone", icon: CircleSlash },
  sent: { label: "Sent", tone: "emerald", icon: CircleCheck },
  failed: { label: "Failed", tone: "red", icon: TriangleAlert },
  skipped: { label: "Skipped", tone: "stone", icon: CircleSlash },
  claimed: { label: "Claimed", tone: "sky", icon: Clock },
  uncertain: { label: "Uncertain", tone: "amber", icon: CircleHelp },
  trusted: { label: "Trusted lender", tone: "emerald", icon: ShieldCheck },
};

export function StatusBadge({ status }: { status: string }) {
  const style = styles[status] ?? { label: status, tone: "stone" as const, icon: CircleHelp };
  const Icon = style.icon;
  return (
    <Badge tone={style.tone}>
      <Icon aria-hidden className="size-3.5" />
      {style.label}
    </Badge>
  );
}
