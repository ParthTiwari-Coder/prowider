import Badge from "@/components/dashboard/Badge";

export type Tone = "emerald" | "amber" | "rose" | "slate";

export interface LogEntry {
  id: number;
  title: string;
  time: Date;
  ms: number;
  status: string;
  tone: Tone;
  lines: string[];
  raw: unknown;
}

export default function ActionLog({ entries, onClear }: { entries: LogEntry[]; onClear: () => void }) {
  return (
    <section className="flex max-h-[560px] min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 lg:h-[min(560px,calc(100vh-6rem))]">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Action Console</h2>
        <button
          type="button"
          onClick={onClear}
          disabled={entries.length === 0}
          className="text-sm font-medium text-blue-700 disabled:text-slate-400"
        >
          Clear Log
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="mt-3 grid min-h-32 flex-1 place-items-center rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-center">
          <div>
            <p className="text-sm font-medium text-slate-700">No actions yet</p>
            <p className="mt-1 text-xs text-slate-500">Run an action to see its result here.</p>
          </div>
        </div>
      ) : (
        <ol aria-live="polite" className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 font-semibold">{entry.title}</h3>
                <Badge tone={entry.tone}>{entry.status}</Badge>
              </div>
              <p className="font-mono text-xs tabular-nums text-slate-500">
                {entry.time.toLocaleTimeString("en-IN")} · {entry.ms} ms
              </p>
              {entry.lines.map((line, index) => (
                <p key={index} className="mt-1 break-words text-slate-700">
                  {line}
                </p>
              ))}
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-slate-500">Raw JSON</summary>
                <pre className="mt-1 max-h-56 overflow-auto rounded-md bg-slate-50 p-2 font-mono text-xs">
                  {JSON.stringify(entry.raw, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
