import ProviderChips from "@/components/ProviderChips";
import { ALLOCATION_RULES } from "@/lib/rules";
import type { ServiceId } from "@/lib/types";

const GUARANTEES = [
  "Duplicate mobile + service is blocked automatically",
  "Monthly cap of 10 leads per provider, enforced atomically",
  "Notification status is tracked for every assigned provider",
];

export default function AllocationPreview({ serviceId }: { serviceId: ServiceId | null }) {
  const selected = ALLOCATION_RULES.find((rule) => rule.serviceId === serviceId);
  const shown = selected ? [selected] : ALLOCATION_RULES;

  return (
    <aside className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 className="font-semibold">Allocation Preview &amp; Rules</h2>
      <p className="mt-1 text-sm text-slate-500">
        {selected
          ? `A Service ${selected.serviceId} enquiry goes to 3 providers.`
          : "Every enquiry goes to 3 providers. Select a service to see its rule."}
      </p>

      <div className="mt-4 space-y-4">
        {shown.map((rule) => (
          <section key={rule.serviceId} className="rounded-lg border border-slate-200 p-3">
            <h3 className="text-sm font-semibold">Service {rule.serviceId}</h3>
            <p className="mb-1.5 mt-2 text-xs text-slate-500">Mandatory</p>
            <ProviderChips ids={rule.mandatory} tone="blue" />
            <p className="mb-1.5 mt-3 text-xs text-slate-500">
              Fair rotation pool, {rule.fromPool} selected
            </p>
            <ProviderChips ids={rule.pool} tone="slate" />
          </section>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        If 3 eligible providers are not available, the enquiry is saved and held for allocation.
      </p>

      <ul className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-sm">
        {GUARANTEES.map((text) => (
          <li key={text} className="flex gap-2">
            <span aria-hidden className="text-emerald-600">✓</span>
            {text}
          </li>
        ))}
      </ul>
    </aside>
  );
}
