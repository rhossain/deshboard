/**
 * Posts the next story to Bartaboard's Facebook Page: npm run post:facebook
 *
 * Run by the deploy (.github/workflows/deploy.yml) after the site is uploaded, so the short link it posts already
 * works. Which story, and when, is src/lib/page-posts.ts; how to set it up is docs/facebook-posting.md.
 *
 * FB_POSTING (repository variable) says what it does:
 *   off (or unset)  nothing
 *   dry             picks as it would, and writes the pick to the run's summary, posting nothing
 *   review          schedules each post 45 minutes ahead, so it can be checked (and deleted) in Meta Business Suite
 *   on              posts straight away
 * FB_PAGE_ID (variable) and FB_PAGE_TOKEN (secret) are needed for review and on. FB_APP_ID (variable) and
 * FB_APP_SECRET (secret), optional, let it have Facebook re-read links (rescrape). The token can be the Page's own, or
 * the business's system user's (with pages_manage_posts on the Page): each run asks Facebook for the Page's token with
 * it (pageToken). FB_SLOTS (variable, optional) replaces the times of day and what goes out at each (see parseSlots):
 * "08:00, 09:15 video, 13:00 roundup, 21:30".
 *
 * What was posted is kept in .social/facebook.json (carried from run to run by the Actions cache), for the repeat,
 * per-day and outlet-rotation rules.
 *
 * Locally, with the live site's headlines and videos: npx tsx scripts/post-facebook.ts --site https://bartaboard.com
 * [--content headlines|news|video|roundup] (always a dry run, with or without FB_POSTING; it doesn't write the history either).
 *
 * Never fails the deploy: a Facebook error is reported as a warning, and the next run tries again.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CAROUSEL_CARDS,
  HISTORY_MS,
  contentOf,
  dueSlot,
  headlinesMessage,
  headlinesRecord,
  pickHeadlines,
  MIN_SCHEDULE_MS,
  pageStories,
  parseSlots,
  pickStory,
  type PostChoice,
  type PostContent,
  postLink,
  postMessage,
  postRecord,
  type PostingMode,
  type PostRecord,
  recentHistory,
  storyTitles,
  withFeedTitles,
  shareDay,
  shownTitle,
  slotTimes,
  storySection,
} from "../src/lib/page-posts";
import { type FollowUpCase, type FollowUpJudge, followUpJudge, ruleOnPicks } from "../src/lib/follow-up-judge";
import {
  channelBn,
  pickRoundup,
  pickVideo,
  roundupMessage,
  roundupRecord,
  type VideoChoice,
  videoLink,
  videoMessage,
  videoRecord,
  videoStories,
  videoThumbnail,
} from "../src/lib/page-video-posts";
import { unmaskTitle } from "../src/lib/video-stories";
import { DATA_DIR, type PackedFeed, unpackFeed } from "../src/lib/packed";
import { shareKey } from "../src/lib/share";
import { findStories } from "../src/lib/stories";
import { datesToSearch, shardPath, type ShareShard } from "../src/lib/share-lookup";
import { sourceName } from "../src/lib/bn-names";
import { cardPictureProblem, isCardPicture, prepareCardPicture } from "../src/lib/card-pictures";
import { carouselTextWithout, singleMessage } from "../src/lib/post-text";
import {
  articleProblem,
  checkedPick,
  crawl,
  FALLBACK_TITLE,
  firstProblem,
  linkProblem,
  pictureProblem,
  PREVIEW_RETRY_MS,
  PREVIEW_TRIES,
  textProblem,
  videoProblem,
} from "../src/lib/post-checks";
import type { NewsItem, Video, VideoFeed } from "../src/lib/types";
import { apiAccessFromEnv, type Db, fromApi, type SqlValue } from "../src/lib/social-db";
import {
  activeBlocks,
  type Block,
  type Card,
  hasMedia,
  insertPost,
  listPosts,
  type PostStatus,
  pruneMedia,
  putMedia,
  readSettings,
  recordRun,
  type SocialPost,
  StaleError,
  updatePost,
} from "../src/lib/social-store";
import { blockSets, BREAKING_REVIEW_MS, MISSED_MS, queueAction, REVIEW_PUBLISH_LEAD_MS, sameStories, slotsToDraft } from "../src/lib/social-queue";
import { editable, queueSettings } from "../src/lib/social-settings";
import { editMessage, sendMessage, telegramFromEnv } from "../src/lib/telegram";
import { CONTENT_LABEL, reviewButtons, reviewText } from "../src/lib/telegram-review";

/** Facebook's Graph API (FB_GRAPH_URL replaces it, for trying the script against a stand-in). */
const GRAPH = process.env.FB_GRAPH_URL ?? "https://graph.facebook.com/v23.0";
const STATE_FILE = path.join(process.cwd(), ".social", "facebook.json");
const PUBLIC = path.join(process.cwd(), "public");
/** How long the cards' pictures are kept (as Instagram's: scripts/post-instagram.ts). */
const KEEP_MEDIA_MS = 4 * 86_400_000;
/** How far ahead of its slot a post is scheduled in review mode. */
const REVIEW_LEAD_MS = 45 * 60_000;

const args = process.argv.slice(2);
const siteArg = args.includes("--site") ? args[args.indexOf("--site") + 1] : undefined;
const local = !!siteArg;
const contentArg = args.includes("--content") ? args[args.indexOf("--content") + 1] : undefined;
const SITE = (siteArg ?? process.env.SITE_URL ?? "https://bartaboard.com").replace(/\/+$/, "");

const setting = (process.env.FB_POSTING ?? "").trim().toLowerCase();
const mode: PostingMode | "off" = local ? "dry" : setting === "dry" || setting === "review" || setting === "on" ? setting : "off";

/** A file the build wrote under public/, or with --site, the live site's copy. */
async function load<T>(file: string): Promise<T | null> {
  try {
    if (local) {
      const res = await fetch(`${SITE}${file}`);
      return res.ok ? ((await res.json()) as T) : null;
    }
    const at = path.join(PUBLIC, file);
    return existsSync(at) ? (JSON.parse(readFileSync(at, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

function readHistory(): PostRecord[] {
  try {
    return (JSON.parse(readFileSync(STATE_FILE, "utf8")) as { posts: PostRecord[] }).posts;
  } catch {
    return [];
  }
}

function writeHistory(posts: PostRecord[]) {
  if (local) return;
  mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify({ posts }, null, 1)}\n`);
}

const notice = (message: string) => console.log(process.env.GITHUB_ACTIONS ? `::notice::${message}` : `i ${message}`);
const warn = (message: string) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `! ${message}`);

/** A line or table in the run's summary page on GitHub (and the log). */
function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

/**
 * Which headlines are in the share index, and with a picture: a short link to one that isn't would show "this
 * headline has left Bartaboard", and one without a picture makes a bare preview.
 */
async function picturesFor(items: NewsItem[], now: number): Promise<Map<NewsItem, string>> {
  const shards = new Map<string, Promise<ShareShard | null>>();
  const shard = (file: string) => {
    if (!shards.has(file)) shards.set(file, load<ShareShard>(file));
    return shards.get(file)!;
  };
  const withPicture = new Map<NewsItem, string>();
  await Promise.all(
    items.map(async (it) => {
      const key = shareKey(it.link);
      for (const dir of datesToSearch(shareDay(it, now))) {
        const entry = (await shard(shardPath(dir, key)))?.[key];
        if (!entry) continue;
        if (entry[7]) withPicture.set(it, entry[7]);
        return;
      }
    }),
  );
  return withPicture;
}

interface GraphError {
  error?: {
    message?: string;
    code?: number;
    error_subcode?: number;
    error_user_title?: string;
    error_user_msg?: string;
    fbtrace_id?: string;
  };
}

/** The token posts are made with: FB_PAGE_TOKEN, or the Page's own token got with it (pageToken). */
let token = process.env.FB_PAGE_TOKEN?.trim() ?? "";

async function graph<T>(endpoint: string, params: Record<string, string>, method: "GET" | "POST" = "POST"): Promise<T> {
  const query = new URLSearchParams({ access_token: token, ...params });
  const res = await fetch(method === "GET" ? `${GRAPH}${endpoint}?${query}` : `${GRAPH}${endpoint}`, {
    method,
    body: method === "POST" ? query : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || body.error) {
    const e = body.error;
    // Facebook's whole answer (never the token): its subcode and user message say what "Invalid parameter" means.
    const more = [
      e?.error_subcode && `subcode ${e.error_subcode}`,
      e?.error_user_title,
      e?.error_user_msg,
      e?.fbtrace_id && `trace ${e.fbtrace_id}`,
    ].filter(Boolean);
    throw new Error(
      `Facebook ${res.status}${e?.code ? ` (code ${e.code})` : ""}: ${e?.message ?? "no answer"}${more.length ? ` [${more.join("; ")}]` : ""}`,
    );
  }
  return body;
}

/**
 * The Page's own token. FB_PAGE_TOKEN can be a system user's token (Business settings → System users), which is
 * simpler to make than the Page's; posting needs the Page's, which Facebook gives for it. A Page token is used as is.
 */
let pageTokenDone = false;
async function pageToken(pageId: string): Promise<void> {
  if (pageTokenDone) return;
  pageTokenDone = true;
  try {
    const { access_token } = await graph<{ access_token?: string }>(`/${pageId}`, { fields: "access_token" }, "GET");
    if (access_token) token = access_token;
  } catch (err) {
    // A Page's own token may not be allowed to ask: it is used as it is, and posting says if it can't.
    warn(`Page token not looked up (${(err as Error).message}); using FB_PAGE_TOKEN as it is.`);
  }
}

/**
 * In a dry run with FB_PAGE_ID and FB_PAGE_TOKEN set: whether the token reaches the Page and can get its token, as a
 * note on the run (no post is made), so the setup can be checked before posting is turned on.
 */
async function checkToken(pageId: string): Promise<void> {
  try {
    const page = await graph<{ name?: string; access_token?: string }>(`/${pageId}`, { fields: "name,access_token" }, "GET");
    if (page.access_token) notice(`Facebook token works: it reaches the Page "${page.name ?? pageId}" and can post to it.`);
    else warn(`Facebook token reaches the Page "${page.name ?? pageId}" but gets no Page token: check the system user's access to the Page.`);
  } catch (err) {
    warn(`Facebook token check failed: ${(err as Error).message}`);
  }
}


/**
 * Has Facebook read the link afresh, and says what it saw: true when the preview is the link's own (its headline),
 * false when it is the site's fallback card. Facebook keeps the preview it read when a post is made, so a link read
 * at a bad moment (the upload not yet everywhere, a slow answer) would stay broken on the post. `tries` > 1 reads
 * again a little later until the preview is right. Undefined: Facebook didn't answer.
 */
async function rescrape(link: string, tries = 1): Promise<boolean | undefined> {
  // Facebook only takes this from an app token (app id|secret); a Page token gets "Invalid parameter".
  if (!APP_TOKEN) return undefined;
  let seen: string | undefined;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, PREVIEW_RETRY_MS));
    try {
      const page = await graph<{ title?: string; og_object?: { title?: string } }>("/", {
        id: link,
        scrape: "true",
        access_token: APP_TOKEN,
      });
      seen = page.title ?? page.og_object?.title ?? "";
      if (seen && !FALLBACK_TITLE.test(seen)) return true;
    } catch (err) {
      const message = (err as Error).message;
      warn(`Link preview not refreshed (${link}): ${message}`);
      // Facebook read the page and found it invalid (a bad tag): its preview would be broken, so it isn't posted.
      return /code 100\b/.test(message) ? false : undefined;
    }
  }
  warn(`Link preview of ${link} is still the site's fallback card ("${seen}") after ${tries} reads.`);
  return false;
}

/**
 * Facebook's app token, for re-reading links (rescrape): FB_APP_ID and FB_APP_SECRET (App settings → Basic). Without
 * them links are only checked from here (src/lib/post-checks.ts), and posts already made can't be corrected.
 */
const APP_TOKEN =
  process.env.FB_APP_ID && process.env.FB_APP_SECRET ? `${process.env.FB_APP_ID}|${process.env.FB_APP_SECRET}` : "";

/**
 * Single posts whose preview isn't known to be right (posted before the check, or by a run that couldn't confirm it):
 * Facebook reads their links again, which also corrects the preview on the post itself. Up to a few a run.
 */
async function repairPreviews(history: PostRecord[], now: number): Promise<void> {
  const due = history
    .filter((p) => p.id && p.mode !== "dry" && !p.previewOk && (p.content ?? "news") !== "headlines" && p.content !== "roundup")
    .filter((p) => now - Date.parse(p.at) < 3 * 86_400_000 && Date.parse(p.at) <= now)
    .slice(-3);
  for (const p of due) {
    if (await rescrape(p.link)) {
      p.previewOk = true;
      notice(`Facebook: preview corrected for ${p.link} (${p.title}).`);
    }
  }
}

async function legacyMain() {
  if (mode === "off") {
    console.log("Facebook posting is off (set the FB_POSTING repository variable to dry, review or on).");
    return;
  }
  const pageId = process.env.FB_PAGE_ID ?? "";
  if (mode !== "dry" && (!pageId || !process.env.FB_PAGE_TOKEN)) {
    warn(`FB_POSTING is ${mode}, but FB_PAGE_ID or FB_PAGE_TOKEN is missing: nothing posted.`);
    return;
  }

  if (mode === "dry" && !local) {
    if (pageId && token) await checkToken(pageId);
    else notice(`Facebook token not checked: ${[!pageId && "FB_PAGE_ID", !token && "FB_PAGE_TOKEN"].filter(Boolean).join(" and ")} not set.`);
  }

  const now = Date.now();
  // A dry run's picks were never posted: they don't count once posting is real.
  let history = recentHistory(readHistory(), now);
  if (mode !== "dry") history = history.filter((p) => p.mode !== "dry");
  // Written every run, old posts dropped, so the cache always has a file to keep.
  writeHistory(history);
  if (mode !== "dry" && APP_TOKEN) {
    await pageToken(pageId);
    await repairPreviews(history, now);
    writeHistory(history);
  }

  const lead = mode === "review" ? REVIEW_LEAD_MS : 0;
  const slots = parseSlots(process.env.FB_SLOTS);
  // Locally, what a slot of that kind (--content; else the slot due, else headlines) would get, whatever the time.
  const asked = local ? { slot: now, at: now, content: (contentArg ?? "headlines") as PostContent } : null;
  const due = (contentArg && asked) || dueSlot(now, history, slots, lead) || asked;
  const at = due ? due.at : mode === "review" ? now + MIN_SCHEDULE_MS : now;
  const fields: Fields = {
    kind: due ? "slot" : "breaking",
    at: new Date(at).toISOString(),
    mode,
    ...(due && { slot: new Date(due.slot).toISOString() }),
  };

  const picking = await loadPicking(now);
  const composed = await compose(picking, due?.content ?? null, at, fields, history);
  let plan = composed.plan;
  if (!plan) {
    if (composed.missing) warn(composed.missing);
    else if (due) console.log(`Slot ${fields.slot} (${due.content}): nothing passes the rules and checks yet; the next run looks again.`);
    else console.log(composed.why);
    return;
  }
  const problem = await planProblem(plan);
  if (problem) {
    warn(`Not posted: ${problem}; the next run tries again.`);
    return;
  }

  if (mode !== "dry") {
    const posted = await publish(plan, pageId, at, now);
    if (!posted) return;
    plan = posted;
  }
  writeHistory([...history, plan.record]);
  planSummary(plan, mode, at, now, fields.kind);
}

/** The run's summary page (and a notice) for a post made, scheduled or, in a dry run, picked. */
function planSummary(plan: Plan, postMode: PostingMode, at: number, now: number, kind: string, prefix = "Facebook") {
  const when = dhakaTime(at);
  const verb = postMode === "dry" ? "Would post" : at > now + 60_000 ? "Scheduled" : "Posted";
  const followUp = plan.record.followUpOf ? ` (a follow-up: the story was posted ${dhakaTime(Date.parse(plan.record.followUpOf))} Dhaka, more reports since)` : "";
  if (postMode !== "dry") notice(`${prefix}: ${verb.toLowerCase()} ${plan.record.content}${followUp} for ${when} Dhaka (post ${plan.record.id}): ${plan.record.title} ${plan.record.link}`);
  summary(
    [
      `### ${prefix}: ${verb} ${plan.record.content} (${kind}, ${when} Dhaka)`,
      "",
      "```",
      plan.params.message,
      plan.params.link,
      ...plan.cards.map((c) => `  ▸ ${c}`),
      "```",
      "",
      plan.note + followUp + (plan.record.id ? ` · post ${plan.record.id}` : ""),
      "",
    ].join("\n"),
  );
}

/** What the picks are made from: the board's headlines and videos, the titles each story has had, and the blocks. */
interface Picking {
  now: number;
  feed: VideoFeed | null;
  packed: PackedFeed | null;
  items: NewsItem[];
  titles: Map<string, string[]>;
  blocks: ReturnType<typeof blockSets>;
  /** Who rules on follow-ups (follow-up-judge.ts); null without ANTHROPIC_API_KEY. */
  judge: FollowUpJudge | null;
}

/** Rulings on follow-ups, kept from run to run with the history (the deploy's .social cache). */
const RULINGS_FILE = path.join(process.cwd(), ".social", "follow-ups.json");
const byNewest = (a: NewsItem, b: NewsItem) => (b.publishedAt ?? b.seenAt ?? "").localeCompare(a.publishedAt ?? a.seenAt ?? "");

/** A headline pick as the judge reads it, when it is a follow-up. */
const newsCase = (c: PostChoice): FollowUpCase | null =>
  c.followUpOf && c.reports
    ? {
        id: c.story.id,
        earlier: (c.earlier ?? []).map((it) => it.title),
        since: [...c.reports].sort(byNewest).map((it) => ({ key: shareKey(it.link), title: it.title, source: sourceName(it.sourceId, it.sourceName, "bn") })),
      }
    : null;

/** A video pick as the judge reads it, when it is a follow-up (a story's videos are newest first). */
const videoCase = (c: VideoChoice): FollowUpCase | null =>
  c.followUpOf && c.reports
    ? {
        id: c.story.id,
        earlier: (c.earlier ?? []).map((v) => unmaskTitle(v.title)),
        since: c.reports.map((v) => ({ key: v.id, title: unmaskTitle(v.title), source: channelBn(v.channel) })),
      }
    : null;

async function loadPicking(now: number, blocks: Block[] = []): Promise<Picking> {
  // Both feeds: what is picked from, and the titles every story posted lately has now (withFeedTitles), so a story
  // told another way, as a headline or a video, is known as posted.
  const feed = await load<VideoFeed>("/data/videos.json");
  const packed = await load<PackedFeed>(`${DATA_DIR}/news.json`);
  const items = packed ? unpackFeed(packed).results.flatMap((r) => r.items) : [];
  const videoGroups = new Map<string, [string, string][]>();
  for (const v of feed?.videos ?? []) {
    const id = v.story ?? v.id;
    videoGroups.set(id, [...(videoGroups.get(id) ?? []), [v.id, unmaskTitle(v.title)]]);
  }
  const titles = storyTitles([
    ...findStories(items.filter((it) => it.lang === "bn"), { minOutlets: 1, maxAgeMs: 2 * 86_400_000, now }).map((s) =>
      s.items.map((it): [string, string] => [shareKey(it.link), it.title]),
    ),
    ...videoGroups.values(),
  ]);
  return { now, feed, packed, items, titles, blocks: blockSets(blocks), judge: followUpJudge(process.env, local ? undefined : RULINGS_FILE) };
}

interface Composed {
  plan: Plan | null;
  /** A feed is missing: nothing could be picked at all. */
  missing?: string;
  /** Why nothing was picked otherwise. */
  why?: string;
}

/**
 * The post for a slot of `content` going out at `at` (null content: breaking news between the slots), by the picking
 * rules (page-posts.ts, page-video-posts.ts) against `history`, leaving out what the admin's blocks say. Each pick is
 * checked (its texts, its links and pictures answering) and made again without what failed.
 */
async function compose(p: Picking, content: PostContent | null, at: number, fields: Fields, history: PostRecord[]): Promise<Composed> {
  const { now, blocks } = p;
  const posted = withFeedTitles(history, (key) => p.titles.get(key));
  if (content === "video" || content === "roundup") {
    if (!p.feed) return { plan: null, missing: "No videos to choose from (public/data/videos.json is missing)." };
    const videos = p.feed.videos.filter((v) => !blocks.channels.has(v.channel) && !blocks.hasWord(unmaskTitle(v.title)));
    const stories = videoStories(videos, now).filter((s) => !s.videos.some((v) => blocks.keys.has(v.id)));
    // Videos that failed a check are left out, and the pick made again.
    const failed = new Set<string>();
    const options = { now, at, history: posted, skip: (v: Video) => failed.has(v.id), ...p.judge?.options };
    // Follow-ups are ruled on first (news since, or the same again): the picks below are made with the rulings.
    const ruled = (line: string) => console.log(`Follow-up: ${line}`);
    if (content === "roundup") await ruleOnPicks(p.judge, () => pickRoundup(stories, { ...options, propose: true }), videoCase, ruled);
    await ruleOnPicks(p.judge, () => [pickVideo(stories, { ...options, propose: true })].filter((c) => !!c), videoCase, ruled);
    const check = (card: boolean) => (c: VideoChoice) =>
      firstProblem(
        Promise.resolve(textProblem("video title", unmaskTitle(c.video.title))),
        Promise.resolve(textProblem("channel name", channelBn(c.video.channel))),
        videoProblem(c.video),
        // A card shows the thumbnail it is given (made into its square: card-pictures.ts); a video post, the one its
        // link's page names.
        linkProblem(videoLink(SITE, c.video), c.video.title, !card),
        card ? cardPictureProblem(videoThumbnail(c.video)) : Promise.resolve(null),
      );
    const pick = (label: string, cards: () => VideoChoice[], card: boolean) =>
      checkedPick(label, cards, (c) => c.video.id, check(card), (c) => failed.add(c.video.id), warn);
    const single = async () => {
      const [choice] = await pick("video post", () => [pickVideo(stories, options)].filter((c) => !!c), false);
      return choice ? videoPlan(choice, fields) : null;
    };
    const cards = content === "roundup" ? await pick("roundup", () => pickRoundup(stories, options), true) : [];
    // A roundup with too few stories that pass, or one Facebook won't take, goes out as a video post instead.
    const plan = cards.length ? await withCardPictures(roundupPlan(cards, fields, single), single) : await single();
    return { plan, why: plan ? undefined : `${stories.length} video stories, none passes` };
  }
  if (!p.packed) return { plan: null, missing: "No headlines to choose from (public/data/v2/news.json is missing)." };
  const items = p.items.filter((it) => !blocks.outlets.has(it.sourceId) && !blocks.hasWord(it.title));
  const stories = pageStories(items, now).filter(
    (s) => !blocks.sections.has(storySection(s)) && !s.items.some((it) => blocks.keys.has(shareKey(it.link))),
  );
  const withPicture = await picturesFor(
    stories.flatMap((s) => s.items),
    now,
  );
  // Headlines that failed a check are left out (as if they had no picture), and the pick made again.
  const failed = new Set<NewsItem>();
  const options = { now, at, history: posted, hasPicture: (it: NewsItem) => withPicture.has(it) && !failed.has(it), ...p.judge?.options };
  // Follow-ups are ruled on first (news since, or the same again): the picks below are made with the rulings.
  const ruled = (line: string) => console.log(`Follow-up: ${line}`);
  if (content === "headlines") await ruleOnPicks(p.judge, () => pickHeadlines(stories, { ...options, propose: true }), newsCase, ruled);
  await ruleOnPicks(p.judge, () => [pickStory(stories, { ...options, breaking: !content, propose: true })].filter((c) => !!c), newsCase, ruled);
  const check = (card: boolean) => (c: PostChoice) =>
    firstProblem(
      Promise.resolve(textProblem("headline", c.item.title)),
      Promise.resolve(textProblem("outlet name", sourceName(c.item.sourceId, c.item.sourceName, "bn"))),
      articleProblem(c.item),
      // A card shows the picture it is given (made into its square: card-pictures.ts); a single post, the one its
      // link's page names.
      linkProblem(postLink(SITE, c.item, now), c.item.title, !card),
      card ? cardPictureProblem(withPicture.get(c.item)) : Promise.resolve(null),
    );
  const pick = (label: string, cards: () => PostChoice[], card: boolean) =>
    checkedPick(label, cards, (c) => c.item, check(card), (c) => failed.add(c.item), warn);
  const single = async () => {
    // Nothing to check (no breaking story, the usual case between slots) makes no requests.
    const [choice] = await pick("headline post", () => [pickStory(stories, { ...options, breaking: !content })].filter((c) => !!c), false);
    return choice ? newsPlan(choice, fields, now) : null;
  };
  const cards = content === "headlines" ? await pick("headlines carousel", () => pickHeadlines(stories, options), true) : [];
  // Too few stories that pass for five, or a carousel Facebook won't take: one headline instead.
  const plan = cards.length ? await withCardPictures(headlinesPlan(cards, withPicture, fields, now, single), single) : await single();
  return { plan, why: plan ? undefined : `No slot due and no breaking story (${stories.length} stories from ${items.length} headlines).` };
}

/**
 * FB_QUEUE (repository variable) says how posts are made:
 *   off (or unset)  as before: each run picks and posts what is due (legacyMain)
 *   shadow          as before, and then the queue runs too, in dry mode: drafts, Telegram notes and "would post" picks
 *                   in the admin's database, nothing sent to Facebook — to compare before switching
 *   on              through the queue (queueMain): drafts ahead of each slot, reviewed in the admin or on Telegram,
 *                   posted on time unless rejected (docs/admin.md)
 * The queue needs the admin's database: CLOUDFLARE_ACCOUNT_ID and SOCIAL_DB_TOKEN (Account › D1 › Edit).
 */
const queueSetting = (process.env.FB_QUEUE ?? "").trim().toLowerCase();

async function main() {
  const queueLocal = local && args.includes("--queue");
  // The cards' pictures are kept where the admin's are, whichever way posts are made (none locally: see hostCardPictures).
  if (!local && mode !== "off") pictureDb = await queueDb();
  if ((local && !queueLocal) || (!["shadow", "on"].includes(queueSetting) && !queueLocal)) return legacyMain();
  if (mode === "off") return legacyMain();
  const db = await queueDb();
  if (!db) {
    warn("FB_QUEUE is set, but the admin's database can't be reached (CLOUDFLARE_ACCOUNT_ID, SOCIAL_DB_TOKEN): posting the old way.");
    return legacyMain();
  }
  if (queueSetting === "shadow" && !local) {
    await legacyMain();
    return queueMain(db, true);
  }
  return queueMain(db, local);
}

/** The admin's database: through Cloudflare's API, or locally a SQLite file (--db path, for trying the queue). */
async function queueDb(): Promise<Db | null> {
  const file = args.includes("--db") ? args[args.indexOf("--db") + 1] : undefined;
  if (file) return sqliteDb(file);
  const access = apiAccessFromEnv(process.env, existsSync("wrangler.toml") ? readFileSync("wrangler.toml", "utf8") : undefined);
  return access ? fromApi(access) : null;
}

async function sqliteDb(file: string): Promise<Db> {
  const { DatabaseSync } = (await import("node:sqlite" as string)) as {
    DatabaseSync: new (f: string) => {
      exec(sql: string): void;
      prepare(sql: string): { all(...p: SqlValue[]): unknown[]; get(...p: SqlValue[]): unknown; run(...p: SqlValue[]): { changes: number | bigint } };
    };
  };
  const fresh = !existsSync(file);
  const sqlite = new DatabaseSync(file);
  if (fresh) {
    const dir = path.join(process.cwd(), "migrations");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(readFileSync(path.join(dir, f), "utf8"));
  }
  return {
    all: async <T>(sql: string, p: SqlValue[] = []) => sqlite.prepare(sql).all(...p) as T[],
    first: async <T>(sql: string, p: SqlValue[] = []) => (sqlite.prepare(sql).get(...p) as T | undefined) ?? null,
    run: async (sql: string, p: SqlValue[] = []) => ({ changes: Number(sqlite.prepare(sql).run(...p).changes) }),
  };
}

const iso = (ms: number) => new Date(ms).toISOString();
/** Posts that count for the picking rules: out, or on their way. */
const COUNTED: PostStatus[] = ["approved", "posting", "posted"];
/** A slot's post that holds it: a new draft isn't made for it. */
const HOLDING: PostStatus[] = ["draft", "approved", "posting", "posted", "skipped"];

/** A plan as the queue keeps it: what is sent, and what the admin shows. */
function rowValues(plan: Plan) {
  const children = plan.params.child_attachments
    ? (JSON.parse(plan.params.child_attachments) as Record<"link" | "name" | "description" | "picture", string>[])
    : null;
  const record = plan.record;
  const source = contentOf(record) === "video" ? channelBn(record.sourceId) : sourceName(record.sourceId, record.sourceId, "bn");
  const cards: Card[] = children
    ? children.map((c) => ({ link: c.link, title: c.name, source: c.description, picture: c.picture }))
    : [{ link: plan.params.link, title: record.title, source, sourceId: record.sourceId, section: record.category }];
  return {
    content: contentOf(record),
    message: plan.params.message,
    link: plan.params.link,
    params: plan.params,
    cards,
    record,
    note: plan.note,
  };
}

/** A queued post as a plan to send, going out at `at`. */
function planFromRow(row: SocialPost, postMode: PostingMode, at: number): Plan {
  const params = { ...row.params } as Plan["params"];
  params.message = params.message ?? row.message;
  params.link = params.link ?? row.link;
  const links = params.child_attachments ? (JSON.parse(params.child_attachments) as { link: string }[]).map((c) => c.link) : [params.link];
  const base: PostRecord = row.record ?? {
    kind: row.kind === "slot" ? "slot" : "breaking",
    content: "news",
    at: row.scheduledAt,
    title: row.message.split("\n")[0].slice(0, 200),
    link: params.link,
    sourceId: "bartaboard",
    category: "other",
    keys: [],
    words: [],
    mode: postMode,
  };
  return {
    params,
    links,
    record: { ...base, at: iso(at), mode: postMode },
    cards: params.child_attachments ? links : [],
    note: row.note ?? "",
  };
}

/**
 * The queue (FB_QUEUE shadow or on): records each step in the admin's database.
 *   1. the Page's posts the history file has and the database lacks are copied in (the old path's, in shadow)
 *   2. each slot gets a draft `draftLeadMinutes` ahead (settings), refreshed every run until someone touches it
 *   3. what is due goes out: approved posts, and drafts whose policy lets them; missed ones are skipped
 *   4. between the slots, breaking news, by its own policy
 * In shadow (and locally) it runs dry: nothing is sent to Facebook, and its posts are marked dry.
 */
async function queueMain(db: Db, dryRun: boolean) {
  const shadow = dryRun && !local;
  const postMode: PostingMode = dryRun ? "dry" : (mode as PostingMode);
  const pageId = process.env.FB_PAGE_ID ?? "";
  if (postMode !== "dry" && (!pageId || !process.env.FB_PAGE_TOKEN)) {
    warn(`FB_POSTING is ${postMode}, but FB_PAGE_ID or FB_PAGE_TOKEN is missing: nothing posted.`);
    return;
  }
  const now = Date.now();
  const label = shadow ? "Queue (trial)" : "Queue";
  const tg = telegramFromEnv(process.env);
  const report: string[] = [];
  const settings = queueSettings(await readSettings(db));
  const slots = settings.slots ?? parseSlots(process.env.FB_SLOTS);
  const publishLead = postMode === "review" ? REVIEW_PUBLISH_LEAD_MS : 0;

  let rows = await listPosts(db, { from: iso(now - HISTORY_MS), limit: 2000 });
  const replace = (post: SocialPost) => (rows = rows.map((r) => (r.id === post.id ? post : r)));

  /**
   * The post's Telegram message, as the post now stands: rewritten when there is one, else (for an open post, unless
   * `existingOnly`) sent, and its id kept.
   */
  const show = async (post: SocialPost, o: { refreshed?: boolean; existingOnly?: boolean; silent?: boolean } = {}): Promise<SocialPost> => {
    if (!tg) return post;
    const opts = { site: SITE, trial: shadow, refreshed: o.refreshed, lockMinutes: settings.editLockMinutes };
    const send = { buttons: reviewButtons(post, opts), previewUrl: post.cards.length === 1 ? post.link : undefined };
    if (post.telegramMessageId && (await editMessage(tg, post.telegramMessageId, reviewText(post, opts), send))) return post;
    if (o.existingOnly) return post;
    const id = await sendMessage(tg, reviewText(post, opts), { ...send, silent: o.silent });
    if (!id) return post;
    const kept = await updatePost(db, post.id, post.version, { telegramMessageId: id }, "deploy", "telegram");
    replace(kept);
    return kept;
  };

  const supersededLater: SocialPost[] = [];
  // 1. The history file's posts the database doesn't have yet (in shadow, the old path posts; before the switch, the
  // last ones it made). A draft or approved post holding the same slot gives way, marked dry.
  const known = new Set(rows.map((r) => r.fbPostId).filter(Boolean));
  for (const r of recentHistory(readHistory(), now)) {
    if (!r.id || r.mode === "dry" || known.has(r.id)) continue;
    const holder = r.slot ? rows.find((x) => x.slot === r.slot && HOLDING.includes(x.status) && x.status !== "posted") : undefined;
    if (holder && ["draft", "approved", "skipped"].includes(holder.status)) {
      const superseded = await updatePost(db, holder.id, holder.version, { status: "dry", note: `${holder.note ?? ""} · the old path posted this slot` }, "deploy", "superseded");
      replace(superseded);
      supersededLater.push(superseded);
    }
    const post = await insertPost(db, {
      kind: r.kind,
      content: contentOf(r),
      status: "posted",
      policy: "auto",
      slot: r.slot ?? null,
      scheduledAt: r.at,
      link: r.link,
      cards: [{ link: r.link, title: r.title, source: r.sourceId, sourceId: r.sourceId, section: r.category }],
      record: r,
      fbPostId: r.id,
      decidedBy: "legacy",
      decidedAt: r.at,
      postedAt: r.at,
      note: `posted the old way (${r.mode})`,
    });
    if (post) rows.push(post);
  }

  for (const p of supersededLater) await show(p, { existingOnly: true });

  const countsDry = postMode === "dry" && !shadow;
  const counted = () =>
    rows.filter((r) => r.record && (COUNTED.includes(r.status) || (countsDry && r.status === "dry"))).map((r) => r.record!);
  if (postMode !== "dry" && APP_TOKEN) {
    await pageToken(pageId);
    const records = counted();
    const before = new Map(records.map((r) => [r, r.previewOk]));
    await repairPreviews(records, now);
    for (const row of rows) {
      if (row.record && before.has(row.record) && row.record.previewOk !== before.get(row.record)) {
        replace(await updatePost(db, row.id, row.version, { record: row.record }, "deploy", "preview"));
      }
    }
  }

  const picking = await loadPicking(now, await activeBlocks(db));
  if (picking.blocks.keys.size || picking.blocks.outlets.size) report.push(`Blocks in force: ${picking.blocks.keys.size} story keys, ${picking.blocks.outlets.size} outlets`);

  // 2. Drafts for the slots coming up.
  for (const s of slotsToDraft(now, slots, settings.draftLeadMinutes * 60_000)) {
    const slot = iso(s.at);
    const current = rows.find((r) => r.slot === slot && HOLDING.includes(r.status));
    if (current && (current.status !== "draft" || current.locked)) continue;
    // Within the edit lock the draft stays as it was last shown: what the admin saw is what goes out.
    if (current && !editable(current.scheduledAt, settings.editLockMinutes, now)) continue;
    // Other open drafts count as posted, so two drafts never pick the same story.
    const others = rows.filter((r) => r !== current && ["draft", "approved"].includes(r.status) && r.record).map((r) => r.record!);
    const fields: Fields = { kind: "slot", at: slot, mode: postMode, slot };
    const { plan, missing, why } = await compose(picking, s.content, s.at, fields, [...counted(), ...others]);
    if (!plan) {
      report.push(`${dhakaTime(s.at)} ${s.content}: ${missing ?? why ?? "nothing passes"}${current ? " (the draft stays)" : ""}`);
      continue;
    }
    const problem = await planProblem(plan);
    if (problem) {
      report.push(`${dhakaTime(s.at)} ${s.content}: ${problem}${current ? " (the draft stays)" : ""}`);
      continue;
    }
    const values = rowValues(plan);
    if (!current) {
      const post = await insertPost(db, { kind: "slot", status: "draft", policy: settings.slotPolicy, slot, scheduledAt: slot, ...values });
      if (!post) continue;
      rows.push(post);
      report.push(`${dhakaTime(s.at)} ${s.content}: draft made (${post.id})`);
      await show(post);
    } else if (!sameStories(current.record, values.record) || current.message !== values.message) {
      const post = await updatePost(db, current.id, current.version, values, "deploy", "refresh");
      replace(post);
      report.push(`${dhakaTime(s.at)} ${s.content}: draft refreshed (${post.id})`);
      await show(post, { refreshed: true, silent: true });
    }
  }

  // 3. What is due goes out.
  let published = false;
  const publishRow = async (row: SocialPost): Promise<boolean> => {
    let post: SocialPost;
    try {
      post = await updatePost(db, row.id, row.version, { status: "posting" }, "deploy", "claim");
    } catch (err) {
      if (err instanceof StaleError) return false; // changed in the admin meanwhile: the next run looks again
      throw err;
    }
    replace(post);
    const at = Date.parse(post.scheduledAt);
    const sendAt = postMode === "review" ? Math.max(at, now + MIN_SCHEDULE_MS) : now;
    let plan = planFromRow(post, postMode, sendAt);
    if (postMode === "dry") {
      const dry = await updatePost(db, post.id, post.version, { status: "dry", record: plan.record, decidedBy: post.decidedBy ?? "auto" }, "deploy", "dry");
      replace(dry);
      await show(dry, { existingOnly: true });
      planSummary(plan, "dry", sendAt, now, post.kind, label);
      return true;
    }
    // A draft nobody touched is the picker's: if it no longer passes, a fresh pick replaces it. A person's isn't
    // changed: it fails, and they are told.
    const content = post.content === "custom" ? null : (post.content as PostContent);
    const fields: Fields = { kind: post.kind === "slot" ? "slot" : "breaking", at: iso(sendAt), mode: postMode, ...(post.slot && { slot: post.slot }) };
    // A person's cards (edited, or a post of their own) weren't checked as the picker's were: each link must answer
    // and each picture load before it goes out.
    const minCards = post.edited ? 2 : undefined;
    const asQueued = plan;
    // A card that can't go out is left out and the rest go (a person's post, down to one card: then on its own).
    // Cards from before Bartaboard made their pictures, or added in the admin, get theirs now (checked as they are made).
    const person = post.edited || post.locked || !content;
    const left = await dropBadCards(plan, { checkLinks: post.edited, least: minCards ?? leastCards(plan), single: person, cards: post.cards });
    const problem = left.problem ?? (await planProblem(plan, minCards)) ?? (await hostCardPictures(plan));
    if (problem && !post.locked && content) {
      const fresh = await compose(picking, post.kind === "breaking" ? null : content, at, fields, counted());
      plan = fresh.plan && !(await planProblem(fresh.plan)) ? fresh.plan : plan;
    }
    // The queued plan's problem stands; a fresh pick (the picker's own) is checked as one.
    const still = plan === asQueued ? problem : await planProblem(plan);
    if (!still && !post.locked && plan.params.child_attachments) {
      const single: PostContent = content === "roundup" ? "video" : "news";
      plan.fallback = async () => (await compose(picking, single, at, fields, counted())).plan;
    }
    lastError = still ?? "";
    const sent = still ? null : await publish(plan, pageId, sendAt, now);
    if (!sent) {
      const failed = await updatePost(db, post.id, post.version, { status: "failed", error: lastError || "not posted" }, "deploy", "failed");
      replace(failed);
      await show(failed, { existingOnly: true });
      report.push(`${dhakaTime(at)}: not posted — ${lastError}`);
      if (tg) await sendMessage(tg, `⚠️ Not posted (${dhakaTime(at)}, ${CONTENT_LABEL[post.content] ?? post.content}): ${lastError}\nThe next run tries again until ${dhakaTime(at + MISSED_MS)}.\n${SITE}/admin/`);
      return false;
    }
    const done = await updatePost(
      db,
      post.id,
      post.version,
      {
        status: "posted",
        ...rowValues(sent),
        fbPostId: sent.record.id ?? null,
        postedAt: iso(sendAt),
        error: null,
        decidedBy: post.decidedBy ?? "auto",
        decidedAt: post.decidedAt ?? iso(now),
      },
      "deploy",
      "posted",
    );
    replace(done);
    await show(done, { existingOnly: true });
    planSummary(sent, postMode, sendAt, now, post.kind, label);
    if (left.dropped.length && sent === plan) {
      report.push(`${dhakaTime(at)}: posted without ${left.dropped.join("; ")}`);
      if (tg) await sendMessage(tg, `ℹ️ Posted (${dhakaTime(sendAt)}, ${CONTENT_LABEL[post.content] ?? post.content}) without ${left.dropped.length === 1 ? "one card" : `${left.dropped.length} cards`} that couldn't go out:\n${left.dropped.map((d) => `• ${d}`).join("\n")}\n${SITE}/admin/`);
    }
    if (tg && post.kind === "breaking") await sendMessage(tg, `⚡ Breaking news posted (${dhakaTime(sendAt)}):\n${done.message}\n${done.link}\nTo take it down: ${SITE}/admin/`, { previewUrl: done.link });
    return true;
  };

  for (const row of rows.filter((r) => ["draft", "approved", "failed"].includes(r.status)).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
    const action = queueAction(row, now, { publishLead, paused: settings.paused });
    if (action === "miss") {
      const missed = await updatePost(db, row.id, row.version, { status: "skipped", note: `${row.note ?? ""} · missed: not out ${MISSED_MS / 60_000} minutes after its time${settings.paused ? " (paused)" : ""}` }, "deploy", "missed");
      replace(missed);
      await show(missed, { existingOnly: true });
      report.push(`${dhakaTime(Date.parse(row.scheduledAt))}: skipped, missed`);
    } else if (action === "hold") {
      report.push(`${dhakaTime(Date.parse(row.scheduledAt))}: held (${settings.paused ? "posting paused" : "waits for approval"})`);
    } else if (action === "publish") {
      published = (await publishRow(row)) || published;
    }
  }

  // 4. Breaking news, between the slots.
  const slotSoon = slotTimes(now, slots).some((s) => Math.abs(s.at - now) < 45 * 60_000);
  if (!published && !settings.paused && !slotSoon) {
    const fields: Fields = { kind: "breaking", at: iso(now), mode: postMode };
    const { plan } = await compose(picking, null, now, fields, counted());
    if (plan && !(await planProblem(plan))) {
      const policy = settings.breakingPolicy;
      const scheduledAt = iso(policy === "auto" ? now : now + BREAKING_REVIEW_MS);
      const post = await insertPost(db, { kind: "breaking", status: "draft", policy, scheduledAt, ...rowValues(plan) });
      if (post) {
        rows.push(post);
        report.push(`breaking: ${post.message.split("\n")[0]} (${post.id})`);
        if (policy === "auto") await publishRow(post);
        else await show(post);
      }
    }
  }

  // Cards' pictures of posts long gone (Facebook keeps its own copy once a post is made), as Instagram's are.
  if (!local) {
    const pruned = await pruneMedia(db, iso(now - KEEP_MEDIA_MS)).catch(() => 0);
    if (pruned) report.push(`${pruned} old picture parts deleted`);
  }

  // The old path's history file, kept in step from the database: switching FB_QUEUE off again loses nothing.
  if (!dryRun) writeHistory(counted());
  await recordRun(db, shadow ? "shadow" : postMode === "dry" ? "queue-dry" : "queue", true, report);
  summary([`### ${label}`, "", ...(report.length ? report.map((l) => `- ${l}`) : ["- nothing to do"]), ""].join("\n"));
}

/** A time as Dhaka's clock reads it: "17:30". */
const dhakaTime = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }).format(ms);

/** A post ready to make: what is sent to Facebook, its record, and what the summary says of it. */
interface Plan {
  params: Record<string, string> & { message: string; link: string };
  /** Links Facebook should read afresh first. */
  links: string[];
  record: PostRecord;
  /** A roundup's cards, for the summary. */
  cards: string[];
  note: string;
  /** What goes out if Facebook refuses this one (a roundup: a video post), checked as this one was. */
  fallback?: () => Promise<Plan | null>;
}

type Fields = Pick<PostRecord, "kind" | "at" | "mode"> & Partial<Pick<PostRecord, "slot">>;

function newsPlan(choice: PostChoice, fields: Fields, now: number): Plan {
  const link = postLink(SITE, choice.item, now);
  return {
    params: { message: postMessage(choice), link },
    links: [link],
    record: postRecord(choice, { ...fields, link }),
    cards: [],
    note: `Section: ${storySection(choice.story)} · outlets: ${choice.outlets} · credited: ${choice.item.sourceName}`,
  };
}

function videoPlan(choice: VideoChoice, fields: Fields): Plan {
  const link = videoLink(SITE, choice.video);
  return {
    params: { message: videoMessage(choice), link },
    links: [link],
    record: videoRecord(choice, { ...fields, link }),
    cards: [],
    note: `Channels: ${choice.story.channels} · credited: ${choice.video.channel}`,
  };
}

/** A carousel of headlines: a card per story, each linking its Bartaboard page, the post itself the board. */
function headlinesPlan(
  cards: PostChoice[],
  pictures: Map<NewsItem, string>,
  fields: Fields,
  now: number,
  fallback: () => Promise<Plan | null>,
): Plan {
  const link = `${SITE}/bn/`;
  const links = cards.map((c) => postLink(SITE, c.item, now));
  const children = cards.map((c, i) => ({
    link: links[i],
    name: shownTitle(c.item.title, c.followUpOf),
    description: sourceName(c.item.sourceId, c.item.sourceName, "bn"),
    picture: pictures.get(c.item)!,
  }));
  return {
    params: {
      message: headlinesMessage(cards, Date.parse(fields.at)),
      link,
      child_attachments: JSON.stringify(children),
      multi_share_optimized: "false",
      multi_share_end_card: "false",
    },
    links,
    record: headlinesRecord(cards, { ...fields, link }),
    cards: links,
    note: `Headlines: ${cards.map((c) => `${c.item.sourceName} (${storySection(c.story)})`).join(", ")}`,
    fallback,
  };
}

/** A carousel: a card per video, each linking its Bartaboard page, the post itself the Videos page. */
function roundupPlan(cards: VideoChoice[], fields: Fields, fallback: () => Promise<Plan | null>): Plan {
  const link = `${SITE}/bn/videos/`;
  const links = cards.map((c) => videoLink(SITE, c.video));
  const children = cards.map((c, i) => ({
    link: links[i],
    name: shownTitle(unmaskTitle(c.video.title), c.followUpOf),
    description: channelBn(c.video.channel),
    picture: videoThumbnail(c.video),
  }));
  return {
    params: {
      message: roundupMessage(cards, Date.parse(fields.at)),
      link,
      child_attachments: JSON.stringify(children),
      multi_share_optimized: "false",
      multi_share_end_card: "false",
    },
    links,
    record: roundupRecord(cards, { ...fields, link }),
    cards: links,
    note: `Roundup of ${cards.length}: ${cards.map((c) => c.video.channel).join(", ")}`,
    fallback,
  };
}

/**
 * The last look at a post as a whole before it goes out (its cards and links were checked as they were picked): its
 * text, every card's title, outlet and picture there, and the page the post itself links to answering.
 */
async function planProblem(plan: Plan, minCards?: number): Promise<string | null> {
  const text = textProblem("the post's text", plan.params.message);
  if (text) return text;
  if (plan.params.child_attachments) {
    const children = JSON.parse(plan.params.child_attachments) as Record<"link" | "name" | "description" | "picture", string>[];
    // A carousel a person edited may be smaller: Facebook takes from two cards.
    const least = minCards ?? leastCards(plan);
    if (children.length < least) return `the carousel has ${children.length} cards, not ${least}`;
    for (const [i, c] of children.entries()) {
      const gap = (["link", "name", "description", "picture"] as const).map((f) => textProblem(`card ${i + 1}'s ${f}`, c[f])).find(Boolean);
      if (gap) return gap;
    }
    const page = await crawl(plan.params.link);
    if (page.status !== 200) return `${plan.params.link} answers ${page.status || `nothing (${page.error})`}`;
  }
  return null;
}

/** A carousel the picker made has this many cards at least; Facebook takes two, the least a person's may have. */
const leastCards = (plan: Plan) => (plan.record.content === "headlines" ? CAROUSEL_CARDS : 3);

type Child = Record<"link" | "name" | "description" | "picture", string>;

/** What is wrong with one card of a carousel, as it is about to go out; null when it can go. */
async function cardProblem(c: Child, checkLink: boolean): Promise<string | null> {
  const gap = (["link", "name", "description", "picture"] as const).map((f) => textProblem(f, c[f])).find(Boolean);
  if (gap) return gap;
  if (isCardPicture(c.picture, SITE)) {
    // Made by an earlier run; kept a few days (pruneMedia), so a post that waited longer has lost it.
    const key = /\/fb\/([0-9a-f]+-\d+)\.jpg$/.exec(c.picture)?.[1];
    if (pictureDb && key && !(await hasMedia(pictureDb, key).catch(() => true))) return "its picture is no longer kept";
    return checkLink ? linkProblem(c.link, c.name, false) : null;
  }
  return firstProblem(cardPictureProblem(c.picture), checkLink ? linkProblem(c.link, c.name, false) : Promise.resolve(null));
}

/**
 * Takes out of a carousel the cards that can't go out — a picture Bartaboard can't make a card of, a gap in a card's
 * text, or (`checkLinks`: a person's cards, not checked as the picker's were) a link that doesn't answer — so the rest
 * go out as they are, rather than none of them. The text follows when it is the cards' own (their numbered lines,
 * and the count in its heading); a person's own words are left as written. `least` cards must be left; with `single`
 * (a person's post), one card left goes out as a post of its own. Says which cards were left out, for the post's note
 * and the report, or the problem when too few are left.
 */
async function dropBadCards(
  plan: Plan,
  opts: { checkLinks: boolean; least: number; single: boolean; cards: Card[] },
): Promise<{ dropped: string[]; problem?: string }> {
  if (!plan.params.child_attachments) return { dropped: [] };
  const children = JSON.parse(plan.params.child_attachments) as Child[];
  const problems = await Promise.all(children.map((c) => cardProblem(c, opts.checkLinks)));
  const dropped = children.flatMap((c, i) => (problems[i] ? [`card ${i + 1} ("${normalTitle(c.name)}"): ${problems[i]}`] : []));
  if (!dropped.length) return { dropped };
  const kept = children.flatMap((_, i) => (problems[i] ? [] : [i]));
  const keptCards = kept.map((i) => children[i]);
  if (!keptCards.length) return { dropped, problem: dropped.join("; ") };
  if (keptCards.length < opts.least && !(opts.single && keptCards.length === 1)) {
    return { dropped, problem: `${dropped.join("; ")}; ${keptCards.length} card${keptCards.length === 1 ? "" : "s"} left, not ${opts.least}` };
  }
  const text = carouselTextWithout(plan.params.message, children.map((c) => ({ title: c.name, source: c.description })), kept);
  const note = `left out: ${dropped.join("; ")}`;
  plan.note = plan.note ? `${plan.note} · ${note}` : note;
  if (keptCards.length === 1) {
    // One card left of a person's carousel: it goes out as a post of its own, linking its page.
    const c = keptCards[0];
    const card = opts.cards.find((x) => x.link === c.link);
    plan.params = { message: text === null ? plan.params.message : singleMessage({ title: c.name, source: c.description, link: c.link }), link: c.link };
    plan.links = [c.link];
    plan.cards = [];
    plan.fallback = undefined;
    plan.record = {
      ...plan.record,
      content: plan.record.content === "roundup" ? "video" : "news",
      title: c.name,
      link: c.link,
      ...(card?.sourceId && { sourceId: card.sourceId }),
      ...(card?.section && { category: card.section as PostRecord["category"] }),
    };
    return { dropped };
  }
  plan.params.child_attachments = JSON.stringify(keptCards);
  if (text !== null) plan.params.message = text;
  plan.links = keptCards.map((c) => c.link);
  if (plan.cards.length) plan.cards = plan.links;
  return { dropped };
}

/** Where the cards' pictures are kept, served at /fb/<key>.jpg: the admin's database. */
let pictureDb: Db | null = null;
/** Pictures that went up this run, by key: each is stored and checked once. */
const hosted = new Map<string, Promise<string | null>>();

/**
 * Gives each card of a carousel its picture made by Bartaboard (card-pictures.ts: the outlet's photo, largest and
 * plainest copy, cropped square, a plain JPEG) at Bartaboard's own address, instead of the outlet's: Facebook then
 * shows exactly that, whatever the outlet sends its servers. The problem when a card's picture isn't good enough.
 *
 * Kept in the admin's database and served by functions/fb. Without the database, or if the stored picture doesn't
 * answer at its address, the card keeps the outlet's (checked) picture. Locally, the pictures are written to
 * .social/fb-cards/ to look at.
 */
async function hostCardPictures(plan: Plan): Promise<string | null> {
  if (!plan.params.child_attachments) return null;
  const children = JSON.parse(plan.params.child_attachments) as Record<"link" | "name" | "description" | "picture", string>[];
  for (const [i, c] of children.entries()) {
    if (isCardPicture(c.picture, SITE)) {
      // Made by an earlier run; kept a few days (pruneMedia), so a post that waited longer has lost it.
      const key = /\/fb\/([0-9a-f]+-\d+)\.jpg$/.exec(c.picture)?.[1];
      if (pictureDb && key && !(await hasMedia(pictureDb, key).catch(() => true))) return `card ${i + 1} ("${normalTitle(c.name)}"): its picture is no longer kept`;
      continue;
    }
    const made = await prepareCardPicture(c.picture);
    if (!made.picture) return `card ${i + 1} ("${normalTitle(c.name)}"): ${made.problem}`;
    const { key, jpeg, source, width, height } = made.picture;
    if (local) {
      const dir = path.join(process.cwd(), ".social", "fb-cards");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${key}.jpg`), jpeg);
      console.log(`  card ${i + 1}: .social/fb-cards/${key}.jpg (from ${source}, ${width}×${height})`);
      continue;
    }
    if (!pictureDb) continue;
    const db = pictureDb;
    if (!hosted.has(key)) {
      hosted.set(
        key,
        (async () => {
          const url = `${SITE}/fb/${key}.jpg`;
          try {
            if (!(await hasMedia(db, key))) await putMedia(db, key, jpeg.toString("base64"));
          } catch (err) {
            warn(`Card picture not stored (${(err as Error).message}); the card keeps the outlet's picture.`);
            return null;
          }
          const served = await pictureProblem(url);
          if (served) {
            warn(`Card picture stored but not served (${served}); the card keeps the outlet's picture.`);
            return null;
          }
          return url;
        })(),
      );
    }
    const url = await hosted.get(key)!;
    if (url) c.picture = url;
  }
  plan.params.child_attachments = JSON.stringify(children);
  return null;
}

/** A carousel with its cards' pictures made (hostCardPictures); the single post instead if one can't be. */
async function withCardPictures(plan: Plan, single: () => Promise<Plan | null>): Promise<Plan | null> {
  const problem = await hostCardPictures(plan);
  if (!problem) return plan;
  warn(`Carousel not made: ${problem}`);
  return single();
}

const normalTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 60)}…` : title);

/** Why the last post publish() tried wasn't made (for the queue's record of it). */
let lastError = "";

/** Makes the post (scheduled for `at` when that is ahead); its fallback if Facebook refuses it. Null: not posted. */
async function publish(plan: Plan, pageId: string, at: number, now: number, fallingBack = false): Promise<Plan | null> {
  if (!fallingBack) await pageToken(pageId);
  try {
    // A carousel's cards carry their own title and picture; a single post shows only what Facebook reads at its link
    // (checked from here as it was picked), so Facebook reads it afresh, and it waits for a later run if that's wrong.
    const single = !plan.params.child_attachments;
    for (const link of plan.links) {
      const ok = await rescrape(link, single ? PREVIEW_TRIES : 1);
      if (single && ok === false) {
        lastError = `${link} would show the site's fallback card`;
        warn(`Not posted: ${lastError}; the next run tries again.`);
        return null;
      }
      if (single && ok) plan.record.previewOk = true;
    }
    const params: Record<string, string> = { ...plan.params };
    if (at - now >= MIN_SCHEDULE_MS - 60_000) {
      params.published = "false";
      params.scheduled_publish_time = String(Math.floor(at / 1000));
    }
    const { id } = await graph<{ id: string }>(`/${pageId}/feed`, params);
    plan.record.id = id;
    return plan;
  } catch (err) {
    const message = (err as Error).message;
    // A token or permission problem would refuse the fallback too.
    if (plan.fallback && !/code (190|10|200)\b/.test(message)) {
      const fallback = await plan.fallback();
      const problem = fallback && (await planProblem(fallback));
      if (fallback && !problem) {
        warn(`Carousel not posted (${message}); posting a single ${plan.record.content === "headlines" ? "headline" : "video"} instead.`);
        return publish(fallback, pageId, at, now, true);
      }
      lastError = `carousel refused (${message}), and no single post passes the checks${problem ? ` (${problem})` : ""}`;
      warn(`Carousel not posted (${message}), and no single post passes the checks${problem ? ` (${problem})` : ""}.`);
      return null;
    }
    lastError = message;
    warn(`Not posted: ${message}`);
    return null;
  }
}

main().catch((err) => warn(`Facebook posting stopped: ${(err as Error).stack ?? err}`));
