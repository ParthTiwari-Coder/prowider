import Badge from "@/components/dashboard/Badge";
import type { DashboardLead } from "@/lib/types";

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

interface Props {
  lead: DashboardLead;
  highlighted: boolean;
  fresh: boolean;
  expanded: boolean;
  onHighlight: (leadId: number | null) => void;
  onToggle: () => void;
}

export default function LeadRow({ lead, highlighted, fresh, expanded, onHighlight, onToggle }: Props) {
  const tone = highlighted
    ? "bg-blue-50 ring-2 ring-inset ring-blue-700 border-transparent"
    : fresh
      ? "bg-blue-50 border-blue-200"
      : "bg-white border-slate-200";

  return (
    <li
      onMouseEnter={() => onHighlight(lead.lead_id)}
      onMouseLeave={() => onHighlight(null)}
      onClick={() => onHighlight(lead.lead_id)}
      onFocus={() => onHighlight(lead.lead_id)}
      onBlur={() => onHighlight(null)}
      className={`rounded-lg border p-3 text-sm ${tone}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 break-words">
          <span className="font-semibold">{lead.customer_name}</span>
          <span className="ml-2 font-mono text-xs tabular-nums text-slate-600">{lead.mobile_number}</span>
        </p>
        <time dateTime={lead.assigned_at} className="text-xs tabular-nums text-slate-500">
          {dateFormat.format(new Date(lead.assigned_at))}
        </time>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span>{lead.city}</span>
        <Badge tone="slate">{lead.service_name}</Badge>
        {lead.notification_status === "SENT" && <Badge tone="emerald">SENT</Badge>}
        {lead.notification_status === "FAILED" && <Badge tone="rose">FAILED</Badge>}
        {lead.notification_status === null && <Badge tone="slate">Not recorded</Badge>}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="mt-1.5 block w-full cursor-pointer text-left text-slate-600"
      >
        <span className={expanded ? "block whitespace-pre-wrap break-words" : "line-clamp-1 break-all"}>
          {lead.description}
        </span>
      </button>
    </li>
  );
}
