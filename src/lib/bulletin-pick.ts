/**
 * Which stories a bulletin takes (docs/bulletin.md): the most covered ones of the time since the bulletin before
 * (`since`), by the Page's own cautions (page-posts.ts: three outlets or more, nothing sensitive, no opinion), at
 * most two from a section, no story twice, and none an earlier bulletin has told (`told`). The headline credited is
 * the story's lead: a bulletin needs an article to read, not a picture.
 */
import type { Category } from "./categories";
import { isSensitive, type PostChoice, sameStory, storySection, storySubjects, titleSubjects } from "./page-posts";
import { itemTime, type Story } from "./stories";

/** A story is fresh while its latest report is this recent. */
export const BULLETIN_FRESH_MS = 3 * 3600_000;
const MIN_OUTLETS = 3;
const PER_SECTION = 2;
/** Runner-up stories kept beside the picks, to swap in. */
const ALTERNATIVES = 6;

export interface BulletinPickOptions {
  now: number;
  /** How many stories. */
  count: number;
  /** Stories (their ids) to leave out: those of the bulletins before, or blocked ones. */
  exclude?: Set<string>;
  freshMs?: number;
  /**
   * When the bulletin before was drafted (ms). The stories of the time since come first, by how many outlets have
   * reported them in it (three or more); the fresh ones from before it only fill what is left.
   */
  since?: number;
  /**
   * The stories earlier bulletins told. A story is left out when it is one of them by any of its reports' links or
   * by its subject: a story's id changes as its first headline leaves the board, so the id alone lets it back in.
   */
  told?: ToldStory[];
}

/** A story of an earlier bulletin, as much of it as the picker compares (a BulletinStory has it all). */
export interface ToldStory {
  link: string;
  headline: string;
  reports?: { link: string }[];
}

/** How many of the story's outlets have a report in the time since `since`. */
function outletsSince(story: Story, since: number): number {
  const seen = new Set<string>();
  for (const it of story.items) {
    const t = Date.parse(itemTime(it) ?? "");
    if (!Number.isNaN(t) && t >= since) seen.add(it.sourceId);
  }
  return seen.size;
}

/** `stories` most covered first (page-posts.ts pageStories). The picks, in that order, and the runners-up. */
export function pickBulletin(stories: Story[], { now, count, exclude, freshMs = BULLETIN_FRESH_MS, since, told = [] }: BulletinPickOptions): { picks: PostChoice[]; alternatives: PostChoice[] } {
  const picks: PostChoice[] = [];
  const alternatives: PostChoice[] = [];
  const perSection = new Map<Category, number>();
  const subjects: string[][][] = [];
  const toldLinks = new Set(told.flatMap((s) => [s.link, ...(s.reports ?? []).map((r) => r.link)]));
  const toldSubjects = titleSubjects(told.map((s) => s.headline), told.length);
  // The stories of the time since the last bulletin first, the most reported in it first; then the rest as ranked.
  let order = stories;
  if (since !== undefined) {
    const fresh = stories.map((story, i) => ({ story, i, n: outletsSince(story, since) }));
    const inWindow = fresh.filter((s) => s.n >= MIN_OUTLETS).sort((a, b) => b.n - a.n || a.i - b.i);
    order = [...inWindow, ...fresh.filter((s) => s.n < MIN_OUTLETS)].map((s) => s.story);
  }
  for (const story of order) {
    if (picks.length >= count && alternatives.length >= ALTERNATIVES) break;
    if (exclude?.has(story.id)) continue;
    if (story.items.some((it) => toldLinks.has(it.link))) continue;
    const outlets = new Set(story.items.map((it) => it.sourceId)).size;
    if (outlets < MIN_OUTLETS) continue;
    const latest = Date.parse(story.latest ?? "");
    if (Number.isNaN(latest) || now - latest > (since === undefined ? freshMs : Math.max(freshMs, now - since))) continue;
    const section = storySection(story);
    if (section === "opinion") continue;
    if (story.items.some((it) => isSensitive(it.title))) continue;
    const words = storySubjects(story);
    if (subjects.some((w) => sameStory(words, w))) continue;
    if (toldSubjects.length && sameStory(words, toldSubjects)) continue;
    const choice: PostChoice = { story, item: story.lead, outlets };
    if (picks.length < count && (perSection.get(section) ?? 0) < PER_SECTION) {
      picks.push(choice);
      perSection.set(section, (perSection.get(section) ?? 0) + 1);
      subjects.push(words);
    } else {
      alternatives.push(choice);
    }
  }
  return { picks, alternatives: alternatives.slice(0, ALTERNATIVES) };
}
