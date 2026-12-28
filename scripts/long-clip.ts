/**
 * A story on its own, told at length (docs/bulletin.md, "One story on its own"): a script of about seventy words with
 * the story's four or five main points (Claude, from its article), its own voice clip (ElevenLabs), and a render of
 * its own, cut to the story and the closer. About forty seconds, where the cut from the bulletin was sixteen.
 * Used by the bulletins' make step (run-bulletins.ts prepareClip) and by the ops task `clip-try`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type BulletinStory, bulletinSpec } from "../src/lib/bulletin";
import { clipPlan, durationOf, makeStoryCut, type RenderedScene } from "../src/lib/bulletin-media";
import { type LongTelling, writeLongScript } from "../src/lib/bulletin-script";
import { findVoice, speak, VOICE_MODEL, VOICE_NAME } from "../src/lib/elevenlabs";

export type LongClip = { file: string; seconds: number; telling: LongTelling } | { file: null; why: string };

/**
 * The story's own video at `dir`/clip.mp4. `why` when it can't be made (no script writer or voice here, no article
 * to read, a script that doesn't hold, a failed render): the caller cuts the story from the bulletin instead.
 * Switched off with BULLETIN_CLIP_LONG=off.
 */
export async function makeLongClip(story: BulletinStory, at: number, dir: string, env: Record<string, string | undefined>, say: (line: string) => void): Promise<LongClip> {
  const no = (why: string): LongClip => ({ file: null, why });
  if (env.BULLETIN_CLIP_LONG?.trim().toLowerCase() === "off") return no("switched off (BULLETIN_CLIP_LONG)");
  const claudeKey = env.ANTHROPIC_API_KEY?.trim();
  const eleven = env.ELEVENLABS_API_KEY?.trim();
  if (!claudeKey) return no("ANTHROPIC_API_KEY isn't set here");
  if (!eleven) return no("ELEVENLABS_API_KEY isn't set here");

  const written = await writeLongScript(story, { apiKey: claudeKey, model: env.BULLETIN_MODEL?.trim() || undefined, workspaceId: env.ANTHROPIC_WORKSPACE_ID?.trim() || undefined });
  if (!written.telling) return no(written.why);
  const telling = written.telling;

  const voiceId = env.BULLETIN_VOICE_ID?.trim() || (await findVoice(eleven, env.BULLETIN_VOICE?.trim() || VOICE_NAME));
  if (!voiceId) return no("the voice wasn't found among the ElevenLabs account's voices");
  const spoken = await speak(telling.script, { apiKey: eleven, voiceId, model: env.BULLETIN_VOICE_MODEL?.trim() || VOICE_MODEL });
  writeFileSync(path.join(dir, "clip-story.mp3"), spoken.audio);
  say(`- single story: told at length, ${telling.script.trim().split(/\s+/).length} words in ${telling.points.length} points (${telling.script.length} characters voiced)`);

  // A bulletin of one story, as the renderer knows it; its opener and headline list are cut away below.
  const spec = bulletinSpec(at, [story], { closeAudio: existsSync(path.join(dir, "close.mp3")) ? "close.mp3" : undefined });
  spec.stories[0] = { ...spec.stories[0], script: telling.script, visual: { type: "points", title: telling.title, items: telling.points }, audio: "clip-story.mp3", ...(spoken.words.length ? { words: spoken.words } : {}) };
  delete spec.stories[0].update;
  const specFile = path.join(dir, "clip.spec.json");
  writeFileSync(specFile, JSON.stringify(spec, null, 2));
  const full = path.join(dir, "clip-full.mp4");
  const render = spawnSync("node", ["scripts/render-bulletin.mjs", specFile, "--out", full, "--jobs", env.BULLETIN_JOBS?.trim() || "4"], { stdio: "inherit" });
  if (render.status !== 0) return no("its render failed (see the run's log)");
  const plan = clipPlan(JSON.parse(readFileSync(full.replace(/\.mp4$/, ".scenes.json"), "utf8")) as RenderedScene[], 0);
  if (!plan) return no("its scene isn't in the render");
  const file = path.join(dir, "clip.mp4");
  makeStoryCut(full, file, plan);
  return { file, seconds: durationOf(file) ?? 0, telling };
}
