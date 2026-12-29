/**
 * Video bulletins' queue (docs/bulletin.md), in two commands:
 *
 *   plan        every timed run (deploy.yml): drafts the table's bulletins an hour ahead (stories, a script for each
 *               from its article) and sends them for review; skips a draft nobody approved by its lock; and has each
 *               approved bulletin that is due made, by starting the Bulletins workflow for it.
 *   make <id>   the Bulletins workflow: the voice, the render, then the video to the admin's Telegram chat.
 *
 * BULLETINS: off (or unset: nothing happens), dry (everything but posting) or on: the video is put on the Page as a
 * Reel when it is made, scheduled for the bulletin's time (out at once when that is less than eleven minutes off), and
 * plan marks it posted once it is out. While posting is paused in the admin, on behaves as dry.
 *
 * Environment: CLOUDFLARE_ACCOUNT_ID and SOCIAL_DB_TOKEN (the admin's database), TELEGRAM_BOT_TOKEN and
 * TELEGRAM_ADMIN_CHAT_ID, ANTHROPIC_API_KEY (plan), ELEVENLABS_API_KEY (make), FB_PAGE_ID and FB_PAGE_TOKEN (on),
 * GITHUB_TOKEN and GITHUB_REPOSITORY
 * (plan starts the workflow; BULLETINS_REF, the branch its file is read from, is main unless set). Optional, as
 * scripts/make-bulletin.ts: BULLETIN_MODEL, ANTHROPIC_WORKSPACE_ID, BULLETIN_VOICE, BULLETIN_VOICE_ID,
 * BULLETIN_VOICE_MODEL, BULLETIN_JOBS, BULLETIN_DIR, SITE.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BULLETIN_TIMES, CLOSE_LINE, bulletinCaption, bulletinShortText, bulletinSpec, clipText, type BulletinStory, bulletinsToDraft, clockBn, draftStory, bulletinSlots } from "../src/lib/bulletin";
import { PER_SECTION, pickBulletin, type ToldStory, type UpdateVerdict, updateCandidates } from "../src/lib/bulletin-pick";
import { bulletinStep, NEVER_FINISHED, REDRAFTS, stillWorthMaking } from "../src/lib/bulletin-queue";
import { judgeUpdate, SCRIPT_MODEL, writeScript, writeScripts } from "../src/lib/bulletin-script";
import { type Bulletin, type BulletinClip, type BulletinMedia, bulletinForSlot, CLIP_DESTINATIONS, getBulletin, insertBulletin, listBulletins, setChannel, updateBulletin } from "../src/lib/bulletin-store";
import { findVoice, speak, VOICE_MODEL, VOICE_NAME, lowCreditsWarning, voiceCredits } from "../src/lib/elevenlabs";
import { graphFromEnv } from "../src/lib/facebook-graph";
import { deleteVideo, publishStory, publishVideo, setThumbnail, videoLink, videoState } from "../src/lib/facebook-reels";
import { CLIP_DELAY_MS, bulletinOnYoutube, channelStep, channelSwitches, clipOnYoutube, clipStep, clipStoryIndex, clipSwitches, youtubeStep } from "../src/lib/bulletin-channels";
import { statsDue, statsLine, takeSnapshot } from "../src/lib/bulletin-stats";
import { deleteShort, setShortThumbnail, shortLink, shortProcessed, thumbnailWhenReady, uploadShort, type YouTubeAccess, youtubeFromEnv } from "../src/lib/youtube-upload";
import { bulletinSlug } from "../src/lib/bulletin-site";
import { containerState, prepareReel, publishReel } from "../src/lib/instagram-graph";
import type { GraphAccess } from "../src/lib/facebook-graph";
import { clipPlan, durationOf, leadFirstPlan, makeStill, renderThumbnail, makeStoryCut, makeWebCopy, type RenderedScene, storiesKept, storyCutPlan } from "../src/lib/bulletin-media";
import { putObject, r2FromEnv } from "../src/lib/r2";
import { DATA_DIR, type PackedFeed, unpackFeed } from "../src/lib/packed";
import { pageStories, ROUTINE_WINDOW, titleSubjects, type ToldDay } from "../src/lib/page-posts";
import { dhakaDay } from "../src/components/time";
import { apiAccessFromEnv, type Db, fromApi } from "../src/lib/social-db";
import { queueSettings } from "../src/lib/social-settings";
import { readSettings, recordRun } from "../src/lib/social-store";
import { sendMessage, sendVideo, telegramFromEnv } from "../src/lib/telegram";
import { type LongClip, makeLongClip } from "./long-clip";
import { THUMB_VERSION, thumbnailCard } from "../src/lib/bulletin-thumbnail";
import { syncBulletinTelegram } from "../src/lib/telegram-bulletin";

const env = process.env;
const SITE = env.SITE?.trim() || env.SITE_URL?.trim() || "https://bartaboard.com";
const MODE = (env.BULLETINS ?? "").trim().toLowerCase();
const tg = telegramFromEnv(env);
const log: string[] = [];
const say = (line: string) => {
  console.log(line);
  log.push(line);
};

function database(): Db | null {
  const access = apiAccessFromEnv(env, existsSync("wrangler.toml") ? readFileSync("wrangler.toml", "utf8") : undefined);
  return access ? fromApi(access) : null;
}

/** The board's headlines: the file this run's fetch just wrote, else the live site's. */
async function feed() {
  const local = path.join("public", DATA_DIR, "news.json");
  if (existsSync(local)) return unpackFeed(JSON.parse(readFileSync(local, "utf8")) as PackedFeed);
  const res = await fetch(`${SITE}${DATA_DIR}/news.json`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`the board's headlines answered ${res.status}`);
  return unpackFeed((await res.json()) as PackedFeed);
}

/** Starts the Bulletins workflow for one bulletin; why not, when it can't. */
async function startMaking(id: string): Promise<string | null> {
  const token = env.GITHUB_TOKEN?.trim();
  const repo = env.GITHUB_REPOSITORY?.trim();
  if (!token || !repo) return "GITHUB_TOKEN or GITHUB_REPOSITORY isn't set";
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/bulletins.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: env.BULLETINS_REF?.trim() || "main", inputs: { id } }),
    signal: AbortSignal.timeout(20_000),
  });
  return res.status === 204 ? null : `GitHub answered ${res.status} to starting the Bulletins workflow`;
}

async function plan(db: Db): Promise<void> {
  const now = Date.now();
  const settings = queueSettings(await readSettings(db));
  const times = settings.bulletinTimes ?? BULLETIN_TIMES;
  const review = { lockMinutes: settings.bulletinLockMinutes, policy: settings.bulletinPolicy, trial: MODE !== "on", now };
  const recent = await listBulletins(db, { from: new Date(now - 20 * 3600_000).toISOString(), to: new Date(now + 26 * 3600_000).toISOString(), limit: 200 });

  // 1. Drafts for the table's bulletins that are an hour off.
  // (2. scripts for bulletins made by hand; 3. what is due.)
  for (const at of bulletinsToDraft(now, times, settings.bulletinLeadMinutes)) {
    const slot = new Date(at).toISOString();
    if (await bulletinForSlot(db, slot)) continue;
    if (recent.filter((b) => b.slot === slot && b.status === "rejected").length > REDRAFTS) continue;
    const board = await feed();
    // The stories bulletins of the last 20 hours told (or will tell): they come back only as updates, with something
    // new since (bulletin-pick.ts followUp). A rejected draft's never come back; a skipped or failed one told nothing.
    const told: ToldStory[] = recent
      .filter((b) => !["skipped", "failed"].includes(b.status))
      .flatMap((b) => b.stories.map((s) => ({ ...s, at: Date.parse(b.createdAt), final: b.status === "rejected" })));
    // The news of the time since the bulletin before this one was drafted.
    const before = bulletinSlots(at, times).filter((t) => t < at).pop() ?? at - 24 * 3600_000;
    const since = before - settings.bulletinLeadMinutes * 60_000;
    const ranked = pageStories(board.results.flatMap((r) => r.items), now);
    // What the bulletins of the last days told, for the daily round (the same title every day with new numbers).
    const earlier = await listBulletins(db, { from: new Date(now - (ROUTINE_WINDOW + 1) * 86_400_000).toISOString(), to: new Date(now).toISOString(), limit: 200 });
    const days: ToldDay[] = earlier
      .filter((b) => !["skipped", "failed", "rejected"].includes(b.status))
      .map((b) => ({ day: dhakaDay(b.scheduledAt), subjects: titleSubjects(b.stories.flatMap((s) => [s.headline, s.short])) }));
    // A told story still being reported comes back only if Claude reads a new development in the reports since.
    const updates = new Map<string, UpdateVerdict>();
    const unrelated = new Set<string>();
    const judgeKey = env.ANTHROPIC_API_KEY?.trim();
    if (judgeKey) {
      for (const c of updateCandidates(ranked, told, { now })) {
        try {
          const j = await judgeUpdate(c, { apiKey: judgeKey, model: env.BULLETIN_MODEL?.trim() || SCRIPT_MODEL, workspaceId: env.ANTHROPIC_WORKSPACE_ID?.trim() || undefined });
          say(`- told before, ${c.outlets} outlets since: ${c.story.lead.title} → ${!j ? "nothing new" : j.different ? `a different story from "${c.tellings[0].headline}"` : `update (${j.what || j.item.title})`}`);
          if (j?.different) unrelated.add(c.story.id);
          else if (j) updates.set(c.story.id, j);
        } catch (e) {
          say(`- told before: ${c.story.lead.title} → not judged (${(e as Error).message})`);
        }
      }
    }
    const { picks, alternatives } = pickBulletin(ranked, { now, count: settings.bulletinStories, since, told, updates, unrelated, days });
    if (picks.length < 3) {
      say(`- ${clockBn(at)}: too few fresh stories for a bulletin (${picks.length}); the next run tries again`);
      continue;
    }
    let notes: string[] = [];
    let stories: BulletinStory[] = picks.map(draftStory);
    let spare: BulletinStory[] = alternatives.map(draftStory);
    const key = env.ANTHROPIC_API_KEY?.trim();
    if (!key) notes.push("No script writer (ANTHROPIC_API_KEY): the scripts are the headlines.");
    else {
      // A story whose script can't be written gives way to the next runner-up whose can (writeScripts).
      const ask = { apiKey: key, model: env.BULLETIN_MODEL?.trim() || SCRIPT_MODEL, workspaceId: env.ANTHROPIC_WORKSPACE_ID?.trim() || undefined };
      ({ stories, alternatives: spare, notes } = await writeScripts(stories, spare, (story) => writeScript(story, ask), PER_SECTION));
    }
    const made = await insertBulletin(db, { kind: "slot", status: "draft", slot, scheduledAt: slot, stories, alternatives: spare, note: notes.join(" ") || null, createdBy: "run" });
    if (!made) continue; // Another run drafted it meanwhile.
    await syncBulletinTelegram(db, made, tg, review);
    say(`- ${clockBn(at)}: drafted with ${stories.length} stories${notes.length ? ` (${notes.length} notes)` : ""}`);
  }

  // 2. Bulletins made by hand in the admin that asked for their scripts to be written.
  const span = { statuses: ["draft", "approved", "rendering"] as Bulletin["status"][], from: new Date(now - 24 * 3600_000).toISOString(), limit: 50 };
  for (const b of await listBulletins(db, span)) {
    if (b.kind !== "manual" || b.status !== "draft" || b.locked) continue;
    const notes: string[] = [];
    const key = env.ANTHROPIC_API_KEY?.trim();
    let stories = b.stories;
    if (!key) notes.push("No script writer (ANTHROPIC_API_KEY): the scripts are the headlines.");
    else {
      const written: BulletinStory[] = [];
      for (const [i, story] of stories.entries()) {
        const r = await writeScript(story, { apiKey: key, model: env.BULLETIN_MODEL?.trim() || SCRIPT_MODEL, workspaceId: env.ANTHROPIC_WORKSPACE_ID?.trim() || undefined });
        written.push(r.story);
        if (!r.written) notes.push(`Story ${i + 1} is its headline only. ${r.warnings.join(" ")}`);
        else if (r.warnings.length) notes.push(`Story ${i + 1}: ${r.warnings.join(" ")}`);
      }
      stories = written;
    }
    try {
      const ready = await updateBulletin(db, b.id, b.version, { stories, locked: true, note: notes.join(" ") || null }, "run", "bulletin.scripts");
      await syncBulletinTelegram(db, ready, tg, review);
      say(`- by hand, ${clockBn(Date.parse(b.scheduledAt))}: scripts written${notes.length ? ` (${notes.length} notes)` : ""}`);
    } catch (e) {
      say(`- ${b.id}: ${(e as Error).message}`);
    }
  }

  // 3. What is due among those waiting.
  const waiting = await listBulletins(db, span);
  for (const b of waiting) {
    const step = bulletinStep(b, settings.bulletinLockMinutes, now, settings.bulletinPolicy);
    if (step === "wait") continue;
    try {
      if (step === "skip") {
        const done = await updateBulletin(db, b.id, b.version, { status: "skipped", decidedBy: "auto", decidedAt: new Date(now).toISOString() }, "run", "bulletin.missed");
        await syncBulletinTelegram(db, done, tg, review);
        say(`- ${clockBn(Date.parse(b.scheduledAt))}: skipped, nobody approved it in time`);
      } else if (step === "stuck") {
        const done = await updateBulletin(db, b.id, b.version, { status: "failed", error: NEVER_FINISHED }, "run", "bulletin.stuck");
        await syncBulletinTelegram(db, done, tg, review);
        say(`- ${clockBn(Date.parse(b.scheduledAt))}: its making never finished; marked failed`);
      } else {
        // A draft nobody touched by its lock goes out as it stands (bulletinPolicy): approved here, in the run's name.
        const approved = b.status === "draft" ? await updateBulletin(db, b.id, b.version, { status: "approved", locked: true, decidedBy: "auto", decidedAt: new Date(now).toISOString() }, "run", "bulletin.auto-approve") : b;
        if (b.status === "draft") say(`- ${clockBn(Date.parse(b.scheduledAt))}: nobody touched the draft by its lock, so it goes out as it stands`);
        // Marked first, so the next run doesn't start it again while this one's workflow is still queued.
        const rendering = await updateBulletin(db, approved.id, approved.version, { status: "rendering" }, "run", "bulletin.make");
        const why = await startMaking(b.id);
        if (why) {
          const failed = await updateBulletin(db, b.id, rendering.version, { status: "failed", error: why }, "run", "bulletin.make-failed");
          await syncBulletinTelegram(db, failed, tg, review);
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: couldn't be made: ${why}`);
        } else {
          await syncBulletinTelegram(db, rendering, tg, review);
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: approved and due; its video is being made`);
        }
      }
    } catch (e) {
      say(`- ${b.id}: ${(e as Error).message}`); // Changed by a person meanwhile: the next run looks again.
    }
  }
  // 4. Bulletins scheduled on Facebook whose time has come: out, or not.
  const fb = graphFromEnv(env);
  if (fb) {
    for (const b of await listBulletins(db, { statuses: ["ready"], from: new Date(now - 24 * 3600_000).toISOString(), limit: 20 })) {
      if (!b.fbPostId || now < Date.parse(b.scheduledAt)) continue;
      try {
        const state = await videoState(fb, b.fbPostId);
        if (state.state === "out") {
          const posted = await updateBulletin(db, b.id, b.version, { status: "posted", postedAt: new Date(now).toISOString(), permalink: await videoLink(fb, b.fbPostId) }, "run", "bulletin.posted");
          await syncBulletinTelegram(db, posted, tg, review);
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: out on the Page`);
        } else if (state.state === "failed") {
          const failed = await updateBulletin(db, b.id, b.version, { status: "failed", error: `Facebook couldn't publish it: ${state.detail}` }, "run", "bulletin.failed");
          await syncBulletinTelegram(db, failed, tg, review);
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: Facebook couldn't publish it: ${state.detail}`);
        } else if (now > Date.parse(b.scheduledAt) + 30 * 60_000) say(`- ${clockBn(Date.parse(b.scheduledAt))}: still not out on Facebook (${state.detail ?? "waiting"})`);
      } catch (e) {
        say(`- ${b.id}: ${(e as Error).message}`);
      }
    }
  }
  // 5. The other destinations whose time has come (bulletin-channels.ts): the story and the Instagram Reel go out now;
  // those of a stopped bulletin stop; past 45 minutes, given up.
  if (fb && MODE === "on" && !settings.paused) {
    const recentOnes = await listBulletins(db, { from: new Date(now - 24 * 3600_000).toISOString(), to: new Date(now + 3600_000).toISOString(), limit: 60 });
    for (const b of recentOnes) {
      let touched = false;
      for (const name of ["story", "instagram"] as const) {
        const step = channelStep(b, name, now);
        if (step === "none" || step === "wait") continue;
        touched = true;
        try {
          if (step === "stop") await setChannel(db, b.id, name, { ...b.channels[name]!, state: "stopped" });
          else if (step === "late") {
            await setChannel(db, b.id, name, { ...b.channels[name]!, state: "failed", error: "its time passed before it could go out" });
            say(`- ${clockBn(Date.parse(b.scheduledAt))}: the ${name === "story" ? "story" : "Instagram Reel"} missed its time`);
          } else await postChannel(db, b, name, fb, now);
        } catch (e) {
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: ${name === "story" ? "story" : "Instagram"}: ${(e as Error).message}; the next run tries again`);
        }
      }
      const yt = youtubeStep(b, now);
      if (yt !== "none") {
        touched = true;
        try {
          if (yt === "out") await setChannel(db, b.id, "youtube", { ...b.channels.youtube!, state: "posted", at: new Date(now).toISOString() });
          else {
            const access = youtubeFromEnv(env);
            if (access) {
              await deleteShort(access, b.channels.youtube!.id!);
              await setChannel(db, b.id, "youtube", { ...b.channels.youtube!, state: "stopped" });
              say(`- ${clockBn(Date.parse(b.scheduledAt))}: removed from YouTube (the bulletin was stopped)`);
            }
          }
        } catch (e) {
          say(`- ${clockBn(Date.parse(b.scheduledAt))}: YouTube: ${(e as Error).message}`);
        }
      }
      if (b.channels.clip) touched = (await clipRun(db, b, fb, now)) || touched;
      // Thumbnails YouTube wasn't ready for when the videos were made.
      const ytAccess = youtubeFromEnv(env);
      const fresh0 = ytAccess ? await getBulletin(db, b.id) : null;
      if (ytAccess && fresh0) {
        const own = fresh0.channels.youtube;
        if (own?.thumb === "pending" && own.id) {
          const thumb = await retryThumb(ytAccess, own.id, fresh0, null, fresh0.channels.media?.poster, fresh0.channels.media?.cover);
          if (thumb !== "pending") await setChannel(db, b.id, "youtube", { ...own, ...thumb });
        }
        const clip = fresh0.channels.clip;
        if (clip?.youtube?.thumb === "pending" && clip.youtube.id) {
          const thumb = await retryThumb(ytAccess, clip.youtube.id, fresh0, clip.story, clip.poster, clip.cover);
          if (thumb !== "pending") await setChannel(db, b.id, "clip", { ...clip, youtube: { ...clip.youtube, ...thumb } });
        }
      }
      if (touched) {
        const fresh = await getBulletin(db, b.id);
        if (fresh) await syncBulletinTelegram(db, fresh, tg, review);
      }
    }
  }
  // 6. How they did (bulletin-stats.ts): each bulletin's views a day after its time, then three days; a few a run.
  let counted = 0;
  for (const b of await listBulletins(db, { statuses: ["posted"], from: new Date(now - 10 * 86_400_000).toISOString(), to: new Date(now - 86_400_000).toISOString(), limit: 100 })) {
    const due = statsDue(b, now);
    if (!due || counted >= 4) continue;
    counted++;
    try {
      const snap = await takeSnapshot(b, { db, fb, youtubeKey: env.YOUTUBE_API_KEY?.trim() || undefined, now });
      const fresh = await setChannel(db, b.id, "stats", { ...b.channels.stats, [due]: snap });
      say(`- ${clockBn(Date.parse(b.scheduledAt))} (${b.scheduledAt.slice(0, 10)}), ${due === "d1" ? "a day" : "three days"} on: ${statsLine(snap)}${snap.missing ? `; not read: ${snap.missing.join("; ")}` : ""}`);
      await syncBulletinTelegram(db, fresh, tg, review);
    } catch (e) {
      say(`- ${b.id}: its numbers couldn't be saved (${(e as Error).message})`);
    }
  }
  if (!log.length) say("- nothing due");
}

/**
 * The bulletin's files kept where its time's posts and the website take them from (Cloudflare R2): the video, the
 * website's copy, the story's cut and the cover. Null, and said why, when R2 isn't set up or a step fails: the
 * Facebook Reel doesn't need them.
 */
async function storeMedia(id: string, dir: string, video: string, storyCount: number, designed: Uint8Array | null): Promise<BulletinMedia | null> {
  const r2 = r2FromEnv(env);
  if (!r2) {
    say("- files: not kept (R2 isn't set up: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY), so no website, story or Instagram");
    return null;
  }
  try {
    const base = video.replace(/\.mp4$/i, "");
    const scenes = JSON.parse(readFileSync(`${base}.scenes.json`, "utf8")) as RenderedScene[];
    const web = path.join(dir, "web.mp4");
    makeWebCopy(video, web);
    const parts = storyCutPlan(scenes);
    let story = video;
    let storyKeeps = storyCount;
    if (parts) {
      story = path.join(dir, "story.mp4");
      makeStoryCut(video, story, parts);
      storyKeeps = storiesKept(scenes, parts);
    }
    // A name per making: a bulletin made again never meets an old copy in a cache.
    const folder = `bulletins/${id}-${Date.now().toString(36)}`;
    const put = (file: string, name: string, type: string) => putObject(r2, `${folder}/${name}`, readFileSync(file), type);
    // The designed thumbnail, kept beside the cover: what the Page, Instagram and YouTube show for the video.
    const poster = async (): Promise<{ poster?: string }> => {
      if (!designed) {
        say("- thumbnail: the designed one couldn't be made, so the cover is used");
        return {};
      }
      writeFileSync(`${base}.thumb.jpg`, designed);
      return { poster: await putObject(r2, `${folder}/thumb.jpg`, designed, "image/jpeg") };
    };
    const media: BulletinMedia = {
      video: await put(video, "video.mp4", "video/mp4"),
      web: await put(web, "web.mp4", "video/mp4"),
      story: story === video ? "" : await put(story, "story.mp4", "video/mp4"),
      cover: await put(`${base}.cover.jpg`, "cover.jpg", "image/jpeg"),
      ...(await poster()),
      duration: durationOf(video) ?? 0,
      storyDuration: durationOf(story) ?? 0,
      storyKeeps,
      chapters: scenes.filter((s) => s.k === "story").map((s) => [Math.round(s.s * 10) / 10, Math.round(s.e * 10) / 10]),
    };
    if (!media.story) media.story = media.video;
    say(`- files kept: video, website copy (${(readFileSync(web).length / 1e6).toFixed(1)} MB), story ${parts ? `cut to ${media.storyDuration} s, ${storyKeeps} of ${storyCount} stories` : "the whole video"}, cover`);
    return media;
  } catch (e) {
    say(`- files: not kept (${(e as Error).message}), so no website, story or Instagram`);
    return null;
  }
}

/**
 * A Short's own thumbnail, from a file: "set", "pending" when YouTube is still processing after two minutes (the
 * timed run tries again, from the copy in R2), or null when it can't be set (said, and the Short keeps YouTube's frame).
 */
/**
 * A Short's thumbnail as designed (bulletin-thumbnail.ts): the bulletin's own (`story` null) or one story's. Null
 * when it can't be made (no Chrome here), and the caller uses the cover or a frame instead.
 */
function designedThumb(b: Pick<Bulletin, "scheduledAt" | "stories">, story: number | null): Uint8Array | null {
  const card = thumbnailCard(Date.parse(b.scheduledAt), b.stories, story);
  if (!card) return null;
  const file = path.join(mkdtempSync(path.join(tmpdir(), "thumb-")), "thumbnail.jpg");
  return renderThumbnail(card, file) ? readFileSync(file) : null;
}

/** What a channel records of its thumbnail: set (and which design), still to set, or nothing (refused). */
type ThumbState = { thumb?: "set" | "pending"; thumbV?: number };

async function shortThumb(yt: YouTubeAccess, id: string, b: Bulletin, story: number | null, file: string): Promise<ThumbState> {
  try {
    const designed = designedThumb(b, story);
    const thumb = await thumbnailWhenReady(yt, id, designed ?? readFileSync(file));
    return thumb === "set" ? { thumb, thumbV: designed ? THUMB_VERSION : 1 } : { thumb };
  } catch (e) {
    // YouTube's limit on thumbnails (429, "too many thumbnails recently") passes: left pending, the timed run sets it.
    if (/answered 429/.test((e as Error).message)) {
      say("- YouTube: its thumbnail waits (YouTube's limit on thumbnails for now); the timed run sets it");
      return { thumb: "pending" };
    }
    say(`- YouTube: the thumbnail couldn't be set (${(e as Error).message})`);
    return {};
  }
}

/** A thumbnail still to set (shortThumb's "pending"), tried again from its copy in R2: what `thumb` is now. */
async function retryThumb(yt: YouTubeAccess, id: string, b: Bulletin, story: number | null, poster: string | undefined, imageUrl: string | undefined): Promise<ThumbState | "pending"> {
  try {
    if (!(await shortProcessed(yt, id))) return "pending";
    const kept = async (url: string) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`the image answered ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    };
    // The designed one as kept when the video was made; else made now; else the cover or the story's frame.
    let image: Uint8Array | null = poster ? await kept(poster).catch(() => null) : null;
    image ??= designedThumb(b, story);
    const version = image ? THUMB_VERSION : 1;
    if (!image) {
      if (!imageUrl) return { thumb: undefined };
      image = await kept(imageUrl);
    }
    await setShortThumbnail(yt, id, image);
    return { thumb: "set", thumbV: version };
  } catch (e) {
    if (/answered 429/.test((e as Error).message)) return "pending"; // YouTube's limit, still: the next run tries
    say(`- YouTube: a thumbnail couldn't be set (${(e as Error).message})`);
    return { thumb: undefined };
  }
}

/**
 * The other destinations, once the Reel is on the Page: the story waits for the bulletin's time (the timed run posts
 * it), Instagram's container is made now so Instagram has the video processed by then. Each as its switch says
 * (bulletin-channels.ts); without the kept files, neither can go. The bulletin as it now stands.
 */
async function prepareChannels(db: Db, id: string, fb: GraphAccess, caption: string): Promise<Bulletin> {
  const sw = channelSwitches(env);
  let b = (await getBulletin(db, id))!;
  const media = b.channels.media;
  const noFiles = { state: "failed" as const, error: "its files weren't kept (R2), so there was nothing to post from" };
  b = await setChannel(db, id, "story", !sw.story ? { state: "off" } : media ? { state: "waiting" } : noFiles);
  if (!sw.instagram) b = await setChannel(db, id, "instagram", { state: "off" });
  else if (!media) b = await setChannel(db, id, "instagram", noFiles);
  else {
    try {
      const container = await prepareReel(fb, { videoUrl: media.video, caption: caption.slice(0, 2200), coverUrl: media.poster ?? media.cover }, { igUserId: env.IG_USER_ID?.trim() || undefined });
      b = await setChannel(db, id, "instagram", { state: "waiting", id: container });
      say("- Instagram: the Reel is being prepared, to go out at its time");
    } catch (e) {
      b = await setChannel(db, id, "instagram", { state: "failed", error: (e as Error).message });
      say(`- Instagram: couldn't be prepared (${(e as Error).message})`);
    }
  }
  // YouTube: uploaded now, scheduled for the bulletin's time (YouTube publishes it itself).
  const yt = youtubeFromEnv(env);
  if (!sw.youtube) b = await setChannel(db, id, "youtube", { state: "off" });
  else if (!bulletinOnYoutube(Date.parse(b.scheduledAt), b.kind)) {
    // The morning's and the afternoon's send only their story to YouTube (bulletin-channels.ts).
    b = await setChannel(db, id, "youtube", { state: "off" });
    say("- YouTube: the bulletin itself isn't sent at this hour, only its story on its own");
  } else if (!yt) b = await setChannel(db, id, "youtube", { state: "failed", error: "YT_CLIENT_ID, YT_CLIENT_SECRET or YT_REFRESH_TOKEN isn't set" });
  else {
    try {
      const at = Date.parse(b.scheduledAt);
      const text = bulletinShortText(at, b.stories, `${SITE}/bulletin/${bulletinSlug(at)}/`);
      // The Short opens on the first story, not the opener (leadFirstPlan); the bulletin as it is when that can't be cut.
      const dir = path.resolve(env.BULLETIN_DIR?.trim() || ".bulletin");
      let file = path.join(dir, "bulletin.mp4");
      let leadFirst = false;
      try {
        const plan = leadFirstPlan(JSON.parse(readFileSync(path.join(dir, "bulletin.scenes.json"), "utf8")) as RenderedScene[]);
        if (plan) {
          const cut = path.join(dir, "short.mp4");
          makeStoryCut(file, cut, plan);
          file = cut;
          leadFirst = true;
        }
      } catch (e) {
        say(`- YouTube: the first-story-first cut couldn't be made (${(e as Error).message}), so the bulletin goes up as it is`);
      }
      const video = readFileSync(file);
      const out = await uploadShort(yt, video, { ...text, at });
      // Its thumbnail is designed (the first headline, large); the cover when that can't be made. Left to itself,
      // YouTube picks a frame, a different kind every time.
      const { thumb, thumbV } = await shortThumb(yt, out.id, b, null, path.join(dir, "bulletin.cover.jpg"));
      b = await setChannel(db, id, "youtube", { state: out.scheduled ? "waiting" : "posted", id: out.id, link: shortLink(out.id), ...(out.scheduled ? {} : { at: new Date().toISOString() }), ...(thumb ? { thumb } : {}), ...(thumbV ? { thumbV } : {}) });
      say(`- YouTube: uploaded as a Short${leadFirst ? ", the first story first" : ""}, ${out.scheduled ? "scheduled for its time" : "public now"}${thumb === "set" ? `, ${thumbV === THUMB_VERSION ? "its designed thumbnail" : "the cover as its thumbnail"}` : thumb === "pending" ? "; its thumbnail waits for YouTube to process the video" : ""}`);
    } catch (e) {
      b = await setChannel(db, id, "youtube", { state: "failed", error: (e as Error).message });
      say(`- YouTube: couldn't be uploaded (${(e as Error).message})`);
    }
  }
  return b;
}

/** The story or the Instagram Reel of a bulletin whose time has come: out, waited for, or given up. */
async function postChannel(db: Db, b: Bulletin, name: "story" | "instagram", fb: GraphAccess, now: number): Promise<void> {
  const when = clockBn(Date.parse(b.scheduledAt));
  const media = b.channels.media;
  if (!media) {
    await setChannel(db, b.id, name, { state: "failed", error: "its files weren't kept" });
    return;
  }
  if (name === "story") {
    const out = await publishStory(fb, media.story, { aiMade: true });
    await setChannel(db, b.id, "story", { state: "posted", id: out.postId, at: new Date(now).toISOString() });
    say(`- ${when}: on the Page's story${media.storyKeeps < b.stories.length ? ` (cut to ${media.storyKeeps} of ${b.stories.length} stories, ${media.storyDuration} s)` : ""}`);
    return;
  }
  const igUserId = env.IG_USER_ID?.trim() || undefined;
  const container = b.channels.instagram?.id;
  const state = container ? await containerState(fb, container) : { state: "failed" as const, detail: "no container" };
  if (state.state === "processing") {
    say(`- ${when}: Instagram is still processing the Reel; the next run looks again`);
    return;
  }
  if (state.state === "failed") {
    // Expired or refused: made once more, to go at the next run.
    if (b.channels.instagram?.error?.startsWith("made again")) {
      await setChannel(db, b.id, "instagram", { state: "failed", error: `Instagram couldn't take the video (${state.detail})` });
      say(`- ${when}: Instagram couldn't take the video (${state.detail})`);
      return;
    }
    const again = await prepareReel(fb, { videoUrl: media.video, caption: (b.caption || "").slice(0, 2200), coverUrl: media.poster ?? media.cover }, { igUserId });
    await setChannel(db, b.id, "instagram", { state: "waiting", id: again, error: `made again after ${state.detail}` });
    say(`- ${when}: Instagram's container ${state.detail}; made again, for the next run`);
    return;
  }
  const out = state.state === "published" ? { id: container!, permalink: null } : await publishReel(fb, container!, { igUserId });
  await setChannel(db, b.id, "instagram", { state: "posted", id: out.id, ...(out.permalink ? { link: out.permalink } : {}), at: new Date(now).toISOString() });
  say(`- ${when}: on Instagram`);
}

/**
 * One story of the bulletin as a video of its own (docs/bulletin.md, "One story on its own"): cut from the rendered
 * video (no new voice), kept in R2, and prepared for an hour and a half after the bulletin: the Page's Reel scheduled,
 * Instagram's container made, and, for an evening or night bulletin under the day's cap, YouTube's Short scheduled.
 * Never the bulletin's undoing: whatever can't be done is said and left.
 */
async function prepareClip(db: Db, id: string, fb: GraphAccess, dir: string, at: number): Promise<Bulletin> {
  let b = (await getBulletin(db, id))!;
  const sw = clipSwitches(env);
  const index = clipStoryIndex(b.stories);
  const media = b.channels.media;
  const r2 = r2FromEnv(env);
  if (!sw.on || index === null) return b;
  if (!media || !r2) {
    say("- single story: not made (the bulletin's files weren't kept)");
    return b;
  }
  const video = path.join(dir, "bulletin.mp4");
  const file = path.join(dir, "clip.mp4");
  const story = b.stories[index];
  // Told at length in a video of its own (long-clip.ts); when that can't be made, its scene cut from the bulletin.
  const long = await makeLongClip(story, at, dir, env, say).catch((e): LongClip => ({ file: null, why: (e as Error).message }));
  if (long.file === null) {
    say(`- single story: cut from the bulletin as it is (${long.why})`);
    const plan = clipPlan(JSON.parse(readFileSync(path.join(dir, "bulletin.scenes.json"), "utf8")) as RenderedScene[], index);
    if (!plan) {
      say("- single story: not made (its scene isn't in the video)");
      return b;
    }
    makeStoryCut(video, file, plan);
  }
  const bytes = readFileSync(file);
  const seconds = durationOf(file) ?? 0;
  const due = at + CLIP_DELAY_MS;
  const text = clipText(story, `${SITE}/bulletin/${bulletinSlug(at)}/`);
  const key = new URL(media.video).pathname.replace(/^\//, "").replace(/video\.mp4$/, "clip.mp4");
  const clip: BulletinClip = { story: index, due: new Date(due).toISOString(), video: await putObject(r2, key, bytes, "video/mp4"), duration: seconds, ...(long.file !== null ? { script: long.telling.script } : {}) };
  const failed = (e: unknown) => ({ state: "failed" as const, error: (e as Error).message });
  // A settled frame of the story (its headline and graphic): the clip's thumbnail on the Page and on YouTube.
  const still = path.join(dir, "clip.jpg");
  makeStill(file, still, Math.min(3, seconds / 2));
  clip.cover = await putObject(r2, key.replace(/clip\.mp4$/, "clip.jpg"), readFileSync(still), "image/jpeg").catch(() => undefined);
  // Its designed thumbnail (the story's headline, large): what the Page, Instagram and YouTube show; the frame without it.
  const designed = designedThumb(b, index);
  if (designed) clip.poster = await putObject(r2, key.replace(/clip\.mp4$/, "clip.thumb.jpg"), designed, "image/jpeg").catch(() => undefined);

  // The Page: a Reel scheduled for its time.
  try {
    const out = await publishVideo(fb, bytes, { description: text.caption, title: story.headline.slice(0, 250), at: due, seconds, aiMade: true });
    const took = await setThumbnail(fb, out.videoId, designed ?? readFileSync(still), 2, 10_000).catch(() => null);
    clip.facebook = { state: "waiting", id: out.videoId, ...(took?.ok && designed ? { thumb: "set" as const, thumbV: THUMB_VERSION } : {}) };
  } catch (e) {
    clip.facebook = failed(e);
  }
  // Instagram: the container now, published by the timed run at its time.
  if (channelSwitches(env).instagram) {
    try {
      clip.instagram = { state: "waiting", id: await prepareReel(fb, { videoUrl: clip.video, caption: text.caption.slice(0, 2200), ...(clip.poster ? { coverUrl: clip.poster } : { thumbOffsetMs: Math.min(3000, (seconds * 1000) / 2) }) }, { igUserId: env.IG_USER_ID?.trim() || undefined }) };
    } catch (e) {
      clip.instagram = failed(e);
    }
  }
  // YouTube: one after each bulletin, four a day at most (bulletin-channels.ts clipOnYoutube).
  const yt = youtubeFromEnv(env);
  if (channelSwitches(env).youtube && yt) {
    const day = Math.floor((at + 6 * 3600_000) / 86_400_000) * 86_400_000 - 6 * 3600_000;
    const today = await listBulletins(db, { from: new Date(day).toISOString(), to: new Date(day + 86_400_000).toISOString(), limit: 40 });
    const already = today.filter((x) => x.id !== id && (x.channels.clip?.youtube?.state === "waiting" || x.channels.clip?.youtube?.state === "posted")).length;
    if (clipOnYoutube(already, sw.youtubeMax)) {
      try {
        const out = await uploadShort(yt, bytes, { title: text.title, description: text.description, tags: text.tags, at: due });
        const { thumb, thumbV } = await shortThumb(yt, out.id, b, index, still);
        clip.youtube = { state: out.scheduled ? "waiting" : "posted", id: out.id, link: shortLink(out.id), ...(thumb ? { thumb } : {}), ...(thumbV ? { thumbV } : {}) };
      } catch (e) {
        clip.youtube = failed(e);
      }
    }
  }
  b = await setChannel(db, id, "clip", clip);
  const where = CLIP_DESTINATIONS.filter((d) => clip[d]).map((d) => `${d}${clip[d]!.state === "failed" ? ` failed (${clip[d]!.error})` : ""}`);
  say(`- single story: story ${index + 1} ("${story.headline}"), ${seconds} s, for ${clockBn(due)}: ${where.join(", ") || "nowhere"}`);
  return b;
}

/**
 * A bulletin's clip at the timed run (bulletin-channels.ts clipStep): Instagram's published at its time, Facebook's
 * and YouTube's marked out once their own schedules have run, and all of it taken off when the bulletin was stopped
 * or taken down. Whether anything changed.
 */
async function clipRun(db: Db, b: Bulletin, fb: GraphAccess, now: number): Promise<boolean> {
  const clip: BulletinClip = { ...b.channels.clip! };
  const when = clockBn(Date.parse(clip.due));
  let changed = false;
  for (const dest of CLIP_DESTINATIONS) {
    const step = clipStep(b, dest, now);
    if (step === "none" || step === "wait") continue;
    const c = clip[dest]!;
    try {
      if (step === "late") {
        clip[dest] = { ...c, state: "failed", error: "its time passed before it could go out" };
        say(`- ${when}: the single story missed its time on Instagram`);
      } else if (step === "stop") {
        if (dest === "facebook" && c.id) await deleteVideo(fb, c.id);
        if (dest === "youtube" && c.id) {
          const yt = youtubeFromEnv(env);
          if (!yt) continue;
          await deleteShort(yt, c.id);
        }
        clip[dest] = { ...c, state: "stopped" };
        say(`- ${when}: the single story was taken off ${dest} (the bulletin was stopped)`);
      } else if (dest === "facebook") {
        const state = await videoState(fb, c.id!);
        if (state.state === "waiting") continue;
        clip.facebook = state.state === "out" ? { ...c, state: "posted", at: new Date(now).toISOString(), link: (await videoLink(fb, c.id!).catch(() => null)) ?? undefined } : { ...c, state: "failed", error: state.detail ?? "Facebook couldn't publish it" };
        say(`- ${when}: the single story ${state.state === "out" ? "is on the Page" : `failed on Facebook (${state.detail})`}`);
      } else if (dest === "youtube") {
        clip.youtube = { ...c, state: "posted", at: new Date(now).toISOString() };
      } else {
        const igUserId = env.IG_USER_ID?.trim() || undefined;
        const state = await containerState(fb, c.id!);
        if (state.state === "processing") continue;
        if (state.state === "failed") {
          clip.instagram = { ...c, state: "failed", error: `Instagram couldn't take the video (${state.detail})` };
          say(`- ${when}: the single story failed on Instagram (${state.detail})`);
        } else {
          const out = state.state === "published" ? { id: c.id!, permalink: null } : await publishReel(fb, c.id!, { igUserId });
          clip.instagram = { state: "posted", id: out.id, ...(out.permalink ? { link: out.permalink } : {}), at: new Date(now).toISOString() };
          say(`- ${when}: the single story is on Instagram`);
        }
      }
      changed = true;
    } catch (e) {
      say(`- ${when}: single story, ${dest}: ${(e as Error).message}; the next run tries again`);
    }
  }
  if (changed) await setChannel(db, b.id, "clip", clip);
  return changed;
}

/**
 * The closer's spoken line (CLOSE_LINE), as a clip in `dir`: voiced once and kept in R2 under a name made of the
 * line, the voice and the model, so every later bulletin fetches it and no credits are spent again; a change to any
 * of the three voices it anew. Its file's name, or undefined when it can't be had (said; the closer is then music).
 */
async function closeLineClip(dir: string, apiKey: string, voiceId: string, model: string): Promise<string | undefined> {
  const r2 = r2FromEnv(env);
  if (!r2) return undefined; // nowhere to keep it: voicing it for every bulletin would spend credits each time
  const name = "close.mp3";
  const key = `bulletin-audio/close-${createHash("sha1").update(`${CLOSE_LINE}|${voiceId}|${model}`).digest("hex").slice(0, 12)}.mp3`;
  try {
    const kept = await fetch(`${r2.publicUrl}/${key}`, { signal: AbortSignal.timeout(20_000) });
    if (kept.ok) {
      writeFileSync(path.join(dir, name), new Uint8Array(await kept.arrayBuffer()));
      return name;
    }
    const spoken = await speak(CLOSE_LINE, { apiKey, voiceId, model });
    writeFileSync(path.join(dir, name), spoken.audio);
    await putObject(r2, key, spoken.audio, "audio/mpeg");
    say(`- closer: its line voiced for the first time (${CLOSE_LINE.length} characters) and kept for the bulletins after`);
    return name;
  } catch (e) {
    say(`- closer: no spoken line this time (${(e as Error).message})`);
    return undefined;
  }
}

async function make(db: Db, id: string): Promise<number> {
  const settings = queueSettings(await readSettings(db));
  const review = { lockMinutes: settings.bulletinLockMinutes, policy: settings.bulletinPolicy, trial: MODE !== "on" };
  let b: Bulletin | null = await getBulletin(db, id);
  if (!b) {
    say(`No bulletin ${id}.`);
    return 1;
  }
  // Given up on while this run was still waiting for a runner: taken up again.
  if (b.status === "failed" && b.error === NEVER_FINISHED) {
    b = await updateBulletin(db, id, b.version, { status: "rendering", error: null }, "run", "bulletin.resumed");
    say("- its run started late; taken up again");
  }
  if (b.status !== "rendering") {
    say(`Bulletin ${id} is ${b.status}, not waiting to be made.`);
    return 0;
  }
  const at = Date.parse(b.scheduledAt);
  if (!stillWorthMaking(b, Date.now())) {
    const late = Math.round((Date.now() - at) / 60_000);
    const skipped = await updateBulletin(db, id, b.version, { status: "skipped", decidedBy: "auto", decidedAt: new Date().toISOString(), note: `Not made: its run only started ${late} minutes after its time (GitHub kept it waiting).` }, "run", "bulletin.late");
    await syncBulletinTelegram(db, skipped, tg, review);
    if (tg) await sendMessage(tg, `⚠️ The ${clockBn(at)} bulletin was not made: GitHub only started its run ${late} minutes after its time. Nothing was posted. You can make one by hand in the admin.`);
    say(`- not made: the run started ${late} minutes after its time`);
    return 0;
  }
  const dir = path.resolve(env.BULLETIN_DIR?.trim() || ".bulletin");
  mkdirSync(dir, { recursive: true });
  const fail = async (why: string) => {
    say(`- failed: ${why}`);
    const current = (await getBulletin(db, id)) ?? b!;
    const failed = await updateBulletin(db, id, current.version, { status: "failed", error: why }, "run", "bulletin.failed").catch(() => current);
    await syncBulletinTelegram(db, failed, tg, review);
    return 1;
  };
  try {
    const stories: BulletinStory[] = b.stories.map((s) => ({ ...s }));
    const eleven = env.ELEVENLABS_API_KEY?.trim();
    if (!eleven) return await fail("ELEVENLABS_API_KEY isn't set, so there is no voice.");
    const name = env.BULLETIN_VOICE?.trim() || VOICE_NAME;
    const voiceId = env.BULLETIN_VOICE_ID?.trim() || (await findVoice(eleven, name));
    if (!voiceId) return await fail(`No voice named "${name}" among the ElevenLabs account's voices.`);
    let characters = 0;
    for (const [i, story] of stories.entries()) {
      const spoken = await speak(story.script, { apiKey: eleven, voiceId, model: env.BULLETIN_VOICE_MODEL?.trim() || VOICE_MODEL });
      story.audio = path.join(dir, `story${i + 1}.mp3`);
      writeFileSync(story.audio, spoken.audio);
      if (spoken.words.length) story.words = spoken.words;
      characters += story.script.length;
    }
    say(`- voice: ${stories.length} clips, about ${characters} characters`);
    // What is left of the voice's allowance: said every time, and a warning on Telegram once it runs low.
    try {
      const credits = await voiceCredits(eleven);
      say(`- voice credits: ${credits.left} left of ${credits.limit}`);
      const warning = lowCreditsWarning(credits, characters);
      if (warning && tg) await sendMessage(tg, warning);
    } catch (e) {
      say(`- voice credits: couldn't be read (${(e as Error).message})`);
    }

    const spec = path.join(dir, "spec.json");
    const video = path.join(dir, "bulletin.mp4");
    const closeAudio = await closeLineClip(dir, eleven, voiceId, env.BULLETIN_VOICE_MODEL?.trim() || VOICE_MODEL);
    writeFileSync(spec, JSON.stringify(bulletinSpec(at, stories, { times: settings.bulletinTimes ?? BULLETIN_TIMES, outlets: Number(env.BULLETIN_OUTLETS) || undefined, closeAudio }), null, 2));
    const render = spawnSync("node", ["scripts/render-bulletin.mjs", spec, "--out", video, "--jobs", env.BULLETIN_JOBS?.trim() || "4"], { stdio: "inherit" });
    if (render.status !== 0) return await fail("The render failed (see the run's log).");
    const bytes = readFileSync(video);
    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { encoding: "utf8" });
    const duration = Math.round(Number(probe.stdout) * 10) / 10 || null;
    say(`- render: ${(bytes.length / 1e6).toFixed(1)} MB, ${duration ?? "?"} s`);
    const media = await storeMedia(id, dir, video, stories.length, designedThumb({ scheduledAt: new Date(at).toISOString(), stories: b.stories }, null));
    // Never the bulletin's undoing: without the channels column (migration 0006 not run yet), the Reel still goes out.
    if (media) b = await setChannel(db, id, "media", media).catch((e) => (say(`- files: kept, but not recorded (${(e as Error).message}); run the ops workflow's d1-migrate`), b!));

    const posting = MODE === "on" && !settings.paused;
    const fb = graphFromEnv(env);
    if (posting && !fb) return await fail("FB_PAGE_TOKEN or FB_PAGE_ID isn't set, so it can't be posted.");
    if (tg) {
      const what = posting ? "Being put on Facebook now." : `Preview: nothing was posted${MODE === "on" ? " (posting is paused)" : ""}.`;
      const sent = await sendVideo(tg, bytes, `বুলেটিন · ${clockBn(at)} · ${stories.length}টি খবর\n${what}`);
      if (!sent) await sendMessage(tg, "The bulletin's video was made but couldn't be sent here; it is the Bulletins run's artifact.");
    }
    b = (await getBulletin(db, id)) ?? b;
    if (!posting || !fb) {
      const done = await updateBulletin(db, id, b.version, { status: "dry", duration, error: null, ...(MODE === "on" ? { note: "Posting is paused." } : {}) }, "run", "bulletin.made", { duration, bytes: bytes.length });
      await syncBulletinTelegram(db, done, tg, review);
      return 0;
    }

    // On the Page: scheduled for its time when that is far enough off, otherwise out at once.
    const caption = b.caption.trim() || bulletinCaption(at, stories);
    const out = await publishVideo(fb, bytes, { description: caption, title: `বার্তাবোর্ড বুলেটিন · ${clockBn(at)}`, at, seconds: duration ?? 0, aiMade: true });
    say(`- Facebook: ${out.kind === "reel" ? "a Reel" : "a Page video (too long for a Reel)"}, ${out.scheduled ? `scheduled for ${new Date(at).toISOString()}` : "going out now"}`);
    let done = await updateBulletin(db, id, b.version, { status: "ready", duration, error: null, caption, fbPostId: out.videoId }, "run", "bulletin.scheduled", { video: out.videoId, kind: out.kind, scheduled: out.scheduled });
    // Its cover as the thumbnail, so the Page shows what the bulletin is rather than a frame of Facebook's choosing.
    const designedFile = video.replace(/\.mp4$/i, "") + ".thumb.jpg";
    const cover = existsSync(designedFile) ? designedFile : video.replace(/\.mp4$/i, "") + ".cover.jpg";
    if (existsSync(cover)) {
      const thumb = await setThumbnail(fb, out.videoId, readFileSync(cover));
      say(thumb.ok ? `- Facebook: ${cover === designedFile ? "its designed thumbnail is set" : "the cover is its thumbnail"}` : `- Facebook: its thumbnail wasn't taken (${thumb.why}); Facebook shows a frame of its own`);
      if (thumb.ok && cover === designedFile && media?.poster) await setChannel(db, id, "media", { ...media, fbThumbV: THUMB_VERSION }).catch(() => null);
    }
    if (!out.scheduled) {
      // Out now: Facebook takes a minute or two to process it. Past four, the next timed run looks again.
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 15_000));
        const state = await videoState(fb, out.videoId).catch(() => null);
        if (state?.state === "failed") return await fail(`Facebook couldn't publish it: ${state.detail}`);
        if (state?.state === "out") {
          done = await updateBulletin(db, id, done.version, { status: "posted", postedAt: new Date().toISOString(), permalink: await videoLink(fb, out.videoId) }, "run", "bulletin.posted");
          say("- Facebook: it is out");
          break;
        }
      }
    }
    done = await prepareChannels(db, id, fb, caption).catch((e) => (say(`- other destinations: not prepared (${(e as Error).message})`), done));
    done = await prepareClip(db, id, fb, dir, at).catch((e) => (say(`- single story: not made (${(e as Error).message})`), done));
    await syncBulletinTelegram(db, done, tg, review);
    return 0;
  } catch (e) {
    return fail((e as Error).message);
  }
}

async function main(): Promise<number> {
  const [command, id] = process.argv.slice(2);
  if (MODE !== "dry" && MODE !== "on") {
    console.log("BULLETINS is off: nothing to do.");
    return 0;
  }
  const db = database();
  if (!db) {
    console.log("The admin's database isn't reachable from here (CLOUDFLARE_ACCOUNT_ID, SOCIAL_DB_TOKEN).");
    return 1;
  }
  let code = 0;
  if (command === "plan") await plan(db);
  else if (command === "make" && id) code = await make(db, id);
  else {
    console.log("usage: tsx scripts/run-bulletins.ts plan | make <id>");
    return 2;
  }
  await recordRun(db, `bulletins-${command}${MODE === "dry" ? "-dry" : ""}`, code === 0, log.join("\n")).catch(() => undefined);
  if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `## Bulletins: ${command}\n${log.join("\n")}\n`, { flag: "a" });
  return code;
}

main()
  .catch((e) => {
    console.log(`Bulletins stopped: ${(e as Error).message}`);
    return 1;
  })
  .then((code) => process.exit(code));
