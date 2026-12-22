"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import ActionLog, { LogEntry, Tone } from "@/components/test-tools/ActionLog";
import StateTables from "@/components/test-tools/StateTables";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  AdminOverviewResponse,
  DashboardResponse,
  EnquiryResponse,
  Provider,
  ServiceId,
  SimulateWebhookResponse,
  SubscribeResponse,
  WebhookAttempt,
  WebhookMode,
} from "@/lib/types";

const STORAGE_KEY = "prowider-admin-key";
const BURST_TIMEOUT_MS = 90_000; // bursts queue on database row locks

const primary =
  "min-h-10 rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "min-h-10 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
const field = "h-10 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";

interface Outcome {
  status: string;
  tone: Tone;
  lines: string[];
  raw: unknown;
}

interface SystemState {
  overview: AdminOverviewResponse;
  totals: Map<number, number>;
}

async function loadSystemState(key: string): Promise<SystemState> {
  const [overview, dashboard] = await Promise.all([
    apiFetch<AdminOverviewResponse>("/api/admin/overview", { headers: { "X-Admin-Key": key } }),
    apiFetch<DashboardResponse>("/api/dashboard?page_size=1"),
  ]);
  return { overview, totals: new Map(dashboard.providers.map((p) => [p.id, p.total_leads])) };
}

function randomMobiles(count: number): string[] {
  const numbers = new Set<string>();
  while (numbers.size < count) {
    numbers.add(`9${Math.floor(Math.random() * 1e9).toString().padStart(9, "0")}`);
  }
  return [...numbers];
}

// The backend only honours failure simulation when the admin key is sent.
function createLead(mobile: string, serviceId: ServiceId, failKey: string | null, signal?: AbortSignal) {
  return apiFetch<EnquiryResponse>("/api/enquiries", {
    method: "POST",
    signal,
    headers: failKey ? { "X-Admin-Key": failKey } : undefined,
    body: JSON.stringify({
      customer_name: "Test Customer",
      mobile_number: mobile,
      city: "Mumbai",
      service_id: serviceId,
      description: "Test lead generated from the Testing Panel",
      simulate_email_failure: failKey !== null,
    }),
  });
}

function describeAttempt({ http_status, response }: WebhookAttempt): string {
  if ("detail" in response) return `${http_status}: ${response.detail}`;
  const quota = response.provider
    ? ` (quota ${response.provider.used_quota}/${response.provider.monthly_quota})`
    : "";
  return `${http_status}: ${response.message}${quota}`;
}

export default function TestToolsPage() {
  const [adminKey, setAdminKey] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [keyInput, setKeyInput] = useState("");
  const [gateError, setGateError] = useState<string | null>(null);

  const [system, setSystem] = useState<SystemState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const [serviceId, setServiceId] = useState<ServiceId>(1);
  const [failEmail, setFailEmail] = useState(false);
  const [providerId, setProviderId] = useState(1);
  const [payment, setPayment] = useState<{ id: number; providerId: number } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const nextLogId = useRef(1);
  const latestLoad = useRef(0);

  const lock = useCallback((message: string | null = null) => {
    sessionStorage.removeItem(STORAGE_KEY);
    latestLoad.current += 1; // discard any load still in flight
    setAdminKey(null);
    setSystem(null);
    setLog([]);
    setPayment(null);
    setConfirmReset(false);
    setGateError(message);
  }, []);

  const refresh = useCallback(
    async (key: string) => {
      const load = ++latestLoad.current;
      try {
        const next = await loadSystemState(key);
        if (load !== latestLoad.current) return;
        setSystem(next);
        setStateError(null);
      } catch (error) {
        if (load !== latestLoad.current) return;
        if (error instanceof ApiError && error.status === 401) lock("Invalid admin key");
        else setStateError(error instanceof Error ? error.message : "Could not load system state.");
      }
    },
    [lock],
  );

  const unlock = useCallback(async (key: string) => {
    setChecking(true);
    setGateError(null);
    try {
      const next = await loadSystemState(key);
      sessionStorage.setItem(STORAGE_KEY, key);
      setSystem(next);
      setStateError(null);
      setAdminKey(key);
      setKeyInput("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        sessionStorage.removeItem(STORAGE_KEY);
        setGateError("Invalid admin key");
      } else {
        setGateError(error instanceof Error ? error.message : "Could not verify the key.");
      }
    } finally {
      setChecking(false);
    }
  }, []);

  // sessionStorage only exists in the browser, so read it after mounting.
  useEffect(() => {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved) unlock(saved);
    else setChecking(false);
  }, [unlock]);

  async function runAction(title: string, action: (key: string) => Promise<Outcome>) {
    if (!adminKey) return;
    setBusy(title);
    const started = performance.now();
    let outcome: Outcome;
    try {
      outcome = await action(adminKey);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setBusy(null);
        lock("Invalid admin key");
        return;
      }
      const status = error instanceof ApiError ? error.status : 0;
      const message = error instanceof Error ? error.message : "Unknown error";
      outcome = {
        status: status ? `HTTP ${status}` : "No response",
        tone: "rose",
        lines: [message],
        raw: { error: message, status },
      };
    }
    const entry: LogEntry = {
      ...outcome,
      id: nextLogId.current++,
      title,
      time: new Date(),
      ms: Math.round(performance.now() - started),
    };
    setLog((current) => [entry, ...current].slice(0, 5));
    await refresh(adminKey);
    setBusy(null);
  }

  function adminPost<T>(path: string, key: string, body?: unknown) {
    return apiFetch<T>(path, {
      method: "POST",
      headers: { "X-Admin-Key": key },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(BURST_TIMEOUT_MS),
    });
  }

  function generateOne() {
    runAction(`Generate 1 lead (Service ${serviceId})`, async (key) => {
      const lead = await createLead(randomMobiles(1)[0], serviceId, failEmail ? key : null);
      const allocated = lead.status === "ALLOCATED";
      const failed = lead.providers.filter((p) => p.notification_status === "FAILED").length;
      return {
        status: "HTTP 201",
        tone: allocated ? "emerald" : "amber",
        lines: [
          allocated
            ? `Lead #${lead.lead_id} allocated to ${lead.providers.map((p) => p.name).join(", ")}`
            : `Lead #${lead.lead_id} pending: ${lead.pending_reason}`,
          ...(failed ? [`${failed} notifications recorded as FAILED`] : []),
        ],
        raw: lead,
      };
    });
  }

  function generateBurst(count: number) {
    runAction(`Generate ${count} simultaneous leads`, async () => {
      const signal = AbortSignal.timeout(BURST_TIMEOUT_MS);
      const results = await Promise.allSettled(
        randomMobiles(count).map((mobile, i) => createLead(mobile, ((i % 3) + 1) as ServiceId, null, signal)),
      );
      const leads = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      const errors = results.flatMap((r) => (r.status === "rejected" ? [String(r.reason?.message)] : []));
      const allocated = leads.filter((lead) => lead.status === "ALLOCATED").length;
      const pending = leads.length - allocated;
      return {
        status: errors.length ? `${errors.length} failed` : "HTTP 201",
        tone: errors.length ? "rose" : pending ? "amber" : "emerald",
        lines: [
          `${allocated} Allocated · ${pending} Pending · ${errors.length} Errors`,
          ...(pending ? ["Pending is expected once quotas fill up or a mandatory provider is inactive."] : []),
          ...[...new Set(errors)],
        ],
        raw: { leads, errors },
      };
    });
  }

  function toggleProvider() {
    runAction(`Toggle Provider ${providerId}`, async (key) => {
      const provider = await adminPost<Provider>(`/api/admin/providers/${providerId}/toggle-active`, key);
      return {
        status: "HTTP 200",
        tone: provider.is_active ? "emerald" : "amber",
        lines: [`${provider.name} is now ${provider.is_active ? "Active" : "Inactive"}`],
        raw: provider,
      };
    });
  }

  function subscribe() {
    runAction(`Create subscription (Provider ${providerId})`, async () => {
      const created = await apiFetch<SubscribeResponse>("/api/subscribe", {
        method: "POST",
        body: JSON.stringify({ provider_id: providerId }),
      });
      setPayment({ id: created.payment_id, providerId: created.provider_id });
      return {
        status: "HTTP 201",
        tone: "amber",
        lines: [`Payment #${created.payment_id} is PENDING. Nothing is activated until a webhook confirms it.`],
        raw: created,
      };
    });
  }

  function simulate(mode: WebhookMode, title: string) {
    runAction(`${title} (Provider ${providerId})`, async (key) => {
      const paymentId = payment?.providerId === providerId ? payment.id : undefined;
      const result = await adminPost<SimulateWebhookResponse>("/api/admin/simulate-webhook", key, {
        provider_id: providerId,
        mode,
        payment_id: paymentId,
      });
      // A delivered payment is finished; a rejected signature leaves it pending.
      if (result.http_status === 200) setPayment(null);

      const processed = "processed" in result.response && result.response.processed;
      const first = result.first_attempt;
      return {
        status: `Webhook ${result.http_status}`,
        tone: result.http_status !== 200 ? "rose" : processed ? "emerald" : "amber",
        lines: [
          `Payment #${result.payment_id}`,
          ...(first
            ? [`First call → ${describeAttempt(first)}`, `Second call → ${describeAttempt(result)}`]
            : [describeAttempt(result)]),
        ],
        raw: result,
      };
    });
  }

  function retryPending() {
    runAction("Retry pending allocations", async (key) => {
      const result = await adminPost<{ allocated: number[]; still_pending: { lead_id: number; reason: string }[] }>(
        "/api/admin/retry-pending-leads",
        key,
      );
      return {
        status: "HTTP 200",
        tone: result.still_pending.length ? "amber" : "emerald",
        lines: [`${result.allocated.length} allocated · ${result.still_pending.length} still pending`],
        raw: result,
      };
    });
  }

  function retryNotifications() {
    runAction("Retry failed notifications", async (key) => {
      const result = await adminPost<{ retried: number }>("/api/admin/retry-notifications", key);
      return {
        status: "HTTP 200",
        tone: "emerald",
        lines: [`${result.retried} notifications sent. No new assignments are created.`],
        raw: result,
      };
    });
  }

  function resetDemo() {
    setConfirmReset(false);
    runAction("Reset demo data", async (key) => {
      const result = await adminPost<{ message: string }>("/api/admin/reset-demo", key);
      setPayment(null);
      return { status: "HTTP 200", tone: "emerald", lines: [result.message], raw: result };
    });
  }

  if (!adminKey) {
    return (
      <div className="mx-auto max-w-md px-4 py-10">
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            unlock(keyInput);
          }}
          className="rounded-xl border border-slate-200 bg-white p-5"
        >
          <h1 className="text-xl font-semibold">Testing Panel</h1>
          <p className="mt-1 text-sm text-slate-500">Enter the admin key to unlock the test tools.</p>
          <label className="mt-4 block text-sm font-medium">
            Admin Key
            <input
              type="password"
              required
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              className={`${field} mt-1 w-full`}
            />
          </label>
          {gateError && (
            <p role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 p-2 text-sm text-rose-800">
              {gateError}
            </p>
          )}
          <button type="submit" disabled={checking} className={`${primary} mt-4 w-full`}>
            {checking ? "Checking..." : "Unlock"}
          </button>
        </form>
      </div>
    );
  }

  const selected = system?.overview.providers.find((p) => p.id === providerId);
  const disabled = busy !== null;

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Testing Panel</h1>
        <button type="button" onClick={() => lock()} disabled={disabled} className={secondary}>
          Lock Panel
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-3 lg:col-span-7">
          {busy && (
            <p role="status" className="flex items-center gap-2 text-sm text-blue-700">
              <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-blue-700 border-t-transparent" />
              Running: {busy}
            </p>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold">Lead &amp; Concurrency Generator</h2>
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <select
                aria-label="Service for the test lead"
                value={serviceId}
                onChange={(e) => setServiceId(Number(e.target.value) as ServiceId)}
                className={field}
              >
                <option value={1}>Service 1</option>
                <option value={2}>Service 2</option>
                <option value={3}>Service 3</option>
              </select>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" checked={failEmail} onChange={(e) => setFailEmail(e.target.checked)} />
                Simulate email notification failure
              </label>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button type="button" className={primary} disabled={disabled} onClick={generateOne}>
                Generate 1 Test Lead
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={() => generateBurst(10)}>
                Generate 10 Simultaneous Leads
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={() => generateBurst(20)}>
                Generate 20 Simultaneous Leads
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold">Subscription &amp; Payment Webhooks</h2>
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
              <select
                aria-label="Provider"
                value={providerId}
                disabled={disabled}
                onChange={(e) => setProviderId(Number(e.target.value))}
                className={field}
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((id) => (
                  <option key={id} value={id}>
                    Provider {id}
                  </option>
                ))}
              </select>
              <button type="button" className={secondary} disabled={disabled} onClick={toggleProvider}>
                Toggle Active / Inactive
              </button>
              <button type="button" className={primary} disabled={disabled} onClick={subscribe}>
                Create Subscription (PENDING)
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {selected && `${selected.name} is ${selected.is_active ? "Active" : "Inactive"}. `}
              {payment?.providerId === providerId ? (
                <>
                  Webhooks will use payment <span className="font-mono">#{payment.id}</span>.
                </>
              ) : (
                "No pending payment selected, so a webhook button creates one first."
              )}
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button type="button" className={secondary} disabled={disabled} onClick={() => simulate("success", "Successful payment")}>
                Simulate Successful Payment
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={() => simulate("failed", "Failed payment")}>
                Simulate Failed Payment
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={() => simulate("duplicate", "Duplicate webhook")}>
                Trigger Duplicate Webhook
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={() => simulate("invalid_signature", "Invalid signature")}>
                Test Invalid Signature
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Success activates the subscription and resets quota. Failure changes neither. Duplicate sends one
              successful event twice, so quota resets only once.
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold">Recovery &amp; Demo Reset</h2>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button type="button" className={secondary} disabled={disabled} onClick={retryPending}>
                Retry Pending Allocations
              </button>
              <button type="button" className={secondary} disabled={disabled} onClick={retryNotifications}>
                Retry Failed Notifications
              </button>
              {confirmReset ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={resetDemo}
                    className="min-h-10 rounded-md bg-rose-700 px-2 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    Confirm Reset
                  </button>
                  <button type="button" className={secondary} onClick={() => setConfirmReset(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setConfirmReset(true)}
                  className={`${secondary} text-rose-700`}
                >
                  Reset Demo Data
                </button>
              )}
            </div>
          </section>
        </div>

        <div className="min-w-0 lg:sticky lg:top-20 lg:col-span-5">
          <ActionLog entries={log} onClear={() => setLog([])} />
        </div>
      </div>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Live System State</h2>
          <button type="button" className={secondary} disabled={disabled} onClick={() => refresh(adminKey)}>
            Refresh
          </button>
        </div>
        {stateError && (
          <p role="alert" className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-800">
            Showing the last loaded data. {stateError}
          </p>
        )}
        {system && <StateTables overview={system.overview} totals={system.totals} />}
      </section>
    </div>
  );
}
