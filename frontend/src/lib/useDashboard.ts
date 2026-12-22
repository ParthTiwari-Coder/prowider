"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import type { DashboardResponse, ServiceId } from "./types";

const POLL_MS = 2500;
const TINT_MS = 5000;
export const PAGE_SIZE = 3;

interface Query {
  search: string;
  serviceId: ServiceId | null;
  page: number;
}

export function useDashboard({ search, serviceId, page }: Query, onPageOutOfRange: (max: number) => void) {
  const [snapshot, setSnapshot] = useState<{ key: string; data: DashboardResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [freshIds, setFreshIds] = useState<ReadonlySet<number>>(new Set());
  const [refreshCount, setRefreshCount] = useState(0);

  const previous = useRef<{ key: string; ids: Set<number> } | null>(null);
  const tintTimers = useRef(new Set<number>());
  const key = JSON.stringify([search, serviceId, page]);

  useEffect(() => {
    const timers = tintTimers.current;
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, []);

  useEffect(() => {
    // Each effect run owns one polling loop. Cleanup cancels it, so a stale
    // response can never overwrite the results of a newer filter or page.
    const controller = new AbortController();
    let timer: number | undefined;
    let busy = false;

    const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) });
    if (search) params.set("search", search);
    if (serviceId) params.set("service_id", String(serviceId));

    function tint(data: DashboardResponse) {
      const ids = new Set(data.providers.flatMap((p) => p.leads.map((lead) => lead.lead_id)));
      const before = previous.current;
      previous.current = { key, ids };
      // Only page 1 of an unchanged view: elsewhere, older rows shift in and are not new.
      if (!before || before.key !== key || page !== 1) return;

      const added = [...ids].filter((id) => !before.ids.has(id));
      if (added.length === 0) return;
      setFreshIds((current) => new Set([...current, ...added]));
      const timerId = window.setTimeout(() => {
        tintTimers.current.delete(timerId);
        setFreshIds((current) => new Set([...current].filter((id) => !added.includes(id))));
      }, TINT_MS);
      tintTimers.current.add(timerId);
    }

    async function poll() {
      window.clearTimeout(timer);
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = await apiFetch<DashboardResponse>(`/api/dashboard?${params}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        if (controller.signal.aborted) return;
        const maxPages = Math.max(1, ...data.providers.map((p) => p.pagination.total_pages));
        if (page > maxPages) {
          onPageOutOfRange(maxPages);
          return;
        }
        tint(data);
        setSnapshot({ key, data });
        setUpdatedAt(new Date());
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the dashboard.");
      } finally {
        busy = false;
      }
      // Scheduled only after the request finishes, so polls never overlap.
      timer = window.setTimeout(poll, POLL_MS);
    }

    const onVisibilityChange = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    poll();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [key, search, serviceId, page, refreshCount, onPageOutOfRange]);

  return {
    data: snapshot?.data ?? null,
    isStale: snapshot !== null && snapshot.key !== key,
    error,
    updatedAt,
    freshIds,
    refresh: () => setRefreshCount((n) => n + 1),
  };
}
