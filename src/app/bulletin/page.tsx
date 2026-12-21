import type { Metadata } from "next";
import { BulletinSchedule, type ScheduleSlot } from "@/components/bulletin/BulletinSchedule";
import { InfoPage } from "@/components/InfoPage";
import { clockBn, lookAt } from "@/lib/bulletin";
import { BULLETIN_TIMES } from "@/lib/bulletin-defaults";
import { BULLETINS_PATH, bulletinPath, clockLength, type SiteBulletin } from "@/lib/bulletin-site";
import { CATEGORIES } from "@/lib/categories";
import { readBulletins } from "@/lib/feed";
import { INDEXABLE } from "@/lib/site";

const TITLE = "বার্তাবোর্ড ভিডিও বুলেটিন: এক মিনিটে প্রধান খবর";
const DESCRIPTION = "প্রতিদিন সকাল ১০টা, বিকেল ৪টা ও রাত ৯টায় দেশের প্রধান খবর, এক মিনিটের ভিডিওতে। প্রতিটি খবরের মূল প্রতিবেদন পড়ার লিংকসহ।";
const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
const SECTION = new Map(CATEGORIES.map((c) => [c.id, c.bn]));

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: BULLETINS_PATH },
  robots: INDEXABLE,
  openGraph: { title: TITLE, description: DESCRIPTION, url: BULLETINS_PATH, siteName: "Bartaboard", type: "website", locale: "bn_BD" },
};

/** The day's times as chips: "সকাল ১০টা" and its look, from the bulletin table. */
const SLOTS: ScheduleSlot[] = BULLETIN_TIMES.map((t) => {
  const [h, m] = t.split(":").map(Number);
  const at = Date.UTC(2026, 0, 1, h - 6, m); // that time in Dhaka
  return { label: clockBn(at), minutes: h * 60 + m, look: lookAt(at) };
});

/** Each look's colour, for the glow behind the newest and the dot beside a time. */
const GLOW: Record<SiteBulletin["look"], string> = {
  morning: "bg-amber-400/25",
  afternoon: "bg-emerald-400/20",
  evening: "bg-orange-500/25",
  night: "bg-indigo-500/30",
};
const DOT: Record<SiteBulletin["look"], string> = {
  morning: "bg-amber-400",
  afternoon: "bg-emerald-400",
  evening: "bg-orange-400",
  night: "bg-indigo-400",
};

function PlayIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.6-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

function Cover({ b, eager = false }: { b: SiteBulletin; eager?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a static site: the cover is served as it is
    <img
      src={b.cover}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className="h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.03]"
    />
  );
}

/** The newest bulletin: its cover, its time, its stories as chapters (each opens the player at its moment). */
function Latest({ b }: { b: SiteBulletin }) {
  const href = bulletinPath(b.slug);
  const elsewhere = [
    b.links.facebook && { href: b.links.facebook, label: "Facebook" },
    b.links.youtube && { href: b.links.youtube, label: "YouTube" },
    b.links.instagram && { href: b.links.instagram, label: "Instagram" },
  ].filter((x): x is { href: string; label: string } => !!x);
  return (
    <section aria-labelledby="latest-bulletin" className="relative isolate overflow-hidden rounded-[28px] border border-line bg-surface shadow-card">
      <span aria-hidden="true" className={`pointer-events-none absolute -left-24 -top-28 -z-10 h-80 w-80 rounded-full blur-3xl ${GLOW[b.look]}`} />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-32 right-0 -z-10 h-72 w-72 rounded-full bg-accent/10 blur-3xl" />
      <div className="grid grid-cols-[minmax(0,128px)_1fr] gap-x-4 gap-y-6 p-4 sm:grid-cols-[200px_1fr] sm:gap-x-6 sm:p-6 md:grid-cols-[260px_1fr] md:gap-x-10 lg:grid-cols-[280px_1fr] lg:p-8">
        <a
          href={href}
          className="group relative block aspect-[9/16] self-start overflow-hidden rounded-2xl bg-black shadow-card ring-1 ring-black/10 md:row-span-2 dark:ring-white/10"
          aria-label={`বুলেটিন দেখুন, ${b.label}`}
        >
          <Cover b={b} eager />
          <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/40 via-transparent to-transparent">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/95 text-black shadow-lg transition group-hover:scale-110 sm:h-16 sm:w-16">
              <PlayIcon className="ml-0.5 h-5 w-5 sm:h-7 sm:w-7" />
            </span>
          </span>
          <span className="absolute bottom-2 right-2 rounded-full bg-black/75 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-white">{clockLength(b.duration)}</span>
        </a>

        <div className="min-w-0 self-center md:self-end">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative h-1.5 w-1.5 rounded-full bg-accent" />
            </span>
            সর্বশেষ বুলেটিন
          </span>
          <h2 id="latest-bulletin" className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl lg:text-5xl">
            {b.label}
          </h2>
          <p className="mt-2 text-[14px] text-muted sm:text-[15px]">{b.dateLine}</p>
          <p className="mt-1 text-[14px] font-medium text-muted sm:text-[15px]">
            {bn(b.stories.length)}টি খবর · {clockLength(b.duration)}
          </p>
        </div>

        <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-2">
          <ol className="divide-y divide-line border-y border-line">
            {b.stories.map((s, i) => (
              <li key={i}>
                <a
                  href={`${href}${s.start > 0 ? `?t=${Math.floor(s.start)}` : ""}`}
                  className="group flex items-start gap-3 py-3 sm:gap-4 sm:py-3.5"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[13px] font-bold tabular-nums text-muted transition group-hover:bg-accent group-hover:text-accent-ink">
                    {bn(i + 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold leading-snug transition group-hover:text-accent sm:text-[16px]">{s.headline}</span>
                    <span className="mt-1 block text-[12.5px] text-muted">
                      {SECTION.get(s.section) ?? ""}
                      {s.update ? " · আপডেট" : ""} · {s.source}
                    </span>
                  </span>
                  <span className="mt-1 shrink-0 text-[12px] font-medium tabular-nums text-muted">{clockLength(s.start)}</span>
                </a>
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <a
              href={href}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-accent-ink shadow-card transition hover:brightness-110 active:scale-[0.98] sm:w-auto"
            >
              <PlayIcon className="h-4 w-4" />
              বুলেটিন দেখুন
            </a>
            {elsewhere.map((e) => (
              <a
                key={e.label}
                href={e.href}
                target="_blank"
                rel="noopener"
                className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-line px-4 text-[14px] font-semibold text-foreground transition hover:border-accent hover:text-accent sm:flex-none"
              >
                {e.label}
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** An earlier bulletin: its cover beside its time, its length and its first headlines. */
function Card({ b }: { b: SiteBulletin }) {
  return (
    <a
      href={bulletinPath(b.slug)}
      className="group flex h-full gap-4 rounded-2xl border border-line bg-surface p-3 shadow-card outline-none transition duration-300 hover:-translate-y-0.5 hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="relative block aspect-[9/16] w-[84px] shrink-0 self-start overflow-hidden rounded-xl bg-black ring-1 ring-black/10 dark:ring-white/10">
        <Cover b={b} />
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition duration-300 group-hover:bg-black/30">
          <span className="flex h-9 w-9 scale-90 items-center justify-center rounded-full bg-white/95 text-black opacity-0 shadow-lg transition duration-300 group-hover:scale-100 group-hover:opacity-100">
            <PlayIcon className="ml-0.5 h-4 w-4" />
          </span>
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col py-0.5">
        <span className="flex items-center gap-2 text-[16px] font-semibold">
          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${DOT[b.look]}`} />
          {b.label}
        </span>
        <span className="mt-0.5 text-[12.5px] text-muted">
          {bn(b.stories.length)}টি খবর · {clockLength(b.duration)}
        </span>
        <ul className="mt-2.5 space-y-1.5">
          {b.stories.slice(0, 3).map((s, i) => (
            <li key={i} className="flex gap-2 text-[13.5px] leading-snug text-muted transition group-hover:text-foreground">
              <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-50" />
              <span className="line-clamp-1">{s.short}</span>
            </li>
          ))}
        </ul>
        {b.stories.length > 3 && <span className="mt-auto pt-2 text-[12px] font-semibold text-accent">আরও {bn(b.stories.length - 3)}টি খবর</span>}
      </span>
    </a>
  );
}

/** The bulletins of the last 30 days: the newest large, the rest a day at a time. */
export default function BulletinsPage() {
  const list = readBulletins()?.bulletins ?? [];
  const [latest, ...earlier] = list;
  const days = new Map<string, SiteBulletin[]>();
  for (const b of earlier) days.set(b.dateLine, [...(days.get(b.dateLine) ?? []), b]);
  return (
    <InfoPage
      title="ভিডিও বুলেটিন"
      locale="bn"
      wide
      intro={
        <>
          <p>{DESCRIPTION}</p>
          <div className="pt-1">
            <BulletinSchedule slots={SLOTS} />
          </div>
        </>
      }
    >
      {latest ? (
        <Latest b={latest} />
      ) : (
        <div className="rounded-[28px] border border-dashed border-line px-6 py-16 text-center">
          <p className="font-display text-xl font-semibold">এখনও কোনো বুলেটিন নেই</p>
          <p className="mt-2 text-muted">প্রতিদিন সকাল ১০টা, বিকেল ৪টা ও রাত ৯টায় নতুন বুলেটিন আসে।</p>
        </div>
      )}

      {days.size > 0 && (
        <section aria-labelledby="earlier-bulletins" className="mt-14 sm:mt-16">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="earlier-bulletins" className="font-display text-2xl font-semibold tracking-tight">
              আগের বুলেটিন
            </h2>
            <span className="text-[13px] text-muted">গত ৩০ দিনের {bn(earlier.length)}টি</span>
          </div>
          <div className="mt-6 space-y-10">
            {[...days].map(([day, items]) => (
              <section key={day} aria-label={day}>
                <h3 className="flex items-center gap-3 text-[13px] font-semibold uppercase tracking-wide text-muted">
                  {day}
                  <span aria-hidden="true" className="h-px flex-1 bg-line" />
                </h3>
                <ul className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {items.map((b) => (
                    <li key={b.id}>
                      <Card b={b} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      )}
    </InfoPage>
  );
}
