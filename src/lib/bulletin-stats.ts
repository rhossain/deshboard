/**
 * How the video bulletins do (docs/bulletin.md, "Numbers"): each bulletin's views on every destination, taken a day
 * after it went out and again after three days (Instagram's numbers can arrive up to 48 hours late), kept on the
 * bulletin (channels.stats) and summed up by the time of day it went out, to decide the times on.
 *
 *   Facebook Reel   plays, reach, average watch time   /{video}/video_insights        read_insights
 *   Instagram Reel  views, reach, average watch time   /{media}/insights              instagram_manage_insights
 *   YouTube Short   views                              videos.list statistics         YOUTUBE_API_KEY
 *   Website         plays                              the bulletin_plays table (functions/api/bulletin-play.ts)
 *
 * The Page's story has no numbers through the API worth having, so it isn't counted. Pure but for the collectors,
 * which take their fetch.
 */
import type { Bulletin } from "./bulletin-store";
import { graph, type GraphAccess, pageToken } from "./facebook-graph";
import type { Db } from "./social-db";

export interface Snapshot {
  /** When it was taken (ISO). */
  at: string;
  reel?: { plays: number; reach?: number; avgWatchS?: number };
  instagram?: { views: number; reach?: number; avgWatchS?: number };
  youtube?: { views: number };
  web?: { plays: number };
  /** What couldn't be read, and why (a missing permission, say). */
  missing?: string[];
}

export interface BulletinStats {
  d1?: Snapshot;
  d3?: Snapshot;
}

/** Views across the destinations: what a bulletin is compared by. */
export const totalViews = (s: Snapshot) => (s.reel?.plays ?? 0) + (s.instagram?.views ?? 0) + (s.youtube?.views ?? 0) + (s.web?.plays ?? 0);

const DAY = 86_400_000;

/** Which snapshot is due for a bulletin at `now`: a day after its time, then three; none for one that didn't go out. */
export function statsDue(b: Bulletin, now: number): "d1" | "d3" | null {
  if (b.status !== "posted") return null;
  const age = now - Date.parse(b.scheduledAt);
  const s = b.channels.stats;
  if (age >= 3 * DAY && !s?.d3 && age < 10 * DAY) return "d3";
  if (age >= DAY && !s?.d1 && age < 3 * DAY) return "d1";
  return null;
}

/** "HH:MM" in Dhaka: the time of day a bulletin went out, which the summary groups by. */
export const slotOf = (at: string) => new Date(Date.parse(at) + 6 * 3600_000).toISOString().slice(11, 16);

export interface SlotSummary {
  slot: string;
  /** Bulletins with a day's numbers. */
  count: number;
  /** Averages over those: all views, then each destination's. */
  views: number;
  reel: number;
  instagram: number;
  youtube: number;
  web: number;
  /** The Reel's average watch time, seconds, where Facebook gave it. */
  watchS: number | null;
  best: { id: string; at: string; views: number } | null;
  worst: { id: string; at: string; views: number } | null;
}

/**
 * The bulletins' numbers a day after they went out, by the time of day: how many, the average views (all, and each
 * destination's), the Reel's average watch time, the best and the worst. Busiest first.
 */
export function slotSummary(bulletins: Bulletin[]): SlotSummary[] {
  const by = new Map<string, Bulletin[]>();
  for (const b of bulletins) {
    if (!b.channels.stats?.d1) continue;
    const slot = slotOf(b.scheduledAt);
    by.set(slot, [...(by.get(slot) ?? []), b]);
  }
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : 0);
  return [...by]
    .map(([slot, list]) => {
      const snaps = list.map((b) => ({ b, s: b.channels.stats!.d1! }));
      const ranked = [...snaps].sort((x, y) => totalViews(y.s) - totalViews(x.s));
      const watch = snaps.map((x) => x.s.reel?.avgWatchS).filter((x): x is number => typeof x === "number");
      const pick = (x: (typeof snaps)[number] | undefined) => (x ? { id: x.b.id, at: x.b.scheduledAt, views: totalViews(x.s) } : null);
      return {
        slot,
        count: snaps.length,
        views: avg(snaps.map((x) => totalViews(x.s))),
        reel: avg(snaps.map((x) => x.s.reel?.plays ?? 0)),
        instagram: avg(snaps.map((x) => x.s.instagram?.views ?? 0)),
        youtube: avg(snaps.map((x) => x.s.youtube?.views ?? 0)),
        web: avg(snaps.map((x) => x.s.web?.plays ?? 0)),
        watchS: watch.length ? Math.round((watch.reduce((a, x) => a + x, 0) / watch.length) * 10) / 10 : null,
        best: pick(ranked[0]),
        worst: ranked.length > 1 ? pick(ranked[ranked.length - 1]) : null,
      };
    })
    .sort((a, b) => b.views - a.views || a.slot.localeCompare(b.slot));
}

const n = (x: number) => x.toLocaleString("en-US");

/** "Reel 1,240 · Instagram 310 · YouTube 95 · website 22 (1,667 in all)". */
export function statsLine(s: Snapshot): string {
  const parts = [
    s.reel && `Reel ${n(s.reel.plays)}${s.reel.avgWatchS ? ` (avg ${s.reel.avgWatchS} s watched)` : ""}`,
    s.instagram && `Instagram ${n(s.instagram.views)}`,
    s.youtube && `YouTube ${n(s.youtube.views)}`,
    s.web && `website ${n(s.web.plays)}`,
  ].filter(Boolean);
  return `${parts.join(" · ") || "no numbers yet"}${parts.length > 1 ? ` (${n(totalViews(s))} in all)` : ""}`;
}

// ---------- the collectors ----------

type Insight = { name: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } };
const valueOf = (data: Insight[] | undefined, name: string): number | undefined => {
  const i = (data ?? []).find((d) => d.name === name);
  const v = i?.total_value?.value ?? i?.values?.[0]?.value;
  return typeof v === "number" ? v : undefined;
};

/** Why a Graph call failed, as the admin should read it. */
function why(e: unknown, permission: string): string {
  const m = (e as Error).message;
  return /\(#10\)|\(code 10\)|\(code 200\)|permission/i.test(m) ? `needs the ${permission} permission on FB_PAGE_TOKEN` : m.slice(0, 160);
}

/** The Reel's plays, reach and average watch time (a Page video's views, when it was too long for a Reel). */
export async function reelNumbers(access: GraphAccess, videoId: string): Promise<Snapshot["reel"]> {
  const token = await pageToken(access);
  try {
    const { data } = await graph<{ data?: Insight[] }>(`/${videoId}/video_insights`, { metric: "blue_reels_play_count,post_impressions_unique,post_video_avg_time_watched" }, token, "GET");
    const plays = valueOf(data, "blue_reels_play_count");
    if (plays !== undefined) {
      const ms = valueOf(data, "post_video_avg_time_watched");
      return { plays, reach: valueOf(data, "post_impressions_unique"), ...(ms ? { avgWatchS: Math.round(ms / 100) / 10 } : {}) };
    }
  } catch (e) {
    if (/permission|\(code 10\)|\(code 200\)/i.test((e as Error).message)) throw e;
    // Not a Reel's metrics: a Page video's, below.
  }
  const { data } = await graph<{ data?: Insight[] }>(`/${videoId}/video_insights`, { metric: "total_video_views,total_video_avg_time_watched" }, token, "GET");
  const ms = valueOf(data, "total_video_avg_time_watched");
  return { plays: valueOf(data, "total_video_views") ?? 0, ...(ms ? { avgWatchS: Math.round(ms / 100) / 10 } : {}) };
}

/** The Instagram Reel's views, reach and average watch time. */
export async function instagramNumbers(access: GraphAccess, mediaId: string): Promise<Snapshot["instagram"]> {
  const token = await pageToken(access);
  const { data } = await graph<{ data?: Insight[] }>(`/${mediaId}/insights`, { metric: "views,reach,ig_reels_avg_watch_time" }, token, "GET");
  const ms = valueOf(data, "ig_reels_avg_watch_time");
  return { views: valueOf(data, "views") ?? 0, reach: valueOf(data, "reach"), ...(ms ? { avgWatchS: Math.round(ms / 100) / 10 } : {}) };
}

/** The YouTube Short's public view count. */
export async function youtubeNumbers(apiKey: string, videoId: string, fetchImpl: typeof fetch = fetch): Promise<Snapshot["youtube"]> {
  const res = await fetchImpl(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(apiKey)}`, { signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as { items?: { statistics?: { viewCount?: string } }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`YouTube answered ${res.status}: ${body.error?.message ?? ""}`);
  return { views: Number(body.items?.[0]?.statistics?.viewCount ?? 0) };
}

/** Plays on the website, all days. */
export async function webPlays(db: Db, id: string): Promise<number> {
  const row = await db.first<{ plays: number | null }>("SELECT SUM(plays) AS plays FROM bulletin_plays WHERE bulletin_id = ?", [id]);
  return Number(row?.plays ?? 0);
}

/** A snapshot of everything a bulletin went to; what can't be read is listed, never fatal. */
export async function takeSnapshot(b: Bulletin, deps: { db: Db; fb: GraphAccess | null; youtubeKey?: string; fetchImpl?: typeof fetch; now?: number }): Promise<Snapshot> {
  const s: Snapshot = { at: new Date(deps.now ?? Date.now()).toISOString() };
  const missing: string[] = [];
  if (b.fbPostId && deps.fb) {
    try {
      s.reel = await reelNumbers(deps.fb, b.fbPostId);
    } catch (e) {
      missing.push(`Reel: ${why(e, "read_insights")}`);
    }
  }
  const ig = b.channels.instagram;
  if (ig?.state === "posted" && ig.id && deps.fb) {
    try {
      s.instagram = await instagramNumbers(deps.fb, ig.id);
    } catch (e) {
      missing.push(`Instagram: ${why(e, "instagram_manage_insights")}`);
    }
  }
  const yt = b.channels.youtube;
  if (yt?.state === "posted" && yt.id) {
    if (!deps.youtubeKey) missing.push("YouTube: YOUTUBE_API_KEY isn't set");
    else {
      try {
        s.youtube = await youtubeNumbers(deps.youtubeKey, yt.id, deps.fetchImpl);
      } catch (e) {
        missing.push(`YouTube: ${(e as Error).message.slice(0, 160)}`);
      }
    }
  }
  if (b.channels.media) {
    try {
      s.web = { plays: await webPlays(deps.db, b.id) };
    } catch (e) {
      missing.push(`website: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  if (missing.length) s.missing = missing;
  return s;
}
