import Link from "next/link";
import ProviderChips from "@/components/ProviderChips";
import { ALLOCATION_RULES } from "@/lib/rules";

const MODULES = [
  {
    href: "/request-service",
    title: "Customer Enquiry Portal",
    text: "Submit service requests with duplicate protection and instant 3-provider allocation.",
    icon: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h4",
  },
  {
    href: "/dashboard",
    title: "Live Provider Dashboard",
    text: "All 8 providers with monthly 10-lead quotas, search and filters, synced every 2.5s.",
    icon: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  },
  {
    href: "/test-tools",
    title: "QA & Webhook Testing Panel",
    text: "Admin-protected console for 10/20 lead bursts, HMAC payment webhooks and retries.",
    icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-6 py-8">
      <section className="grid items-center gap-8 rounded-xl border border-slate-200 bg-white p-8 shadow-xs lg:grid-cols-12">
        <div className="lg:col-span-7">
        <p className="inline-block rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
          Real-Time Lead Distribution Engine
        </p>
        <h1 className="mt-4 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">
          Automated, fair lead routing across service providers
        </h1>
        <p className="mt-3 max-w-2xl text-slate-500">
          Each enquiry is validated, saved and assigned to three providers, with quotas and rotation
          enforced in the database.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/request-service"
            className="rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Request a Service
          </Link>
          <Link
            href="/dashboard"
            className="rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold hover:bg-slate-50"
          >
            Open Provider Dashboard
          </Link>
        </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 lg:col-span-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Example allocation
          </p>
          <div className="mt-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium">
            New enquiry · Service 1
          </div>
          <p aria-hidden className="py-1 text-center text-slate-400">↓</p>
          <ul className="space-y-2">
            {[
              ["Provider 1", "Mandatory"],
              ["Provider 2", "Rotation"],
              ["Provider 3", "Rotation"],
            ].map(([name, role]) => (
              <li
                key={name}
                className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <span className="font-medium">{name}</span>
                <span className="text-xs text-slate-500">{role}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {MODULES.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-700"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              className="h-6 w-6 text-blue-700"
            >
              <path d={item.icon} />
            </svg>
            <h2 className="mt-3 font-semibold">{item.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{item.text}</p>
          </Link>
        ))}
      </section>

      <section>
        <h2 className="text-lg font-semibold">How distribution works</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-3">
          {ALLOCATION_RULES.map((rule) => (
            <div key={rule.serviceId} className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-semibold">Service {rule.serviceId}</h3>
              <p className="mb-1.5 mt-3 text-xs text-slate-500">Always receives</p>
              <ProviderChips ids={rule.mandatory} tone="blue" />
              <p className="mb-1.5 mt-3 text-xs text-slate-500">
                Plus {rule.fromPool} from the rotation pool
              </p>
              <ProviderChips ids={rule.pool} tone="slate" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
