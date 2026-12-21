"use client";

/**
 * The day's bulletin times as chips (/bulletin/), the next one marked "পরের". Which is next is worked out in the
 * browser from the Dhaka clock; the prerendered page marks none, so nothing jumps when it hydrates but the mark.
 */
import { useSyncExternalStore } from "react";

export interface ScheduleSlot {
  /** "সকাল ১০টা". */
  label: string;
  /** Minutes after Dhaka midnight. */
  minutes: number;
  look: "morning" | "afternoon" | "evening" | "night";
}

const noChange = () => () => undefined;

/** Minutes after midnight in Dhaka (UTC+6, no daylight saving). */
const dhakaMinutes = () => {
  const d = new Date(Date.now() + 6 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

function SlotIcon({ look }: { look: ScheduleSlot["look"] }) {
  if (look === "night") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {look === "morning" ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M5 17a7 7 0 0 1 14 0" strokeLinecap="round" />
          <path d="M2.5 17h19M12 4.5v2M4.9 9.9l1.4 1.4M19.1 9.9l-1.4 1.4" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

const TINT: Record<ScheduleSlot["look"], string> = {
  morning: "text-amber-600 dark:text-amber-300",
  afternoon: "text-emerald-600 dark:text-emerald-300",
  evening: "text-orange-600 dark:text-orange-300",
  night: "text-indigo-500 dark:text-indigo-300",
};

export function BulletinSchedule({ slots }: { slots: ScheduleSlot[] }) {
  const now = useSyncExternalStore(noChange, dhakaMinutes, () => -1);
  const next = now < 0 ? -1 : Math.max(0, slots.findIndex((s) => s.minutes > now));
  return (
    <ul className="flex flex-wrap gap-1.5 sm:gap-2" aria-label="প্রতিদিনের বুলেটিনের সময়">
      {slots.map((s, i) => (
        <li
          key={s.label}
          className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-semibold sm:h-9 sm:gap-2 sm:px-3.5 sm:text-[13px] ${
            i === next ? "border-accent/60 bg-accent-soft text-foreground" : "border-line bg-surface text-foreground"
          }`}
        >
          <span className={TINT[s.look]}>
            <SlotIcon look={s.look} />
          </span>
          {s.label}
          {i === next && <span className="rounded-full bg-accent px-1.5 py-px text-[10px] font-bold text-accent-ink">পরের</span>}
        </li>
      ))}
    </ul>
  );
}
