/**
 * Video bulletins' rules (src/lib/bulletin.ts) and their table (migrations/0005_bulletin.sql): npm run test:bulletin.
 * The table is checked on Node's built-in SQLite (Node 22.5 or later); that part is skipped, with a note, before that.
 */
import { parseLong } from "../src/lib/bulletin-script";
import { thumbnailCard } from "../src/lib/bulletin-thumbnail";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {
  BULLETIN_TIMES,
  bulletinLockAt,
  bulletinProblems,
  bulletinsToDraft,
  bulletinSlots,
  bulletinCaption,
  bulletinShortText,
  clipText,
  bulletinSpec,
  lookAt,
  bulletinTimesOf,
  type BulletinStory,
  clockBn,
  dateLineBn,
  draftStory,
  MAX_SCRIPT_CHARS,
  nextLineBn,
  SECTION_COLORS,
} from "../src/lib/bulletin";
import { guard, stopBulletin, storiesOf } from "../src/lib/bulletin-admin";
import { BULLETIN_FRESH_MS, MAX_UPDATES, pickBulletin, type ToldStory, updateCandidate, updateCandidates, type UpdateVerdict } from "../src/lib/bulletin-pick";
import { bulletinStep, LATE_MS, MANUAL_STALE_MS, RENDER_LIMIT_MS, stillWorthMaking } from "../src/lib/bulletin-queue";
import { followUpJudge, ruleOnPicks } from "../src/lib/follow-up-judge";
import { articleText, figures, judgeUpdate, parseDraft, scaled, SCRIPT_WORDS, spelled, unsupportedFigures, visualOf, writeScript, writeScripts } from "../src/lib/bulletin-script";
import {
  approveBulletin,
  bulletinEditable,
  BulletinError,
  bulletinForSlot,
  canMoveBulletin,
  createBulletin,
  editBulletin,
  getBulletin,
  insertBulletin,
  listBulletins,
  rejectBulletin,
  reopenBulletin,
  skipBulletin,
  StaleBulletin,
  updateBulletin,
  setChannel,
} from "../src/lib/bulletin-store";
import { findVoice, lowCreditsWarning, speak, voiceCredits, wordTimes } from "../src/lib/elevenlabs";
import { publishStory, publishVideo, REEL_MAX_SECONDS, setThumbnail, videoLink, videoState } from "../src/lib/facebook-reels";
import type { PostChoice } from "../src/lib/page-posts";
import { ActionError } from "../src/lib/social-actions";
import { bulletinButtons, bulletinReviewText } from "../src/lib/telegram-bulletin";
import type { Story } from "../src/lib/stories";
import type { Db, SqlValue } from "../src/lib/social-db";
import { DEFAULT_SETTINGS, queueSettings } from "../src/lib/social-settings";
import type { NewsItem } from "../src/lib/types";
import { clipPlan, leadFirstPlan, type RenderedScene, STORY_MAX_SECONDS, storiesKept, storyCutPlan } from "../src/lib/bulletin-media";
import { bulletinSlug, bulletinsFile, siteBulletin } from "../src/lib/bulletin-site";
import { putObject, r2FromEnv } from "../src/lib/r2";
import { CHANNEL_LATE_MS, CLIP_DELAY_MS, channelLine, channelStep, channelSwitches, bulletinOnYoutube, clipOnYoutube, clipScore, clipStep, clipStoryIndex, clipSwitches, destinationLines, youtubeStep } from "../src/lib/bulletin-channels";
import { containerState, prepareReel, publishReel } from "../src/lib/instagram-graph";
import { deleteShort, setShortThumbnail, shortLink, thumbnailWhenReady, TITLE_MAX, uploadShort, youtubeFromEnv } from "../src/lib/youtube-upload";
import { instagramNumbers, reelNumbers, slotSummary, statsDue, statsLine, takeSnapshot, totalViews, webPlays, youtubeNumbers } from "../src/lib/bulletin-stats";

/** What the test uses of node:sqlite, which the project's Node types don't describe yet. */
interface Sqlite {
  DatabaseSync: new (file: string) => {
    exec(sql: string): void;
    prepare(sql: string): { all(...p: SqlValue[]): unknown[]; get(...p: SqlValue[]): unknown; run(...p: SqlValue[]): { changes: number | bigint } };
  };
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

/** A Dhaka wall-clock time as ms. */
const dhaka = (iso: string) => Date.parse(`${iso}+06:00`);

test("times of day in Bangla", () => {
  assert.equal(clockBn(dhaka("2026-11-15T10:00")), "সকাল ১০টা");
  assert.equal(clockBn(dhaka("2026-11-15T16:00")), "বিকেল ৪টা");
  assert.equal(clockBn(dhaka("2026-11-15T21:00")), "রাত ৯টা");
  assert.equal(clockBn(dhaka("2026-11-15T13:30")), "দুপুর ১:৩০");
  assert.equal(clockBn(dhaka("2026-11-15T00:05")), "রাত ১২:০৫");
  assert.equal(clockBn(dhaka("2026-11-15T18:45")), "সন্ধ্যা ৬:৪৫");
});

test("the date line", () => {
  assert.equal(dateLineBn(dhaka("2026-11-15T16:00")), "রবিবার, ১৫ নভেম্বর ২০২৬");
  // Late evening UTC is already the next Dhaka day.
  assert.equal(dateLineBn(Date.parse("2026-11-15T19:30:00Z")), "সোমবার, ১৬ নভেম্বর ২০২৬");
});

test("the table's bulletins around now", () => {
  const now = dhaka("2026-11-15T12:00");
  // Four a day since 22 December 2026: 08:00, 13:00, 18:00, 22:00.
  assert.deepEqual(BULLETIN_TIMES, ["08:00", "13:00", "18:00", "22:00"]);
  const slots = bulletinSlots(now);
  assert.equal(slots.length, 12);
  assert.ok(slots.includes(dhaka("2026-11-15T18:00")));
  assert.ok(slots.includes(dhaka("2026-11-14T22:00")));
  assert.ok(slots.includes(dhaka("2026-11-16T08:00")));
  assert.equal(bulletinSlots(now, ["10:00", "16:00", "21:00"]).length, 9);
  assert.deepEqual([...slots].sort((a, b) => a - b), slots);
});

test("a draft is due an hour ahead, and the run just before the hour makes it", () => {
  const at = dhaka("2026-11-15T16:00");
  const three = ["10:00", "16:00", "21:00"];
  assert.deepEqual(bulletinsToDraft(dhaka("2026-11-15T14:50"), three, 60), []);
  assert.deepEqual(bulletinsToDraft(dhaka("2026-11-15T14:56"), three, 60), [at]);
  assert.deepEqual(bulletinsToDraft(dhaka("2026-11-15T15:30"), three, 60), [at]);
  assert.deepEqual(bulletinsToDraft(dhaka("2026-11-15T16:00"), three, 60), []);
  assert.deepEqual(bulletinsToDraft(dhaka("2026-11-15T17:00"), BULLETIN_TIMES, 60), [dhaka("2026-11-15T18:00")]);
  assert.equal(bulletinLockAt(at, 30), dhaka("2026-11-15T15:30"));
});

test("the next bulletin's line", () => {
  assert.equal(nextLineBn(dhaka("2026-11-15T16:00"), ["10:00", "16:00", "21:00"]), "পরের বুলেটিন রাত ৯টায়");
  assert.equal(nextLineBn(dhaka("2026-11-15T21:00"), ["10:00", "16:00", "21:00"]), "পরের বুলেটিন কাল সকাল ১০টায়");
  assert.equal(nextLineBn(dhaka("2026-11-15T22:00")), "পরের বুলেটিন কাল সকাল ৮টায়");
  assert.equal(nextLineBn(dhaka("2026-11-15T13:00")), `পরের বুলেটিন ${clockBn(dhaka("2026-11-15T18:00"))}য়`);
  // A bulletin made by hand between two of the table's.
  assert.equal(nextLineBn(dhaka("2026-11-15T12:20")), "পরের বুলেটিন দুপুর ১টায়");
  assert.equal(nextLineBn(dhaka("2026-11-15T16:00"), ["10:00", "18:30"]), "পরের বুলেটিন সন্ধ্যা ৬:৩০-এ");
});

test("the times setting", () => {
  assert.deepEqual(bulletinTimesOf(undefined), BULLETIN_TIMES);
  assert.deepEqual(bulletinTimesOf(["21:00", "9:00", "08:15", "08:15", 7, "25:00"]), ["08:15", "21:00"]);
  assert.deepEqual(bulletinTimesOf([]), BULLETIN_TIMES);
});

test("bulletin settings and their defaults", () => {
  assert.deepEqual(queueSettings({}), DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS.bulletinTimes, null);
  assert.equal(DEFAULT_SETTINGS.bulletinLeadMinutes, 60);
  assert.equal(DEFAULT_SETTINGS.bulletinLockMinutes, 30);
  assert.equal(DEFAULT_SETTINGS.bulletinStories, 5);
  assert.equal(DEFAULT_SETTINGS.bulletinPolicy, "auto_unless_rejected");
  assert.equal(queueSettings({ bulletinPolicy: "manual" }).bulletinPolicy, "manual");
  assert.equal(queueSettings({ bulletinPolicy: "whatever" }).bulletinPolicy, "auto_unless_rejected");
  const s = queueSettings({ bulletinTimes: ["11:00", "20:00"], bulletinLeadMinutes: 90, bulletinLockMinutes: 20, bulletinStories: 4 });
  assert.deepEqual(s.bulletinTimes, ["11:00", "20:00"]);
  assert.equal(s.bulletinLeadMinutes, 90);
  assert.equal(s.bulletinLockMinutes, 20);
  assert.equal(s.bulletinStories, 4);
  // The lock must leave time to review: it can't reach the lead.
  const tight = queueSettings({ bulletinLeadMinutes: 40, bulletinLockMinutes: 45 });
  assert.equal(tight.bulletinLeadMinutes, 40);
  assert.equal(tight.bulletinLockMinutes, 30);
  assert.equal(queueSettings({ bulletinStories: 9 }).bulletinStories, 5);
  assert.equal(queueSettings({ bulletinLockMinutes: 5 }).bulletinLockMinutes, 30);
});

const item = (title: string, sourceId: string, sourceName: string, category: NewsItem["category"] = "business"): NewsItem => ({
  title,
  link: `https://example.com/${sourceId}`,
  sourceId,
  sourceName,
  lang: "bn",
  category,
  publishedAt: "2026-11-15T07:30:00.000Z",
});

function choice(): PostChoice {
  const lead = item("চার মাসে ১ হাজার ১৪৬ কোটি ডলার রেমিট্যান্স", "prothomalo", "Prothom Alo");
  const items = [lead, item("চার মাসে প্রবাসী আয় ১ হাজার ১৪৬ কোটি ডলার", "jugantor", "Jugantor"), item("রেমিট্যান্সে শীর্ষে সৌদি আরব", "kalerkantho", "Kaler Kantho", "other")];
  return { story: { id: lead.link, lead, items, outlets: 3, heat: 3, latest: lead.publishedAt }, item: lead, outlets: 3 };
}

test("a story as the picker drafts it", () => {
  const s = draftStory(choice());
  assert.equal(s.key, "https://example.com/prothomalo");
  assert.equal(s.section, "business");
  assert.equal(s.headline, "চার মাসে ১ হাজার ১৪৬ কোটি ডলার রেমিট্যান্স");
  assert.equal(s.script, "চার মাসে ১ হাজার ১৪৬ কোটি ডলার রেমিট্যান্স।");
  assert.equal(s.more, 2);
  assert.equal(s.sourceId, "prothomalo");
  assert.ok(s.source.length > 0);
  // The other outlets' reports, for when the credited article can't be read.
  assert.deepEqual(s.reports?.map((r) => r.sourceId), ["jugantor", "kalerkantho"]);
  assert.equal(s.reports?.[0].link, "https://example.com/jugantor");
  assert.equal(s.visual.type, "points");
  if (s.visual.type === "points") {
    assert.equal(s.visual.items.length, 3);
    assert.equal(s.visual.items[0], s.source);
  }
  assert.deepEqual(bulletinProblems([s]), []);
});

test("what stops a bulletin", () => {
  const good = draftStory(choice());
  assert.equal(bulletinProblems([]).length, 1);
  assert.equal(bulletinProblems(Array.from({ length: 7 }, () => good)).length, 1);
  const bad: BulletinStory = { ...good, script: " ", visual: { type: "points", items: [] } };
  assert.deepEqual(bulletinProblems([good, bad]), ["Story 2 has no script.", "Story 2's graphic is empty."]);
  const long: BulletinStory = { ...good, script: "ক".repeat(MAX_SCRIPT_CHARS + 1) };
  assert.equal(bulletinProblems([long]).length, 1);
});

test("the renderer's spec", () => {
  const at = dhaka("2026-11-15T16:00");
  const spec = bulletinSpec(at, [draftStory(choice())], { outlets: 59 });
  assert.equal(spec.slotLabel, "বিকেল ৪টা");
  assert.equal(spec.slotChip, "বিকেল ৪টা · ১৫ নভেম্বর");
  assert.equal(spec.dateLine, "রবিবার, ১৫ নভেম্বর ২০২৬");
  // The look, by the time of day: the table's three bulletins get three.
  const dhakaAt = (h: number, m = 0) => Date.parse(`2026-11-15T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+06:00`);
  assert.deepEqual(BULLETIN_TIMES.map((x) => lookAt(dhakaAt(Number(x.slice(0, 2))))), ["morning", "afternoon", "evening", "night"]);
  assert.deepEqual(["10:00", "16:00", "21:00"].map((x) => lookAt(dhakaAt(Number(x.slice(0, 2))))), ["morning", "afternoon", "night"]);
  assert.deepEqual([[4, 0], [11, 59], [12, 0], [16, 59], [17, 0], [20, 59], [21, 0], [3, 59]].map(([h, m]) => lookAt(dhakaAt(h, m))), ["morning", "morning", "afternoon", "afternoon", "evening", "evening", "night", "night"]);
  assert.equal(spec.look, lookAt(at));
  assert.equal(spec.tagline, "৫৯টি সংবাদমাধ্যম · এক বোর্ডে");
  assert.equal(spec.nextLine, "পরের বুলেটিন সন্ধ্যা ৬টায়");
  assert.equal(spec.stories[0].section, "অর্থনীতি");
  assert.equal(spec.stories[0].color, SECTION_COLORS.business);
  assert.equal("audio" in spec.stories[0], false);
  assert.equal(bulletinSpec(at, [{ ...draftStory(choice()), audio: "s1.mp3" }]).stories[0].audio, "s1.mp3");
  // Word times go with their clip, never without one.
  const words: [number, number][] = [[0, 0.4]];
  assert.deepEqual(bulletinSpec(at, [{ ...draftStory(choice()), audio: "s1.mp3", words }]).stories[0].words, words);
  assert.equal("words" in bulletinSpec(at, [{ ...draftStory(choice()), words }]).stories[0], false);
});

// ---------- which stories a bulletin takes ----------

const NOW = Date.parse("2026-11-15T08:00:00.000Z");
function story(id: string, title: string, category: NewsItem["category"], outlets = 3, ageMs = 30 * 60_000): Story {
  const at = new Date(NOW - ageMs).toISOString();
  const items = Array.from({ length: outlets }, (_, i) => ({ ...item(i ? `${title} (${i})` : title, `${id}-o${i}`, `Outlet ${i}`, category), link: `https://example.com/${id}/${i}`, publishedAt: at }));
  return { id: items[0].link, lead: items[0], items, outlets, heat: outlets, latest: at };
}

/** `story`, for where a test has a story of its own by that name. */
const boardStory = story;

test("the picker: fresh, covered, careful, two a section, no story twice", () => {
  const ranked = [
    story("a", "বাজেট ঘোষণা করলেন অর্থমন্ত্রী", "business", 9),
    story("b", "রেমিট্যান্স বেড়েছে চার মাসে", "business", 8),
    story("c", "শেয়ারবাজারে সূচকের বড় উত্থান", "business", 7),
    story("d", "টস জিতে ব্যাটিংয়ে বাংলাদেশ", "sports", 7),
    story("e", "কলেজছাত্রীকে ধর্ষণের অভিযোগ", "crime", 7),
    story("f", "নির্বাচন নিয়ে সম্পাদকীয়", "opinion", 6),
    story("g", "পুরোনো খবর এখনও ঘুরছে", "national", 6, BULLETIN_FRESH_MS + 60_000),
    story("h", "দুই outlet-এর খবর", "national", 2),
    story("i", "স্টারশিপ ফিরল টাওয়ারে", "tech", 5),
    story("j", "ঢাকায় শীতের আগমন", "national", 4),
    story("k", "বাজেট ঘোষণা করলেন অর্থমন্ত্রী আজ", "politics", 4),
  ];
  const { picks, alternatives } = pickBulletin(ranked, { now: NOW, count: 5 });
  const ids = (list: PostChoice[]) => list.map((c) => c.story.id.split("/")[3]);
  // c is a third business story; e sensitive; f opinion; g stale; h has two outlets; k is a's story again.
  assert.deepEqual(ids(picks), ["a", "b", "d", "i", "j"]);
  assert.deepEqual(ids(alternatives), ["c"]);
  assert.equal(picks[0].item, ranked[0].lead);
  assert.equal(picks[0].outlets, 9);
  assert.deepEqual(ids(pickBulletin(ranked, { now: NOW, count: 3, exclude: new Set([ranked[0].id]) }).picks), ["b", "c", "d"]);
  assert.deepEqual(pickBulletin([], { now: NOW, count: 5 }).picks, []);
});

test("the picker: the news since the last bulletin first, and nothing an earlier bulletin told", () => {
  const H = 3600_000;
  const since = NOW - 6 * H;
  const ranked = [
    // Yesterday's big story, still getting a report now and then: two outlets in the window.
    { ...story("old", "বাজেট ঘোষণা করলেন অর্থমন্ত্রী", "business", 9, 20 * H), latest: new Date(NOW - H).toISOString() },
    story("n1", "রেমিট্যান্স বেড়েছে চার মাসে", "business", 4, 2 * H),
    story("n2", "টস জিতে ব্যাটিংয়ে বাংলাদেশ", "sports", 7, 5 * H),
    story("n3", "স্টারশিপ ফিরল টাওয়ারে", "tech", 5, 4 * H),
    story("n4", "ঢাকায় শীতের আগমন", "national", 3, H),
    story("n5", "মেট্রোরেলের নতুন সময়সূচি ঘোষণা", "national", 6, 3 * H),
  ];
  ranked[0].items[1] = { ...ranked[0].items[1], publishedAt: new Date(NOW - H).toISOString() };
  ranked[0].items[2] = { ...ranked[0].items[2], publishedAt: new Date(NOW - 2 * H).toISOString() };
  const ids = (list: PostChoice[]) => list.map((c) => c.story.id.split("/")[3]);
  // By outlets reporting in the window; the old story, with two, only fills the place left.
  assert.deepEqual(ids(pickBulletin(ranked, { now: NOW, count: 5, since }).picks), ["n2", "n5", "n3", "n1", "n4"]);
  assert.deepEqual(ids(pickBulletin(ranked, { now: NOW, count: 6, since }).picks), ["n2", "n5", "n3", "n1", "n4", "old"]);
  // A story of the window older than three hours still counts: the window is the bulletin's, not the last three hours.
  assert.ok(ids(pickBulletin(ranked, { now: NOW, count: 5, since }).picks).includes("n2"));
  // Told before: by one of its reports' links though its id has changed, and by its subject though every link is new.
  const told = [
    { link: "https://example.com/elsewhere", headline: "অন্য খবর একটি", reports: [{ link: ranked[2].items[3].link }], at: NOW },
    { link: "https://example.com/other", headline: "স্টারশিপ ফিরল টাওয়ারে সফলভাবে", at: NOW },
  ];
  assert.deepEqual(ids(pickBulletin(ranked, { now: NOW, count: 5, since, told }).picks), ["n5", "n1", "n4", "old"]);
});

// A story told at 10:00 and still being reported: its reports before (four outlets) and those since, by title.
function running(id: string, since: string[], category: NewsItem["category"] = "national", before = CLASH): Story {
  const H = 3600_000;
  return runningOf(id, before, since, category, H);
}
const CLASH = ["বান্দরবানে গোলাগুলিতে নিখোঁজ চার বিজিবি সদস্য", "বান্দরবানে কেএনএফের সঙ্গে গোলাগুলি, চার বিজিবি সদস্য নিখোঁজ", "গোলাগুলির পর নিখোঁজ বিজিবির চার সদস্য", "বান্দরবানে নিখোঁজ চার বিজিবি সদস্য"];
function runningOf(id: string, before: string[], since: string[], category: NewsItem["category"], H: number): Story {
  const mk = (title: string, i: number, ageMs: number) => ({ ...item(title, `${id}-o${i}`, `Outlet ${i}`, category), link: `https://example.com/${id}/${i}`, publishedAt: new Date(NOW - ageMs).toISOString() });
  const items = [...before.map((t, i) => mk(t, i, 8 * H)), ...since.map((t, i) => mk(t, i + 10, H - i * 60_000))];
  return { id: items[0].link, lead: items[0], items, outlets: new Set(items.map((x) => x.sourceId)).size, heat: items.length, latest: items[items.length - 1].publishedAt };
}
const TOLD_AT = NOW - 6 * 3600_000;
const toldClash = (over: Partial<ToldStory> = {}): ToldStory => ({
  key: "https://example.com/told-key",
  link: "https://example.com/told-link",
  headline: "বান্দরবানে গোলাগুলিতে নিখোঁজ চার বিজিবি সদস্য",
  short: "বান্দরবানে নিখোঁজ চার বিজিবি সদস্য",
  script: "বান্দরবানে কেএনএফের সঙ্গে গোলাগুলির পর বিজিবির চার সদস্য নিখোঁজ রয়েছেন। তাঁদের খোঁজে অভিযান চলছে।",
  at: TOLD_AT,
  ...over,
});
const RECOVERED = ["নিখোঁজ বিজিবি সদস্যদের তিনজনের মরদেহ উদ্ধার", "বান্দরবানে তিন বিজিবি সদস্যের মরদেহ উদ্ধার", "নিখোঁজ চার বিজিবির তিনজনের মরদেহ মিলেছে", "গোলাগুলিতে নিখোঁজ বিজিবি সদস্যদের মরদেহ উদ্ধার"];
const RETOLD = ["বান্দরবানে চার বিজিবি সদস্য এখনও নিখোঁজ", "নিখোঁজ চার বিজিবি সদস্যের খোঁজে অভিযান চলছে", "বান্দরবানে গোলাগুলি: নিখোঁজ বিজিবির চার সদস্য", "চার বিজিবি সদস্য নিখোঁজ, অভিযান চলছে বান্দরবানে"];

test("a told story is judged only when three outlets have reported it since its telling", () => {
  const recovered = running("r", RECOVERED);
  const c = updateCandidate(recovered, [toldClash()]);
  assert.ok(c);
  assert.equal(c.outlets, 4);
  assert.equal(c.since, TOLD_AT);
  assert.deepEqual(new Set(c.fresh.map((it) => it.title)), new Set(RECOVERED));
  // Rewordings are candidates too: words can't tell them from news, the judge does.
  assert.ok(updateCandidate(running("s", RETOLD), [toldClash()]));
  assert.equal(updateCandidate(running("t", RECOVERED.slice(0, 2)), [toldClash()]), null);
  assert.equal(updateCandidate(recovered, [toldClash({ at: NOW })]), null);
  assert.equal(updateCandidate(recovered, [toldClash({ final: true })]), null);
  assert.equal(updateCandidate(recovered, []), null);
  // Matched by its subject though every link is new; an untold story isn't a candidate.
  const fresh = story("n1", "রেমিট্যান্স বেড়েছে চার মাসে", "business", 5, 2 * 3600_000);
  assert.deepEqual(updateCandidates([fresh, recovered], [toldClash()], { now: NOW }).map((x) => x.story.id), [recovered.id]);
});

test("the picker takes a judged update in its place, credits what is new, and no more than two", () => {
  const since = NOW - 6 * 3600_000;
  const ids = (list: PostChoice[]) => list.map((c) => c.story.id.split("/")[3]);
  const recovered = running("r", RECOVERED);
  const fresh = [story("n1", "রেমিট্যান্স বেড়েছে চার মাসে", "business", 5, 2 * 3600_000), story("n2", "টস জিতে ব্যাটিংয়ে বাংলাদেশ", "sports", 3, 3600_000)];
  const newsItem = recovered.items.find((it) => it.title === RECOVERED[1])!;
  const judged = new Map<string, UpdateVerdict>([[recovered.id, { item: newsItem, what: "তিনজনের মরদেহ উদ্ধার" }]]);
  // Not judged new: left out, as any told story.
  assert.deepEqual(ids(pickBulletin([recovered, ...fresh], { now: NOW, count: 5, since, told: [toldClash()] }).picks), ["n1", "n2"]);
  // Judged another story than the one told (the words matched, the events don't): picked as any untold story, no update.
  const other = pickBulletin([recovered, ...fresh], { now: NOW, count: 5, since, told: [toldClash()], unrelated: new Set([recovered.id]) }).picks;
  assert.ok(ids(other).includes("r") && !other.some((c) => c.followUpOf));
  const { picks } = pickBulletin([recovered, ...fresh], { now: NOW, count: 5, since, told: [toldClash()], updates: judged });
  assert.deepEqual(ids(picks), ["n1", "r", "n2"]);
  const update = picks[1];
  assert.equal(update.item, newsItem);
  assert.equal(update.followUpOf, new Date(TOLD_AT).toISOString());
  assert.equal(update.told, toldClash().script);
  const drafted = draftStory(update);
  assert.deepEqual(drafted.update, { since: new Date(TOLD_AT).toISOString(), told: toldClash().script, what: "তিনজনের মরদেহ উদ্ধার" });
  assert.equal(drafted.headline, RECOVERED[1]);
  assert.equal(bulletinSpec(NOW, [drafted]).stories[0].update, true);
  assert.equal("update" in draftStory(picks[0]), false);
  // A rejected draft's story stays out, whatever the judge says.
  assert.deepEqual(ids(pickBulletin([recovered, ...fresh], { now: NOW, count: 5, since, told: [toldClash({ final: true })], updates: judged }).picks), ["n1", "n2"]);
  // Three updates: two go in, the third waits among the runners-up.
  const others: [NewsItem["category"], string[], string[]][] = [
    ["politics", ["সংসদ অধিবেশন মুলতবি ঘোষণা", "হট্টগোলে সংসদ অধিবেশন মুলতবি", "সংসদের অধিবেশন মুলতবি স্পিকারের", "মুলতবি হলো সংসদ অধিবেশন"], ["স্পিকারের পদত্যাগ দাবিতে বিরোধী দলের ওয়াকআউট", "বিরোধী দলের ওয়াকআউট, স্পিকারের পদত্যাগ দাবি", "স্পিকারের পদত্যাগ চেয়ে বিরোধী দলের ওয়াকআউট"]],
    ["international", ["জর্ডানে হামলায় দুই মার্কিন সেনা নিহত", "জর্ডানে মার্কিন ঘাঁটিতে হামলা, নিহত দুই সেনা", "দুই মার্কিন সেনা নিহত জর্ডানে", "জর্ডানে হামলা: মার্কিন সেনা নিহত"], ["পাল্টা বিমান হামলা চালাল যুক্তরাষ্ট্র", "যুক্তরাষ্ট্রের পাল্টা বিমান হামলা", "পাল্টা বিমান হামলার ঘোষণা যুক্তরাষ্ট্রের"]],
  ];
  const three = [
    { story: recovered, told: toldClash() },
    ...others.map(([c, before, after], i) => {
      const s = runningOf(`u${i}`, before, after, c, 3600_000);
      return { story: s, told: toldClash({ key: s.id, link: s.items[0].link, headline: before[0], short: before[1], script: `${before[2]}।` }) };
    }),
  ];
  const all = new Map(three.map((x) => [x.story.id, { item: x.story.items[x.story.items.length - 1] }]));
  const many = pickBulletin([...three.map((x) => x.story), ...fresh], { now: NOW, count: 5, since, told: three.map((x) => x.told), updates: all });
  assert.equal(many.picks.filter((c) => c.followUpOf).length, MAX_UPDATES);
  assert.equal(many.alternatives.filter((c) => c.followUpOf).length, 1);
});

// ---------- the files: the story's cut, the site's addresses, R2 ----------

test("the story's cut: whole stories while they fit in 60 seconds, the opener and the closer always", () => {
  const scenes = (lengths: number[]): RenderedScene[] => {
    const out: RenderedScene[] = [{ k: "open", s: 0, e: 3.2 }, { k: "run", s: 3.2, e: 8.4 }];
    let t = 8.4;
    lengths.forEach((d, i) => {
      out.push({ k: "story", i, s: t, e: t + d });
      t += d;
    });
    out.push({ k: "close", s: t, e: t + 3.6 });
    return out;
  };
  // 8.4 + 5×9 + 3.6 = 57: all of it.
  assert.equal(storyCutPlan(scenes([9, 9, 9, 9, 9])), null);
  // 8.4 + 5×14 + 3.6 = 82: three stories fit (8.4 + 42 + 3.6 = 54), not four (68).
  const long = scenes([14, 14, 14, 14, 14]);
  const plan = storyCutPlan(long)!;
  assert.deepEqual(plan, [[0, 50.4], [78.4, 82]]);
  assert.equal(storiesKept(long, plan), 3);
  const length = plan.reduce((n, [a, b]) => n + b - a, 0);
  assert.ok(length <= STORY_MAX_SECONDS, String(length));
  // A first story too long for the story keeps the opener and the closer.
  assert.deepEqual(storyCutPlan(scenes([50, 10])), [[0, 8.4], [68.4, 72]]);
  // The YouTube Short: the first story, the headline list, the rest; no opener. One story: nothing to reorder.
  assert.deepEqual(leadFirstPlan(long), [[8.85, 22.4], [3.2, 8.4], [22.4, 82]]);
  assert.equal(leadFirstPlan(scenes([14])), null);
  assert.equal(leadFirstPlan(long.filter((s) => s.k !== "run")), null);
  // One story on its own: its scene and the closer; the last story runs into the closer, so one part.
  assert.deepEqual(clipPlan(long, 1), [[22.85, 36.4], [78.4, 82]]);
  assert.deepEqual(clipPlan(long, 4), [[64.85, 82]]);
  assert.equal(clipPlan(long, 5), null);
});

test("a bulletin's address on the site: the Dhaka date and time", () => {
  assert.equal(bulletinSlug(Date.parse("2026-12-04T15:00:00.000Z")), "2026-12-04-2100");
  assert.equal(bulletinSlug(Date.parse("2026-12-04T19:05:00.000Z")), "2026-12-05-0105");
});

test("R2: a file stored through the S3 API, signed, at its public address", async () => {
  assert.equal(r2FromEnv({}), null);
  const r2 = r2FromEnv({ R2_ACCOUNT_ID: "acc", R2_ACCESS_KEY_ID: "kid", R2_SECRET_ACCESS_KEY: "secret" })!;
  assert.equal(r2.bucket, "bartaboard-media");
  const seen: Request[] = [];
  const fake = (async (req: Request) => {
    seen.push(req);
    return new Response("", { status: 200 });
  }) as unknown as typeof fetch;
  const url = await putObject(r2, "bulletins/b_1-x/video.mp4", new Uint8Array([1, 2, 3]), "video/mp4", fake);
  assert.equal(url, "https://media.bartaboard.com/bulletins/b_1-x/video.mp4");
  assert.equal(seen[0].method, "PUT");
  assert.equal(seen[0].url, "https://acc.r2.cloudflarestorage.com/bartaboard-media/bulletins/b_1-x/video.mp4");
  assert.match(seen[0].headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=kid\/\d{8}\/auto\/s3\/aws4_request/);
  assert.equal(seen[0].headers.get("content-type"), "video/mp4");
  const refuse = (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(putObject(r2, "k", new Uint8Array(1), "image/jpeg", refuse), /R2 answered 403/);
});

test("YouTube: the channel's sign-in, the Short scheduled for its time and labelled, and removed", async () => {
  assert.equal(youtubeFromEnv({ YT_CLIENT_ID: "c" }), null);
  const yt = youtubeFromEnv({ YT_CLIENT_ID: "cid", YT_CLIENT_SECRET: "secret", YT_REFRESH_TOKEN: "refresh" })!;
  const seen: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  const google = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body instanceof URLSearchParams ? init.body.toString() : typeof init?.body === "string" ? init.body : "";
    seen.push({ url, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "acc" }));
    if (url.includes("uploadType=resumable")) return new Response("", { status: 200, headers: { location: "https://upload.example/session1" } });
    if (url === "https://upload.example/session1") return new Response(JSON.stringify({ id: "yt123", status: { uploadStatus: "uploaded" } }));
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const at = Date.parse("2026-12-04T04:00:00.000Z");
  const out = await uploadShort(yt, new Uint8Array(100), { title: "বুলেটিন", description: "খবর", at }, at - 30 * 60_000, google);
  assert.deepEqual(out, { id: "yt123", scheduled: true });
  assert.match(seen[0].body, /grant_type=refresh_token/);
  assert.match(seen[0].body, /refresh_token=refresh/);
  const meta = JSON.parse(seen[1].body);
  assert.equal(seen[1].headers.Authorization, "Bearer acc");
  assert.equal(seen[1].headers["X-Upload-Content-Length"], "100");
  assert.deepEqual(meta.status, { privacyStatus: "private", publishAt: "2026-12-04T04:00:00.000Z", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
  assert.equal(meta.snippet.categoryId, "25");
  assert.equal(meta.snippet.defaultAudioLanguage, "bn");
  assert.equal(seen[2].method, "PUT");
  // Too near its time: public at once.
  const now = await uploadShort(yt, new Uint8Array(10), { title: "t", description: "d", at }, at - 60_000, google);
  assert.equal(now.scheduled, false);
  assert.equal(JSON.parse(seen[4].body).status.privacyStatus, "public");
  await deleteShort(yt, "yt123", google);
  assert.equal(seen[seen.length - 1].method, "DELETE");
  assert.match(seen[seen.length - 1].url, /videos\?id=yt123$/);
  assert.equal(shortLink("yt123"), "https://www.youtube.com/shorts/yt123");
  // The Short's own thumbnail: only once YouTube has processed the video; "pending" when it hasn't in time.
  const thumbCalls: { url: string; method: string; type?: string; size?: number }[] = [];
  let asked = 0;
  const thumbs = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("oauth2.googleapis.com")) return new Response(JSON.stringify({ access_token: "t" }));
    thumbCalls.push({ url: u, method: init?.method ?? "GET", type: (init?.headers as Record<string, string> | undefined)?.["Content-Type"], size: (init?.body as ArrayBuffer | undefined)?.byteLength });
    if (u.includes("/videos?part=status,processingDetails")) return new Response(JSON.stringify({ items: [{ processingDetails: { processingStatus: ++asked >= 3 ? "succeeded" : "processing" } }] }));
    if (u.includes("/thumbnails/set")) return new Response(JSON.stringify({ items: [] }));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const thumbWait = async () => {};
  assert.equal(await thumbnailWhenReady(yt, "yt123", new Uint8Array(7), { tries: 2 }, thumbs, thumbWait), "pending");
  assert.equal(thumbCalls.filter((c) => c.url.includes("/thumbnails/set")).length, 0);
  assert.equal(await thumbnailWhenReady(yt, "yt123", new Uint8Array(7), { tries: 2 }, thumbs, thumbWait), "set");
  const set = thumbCalls.find((c) => c.url.includes("/thumbnails/set"))!;
  assert.match(set.url, /upload\/youtube\/v3\/thumbnails\/set\?videoId=yt123&uploadType=media$/);
  assert.deepEqual([set.method, set.type, set.size], ["POST", "image/jpeg", 7]);
  const no = (async (url: string | URL) => (String(url).includes("oauth2") ? new Response(JSON.stringify({ access_token: "t" })) : new Response(JSON.stringify({ error: { message: "The authenticated user doesn't have permissions to upload and set custom video thumbnails." } }), { status: 403 }))) as typeof fetch;
  await assert.rejects(setShortThumbnail(yt, "yt123", new Uint8Array(7), no), /403 to the thumbnail: The authenticated user/);
  const refused = (async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(uploadShort(yt, new Uint8Array(1), { title: "t", description: "d" }, at, refused), /invalid_grant, Token has been expired/);
  // A connection that breaks off mid-way: YouTube is asked how much arrived and gets the rest, not a stuck half-file.
  const calls: { method: string; headers: Record<string, string>; size: number }[] = [];
  let broke = false;
  const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "acc" }));
    if (url.includes("uploadType=resumable")) return new Response("", { status: 200, headers: { location: "https://upload.example/s2" } });
    calls.push({ method: init?.method ?? "GET", headers, size: init?.body instanceof ArrayBuffer ? init.body.byteLength : 0 });
    if (!broke) {
      broke = true;
      throw new TypeError("fetch failed", { cause: { code: "UND_ERR_SOCKET", message: "other side closed" } });
    }
    if (headers["Content-Range"] === "bytes */100") return new Response(null, { status: 308, headers: { range: "bytes=0-59" } });
    return new Response(JSON.stringify({ id: "yt456", status: { uploadStatus: "uploaded" } }));
  }) as typeof fetch;
  const noWait = async () => {};
  assert.deepEqual(await uploadShort(yt, new Uint8Array(100), { title: "t", description: "d" }, at, flaky, noWait), { id: "yt456", scheduled: false });
  assert.deepEqual(calls.map((c) => [c.headers["Content-Range"] ?? "", c.size]), [["", 100], ["bytes */100", 0], ["bytes 60-99/100", 40]]);
  // One that never gets through says why, rather than leaving a video behind as if it had gone.
  const dead = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "acc" }));
    if (url.includes("uploadType=resumable")) return new Response("", { status: 200, headers: { location: "https://upload.example/s3" } });
    throw new TypeError("fetch failed", { cause: { code: "ECONNRESET", message: "read ECONNRESET" } });
  }) as typeof fetch;
  await assert.rejects(uploadShort(yt, new Uint8Array(10), { title: "t", description: "d" }, at, dead, noWait), /didn't finish after 5 resumes.*ECONNRESET/);
  // The text: the time in the title, under YouTube's limit; the headlines and the page in the description.
  const text = bulletinShortText(at, [draftStory(choice())], "https://bartaboard.com/bulletin/2026-12-04-1000/");
  assert.ok(text.title.length <= TITLE_MAX, String(text.title.length));
  assert.equal(text.title, `${draftStory(choice()).headline} | বার্তাবোর্ড`);
  const longHeadline = { ...draftStory(choice()), headline: "দীর্ঘ শিরোনাম <পরীক্ষা> ".repeat(12) };
  const fitted = bulletinShortText(at, [longHeadline]).title;
  assert.ok(fitted.length <= TITLE_MAX && fitted.endsWith("… | বার্তাবোর্ড") && !/[<>]/.test(fitted), fitted);
  // A story told at length: its script and four or five points; a reply without them isn't usable.
  {
    const long = parseLong('Here: {"script":"এক। দুই। তিন।","title":"আদেশ","points":["ক","খ","গ","ঘ","ঙ","চ"]}')!;
    assert.equal(long.script, "এক। দুই। তিন।");
    assert.equal(long.title, "আদেশ");
    assert.equal(long.points.length, 5);
    assert.equal(parseLong('{"script":"এক।","points":["ক","খ"]}'), null);
    assert.equal(parseLong('{"points":["ক","খ","গ"]}'), null);
    assert.equal(parseLong("no json"), null);
    assert.equal(parseLong('{"script":"এক।","points":["ক","খ","গ"]}')!.title, "মূল তথ্য");
  }
  // A Short's thumbnail: the bulletin's own says its time and first headline, a story's its section and headline.
  {
    const two = [draftStory(choice()), { ...draftStory(choice()), headline: "দ্বিতীয় খবর" }];
    const own = thumbnailCard(at, two, null)!;
    assert.equal(own.chip, `বুলেটিন · ${bulletinSpec(at, two).slotLabel}`);
    assert.equal(own.headline, two[0].headline);
    assert.equal(own.look, bulletinSpec(at, two).look);
    const second = thumbnailCard(at, two, 1)!;
    assert.equal(second.headline, "দ্বিতীয় খবর");
    assert.equal(second.chip, bulletinSpec(at, two).stories[1].section);
    assert.equal(thumbnailCard(at, two, 5), null);
    assert.equal(thumbnailCard(at, [], null), null);
  }
  // The closer's spoken line reaches the renderer only when there is a clip of it.
  assert.equal(bulletinSpec(at, [draftStory(choice())], { closeAudio: "close.mp3" }).closeAudio, "close.mp3");
  assert.equal("closeAudio" in bulletinSpec(at, [draftStory(choice())]), false);
  assert.match(bulletinShortText(at, []).title, /^বার্তাবোর্ড বুলেটিন · সকাল ১০টা · ৪ ডিসেম্বর$/);
  assert.match(text.description, /^বার্তাবোর্ড বুলেটিন · .*সকাল ১০টা/);
  assert.ok(text.description.includes(draftStory(choice()).headline));
  assert.ok(text.description.includes("https://bartaboard.com/bulletin/2026-12-04-1000/"));
  assert.match(text.description, /AI দিয়ে তৈরি/);
});

// ---------- the script writer and the voice, against stand-in services ----------

const ARTICLE = `<html><body><nav><p>মেনু মেনু মেনু মেনু মেনু মেনু মেনু মেনু মেনু মেনু মেনু</p></nav><article>
<p>চলতি অর্থবছরের প্রথম চার মাসে দেশে ১ হাজার ১৪৬ কোটি ডলারের প্রবাসী আয় এসেছে বলে জানিয়েছে বাংলাদেশ ব্যাংক।</p>
<p>এর মধ্যে সবচেয়ে বেশি রেমিট্যান্স এসেছে সৌদি আরব থেকে। কেন্দ্রীয় ব্যাংকের হালনাগাদ প্রতিবেদনে এই তথ্য উঠে এসেছে।</p>
<p>গত বছরের একই সময়ের তুলনায় প্রবাসী আয় বেড়েছে বলেও প্রতিবেদনে উল্লেখ করা হয়েছে, যা অর্থনীতির জন্য স্বস্তির খবর।</p>
</article><footer><p>কপিরাইট ২০২৬ সর্বস্বত্ব সংরক্ষিত সর্বস্বত্ব সংরক্ষিত সর্বস্বত্ব সংরক্ষিত</p></footer></body></html>`;

const GOOD = {
  script: "চার মাসে দেশে এসেছে ১ হাজার ১৪৬ কোটি ডলারের প্রবাসী আয়। সবচেয়ে বেশি এসেছে সৌদি আরব থেকে।",
  short: "চার মাসে ১,১৪৬ কোটি ডলার রেমিট্যান্স",
  visual: { type: "number", label: "চার মাসে প্রবাসী আয়", value: 1146, unit: "কোটি ডলার", chips: ["শীর্ষে সৌদি আরব"] },
};

/** A fetch that serves the article and answers the Claude API with `reply`; `seen` collects the API calls. */
function services(reply: unknown, seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [], article = ARTICLE): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://api.anthropic.com/")) {
      seen.push({ url, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({ content: [{ type: "text", text: typeof reply === "string" ? reply : JSON.stringify(reply) }] }), { status: 200 });
    }
    return new Response(article, { status: 200 });
  }) as typeof fetch;
}

async function scripts() {
  await test("the article's own text, without menus and footers", () => {
    const text = articleText(ARTICLE);
    assert.ok(text.includes("১ হাজার ১৪৬ কোটি ডলারের"));
    assert.ok(!text.includes("মেনু"));
    assert.ok(!text.includes("কপিরাইট"));
  });

  await test("figures are read the same in Bangla and Latin digits", () => {
    assert.deepEqual(figures("১,১৪৬ কোটি ও 50,000 টাকা, ২০৩৪ সালে ৩.৫ শতাংশ"), ["1146", "50000", "2034", "3.5"]);
  });

  await test("figures written with হাজার or লাখ are the numbers they mean", () => {
    assert.deepEqual(scaled("১ হাজার ১৪৬ কোটি ডলার").values, ["1146"]);
    assert.deepEqual(scaled("৫০ হাজার টাকা পর্যন্ত").values, ["50000"]);
    assert.deepEqual(scaled("দেড় লাখ নয়, ২ লাখ ৫০ হাজার").values, ["200000", "50000"]);
    assert.deepEqual(figures(scaled("২০৩৪ সালে ৫০ হাজার").rest), ["2034"]);
  });

  await test("numbers written as words count as the article's", () => {
    assert.deepEqual(spelled("স্বাস্থ্যমন্ত্রীর হার্টে দুটি রিং পরানো হয়েছে, তিনজন চিকিৎসক ছিলেন").sort(), ["2", "3"]);
    // নয় alone is "not"; চারদিক is no four.
    assert.deepEqual(spelled("এটা ঠিক নয়, চারদিকে ভিড়"), []);
    assert.deepEqual(spelled("নয়টি দল"), ["9"]);
    const rings = "স্বাস্থ্যমন্ত্রীর হার্টে দুটি রিং পরানো সম্পন্ন হয়েছে বলে হাসপাতাল সূত্র জানিয়েছে।";
    assert.deepEqual(unsupportedFigures({ script: "স্বাস্থ্যমন্ত্রীর হার্টে ২টি রিং পরানো হয়েছে।", visual: { type: "number", label: "রিং", value: 2, unit: "টি" } }, rings, ""), []);
    assert.deepEqual(unsupportedFigures({ script: "হার্টে ৩টি রিং পরানো হয়েছে।", visual: { type: "points", items: ["রিং", "হার্ট"] } }, rings, ""), ["3"]);
  });

  await test("a reply becomes a draft only when it is the JSON asked for", () => {
    assert.deepEqual(parseDraft(`Here you go:\n${JSON.stringify(GOOD)}`), GOOD);
    assert.equal(parseDraft("দুঃখিত, পারছি না"), null);
    assert.equal(parseDraft(JSON.stringify({ ...GOOD, visual: { type: "chart" } })), null);
    assert.equal(parseDraft(JSON.stringify({ ...GOOD, script: "" })), null);
    assert.equal(visualOf({ type: "points", items: ["একটাই"] }), null);
    assert.deepEqual(visualOf({ type: "versus", title: "টেস্ট", a: { name: "বাংলাদেশ", code: "ban" }, b: { name: "দক্ষিণ আফ্রিকা", code: "SA" }, facts: [{ k: "টস", v: "বাংলাদেশ" }] }), {
      type: "versus",
      title: "টেস্ট",
      a: { name: "বাংলাদেশ", code: "BAN" },
      b: { name: "দক্ষিণ আফ্রিকা", code: "SA" },
      facts: [{ k: "টস", v: "বাংলাদেশ" }],
    });
  });

  await test("a figure the article doesn't have is caught", () => {
    const article = articleText(ARTICLE);
    assert.deepEqual(unsupportedFigures({ script: GOOD.script, visual: GOOD.visual as never }, article, ""), []);
    assert.deepEqual(unsupportedFigures({ script: "পাঁচ মাসে ১ হাজার ২০০ কোটি ডলার।", visual: { type: "points", items: ["২০২৫ সালে", "সৌদি আরব"] } }, article, ""), ["1200", "2025"]);
  });

  const story = draftStory(choice());

  await test("a script is written from the article, through the Claude API", async () => {
    const seen: Parameters<typeof services>[1] = [];
    const r = await writeScript(story, { apiKey: "test-key", fetchImpl: services(GOOD, seen) });
    assert.equal(r.written, true);
    assert.deepEqual(r.warnings, []);
    assert.equal(r.story.script, GOOD.script);
    assert.equal(r.story.short, GOOD.short);
    assert.equal(r.story.visual.type, "number");
    assert.equal(r.story.headline, story.headline);
    assert.equal(r.story.source, story.source);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers["x-api-key"], "test-key");
    assert.equal(seen[0].headers["anthropic-version"], "2026-10-21");
    assert.equal("anthropic-workspace-id" in seen[0].headers, false);
    const messages = seen[0].body.messages as { content: string }[];
    assert.ok(messages[0].content.includes("১ হাজার ১৪৬ কোটি ডলারের"));
    assert.ok(messages[0].content.includes(story.headline));
  });

  await test("Claude judges whether a told story has news since, from the headlines against what was said", async () => {
    const c = updateCandidate(running("r", RECOVERED), [toldClash()])!;
    const seen: Parameters<typeof services>[1] = [];
    const yes = await judgeUpdate(c, { apiKey: "k", fetchImpl: services({ new: true, pick: 2, what: "তিনজনের মরদেহ উদ্ধার" }, seen) });
    assert.ok(yes);
    assert.equal(yes.what, "তিনজনের মরদেহ উদ্ধার");
    assert.equal(yes.item, c.fresh[1]);
    const asked = (seen[0].body.messages as { content: string }[])[0].content;
    assert.ok(asked.includes(toldClash().script!));
    for (const t of RECOVERED) assert.ok(asked.includes(t));
    assert.match(String(seen[0].body.system), /not the same facts in other words/);
    assert.equal(await judgeUpdate(c, { apiKey: "k", fetchImpl: services({ new: false, pick: 0, what: "" }) }), null);
    assert.equal(await judgeUpdate(c, { apiKey: "k", fetchImpl: services("I think so") }), null);
    // A pick out of range: the newest report.
    assert.equal((await judgeUpdate(c, { apiKey: "k", fetchImpl: services({ new: true, pick: 40, what: "" }) }))?.item, c.fresh[0]);
    // The words matched, the events don't: another story, not an update.
    assert.equal((await judgeUpdate(c, { apiKey: "k", fetchImpl: services({ same: false }) }))?.different, true);
    assert.match(String(seen[0].body.system), /different event/);
  });

  await test("the Page's follow-ups are ruled on once, by the story and its reports since", async () => {
    const seen: Parameters<typeof services>[1] = [];
    const c = { id: "s1", earlier: ["সংঘর্ষে দুইজন নিহত"], since: [{ key: "k2", title: "সংঘর্ষে আহত আরও ১০", source: "ক" }, { key: "k1", title: "নিখোঁজ তিনজনের মরদেহ উদ্ধার", source: "খ" }] };
    assert.equal(followUpJudge({}), null, "no key, no judge");
    const judge = followUpJudge({ ANTHROPIC_API_KEY: "k" }, undefined, services({ same: true, new: true, pick: 2, what: "তিনজনের মরদেহ উদ্ধার" }, seen))!;
    const lines: string[] = [];
    await ruleOnPicks(judge, () => [c], (x) => x, (l) => lines.push(l));
    assert.equal(judge.options.rulings.get("s1"), "new");
    assert.equal(judge.options.updates.get("s1"), "k1", "the report of the news");
    assert.match(lines[0], /update \(তিনজনের মরদেহ উদ্ধার\)/);
    const asked = (seen[0].body.messages as { content: string }[])[0].content;
    assert.ok(asked.includes("সংঘর্ষে দুইজন নিহত") && asked.includes("নিখোঁজ তিনজনের মরদেহ উদ্ধার"));
    await judge.rule([c]);
    assert.equal(seen.length, 1, "asked once");
    // The same news again, and another story altogether.
    const none = followUpJudge({ ANTHROPIC_API_KEY: "k" }, undefined, services({ same: true, new: false, pick: 0, what: "" }))!;
    await none.rule([c]);
    assert.equal(none.options.rulings.get("s1"), "none");
    const other = followUpJudge({ ANTHROPIC_API_KEY: "k" }, undefined, services({ same: false }))!;
    await other.rule([c]);
    assert.equal(other.options.rulings.get("s1"), "different");
    // Nothing left of what was posted to read against: not ruled on, and the pick isn't made again and again.
    const blind = followUpJudge({ ANTHROPIC_API_KEY: "k" }, undefined, services({ same: true, new: true, pick: 1, what: "" }))!;
    await ruleOnPicks(blind, () => [{ ...c, earlier: [] }], (x) => x, () => {});
    assert.equal(blind.options.rulings.size, 0);
  });

  await test("a story whose script can't be written gives way to the next runner-up whose can", async () => {
    const st = (key: string, headline: string, section: BulletinStory["section"]): BulletinStory => {
      const s = boardStory(key, headline, section);
      return draftStory({ story: s, item: s.lead, outlets: s.outlets });
    };
    const picks = [st("p1", "পদ্মা সেতুতে টোল আদায়ে রেকর্ড", "national"), st("p2", "রিজার্ভ বেড়ে ৩০ বিলিয়ন ডলার", "business"), st("p3", "সিরিজ জিতল বাংলাদেশ", "sports")];
    const spare = [st("a1", "পদ্মা সেতুতে টোলের রেকর্ড আদায়", "national"), st("a2", "বাজেটে শিক্ষায় বরাদ্দ বাড়ছে", "business"), st("a3", "মেট্রোরেলের নতুন সময়সূচি", "national"), st("a4", "চট্টগ্রাম বন্দরে কনটেইনার জট", "national")];
    const unwritable = new Set(["p2", "a2"]);
    const asked: string[] = [];
    const write = async (story: BulletinStory) => {
      asked.push(story.key.split("/")[3]);
      return unwritable.has(story.key.split("/")[3]) ? { story, written: false, warnings: ["No article could be read."] } : { story: { ...story, script: `লেখা: ${story.headline}।` }, written: true, warnings: [] };
    };
    const made = await writeScripts(picks, spare, write);
    const ids = (list: BulletinStory[]) => list.map((s) => s.key.split("/")[3]);
    // p2 has no script: a1 is p1's story again, a2 can't be written either, a3 takes its place.
    assert.deepEqual(ids(made.stories), ["p1", "a3", "p3"]);
    assert.deepEqual(asked, ["p1", "p2", "a2", "a3", "p3"]);
    assert.ok(made.stories.every((s) => s.script.startsWith("লেখা")));
    assert.deepEqual(ids(made.alternatives), ["a1", "a2", "a4", "p2"], "the story that gave way can be put back by hand");
    assert.match(made.notes.join(" "), /Story 2 is a runner-up/);
    // No runner-up whose script can be written: the headline stays, and the notes say so.
    const none = await writeScripts(picks, [spare[1]], write);
    assert.deepEqual(ids(none.stories), ["p1", "p2", "p3"]);
    assert.match(none.notes.join(" "), /Story 2 is its headline only/);
    // A runner-up that would be a third from its section isn't taken.
    const full = await writeScripts([picks[0], st("p4", "ঢাকায় যানজট নিরসনে নতুন পরিকল্পনা", "national"), picks[1]], [spare[2]], write);
    assert.deepEqual(ids(full.stories), ["p1", "p4", "p2"]);
  });

  await test("an update's script is asked for what is new since the earlier bulletin", async () => {
    const seen: Parameters<typeof services>[1] = [];
    await writeScript({ ...story, update: { since: "2026-11-15T04:00:00.000Z", told: "আগের বুলেটিনের কথা।", what: "নতুন ঘটনা" } }, { apiKey: "k", fetchImpl: services(GOOD, seen) });
    const messages = seen[0].body.messages as { content: string }[];
    assert.match(messages[0].content, /earlier bulletin today, which said: «আগের বুলেটিনের কথা।»\. What is new since: নতুন ঘটনা\./);
    assert.ok(!(seen.length && (await writeScript(story, { apiKey: "k", fetchImpl: services(GOOD, seen) })) && (seen[1].body.messages as { content: string }[])[0].content.includes("earlier bulletin")));
  });

  await test("the story is kept as it was when the script can't be trusted", async () => {
    const madeUp = { ...GOOD, script: "চার মাসে এসেছে ২ হাজার কোটি ডলার। শীর্ষে সৌদি আরব।" };
    const a = await writeScript(story, { apiKey: "k", fetchImpl: services(madeUp) });
    assert.equal(a.written, false);
    assert.equal(a.story, story);
    assert.match(a.warnings[0], /figures the article doesn't/);
    const b = await writeScript(story, { apiKey: "k", fetchImpl: services("not json") });
    assert.equal(b.written, false);
    const c = await writeScript(story, { apiKey: "k", fetchImpl: services(GOOD, [], "<html><body><p>ছোট</p></body></html>") });
    assert.equal(c.written, false);
    assert.match(c.warnings[0], /No article could be read .*no article text on its page/);
    const refused = (async (input: RequestInfo | URL) =>
      String(input).startsWith("https://api.anthropic.com/") ? new Response(JSON.stringify({ error: { message: "credit balance is too low" } }), { status: 400 }) : new Response(ARTICLE)) as typeof fetch;
    const d = await writeScript(story, { apiKey: "k", fetchImpl: refused });
    assert.equal(d.written, false);
    assert.match(d.warnings[0], /400: credit balance is too low/);
  });

  await test("an article that can't be read: another outlet's report is used, and credited", async () => {
    const seen: Parameters<typeof services>[1] = [];
    const asked: string[] = [];
    const base = services(GOOD, seen);
    const picky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://api.anthropic.com/")) asked.push(url);
      if (url === "https://example.com/prothomalo") return new Response("blocked", { status: 403 });
      if (url === "https://example.com/jugantor") return new Response("<html><body><div id='app'></div></body></html>");
      return base(input, init);
    }) as typeof fetch;
    const r = await writeScript(story, { apiKey: "k", fetchImpl: picky });
    assert.equal(r.written, true);
    assert.deepEqual(asked, ["https://example.com/prothomalo", "https://example.com/jugantor", "https://example.com/kalerkantho"]);
    assert.equal(r.story.sourceId, "kalerkantho");
    assert.equal(r.story.link, "https://example.com/kalerkantho");
    assert.notEqual(r.story.source, story.source);
    assert.equal(r.story.more, story.more);
    assert.equal(r.story.script, GOOD.script);
    assert.deepEqual(r.story.reports?.map((x) => x.sourceId), ["prothomalo", "jugantor"]);
    assert.match(r.warnings[0], /credited to it .*403.*no article text/);
    // The page asks for pages as the board's own fetch does.
    const none = (async () => new Response("no", { status: 403 })) as typeof fetch;
    const lost = await writeScript(story, { apiKey: "k", fetchImpl: none });
    assert.equal(lost.written, false);
    assert.equal(lost.story, story);
  });

  await test("a page drawn by a script: the article from its structured data", () => {
    const body = "চলতি অর্থবছরের প্রথম চার মাসে দেশে ১ হাজার ১৪৬ কোটি ডলারের প্রবাসী আয় এসেছে বলে জানিয়েছে বাংলাদেশ ব্যাংক। ".repeat(3);
    const page = `<html><head><script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "NewsArticle", articleBody: `<p>${body}</p>` }] })}</script></head><body><div id="root"></div></body></html>`;
    assert.equal(articleText(page), body.trim());
    assert.equal(articleText("<html><head><script type='application/ld+json'>{broken</script></head><body></body></html>"), "");
  });

  await test("a script that runs long is sent back once to be cut", async () => {
    const long = { ...GOOD, script: `${"চার মাসে দেশে এসেছে ১ হাজার ১৪৬ কোটি ডলারের প্রবাসী আয় ".repeat(4)}।` };
    assert.ok(long.script.trim().split(/\s+/).length > SCRIPT_WORDS);
    const bodies: Record<string, unknown>[] = [];
    const twice = (second: unknown) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).startsWith("https://api.anthropic.com/")) return new Response(ARTICLE);
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(bodies.length % 2 ? long : second) }] }));
      }) as typeof fetch;
    const cut = await writeScript(story, { apiKey: "k", fetchImpl: twice(GOOD) });
    assert.equal(cut.written, true);
    assert.equal(cut.story.script, GOOD.script);
    assert.deepEqual(cut.warnings, []);
    assert.equal(bodies.length, 2);
    const turns = bodies[1].messages as { role: string; content: string }[];
    assert.deepEqual(turns.map((m) => m.role), ["user", "assistant", "user"]);
    assert.match(turns[2].content, /at most 28 words/);
    // The cut invents a figure, or is no shorter: the long one stays, and the report says it is long.
    const kept = await writeScript(story, { apiKey: "k", fetchImpl: twice({ ...GOOD, script: "এসেছে ৯৯৯ কোটি ডলার।" }) });
    assert.equal(kept.written, true);
    assert.equal(kept.story.script, long.script.replace(/\s+/g, " ").trim());
    assert.match(kept.warnings[0], /script is long/);
  });

  await test("each word's time from the voice's character times", () => {
    const characters = [..."ক খ  গঘ"];
    const starts = characters.map((_, i) => i * 0.1);
    const ends = characters.map((_, i) => i * 0.1 + 0.1);
    assert.deepEqual(wordTimes({ characters, character_start_times_seconds: starts, character_end_times_seconds: ends }), [
      [0, 0.1],
      [0.2, 0.3],
      [0.5, 0.7],
    ]);
  });

  await test("the voice: the clip and its word times, or none when they don't match the text", async () => {
    const text = "ক খ";
    const alignment = { characters: [...text], character_start_times_seconds: [0, 0.1, 0.2], character_end_times_seconds: [0.1, 0.2, 0.4] };
    const calls: { url: string; key: string; body: Record<string, unknown> }[] = [];
    const eleven = (a: unknown) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/v1/voices")) return new Response(JSON.stringify({ voices: [{ voice_id: "v0", name: "Roger" }, { voice_id: "v1", name: "Subhajit - Grounded Bengali Storyteller" }] }));
        calls.push({ url, key: (init?.headers as Record<string, string>)["xi-api-key"], body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(JSON.stringify({ audio_base64: btoa("mp3!"), alignment: a }));
      }) as typeof fetch;
    assert.equal(await findVoice("k", "Subhajit", eleven(alignment)), "v1");
    assert.equal(await findVoice("k", "Nobody", eleven(alignment)), null);
    const spoken = await speak(text, { apiKey: "k", voiceId: "v1", fetchImpl: eleven(alignment) });
    assert.deepEqual([...spoken.audio], [..."mp3!"].map((c) => c.charCodeAt(0)));
    assert.deepEqual(spoken.words, [
      [0, 0.1],
      [0.2, 0.4],
    ]);
    assert.equal(spoken.duration, 0.4);
    assert.ok(calls[0].url.includes("/v1/text-to-speech/v1/with-timestamps"));
    assert.equal(calls[0].key, "k");
    assert.equal(calls[0].body.model_id, "eleven_v4");
    const off = await speak("ক খ গ", { apiKey: "k", voiceId: "v1", fetchImpl: eleven(alignment) });
    assert.deepEqual(off.words, []);
    const denied = (async () => new Response(JSON.stringify({ detail: { message: "quota exceeded" } }), { status: 401 })) as typeof fetch;
    await assert.rejects(speak(text, { apiKey: "k", voiceId: "v1", fetchImpl: denied }), /401: quota exceeded/);
    // The allowance: what is left, and a warning only once it runs low.
    const sub = (async () => new Response(JSON.stringify({ character_count: 38_000, character_limit: 41_847, next_character_count_reset_unix: 1_800_016_070 }))) as typeof fetch;
    const credits = await voiceCredits("k", sub);
    assert.deepEqual(credits, { left: 3847, limit: 41_847, renews: 1_800_016_070_000 });
    const warning = lowCreditsWarning(credits, 870)!;
    assert.match(warning, /3,847 left of 41,847, enough for about 11 more bulletins like this one\. The allowance renews on 2027-01-15\./);
    assert.equal(lowCreditsWarning({ left: 5000, limit: 30_000, renews: null }, 870), null);
    assert.match(lowCreditsWarning({ left: 300, limit: 30_000, renews: null }, 870)!, /about 0 more bulletins like this one\. When/);
    await assert.rejects(voiceCredits("k", denied), /subscription answered 401/);
  });
}

// ---------- Facebook, against a stand-in Graph API ----------

interface GraphCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  params: Record<string, string>;
  bytes: number;
}

/** Replaces fetch with a Graph API that takes Reels and Page videos; `calls` collects what it was asked. */
function fakeGraph(calls: GraphCall[], state: Record<string, unknown> = { video_status: "ready", publishing_phase: { status: "completed", publish_status: "published" } }) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body;
    const params: Record<string, string> = {};
    let bytes = 0;
    if (body instanceof URLSearchParams) body.forEach((v, k) => (params[k] = v));
    else if (body instanceof FormData) body.forEach((v, k) => (typeof v === "string" ? (params[k] = v) : (bytes = v.size)));
    else if (body instanceof ArrayBuffer) bytes = body.byteLength;
    new URL(url).searchParams.forEach((v, k) => (params[k] = v));
    calls.push({ url: url.split("?")[0], method, headers: (init?.headers ?? {}) as Record<string, string>, params, bytes });
    const json = (o: unknown) => new Response(JSON.stringify(o));
    if (url.includes("rupload.facebook.com")) return json({ success: true });
    if (url.includes("graph-video.facebook.com")) return json({ id: "vid_long" });
    if (url.includes("/video_reels")) return json(params.upload_phase === "start" ? { video_id: "vid_1", upload_url: "https://rupload.facebook.com/video-upload/v23.0/vid_1" } : { success: true });
    if (url.includes("/video_stories")) return json(params.upload_phase === "start" ? { video_id: "story_v", upload_url: "https://rupload.facebook.com/video-upload/v23.0/story_v" } : { success: true, post_id: "PAGE_story1" });
    if (params.fields === "instagram_business_account{id,username}") return json({ instagram_business_account: { id: "IG1", username: "bartaboard" } });
    if (url.endsWith("/IG1/media")) return json({ id: "cont_1" });
    if (url.endsWith("/IG1/media_publish")) return json({ id: "igm_1" });
    if (params.fields === "status_code,status") return json({ status_code: String(state.ig ?? "FINISHED") });
    if (params.fields === "permalink") return json({ permalink: "https://www.instagram.com/reel/abc/" });
    if (url.split("?")[0].endsWith("/video_insights")) {
      if (state.insights === "denied") return new Response(JSON.stringify({ error: { message: "(#10) Requires read_insights permission", code: 10 } }), { status: 400 });
      if (params.metric.startsWith("blue_reels")) return json({ data: [{ name: "blue_reels_play_count", values: [{ value: 1240 }] }, { name: "post_impressions_unique", values: [{ value: 990 }] }, { name: "post_video_avg_time_watched", values: [{ value: 23456 }] }] });
      return json({ data: [{ name: "total_video_views", values: [{ value: 50 }] }] });
    }
    if (url.split("?")[0].endsWith("/igm_1/insights")) return json({ data: [{ name: "views", values: [{ value: 310 }] }, { name: "reach", values: [{ value: 280 }] }, { name: "ig_reels_avg_watch_time", values: [{ value: 9100 }] }] });
    if (method === "DELETE") return json({ success: true });
    if (params.fields === "access_token") return json({ access_token: "page-token" });
    if (params.fields === "permalink_url") return json({ permalink_url: "/reel/999/" });
    if (params.fields === "status,published") return json({ status: state });
    return json({});
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

async function facebook() {
  const access = { token: "system-token", pageId: "PAGE" };
  const video = new Uint8Array(2048);
  const at = Date.parse("2026-11-16T10:00:00.000Z");

  await test("a bulletin goes on the Page as a Reel, scheduled for its time", async () => {
    const calls: GraphCall[] = [];
    const undo = fakeGraph(calls);
    try {
      const out = await publishVideo(access, video, { description: "বুলেটিন", title: "শিরোনাম", at, seconds: 72, aiMade: true }, at - 20 * 60_000);
      assert.deepEqual(out, { videoId: "vid_1", kind: "reel", scheduled: true });
      const [start, upload, finish] = calls.filter((c) => c.method === "POST");
      assert.ok(start.url.endsWith("/PAGE/video_reels"));
      assert.equal(start.params.upload_phase, "start");
      assert.equal(start.params.access_token, "page-token");
      assert.equal(upload.url, "https://rupload.facebook.com/video-upload/v23.0/vid_1");
      assert.equal(upload.headers.Authorization, "OAuth page-token");
      assert.equal(upload.headers.file_size, "2048");
      assert.equal(upload.headers.offset, "0");
      assert.equal(upload.bytes, 2048);
      assert.equal(finish.params.upload_phase, "finish");
      assert.equal(finish.params.video_id, "vid_1");
      assert.equal(finish.params.video_state, "SCHEDULED");
      assert.equal(finish.params.scheduled_publish_time, String(at / 1000));
      assert.equal(finish.params.description, "বুলেটিন");
      assert.equal(finish.params.is_ai_generated, "true");
    } finally {
      undo();
    }
  });

  await test("too near its time to schedule, it goes out at once; too long for a Reel, it is a Page video", async () => {
    const calls: GraphCall[] = [];
    const undo = fakeGraph(calls);
    try {
      const soon = await publishVideo(access, video, { description: "x", at, seconds: 60 }, at - 5 * 60_000);
      assert.equal(soon.scheduled, false);
      const finish = calls.filter((c) => c.params.upload_phase === "finish")[0];
      assert.equal(finish.params.video_state, "PUBLISHED");
      assert.equal("scheduled_publish_time" in finish.params, false);
      assert.equal("is_ai_generated" in finish.params, false);
      calls.length = 0;
      const long = await publishVideo(access, video, { description: "লম্বা", at, seconds: REEL_MAX_SECONDS + 5 }, at - 20 * 60_000);
      assert.deepEqual(long, { videoId: "vid_long", kind: "video", scheduled: true });
      const upload = calls.find((c) => c.url.includes("graph-video.facebook.com"))!;
      assert.ok(upload.url.endsWith("/PAGE/videos"));
      assert.equal(upload.params.published, "false");
      assert.equal(upload.params.scheduled_publish_time, String(at / 1000));
      assert.equal(upload.bytes, 2048);
      assert.equal(calls.some((c) => c.url.includes("video_reels")), false);
    } finally {
      undo();
    }
  });

  await test("where a video stands on Facebook, and its address", async () => {
    const calls: GraphCall[] = [];
    let undo = fakeGraph(calls);
    try {
      assert.deepEqual(await videoState(access, "vid_1"), { state: "out" });
      assert.equal(await videoLink(access, "vid_1"), "https://www.facebook.com/reel/999/");
    } finally {
      undo();
    }
    undo = fakeGraph(calls, { video_status: "ready", publishing_phase: { status: "not_started", publish_status: "scheduled" } });
    try {
      assert.deepEqual(await videoState(access, "vid_1"), { state: "waiting", detail: "scheduled" });
    } finally {
      undo();
    }
    undo = fakeGraph(calls, { video_status: "error", processing_phase: { status: "error", error: { message: "bad file" } } });
    try {
      assert.deepEqual(await videoState(access, "vid_1"), { state: "failed", detail: "bad file" });
    } finally {
      undo();
    }
  });

  await test("the cover is sent as the video's thumbnail, and a refusal is not an error", async () => {
    const calls: GraphCall[] = [];
    const undo = fakeGraph(calls);
    try {
      assert.deepEqual(await setThumbnail(access, "vid_1", new Uint8Array(512), 1, 0), { ok: true });
      const sent = calls.find((c) => c.url.endsWith("/vid_1/thumbnails"))!;
      assert.equal(sent.method, "POST");
      assert.equal(sent.params.is_preferred, "true");
      assert.equal(sent.params.access_token, "page-token");
      assert.equal(sent.bytes, 512);
    } finally {
      undo();
    }
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("/thumbnails")) asked++;
      return new Response(JSON.stringify(String(input).includes("/thumbnails") ? { error: { message: "video is not ready", code: 100 } } : { access_token: "page-token" }), { status: String(input).includes("/thumbnails") ? 400 : 200 });
    }) as typeof fetch;
    try {
      const refused = await setThumbnail(access, "vid_1", new Uint8Array(8), 3, 0);
      assert.equal(refused.ok, false);
      assert.match(refused.why ?? "", /400 \(code 100\): video is not ready/);
      assert.equal(asked, 3);
    } finally {
      globalThis.fetch = real;
    }
  });

  await test("the story: Facebook fetches the cut from its address, then it is published", async () => {
    const calls: GraphCall[] = [];
    const undo = fakeGraph(calls);
    try {
      const out = await publishStory(access, "https://media.bartaboard.com/bulletins/b_1/story.mp4", { aiMade: true, waitMs: 0 });
      assert.deepEqual(out, { postId: "PAGE_story1", videoId: "story_v" });
      const posts = calls.filter((c) => c.method === "POST");
      assert.ok(posts[0].url.endsWith("/PAGE/video_stories"));
      assert.equal(posts[0].params.upload_phase, "start");
      assert.equal(posts[1].headers.file_url, "https://media.bartaboard.com/bulletins/b_1/story.mp4");
      assert.equal(posts[1].headers.Authorization, "OAuth page-token");
      assert.equal(posts[2].params.upload_phase, "finish");
      assert.equal(posts[2].params.video_id, "story_v");
      assert.equal(posts[2].params.is_ai_generated, "true");
    } finally {
      undo();
    }
  });

  await test("the Instagram Reel: a container from the video's address, then published when it is ready", async () => {
    const calls: GraphCall[] = [];
    const ig: Record<string, unknown> = { ig: "IN_PROGRESS" };
    const undo = fakeGraph(calls, ig);
    try {
      const id = await prepareReel(access, { videoUrl: "https://media.bartaboard.com/b/video.mp4", caption: "বুলেটিন", coverUrl: "https://media.bartaboard.com/b/cover.jpg" });
      assert.equal(id, "cont_1");
      const made = calls.find((c) => c.url.endsWith("/IG1/media"))!;
      assert.equal(made.params.media_type, "REELS");
      assert.equal(made.params.video_url, "https://media.bartaboard.com/b/video.mp4");
      assert.equal(made.params.cover_url, "https://media.bartaboard.com/b/cover.jpg");
      assert.equal(made.params.share_to_feed, "true");
      assert.deepEqual(await containerState(access, id), { state: "processing", detail: "IN_PROGRESS" });
      ig.ig = "FINISHED";
      assert.deepEqual(await containerState(access, id), { state: "ready" });
      ig.ig = "EXPIRED";
      assert.equal((await containerState(access, id)).state, "failed");
      assert.deepEqual(await publishReel(access, id), { id: "igm_1", permalink: "https://www.instagram.com/reel/abc/" });
      assert.equal(calls.find((c) => c.url.endsWith("/IG1/media_publish"))!.params.creation_id, "cont_1");
    } finally {
      undo();
    }
  });

  await test("the numbers: the Reel's plays, reach and watch time; Instagram's views; a missing permission said plainly", async () => {
    const calls: GraphCall[] = [];
    const state: Record<string, unknown> = {};
    const undo = fakeGraph(calls, state);
    try {
      assert.deepEqual(await reelNumbers(access, "vid_1"), { plays: 1240, reach: 990, avgWatchS: 23.5 });
      assert.equal(calls.find((c) => c.url.endsWith("/vid_1/video_insights"))!.params.access_token, "page-token");
      assert.deepEqual(await instagramNumbers(access, "igm_1"), { views: 310, reach: 280, avgWatchS: 9.1 });
      state.insights = "denied";
      await assert.rejects(reelNumbers(access, "vid_1"), /read_insights/);
    } finally {
      undo();
    }
  });

  await test("the post's text", () => {
    const text = bulletinCaption(Date.parse("2026-11-15T10:00:00.000Z"), [
      { short: "চার মাসে ১,১৪৬ কোটি ডলার রেমিট্যান্স", headline: "x" },
      { short: "", headline: "টস জিতে ব্যাটিংয়ে বাংলাদেশ" },
    ]);
    assert.equal(text.split("\n")[0], "বার্তাবোর্ড বুলেটিন · বিকেল ৪টা · ১৫ নভেম্বর");
    assert.ok(text.includes("১. চার মাসে ১,১৪৬ কোটি ডলার রেমিট্যান্স\n২. টস জিতে ব্যাটিংয়ে বাংলাদেশ"));
    assert.ok(text.includes("bartaboard.com"));
  });
}

// ---------- the table and the store, on SQLite ----------

async function table() {
  let sqlite: Sqlite;
  try {
    sqlite = (await import("node:sqlite" as string)) as Sqlite;
  } catch {
    console.log("skip  the bulletins table and store (node:sqlite needs Node 22.5 or later)");
    return;
  }
  const file = new sqlite.DatabaseSync(":memory:");
  const dir = path.join(__dirname, "../migrations");
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) file.exec(readFileSync(path.join(dir, name), "utf8"));
  const db: Db = {
    all: async <T>(sql: string, p: SqlValue[] = []) => file.prepare(sql).all(...p) as T[],
    first: async <T>(sql: string, p: SqlValue[] = []) => (file.prepare(sql).get(...p) as T | undefined) ?? null,
    run: async (sql: string, p: SqlValue[] = []) => ({ changes: Number(file.prepare(sql).run(...p).changes) }),
  };
  const slot = "2026-11-15T10:00:00.000Z";
  const stories = [draftStory(choice())];
  const now = Date.parse("2026-11-15T09:00:00.000Z");

  await test("one live bulletin per time of the table", async () => {
    const a = await insertBulletin(db, { kind: "slot", status: "draft", slot, scheduledAt: slot, stories });
    assert.ok(a);
    assert.equal(await insertBulletin(db, { kind: "slot", status: "draft", slot, scheduledAt: slot, stories }), null);
    assert.equal((await bulletinForSlot(db, slot))?.id, a.id);
    assert.deepEqual(a.stories, stories);
    assert.equal(a.version, 1);
    await rejectBulletin(db, a.id, a.version, "panel:test");
    assert.equal(await bulletinForSlot(db, slot), null);
    assert.ok(await insertBulletin(db, { kind: "slot", status: "draft", slot, scheduledAt: slot, stories }));
  });

  await test("only known kinds and states", () => {
    const insert = file.prepare("INSERT INTO bulletins (id, kind, status, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
    assert.throws(() => insert.run("x", "breaking", "draft", slot, slot, slot), /CHECK/);
    assert.throws(() => insert.run("y", "manual", "queued", slot, slot, slot), /CHECK/);
  });

  await test("a bulletin made by hand, for now or for any time ahead", async () => {
    const soon = await createBulletin(db, { stories }, "panel:test", now);
    assert.equal(soon.kind, "manual");
    assert.equal(soon.slot, null);
    assert.equal(soon.status, "draft");
    assert.equal(soon.scheduledAt, new Date(now).toISOString());
    assert.equal(soon.createdBy, "panel:test");
    // Two for the same minute, and one right on a time of the table: none of them collides.
    const again = await createBulletin(db, { stories, at: slot }, "panel:test", now);
    const third = await createBulletin(db, { stories, at: slot }, "panel:test", now);
    assert.notEqual(again.id, third.id);
    await assert.rejects(createBulletin(db, { stories, at: "2026-11-15T08:00:00.000Z" }, "panel:test", now), BulletinError);
    await assert.rejects(createBulletin(db, { stories: [] }, "panel:test", now), BulletinError);
    await assert.rejects(createBulletin(db, { stories: Array.from({ length: 7 }, () => stories[0]) }, "panel:test", now), BulletinError);
  });

  await test("states: what can follow what", () => {
    assert.ok(canMoveBulletin("draft", "approved"));
    assert.ok(canMoveBulletin("approved", "rendering"));
    assert.ok(canMoveBulletin("rendering", "ready"));
    assert.ok(canMoveBulletin("ready", "posting"));
    assert.ok(canMoveBulletin("failed", "rendering"));
    assert.ok(!canMoveBulletin("draft", "rendering"));
    assert.ok(!canMoveBulletin("posted", "draft"));
    assert.ok(!canMoveBulletin("ready", "draft"));
  });

  await test("edits: until the lock for the table's, any time for one made by hand, and never against an old version", async () => {
    const b = (await bulletinForSlot(db, slot))!;
    const lock = 30;
    assert.equal(bulletinEditable(b, lock, Date.parse("2026-11-15T09:29:00.000Z")), true);
    assert.equal(bulletinEditable(b, lock, Date.parse("2026-11-15T09:30:00.000Z")), false);
    const changed = [{ ...stories[0], script: "নতুন স্ক্রিপ্ট।" }];
    const edited = await editBulletin(db, b.id, b.version, { stories: changed }, "panel:test", lock, now);
    assert.equal(edited.stories[0].script, "নতুন স্ক্রিপ্ট।");
    assert.equal(edited.edited, true);
    assert.equal(edited.locked, true);
    assert.equal(edited.version, b.version + 1);
    await assert.rejects(editBulletin(db, b.id, b.version, { caption: "x" }, "panel:test", lock, now), StaleBulletin);
    await assert.rejects(editBulletin(db, b.id, edited.version, { caption: "x" }, "panel:test", lock, Date.parse("2026-11-15T09:45:00.000Z")), /closed/);
    await assert.rejects(editBulletin(db, b.id, edited.version, { at: "2026-11-15T12:00:00.000Z" }, "panel:test", lock, now), /keeps its time/);
    await assert.rejects(editBulletin(db, b.id, edited.version, { stories: [{ ...stories[0], script: "" }] }, "panel:test", lock, now), /no script/);
    const manual = await createBulletin(db, { stories, at: "2026-11-15T09:10:00.000Z" }, "panel:test", now);
    // Past its own lock, and still its maker's to change and to move.
    const moved = await editBulletin(db, manual.id, manual.version, { at: "2026-11-15T13:20:00.000Z", note: "দুপুরে" }, "panel:test", lock, Date.parse("2026-11-15T09:05:00.000Z"));
    assert.equal(moved.scheduledAt, "2026-11-15T13:20:00.000Z");
    assert.equal(moved.note, "দুপুরে");
  });

  await test("approve, edit again, skip, reopen", async () => {
    const b = (await bulletinForSlot(db, slot))!;
    const approved = await approveBulletin(db, b.id, b.version, "telegram");
    assert.equal(approved.status, "approved");
    assert.equal(approved.decidedBy, "telegram");
    // A changed script has not been signed off: back to a draft.
    const edited = await editBulletin(db, b.id, approved.version, { stories: [{ ...stories[0], script: "আরেকটি স্ক্রিপ্ট।" }] }, "panel:test", 30, now);
    assert.equal(edited.status, "draft");
    assert.equal(edited.decidedBy, null);
    // A caption alone leaves the approval standing.
    const again = await approveBulletin(db, b.id, edited.version, "panel:test");
    const captioned = await editBulletin(db, b.id, again.version, { caption: "আজকের খবর" }, "panel:test", 30, now);
    assert.equal(captioned.status, "approved");
    const skipped = await skipBulletin(db, b.id, captioned.version, "panel:test");
    assert.equal(skipped.status, "skipped");
    await assert.rejects(updateBulletin(db, b.id, skipped.version, { status: "posting" }, "run"), BulletinError);
    const reopened = await reopenBulletin(db, b.id, skipped.version, "panel:test");
    assert.equal(reopened.status, "draft");
    const rows = file.prepare("SELECT action FROM audit WHERE post_id = ? ORDER BY id").all(b.id) as { action: string }[];
    assert.deepEqual(
      rows.map((r) => r.action).slice(-6),
      ["bulletin.approve", "bulletin.edit", "bulletin.approve", "bulletin.edit", "bulletin.skip", "bulletin.reopen"],
    );
  });

  await test("what a run does with a bulletin: wait, skip, make, give up", async () => {
    const at = "2026-11-15T10:00:00.000Z";
    const t = (iso: string) => Date.parse(iso);
    const b = (status: string, kind = "slot", updatedAt = at) => ({ status, kind, scheduledAt: at, updatedAt }) as Parameters<typeof bulletinStep>[0];
    // The table's: a draft waits until the lock (09:30); approved, it is made at the lock.
    assert.equal(bulletinStep(b("draft"), 30, t("2026-11-15T09:29:00Z")), "wait");
    // Untouched at the lock: it goes out as it stands, unless the setting asks for sign-off.
    assert.equal(bulletinStep(b("draft"), 30, t("2026-11-15T09:30:00Z")), "make");
    assert.equal(bulletinStep(b("draft"), 30, t("2026-11-15T09:30:00Z"), "manual"), "skip");
    assert.equal(bulletinStep(b("draft"), 30, t("2026-11-15T09:29:00Z"), "manual"), "wait");
    assert.equal(bulletinStep(b("rejected"), 30, t("2026-11-15T09:40:00Z")), "wait");
    assert.equal(bulletinStep(b("skipped"), 30, t("2026-11-15T09:40:00Z")), "wait");
    assert.equal(bulletinStep(b("approved"), 30, t("2026-11-15T09:29:00Z")), "wait");
    assert.equal(bulletinStep(b("approved"), 30, t("2026-11-15T09:32:00Z")), "make");
    // Made by hand: a draft waits for its maker; approved for now, it is made at once; for later, half an hour before.
    assert.equal(bulletinStep(b("draft", "manual"), 30, t("2026-11-15T11:00:00Z")), "wait");
    assert.equal(bulletinStep(b("draft", "manual"), 30, t(at) + MANUAL_STALE_MS + 1), "skip");
    assert.equal(bulletinStep(b("approved", "manual"), 30, t("2026-11-15T10:01:00Z")), "make");
    assert.equal(bulletinStep(b("approved", "manual"), 30, t("2026-11-15T08:00:00Z")), "wait");
    // A making that never finished.
    assert.equal(bulletinStep(b("rendering", "slot", "2026-11-15T09:32:00.000Z"), 30, t("2026-11-15T09:40:00Z")), "wait");
    assert.equal(bulletinStep(b("rendering", "slot", "2026-11-15T09:32:00.000Z"), 30, t("2026-11-15T09:32:00Z") + RENDER_LIMIT_MS + 1), "stuck");
    assert.equal(bulletinStep(b("posted"), 30, t("2026-11-15T12:00:00Z")), "wait");
    // A run GitHub kept waiting for fifty minutes (16 Nov 2026) is still only waiting, not lost.
    assert.equal(bulletinStep(b("rendering", "slot", "2026-11-15T09:32:00.000Z"), 30, t("2026-11-15T10:22:00Z")), "wait");
    assert.ok(RENDER_LIMIT_MS >= 60 * 60_000);
  });

  await test("a run that starts late: the table's bulletin is still made for 45 minutes, one made by hand always", () => {
    const at = "2026-11-15T15:00:00.000Z";
    const slot = { kind: "slot" as const, scheduledAt: at };
    assert.equal(stillWorthMaking(slot, Date.parse("2026-11-15T15:22:00Z")), true);
    assert.equal(stillWorthMaking(slot, Date.parse(at) + LATE_MS), true);
    assert.equal(stillWorthMaking(slot, Date.parse(at) + LATE_MS + 1), false);
    assert.equal(stillWorthMaking({ kind: "manual", scheduledAt: at }, Date.parse("2026-11-15T19:00:00Z")), true);
  });

  await test("the review message and its buttons", async () => {
    const made = (await insertBulletin(db, { kind: "slot", status: "draft", slot: "2026-11-16T10:00:00.000Z", scheduledAt: "2026-11-16T10:00:00.000Z", stories, note: "Story 1 is its headline only." }))!;
    const o = { lockMinutes: 30, trial: true, now: Date.parse("2026-11-16T09:10:00.000Z") };
    const text = bulletinReviewText(made, o);
    assert.match(text, /^🎬 Video bulletin · বিকেল ৪টা \(16:00\) · trial\n📝 Draft\. It goes out at 16:00 by itself unless you reject or skip it by 15:30/);
    assert.match(bulletinReviewText(made, { ...o, policy: "manual" }), /📝 Draft\. Approve by 15:30 or it is skipped/);
    assert.ok(text.includes(`1. ${stories[0].script}`));
    assert.ok(text.includes("key points"));
    assert.ok(text.endsWith("Notes: Story 1 is its headline only."));
    const data = (rows: { callback_data?: string }[][]) => rows.flat().map((x) => x.callback_data).filter(Boolean);
    assert.deepEqual(data(bulletinButtons(made, o)), [`b-approve:${made.id}`, `b-reject:${made.id}`, `b-skip:${made.id}`]);
    assert.ok(`b-approve:${made.id}`.length <= 64);
    const approved = await approveBulletin(db, made.id, made.version, "telegram");
    assert.match(bulletinReviewText(approved, o), /✅ Approved \(telegram\)\. The video is made at 15:30\./);
    assert.deepEqual(data(bulletinButtons(approved, o)), [`b-reopen:${made.id}`, `b-skip:${made.id}`]);
    const skipped = await skipBulletin(db, made.id, approved.version, "telegram");
    assert.deepEqual(data(bulletinButtons(skipped, o)), [`b-reopen:${made.id}`]);
    // Past the lock there is nothing left to reopen for.
    assert.deepEqual(data(bulletinButtons(skipped, { ...o, now: Date.parse("2026-11-16T09:40:00.000Z") })), []);
    assert.match(bulletinReviewText({ ...skipped, decidedBy: "auto" }, o), /nobody approved it in time/);
    assert.match(bulletinReviewText({ ...skipped, status: "dry" }, o), /nothing was posted/);
    assert.match(bulletinReviewText({ ...made, kind: "manual", slot: null }, o), /by hand · trial\n📝 Draft, made by hand/);
  });

  await test("what the admin page sends becomes stories nothing else needs to doubt", async () => {
    const good = stories[0];
    const sent = { ...good, script: `  ${good.script}  `, audio: "/etc/passwd", words: [[0, 1]], section: "nonsense", more: 500, extra: true };
    const [s] = storiesOf([sent]);
    assert.equal(s.script, good.script);
    assert.equal(s.section, "other");
    assert.equal(s.more, 99);
    assert.equal("audio" in s, false);
    assert.equal("words" in s, false);
    assert.equal("extra" in s, false);
    assert.deepEqual(s.visual, good.visual);
    assert.deepEqual(s.reports, good.reports);
    assert.throws(() => storiesOf("x"), ActionError);
    assert.throws(() => storiesOf([{ ...good, visual: { type: "chart" } }]), /graphic/);
    assert.throws(() => storiesOf([{ ...good, link: "javascript:alert(1)" }]), /link/);
    assert.throws(() => storiesOf(Array.from({ length: 7 }, () => good)), /6 stories/);
    // A bulletin's own refusals become the API's answers.
    await assert.rejects(guard(() => createBulletin(db, { stories: [] }, "panel:test", now)), (e: unknown) => e instanceof ActionError && e.status === 400);
    const b = await createBulletin(db, { stories }, "panel:test", now);
    await approveBulletin(db, b.id, b.version, "panel:test");
    await assert.rejects(guard(() => approveBulletin(db, b.id, b.version, "panel:test")), (e: unknown) => e instanceof ActionError && e.status === 409);
  });

  await test("a bulletin made by hand whose scripts the run writes: not approvable until they are in", async () => {
    const b = await createBulletin(db, { stories, write: true }, "panel:test", now);
    assert.equal(b.locked, false);
    assert.equal(b.edited, false);
    await assert.rejects(approveBulletin(db, b.id, b.version, "panel:test"), /still being written/);
    // The run writes them and locks it.
    const written = await updateBulletin(db, b.id, b.version, { stories: [{ ...stories[0], script: "লেখা স্ক্রিপ্ট।" }], locked: true }, "run", "bulletin.scripts");
    assert.equal(written.status, "draft");
    const approved = await approveBulletin(db, b.id, written.version, "panel:test");
    assert.equal(approved.status, "approved");
    assert.equal(approved.stories[0].script, "লেখা স্ক্রিপ্ট।");
    assert.equal(bulletinStep(approved, 30, now + 60_000), "make");
  });

  await test("a bulletin scheduled on Facebook can be stopped: taken off the Page, then skipped", async () => {
    const env = { FB_PAGE_TOKEN: "t", FB_PAGE_ID: "PAGE" };
    const b = await createBulletin(db, { stories }, "panel:test", now);
    const approved = await approveBulletin(db, b.id, b.version, "panel:test");
    await assert.rejects(stopBulletin(db, env, b.id, approved.version, "telegram"), /nothing on Facebook to take off/);
    const rendering = await updateBulletin(db, b.id, approved.version, { status: "rendering" }, "run");
    const ready = await updateBulletin(db, b.id, rendering.version, { status: "ready", fbPostId: "vid_1" }, "run");
    assert.deepEqual(bulletinButtons(ready, { lockMinutes: 30, trial: false, now }).flat().map((x) => x.callback_data).filter(Boolean), [`b-stop:${b.id}`]);
    assert.match(bulletinReviewText(ready, { lockMinutes: 30, trial: false, now }), /on Facebook, scheduled for/);
    await assert.rejects(stopBulletin(db, {}, b.id, ready.version, "telegram"), /isn't set up here/);
    const calls: GraphCall[] = [];
    const undo = fakeGraph(calls);
    try {
      const stopped = await stopBulletin(db, env, b.id, ready.version, "telegram");
      assert.equal(stopped.status, "skipped");
      assert.equal(stopped.note, "Stopped before it went out.");
      const removed = calls.find((c) => c.method === "DELETE")!;
      assert.ok(removed.url.endsWith("/vid_1"));
    } finally {
      undo();
    }
    // Once it is out it can still be taken down, at any time.
    const c = await createBulletin(db, { stories }, "panel:test", now);
    const a2 = await approveBulletin(db, c.id, c.version, "panel:test");
    const r2 = await updateBulletin(db, c.id, a2.version, { status: "rendering" }, "run");
    const ready2 = await updateBulletin(db, c.id, r2.version, { status: "ready", fbPostId: "vid_2" }, "run");
    const posted = await updateBulletin(db, c.id, ready2.version, { status: "posted", permalink: "https://www.facebook.com/reel/1/" }, "run");
    assert.match(bulletinReviewText(posted, { lockMinutes: 30, trial: false, now }), /🟢 Posted: https:\/\/www\.facebook\.com\/reel\/1\/\nIt can be taken down at any time\./);
    assert.deepEqual(bulletinButtons(posted, { lockMinutes: 30, trial: false, now: now + 9 * 3600_000 }).flat().map((x) => x.callback_data).filter(Boolean), [`b-stop:${c.id}`]);
    const calls2: GraphCall[] = [];
    const undo2 = fakeGraph(calls2);
    try {
      const down = await stopBulletin(db, env, c.id, posted.version, "telegram");
      assert.equal(down.status, "skipped");
      assert.equal(down.note, "Taken down from the Page after it went out.");
      assert.equal(down.permalink, null);
      assert.ok(calls2.find((x) => x.method === "DELETE")!.url.endsWith("/vid_2"));
      assert.match(bulletinReviewText(down, { lockMinutes: 30, trial: false, now }), /⏭ Taken down from the Page/);
      await assert.rejects(stopBulletin(db, env, c.id, down.version, "telegram"), /nothing on Facebook to take off/);
    } finally {
      undo2();
    }
  });

  await test("the run's steps: rendering, ready, posted", async () => {
    const b = await createBulletin(db, { stories }, "panel:test", now);
    const approved = await approveBulletin(db, b.id, b.version, "panel:test");
    const rendering = await updateBulletin(db, b.id, approved.version, { status: "rendering" }, "run");
    const ready = await updateBulletin(db, b.id, rendering.version, { status: "ready", duration: 59.3 }, "run");
    assert.equal(ready.duration, 59.3);
    assert.equal(bulletinEditable(ready, 30, now), false);
    const posting = await updateBulletin(db, b.id, ready.version, { status: "posting" }, "run");
    const posted = await updateBulletin(db, b.id, posting.version, { status: "posted", fbPostId: "123_456", permalink: "https://fb.example/reel/1", postedAt: "2026-11-15T09:20:00.000Z" }, "run");
    assert.equal((await getBulletin(db, b.id))?.fbPostId, "123_456");
    assert.equal(posted.status, "posted");
    const listed = await listBulletins(db, { statuses: ["posted"] });
    assert.ok(listed.some((x) => x.id === b.id));
    assert.ok(listed.every((x) => x.status === "posted"));
  });

  await test("the other destinations: which are on, and what is due when", async () => {
    assert.deepEqual(channelSwitches({}), { story: true, instagram: true, youtube: false });
    assert.deepEqual(channelSwitches({ BULLETIN_STORY: "off", BULLETIN_YOUTUBE: "on" }), { story: false, instagram: true, youtube: true });
    const at = Date.parse("2026-11-15T10:00:00.000Z");
    const b = { ...(await createBulletin(db, { stories }, "panel:test", now)), scheduledAt: new Date(at).toISOString(), status: "ready" as const, channels: { story: { state: "waiting" as const }, instagram: { state: "posted" as const } } };
    assert.equal(channelStep(b, "story", at - 60_000), "wait");
    assert.equal(channelStep(b, "story", at), "post");
    assert.equal(channelStep({ ...b, status: "posted" }, "story", at + 10 * 60_000), "post");
    assert.equal(channelStep(b, "story", at + CHANNEL_LATE_MS + 1), "late");
    assert.equal(channelStep({ ...b, status: "skipped" }, "story", at), "stop");
    assert.equal(channelStep({ ...b, status: "rendering" }, "story", at), "wait");
    assert.equal(channelStep(b, "instagram", at), "none");
    assert.equal(channelStep(b, "youtube", at), "none");
    assert.equal(channelLine("story", { state: "failed", error: "x" }), "Facebook story: failed: x");
    // YouTube publishes itself: out once the time has passed; removed with a stopped bulletin.
    const y = { ...b, channels: { youtube: { state: "waiting" as const, id: "yt1" } } };
    assert.equal(youtubeStep(y, at - 1), "none");
    assert.equal(youtubeStep(y, at), "out");
    assert.equal(youtubeStep({ ...y, status: "skipped" }, at), "remove");
    assert.equal(youtubeStep({ ...y, status: "skipped", channels: { youtube: { state: "posted" as const, id: "yt1" } } }, at), "remove");
    assert.equal(youtubeStep({ ...y, channels: { youtube: { state: "off" as const } } }, at), "none");
    assert.equal(channelLine("youtube", undefined), null);
  });

  await test("where a bulletin is: the website, then each other destination, in Telegram's message too", async () => {
    const at = Date.parse("2026-11-15T04:00:00.000Z");
    const media = { video: "v", web: "w", story: "s", cover: "c", duration: 60, storyDuration: 58, storyKeeps: 5, chapters: [] as [number, number][] };
    const b = {
      ...(await createBulletin(db, { stories }, "panel:test", now)),
      scheduledAt: new Date(at).toISOString(),
      status: "posted" as const,
      channels: { media, story: { state: "posted" as const }, instagram: { state: "failed" as const, error: "EXPIRED" }, youtube: { state: "off" as const } },
    };
    const lines = destinationLines(b);
    assert.deepEqual(lines.map((l) => l.label), ["Website", "Facebook story", "Instagram Reel"]);
    assert.equal(lines[0].link, "https://bartaboard.com/bulletin/2026-11-15-1000/");
    assert.equal(lines[2].state, "failed: EXPIRED");
    const text = bulletinReviewText(b, { lockMinutes: 30, trial: false, now: at + 60_000 });
    assert.match(text, /• Website: on the site/);
    assert.match(text, /• Instagram Reel: failed: EXPIRED/);
    // Nothing for a draft yet.
    assert.deepEqual(destinationLines({ ...b, status: "draft", channels: {} }), []);
    // One story on its own: a line per destination it has, with when it goes out (Dhaka).
    const clip = { story: 1, due: new Date(at + CLIP_DELAY_MS).toISOString(), video: "c", duration: 18, facebook: { state: "waiting" as const, id: "f1" }, instagram: { state: "posted" as const, id: "i1" } };
    const withClip = destinationLines({ ...b, channels: { ...b.channels, clip } });
    assert.deepEqual(withClip.slice(-2).map((l) => [l.label, l.state]), [["Story 2 on its own · Facebook Reel", "goes out at 11:30"], ["Story 2 on its own · Instagram Reel", "out"]]);
  });

  await test("one story on its own: which story, where, when, and what a stop does", async () => {
    const at = Date.parse("2026-11-15T12:00:00.000Z"); // 18:00 Dhaka
    // Which story: never the first; of the others the one that suits best, the earlier on a tie.
    const h = (headline: string, section = "national") => ({ headline, section });
    assert.equal(clipStoryIndex([h("ক"), h("খ"), h("গ")]), 1);
    assert.equal(clipStoryIndex([h("ক")]), null);
    assert.equal(clipStoryIndex([h("মতিঝিলে ককটেল বিস্ফোরণ, আটক ৪"), h("একদিনের সফরে চট্টগ্রামে রাষ্ট্রপতি"), h("ঢাকায় ই-রিকশার ভাড়া নির্ধারণ"), h("নতুন ছবি", "entertainment")]), 2);
    assert.equal(clipStoryIndex([h("ক"), h("প্রধানমন্ত্রীর সঙ্গে বৈঠক"), h("নতুন ছবির ঘোষণা", "entertainment")]), 2);
    assert.ok(clipScore(h("বাসে আগুন, নিহত ৪")) > clipScore(h("জিয়া স্মৃতি জাদুঘর পরিদর্শন")));
    // YouTube: a clip after every bulletin, four a day at most; the bulletin itself only from 17:00, or made by hand.
    assert.equal(clipOnYoutube(0), true);
    assert.equal(clipOnYoutube(3), true);
    assert.equal(clipOnYoutube(4), false);
    assert.equal(clipOnYoutube(1, 1), false);
    assert.equal(bulletinOnYoutube(at, "slot"), true); // 18:00 Dhaka
    assert.equal(bulletinOnYoutube(Date.parse("2026-11-15T07:00:00.000Z"), "slot"), false); // 13:00
    assert.equal(bulletinOnYoutube(Date.parse("2026-11-15T02:00:00.000Z"), "manual"), true); // 08:00, by hand
    assert.deepEqual(clipSwitches({}), { on: true, youtubeMax: 4 });
    assert.deepEqual(clipSwitches({ BULLETIN_CLIPS: "off", BULLETIN_CLIP_YOUTUBE: "0" }), { on: false, youtubeMax: 0 });
    assert.deepEqual(clipSwitches({ BULLETIN_CLIP_YOUTUBE: "many" }), { on: true, youtubeMax: 4 });
    const due = at + CLIP_DELAY_MS;
    const clip = { story: 1, due: new Date(due).toISOString(), video: "c", duration: 18, facebook: { state: "waiting" as const, id: "f1" }, instagram: { state: "waiting" as const, id: "i1" }, youtube: { state: "posted" as const, id: "y1" } };
    const b = { ...(await createBulletin(db, { stories }, "panel:test", now)), scheduledAt: new Date(at).toISOString(), status: "posted" as const, channels: { clip } };
    assert.equal(clipStep(b, "facebook", due - 1), "wait");
    assert.equal(clipStep(b, "facebook", due), "due");
    assert.equal(clipStep(b, "instagram", due + CHANNEL_LATE_MS + 1), "late");
    assert.equal(clipStep(b, "facebook", due + CHANNEL_LATE_MS + 1), "due");
    assert.equal(clipStep(b, "youtube", due), "none");
    assert.equal(clipStep({ ...b, status: "rendering" as const }, "facebook", due), "wait");
    assert.equal(clipStep({ ...b, channels: {} }, "facebook", due), "none");
    // The bulletin stopped or taken down: what waits never goes, what is out comes off where it can.
    const stopped = { ...b, status: "skipped" as const };
    assert.equal(clipStep(stopped, "facebook", due - 1), "stop");
    assert.equal(clipStep(stopped, "youtube", due), "stop");
    assert.equal(clipStep({ ...stopped, channels: { clip: { ...clip, instagram: { state: "posted" as const, id: "i1" } } } }, "instagram", due), "none");
    assert.equal(clipStep({ ...stopped, channels: { clip: { ...clip, facebook: { state: "stopped" as const, id: "f1" } } } }, "facebook", due), "none");
    // Its text: the headline leads, the outlet is credited, the voice is named as AI's.
    const story = { ...draftStory(choice()), more: 3 };
    const text = clipText(story, "https://bartaboard.com/bulletin/2026-11-15-1800/");
    assert.ok(text.caption.startsWith(story.headline));
    assert.match(text.caption, /সূত্র: .+ ও আরও ৩টি সংবাদমাধ্যম/);
    assert.equal(text.title, `${story.headline} | বার্তাবোর্ড`);
    assert.match(text.description, /AI দিয়ে তৈরি/);
    assert.ok(text.description.includes("/bulletin/2026-11-15-1800/"));
  });

  await test("a bulletin's numbers: when they are due, a snapshot of each destination, and each time of day summed up", async () => {
    const day = 86_400_000;
    const at = Date.parse("2026-11-15T04:00:00.000Z");
    const b = { ...(await createBulletin(db, { stories }, "panel:test", now)), scheduledAt: new Date(at).toISOString(), status: "posted" as const, fbPostId: "vid_1", channels: {} };
    assert.equal(statsDue(b, at + day - 1), null);
    assert.equal(statsDue(b, at + day), "d1");
    assert.equal(statsDue({ ...b, channels: { stats: { d1: { at: "x" } } } }, at + 2 * day), null);
    assert.equal(statsDue({ ...b, channels: { stats: { d1: { at: "x" } } } }, at + 3 * day), "d3");
    assert.equal(statsDue({ ...b, status: "skipped" }, at + day), null);
    // The website's plays: a count a day, nothing more.
    await db.run("INSERT INTO bulletin_plays (bulletin_id, day, plays) VALUES (?, ?, 1) ON CONFLICT (bulletin_id, day) DO UPDATE SET plays = plays + 1", [b.id, "2026-11-15"]);
    await db.run("INSERT INTO bulletin_plays (bulletin_id, day, plays) VALUES (?, ?, 1) ON CONFLICT (bulletin_id, day) DO UPDATE SET plays = plays + 1", [b.id, "2026-11-15"]);
    await db.run("INSERT INTO bulletin_plays (bulletin_id, day, plays) VALUES (?, ?, 1) ON CONFLICT (bulletin_id, day) DO UPDATE SET plays = plays + 1", [b.id, "2026-11-16"]);
    assert.equal(await webPlays(db, b.id), 3);
    // A snapshot: what can't be read is listed, the rest kept.
    const yt = (async () => new Response(JSON.stringify({ items: [{ statistics: { viewCount: "95" } }] }))) as unknown as typeof fetch;
    const media = { video: "v", web: "w", story: "s", cover: "c", duration: 60, storyDuration: 58, storyKeeps: 5, chapters: [] as [number, number][] };
    const full = { ...b, channels: { media, instagram: { state: "posted" as const, id: "igm_1" }, youtube: { state: "posted" as const, id: "yt1" } } };
    const snap = await takeSnapshot(full, { db, fb: null, youtubeKey: "k", fetchImpl: yt, now: at + day });
    assert.deepEqual(snap.youtube, { views: 95 });
    assert.deepEqual(snap.web, { plays: 3 });
    assert.equal(snap.reel, undefined);
    const noKey = await takeSnapshot(full, { db, fb: null, now: at + day });
    assert.deepEqual(noKey.missing, ["YouTube: YOUTUBE_API_KEY isn't set"]);
    assert.deepEqual(await youtubeNumbers("k", "yt1", yt), { views: 95 });
    // By time of day: averages, the best and the worst; busiest first; those without a day's numbers left out.
    const mk = (id: string, iso: string, reel: number, web: number) => ({ ...b, id, scheduledAt: iso, channels: { stats: { d1: { at: iso, reel: { plays: reel, avgWatchS: 20 }, web: { plays: web } } } } });
    const list = [
      mk("a", "2026-11-15T04:00:00.000Z", 1000, 10),
      mk("b", "2026-11-16T04:00:00.000Z", 600, 10),
      mk("c", "2026-11-15T15:00:00.000Z", 2000, 50),
      { ...b, id: "d", scheduledAt: "2026-11-17T04:00:00.000Z" },
    ];
    const sum = slotSummary(list);
    assert.deepEqual(sum.map((x) => [x.slot, x.count, x.views]), [["21:00", 1, 2050], ["10:00", 2, 810]]);
    assert.equal(sum[1].reel, 800);
    assert.equal(sum[1].watchS, 20);
    assert.deepEqual([sum[1].best?.id, sum[1].worst?.id], ["a", "b"]);
    assert.equal(sum[0].worst, null);
    assert.equal(totalViews(mk("a", "2026-11-15T04:00:00.000Z", 1000, 10).channels.stats.d1), 1010);
    assert.equal(statsLine({ at: "x", reel: { plays: 1240, avgWatchS: 23.5 }, instagram: { views: 310 }, web: { plays: 22 } }), "Reel 1,240 (avg 23.5 s watched) · Instagram 310 · website 22 (1,572 in all)");
    assert.equal(statsLine({ at: "x" }), "no numbers yet");
    // Telegram's message carries them.
    const told = bulletinReviewText({ ...full, channels: { ...full.channels, stats: { d1: { at: "x", reel: { plays: 1240 } } } } }, { lockMinutes: 30, trial: false, now: at + day });
    assert.match(told, /📊 After a day: Reel 1,240/);
  });

  await test("a destination's state is set alone, the others kept", async () => {
    const b = await createBulletin(db, { stories }, "panel:test", now);
    assert.deepEqual(b.channels, {});
    const media = { video: "https://m/v.mp4", web: "https://m/w.mp4", story: "https://m/s.mp4", cover: "https://m/c.jpg", duration: 72.4, storyDuration: 58.1, storyKeeps: 3, chapters: [[8.4, 20.1]] as [number, number][] };
    await setChannel(db, b.id, "media", media);
    const two = await setChannel(db, b.id, "instagram", { state: "waiting", id: "c_1" });
    assert.deepEqual(two.channels.media, media);
    assert.equal(two.channels.instagram?.id, "c_1");
    const three = await setChannel(db, b.id, "media", { ...media, web: "https://m/w2.mp4" });
    assert.equal(three.channels.instagram?.state, "waiting");
    assert.equal(three.channels.media?.web, "https://m/w2.mp4");
  });

  await test("the website's bulletins: out (or past their time on Facebook), files kept, newest first", async () => {
    const at = Date.parse("2026-11-15T04:00:00.000Z"); // 10:00 Dhaka
    const media = { video: "https://m/v.mp4", web: "https://m/w.mp4", story: "https://m/v.mp4", cover: "https://m/c.jpg", duration: 40, storyDuration: 40, storyKeeps: 2, chapters: [[8.4, 18], [18, 30]] as [number, number][] };
    const two = [stories[0], { ...stories[0], headline: "দ্বিতীয় খবর", link: "https://example.com/second" }];
    const base = { ...(await createBulletin(db, { stories }, "panel:test", now)), stories: two, scheduledAt: new Date(at).toISOString() };
    const posted = { ...base, status: "posted" as const, permalink: "https://fb/r/1", channels: { media, instagram: { state: "posted" as const, link: "https://ig/p/1" }, youtube: { state: "waiting" as const } } };
    const site = siteBulletin(posted, at + 60_000)!;
    assert.equal(site.slug, "2026-11-15-1000");
    assert.equal(site.label, "সকাল ১০টা");
    assert.equal(site.look, "morning");
    assert.equal(site.video, media.web);
    assert.deepEqual(site.stories.map((s) => [s.start, s.end]), [[8.4, 18], [18, 30]]);
    assert.equal(site.stories[0].link, stories[0].link);
    assert.equal(site.stories[1].link, "https://example.com/second");
    assert.deepEqual(site.links, { facebook: "https://fb/r/1", instagram: "https://ig/p/1" });
    // Not before its time; not without its files; not stopped, failed or dry.
    assert.equal(siteBulletin(posted, at - 60_000), null);
    assert.equal(siteBulletin({ ...posted, channels: {} }, at + 60_000), null);
    for (const status of ["skipped", "failed", "dry", "rendering"] as const) assert.equal(siteBulletin({ ...posted, status }, at + 60_000), null);
    assert.ok(siteBulletin({ ...posted, status: "ready" }, at + 60_000));
    const later = { ...posted, id: "b_later", scheduledAt: new Date(at + 6 * 3600_000).toISOString() };
    const twin = { ...posted, id: "b_twin_abcd" };
    const file = bulletinsFile([posted, later, twin], at + 7 * 3600_000);
    assert.deepEqual(file.bulletins.map((b) => b.slug), ["2026-11-15-1600", "2026-11-15-1000", "2026-11-15-1000-abcd"]);
  });
}

scripts()
  .then(facebook)
  .then(table)
  .then(() => console.log(`\n${passed} passed`));
