export default function ProviderChips({ ids, tone }: { ids: number[]; tone: "blue" | "slate" }) {
  const colors =
    tone === "blue"
      ? "border-blue-200 bg-blue-50 text-blue-800"
      : "border-slate-200 bg-slate-50 text-slate-700";

  return (
    <ul className="flex flex-wrap gap-1.5">
      {ids.map((id) => (
        <li key={id} className={`rounded-md border px-2 py-0.5 text-xs font-medium ${colors}`}>
          Provider {id}
        </li>
      ))}
    </ul>
  );
}
