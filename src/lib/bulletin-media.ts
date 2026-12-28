/**
 * A bulletin's other files, made from the rendered video (scripts/render-bulletin.mjs) with ffmpeg: the website's
 * smaller copy, and the story's cut, which Facebook caps at 60 seconds. Used by the scripts only.
 */
import { spawnSync } from "node:child_process";

/** A scene of the rendered video, as the renderer writes it beside the video (`<name>.scenes.json`). */
export interface RenderedScene {
  k: "open" | "run" | "story" | "close";
  i?: number;
  /** Start and end (seconds). */
  s: number;
  e: number;
}

/** Facebook takes video stories of 60 seconds at most; a little under, for the encoder's rounding. */
export const STORY_MAX_SECONDS = 59.5;

/**
 * The parts of the video the story keeps (seconds), or null when the whole video fits: the opener and the headline
 * list, then the stories in order while they fit, then the closer. Whole stories only, never one cut in the middle.
 */
export function storyCutPlan(scenes: RenderedScene[], max = STORY_MAX_SECONDS): [number, number][] | null {
  const total = scenes[scenes.length - 1]?.e ?? 0;
  if (total <= max) return null;
  const head = scenes.filter((s) => s.k === "open" || s.k === "run");
  const close = scenes.find((s) => s.k === "close");
  const stories = scenes.filter((s) => s.k === "story");
  if (!head.length || !close || !stories.length) return null;
  const parts: [number, number][] = [[head[0].s, head[head.length - 1].e]];
  let length = parts[0][1] - parts[0][0] + (close.e - close.s);
  for (const s of stories) {
    if (length + (s.e - s.s) > max) break;
    parts.push([s.s, s.e]);
    length += s.e - s.s;
  }
  parts.push([close.s, close.e]);
  // Neighbouring parts made one: fewer joins.
  return parts.reduce<[number, number][]>((out, p) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - p[0]) < 0.01) last[1] = p[1];
    else out.push([...p]);
    return out;
  }, []);
}

/**
 * A scene opens under a cover that lifts away in half a second (template.html wipeAt). A cut that begins with a story
 * starts this far into it, so its first frame is the story and not a flat colour; the voice starts later still.
 */
const LEAD_IN = 0.45;
const after = (start: number) => Math.round((start + LEAD_IN) * 1000) / 1000;

/**
 * The YouTube Short's order: the first story before anything else (a Short is kept or swiped away in its first
 * seconds, and an opener gives nobody a reason to stay), then the headline list, the other stories and the closer.
 * The opener is left out. Null when there is nothing to reorder: fewer than two stories, or a scene missing.
 */
export function leadFirstPlan(scenes: RenderedScene[]): [number, number][] | null {
  const run = scenes.find((s) => s.k === "run");
  const close = scenes.find((s) => s.k === "close");
  const stories = scenes.filter((s) => s.k === "story");
  if (!run || !close || stories.length < 2) return null;
  return [
    [after(stories[0].s), stories[0].e],
    [run.s, run.e],
    [stories[1].s, close.e],
  ];
}

/**
 * One story on its own: its scene, then the closer (Bartaboard's name and when the next bulletin is). Null when the
 * story or the closer isn't among the scenes.
 */
export function clipPlan(scenes: RenderedScene[], story: number): [number, number][] | null {
  const s = scenes.find((x) => x.k === "story" && x.i === story);
  const close = scenes.find((x) => x.k === "close");
  if (!s || !close) return null;
  return Math.abs(s.e - close.s) < 0.01 ? [[after(s.s), close.e]] : [[after(s.s), s.e], [close.s, close.e]];
}

/** How many stories a cut keeps. */
export const storiesKept = (scenes: RenderedScene[], parts: [number, number][]) =>
  scenes.filter((s) => s.k === "story" && parts.some(([a, b]) => s.s >= a - 0.01 && s.e <= b + 0.01)).length;

// The same picture settings as the render (closed groups of pictures, a key frame at least every 3 seconds), which
// Facebook's and Instagram's specifications ask for, and the file's index at its front, which Instagram requires.
const VIDEO = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", "30", "-g", "90", "-keyint_min", "30", "-flags", "+cgop"];
const AUDIO = ["-c:a", "aac", "-ar", "48000", "-ac", "2"];

function ffmpeg(args: string[]): void {
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || "").trim().slice(-300)}`);
}

/** The website's copy: 720×1280, about 2 Mbit/s, so a minute is some 15 MB less than the original on a phone. */
export function makeWebCopy(src: string, dst: string): void {
  ffmpeg(["-i", src, "-vf", "scale=720:1280:flags=lanczos", ...VIDEO, "-crf", "27", "-maxrate", "2000k", "-bufsize", "4000k", ...AUDIO, "-b:a", "96k", "-movflags", "+faststart", dst]);
}

/** The story's cut: the parts joined, each with a short fade of sound at its ends so a join doesn't click. */
export function makeStoryCut(src: string, dst: string, parts: [number, number][]): void {
  const chains: string[] = [];
  parts.forEach(([a, b], i) => {
    const d = (b - a).toFixed(3);
    chains.push(`[0:v]trim=start=${a.toFixed(3)}:end=${b.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`);
    chains.push(`[0:a]atrim=start=${a.toFixed(3)}:end=${b.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.12,afade=t=out:st=${(Number(d) - 0.15).toFixed(3)}:d=0.15[a${i}]`);
  });
  const filter = `${chains.join(";")};${parts.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${parts.length}:v=1:a=1[v][a]`;
  ffmpeg(["-i", src, "-filter_complex", filter, "-map", "[v]", "-map", "[a]", ...VIDEO, "-crf", "20", ...AUDIO, "-b:a", "160k", "-movflags", "+faststart", dst]);
}

/** One frame of the video as a JPEG: a cut's thumbnail, taken once its scene has settled. */
export function makeStill(src: string, dst: string, at: number): void {
  ffmpeg(["-ss", at.toFixed(2), "-i", src, "-frames:v", "1", "-q:v", "3", dst]);
}

/**
 * A Short's designed thumbnail (bulletin-thumbnail.ts) as a JPEG at `dst`, by scripts/render-thumbnail.mjs (Chrome).
 * False when it couldn't be made: the caller then uses a frame of the video.
 */
export function renderThumbnail(card: { look: string; chip: string; headline: string }, dst: string): boolean {
  const r = spawnSync("node", ["scripts/render-thumbnail.mjs", "--look", card.look, "--chip", card.chip, "--headline", card.headline, "--out", dst], { encoding: "utf8", timeout: 90_000 });
  return r.status === 0;
}

/** A file's length in seconds (ffprobe), or null. */
export function durationOf(file: string): number | null {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const d = Number(r.stdout);
  return Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null;
}
