import type { Metadata } from "next";
import { InfoPage } from "@/components/InfoPage";
import { BULLETINS_PATH, bulletinPath, clockLength, type SiteBulletin } from "@/lib/bulletin-site";
import { readBulletins } from "@/lib/feed";
import { INDEXABLE } from "@/lib/site";

const TITLE = "বার্তাবোর্ড ভিডিও বুলেটিন: এক মিনিটে প্রধান খবর";
const DESCRIPTION = "প্রতিদিন সকাল ১০টা, বিকেল ৪টা ও রাত ৯টায় দেশের প্রধান খবর, এক মিনিটের ভিডিওতে। প্রতিটি খবরের মূল প্রতিবেদন পড়ার লিংকসহ।";
const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: BULLETINS_PATH },
  robots: INDEXABLE,
  openGraph: { title: TITLE, description: DESCRIPTION, url: BULLETINS_PATH, siteName: "Bartaboard", type: "website", locale: "bn_BD" },
};

/** The bulletins of the last 30 days, newest first, a day to a row. */
export default function BulletinsPage() {
  const list = readBulletins()?.bulletins ?? [];
  const days = new Map<string, SiteBulletin[]>();
  for (const b of list) days.set(b.dateLine, [...(days.get(b.dateLine) ?? []), b]);
  return (
    <InfoPage title="ভিডিও বুলেটিন" locale="bn" wide intro={<p>{DESCRIPTION}</p>}>
      {!list.length && <p className="text-muted">এখনও কোনো বুলেটিন নেই।</p>}
      <div className="space-y-8">
        {[...days].map(([day, items]) => (
          <section key={day}>
            <h2 className="mb-3 font-display text-lg font-semibold">{day}</h2>
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((b) => (
                <li key={b.id}>
                  <a href={bulletinPath(b.slug)} className="group block">
                    <span className="relative block aspect-[9/16] overflow-hidden rounded-2xl border border-line bg-black shadow-card transition group-hover:border-accent">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a static site: the cover is served as it is */}
                      <img src={b.cover} alt="" loading="lazy" className="h-full w-full object-cover" />
                      <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[12px] font-semibold text-white">{clockLength(b.duration)}</span>
                    </span>
                    <span className="mt-2 block text-[14px] font-semibold">{b.label}</span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted">
                      {bn(b.stories.length)}টি খবর: {b.stories.map((s) => s.short).join(" · ")}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </InfoPage>
  );
}
