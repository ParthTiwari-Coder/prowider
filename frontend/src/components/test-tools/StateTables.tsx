import Badge from "@/components/dashboard/Badge";
import { formatDateTime } from "@/lib/format";
import type { AdminOverviewResponse } from "@/lib/types";

const mono = "font-mono tabular-nums";

function Table({ title, headers, rows }: { title: string; headers: string[]; rows: React.ReactNode[][] }) {
  const empty = rows.length === 0;

  return (
    <div className="w-full min-w-0 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className={`rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 ${mono}`}>
          {rows.length}
        </span>
        {empty && <span className="text-xs text-slate-500 sm:ml-auto">Nothing to show.</span>}
      </div>
      {!empty && (
        <div className="mt-2 max-h-[26rem] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white text-slate-500">
              <tr>
                {headers.map((header) => (
                  <th key={header} className="whitespace-nowrap py-2 pr-3 font-medium">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, row) => (
                <tr key={row} className="border-t border-slate-100 align-top">
                  {cells.map((cell, column) => (
                    <td key={column} className="whitespace-nowrap py-2 pr-3">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Long sentences may wrap; everything else stays on one line.
const wrapping = "block min-w-64 whitespace-normal";

const paymentTone = { SUCCESS: "emerald", PENDING: "amber", FAILED: "rose" } as const;

export default function StateTables({
  overview,
  totals,
}: {
  overview: AdminOverviewResponse;
  totals: Map<number, number>; // total_leads comes from /api/dashboard
}) {
  const providerName = (id: number) => `Provider ${id}`;

  return (
    <div className="space-y-4">
      <Table
        title="Provider Quotas & Status"
        headers={["Provider", "Status", "Subscription", "Used", "Remaining", "Total"]}
        rows={overview.providers.map((p) => [
          p.name,
          <Badge key="a" tone={p.is_active ? "emerald" : "rose"}>{p.is_active ? "Active" : "Inactive"}</Badge>,
          <Badge key="s" tone={p.subscription_status === "ACTIVE" ? "emerald" : "slate"}>
            {p.subscription_status === "ACTIVE" ? "Subscribed" : "Not subscribed"}
          </Badge>,
          <span key="u" className={mono}>{p.used_quota}/{p.monthly_quota}</span>,
          <span key="r" className={mono}>{p.remaining_quota}</span>,
          <span key="t" className={mono}>{totals.get(p.id) ?? "—"}</span>,
        ])}
      />
      <Table
        title="Pending Lead Allocations"
        headers={["Lead", "Customer", "Mobile", "Service", "Reason", "Created"]}
        rows={overview.pending_leads.map((lead) => [
          <span key="i" className={mono}>#{lead.id}</span>,
          lead.customer_name,
          <span key="m" className={mono}>{lead.mobile_number}</span>,
          `Service ${lead.service_id}`,
          <span key="w" className={wrapping}>{lead.pending_reason ?? "—"}</span>,
          formatDateTime(lead.created_at),
        ])}
      />
      <Table
        title="Failed Notifications"
        headers={["Lead", "Provider", "Status", "Attempts", "Details"]}
        rows={overview.failed_notifications.map((n) => [
          <span key="i" className={mono}>#{n.lead_id}</span>,
          n.provider_name,
          <Badge key="s" tone="rose">FAILED</Badge>,
          <span key="a" className={mono}>{n.attempts}</span>,
          <span key="w" className={wrapping}>{n.error_message ?? "—"}</span>,
        ])}
      />
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <Table
          title="Recent Payments"
          headers={["Payment", "Provider", "Amount", "Status", "Updated"]}
          rows={overview.payments.map((p) => [
            <span key="i" className={mono}>#{p.id}</span>,
            providerName(p.provider_id),
            <span key="a" className={mono}>₹{Number(p.amount)}</span>,
            <Badge key="s" tone={paymentTone[p.status]}>{p.status}</Badge>,
            formatDateTime(p.updated_at),
          ])}
        />
        <Table
          title="Recent Payment Events"
          headers={["Event ID", "Payment", "Type", "Outcome", "Processed"]}
          rows={overview.payment_events.map((event) => [
            <span key="i" className={mono} title={event.event_id}>{event.event_id.slice(0, 10)}…</span>,
            <span key="p" className={mono}>{event.payment_id ? `#${event.payment_id}` : "—"}</span>,
            event.event_type.replace("payment.", ""),
            event.status.replace("PROCESSED_", ""),
            formatDateTime(event.processed_at),
          ])}
        />
      </div>
    </div>
  );
}
