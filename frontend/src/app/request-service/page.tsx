"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import AllocationPreview from "@/components/AllocationPreview";
import { ApiError, apiFetch } from "@/lib/api";
import type { EnquiryRequest, EnquiryResponse, ServiceId } from "@/lib/types";

const EMPTY_FORM = {
  customer_name: "",
  mobile_number: "",
  city: "",
  service_id: "",
  description: "",
};

type Result =
  | { kind: "saved"; lead: EnquiryResponse }
  | { kind: "error"; title: string; message: string }
  | null;

const inputClass =
  "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-700/20";

export default function RequestServicePage() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Result>(null);
  // Attempts whose outcome we never learned (network failure or 5xx).
  const uncertain = useRef(new Set<string>());
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: "nearest" });
  }, [result]);

  function update(field: keyof typeof EMPTY_FORM, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setResult(null);

    const payload: EnquiryRequest = { ...form, service_id: Number(form.service_id) as ServiceId };
    const key = `${form.mobile_number.replace(/\s/g, "")}:${form.service_id}`;

    try {
      const lead = await apiFetch<EnquiryResponse>("/api/enquiries", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      uncertain.current.delete(key);
      setResult({ kind: "saved", lead });
      // Keep contact details so another service can be requested quickly.
      setForm((current) => ({ ...current, service_id: "", description: "" }));
    } catch (error) {
      setResult(describeError(error, key));
    } finally {
      setSubmitting(false);
    }
  }

  function describeError(error: unknown, key: string): Result {
    if (!(error instanceof ApiError)) {
      return { kind: "error", title: "Something went wrong", message: "Please try again." };
    }
    if (error.status === 409) {
      const message = uncertain.current.has(key)
        ? "Your earlier attempt did reach us. The enquiry is already saved, so there is nothing more to do."
        : "This mobile number already has an enquiry for this service. You can still request a different service.";
      return { kind: "error", title: "Enquiry already received", message };
    }
    if (error.isNetworkError || error.status >= 500) {
      uncertain.current.add(key);
      return { kind: "error", title: "Could not confirm your enquiry", message: error.message };
    }
    return {
      kind: "error",
      title: "Please check your details",
      message: `${error.message}. Correct this and submit again.`,
    };
  }

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Request a service</h1>
      <p className="mt-1 text-sm text-slate-500">
        Tell us what you need and we will pass it to matching providers.
      </p>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                Customer Name
                <input
                  required
                  maxLength={150}
                  autoComplete="name"
                  value={form.customer_name}
                  onChange={(e) => update("customer_name", e.target.value)}
                  className={inputClass}
                />
              </label>
              <div>
                <label htmlFor="mobile" className="block text-sm font-medium">
                  Mobile Number
                </label>
                <input
                  id="mobile"
                  required
                  type="tel"
                  inputMode="numeric"
                  aria-describedby="mobile-help"
                  value={form.mobile_number}
                  onChange={(e) => update("mobile_number", e.target.value)}
                  className={`${inputClass} font-mono tabular-nums`}
                />
                <p id="mobile-help" className="mt-1 text-xs text-slate-500">
                  Enter 10-digit mobile number without +91 or dashes
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                City
                <input
                  required
                  maxLength={100}
                  autoComplete="address-level2"
                  value={form.city}
                  onChange={(e) => update("city", e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="block text-sm font-medium">
                Service Type
                <select
                  required
                  value={form.service_id}
                  onChange={(e) => update("service_id", e.target.value)}
                  className={inputClass}
                >
                  <option value="" disabled>
                    Select a service...
                  </option>
                  <option value="1">Service 1</option>
                  <option value="2">Service 2</option>
                  <option value="3">Service 3</option>
                </select>
              </label>
            </div>

            <label className="block text-sm font-medium">
              Description of the Requirement
              <textarea
                required
                rows={4}
                maxLength={2000}
                value={form.description}
                onChange={(e) => update("description", e.target.value)}
                className={inputClass}
              />
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Submitting..." : "Submit"}
            </button>
          </form>

          <div ref={resultRef} aria-live="polite">
            {result && <ResultCard result={result} />}
          </div>
        </div>

        <div className="lg:col-span-5">
          <AllocationPreview serviceId={form.service_id ? (Number(form.service_id) as ServiceId) : null} />
        </div>
      </div>
    </div>
  );
}

function ResultCard({ result }: { result: NonNullable<Result> }) {
  if (result.kind === "error") {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-800">
        <h2 className="font-semibold">{result.title}</h2>
        <p className="mt-1 text-sm">{result.message}</p>
      </div>
    );
  }

  const { lead } = result;
  const leadId = <span className="font-mono tabular-nums">#{lead.lead_id}</span>;

  if (lead.status === "PENDING_ALLOCATION") {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-800">
        <h2 className="font-semibold">Enquiry received — awaiting allocation</h2>
        <p className="mt-1 text-sm">Lead {leadId} is saved. You do not need to submit it again.</p>
        {lead.pending_reason && <p className="mt-2 text-xs text-slate-500">{lead.pending_reason}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Enquiry submitted: Lead {leadId}</h2>
        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold">Allocated</span>
      </div>
      <p className="mt-2 text-sm">Sent to these providers:</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {lead.providers.map((provider) => (
          <li
            key={provider.id}
            className="rounded-md border border-emerald-200 bg-white px-2.5 py-1 text-sm font-medium"
          >
            {provider.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
