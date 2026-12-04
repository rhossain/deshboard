/**
 * A bulletin's other destinations (docs/bulletin.md): the Page's story and the Instagram Reel, which can't be
 * scheduled and go out from the timed run at the bulletin's time, and the YouTube Short, scheduled when the video is
 * made. Which are on (repository variables), and what is due when. Pure: no I/O.
 */
import type { Bulletin, ChannelName, ChannelState } from "./bulletin-store";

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
  return out;
}

/** A destination's line for Telegram and the admin. */
export function channelLine(name: ChannelName, c: ChannelState | undefined): string | null {
  if (!c) return null;
  const label = { story: "Facebook story", instagram: "Instagram Reel", youtube: "YouTube Short" }[name];
  const state = { waiting: "goes out at its time", posted: "out", failed: `failed: ${c.error ?? "no reason given"}`, stopped: "stopped", off: "off" }[c.state];
  return `${label}: ${state}`;
}
