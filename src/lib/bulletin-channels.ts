/**
 * A bulletin's other destinations (docs/bulletin.md): the Page's story and the Instagram Reel, which can't be
 * scheduled and go out from the timed run at the bulletin's time, and the YouTube Short, scheduled when the video is
 * made. Which are on (repository variables), and what is due when. Pure: no I/O.
 */
import type { Bulletin, ChannelName, ChannelState, ClipDestination } from "./bulletin-store";

/** Past its time by this much, a destination not yet out is given up on: news an hour late isn't the bulletin's. */
export const CHANNEL_LATE_MS = 45 * 60_000;

export type ChannelSwitches = Record<ChannelName, boolean>;

/**
 * Which destinations are on: BULLETIN_STORY and BULLETIN_INSTAGRAM unless "off", BULLETIN_YOUTUBE only when "on"
 * (until YouTube's audit of the API project passes, uploads are locked private for good).
 */
export function channelSwitches(env: Record<string, string | undefined>): ChannelSwitches {
  const v = (k: string) => (env[k] ?? "").trim().toLowerCase();
  return { story: v("BULLETIN_STORY") !== "off", instagram: v("BULLETIN_INSTAGRAM") !== "off", youtube: v("BULLETIN_YOUTUBE") === "on" };
}

export type ChannelStep = "wait" | "post" | "late" | "stop" | "none";

/**
 * What the timed run does with one destination of a bulletin at `now`: post it (its time has come and the bulletin is
 * on the Page, scheduled or out), give up (too late), stop it (the bulletin was stopped or taken down), wait, or
 * nothing (not waiting).
 */
export function channelStep(b: Bulletin, name: ChannelName, now: number): ChannelStep {
  const c: ChannelState | undefined = b.channels[name];
  if (!c || c.state !== "waiting") return "none";
  if (b.status === "skipped" || b.status === "failed" || b.status === "rejected") return "stop";
  if (b.status !== "ready" && b.status !== "posted") return "wait";
  const at = Date.parse(b.scheduledAt);
  if (now < at) return "wait";
  if (now > at + CHANNEL_LATE_MS) return "late";
  return "post";
}

/**
 * The YouTube Short, which YouTube publishes itself at its time: marked out once the time has passed, removed when
 * the bulletin was stopped or taken down (waiting or out).
 */
export function youtubeStep(b: Bulletin, now: number): "out" | "remove" | "none" {
  const c = b.channels.youtube;
  if (!c?.id || (c.state !== "waiting" && c.state !== "posted")) return "none";
  if (b.status === "skipped" || b.status === "failed") return "remove";
  if (c.state === "waiting" && (b.status === "ready" || b.status === "posted") && now >= Date.parse(b.scheduledAt)) return "out";
  return "none";
}

/** Where a bulletin is and goes, a line each, for Telegram and the admin: its page on the site, then the others. */
export function destinationLines(b: Bulletin, site = "https://bartaboard.com"): { label: string; state: string; link?: string }[] {
  const out: { label: string; state: string; link?: string }[] = [];
  const m = b.channels.media;
  if (m && (b.status === "ready" || b.status === "posted")) {
    const at = Date.parse(b.scheduledAt);
    const d = new Date(at + 6 * 3600_000).toISOString();
    out.push({ label: "Website", state: b.status === "posted" || Date.now() >= at ? "on the site (within 15 minutes of its time)" : "goes on the site at its time", link: `${site}/bulletin/${d.slice(0, 10)}-${d.slice(11, 13)}${d.slice(14, 16)}/` });
  }
  for (const name of ["story", "instagram", "youtube"] as const) {
    const c = b.channels[name];
    if (!c || c.state === "off") continue;
    const line = channelLine(name, c)!;
    const [label, ...rest] = line.split(": ");
    out.push({ label, state: rest.join(": "), ...(c.link ? { link: c.link } : {}) });
  }
  const clip = b.channels.clip;
  if (clip) {
    const due = new Date(Date.parse(clip.due) + 6 * 3600_000).toISOString().slice(11, 16);
    for (const dest of ["facebook", "instagram", "youtube"] as const) {
      const c = clip[dest];
      if (!c || c.state === "off") continue;
      const state = { waiting: `goes out at ${due}`, posted: "out", failed: `failed: ${c.error ?? "no reason given"}`, stopped: "stopped", off: "off" }[c.state];
      out.push({ label: `Story ${clip.story + 1} on its own · ${CLIP_LABEL[dest]}`, state, ...(c.link ? { link: c.link } : {}) });
    }
  }
  return out;
}

/** A destination's line for Telegram and the admin. */
export function channelLine(name: ChannelName, c: ChannelState | undefined): string | null {
  if (!c) return null;
  const label = { story: "Facebook story", instagram: "Instagram Reel", youtube: "YouTube Short" }[name];
  const state = { waiting: "goes out at its time", posted: "out", failed: `failed: ${c.error ?? "no reason given"}`, stopped: "stopped", off: "off" }[c.state];
  return `${label}: ${state}`;
}

// ---------- one story on its own (the clip) ----------

/** The clip goes out this long after its bulletin: the day's videos spread out, and never two at one minute. */
export const CLIP_DELAY_MS = 90 * 60_000;
/**
 * YouTube takes this many clips a day at most: one after each of the day's four bulletins. With the two bulletins it
 * also takes (bulletinOnYoutube) that is six videos a day, the most its spam policy (many like videos from one
 * channel) is trusted with.
 */
export const CLIP_YOUTUBE_PER_DAY = 4;
/**
 * From this hour (Dhaka), a bulletin itself goes to YouTube: the evening's and the night's. In the Shorts' first
 * week a story on its own was watched some 25 times as much as a whole bulletin (median 172 views against 7), so
 * the morning's and the afternoon's now send only their story.
 */
export const BULLETIN_YOUTUBE_FROM_HOUR = 17;

/** Whether the bulletin itself goes to YouTube: one of the table's from 17:00, and any made by hand. */
export function bulletinOnYoutube(at: number, kind: string): boolean {
  return kind !== "slot" || new Date(at + 6 * 3600_000).getUTCHours() >= BULLETIN_YOUTUBE_FROM_HOUR;
}

const CLIP_LABEL: Record<ClipDestination, string> = { facebook: "Facebook Reel", instagram: "Instagram Reel", youtube: "YouTube Short" };

/**
 * Whether clips are made (BULLETIN_CLIPS, on unless "off"), and how many a day YouTube takes (BULLETIN_CLIP_YOUTUBE,
 * a number from 0 to 6; unset, CLIP_YOUTUBE_PER_DAY). YouTube's also needs BULLETIN_YOUTUBE on.
 */
export function clipSwitches(env: Record<string, string | undefined>): { on: boolean; youtubeMax: number } {
  const n = Number((env.BULLETIN_CLIP_YOUTUBE ?? "").trim());
  const set = (env.BULLETIN_CLIP_YOUTUBE ?? "").trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 6;
  return { on: (env.BULLETIN_CLIPS ?? "").trim().toLowerCase() !== "off", youtubeMax: set ? n : CLIP_YOUTUBE_PER_DAY };
}

const INCIDENT = /বিস্ফোরণ|আগুন|অগ্নিকাণ্ড|নিহত|আহত|মৃত্যু|মরদেহ|লাশ|গ্রেপ্তার|আটক|রিমান্ড|পরোয়ানা|উদ্ধার|দুর্ঘটনা|সংঘর্ষ|হামলা|অবতরণ|ভূমিকম্প|ডাকাতি|ছিনতাই|ধস/;
const DAILY_LIFE = /ভাড়া|দাম|মূল্য|ছুটি|সেবা|ব্যাংক|বিদ্যুৎ|গ্যাস|পানি|ভর্তি|পরীক্ষা|ফল প্রকাশ|বেতন|ভাতা|সুদ|টাকা|ডলার|সোনা|স্বর্ণ|যানজট|ট্রেন|বাস চলাচল|ফ্লাইট|আবহাওয়া|শীত|বৃষ্টি|টিকা/;
const ROUTINE = /সফর|পরিদর্শন|বৈঠক|সাক্ষাৎ|উদ্বোধন|শ্রদ্ধা|আহ্বান|মোতায়েন|তফসিল|শুভেচ্ছা|শোক|বাণী|সমাবর্তন|স্মরণসভা/;
const CLIP_SECTIONS: Record<string, number> = { entertainment: 1, sports: 1, crime: 1 };

/** How well a story suits going out on its own, by its headline and section (clipStoryIndex). */
export function clipScore(story: { headline: string; section?: string }): number {
  const h = story.headline;
  return (INCIDENT.test(h) ? 2 : 0) + (DAILY_LIFE.test(h) ? 2 : 0) + (CLIP_SECTIONS[story.section ?? ""] ?? 0) - (ROUTINE.test(h) ? 2 : 0);
}

/**
 * Which story is the clip. Never the first: it leads the bulletin's cover and opens its YouTube Short, and the same
 * story twice an hour and a half apart is what the platforms call repetitive. Of the others, the one that suits best
 * (clipScore): in the Shorts' first week, incidents, news that touches daily life and well-known names were watched
 * most, visits and statements least. The earlier story on a tie, as the bulletin ranks them. None with one story.
 */
export function clipStoryIndex(stories: { headline: string; section?: string }[]): number | null {
  if (stories.length < 2) return null;
  let best = 1;
  for (let i = 2; i < stories.length; i++) if (clipScore(stories[i]) > clipScore(stories[best])) best = i;
  return best;
}

/** Whether a bulletin's clip goes to YouTube too: while the day has taken fewer than its cap. */
export const clipOnYoutube = (alreadyToday: number, max = CLIP_YOUTUBE_PER_DAY): boolean => alreadyToday < max;

export type ClipStep = "wait" | "due" | "late" | "stop" | "none";

/**
 * What the timed run does with one destination of a bulletin's clip at `now`. due: its time has come (Instagram's is
 * published; Facebook's and YouTube's, scheduled when it was made, are looked up and marked out). late: Instagram's
 * missed its time by 45 minutes. stop: the bulletin was stopped or taken down, so the clip is taken off too (one
 * already out on Instagram can't be: its API has no delete). wait, or nothing to do.
 */
export function clipStep(b: Bulletin, dest: ClipDestination, now: number): ClipStep {
  const clip = b.channels.clip;
  const c = clip?.[dest];
  if (!clip || !c) return "none";
  if (b.status === "skipped" || b.status === "failed" || b.status === "rejected") {
    return c.state === "waiting" || (c.state === "posted" && dest !== "instagram" && !!c.id) ? "stop" : "none";
  }
  if (c.state !== "waiting") return "none";
  if (b.status !== "ready" && b.status !== "posted") return "wait";
  const due = Date.parse(clip.due);
  if (now < due) return "wait";
  if (dest === "instagram" && now > due + CHANNEL_LATE_MS) return "late";
  return "due";
}
