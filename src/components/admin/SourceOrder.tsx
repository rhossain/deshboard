"use client";

import { useMemo, useState } from "react";
import { DEFAULT_SOURCES, isFetched, orderSources } from "@/lib/sources";

const round = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-sm transition hover:bg-surface-2 disabled:opacity-30 sm:h-8 sm:w-8";
const btn = "h-9 rounded-full border border-line px-3.5 text-[13px] font-semibold transition hover:bg-surface-2 active:scale-95 disabled:opacity-50";

const DEFAULT_IDS = DEFAULT_SOURCES.map((s) => s.id);
const BY_ID = new Map(DEFAULT_SOURCES.map((s) => [s.id, s]));

/** Every source's id in the order a saved setting gives (null: the default); ones it doesn't name follow in the default order. */
export const sourceIdsInOrder = (saved: string[] | null) => orderSources(DEFAULT_SOURCES, saved ?? []).map((s) => s.id);

/** What to save for `ids`: null when it is the default order. */
export const sourceOrderSetting = (ids: string[]) => (ids.join() === DEFAULT_IDS.join() ? null : ids);

/**
 * The news sources as a list to put in order (Settings; docs/admin.md): drag a row, type its place, or use the
 * arrows. The website follows it from its next build (scripts/export-source-order.ts).
 */
export function SourceOrder({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [find, setFind] = useState("");
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const own = sourceOrderSetting(ids) !== null;
  const wanted = find.trim().toLowerCase();
  const found = useMemo(
    () => new Set(wanted ? ids.filter((id) => `${BY_ID.get(id)?.name} ${id}`.toLowerCase().includes(wanted)) : []),
    [ids, wanted],
  );

  /** The row at `from` put at place `to` (both counted from 0); the others close up. */
  function move(from: number, to: number) {
    const at = Math.max(0, Math.min(ids.length - 1, to));
    if (at === from) return;
    const next = [...ids];
    next.splice(at, 0, ...next.splice(from, 1));
    onChange(next);
  }

  return (
    <div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder="Find a source…"
          aria-label="Find a source"
          className="h-9 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm outline-none focus:border-accent sm:w-auto sm:max-w-xs sm:flex-1"
        />
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${own ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted"}`}>
          {own ? "Your own order" : "The default order"}
        </span>
        <button type="button" className={btn} disabled={!own} onClick={() => onChange(DEFAULT_IDS)}>
          Back to the default
        </button>
      </div>
      <ol className="mt-3 max-h-[32rem] space-y-1.5 overflow-y-auto rounded-xl border border-line bg-surface-2/40 p-1.5" onDragLeave={() => setOver(null)}>
        {ids.map((id, pos) => {
          const s = BY_ID.get(id);
          if (!s) return null;
          const dim = wanted && !found.has(id);
          const target = over === pos && dragged !== null && dragged !== pos;
          return (
            <li
              key={id}
              draggable
              onDragStart={(e) => {
                setDragged(pos);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", id);
              }}
              onDragOver={(e) => {
                if (dragged === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== pos) setOver(pos);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged !== null) move(dragged, pos);
                setDragged(null);
                setOver(null);
              }}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
              className={`flex items-center gap-2 rounded-xl border bg-surface px-2 py-1.5 transition ${target ? "border-accent ring-2 ring-accent/30" : "border-line"} ${dragged === pos ? "opacity-40" : dim ? "opacity-35" : ""}`}
            >
              <span className="hidden w-4 shrink-0 cursor-grab select-none text-center text-muted sm:block" aria-hidden title="Drag to move">
                ⠿
              </span>
              {/* The row's place, typed: 1 is first. Remade whenever the row moves, so it always shows where it is. */}
              <input
                key={pos}
                type="number"
                inputMode="numeric"
                min={1}
                max={ids.length}
                defaultValue={pos + 1}
                aria-label={`${s.name}: place in the order`}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const to = Math.round(Number(e.target.value));
                  if (Number.isFinite(to) && to >= 1) move(pos, to - 1);
                  else e.target.value = String(pos + 1);
                }}
                className="h-8 w-12 shrink-0 rounded-lg border border-line bg-surface-2 text-center text-xs font-semibold tabular-nums outline-none focus:border-accent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="min-w-0 flex-1 text-[13px] leading-snug">
                <span className="block truncate font-semibold">{s.name}</span>
                <span className="block truncate text-[11px] text-muted">
                  {s.kind} · {s.lang === "bn" ? "Bangla" : "English"}
                  {!isFetched(s) && " · not being read, so shown last"}
                </span>
              </span>
              {/* On a phone the typed place does this, and the name keeps the room. */}
              <button type="button" className={`${round} max-sm:hidden`} disabled={pos === 0} onClick={() => move(pos, 0)} aria-label={`Move ${s.name} to the top`} title="To the top">
                ⤒
              </button>
              <button type="button" className={round} disabled={pos === 0} onClick={() => move(pos, pos - 1)} aria-label={`Move ${s.name} up`} title="Up">
                ↑
              </button>
              <button type="button" className={round} disabled={pos === ids.length - 1} onClick={() => move(pos, pos + 1)} aria-label={`Move ${s.name} down`} title="Down">
                ↓
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
