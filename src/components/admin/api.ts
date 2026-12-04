/** The admin page's calls to /api/admin (functions/api/admin), and the shapes they answer with. */
import type { SlotSummary } from "@/lib/bulletin-stats";
import type { BulletinStory } from "@/lib/bulletin";
import type { Bulletin } from "@/lib/bulletin-store";
import type { Block, Card, NewSavedItem, Platform, Policy, SavedItem, SocialPost } from "@/lib/social-store";
import type { QueueSettings } from "@/lib/social-settings";
import type { Slot } from "@/lib/slot-table";

export type { Block, Card, NewSavedItem, Platform, Policy, QueueSettings, SavedItem, Slot, SocialPost };

export interface Run {
  at: string;
  step: string;
  ok: boolean;
  summary: unknown;
}

export interface QueueData {
  now: string;
  platform: Platform;
  /** Whether this platform posts for real (else a trial). */
  live: boolean;
  settings: QueueSettings;
  /** This platform's slot table in effect. */
  slots: Slot[];
  /** The Page's slot table in effect (Settings edits it). */
  pageSlots: Slot[];
  blocks: Block[];
  runs: Run[];
  posts: SocialPost[];
}

/** The Bulletins tab's data (functions/api/admin/bulletins). */
export interface BulletinsData {
  now: string;
  /** Whether bulletins are posted (else made and previewed only). */
  live: boolean;
  settings: QueueSettings;
  bulletins: Bulletin[];
  /** How each time of day did over the last 30 days (src/lib/bulletin-stats.ts). */
  summary?: SlotSummary[];
}

export interface Health {
  now: string;
  live: boolean;
  instagramLive: boolean;
  lastRunMinutesAgo: number | null;
  runs: Run[];
  facebook: { ok: boolean; page?: string; error?: string };
  instagram: { ok: boolean; username?: string; used?: number; limit?: number; error?: string };
  telegram: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly post?: SocialPost,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(`/api/admin${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...rest,
    headers: json === undefined ? rest.headers : { "content-type": "application/json", ...rest.headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
  });
  // Access's sign-in page (an expired session) instead of the API's JSON.
  if (res.redirected || !res.headers.get("content-type")?.includes("json")) throw new ApiError(401, "signed out: reload the page to sign in again");
  const body = (await res.json()) as T & { error?: string; post?: SocialPost };
  if (!res.ok) throw new ApiError(res.status, body.error ?? res.statusText, body.post);
  return body;
}

export const api = {
  queue: (platform: Platform = "facebook") => call<QueueData>(`/queue?platform=${platform}`),
  history: (days = 7) => call<{ days: number; posts: SocialPost[] }>(`/history?days=${days}`),
  health: () => call<Health>("/health"),
  settings: (s: Partial<QueueSettings>) => call<QueueSettings>("/settings", { method: "PUT", json: s }),
  action: (post: SocialPost, action: string, extra: Record<string, unknown> = {}) =>
    call<SocialPost>(`/posts/${post.id}/${action}`, { method: "POST", json: { version: post.version, ...extra } }),
  edit: (post: SocialPost, e: { message?: string; scheduledAt?: string; order?: number[]; cards?: Card[]; policy?: Policy }) =>
    call<SocialPost>(`/posts/${post.id}`, { method: "PATCH", json: { version: post.version, ...e } }),
  create: (p: { message: string; link?: string; scheduledAt?: string }) => call<SocialPost>("/posts", { method: "POST", json: p }),
  createFromItem: (p: { card: Card; content: "news" | "video"; message?: string; scheduledAt?: string; platform?: Platform }) =>
    call<SocialPost>("/posts", { method: "POST", json: p }),
  /** One or several headlines or videos from the board: several make a carousel (functions/api/admin/posts). */
  createFromItems: (p: { cards: Card[]; content: "news" | "video" | "headlines" | "roundup"; message?: string; scheduledAt?: string; platform?: Platform }) =>
    call<SocialPost>("/posts", { method: "POST", json: p }),
  bulk: (action: string, posts: SocialPost[], extra: Record<string, unknown> = {}) =>
    call<{ results: { id: string; ok: boolean; error?: string }[] }>("/bulk", {
      method: "POST",
      json: { action, items: posts.map((p) => ({ id: p.id, version: p.version })), ...extra },
    }),
  unblock: (id: number) => call<{ ok: boolean }>(`/blocks/${id}`, { method: "DELETE" }),
  /** The headlines and videos saved from the board for a post (functions/api/admin/saved), newest first. */
  saved: () => call<{ items: SavedItem[] }>("/saved"),
  /** Saves one from the board (or refreshes the one saved before under its key). */
  save: (item: NewSavedItem) => call<{ item: SavedItem; created: boolean }>("/saved", { method: "POST", json: item }),
  unsave: (id: string) => call<{ ok: boolean }>(`/saved/${id}`, { method: "DELETE" }),
  /** Video bulletins (docs/bulletin.md): the last day's and the coming two days'. */
  bulletins: () => call<BulletinsData>("/bulletins"),
  /** One made by hand: for `at`, or for as soon as it is approved; `write` has the run write its scripts first. */
  createBulletin: (p: { stories: BulletinStory[]; at?: string; write?: boolean }) => call<Bulletin>("/bulletins", { method: "POST", json: p }),
  editBulletin: (b: Bulletin, e: { stories?: BulletinStory[]; caption?: string; at?: string }) =>
    call<Bulletin>(`/bulletins/${b.id}`, { method: "PATCH", json: { version: b.version, ...e } }),
  bulletinAction: (b: Bulletin, action: string) => call<Bulletin>(`/bulletins/${b.id}/${action}`, { method: "POST", json: { version: b.version } }),
};

const DHAKA = "Asia/Dhaka";

/** "16:00", as Dhaka's clock reads it. */
export const dhakaTime = (iso: string | number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: DHAKA, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** "Mon 19 Oct", Dhaka's day. */
export const dhakaDate = (iso: string | number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: DHAKA, weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

/** "2026-10-19", Dhaka's day, for grouping. */
export const dhakaDay = (iso: string | number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: DHAKA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** The ISO time for "HH:MM" Dhaka on the Dhaka day of `day`. */
export function atDhakaTime(day: string | number, hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const d = dhakaDay(day);
  return new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+06:00`).toISOString();
}

/** "in 25 min", "3 h ago". */
export function relative(iso: string, now: number): string {
  const min = Math.round((Date.parse(iso) - now) / 60_000);
  const abs = Math.abs(min);
  const text = abs < 60 ? `${abs} min` : `${Math.round(abs / 6) / 10} h`;
  return min >= 0 ? `in ${text}` : `${text} ago`;
}

export const CONTENT_LABEL: Record<string, string> = {
  headlines: "5 headlines",
  news: "Headline",
  video: "Video",
  roundup: "5 videos",
  custom: "Your post",
};

export const PLATFORM_LABEL: Record<Platform, string> = { facebook: "Facebook", instagram: "Instagram" };

export const POLICY_LABEL: Record<Policy, string> = {
  auto_unless_rejected: "Posts unless rejected",
  auto: "Posts by itself",
  manual: "Needs approval",
};
