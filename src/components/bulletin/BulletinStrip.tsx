"use client";

/**
 * The newest video bulletins on the board (docs/bulletin.md): the latest as a card with its cover (the same picture
 * as its thumbnail elsewhere), its time and first headlines, and the day's others beside it; a tap plays it full
 * screen (BulletinPlayer). Read from the site's bulletins file after the board shows, so it never holds the board up;
 * nothing at all while there is none from the last day and a half.
 */
import { useEffect, useState } from "react";
import { BULLETINS_FILE, BULLETINS_PATH, type BulletinsFile, clockLength, type SiteBulletin } from "@/lib/bulletin-site";
import { useLocale } from "../locale";
import { BulletinPlayer } from "./BulletinPlayer";

const FRESH_MS = 36 * 3600_000;
const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

export function BulletinStrip({ now }: { now: number }) {
  const locale = useLocale();
  const [list, setList] = useState<SiteBulletin[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetch(BULLETINS_FILE, { cache: "no-cache" })
      .then((r) => (r.ok ? (r.json() as Promise<BulletinsFile>) : null))
      .then((f) => live && setList(f?.bulletins ?? []))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, []);

  const recent = (list ?? []).filter((b) => now - Date.parse(b.at) < FRESH_MS).slice(0, 3);
  if (!recent.length) return null;
  const [latest, ...others] = recent;

  return (
    <section className="mb-5" aria-label={locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletins"}>
      <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none]">
        <button
          type="button"
          onClick={() => setOpen(0)}
          className="group flex min-w-[min(100%,340px)] flex-1 items-stretch gap-3 rounded-3xl border border-line bg-surface p-2.5 text-left shadow-card transition hover:border-accent sm:max-w-[520px]"
        >
          <span className="relative aspect-[9/16] w-[84px] shrink-0 overflow-hidden rounded-2xl bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element -- a static site: the cover is served as it is */}
            <img src={latest.cover} alt="" loading="lazy" className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-black shadow">
                <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </span>
          </span>
          <span className="flex min-w-0 flex-1 flex-col py-0.5" lang="bn">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-accent">
              {locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletin"} · {latest.label}
            </span>
            <span className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug">{latest.stories[0]?.headline}</span>
            <span className="mt-1 line-clamp-2 text-[13px] leading-snug text-muted">
              {latest.stories
                .slice(1, 4)
                .map((s) => s.short)
                .join(" · ")}
            </span>
            <span className="mt-auto pt-1.5 text-[12px] font-semibold text-muted">
              ▶ {bn(latest.stories.length)}টি খবর · {clockLength(latest.duration)}
            </span>
          </span>
        </button>
        {others.map((b, i) => (
          <button
            key={b.id}
            type="button"
            onClick={() => setOpen(i + 1)}
            className="relative aspect-[9/16] w-[84px] shrink-0 overflow-hidden rounded-2xl border border-line bg-black shadow-card transition hover:border-accent"
            aria-label={`বুলেটিন, ${b.label}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
            <img src={b.cover} alt="" loading="lazy" className="h-full w-full object-cover opacity-90" />
            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1.5 pt-4 text-[11px] font-semibold text-white" lang="bn">
              {b.label}
            </span>
          </button>
        ))}
        <a
          href={BULLETINS_PATH}
          className="flex w-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-line text-center text-[12px] font-semibold text-muted hover:border-accent hover:text-accent"
          lang="bn"
        >
          সব বুলেটিন
          <span aria-hidden="true">→</span>
        </a>
      </div>
      {open !== null && <BulletinPlayer bulletins={recent} start={open} overlay onClose={() => setOpen(null)} />}
    </section>
  );
}
