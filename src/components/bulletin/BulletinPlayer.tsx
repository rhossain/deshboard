"use client";

/**
 * A video bulletin played (docs/bulletin.md): the vertical video with the browser's own controls, and its stories as
 * chapters beside it (under it on a phone): the one on screen marked, a tap to go to one, and each story's article to
 * read in full, which the video itself can't link. `overlay`: full screen over the board, with the day's other
 * bulletins a swipe or an arrow away; closed with ✕, Escape or the back button. Otherwise inline, on its own page.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BULLETINS_PATH, bulletinPath, chapterAt, clockLength, type SiteBulletin } from "@/lib/bulletin-site";
import { CATEGORIES } from "@/lib/categories";
import { ArrowUpRightIcon, ChevronIcon, CloseIcon } from "../ui";

const SECTION = new Map(CATEGORIES.map((c) => [c.id, c.bn]));

/** Bulletins whose play was counted in this visit: each once (functions/api/bulletin-play.ts). */
const counted = new Set<string>();
function countPlay(id: string) {
  if (counted.has(id)) return;
  counted.add(id);
  try {
    if (sessionStorage.getItem(`bp:${id}`)) return;
    sessionStorage.setItem(`bp:${id}`, "1");
  } catch {
    // No storage: counted once in this page.
  }
  void fetch("/api/bulletin-play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), keepalive: true }).catch(() => undefined);
}
const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

export function BulletinPlayer({
  bulletins,
  start = 0,
  at,
  overlay = false,
  onClose,
}: {
  bulletins: SiteBulletin[];
  start?: number;
  /** Where to start (seconds), from a chapter link (?t=). */
  at?: number;
  overlay?: boolean;
  onClose?: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [time, setTime] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const b = bulletins[index];
  const current = b ? chapterAt(b.stories, time) : -1;

  const seek = useCallback((t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => undefined);
  }, []);

  const go = useCallback(
    (step: number) => {
      const next = index + step;
      if (next < 0 || next >= bulletins.length) return;
      setIndex(next);
      setTime(0);
    },
    [index, bulletins.length],
  );

  // Closed by ✕ or Escape: back through the history entry the overlay added, whose popstate closes it.
  const close = useCallback(() => {
    if (history.state?.bulletin) history.back();
    else onClose?.();
  }, [onClose]);

  // A new bulletin plays from its start (or the linked moment); opened by a tap, with sound.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.load();
    if (at && index === start) v.currentTime = at;
    if (overlay || at) void v.play().catch(() => undefined);
  }, [index, at, start, overlay]);

  // The overlay: Escape closes it, the arrows move between bulletins, the back button closes it too.
  useEffect(() => {
    if (!overlay) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [overlay, close, go]);

  useEffect(() => {
    if (!overlay) return;
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    history.pushState({ bulletin: true }, "");
    const back = () => onClose?.();
    window.addEventListener("popstate", back);
    return () => {
      document.body.style.overflow = was;
      window.removeEventListener("popstate", back);
    };
  }, [overlay, onClose]);

  // A swipe up or down on a phone: the next or the previous bulletin.
  const touch = useRef<number | null>(null);

  if (!b) return null;

  const chapters = (
    <ol className="space-y-2" lang="bn" aria-label="এই বুলেটিনের খবর">
      {b.stories.map((s, i) => {
        const on = i === current;
        return (
          <li key={i}>
            <div
              className={`rounded-2xl border p-3 transition-colors ${on ? "border-accent bg-accent-soft/60" : overlay ? "border-white/10 bg-white/5" : "border-line bg-surface"}`}
            >
              <button type="button" onClick={() => seek(s.start)} className="flex w-full items-start gap-3 text-left" aria-current={on ? "true" : undefined}>
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${on ? "bg-accent text-white" : overlay ? "bg-white/10 text-white" : "bg-accent-soft text-accent"}`}>
                  {bn(i + 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-[12px] font-semibold ${overlay ? "text-white/60" : "text-muted"}`}>
                    {SECTION.get(s.section) ?? ""}
                    {s.update ? " · আপডেট" : ""} · {clockLength(s.start)}
                  </span>
                  <span className={`block text-[15px] font-semibold leading-snug ${overlay ? "text-white" : ""}`}>{s.headline}</span>
                  {on && <span className={`mt-1 block text-[14px] leading-relaxed ${overlay ? "text-white/80" : "text-muted"}`}>{s.script}</span>}
                </span>
              </button>
              <a
                href={s.link}
                target="_blank"
                rel="noopener"
                className={`ml-10 mt-2 inline-flex items-center gap-1 text-[13px] font-semibold hover:underline ${overlay ? "text-white/80" : "text-accent"}`}
              >
                পুরো খবর · {s.source}
                {s.more > 0 && <span className={overlay ? "text-white/50" : "text-muted"}> ও আরও {bn(s.more)}টি</span>}
                <ArrowUpRightIcon className="h-3.5 w-3.5" />
              </a>
            </div>
          </li>
        );
      })}
    </ol>
  );

  const player = (
    <video
      ref={video}
      key={b.id}
      src={b.video}
      poster={b.cover}
      controls
      playsInline
      preload="metadata"
      onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onPlaying={() => countPlay(b.id)}
      onEnded={() => overlay && index < bulletins.length - 1 && go(1)}
      className={overlay ? "h-full max-h-[100dvh] w-auto max-w-full bg-black object-contain" : "aspect-[9/16] w-full rounded-3xl bg-black object-cover shadow-card"}
      aria-label={`বার্তাবোর্ড বুলেটিন, ${b.label}, ${b.dateLine}`}
    />
  );

  if (!overlay) {
    return (
      <div className="grid gap-5 md:grid-cols-[minmax(0,380px)_1fr] md:items-start">
        <div className="mx-auto w-full max-w-[380px] md:sticky md:top-4">{player}</div>
        {chapters}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`বার্তাবোর্ড বুলেটিন, ${b.label}`}
      onTouchStart={(e) => (touch.current = e.touches[0].clientY)}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dy = e.changedTouches[0].clientY - touch.current;
        touch.current = null;
        if (Math.abs(dy) > 90) go(dy < 0 ? 1 : -1);
      }}
    >
      <div className="relative flex flex-1 items-center justify-center">
        {player}
        <div className="absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <button type="button" onClick={close} className="rounded-full bg-white/10 p-2.5 hover:bg-white/20" aria-label="বন্ধ করুন">
            <CloseIcon className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1" lang="bn">
            <p className="truncate text-[15px] font-semibold">বার্তাবোর্ড বুলেটিন · {b.label}</p>
            <p className="truncate text-[12px] text-white/60">{b.dateLine}</p>
          </div>
          <a href={bulletinPath(b.slug)} className="rounded-full bg-white/10 px-3 py-2 text-[13px] font-semibold hover:bg-white/20" lang="bn">
            খবরগুলো
          </a>
        </div>
        {/* On a phone, the story on screen and its article, over the video. */}
        {current >= 0 && (
          <a
            href={b.stories[current].link}
            target="_blank"
            rel="noopener"
            lang="bn"
            className="absolute inset-x-3 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.75rem)] flex items-center gap-2 rounded-2xl bg-black/60 px-3 py-2 text-[13px] backdrop-blur lg:hidden"
          >
            <span className="font-bold text-accent">{bn(current + 1)}/{bn(b.stories.length)}</span>
            <span className="min-w-0 flex-1 truncate">{b.stories[current].short}</span>
            <span className="shrink-0 font-semibold">পুরো খবর</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
        {bulletins.length > 1 && (
          <div className="absolute right-3 top-1/2 hidden -translate-y-1/2 flex-col gap-2 md:flex">
            <button type="button" onClick={() => go(-1)} disabled={index === 0} className="rounded-full bg-white/10 p-3 hover:bg-white/20 disabled:opacity-30" aria-label="আগের বুলেটিন">
              <ChevronIcon className="h-5 w-5 rotate-180" />
            </button>
            <button type="button" onClick={() => go(1)} disabled={index === bulletins.length - 1} className="rounded-full bg-white/10 p-3 hover:bg-white/20 disabled:opacity-30" aria-label="পরের বুলেটিন">
              <ChevronIcon className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>
      {/* The stories beside the video on a wide screen. */}
      <aside className="hidden w-[380px] shrink-0 overflow-y-auto border-l border-white/10 p-4 lg:block">
        <p className="mb-3 text-[13px] font-semibold text-white/60" lang="bn">
          এই বুলেটিনে {bn(b.stories.length)}টি খবর ·{" "}
          <a href={BULLETINS_PATH} className="underline">
            সব বুলেটিন
          </a>
        </p>
        {chapters}
      </aside>
    </div>
  );
}
