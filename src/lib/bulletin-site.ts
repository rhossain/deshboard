/**
 * The video bulletins as the website shows them (docs/bulletin.md): public/data/bulletins.json, written by the
 * deploy before the build (scripts/export-bulletins.ts) from the admin's database. Only bulletins that are out (or
 * on Facebook and past their time) and whose files are kept; nothing a person stopped. Pure: no I/O.
 */
import { clockBn, dateLineBn, type BulletinLook, lookAt } from "./bulletin";
import type { Bulletin } from "./bulletin-store";
import type { Category } from "./categories";

export const BULLETINS_FILE = "/data/bulletins.json";
/** How long a bulletin stays on the site. */
export const SITE_DAYS = 30;

export interface SiteStory {
  headline: string;
  short: string;
  section: Category;
  source: string;
  /** The article the bulletin credits. */
  link: string;
  /** What the voice says: the chapter's transcript. */
  script: string;
  /** Other outlets carrying it. */
  more: number;
  /** Where it starts and ends in the video (seconds). */
  start: number;
  end: number;
  update?: boolean;
}

export interface SiteBulletin {
  id: string;
  /** Its address: /bulletin/<slug>/, the Dhaka date and time ("2026-12-04-1000"). */
  slug: string;
  /** When it went out (ISO). */
  at: string;
  /** "সকাল ১০টা", "রবিবার, ১৫ নভেম্বর ২০২৬". */
  label: string;
  dateLine: string;
  look: BulletinLook;
  /** The website's copy, the full-size video, the cover. */
  video: string;
  full: string;
  cover: string;
  duration: number;
  stories: SiteStory[];
  /** Where else it is. */
  links: { facebook?: string; instagram?: string; youtube?: string };
}

export interface BulletinsFile {
  generatedAt: string;
  bulletins: SiteBulletin[];
}

/** "2026-12-04-1000": the Dhaka date and time of `at`. */
export function bulletinSlug(at: number): string {
  const d = new Date(at + 6 * 3600_000).toISOString();
  return `${d.slice(0, 10)}-${d.slice(11, 13)}${d.slice(14, 16)}`;
}

/** The bulletin as the site shows it, or null when it isn't one to show at `now`. */
export function siteBulletin(b: Bulletin, now: number): SiteBulletin | null {
  const m = b.channels.media;
  const at = Date.parse(b.scheduledAt);
  if (!m?.web || !m.video || !(b.status === "posted" || b.status === "ready") || at > now) return null;
  if (now - at > SITE_DAYS * 86_400_000) return null;
  const chapters = m.chapters ?? [];
  return {
    id: b.id,
    slug: bulletinSlug(at),
    at: new Date(at).toISOString(),
    label: clockBn(at),
    dateLine: dateLineBn(at),
    look: lookAt(at),
    video: m.web,
    full: m.video,
    cover: m.cover,
    duration: m.duration,
    stories: b.stories.map((s, i) => ({
      headline: s.headline,
      short: s.short || s.headline,
      section: s.section,
      source: s.source,
      link: s.link,
      script: s.script,
      more: s.more,
      start: chapters[i]?.[0] ?? 0,
      end: chapters[i]?.[1] ?? m.duration,
      ...(s.update ? { update: true } : {}),
    })),
    links: {
      ...(b.permalink ? { facebook: b.permalink } : {}),
      ...(b.channels.instagram?.state === "posted" && b.channels.instagram.link ? { instagram: b.channels.instagram.link } : {}),
      ...(b.channels.youtube?.state === "posted" && b.channels.youtube.link ? { youtube: b.channels.youtube.link } : {}),
    },
  };
}

/** The site's file: the bulletins to show, newest first; two in the same minute keep apart by their id. */
export function bulletinsFile(list: Bulletin[], now: number): BulletinsFile {
  const shown = list.map((b) => siteBulletin(b, now)).filter((b): b is SiteBulletin => !!b).sort((a, b) => b.at.localeCompare(a.at));
  const seen = new Set<string>();
  for (const b of shown) {
    if (seen.has(b.slug)) b.slug = `${b.slug}-${b.id.slice(-4)}`;
    seen.add(b.slug);
  }
  return { generatedAt: new Date(now).toISOString(), bulletins: shown };
}

/** "PT1M12S": a length for schema.org. */
export function isoDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `PT${Math.floor(s / 60) ? `${Math.floor(s / 60)}M` : ""}${s % 60}S`;
}

/** "১:১২": a length in Bangla digits. */
export function clockLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
}

/** Which story is on at `t` seconds: the last that has started (-1 before the first). */
export function chapterAt(stories: { start: number }[], t: number): number {
  let at = -1;
  stories.forEach((s, i) => {
    if (t >= s.start - 0.05) at = i;
  });
  return at;
}

export const bulletinPath = (slug: string) => `/bulletin/${slug}/`;
export const BULLETINS_PATH = "/bulletin/";
