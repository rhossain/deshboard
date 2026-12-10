/**
 * Which stories a bulletin takes (docs/bulletin.md): the most covered ones of the time since the bulletin before
 * (`since`), by the Page's own cautions (page-posts.ts: three outlets or more, nothing sensitive, no opinion), at
 * most two from a section, no story twice, and not the daily round (the same title every day with the day's numbers). A story an earlier bulletin told (`told`) comes back only as an
 * update: when three outlets or more have reported it since and a reader (judgeUpdate) finds a new development in
 * those reports, and then from the report of what is new; a story that reader finds to be another one altogether
 * (the words matched, the events don't) is picked as an untold one. The headline credited is the story's lead: a bulletin needs an article to read, not a picture.
 */
import type { Category } from "./categories";
import { isRoutine, isSensitive, type PostChoice, sameStory, storySection, storySubjects, titleSubjects, type ToldDay } from "./page-posts";
import { itemTime, type Story } from "./stories";
import type { NewsItem } from "./types";

/** A story is fresh while its latest report is this recent. */
export const BULLETIN_FRESH_MS = 3 * 3600_000;
const MIN_OUTLETS = 3;
/** Stories from one section in a bulletin, at most. */
export const PER_SECTION = 2;
/** Runner-up stories kept beside the picks, to swap in. */
const ALTERNATIVES = 6;
/** Updates of stories told before, at most, in one bulletin: it is the news since the last one, not a recap. */
export const MAX_UPDATES = 2;
/** Told stories judged for news since, at most, per bulletin: a judgement is a call to the Claude API. */
export const MAX_JUDGED = 6;

export interface BulletinPickOptions {
  now: number;
  /** How many stories. */
  count: number;
  /** Stories (their ids) to leave out whatever happens: blocked ones. */
  exclude?: Set<string>;
  freshMs?: number;
  /**
   * When the bulletin before was drafted (ms). The stories of the time since come first, by how many outlets have
   * reported them in it (three or more); the fresh ones from before it only fill what is left.
   */
  since?: number;
  /** The stories earlier bulletins told: left out, but for those `updates` has. */
  told?: ToldStory[];
  /** Told stories with news since (by story id), as judged: they come back as updates, from the report of the news. */
  updates?: Map<string, UpdateVerdict>;
  /**
   * Stories (their ids) that matched a told story by their words and were judged a different story: they are picked
   * as any untold story is.
   */
  unrelated?: Set<string>;
  /**
   * What the bulletins of the last days told, day by day: a story that is the daily round (page-posts.ts isRoutine:
   * the same title every day with the day's numbers) is left out.
   */
  days?: ToldDay[];
}

/** A story of an earlier bulletin, as much of it as the picker compares (a BulletinStory has it all, but `at`). */
export interface ToldStory {
  key?: string;
  link: string;
  headline: string;
  short?: string;
  /** What the bulletin said of it: an update must say something else. */
  script?: string;
  reports?: { link: string }[];
  /** When it was picked (ms): reports after this are new. */
  at?: number;
  /** Turned down (a rejected draft's): never again, not even as an update. */
  final?: boolean;
}

/** A bulletin's pick: an update also carries what was said before and what is new, for the script writer. */
export interface BulletinChoice extends PostChoice {
  told?: string;
  what?: string;
}

/** What a judge (bulletin-script.ts judgeUpdate) found new in a told story: the report of it, and in a few words. */
export interface UpdateVerdict {
  item: NewsItem;
  what?: string;
}

const timeOf = (it: NewsItem) => Date.parse(itemTime(it) ?? "");

/** How many of the story's outlets have a report in the time since `since`. */
function outletsSince(story: Story, since: number): number {
  const seen = new Set<string>();
  for (const it of story.items) if (timeOf(it) >= since) seen.add(it.sourceId);
  return seen.size;
}

/** The told stories that are this story: by any of its links, or by its subject. */
export function toldAs(story: Story, told: ToldStory[], words = storySubjects(story)): ToldStory[] {
  const links = new Set(story.items.map((it) => it.link).concat(story.id));
  return told.filter(
    (t) => [t.key, t.link, ...(t.reports ?? []).map((r) => r.link)].some((l) => l && links.has(l)) || sameStory(words, titleSubjects([t.headline, t.short ?? ""])),
  );
}

/** A told story still being reported: its tellings, and the reports since the last of them. */
export interface UpdateCandidate {
  story: Story;
  tellings: ToldStory[];
  /** The last telling (ms). */
  since: number;
  /** The reports since, newest first. */
  fresh: NewsItem[];
  /** Their outlets. */
  outlets: number;
}

/**
 * Whether a told story may have news since: three outlets or more have reported it after its last telling. Whether
 * they report something new or the same again in other words is a reader's call (judgeUpdate): headlines reword
 * freely ("দুজন" for "দুই", "নিহত" for "মৃত্যু", "মনোনয়ন পেলেন" for "প্রার্থী"), so their words can't tell.
 */
export function updateCandidate(story: Story, tellings: ToldStory[]): UpdateCandidate | null {
  if (!tellings.length || tellings.some((t) => t.final)) return null;
  const since = Math.max(...tellings.map((t) => t.at ?? 0));
  const fresh = story.items.filter((it) => timeOf(it) > since).sort((a, b) => timeOf(b) - timeOf(a));
  const outlets = new Set(fresh.map((it) => it.sourceId)).size;
  return outlets >= MIN_OUTLETS ? { story, tellings, since, fresh, outlets } : null;
}

/** The told stories that may have news since, the most reported since first, at most `max`: those to judge. */
export function updateCandidates(stories: Story[], told: ToldStory[], { now, max = MAX_JUDGED }: { now: number; max?: number }): UpdateCandidate[] {
  const out: UpdateCandidate[] = [];
  for (const story of stories) {
    const latest = Date.parse(story.latest ?? "");
    if (Number.isNaN(latest) || now - latest > BULLETIN_FRESH_MS) continue;
    if (storySection(story) === "opinion" || story.items.some((it) => isSensitive(it.title))) continue;
    const c = updateCandidate(story, toldAs(story, told));
    if (c) out.push(c);
  }
  return out.sort((a, b) => b.outlets - a.outlets).slice(0, max);
}

/** `stories` most covered first (page-posts.ts pageStories). The picks, in that order, and the runners-up. */
export function pickBulletin(stories: Story[], { now, count, exclude, freshMs = BULLETIN_FRESH_MS, since, told = [], updates, unrelated, days = [] }: BulletinPickOptions): { picks: BulletinChoice[]; alternatives: BulletinChoice[] } {
  const picks: BulletinChoice[] = [];
  const alternatives: BulletinChoice[] = [];
  const perSection = new Map<Category, number>();
  const subjects: string[][][] = [];
  let taken = 0;

  // Each story as it stands: its subject, the tellings it has had and what is new since (an update), and how many
  // outlets back it now (for an update, those reporting since its last telling).
  const known = stories.map((story, i) => {
    const words = storySubjects(story);
    const tellings = told.length && !unrelated?.has(story.id) ? toldAs(story, told, words) : [];
    const verdict = tellings.length ? updates?.get(story.id) : undefined;
    const candidate = verdict ? updateCandidate(story, tellings) : null;
    const update = verdict && candidate ? { ...verdict, since: candidate.since, outlets: candidate.outlets } : null;
    const backing = update ? update.outlets : tellings.length ? 0 : since === undefined ? MIN_OUTLETS : outletsSince(story, since);
    return { story, i, words, tellings, update, backing };
  });
  // The stories of the time since the last bulletin first, the most reported in it first; then the rest as ranked.
  const order = since === undefined ? known : [...known.filter((s) => s.backing >= MIN_OUTLETS).sort((a, b) => b.backing - a.backing || a.i - b.i), ...known.filter((s) => s.backing < MIN_OUTLETS)];

  for (const { story, words, tellings, update } of order) {
    if (picks.length >= count && alternatives.length >= ALTERNATIVES) break;
    if (exclude?.has(story.id)) continue;
    if (tellings.length && !update) continue;
    const outlets = new Set(story.items.map((it) => it.sourceId)).size;
    if (outlets < MIN_OUTLETS) continue;
    const latest = Date.parse(story.latest ?? "");
    if (Number.isNaN(latest) || now - latest > (since === undefined ? freshMs : Math.max(freshMs, now - since))) continue;
    const section = storySection(story);
    if (section === "opinion") continue;
    if (story.items.some((it) => isSensitive(it.title))) continue;
    if (subjects.some((w) => sameStory(words, w))) continue;
    if (days.length && isRoutine(words, days, now)) continue;
    const last = tellings.reduce<ToldStory | undefined>((a, t) => (!a || (t.at ?? 0) >= (a.at ?? 0) ? t : a), undefined);
    const choice: BulletinChoice = update
      ? { story, item: update.item, outlets, followUpOf: new Date(update.since).toISOString(), ...(last?.script ? { told: last.script } : {}), ...(update.what ? { what: update.what } : {}) }
      : { story, item: story.lead, outlets };
    if (picks.length < count && (perSection.get(section) ?? 0) < PER_SECTION && (!update || taken < MAX_UPDATES)) {
      picks.push(choice);
      perSection.set(section, (perSection.get(section) ?? 0) + 1);
      subjects.push(words);
      if (update) taken++;
    } else {
      alternatives.push(choice);
    }
  }
  return { picks, alternatives: alternatives.slice(0, ALTERNATIVES) };
}
