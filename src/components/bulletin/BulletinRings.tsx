"use client";

/**
 * The day's video bulletins as round story rings (docs/bulletin.md), in the row with the news views: one ring per
 * bulletin from the last day and a half, newest first, its cover inside and its time under it, then "সব" for
 * /bulletin/. The ring is the accent colour until that bulletin has been opened on this device, then a plain line,
 * the way a phone's stories row reads. A tap plays it full screen (BulletinPlayer), where a swipe goes on to the
 * next. Nothing at all while there is none.
 *
 * The big card (BulletinStrip) stays on the Videos tab, where people come to watch; here the bulletins take a row's
 * worth of room, not a card's.
 *
 * Which ones were opened is kept in localStorage under `bartaboard:bulletins-seen` (ids, the last 30): a preference
 * of this device's, no cookie, and nothing leaves it.
 */
import { useEffect, useState } from "react";
import { BULLETINS_FILE, BULLETINS_PATH, type BulletinsFile, type SiteBulletin } from "@/lib/bulletin-site";
import { useLocale } from "../locale";
import { BulletinPlayer } from "./BulletinPlayer";

const FRESH_MS = 36 * 3600_000;
const SHOWN = 3;
const SEEN_KEY = "bartaboard:bulletins-seen";
const SEEN_KEEP = 30;

function readSeen(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]) {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-SEEN_KEEP)));
  } catch {
    // Storage unavailable: the ring turns plain for this page view only.
  }
}

/** One ring: the accent colour while unseen, the line colour once seen. */
function Ring({ seen, children }: { seen: boolean; children: React.ReactNode }) {
  return (
    <span className={`block rounded-full p-[2px] ${seen ? "bg-line" : "bg-accent"}`}>
      <span className="block rounded-full bg-background p-[2px]">{children}</span>
    </span>
  );
}

export function BulletinRings({ now }: { now: number }) {
  const locale = useLocale();
  const [list, setList] = useState<SiteBulletin[] | null>(null);
  const [seen, setSeen] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetch(BULLETINS_FILE, { cache: "no-cache" })
      .then((r) => (r.ok ? (r.json() as Promise<BulletinsFile>) : null))
      .then((f) => {
        if (!live) return;
        setSeen(readSeen());
        setList(f?.bulletins ?? []);
      })
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, []);

  const recent = (list ?? []).filter((b) => now - Date.parse(b.at) < FRESH_MS).slice(0, SHOWN);
  if (!recent.length) return null;

  const play = (i: number) => {
    const id = recent[i].id;
    if (!seen.includes(id)) {
      const next = [...seen, id];
      setSeen(next);
      writeSeen(next);
    }
    setOpen(i);
  };

  const label = "w-[60px] truncate text-center text-[11px] font-semibold leading-tight";

  return (
    <nav aria-label={locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletins"} className="min-w-0">
      {/* The padding gives a focus ring room inside the scrolling row, and the negative margin takes it back. */}
      <ul className="-m-1 flex items-start gap-1 overflow-x-auto p-1 [scrollbar-width:none]" lang="bn">
        {recent.map((b, i) => {
          const watched = seen.includes(b.id);
          return (
            <li key={b.id} className="shrink-0">
              <button
                type="button"
                onClick={() => play(i)}
                className="group flex flex-col items-center gap-1 rounded-xl px-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={`${locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletin"}, ${b.label}${
                  watched ? "" : locale === "bn" ? ", দেখা হয়নি" : ", not watched"
                }`}
              >
                <span className="relative">
                  <Ring seen={watched}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a static site: the cover is served as it is */}
                    <img
                      src={b.cover}
                      alt=""
                      loading="lazy"
                      className="h-11 w-11 rounded-full bg-black object-cover object-[50%_22%] transition group-hover:scale-[1.04]"
                    />
                  </Ring>
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-background bg-accent text-accent-ink">
                    <svg viewBox="0 0 24 24" className="ml-px h-2.5 w-2.5" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                </span>
                <span className={`${label} ${watched ? "text-muted" : "text-foreground"}`}>{b.label}</span>
              </button>
            </li>
          );
        })}
        <li className="shrink-0">
          <a
            href={BULLETINS_PATH}
            className="group flex flex-col items-center gap-1 rounded-xl px-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={locale === "bn" ? "সব ভিডিও বুলেটিন" : "All video bulletins"}
          >
            <span className="flex h-[52px] w-[52px] items-center justify-center rounded-full border border-dashed border-line text-muted transition group-hover:border-accent group-hover:text-accent">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className={`${label} text-muted group-hover:text-accent`}>সব</span>
          </a>
        </li>
      </ul>
      {open !== null && <BulletinPlayer bulletins={recent} start={open} overlay onClose={() => setOpen(null)} />}
    </nav>
  );
}
