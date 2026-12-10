import { channelName } from "./bn-names";
import { CHANNELS } from "./channels";
import { localDigits } from "./i18n";
import {
  isSensitive,
  lastCredited,
  partOfDay,
  type PostingMode,
  CAROUSEL_FOLLOW_UPS,
  FOLLOW_UP_CHANNELS,
  FOLLOW_UP_CHANNELS_UNJUDGED,
  type FollowUpOptions,
  followUpSources,
  isRoutine,
  shownTitle,
  type ToldDay,
  toldDays,
  type PostRecord,
  postableEntries,
  recentPosts,
  sameStory,
  subjectWords,
  titleSubjects,
  tooClose,
} from "./page-posts";
import { videoSharePath } from "./share";
import type { Video } from "./types";
import { unmaskTitle } from "./video-stories";

/**
 * The Facebook Page's video posts (see page-posts.ts for the headlines, and when each goes out): TV channels' news
 * videos from the Videos view, linked to Bartaboard's page for each, which plays it. Never uploaded: the footage is
 * the channels'.
 *
 * A video post is a story two or more channels have covered lately; it credits the channel credited least lately. A
 * roundup is a carousel of the top five video stories since the last roundup, each from a different channel.
 */

/** Channels needed for a video post. A roundup can also carry a much-watched video one channel has alone. */
const MIN_CHANNELS = 2;
/** A video story is posted while its newest video is at most this old (TV puts reports up later than websites). */
const FRESH_MS = 3 * 3600_000;
/** Videos older than this aren't counted at all. */
const MAX_AGE_MS = 12 * 3600_000;
/** The video linked to is one of the story's from this long before (an old one would show yesterday's report). */
const LINKED_WITHIN_MS = 6 * 3600_000;
/** A channel's take counts half as much after this long. */
const HALF_LIFE_MS = 6 * 3600_000;
/** A roundup's cards, at most... */
export const ROUNDUP_CARDS = 5;
/** ...and at least: fewer, and a video post goes out instead. */
const ROUNDUP_MIN_CARDS = 3;
/** A roundup looks back to the one before, or this far at most. */
const ROUNDUP_WINDOW_MS = 8 * 3600_000;
/** A video only one channel has goes in a roundup only with this many views an hour. */
const SINGLE_CHANNEL_VIEWS_PER_HOUR = 2000;

/** Videos about one story, from the Videos view's grouping (Video.story); a video in none is a story alone. */
export interface VideoStory {
  /** The story's id (its newest video's). */
  id: string;
  videos: Video[];
  /** Distinct channels. */
  channels: number;
  /** Its newest video's time (ms). */
  latest: number;
  /** How much it is covered lately, and watched: what stories are ranked by. */
  heat: number;
}

const hours = (ms: number) => ms / 3600_000;
const views = (v: Video, now: number) => (v.views ?? 0) / Math.max(hours(now - Date.parse(v.publishedAt)), 0.5);

/** The video stories of the last MAX_AGE_MS, most covered and watched first. */
export function videoStories(videos: Video[], now: number): VideoStory[] {
  const groups = new Map<string, Video[]>();
  for (const v of videos) {
    const t = Date.parse(v.publishedAt);
    if (Number.isNaN(t) || now - t > MAX_AGE_MS) continue;
    const id = v.story ?? v.id;
    const list = groups.get(id);
    if (list) list.push(v);
    else groups.set(id, [v]);
  }
  const stories: VideoStory[] = [];
  for (const [id, list] of groups) {
    // Each channel counts once, by its newest take; a story much watched now rises a little.
    const newest = new Map<string, number>();
    for (const v of list) newest.set(v.channel, Math.max(newest.get(v.channel) ?? 0, Date.parse(v.publishedAt)));
    const coverage = [...newest.values()].reduce((sum, t) => sum + 0.5 ** (Math.max(now - t, 0) / HALF_LIFE_MS), 0);
    const watched = Math.max(...list.map((v) => views(v, now)));
    stories.push({
      id,
      videos: [...list].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)),
      channels: newest.size,
      latest: Math.max(...newest.values()),
      heat: coverage * (1 + 0.15 * Math.log10(1 + watched)),
    });
  }
  return stories.sort((a, b) => b.heat - a.heat);
}

/** What a video post (or a roundup card) links to: the story, and its video credited. */
export interface VideoChoice {
  story: VideoStory;
  video: Video;
  /** A follow-up of the story posted then (ISO): `video` is one of the reports since. */
  followUpOf?: string;
  /** A follow-up's videos since that post, and those from before it (for the judge: follow-up-judge.ts). */
  reports?: Video[];
  earlier?: Video[];
}

export interface VideoPickOptions extends FollowUpOptions {
  now: number;
  /** When the post goes out. */
  at: number;
  history: PostRecord[];
  /** Videos not to link to (they failed the checks before posting: gone, not playable, no thumbnail). */
  skip?: (video: Video) => boolean;
}

/** A story's subjects, as headlines' are taken (titleSubjects), so a video and a headline on one subject meet. */
const subjects = (story: VideoStory) => titleSubjects(story.videos.map((v) => unmaskTitle(v.title)));

/**
 * Whether a story can be posted, and with which of its videos (postableEntries): nothing sensitive in any of its
 * titles, and not posted lately, or posted 8 hours ago or more and reported by more channels since (a follow-up).
 */
function postable(story: VideoStory, recent: PostRecord[], at: number, o: FollowUpOptions = {}, told: ToldDay[] = []) {
  if (story.videos.some((v) => isSensitive(unmaskTitle(v.title)))) return null;
  // The daily round (page-posts.ts isRoutine): the same title every day with the day's numbers.
  if (told.length && isRoutine(subjects(story), told, at)) return null;
  const ruling = o.rulings?.get(story.id);
  // Ruled another story than the post its words matched: postable whole, as any story not posted yet.
  if (ruling === "different") return { story, followUpOf: undefined, earlier: undefined };
  const result = postableEntries(recent, at, story.videos, subjects(story), {
    key: (v) => v.id,
    time: (v) => Date.parse(v.publishedAt) || 0,
    source: (v) => v.channel,
    minSources: followUpSources(story.id, o, FOLLOW_UP_CHANNELS, FOLLOW_UP_CHANNELS_UNJUDGED),
  });
  if (!result || (result.followUpOf && ruling === "none")) return null;
  return { story: { ...story, videos: result.entries }, followUpOf: result.followUpOf, earlier: result.earlier };
}

/** A pick as the pickers return it: a follow-up carries its videos, for the judge. */
const choiceOf = (story: VideoStory, video: Video, ok: NonNullable<ReturnType<typeof postable>>): VideoChoice => ({
  story,
  video,
  ...(ok.followUpOf && { followUpOf: ok.followUpOf, reports: ok.story.videos, earlier: ok.earlier ?? [] }),
});

/**
 * The video of the story to link to: a recent one, from the channel credited least lately (`used` channels never),
 * the most watched among equals. A follow-up's is the report of the news (`update`, its id), when it can be linked.
 */
function creditedVideo(
  story: VideoStory,
  last: Map<string, number>,
  now: number,
  used = new Set<string>(),
  skip?: (video: Video) => boolean,
  update?: string,
): Video | null {
  const news = update ? story.videos.find((v) => v.id === update) : undefined;
  if (news && !used.has(news.channel) && now - Date.parse(news.publishedAt) <= LINKED_WITHIN_MS && !skip?.(news)) return news;
  let best: Video | null = null;
  for (const v of story.videos) {
    if (used.has(v.channel) || now - Date.parse(v.publishedAt) > LINKED_WITHIN_MS || skip?.(v)) continue;
    const a = last.get(v.channel) ?? 0;
    const b = best ? (last.get(best.channel) ?? 0) : Infinity;
    if (!best || a < b || (a === b && (v.views ?? 0) > (best.views ?? 0))) best = v;
  }
  return best;
}

/** The next video post: the hottest fresh story two or more channels have, not posted lately; null if none. */
export function pickVideo(stories: VideoStory[], options: VideoPickOptions): VideoChoice | null {
  const { now, at, history, skip } = options;
  if (tooClose(history, at)) return null;
  const recent = recentPosts(history, at);
  const last = lastCredited(history, ["video", "roundup"]);
  const told = toldDays(history);
  for (const story of stories) {
    if (story.channels < MIN_CHANNELS || now - story.latest > FRESH_MS) continue;
    const ok = postable(story, recent, at, options, told);
    if (!ok) continue;
    const video = creditedVideo(ok.story, last, now, undefined, skip, ok.followUpOf ? options.updates?.get(story.id) : undefined);
    if (video) return choiceOf(story, video, ok);
  }
  return null;
}

/**
 * A roundup's cards: the hottest stories since the last roundup (ROUNDUP_WINDOW_MS at most), each from a different
 * channel and about a different thing, CAROUSEL_FOLLOW_UPS follow-ups at most; much-watched single-channel videos fill in when there are too few. Empty when
 * fewer than ROUNDUP_MIN_CARDS: a video post goes out instead.
 */
export function pickRoundup(stories: VideoStory[], options: VideoPickOptions): VideoChoice[] {
  const { now, at, history, skip } = options;
  let followUps = 0;
  if (tooClose(history, at)) return [];
  const recent = recentPosts(history, at);
  const last = lastCredited(history, ["video", "roundup"]);
  const told = toldDays(history);
  const previous = history.filter((p) => p.content === "roundup").map((p) => Date.parse(p.at));
  const since = Math.max(at - ROUNDUP_WINDOW_MS, ...previous.filter((t) => t < at));

  const cards: VideoChoice[] = [];
  const used = new Set<string>();
  const taken: string[][][] = [];
  const fits = (story: VideoStory, single: boolean) =>
    story.latest > since &&
    (single
      ? story.channels === 1 && Math.max(...story.videos.map((v) => views(v, now))) >= SINGLE_CHANNEL_VIEWS_PER_HOUR
      : story.channels >= MIN_CHANNELS);
  for (const single of [false, true]) {
    for (const story of stories) {
      if (cards.length >= ROUNDUP_CARDS) break;
      const ok = fits(story, single) && !cards.some((c) => c.story === story) && postable(story, recent, at, options, told);
      if (!ok || (ok.followUpOf && followUps >= CAROUSEL_FOLLOW_UPS)) continue;
      const words = subjects(story);
      if (taken.some((w) => sameStory(words, w))) continue;
      const video = creditedVideo(ok.story, last, now, used, skip, ok.followUpOf ? options.updates?.get(story.id) : undefined);
      if (!video) continue;
      cards.push(choiceOf(story, video, ok));
      if (ok.followUpOf) followUps++;
      used.add(video.channel);
      taken.push(words);
    }
  }
  return cards.length >= ROUNDUP_MIN_CARDS ? cards : [];
}

const CHANNEL = new Map(CHANNELS.map((c) => [c.id, c]));

/** A channel's name in Bangla. */
export const channelBn = (id: string) => channelName(id, CHANNEL.get(id)?.name ?? id, "bn");

/** The video's Bartaboard link (/s/youtu.be/…): YouTube's thumbnail in the preview, the video played on Bartaboard. */
export const videoLink = (site: string, video: Video) => `${site}${videoSharePath(video.id)}`;

/** YouTube's thumbnail every video has (480×360). */
export const videoThumbnail = (video: Video) => `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;

/** A video post's text: the title, and which channels report it. */
export function videoMessage({ story, video, followUpOf }: VideoChoice): string {
  const others = story.channels - 1;
  const more = others > 0 ? ` · আরও ${localDigits(String(others), "bn")}টি চ্যানেলেও এই খবর` : "";
  return `${shownTitle(unmaskTitle(video.title), followUpOf)}\n\n${channelBn(video.channel)}${more}`;
}

/** A roundup's heading, by the Dhaka time it goes out: "রাতের শীর্ষ ৫ ভিডিও খবর". */
export function roundupHeading(at: number, cards: number): string {
  return `${partOfDay(at)} শীর্ষ ${localDigits(String(cards), "bn")} ভিডিও খবর`;
}

/** A roundup's text: its heading, then each card's title and channel, numbered as the carousel has them. */
export function roundupMessage(cards: VideoChoice[], at: number): string {
  const lines = cards.map(
    ({ video, followUpOf }, i) => `${localDigits(String(i + 1), "bn")}. ${shownTitle(unmaskTitle(video.title), followUpOf)} — ${channelBn(video.channel)}`,
  );
  return `${roundupHeading(at, cards.length)}\n\n${lines.join("\n")}`;
}

type RecordFields = Pick<PostRecord, "kind" | "at" | "link" | "mode"> & Partial<Pick<PostRecord, "slot" | "id">>;

/** The record of a video post. */
export function videoRecord({ story, video, followUpOf }: VideoChoice, fields: RecordFields): PostRecord {
  return {
    ...fields,
    content: "video",
    title: unmaskTitle(video.title),
    sourceId: video.channel,
    category: "other",
    keys: story.videos.map((v) => v.id),
    words: subjectWords(unmaskTitle(video.title)),
    subjects: subjects(story),
    ...(followUpOf && { followUpOf }),
  };
}

/** The record of a roundup. */
export function roundupRecord(cards: VideoChoice[], fields: RecordFields & { mode: PostingMode }): PostRecord {
  return {
    ...fields,
    content: "roundup",
    title: roundupHeading(Date.parse(fields.at), cards.length),
    sourceId: cards[0].video.channel,
    alsoCredited: cards.slice(1).map((c) => c.video.channel),
    category: "other",
    keys: cards.flatMap((c) => c.story.videos.map((v) => v.id)),
    words: [],
    subjects: cards.flatMap((c) => subjects(c.story)),
  };
}
