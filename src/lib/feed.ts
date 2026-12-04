import { BULLETINS_FILE, type BulletinsFile } from "./bulletin-site";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Category } from "./categories";
import { dedupeByLink } from "./fetchers/utils";
import { DATA_DIR, type PackedFeed, type PackedSeed, packFeed, unpackFeed } from "./packed";
import { seedResults } from "./site";
import { ageSteps, itemTime } from "./stories";
import type { NewsFeed, NewsSeed, VideoFeed } from "./types";

/**
 * The feed from `npm run fetch`, trimmed to a few headlines per source (in `category` only, when
 * given) for prerendering into the page. Undefined when nothing has been fetched yet.
 */
export function readSeed(category?: Category): NewsSeed | undefined {
  const feed = readFeed();
  return feed && toSeed(feed, category);
}

/**
 * The seed as the page carries it to the browser (NewsBoardFromUrl's `seed` prop): packed, since the page's
 * React payload repeats every prerendered headline, and without the fetch's own record (where it read each
 * source), which the board has no use for. The seed is prerendered as HTML too; this is the copy React hydrates from.
 */
export function seedForPage(seed: NewsSeed): PackedSeed {
  const packed = packFeed(seed);
  return {
    ...packed,
    results: packed.results.map((r) => {
      const { fetchedUrl, ...rest } = r;
      void fetchedUrl;
      return rest;
    }),
  };
}

/** Part of `feed` for a page (see NewsSeed); `fullCards` as in seedResults. */
export function toSeed(feed: NewsFeed, category?: Category, fullCards?: number): NewsSeed {
  // Counted as the board counts them: every headline once, however many outlets list it.
  const all = dedupeByLink(feed.results.flatMap((r) => r.items));
  const counts: NewsSeed["counts"] = {};
  const totals: NewsSeed["totals"] = {};
  for (const it of all) {
    counts[it.category] = (counts[it.category] ?? 0) + 1;
    if (!category || it.category === category) totals[it.sourceId] = (totals[it.sourceId] ?? 0) + 1;
  }
  return {
    ...feed,
    results: seedResults(feed.results, category, fullCards),
    counts,
    category,
    totals,
    ages: ageSteps(category ? all.filter((it) => it.category === category) : all, feed.generatedAt),
  };
}

const parsed = new Map<string, { mtimeMs: number; data: unknown }>();

/**
 * A file under public (`url` is its address on the site), parsed (and made into what the callers want,
 * `read`) once per version of it: a build reads news.json for every page (a few MB each time). Callers
 * must not change what they get.
 */
function readData<T>(url: string, read: (json: never) => T = (json) => json): T | undefined {
  const file = path.join(process.cwd(), "public", url);
  try {
    const { mtimeMs } = statSync(file);
    const hit = parsed.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.data as T;
    const data = read(JSON.parse(readFileSync(file, "utf8")) as never);
    parsed.set(file, { mtimeMs, data });
    return data;
  } catch {
    return undefined;
  }
}

/** The whole feed from `npm run fetch`, or undefined when nothing has been fetched yet. */
export function readFeed(): NewsFeed | undefined {
  return readData(`${DATA_DIR}/news.json`, (json: PackedFeed) => unpackFeed(json));
}

/**
 * Each section's newest headline time, for the sitemap. Times later than the fetch (a portal's clock
 * or time zone gone wrong) count as the fetch time.
 */
export function newestByCategory(feed: NewsFeed): Partial<Record<Category, string>> {
  const newest: Partial<Record<Category, string>> = {};
  for (const it of feed.results.flatMap((r) => r.items)) {
    const t = Date.parse(itemTime(it) ?? "");
    if (Number.isNaN(t)) continue;
    const at = new Date(Math.min(t, Date.parse(feed.generatedAt))).toISOString();
    if (!newest[it.category] || at > newest[it.category]!) newest[it.category] = at;
  }
  return newest;
}

/** Cards prerendered into the Videos page: its first screenful (VideoBoard's first page). */
const SEED_CARDS = 24;

/**
 * The videos feed from `npm run fetch`, trimmed to its first few cards for prerendering into the
 * Videos page: the newest videos, with every video of their stories (Video.story), so the cards are
 * whole and don't grow when the rest of the feed arrives. Undefined when nothing has been fetched yet.
 */
export function readVideoSeed(): VideoFeed | undefined {
  const feed = readVideos();
  if (!feed) return undefined;
  const stories = new Set<string>();
  const lone = new Set<string>();
  for (const v of feed.videos) {
    if (stories.size + lone.size >= SEED_CARDS) break;
    if (v.story) stories.add(v.story);
    else lone.add(v.id);
  }
  const counts: Record<string, number> = {};
  for (const v of feed.videos) counts[v.channel] = (counts[v.channel] ?? 0) + 1;
  return { ...feed, videos: feed.videos.filter((v) => lone.has(v.id) || (!!v.story && stories.has(v.story))), counts };
}

/** The video bulletins for the site (scripts/export-bulletins.ts), or undefined before the deploy has written them. */
export function readBulletins(): BulletinsFile | undefined {
  return readData<BulletinsFile>(BULLETINS_FILE);
}

/** The whole videos feed from `npm run fetch`, or undefined when nothing has been fetched yet. */
export function readVideos(): VideoFeed | undefined {
  return readData<VideoFeed>("/data/videos.json");
}
