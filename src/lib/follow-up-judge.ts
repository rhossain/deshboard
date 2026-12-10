/**
 * The Page's follow-ups, ruled on before they go out (page-posts.ts FOLLOW_UP_AFTER_MS; docs/facebook-posting.md). A
 * story posted 8 hours ago or more that outlets are still writing about may be the same news again or a development
 * of it, and its headlines' words can't tell ("দুজন" for "দুই", "নিহত" for "মৃত্যু"). Claude reads the headlines since
 * the post against those from before it, as it does for a bulletin's told stories (bulletin-script.ts judgeSince),
 * and rules: news since (it goes out, marked "আপডেট", from the report of the news), nothing new (it doesn't), or
 * another story altogether (it goes out as any story not posted yet).
 *
 * Without a key, or when the API doesn't answer, nothing is ruled on, and the pickers bring a story back only when it
 * is in the news again in a big way (FOLLOW_UP_OUTLETS_UNJUDGED). Rulings are kept in a file between runs (the
 * deploy's .social cache), by the story and its reports since, so a draft refreshed every fifteen minutes asks once.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { distinctTitles, judgeSince, SCRIPT_MODEL, type ScriptOptions } from "./bulletin-script";
import type { FollowUpOptions, FollowUpRuling } from "./page-posts";

/** A story that would go out as a follow-up: what the judge reads. */
export interface FollowUpCase {
  /** The story's id, as the pickers' rulings are keyed. */
  id: string;
  /** Its titles from before the post. */
  earlier: string[];
  /** Its reports since, newest first: the key the pickers know each by (share key, video id), its title and who reports it. */
  since: { key: string; title: string; source: string }[];
}

interface Kept {
  ruling: FollowUpRuling;
  /** The report of the news (its key), for "new". */
  update?: string;
  what?: string;
  at: string;
}

const KEEP_MS = 2 * 86_400_000;
/** Titles from before the post that the judge is shown, at most. */
const EARLIER_TITLES = 4;

export interface FollowUpJudge {
  /** What the pickers take: the rulings so far, and each update's report. */
  options: Required<Pick<FollowUpOptions, "rulings" | "updates">>;
  /** Rules on the cases that have no ruling yet; what it found, for the run's log. */
  rule(cases: FollowUpCase[]): Promise<string[]>;
}

/** The judge, when there is a key to ask with (ANTHROPIC_API_KEY; BULLETIN_MODEL and ANTHROPIC_WORKSPACE_ID as the bulletins'). */
export function followUpJudge(env: Record<string, string | undefined>, file?: string, fetchImpl?: typeof fetch): FollowUpJudge | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const ask: ScriptOptions = { apiKey, model: env.BULLETIN_MODEL?.trim() || SCRIPT_MODEL, workspaceId: env.ANTHROPIC_WORKSPACE_ID?.trim() || undefined, fetchImpl };
  let kept: Record<string, Kept> = {};
  try {
    if (file && existsSync(file)) kept = JSON.parse(readFileSync(file, "utf8")) as Record<string, Kept>;
  } catch {
    // An unreadable file: asked again.
  }
  const save = () => {
    if (!file) return;
    const cutoff = Date.now() - KEEP_MS;
    kept = Object.fromEntries(Object.entries(kept).filter(([, k]) => Date.parse(k.at) > cutoff));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(kept, null, 1)}\n`);
  };
  const rulings = new Map<string, FollowUpRuling>();
  const updates = new Map<string, string>();
  // A ruling stands for the story as it was read: more reports since, and it is read again.
  const keyOf = (c: FollowUpCase) => `${c.id}|${c.since.map((r) => r.key).sort().join(",")}`;
  const take = (c: FollowUpCase, k: Kept) => {
    rulings.set(c.id, k.ruling);
    if (k.ruling === "new" && k.update) updates.set(c.id, k.update);
  };
  return {
    options: { rulings, updates },
    async rule(cases) {
      const said: string[] = [];
      let asked = false;
      for (const c of cases) {
        if (rulings.has(c.id)) continue;
        const before = kept[keyOf(c)];
        if (before) {
          take(c, before);
          continue;
        }
        // Nothing left of what was posted to read the new reports against: not ruled on (the pickers' own bar holds).
        if (!c.earlier.length || !c.since.length) continue;
        const since = distinctTitles(c.since, (r) => r.title);
        try {
          const told = [...new Set(c.earlier)].slice(0, EARLIER_TITLES).map((t) => `Headline: ${t}`).join("\n");
          const found = await judgeSince(told, since, ask);
          const ruling: Kept = { ruling: found.verdict, at: new Date().toISOString(), ...(found.verdict === "new" && { update: since[found.pick].key, what: found.what }) };
          kept[keyOf(c)] = ruling;
          asked = true;
          take(c, ruling);
          said.push(`posted before, ${since.length} reports since: ${since[0].title} → ${found.verdict === "new" ? `update (${found.what || since[found.pick].title})` : found.verdict === "different" ? "a different story" : "nothing new"}`);
        } catch (e) {
          said.push(`posted before: ${since[0].title} → not judged (${(e as Error).message})`);
        }
      }
      if (asked) save();
      return said;
    },
  };
}

/** Picks until every follow-up in the pick has been ruled on (a ruling changes the pick), a few rounds at most. */
export async function ruleOnPicks<T>(judge: FollowUpJudge | null, propose: () => T[], caseOf: (pick: T) => FollowUpCase | null, report: (line: string) => void): Promise<void> {
  if (!judge) return;
  for (let round = 0; round < 4; round++) {
    const cases = propose().map(caseOf).filter((c): c is FollowUpCase => !!c && !judge.options.rulings.has(c.id));
    if (!cases.length) return;
    const before = judge.options.rulings.size;
    for (const line of await judge.rule(cases)) report(line);
    if (judge.options.rulings.size === before) return; // Nothing could be ruled on: the pickers' own bar holds.
  }
}
