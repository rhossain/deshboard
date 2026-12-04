/**
 * What search engines read of a video bulletin's page: its title and description, and schema.org VideoObject with a
 * Clip per story (Google's "key moments": each a link to the page at that story, ?t=). Pure.
 */
import { bulletinPath, isoDuration, type SiteBulletin } from "./bulletin-site";

export const bulletinTitle = (b: SiteBulletin) => `বার্তাবোর্ড বুলেটিন · ${b.label}, ${b.dateLine.split(", ").pop()}`;

export const bulletinDescription = (b: SiteBulletin) =>
  `${b.dateLine}, ${b.label}: এক মিনিটে ${b.stories.length}টি প্রধান খবর। ${b.stories.map((s) => s.short).join("; ")}।`.slice(0, 300);

export function bulletinJsonLd(b: SiteBulletin, site: string): string {
  const page = `${site}${bulletinPath(b.slug)}`;
  const data = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: bulletinTitle(b),
    description: bulletinDescription(b),
    thumbnailUrl: [b.cover],
    uploadDate: b.at,
    duration: isoDuration(b.duration),
    contentUrl: b.full,
    url: page,
    inLanguage: "bn",
    isFamilyFriendly: true,
    publisher: { "@type": "Organization", name: "Bartaboard", url: site, logo: { "@type": "ImageObject", url: `${site}/brand/bartaboard-icon-512.png` } },
    hasPart: b.stories.map((s) => ({
      "@type": "Clip",
      name: s.headline,
      startOffset: Math.floor(s.start),
      endOffset: Math.ceil(s.end),
      url: `${page}?t=${Math.floor(s.start)}`,
    })),
  };
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
