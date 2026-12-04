"use client";

/**
 * The day's video bulletins as story rings (docs/bulletin.md), in the row with the news views: one pill per bulletin
 * from the last day and a half, newest first, its cover in a ring and its time beside it, then "সব বুলেটিন" for
 * /bulletin/. The pills are the same 40 px as My news and Filters, so the row reads as one toolbar. The ring is the accent colour until that bulletin has been opened on this device, then a plain line,
 * the way a phone's stories row reads. A tap plays it full screen (BulletinPlayer), where a swipe goes on to the
 * next. Nothing at all while there is none.
 *
 * The big card (BulletinStrip) stays on the Videos tab, where people come to watch; here the bulletins take a row's
 * worth of room, not a card's.
 *
 * Which ones were opened is kept in localStorage under `bartaboard:bulletins-seen` (ids, the last 30): a preference
 * of this device's, no cookie, and nothing leaves it.
 */
import { useEffect, useRef, useState } from "react";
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

/** The cover in a ring: the accent colour while unseen, the line colour once seen. 32 px with the ring, inside a 40 px pill. */
function Ring({ src, seen }: { src: string; seen: boolean }) {
  return (
    <span className={`block shrink-0 rounded-full p-[2px] ${seen ? "bg-line" : "bg-accent"}`}>
      <span className="block rounded-full bg-surface p-px">
        {/* eslint-disable-next-line @next/next/no-img-element -- a static site: the cover is served as it is */}
        <img src={src} alt="" loading="lazy" className="block h-[26px] w-[26px] rounded-full bg-black object-cover object-[50%_22%]" />
      </span>
    </span>
  );
}

/** The pill every item here is, the same 40 px as My news and Filters beside it. */
const PILL =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-line bg-surface text-sm font-medium outline-none transition hover:border-accent focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.97]";

export function BulletinRings({ now }: { now: number }) {
  const locale = useLocale();
  const [list, setList] = useState<SiteBulletin[] | null>(null);
  const [seen, setSeen] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  // Whether more pills are hidden past the right edge: the edge then fades, so the cut reads as "more this way".
  const [more, setMore] = useState(false);
  const scroller = useRef<HTMLUListElement>(null);
  const shown = !!list?.length;

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    el.addEventListener("scroll", check, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", check);
    };
  }, [shown]);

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

  return (
    <nav aria-label={locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletins"} className="min-w-0">
      {/* The padding gives a focus ring room inside the scrolling row, and the negative margin takes it back. */}
      <ul
        ref={scroller}
        className={`-m-1 flex items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none] ${
          more ? "[mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]" : ""
        }`}
        lang="bn"
      >
        {recent.map((b, i) => {
          const watched = seen.includes(b.id);
          return (
            <li key={b.id} className="flex shrink-0">
              <button
                type="button"
                onClick={() => play(i)}
                className={`${PILL} pl-1 pr-3.5 ${watched ? "text-muted" : "text-foreground"}`}
                aria-label={`${locale === "bn" ? "ভিডিও বুলেটিন" : "Video bulletin"}, ${b.label}${
                  watched ? "" : locale === "bn" ? ", দেখা হয়নি" : ", not watched"
                }`}
              >
                <Ring src={b.cover} seen={watched} />
                <svg viewBox="0 0 24 24" className={`-mr-1 h-3 w-3 shrink-0 ${watched ? "" : "text-accent"}`} fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
                <span className="whitespace-nowrap">{b.label}</span>
              </button>
            </li>
          );
        })}
        <li className="flex shrink-0">
          <a href={BULLETINS_PATH} className={`${PILL} px-3.5 text-muted hover:text-accent`}>
            <span className="whitespace-nowrap">{locale === "bn" ? "সব বুলেটিন" : "All bulletins"}</span>
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 rtl:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </li>
      </ul>
      {open !== null && <BulletinPlayer bulletins={recent} start={open} overlay onClose={() => setOpen(null)} />}
    </nav>
  );
}
