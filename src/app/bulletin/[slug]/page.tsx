import type { Metadata } from "next";
import { BulletinInline } from "@/components/bulletin/BulletinInline";
import { InfoPage } from "@/components/InfoPage";
import { bulletinDescription, bulletinJsonLd, bulletinTitle } from "@/lib/bulletin-seo";
import { BULLETINS_PATH, bulletinPath, clockLength, type SiteBulletin } from "@/lib/bulletin-site";
import { readBulletins } from "@/lib/feed";
import { INDEXABLE, SITE_URL } from "@/lib/site";

type Props = { params: Promise<{ slug: string }> };

/** "latest": the newest bulletin, a link that stays the same (and a page that exists before there is any). */
const LATEST = "latest";
const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

// One page per bulletin on the site, prerendered (static export); any other address is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ slug: LATEST }, ...(readBulletins()?.bulletins ?? []).map((b) => ({ slug: b.slug }))];
}

function find(slug: string): SiteBulletin | undefined {
  const list = readBulletins()?.bulletins ?? [];
  return slug === LATEST ? list[0] : list.find((b) => b.slug === slug);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const b = find(slug);
  if (!b) return { title: { absolute: "বার্তাবোর্ড বুলেটিন" }, robots: { index: false } };
  const title = bulletinTitle(b);
  const description = bulletinDescription(b);
  // The latest's address shows a dated bulletin: that one is the page search engines keep.
  const canonical = bulletinPath(b.slug);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    robots: slug === LATEST ? { index: false, follow: true } : INDEXABLE,
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: "Bartaboard",
      type: "video.other",
      locale: "bn_BD",
      images: [{ url: b.cover, width: 1080, height: 1920, alt: title }],
      videos: [{ url: b.full, type: "video/mp4", width: 1080, height: 1920 }],
    },
    twitter: { card: "summary_large_image", title, description, images: [b.cover] },
  };
}

export default async function BulletinPage({ params }: Props) {
  const { slug } = await params;
  const b = find(slug);
  if (!b) {
    return (
      <InfoPage title="বার্তাবোর্ড বুলেটিন" locale="bn" wide>
        <p className="text-muted">এখনও কোনো বুলেটিন নেই। প্রতিদিন সকাল ১০টা, বিকেল ৪টা ও রাত ৯টায় নতুন বুলেটিন আসে।</p>
      </InfoPage>
    );
  }
  const elsewhere = [
    b.links.facebook && { href: b.links.facebook, label: "Facebook" },
    b.links.youtube && { href: b.links.youtube, label: "YouTube" },
    b.links.instagram && { href: b.links.instagram, label: "Instagram" },
  ].filter((x): x is { href: string; label: string } => !!x);
  return (
    <InfoPage
      title={`বার্তাবোর্ড বুলেটিন · ${b.label}`}
      locale="bn"
      wide
      intro={
        <p>
          {b.dateLine} · {bn(b.stories.length)}টি খবর · {clockLength(b.duration)}
          {elsewhere.length > 0 && (
            <>
              {" · "}
              {elsewhere.map((e, i) => (
                <span key={e.label}>
                  {i > 0 && ", "}
                  <a href={e.href} target="_blank" rel="noopener" className="font-semibold text-accent hover:underline">
                    {e.label}
                  </a>
                </span>
              ))}
            </>
          )}
        </p>
      }
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: bulletinJsonLd(b, SITE_URL) }} />
      <BulletinInline bulletin={b} />
      <p className="mt-8 text-center text-sm text-muted">
        কণ্ঠ ও গ্রাফিক্স AI দিয়ে তৈরি; তথ্য ও শিরোনাম সংশ্লিষ্ট সংবাদমাধ্যমের প্রতিবেদন থেকে।{" "}
        <a href={BULLETINS_PATH} className="font-semibold text-accent hover:underline">
          সব বুলেটিন
        </a>
      </p>
    </InfoPage>
  );
}
