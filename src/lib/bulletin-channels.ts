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
/** YouTube takes this many clips a day at most: its spam policy is against many like videos from one channel. */
export const CLIP_YOUTUBE_PER_DAY = 2;
/** From this hour (Dhaka), a bulletin's clip may go to YouTube: the evening's and the night's, when most watch. */
export const CLIP_YOUTUBE_FROM_HOUR = 17;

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

/**
 * Which story is the clip: the second. The first already opens the bulletin's own YouTube Short and leads its cover,
 * and the same story twice an hour and a half apart is what the platforms call repetitive. None with one story.
 */
export const clipStoryIndex = (stories: unknown[]): number | null => (stories.length >= 2 ? 1 : null);

/** Whether the clip of a bulletin going out at `at` goes to YouTube too: an evening or night one, under the day's cap. */
export function clipOnYoutube(at: number, alreadyToday: number, max = CLIP_YOUTUBE_PER_DAY): boolean {
  const hour = new Date(at + 6 * 3600_000).getUTCHours();
  return hour >= CLIP_YOUTUBE_FROM_HOUR && alreadyToday < max;
}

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
