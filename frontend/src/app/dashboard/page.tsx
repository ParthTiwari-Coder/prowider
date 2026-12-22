"use client";

import { useEffect, useState } from "react";
import ProviderCard from "@/components/dashboard/ProviderCard";
import type { ServiceId } from "@/lib/types";
import { useDashboard } from "@/lib/useDashboard";

const FILTERS: { label: string; value: ServiceId | null }[] = [
  { label: "All", value: null },
  { label: "Service 1", value: 1 },
  { label: "Service 2", value: 2 },
  { label: "Service 3", value: 3 },
];

const buttonClass =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

export default function DashboardPage() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceId, setServiceId] = useState<ServiceId | null>(null);
  const [page, setPage] = useState(1);
  const [highlightedLeadId, setHighlightedLeadId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const next = searchInput.trim();
    if (next === search) return;
    const timer = window.setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  // setPage is stable, so it does not restart the polling loop.
  const { data, isStale, error, updatedAt, freshIds, refresh } = useDashboard(
    { search, serviceId, page },
    setPage,
  );

  function selectService(value: ServiceId | null) {
    setServiceId(value);
    setPage(1);
  }

  function toggleExpanded(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  const providers = data?.providers ?? [];
  const totalPages = Math.max(1, ...providers.map((p) => p.pagination.total_pages));
  const active = providers.filter((p) => p.is_active);
  const atLimit = active.filter((p) => p.used_quota >= p.monthly_quota).length;

  const kpis = [
    { label: "Active Providers", value: data && `${active.length} / ${providers.length}`, warn: "" },
    { label: "Providers at Limit", value: data && atLimit, warn: atLimit ? "amber" : "" },
    {
      label: "Pending Allocations",
      value: data && data.pending_leads_count,
      warn: data?.pending_leads_count ? "amber" : "",
    },
    {
      label: "Failed Notifications",
      value: data && data.failed_notifications_count,
      warn: data?.failed_notifications_count ? "rose" : "",
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Provider Dashboard</h1>
        <div className="flex flex-wrap items-center gap-3">
          <span
            role="status"
            className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
              error
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-slate-200 bg-white text-slate-600"
            }`}
          >
            <span
              aria-hidden
              className={`h-2 w-2 rounded-full ${error ? "bg-amber-500" : data ? "bg-emerald-500" : "bg-slate-300"}`}
            />
            {error ? "Sync paused — retrying" : data ? "Live • Auto-syncs every 2.5s" : "Connecting to server..."}
          </span>
          {updatedAt && (
            <span className="font-mono text-xs tabular-nums text-slate-500">
              Updated {updatedAt.toLocaleTimeString("en-IN")}
            </span>
          )}
          <button type="button" onClick={refresh} className={buttonClass}>
            Refresh
          </button>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className={`rounded-xl border p-4 ${
              kpi.warn === "amber"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : kpi.warn === "rose"
                  ? "border-rose-200 bg-rose-50 text-rose-800"
                  : "border-slate-200 bg-white"
            }`}
          >
            <dt className="text-xs font-medium text-slate-500">{kpi.label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{kpi.value ?? "—"}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <input
          type="search"
          aria-label="Search leads"
          placeholder="Search name, mobile, city or description"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-700/20 sm:w-72"
        />
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((filter) => (
            <button
              key={filter.label}
              type="button"
              aria-pressed={serviceId === filter.value}
              onClick={() => selectService(filter.value)}
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                serviceId === filter.value
                  ? "bg-blue-700 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="text-sm tabular-nums text-slate-600">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className={buttonClass}
            disabled={isStale || page >= totalPages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      </div>
      {page > 1 && (
        <p className="mt-2 text-xs text-slate-500">New leads appear on page 1.</p>
      )}

      {!data ? (
        <p className="mt-8 text-center text-sm text-slate-500">{error ?? "Loading providers..."}</p>
      ) : (
        <div className={`mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-2 ${isStale ? "opacity-60" : ""}`}>
          {providers.map((provider) => (
            <ProviderCard
              key={provider.id}
              provider={provider}
              highlightedLeadId={highlightedLeadId}
              freshIds={freshIds}
              expanded={expanded}
              onHighlight={setHighlightedLeadId}
              onToggle={toggleExpanded}
            />
          ))}
        </div>
      )}
    </div>
  );
}
