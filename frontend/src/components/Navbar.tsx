"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/", label: "Home" },
  { href: "/request-service", label: "Request Service" },
  { href: "/dashboard", label: "Provider Dashboard" },
  { href: "/test-tools", label: "Testing Panel" },
];

export default function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 px-6 lg:h-16 lg:flex-nowrap">
        <Link href="/" className="flex h-14 items-center gap-2 text-lg font-bold">
          <span aria-hidden className="grid h-7 w-7 place-items-center rounded-md bg-blue-700 text-sm text-white">
            P
          </span>
          Prowider
        </Link>
        <nav className="order-last flex w-full gap-1 overflow-x-auto pb-2 text-sm font-medium lg:order-none lg:w-auto lg:pb-0">
          {TABS.map((tab) => {
            const active = pathname === tab.href;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 ${
                  active
                    ? "bg-blue-50 text-blue-700"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        <Link
          href="/dashboard"
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
        >
          Live Dashboard →
        </Link>
      </div>
    </header>
  );
}
