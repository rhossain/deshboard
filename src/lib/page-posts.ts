import { dhakaDay } from "@/components/time";
import { sourceName } from "./bn-names";
import type { Category } from "./categories";
import { localDigits } from "./i18n";
import { shareKey, shortSharePath } from "./share";
import { findStories, itemTime, keywords, type Story } from "./stories";
import type { NewsItem } from "./types";
import { type PostContent, type Slot, slotTimes } from "./slot-table";

export { type PostContent, parseSlots, type Slot, SLOTS, slotTimes } from "./slot-table";

/**
 * Which story the Facebook Page posts next, and when (scripts/post-facebook.ts posts it; docs/facebook-posting.md).
 * Pure: the script hands it the board's headlines, what was posted before, and the time. Videos: page-video-posts.ts.
 *
 * Posts go out at set times of the Dhaka day (SLOTS), each with the most covered story not posted yet that passes
 * the rules below, plus a breaking story between them now and then. Each credits one outlet of the story, the one
 * credited least lately, so the Page carries every paper in turn rather than the same few.
 */

/** Headlines (and videos) in a carousel post. */
export const CAROUSEL_CARDS = 5;
/** A story in a headlines carousel shares it with at most this many from its section. */
const CAROUSEL_PER_SECTION = 2;

/** A slot is acted on in the first runs of this window from its start (the deploy runs every 15 minutes). */
const ACT_WINDOW_MS = 60 * 60_000;
/** Facebook takes a scheduled post from ten minutes ahead; this leaves room for a slow run. */
export const MIN_SCHEDULE_MS = 15 * 60_000;
/** No two posts closer than this. */
export const MIN_GAP_MS = 45 * 60_000;
/** A story is posted only while it is still being reported: its newest headline at most this old... */
const FRESH_MS = 2 * 3600_000;
/** ...and its first at most this old. */
const MAX_AGE_MS = 12 * 3600_000;
/** Outlets needed for a story to be posted: one outlet alone is too often a rumour, a scoop or a slant. */
const MIN_OUTLETS = 3;
/** A story posted is not posted again (as the same headlines, or as a story about the same thing) for this long... */
export const REPEAT_MS = 24 * 3600_000;
/**
 * ...unless it has moved on: from this long after it was posted, it can go out again as a follow-up, marked "আপডেট",
 * linking one of the reports since. Never sooner. Whether it has moved on is a reader's call (follow-up-judge.ts):
 * FOLLOW_UP_OUTLETS more outlets (FOLLOW_UP_CHANNELS channels, for a video) must have reported it since, and the
 * judge must find a new development in their headlines, not the same news again in other words. A story still in the
 * news always has three outlets writing about it; that alone says nothing.
 */
export const FOLLOW_UP_AFTER_MS = 8 * 3600_000;
export const FOLLOW_UP_OUTLETS = 3;
export const FOLLOW_UP_CHANNELS = 2;
/**
 * With no judge to ask (no API key, or it didn't answer), a story comes back only when it is in the news again in a
 * big way: this many outlets (channels) since, as many as make breaking news.
 */
export const FOLLOW_UP_OUTLETS_UNJUDGED = 8;
export const FOLLOW_UP_CHANNELS_UNJUDGED = 4;
/** Follow-ups in one carousel, at most: it is the news since the last one, not a recap. */
export const CAROUSEL_FOLLOW_UPS = 1;
/** What a follow-up's headline is marked with, in the post's text and on its card. */
export const UPDATE_LABEL = "আপডেট: ";
/** A headline or video title as a post shows it: a follow-up's is marked. */
export const shownTitle = (title: string, followUpOf?: string) => (followUpOf ? `${UPDATE_LABEL}${title}` : title);

/**
 * What the judge made of a story that could go out as a follow-up: "new" (a development since: it goes out),
 * "none" (the same news again: it doesn't) or "different" (another story altogether, matched by its words: it goes
 * out as any story not posted yet).
 */
export type FollowUpRuling = "new" | "none" | "different";

/** The rulings a pick is made with, and whether it is made to find what needs one. */
export interface FollowUpOptions {
  /** By story id (a headline story's id, a video story's). Stories without one come back only in a big way. */
  rulings?: Map<string, FollowUpRuling>;
  /** Picking to find what to judge: a story without a ruling is picked as if it had news, to be ruled on. */
  propose?: boolean;
  /** For a story ruled "new": the report of the news (its share key, or video id), credited when it can be. */
  updates?: Map<string, string>;
}

/** How many outlets or channels a follow-up of this story needs, as it has been ruled on (or not). */
export const followUpSources = (id: string, o: FollowUpOptions, judged: number, unjudged: number) =>
  o.rulings?.get(id) === "new" || (o.propose && !o.rulings?.has(id)) ? judged : unjudged;
/** Posts kept in the history: long enough for the repeat rule and the outlet rotation. */
export const HISTORY_MS = 7 * 24 * 3600_000;

/** Breaking news between the slots: this many outlets... */
const BREAKING_OUTLETS = 8;
/** ...within this long of the first headline... */
const BREAKING_WITHIN_MS = 90 * 60_000;
/** ...at most this many times a Dhaka day. */
const BREAKING_PER_DAY = 2;

/** Posts a Dhaka day per section; sections not listed get DEFAULT_CAP. */
const SECTION_CAPS: Partial<Record<Category, number>> = { national: 3, crime: 1, opinion: 0, other: 1 };
const DEFAULT_CAP = 2;
/** A story from the same section as the post before counts this much less, so sections take turns. */
const SAME_SECTION_FACTOR = 0.5;

/**
 * Stories never posted, whoever reports them: graphic violence, sexual violence, suicide (no post can do those with
 * the care they need), and pages that aren't news. Bangla words match inside longer ones (ধর্ষ: ধর্ষণ, ধর্ষণের,
 * ধর্ষক), English ones as whole words. The Page's own review catches the rest (docs/facebook-posting.md).
 */
const SENSITIVE_BN = [
  "ধর্ষ", "যৌন", "শ্লীলতাহানি", "বিবস্ত্র", "আত্মহত্যা", "আত্মহনন", "গলায় ফাঁস", "ঝুলন্ত", "কুপিয়ে", "গলা কেটে",
  "জবাই", "টুকরো টুকরো", "খণ্ডিত", "অ্যাসিড", "রাশিফল", "নামাজের সময়সূচি", "সেহরি ও ইফতার",
];
const SENSITIVE_EN =
  /\b(rape[ds]?|raping|gang-?rape|sexual|molest\w*|suicide|hang(ed|ing) (himself|herself)|hacked to death|behead\w*|acid attack|horoscope)\b/i;

/**
 * Text as it is compared: Unicode writes য়, ড় and ঢ় two ways (one letter, or the letter and a dot), and outlets use
 * both. Normalised, the two are one, so "কুপিয়ে" is found however a headline spells it.
 */
export const comparable = (text: string) => text.normalize("NFC");
const SENSITIVE_BN_WORDS = SENSITIVE_BN.map(comparable);

export function isSensitive(title: string): boolean {
  const text = comparable(title);
  return SENSITIVE_BN_WORDS.some((w) => text.includes(w)) || SENSITIVE_EN.test(text);
}

/** One post the Page made (or planned, or, in a dry run, would have made). */
export interface PostRecord {
  /** "slot": at a set time; "breaking": between them. */
  kind: "slot" | "breaking";
  /** What it was; "news" when missing (posts from before videos were). */
  content?: PostContent;
  /** The slot it was for (ISO), for a slot post. */
  slot?: string;
  /** When it goes out (ISO): now, or the time it is scheduled for. */
  at: string;
  /** The headline or video linked to (a roundup: its heading, and the Videos page). */
  title: string;
  link: string;
  /** The outlet credited, or the channel (a roundup: its first card's). */
  sourceId: string;
  /** A roundup's other cards' channels. */
  alsoCredited?: string[];
  /** The headline's section; "other" for videos. */
  category: Category;
  /**
   * What not to post again: the share keys (see shareKey) of every headline in the story, or the ids of every
   * video in the video story.
   */
  keys: string[];
  /** The story's keywords (subjectWords() of its lead), so another story about the same thing isn't posted either. */
  words: string[];
  /** The keywords of each of the story's titles (titleSubjects); a carousel's, of each card's story's titles. */
  subjects?: string[][];
  /** A follow-up of the story posted then (ISO). */
  followUpOf?: string;
  /** Facebook's id for the post; none in a dry run. */
  id?: string;
  /**
   * Facebook read the link's own preview (its headline and picture), not the site's fallback card. Set when checked;
   * a single post without it is read again on later runs until it is (scripts/post-facebook.ts repairPreviews).
   */
  previewOk?: boolean;
  /** How it was posted: "on" (straight away), "review" (scheduled, to be checked first) or "dry" (not posted). */
  mode: PostingMode;
}

export type PostingMode = "dry" | "review" | "on";

/** What a record was: posts from before videos were all headlines. */
export const contentOf = (p: PostRecord): PostContent => p.content ?? "news";

const DHAKA_OFFSET_MS = 6 * 3600_000;

/**
 * The next post due, if any: a slot whose window has begun and that has no post yet. `lead` is how long before its
 * slot a post is made: in review mode it is scheduled ahead, so there is time to look at it (and delete it) in Meta
 * Business Suite before it goes out. Returns when it should go out (never sooner than MIN_SCHEDULE_MS when scheduled).
 */
export function dueSlot(
  now: number,
  history: PostRecord[],
  slots: Slot[],
  lead: number,
): { slot: number; at: number; content: PostContent } | null {
  for (const { at: slot, content } of slotTimes(now, slots)) {
    const from = slot - lead;
    if (now < from || now >= from + ACT_WINDOW_MS) continue;
    if (history.some((p) => p.slot && Date.parse(p.slot) === slot)) continue;
    const at = lead ? Math.max(slot, now + MIN_SCHEDULE_MS) : now;
    return { slot, at, content };
  }
  return null;
}

/** Whether a post at `at` would come too soon after (or before) another. */
export const tooClose = (history: PostRecord[], at: number) =>
  history.some((p) => Math.abs(Date.parse(p.at) - at) < MIN_GAP_MS);

/** The posts within REPEAT_MS before `at`, whose stories aren't posted again. */
export const recentPosts = (history: PostRecord[], at: number) =>
  history.filter((p) => Date.parse(p.at) > at - REPEAT_MS);

/**
 * Words that say little about what a story is ("ঘিরে", "উপলক্ষে", "যা জানালেন"), left out of its subject on top of
 * keywords()' stopwords: "দুর্গাপূজা ঘিরে X" and "দুর্গাপূজা ঘিরে Y" aren't the same story for sharing them.
 */
const SUBJECT_STOPWORDS = new Set(["ঘির", "উপলক্ষ", "উপলক্ষ্য", "যা", "জানালেন", "বিশেষ", "শুরু", "চলছে", "হলো"]);

/** A title's subject: its keywords, less SUBJECT_STOPWORDS. */
export const subjectWords = (title: string) => keywords(title).filter((w) => !SUBJECT_STOPWORDS.has(w));

/** Titles of a story looked at for its subject, at most. */
const MAX_TITLES = 16;

/**
 * A story's subjects: the keywords of each of its titles (up to MAX_TITLES different ones). Outlets and channels
 * tell one story in many ways ("নিরাপত্তা নিয়ে নেই শঙ্কা…", "দুর্গাপূজায় কোনো নিরাপত্তা শঙ্কা নেই"), and grouping can
 * split it in two: matched by any of its titles, a story isn't posted twice because its two leads read differently.
 */
export function titleSubjects(titles: string[], max = MAX_TITLES): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const title of titles) {
    const words = subjectWords(title);
    const key = [...words].sort().join(" ");
    if (words.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(words);
    if (out.length >= max) break;
  }
  return out;
}

/** Whether any title of one story is about the same thing as any of another's. */
export const sameStory = (a: string[][], b: string[][]) => a.some((x) => b.some((y) => sameSubject(x, y)));

/** A post's subjects, as recorded (records from before titleSubjects have only their lead's words). */
const postSubjects = (p: PostRecord) =>
  [p.words, ...(p.subjects ?? [])].map((w) => w.filter((x) => !SUBJECT_STOPWORDS.has(x))).filter((w) => w.length);

/** Whether a story (its titleSubjects) is the subject of a recent post, or of one of a carousel's cards. */
export const postedSubject = (recent: PostRecord[], subjects: string[][]) =>
  recent.some((p) => sameStory(subjects, postSubjects(p)));

/** What of a story can be posted: its reports to link to, and whether it goes out as a follow-up. */
export interface Postable<T> {
  entries: T[];
  /** When the story was last posted (ISO), if this is a follow-up of it. */
  followUpOf?: string;
  /** A follow-up's reports from before that post: what was known then, for the judge to read the new ones against. */
  earlier?: T[];
}

/**
 * Whether a story can be posted, given the posts of the last REPEAT_MS (`recent`), and with which of its reports
 * (headlines, videos). Not posted lately (none of its reports, nor its subject): all of them. Posted less than
 * FOLLOW_UP_AFTER_MS ago: null. Posted before that: a follow-up, with the reports since then, when `minSources`
 * outlets or channels have reported it since; null when they haven't (no news since).
 */
export function postableEntries<T>(
  recent: PostRecord[],
  at: number,
  entries: T[],
  subjects: string[][],
  { key, time, source, minSources }: { key: (e: T) => string; time: (e: T) => number; source: (e: T) => string; minSources: number },
): Postable<T> | null {
  const keys = new Set(entries.map(key));
  const related = recent.filter((p) => p.keys.some((k) => keys.has(k)) || sameStory(subjects, postSubjects(p)));
  if (!related.length) return { entries };
  const last = Math.max(...related.map((p) => Date.parse(p.at)));
  if (at - last < FOLLOW_UP_AFTER_MS) return null;
  const posted = new Set(related.flatMap((p) => p.keys));
  const since = entries.filter((e) => time(e) > last && !posted.has(key(e)));
  if (new Set(since.map(source)).size < minSources) return null;
  return { entries: since, followUpOf: new Date(last).toISOString(), earlier: entries.filter((e) => !since.includes(e)) };
}

/**
 * A headline story's postableEntries: its headlines, by share key, time and outlet. A story ruled a different one
 * from the post its words matched is postable whole; one ruled to have nothing new isn't.
 */
function postableItems(recent: PostRecord[], at: number, story: Story, o: FollowUpOptions = {}): Postable<NewsItem> | null {
  const ruling = o.rulings?.get(story.id);
  if (ruling === "different") return { entries: story.items };
  const postable = postableEntries(recent, at, story.items, storySubjects(story), {
    key: (it) => shareKey(it.link),
    time: (it) => Date.parse(itemTime(it) ?? "") || 0,
    source: (it) => it.sourceId,
    minSources: followUpSources(story.id, o, FOLLOW_UP_OUTLETS, FOLLOW_UP_OUTLETS_UNJUDGED),
  });
  return postable?.followUpOf && ruling === "none" ? null : postable;
}

/**
 * The history, each post's subjects added to from the feeds now: `titlesOf` gives, for a key (share key, video id),
 * the titles of the whole story it is in now (`storyTitles`). A story keeps growing after it is posted (more
 * outlets, other channels' takes), and those later titles are the ones a second post would be made from: those of
 * them that are about what the post was about. For picking only; the history kept stays as it was.
 */
export function withFeedTitles(history: PostRecord[], titlesOf: (key: string) => string[] | undefined): PostRecord[] {
  return history.map((p) => {
    const titles = [...new Set(p.keys.flatMap((k) => titlesOf(k) ?? []))];
    if (!titles.length) return p;
    // Only the titles that are about what was posted: grouping over two days now and then puts another story's
    // headline in with it (two arrests told in the same stock words), and that one mustn't count as posted too.
    const own = postSubjects(p);
    const added = titleSubjects(titles, Infinity).filter((w) => !own.length || own.some((o) => sameSubject(w, o)));
    return added.length ? { ...p, subjects: [...(p.subjects ?? []), ...added] } : p;
  });
}

/** For withFeedTitles: each key's story's titles, from groups of [key, title] (a story's headlines, or videos). */
export function storyTitles(groups: [string, string][][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const group of groups) {
    const titles = group.map(([, t]) => t);
    for (const [key] of group) out.set(key, [...(out.get(key) ?? []), ...titles]);
  }
  return out;
}

/** When each outlet or channel was last credited (ms), in posts of these kinds. */
export function lastCredited(history: PostRecord[], contents: PostContent[]): Map<string, number> {
  const last = new Map<string, number>();
  for (const p of history) {
    if (!contents.includes(contentOf(p))) continue;
    for (const id of [p.sourceId, ...(p.alsoCredited ?? [])]) last.set(id, Math.max(last.get(id) ?? 0, Date.parse(p.at)));
  }
  return last;
}

/** What to post: the story, and the headline of it to link to. */
export interface PostChoice {
  story: Story;
  item: NewsItem;
  /** Distinct outlets reporting it. */
  outlets: number;
  /** A follow-up of the story posted then (ISO): `item` is one of the reports since. */
  followUpOf?: string;
  /** A follow-up's reports since that post, and those from before it (see Postable). */
  reports?: NewsItem[];
  earlier?: NewsItem[];
}

export interface PickOptions extends FollowUpOptions {
  now: number;
  /** When the post goes out: the gap and per-day rules are counted from there. */
  at: number;
  history: PostRecord[];
  /** Whether the headline has a picture for its link preview (the share index has one). */
  hasPicture: (item: NewsItem) => boolean;
  /** Only a story breaking now (see BREAKING_OUTLETS). */
  breaking?: boolean;
}

/** Stories as the Page sees them: Bangla headlines only (the Page is in Bangla), covered by MIN_OUTLETS or more. */
export function pageStories(items: NewsItem[], now: number): Story[] {
  return findStories(
    items.filter((it) => it.lang === "bn"),
    { minOutlets: MIN_OUTLETS, maxAgeMs: MAX_AGE_MS, now },
  );
}

const firstTime = (story: Story) =>
  story.items.reduce<number>((first, it) => {
    const t = Date.parse(itemTime(it) ?? "");
    return Number.isNaN(t) ? first : Math.min(first, t);
  }, Infinity);

/**
 * Whether two keywords are one word: the same, or one a compound or a longer form of the other ("শঙ্কা" in "আশঙ্কা",
 * "মণ্ডপ" in "পূজামণ্ডপ"). Short words only match exactly: "দল" isn't in "দলীয়", nor "এমপি" in "ডিএমপি" or "ডিসি" in
 * "এনডিসি".
 */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return [...short].length >= 5 && (long.startsWith(short) || long.endsWith(short));
}

/**
 * Words the news is full of: offices, parties, countries and big places, what happens in most crime and politics
 * stories, counts, and the verbs headlines end on. Two stories sharing only these are not one story: "কার্যক্রম নিষিদ্ধ
 * আওয়ামী লীগ" is in every headline about the party, "জন" and "মৃত্যু" in every toll, "সাবেক সংসদ সদস্য" before every
 * former MP's name. Taken from the words in the most stories on the board (two days of it, 10 Dec 2026), less the
 * names of that week's own stories; add to it when a new stock phrase starts joining stories that aren't one.
 */
// prettier-ignore
const COMMON = [
  // Offices and institutions
  "প্রধানমন্ত্রী","রাষ্ট্রপতি","মন্ত্রী","প্রতিমন্ত্রী","স্বরাষ্ট্রমন্ত্রী","উপদেষ্টা","সচিব","সরকারি","পুলিশ","সেনা","সেনাবাহিনী","বাহিনী",
  "বিজিবি","র‍্যাব","ডিএমপি","আদালত","হাইকোর্ট","ট্রাইব্যুনাল","দুদক","ইসি","সিইসি","কমিশন","মন্ত্রণালয়","প্রশাসন","কর্মকর্তা",
  "চেয়ারম্যান","সভাপতি","সম্পাদক","স্পিকার","এমপি","সংসদ","সদস্য","নেতা","নেতাকর্মী","কর্মী","দল","প্রেসিডেন্ট","ভিপি",
  // Parties and the names in the news every day
  "বিএনপি","আওয়ামী","লীগ","জামায়াত","এনসিপি","ছাত্রদল","ছাত্রলীগ","শিবির","যুবদল","কার্যক্রম","নিষিদ্ধ",
  "হাসিনা","শেখ","খালেদা","জিয়া","তারেক","রহমান","ট্রাম্প","ইসলাম","আলম","খান",
  // Countries and places
  "ভারত","ভারতীয়","পাকিস্তান","যুক্তরাষ্ট্র","মার্কিন","চীন","ইরান","ইসরায়েল","সৌদি","আরব","রাশিয়া","জাপান","বাংলাদেশি",
  "রাজধানী","চট্টগ্রাম","সিলেট","খুলনা","রাজশাহী","বরিশাল","রংপুর","ময়মনসিংহ","জেলা","উপজেলা","এলাকা","সীমান্ত",
  "আন্তর্জাতিক","জাতীয়","বিশ্ব","বিশ্ববাজার","সারাদেশ","দেশজুড়ে",
  // Crime, accidents and courts
  "অভিযোগ","গ্রেপ্তার","গ্রেফতার","আটক","মামলা","হত্যা","খুন","নিহত","আহত","মৃত্যু","মরদেহ","লাশ","উদ্ধার","হামলা",
  "সংঘর্ষ","আগুন","গুলি","অভিযান","আসামি","কারাগার","রিমান্ড","কারাদণ্ড","জরিমানা","নিখোঁজ","দুর্ঘটনা","সড়ক","হাসপাতাল",
  // What politics and government do
  "দাবি","আহ্বান","নির্দেশ","নির্দেশনা","সিদ্ধান্ত","বৈঠক","সভা","আলোচনা","বিক্ষোভ","প্রতিবাদ","মানববন্ধন","সমাবেশ","মিছিল",
  "কর্মসূচি","অনুষ্ঠান","অনুষ্ঠিত","উদ্বোধন","পালিত","দিবস","নির্বাচন","ভোট","নিয়োগ","চুক্তি","প্রকল্প","অনুমোদন","হুমকি",
  "হুঁশিয়ারি","সতর্কতা","সতর্ক","জারি","নিরাপত্তা","নিষেধাজ্ঞা","ঘোষণা","যুদ্ধ",
  // Money
  "টাকা","কোটি","লাখ","হাজার","শতাংশ","দাম","ডলার","ব্যাংক","বাজার",
  // People
  "নারী","শিশু","মানুষ","যুবক","তরুণ","তরুণী","কিশোর","শিক্ষার্থী","শিক্ষক","শ্রমিক","কৃষক","পরিবার","বাবা","মা","ভাই",
  "স্ত্রী","সন্তান","একজন","জন",
  // Counts, order and filler
  "দুই","তিন","চার","পাঁচ","ছয়","সাত","আট","দশ","প্রথম","দ্বিতীয়","তৃতীয়","বড়","সাবেক","বিরুদ্ধে","আবারও","এবার","পর্যন্ত",
  "সর্বোচ্চ","সর্বনিম্ন","রেকর্ড","শীর্ষ","দফা","যেসব","কোনো","কত","কীভাবে","যেভাবে","মাস","ঘণ্টা","সকাল","রাত","কাল","সাল","আজকের",
  // The verbs headlines end on
  "পেলেন","পেল","দিল","দিলেন","দিলো","করল","করলেন","করছে","জানাল","জানালেন","ফিরলেন","থাকবে","হলেন","চালু","বন্ধ",
  "প্রকাশ","তৈরি","গঠন","বদল","হার","হাতে","করবেন","দেবে","নেবে","যাচ্ছেন",
  // Schools
  "পরীক্ষা","বিশ্ববিদ্যালয়","কলেজ","স্কুল",
];
/** Months and days: a date in two titles says nothing of what they are about. */
// prettier-ignore
const DATES = [
  "জানুয়ারি","ফেব্রুয়ারি","মার্চ","এপ্রিল","মে","জুন","জুলাই","আগস্ট","সেপ্টেম্বর","অক্টোবর","নভেম্বর","ডিসেম্বর",
  "শনিবার","রবিবার","সোমবার","মঙ্গলবার","বুধবার","বৃহস্পতিবার","শুক্রবার",
];
/** Endings a word is met with: keywords() strips one, and not the same one from each form ("সীমান্তে" → "সীমান্"). */
const ENDINGS = ["", "ে", "ের", "র", "কে", "তে", "য়", "দের", "টি"];
const forms = (words: string[]) => new Set(words.flatMap((w) => ENDINGS.flatMap((e) => keywords(w + e))));
let lists: { common: Set<string>; dates: Set<string> } | undefined;
/** COMMON and DATES as keywords() gives their words in every form, worked out on first use. */
function wordLists() {
  lists ??= { common: forms(COMMON), dates: forms(DATES) };
  return lists;
}

/** A date's parts: a month or day's name, a number up to 31 (a day, an hour, a small count) or a year. */
const isDate = (w: string, dates: Set<string>) => dates.has(w) || (/^\d+$/.test(w) && (Number(w) <= 31 || /^(19|20)\d\d$/.test(w)));

/**
 * Whether two keyword lists are about the same thing: half or more of the shorter one's words are in the other, at
 * least two, and one of them a word of the story's own, not one of the news's common ones (COMMON): a name, a place, a
 * thing. Common words alone make two stories one only when they are the whole of the shorter title, four or more
 * ("পুলিশের সঙ্গে বিএনপি নেতাকর্মীদের সংঘর্ষ, আহত ১০"): a stock phrase and a verb ("কার্যক্রম নিষিদ্ধ আওয়ামী লীগ নেতা …
 * গ্রেপ্তার") is every such arrest. Dates never count.
 */
export function sameSubject(a: string[], b: string[]): boolean {
  const { common, dates } = wordLists();
  const x = a.filter((w) => !isDate(w, dates));
  const y = b.filter((w) => !isDate(w, dates));
  if (x.length < 2 || y.length < 2) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // Each word of the longer list matches once: "মণ্ডপ" and "পূজামণ্ডপ" aren't two words shared with "পূজামণ্ডপ".
  const left = [...long];
  let shared = 0;
  let own = 0;
  for (const w of short) {
    const i = left.findIndex((v) => v === w);
    const j = i >= 0 ? i : left.findIndex((v) => sameWord(w, v));
    if (j < 0) continue;
    if (!common.has(w) || !common.has(left[j])) own++;
    left.splice(j, 1);
    shared++;
  }
  return shared >= 2 && shared / short.length >= 0.5 && (own >= 1 || (shared >= 4 && shared === short.length));
}

/**
 * The daily round: news that comes every day in the same words with the day's numbers ("ঢাকাসহ ৮ জেলায় ১২৬ প্লাটুন বিজিবি
 * মোতায়েন", "ডিএমপির অভিযানে ২৪ ঘণ্টায় গ্রেপ্তার ৫১৮", "হাম উপসর্গে আরও ৫ মৃত্যু", "টিভিতে আজকের খেলা"). Many outlets
 * carry each, so each ranks high, and the repeat rule's one day never catches a thing that comes back a day later.
 * A story is routine when its title, numbers and dates aside, was already told on ROUTINE_DAYS of the ROUTINE_WINDOW
 * days before today: it is left out. It comes back by itself after a few days' rest (told two days in six, not six),
 * and a person can always add it by hand.
 */
export const ROUTINE_DAYS = 2;
export const ROUTINE_WINDOW = 4;
/** Two frames are one when this much of their words (all of them, counted once) is shared... */
const FRAME_SHARE = 0.75;
/** ...and at least this many: a two-word frame is too little to go by. */
const FRAME_WORDS = 3;

/** A title's frame: its subject without its numbers and dates, the part that is the same every day. */
export function frameOf(words: string[]): string[] {
  const { dates } = wordLists();
  return [...new Set(words.filter((w) => !/^\d/.test(w) && !dates.has(w)))];
}

/** Whether two frames are the same title but for a word: a running story's titles change far more from day to day. */
export function sameFrame(a: string[], b: string[]): boolean {
  const shared = a.filter((w) => b.includes(w)).length;
  return shared >= FRAME_WORDS && shared / (a.length + b.length - shared) >= FRAME_SHARE;
}

/** What was told on one Dhaka day ("2026-12-09"): its titles' subjects (titleSubjects, or a PostRecord's). */
export interface ToldDay {
  day: string;
  subjects: string[][];
}

/** Whether a story (its subjects) is the daily round: told on ROUTINE_DAYS of the ROUTINE_WINDOW days before `at`. */
export function isRoutine(subjects: string[][], told: ToldDay[], at: number): boolean {
  const today = dhakaDay(at);
  const from = dhakaDay(at - ROUTINE_WINDOW * 86_400_000);
  const frames = subjects.map(frameOf).filter((f) => f.length >= FRAME_WORDS);
  if (!frames.length) return false;
  const days = new Set<string>();
  for (const t of told) {
    if (t.day >= today || t.day < from || days.has(t.day)) continue;
    if (t.subjects.some((s) => { const f = frameOf(s); return frames.some((x) => sameFrame(x, f)); })) days.add(t.day);
  }
  return days.size >= ROUTINE_DAYS;
}

/** The Page's posts as days of what was told, for isRoutine (the history kept is long enough: HISTORY_MS). */
export const toldDays = (history: PostRecord[]): ToldDay[] =>
  history.map((p) => ({ day: dhakaDay(p.at), subjects: [p.words, ...(p.subjects ?? [])].filter((w) => w.length) }));

/** A headline story's subjects: its lead's title first, then the rest of its headlines'. */
export const storySubjects = (story: Story) => titleSubjects([story.lead.title, ...story.items.map((it) => it.title)]);

/**
 * The next story to post, from `stories` (pageStories), or null when none passes: fresh, not posted in the last day
 * (none of its headlines, nor its subject), nothing sensitive in any of its headlines, not the daily round (isRoutine),
 * its section not over its daily cap, and a headline with a picture to link to. The most covered lately wins (Story.heat), less so when its
 * section had the post before.
 */
export function pickStory(stories: Story[], options: PickOptions): PostChoice | null {
  const { now, at, history, hasPicture, breaking = false } = options;
  const recent = recentPosts(history, at);
  const day = dhakaDay(at);
  // Sections, their caps and their turns are the headlines' alone.
  const news = history.filter((p) => contentOf(p) === "news");
  const today = news.filter((p) => dhakaDay(p.at) === day);
  const perSection = new Map<Category, number>();
  for (const p of today) perSection.set(p.category, (perSection.get(p.category) ?? 0) + 1);
  const last = [...news].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];

  if (tooClose(history, at)) return null;
  if (breaking && today.filter((p) => p.kind === "breaking").length >= BREAKING_PER_DAY) return null;
  const told = toldDays(history);

  let best: { pick: PostChoice; score: number } | null = null;
  for (const story of stories) {
    const outlets = new Set(story.items.map((it) => it.sourceId)).size;
    if (outlets < MIN_OUTLETS) continue;
    const latest = Date.parse(story.latest ?? "");
    if (Number.isNaN(latest) || now - latest > FRESH_MS) continue;
    if (breaking && (outlets < BREAKING_OUTLETS || now - firstTime(story) > BREAKING_WITHIN_MS)) continue;

    const category = storySection(story);
    if ((perSection.get(category) ?? 0) >= (SECTION_CAPS[category] ?? DEFAULT_CAP)) continue;
    if (story.items.some((it) => isSensitive(it.title))) continue;
    if (isRoutine(storySubjects(story), told, at)) continue;
    const postable = postableItems(recent, at, story, options);
    if (!postable) continue;

    const item = creditedItem({ ...story, items: postable.entries }, history, hasPicture, undefined, postable.followUpOf ? options.updates?.get(story.id) : undefined);
    if (!item) continue;
    const score = story.heat * (last && last.category === category ? SAME_SECTION_FACTOR : 1);
    if (!best || score > best.score) best = { pick: choiceOf(story, item, outlets, postable), score };
  }
  return best?.pick ?? null;
}

/**
 * The story's section: the one most of its outlets file it under ("other", only when none says). The lead's own can
 * be "other" when its outlet names no section, while a dozen others call it politics.
 */
export function storySection(story: Story): Category {
  const votes = new Map<Category, number>();
  for (const it of story.items) if (it.category !== "other") votes.set(it.category, (votes.get(it.category) ?? 0) + 1);
  let best: Category = "other";
  for (const [category, n] of votes) if (n > (votes.get(best) ?? 0)) best = category;
  return best;
}

/** A pick as the pickers return it: a follow-up carries its reports, for the judge. */
const choiceOf = (story: Story, item: NewsItem, outlets: number, postable: Postable<NewsItem>): PostChoice => ({
  story,
  item,
  outlets,
  ...(postable.followUpOf && { followUpOf: postable.followUpOf, reports: postable.entries, earlier: postable.earlier ?? [] }),
});

/**
 * The headline of the story to link to: of those with a picture, the one from the outlet credited least lately (never
 * yet comes first), the lead's outlet first among equals. A follow-up's is the report of the news (`update`, its share
 * key), when that one can be linked.
 */
function creditedItem(
  story: Story,
  history: PostRecord[],
  hasPicture: (item: NewsItem) => boolean,
  used = new Set<string>(),
  update?: string,
): NewsItem | null {
  const news = update ? story.items.find((it) => shareKey(it.link) === update) : undefined;
  if (news && hasPicture(news) && !used.has(news.sourceId)) return news;
  const last = lastCredited(history, ["news", "headlines"]);
  let best: NewsItem | null = null;
  for (const it of story.items) {
    if (!hasPicture(it) || used.has(it.sourceId)) continue;
    if (!best || (last.get(it.sourceId) ?? 0) < (last.get(best.sourceId) ?? 0)) best = it;
  }
  return best;
}

/** The Dhaka day a headline's short link is filed under (as the share function's shortPath has it). */
export const shareDay = (item: NewsItem, now: number) => dhakaDay(itemTime(item) ?? now);

/** The headline's short Bartaboard link (/s/…), whose preview shows its title, outlet and picture. */
export function postLink(site: string, item: NewsItem, now: number): string {
  return `${site}${shortSharePath(item.link, shareDay(item, now))}`;
}

/** The post's text: the headline, and who reports it. */
export function postMessage({ item, outlets, followUpOf }: PostChoice): string {
  const outlet = sourceName(item.sourceId, item.sourceName, "bn");
  const others = outlets - 1;
  const more = others > 0 ? ` · আরও ${localDigits(String(others), "bn")}টি সংবাদমাধ্যমেও এই খবর` : "";
  return `${shownTitle(item.title, followUpOf)}\n\n${outlet}${more}`;
}

/** The record of a post made from `pick`. */
export function postRecord(
  pick: PostChoice,
  fields: Pick<PostRecord, "kind" | "at" | "link" | "mode"> & Partial<Pick<PostRecord, "slot" | "id">>,
): PostRecord {
  const { story, item } = pick;
  return {
    ...fields,
    content: "news",
    title: item.title,
    sourceId: item.sourceId,
    category: storySection(story),
    keys: [...new Set(story.items.map((it) => shareKey(it.link)))],
    words: subjectWords(story.lead.title),
    subjects: storySubjects(story),
    ...(pick.followUpOf && { followUpOf: pick.followUpOf }),
  };
}

/**
 * A headlines carousel: the CAROUSEL_CARDS most covered fresh stories that pickStory's rules allow (not posted lately,
 * nothing sensitive, a picture), at most CAROUSEL_PER_SECTION from a section, each card from a different outlet (the
 * one credited least lately), CAROUSEL_FOLLOW_UPS follow-ups at most. Empty when there are fewer: one headline goes
 * out instead.
 */
export function pickHeadlines(stories: Story[], options: PickOptions): PostChoice[] {
  const { now, at, history, hasPicture } = options;
  let followUps = 0;
  if (tooClose(history, at)) return [];
  const recent = recentPosts(history, at);
  const told = toldDays(history);
  const cards: PostChoice[] = [];
  const used = new Set<string>();
  const perSection = new Map<Category, number>();
  const subjects: string[][][] = [];
  for (const story of stories) {
    if (cards.length >= CAROUSEL_CARDS) break;
    const outlets = new Set(story.items.map((it) => it.sourceId)).size;
    if (outlets < MIN_OUTLETS) continue;
    const latest = Date.parse(story.latest ?? "");
    if (Number.isNaN(latest) || now - latest > FRESH_MS) continue;
    const section = storySection(story);
    if (section === "opinion" || (perSection.get(section) ?? 0) >= CAROUSEL_PER_SECTION) continue;
    if (story.items.some((it) => isSensitive(it.title))) continue;
    const words = storySubjects(story);
    if (isRoutine(words, told, at)) continue;
    const postable = postableItems(recent, at, story, options);
    if (!postable || subjects.some((w) => sameStory(words, w))) continue;
    if (postable.followUpOf && followUps >= CAROUSEL_FOLLOW_UPS) continue;
    const item = creditedItem({ ...story, items: postable.entries }, history, hasPicture, used, postable.followUpOf ? options.updates?.get(story.id) : undefined);
    if (!item) continue;
    cards.push(choiceOf(story, item, outlets, postable));
    if (postable.followUpOf) followUps++;
    used.add(item.sourceId);
    perSection.set(section, (perSection.get(section) ?? 0) + 1);
    subjects.push(words);
  }
  return cards.length >= CAROUSEL_CARDS ? cards : [];
}

/** "সকালের", "দুপুরের", "বিকেলের" or "রাতের", by the Dhaka hour of `at`: a carousel's heading starts with it. */
export function partOfDay(at: number): string {
  const hour = new Date(at + DHAKA_OFFSET_MS).getUTCHours();
  return hour < 11 ? "সকালের" : hour < 15 ? "দুপুরের" : hour < 18 ? "বিকেলের" : "রাতের";
}

/** A headlines carousel's heading: "রাতের শীর্ষ ৫ খবর". */
export const headlinesHeading = (at: number, cards: number) =>
  `${partOfDay(at)} শীর্ষ ${localDigits(String(cards), "bn")} খবর`;

/** A headlines carousel's text: its heading, then each card's headline and outlet, numbered as the carousel has them. */
export function headlinesMessage(cards: PostChoice[], at: number): string {
  const lines = cards.map(
    ({ item, followUpOf }, i) =>
      `${localDigits(String(i + 1), "bn")}. ${shownTitle(item.title, followUpOf)} — ${sourceName(item.sourceId, item.sourceName, "bn")}`,
  );
  return `${headlinesHeading(at, cards.length)}\n\n${lines.join("\n")}`;
}

/** The record of a headlines carousel. */
export function headlinesRecord(
  cards: PostChoice[],
  fields: Pick<PostRecord, "kind" | "at" | "link" | "mode"> & Partial<Pick<PostRecord, "slot" | "id">>,
): PostRecord {
  return {
    ...fields,
    content: "headlines",
    title: headlinesHeading(Date.parse(fields.at), cards.length),
    sourceId: cards[0].item.sourceId,
    alsoCredited: cards.slice(1).map((c) => c.item.sourceId),
    category: "other",
    keys: [...new Set(cards.flatMap((c) => c.story.items.map((it) => shareKey(it.link))))],
    words: [],
    subjects: cards.flatMap((c) => storySubjects(c.story)),
  };
}

/** The history without posts older than HISTORY_MS. */
export const recentHistory = (history: PostRecord[], now: number) =>
  history.filter((p) => now - Date.parse(p.at) < HISTORY_MS);
