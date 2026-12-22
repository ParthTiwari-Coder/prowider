import Badge from "@/components/dashboard/Badge";
import LeadRow from "@/components/dashboard/LeadRow";
import { allocationRole } from "@/lib/rules";
import type { DashboardProvider } from "@/lib/types";

interface Props {
  provider: DashboardProvider;
  highlightedLeadId: number | null;
  freshIds: ReadonlySet<number>;
  expanded: ReadonlySet<string>;
  onHighlight: (leadId: number | null) => void;
  onToggle: (key: string) => void;
}

export default function ProviderCard(props: Props) {
  const { provider, highlightedLeadId, freshIds, expanded, onHighlight, onToggle } = props;
  const used = provider.monthly_quota ? provider.used_quota / provider.monthly_quota : 1;
  const barColor = used >= 1 ? "bg-rose-600" : used >= 0.8 ? "bg-amber-500" : "bg-blue-700";

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{provider.name}</h2>
          <p className="text-xs text-slate-600">Services: {provider.services.join(", ")}</p>
          <p className="text-xs text-slate-500">{allocationRole(provider.id)}</p>
        </div>
        <div className="flex gap-1.5">
          <Badge tone={provider.is_active ? "emerald" : "rose"}>
            {provider.is_active ? "Active" : "Inactive"}
          </Badge>
          <Badge tone={provider.subscription_status === "ACTIVE" ? "emerald" : "slate"}>
            {provider.subscription_status === "ACTIVE" ? "Subscribed" : "Not subscribed"}
          </Badge>
        </div>
      </header>

      <div className="mt-4">
        <div className="flex justify-between text-xs">
          <span className="text-slate-500">Monthly quota</span>
          <span className="font-mono font-semibold tabular-nums">
            {provider.used_quota}/{provider.monthly_quota}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`${provider.name} monthly quota`}
          aria-valuemin={0}
          aria-valuemax={provider.monthly_quota}
          aria-valuenow={provider.used_quota}
          className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"
        >
          <div className={`h-full ${barColor}`} style={{ width: `${Math.min(used, 1) * 100}%` }} />
        </div>
        <div className="mt-1.5 flex justify-between text-xs text-slate-500">
          <span>
            Remaining: <span className="font-mono tabular-nums text-slate-900">{provider.remaining_quota}</span>
          </span>
          <span>
            Total received: <span className="font-mono tabular-nums text-slate-900">{provider.total_leads}</span>
          </span>
        </div>
      </div>

      {provider.leads.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
          No leads match this view.
        </p>
      ) : (
        <ul className="mt-4 space-y-2">
          {provider.leads.map((lead) => {
            const key = `${provider.id}-${lead.lead_id}`;
            return (
              <LeadRow
                key={lead.lead_id}
                lead={lead}
                highlighted={highlightedLeadId === lead.lead_id}
                fresh={freshIds.has(lead.lead_id)}
                expanded={expanded.has(key)}
                onHighlight={onHighlight}
                onToggle={() => onToggle(key)}
              />
            );
          })}
        </ul>
      )}
    </article>
  );
}
