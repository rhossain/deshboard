/**
 * A bulletin story's script (docs/bulletin.md): the article is read, and an AI model (Claude, through the Claude API)
 * writes what the voice says, the short line for the headline list and the graphic's text, from the article alone.
 * A person approves every script before it is voiced. Used by the scripts only (needs the network and cheerio).
 *
 * Nothing the model writes is trusted as it comes: the reply must be the JSON asked for, lengths are capped, and every
 * figure in the script and the graphic must be in the article or its headline, or the story keeps its headline draft
 * and says why (`warnings`).
 */
import { load } from "cheerio";
import { type BulletinStory, type BulletinVisual, MAX_SCRIPT_CHARS, visualOf } from "./bulletin";
import type { UpdateCandidate } from "./bulletin-pick";
import { sameStory, titleSubjects } from "./page-posts";
import type { NewsItem } from "./types";

export { visualOf };
import { USER_AGENT } from "./fetchers/http";

export const SCRIPT_MODEL = "claude-sonnet-5-5";
const API = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2026-10-21";
/** As much of an article as the model is given: the facts of a news report are in its first paragraphs. */
const ARTICLE_CHARS = 6000;
const MIN_ARTICLE_CHARS = 200;

export interface ScriptOptions {
  apiKey: string;
  model?: string;
  /** Needed with a key that isn't tied to one workspace. */
  workspaceId?: string;
  fetchImpl?: typeof fetch;
}

export interface ScriptResult {
  story: BulletinStory;
  /** Whether the model's script was taken; false: the story is as it was. */
  written: boolean;
  /** Why not, or what a person should look at. */
  warnings: string[];
}

/** The article's own text from its page: the paragraphs of its <article> (or of the page), without menus and scripts. */
export function articleText(html: string): string {
  const $ = load(html);
  // Pages drawn by a script often still carry the article for search engines (schema.org's articleBody).
  let structured = "";
  $('script[type="application/ld+json"]').each((_, el) => {
    const body = articleBodyOf($(el).text());
    if (body.length > structured.length) structured = body;
  });
  $("script, style, noscript, nav, header, footer, aside, form, figure, iframe").remove();
  const paragraphs = (root: ReturnType<typeof $>) =>
    root
      .find("p")
      .map((_, p) => $(p).text().replace(/\s+/g, " ").trim())
      .get()
      .filter((t) => t.length > 30);
  let best: string[] = [];
  $("article, [itemprop='articleBody'], main").each((_, el) => {
    const ps = paragraphs($(el));
    if (ps.join(" ").length > best.join(" ").length) best = ps;
  });
  if (best.join(" ").length < MIN_ARTICLE_CHARS) best = paragraphs($("body"));
  const text = best.join("\n");
  return (text.length >= MIN_ARTICLE_CHARS || text.length >= structured.length ? text : structured).slice(0, ARTICLE_CHARS);
}

/** The longest articleBody in a page's structured data (JSON-LD), as plain text; "" when it has none. */
function articleBodyOf(json: string): string {
  let best = "";
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (key === "articleBody" && typeof value === "string") {
          const text = load(`<div>${value}</div>`).text().replace(/\s+/g, " ").trim();
          if (text.length > best.length) best = text;
        } else walk(value);
      }
    }
  };
  try {
    walk(JSON.parse(json));
  } catch {
    // Not JSON: nothing to read.
  }
  return best;
}

const SYSTEM = `You write short Bangla scripts for a news bulletin video, read aloud by a voice and shown as captions.

Rules:
- Use only facts stated in the article given. Add nothing from your own knowledge: no background, no guesses, no opinion.
- Write in standard Bangladeshi Bangla, in plain spoken news style.
- "script": two short sentences, at most 30 words in all. The first sentence carries the main fact. Write figures exactly as the article gives them.
- "short": the story in at most 8 words, for a list of headlines.
- "visual": one graphic, the type that fits the article best:
  {"type":"number","label":"what the figure is, 2-4 words","value":1146,"unit":"e.g. কোটি ডলার","chips":["up to 2 short facts"]} when one figure is the story. "value" is a plain number in Latin digits.
  {"type":"quote","text":"a short quotation from the article, at most 12 words","by":"who said it"} when a statement is the story.
  {"type":"versus","title":"match and place","a":{"name":"...","code":"BAN"},"b":{"name":"...","code":"SA"},"facts":[{"k":"label","v":"value"}]} for a match between two sides; at most 3 facts; codes are 2-3 Latin letters.
  {"type":"points","title":"2-3 words","items":["2 or 3 facts, at most 5 words each"]} otherwise.
- Never name a person as guilty of anything the article only alleges; keep "অভিযোগ" where the article has it.

Reply with one JSON object and nothing else: {"script": "...", "short": "...", "visual": {...}}`;

const userMessage = (story: BulletinStory, article: string) =>
  `Headline: ${story.headline}\nOutlet: ${story.source}\n\nArticle:\n${article}` +
  (story.update
    ? `\n\nThis story was in an earlier bulletin today${story.update.told ? `, which said: «${story.update.told}»` : ""}.${story.update.what ? ` What is new since: ${story.update.what}.` : ""} This is its update: the script's first sentence is what is new in this article since then. Don't repeat what was said before, except a few words of it where the new fact needs them to be understood. The graphic shows the new fact too.`
    : "");

const JUDGE = `You decide whether a news story has a new development since a news bulletin or a news post told it.

You are given what was told before, and the headlines outlets have published on the story since. A new development is a new fact or event: someone arrested, charged, freed or sentenced; deaths, injuries or another figure changed; a body found; a decision, order or verdict announced; a resignation; a strike called or called off; an official response; a match result. It is not the same facts in other words, another outlet's version of them, a synonym, background, analysis or a question in a headline.

First see that the headlines are about the story told before at all. They were matched to it by their words, and words mislead: another person arrested, another district's toll, another party's rally are different stories, however many words they share. If the headlines are about a different event, reply {"same": false} and nothing else.

Judge from the headlines only; add nothing from your own knowledge. When unsure, it is not new.

Otherwise reply with one JSON object and nothing else: {"same": true, "new": true or false, "pick": the number of the headline that best reports the new development, "what": "the new development in Bangla, at most 10 words"}. With "new": false, "pick" is 0 and "what" is "".`;

/**
 * The judge's reading of a told story: the new report and what is new; `different` when the headlines turned out to
 * be another story altogether (the words matched, the events don't), which is then no update but a story of its own;
 * null when it found nothing new.
 */
export interface UpdateJudgement {
  item: NewsItem;
  what: string;
  different?: true;
}

/**
 * Whether a told story (bulletin-pick.ts updateCandidate) has a new development in the reports since its telling,
 * as Claude reads their headlines against what the bulletin said, or whether they are a different story after all.
 * Not new when the reply isn't the JSON asked for;
 * the API's errors are thrown, for the run to note.
 */
export async function judgeUpdate(candidate: UpdateCandidate, options: ScriptOptions): Promise<UpdateJudgement | null> {
  const last = candidate.tellings.reduce((a, t) => ((t.at ?? 0) >= (a.at ?? 0) ? t : a));
  const told = [`Headline: ${last.headline}`, ...(last.script ? [`Said: ${last.script}`] : [])].join("\n");
  const fresh = distinctTitles(candidate.fresh, (it) => it.title);
  const found = await judgeSince(told, fresh.map((it) => ({ title: it.title, source: it.sourceName ?? it.sourceId })), options);
  if (found.verdict === "different") return { item: fresh[0], what: "", different: true };
  if (found.verdict !== "new") return null;
  return { item: fresh[found.pick], what: found.what };
}

/** The reports the judge reads: one of each title, the first JUDGE_HEADLINES (the newest, as they are given). */
export function distinctTitles<T>(reports: T[], title: (r: T) => string): T[] {
  const seen = new Set<string>();
  return reports.filter((r) => !seen.has(title(r).trim()) && seen.add(title(r).trim())).slice(0, JUDGE_HEADLINES);
}

/** What the judge found in the headlines since a telling: `pick` is the index of the one that reports the news. */
export interface SinceVerdict {
  verdict: "new" | "none" | "different";
  pick: number;
  what: string;
}

/**
 * The judge itself, for a bulletin's told stories (judgeUpdate) and the Page's posted ones (follow-up-judge.ts) alike:
 * what was told, against the headlines since (distinctTitles of them). "none" when the reply isn't the JSON asked
 * for; the API's errors are thrown.
 */
export async function judgeSince(told: string, headlines: { title: string; source: string }[], options: ScriptOptions): Promise<SinceVerdict> {
  const none: SinceVerdict = { verdict: "none", pick: 0, what: "" };
  if (!headlines.length) return none;
  const list = headlines.map((h, i) => `${i + 1}. ${h.title} (${h.source})`).join("\n");
  const reply = await claude(JUDGE, [{ role: "user", content: `Told before:\n${told}\n\nHeadlines since:\n${list}` }], 200, options);
  let parsed: { same?: unknown; new?: unknown; pick?: unknown; what?: unknown };
  try {
    parsed = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)) as typeof parsed;
  } catch {
    return none;
  }
  if (parsed.same === false) return { ...none, verdict: "different" };
  if (parsed.new !== true) return none;
  const pick = Number(parsed.pick);
  return { verdict: "new", pick: Number.isInteger(pick) && pick >= 1 && pick <= headlines.length ? pick - 1 : 0, what: str(parsed.what, 120) };
}

/** Headlines since a telling that the judge reads, at most: the newest. */
const JUDGE_HEADLINES = 12;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The reply as { script, short, visual }, or null when it isn't the JSON asked for. */
export function parseDraft(reply: string): { script: string; short: string; visual: BulletinVisual } | null {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(reply.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const script = str(raw.script, MAX_SCRIPT_CHARS);
  const short = str(raw.short, 80);
  const visual = visualOf(raw.visual);
  return script && short && visual ? { script, short, visual } : null;
}

const latin = (text: string) => text.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
/** The figures in a text, as plain digit runs ("১,১৪৬" → "1146"). */
export function figures(text: string): string[] {
  return (latin(text).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "").replace(/\.0+$/, "")).filter((n) => n.length > 0);
}

/** Small numbers as Bangla writes them out. নয় is left out on its own: it is far more often "not" than nine. */
const NUMBER_WORDS: Record<string, number> = { এক: 1, দুই: 2, দু: 2, তিন: 3, চার: 4, পাঁচ: 5, ছয়: 6, সাত: 7, আট: 8, নয়: 9, দশ: 10 };
const COUNTED = /(?<![\u0980-\u09FF])(এক|দুই|দু|তিন|চার|পাঁচ|ছয়|সাত|আট|নয়|দশ)(টি|টা|জন|জনের|জনকে)?(?![\u0980-\u09FF])/g;

/** The numbers a text writes as words ("দুটি রিং" → "2"), so a script that says "২টি" is not taken for an invention. */
export function spelled(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(COUNTED)) if (m[1] !== "নয়" || m[2]) found.add(String(NUMBER_WORDS[m[1]]));
  return [...found];
}

const SCALES: Record<string, number> = { হাজার: 1e3, লাখ: 1e5, লক্ষ: 1e5 };
const SCALED = /(\d+(?:\.\d+)?)\s*(হাজার|লাখ|লক্ষ)(?:\s+(\d+)(?![\d.]|\s*(?:হাজার|লাখ|লক্ষ)))?/g;

/**
 * Figures written with a scale word, as the number they mean: "১ হাজার ১৪৬" → "1146", "৫০ হাজার" → "50000". `rest` is
 * the text without them. (কোটি is left as the unit it usually is: "১,১৪৬ কোটি ডলার".)
 */
export function scaled(text: string): { values: string[]; rest: string } {
  const plain = latin(text).replace(/(\d),(?=\d)/g, "$1");
  const values: string[] = [];
  const rest = plain.replace(SCALED, (_, n: string, word: string, more?: string) => {
    values.push(String(Math.round(Number(n) * SCALES[word] + Number(more ?? 0))));
    return " ";
  });
  return { values, rest };
}

/**
 * The figures in the draft that neither the article nor the headline has: a made-up number is the worst mistake a
 * script can make. A figure counts as the article's whether it is written out ("১ হাজার ১৪৬", "দুটি") or in digits
 * ("১,১৪৬", "২টি").
 */
export function unsupportedFigures(draft: { script: string; visual: BulletinVisual }, article: string, headline: string): string[] {
  const source = `${article} ${headline}`;
  const known = new Set([...figures(source), ...scaled(source).values, ...spelled(source)]);
  const v = draft.visual;
  const shown =
    v.type === "number"
      ? [String(v.value), v.label, v.unit, ...(v.chips ?? [])]
      : v.type === "quote"
        ? [v.text, ...(v.chips ?? [])]
        : v.type === "versus"
          ? [v.title, ...(v.facts ?? []).map((f) => f.v)]
          : v.items;
  // Joined with a separator that is no figure, so two neighbours never read as one.
  const said = scaled([draft.script, ...shown].join(" | "));
  return [...new Set([...said.values, ...figures(said.rest)])].filter((n) => !known.has(n));
}

async function readArticle(link: string, fetchImpl: typeof fetch): Promise<string> {
  // As the board's own fetch asks for pages (fetchers/http.ts): some outlets answer nothing else.
  const res = await fetchImpl(link, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "bn-BD,bn;q=0.9,en;q=0.8" },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`the article answered ${res.status}`);
  return articleText(await res.text());
}

/** A script past this many words is sent back once to be shortened: it was asked for in 30. */
export const SCRIPT_WORDS = 34;
const wordsIn = (text: string) => text.trim().split(/\s+/).length;

type Turn = { role: "user" | "assistant"; content: string };

const ask = (story: BulletinStory, article: string, options: ScriptOptions, more: Turn[] = []) =>
  claude(SYSTEM, [{ role: "user", content: userMessage(story, article) }, ...more], 700, options);

async function claude(system: string, messages: Turn[], maxTokens: number, { apiKey, model = SCRIPT_MODEL, workspaceId, fetchImpl = fetch }: ScriptOptions): Promise<string> {
  const res = await fetchImpl(API, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": API_VERSION,
      "content-type": "application/json",
      ...(workspaceId ? { "anthropic-workspace-id": workspaceId } : {}),
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json().catch(() => null)) as { content?: { type: string; text?: string }[]; stop_reason?: string; error?: { message?: string } } | null;
  if (!res.ok) throw new Error(`the Claude API answered ${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}`);
  const text = (body?.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  // No text at all: the reply was cut off before any was written, or refused. Said, so the reason is in the log.
  if (!text.trim()) throw new Error(`the Claude API gave no text (${body?.stop_reason ?? "no stop reason"}; ${(body?.content ?? []).map((c) => c.type).join(", ") || "no content"})`);
  return text;
}

/**
 * The story with a script written from its article: the credited outlet's, or, when that can't be read, the first of
 * the other outlets' reports that can (that outlet is then credited, and the warnings say so). Whatever else goes
 * wrong (the API refuses, the reply isn't usable, a figure isn't in the article), the story comes back as it was, with
 * the reason.
 */
export async function writeScript(story: BulletinStory, options: ScriptOptions): Promise<ScriptResult> {
  const keep = (why: string): ScriptResult => ({ story, written: false, warnings: [why] });
  const candidates = [{ link: story.link, source: story.source, sourceId: story.sourceId }, ...(story.reports ?? [])];
  const unread: string[] = [];
  let article = "";
  let from = candidates[0];
  for (const candidate of candidates) {
    try {
      const text = await readArticle(candidate.link, options.fetchImpl ?? fetch);
      if (text.length >= MIN_ARTICLE_CHARS) {
        article = text;
        from = candidate;
        break;
      }
      unread.push(`${candidate.source}: no article text on its page`);
    } catch (e) {
      unread.push(`${candidate.source}: ${(e as Error).message}`);
    }
  }
  if (!article) return keep(`No article could be read (${unread.join("; ")}).`);
  let reply: string;
  try {
    reply = await ask(story, article, options);
  } catch (e) {
    return keep(`No script: ${(e as Error).message}.`);
  }
  let draft = parseDraft(reply);
  if (!draft) return keep("The script writer's reply wasn't usable.");
  const notes: string[] = [];
  if (wordsIn(draft.script) > SCRIPT_WORDS) {
    // Too long for a bulletin item: asked once to cut it. A shorter one that holds up replaces it; otherwise the long one stays.
    try {
      const again = parseDraft(
        await ask(story, article, options, [
          { role: "assistant", content: reply },
          { role: "user", content: `The script is ${wordsIn(draft.script)} words. Cut it to at most 28 words in two short sentences: keep the main fact and at most two figures. Reply with the same JSON object.` },
        ]),
      );
      if (again && wordsIn(again.script) < wordsIn(draft.script) && !unsupportedFigures(again, article, story.headline).length) draft = again;
    } catch {
      // The first draft stands.
    }
    if (wordsIn(draft.script) > SCRIPT_WORDS) notes.push(`The script is long (${wordsIn(draft.script)} words).`);
  }
  const made = unsupportedFigures(draft, article, story.headline);
  if (made.length) return keep(`The script had figures the article doesn't (${made.join(", ")}), so it was left out.`);
  const moved = from !== candidates[0];
  return {
    story: {
      ...story,
      ...draft,
      ...(moved
        ? {
            link: from.link,
            source: from.source,
            sourceId: from.sourceId,
            reports: candidates.filter((c) => c !== from),
          }
        : {}),
    },
    written: true,
    warnings: [...(moved ? [`Written from ${from.source}'s report and credited to it (${unread.join("; ")}).`] : []), ...notes],
  };
}

// ---------- a story on its own: a longer telling ----------

/** A story on its own is told in about this many words (half a minute of the voice), and never past LONG_WORDS_MAX. */
export const LONG_WORDS = 70;
export const LONG_WORDS_MAX = 84;
const LONG_WORDS_MIN = 36;
const LONG_SCRIPT_CHARS = 760;
// Room for the reply and for whatever the model works out first: Bangla runs to several tokens a word.
const LONG_TOKENS = 6000;

const SYSTEM_LONG = `You write a Bangla script for a short news video about one story, read aloud by a voice and shown as captions. The viewer should come away knowing the story's main points.

Rules:
- Use only facts stated in the article given. Add nothing from your own knowledge: no background, no guesses, no opinion.
- Write in standard Bangladeshi Bangla, in plain spoken news style.
- "script": five short sentences, 60 to ${LONG_WORDS} words in all. The first sentence carries the main fact; the rest give what happened, who and where, the figures, what was said or decided, and what comes next, in the order that tells the story best and only as far as the article says. No sentence repeats another. Write figures exactly as the article gives them.
- "title": 2-3 words naming the story, for the top of a list.
- "points": the story's 4 or 5 main points in the script's order, each at most 6 words, each a fact on its own (not a heading).
- Never name a person as guilty of anything the article only alleges; keep "অভিযোগ" where the article has it.

Reply with one JSON object and nothing else: {"script": "...", "title": "...", "points": ["...", "..."]}`;

export interface LongTelling {
  script: string;
  title: string;
  points: string[];
}

/** The longer telling in the writer's reply; null when it isn't usable (no JSON, no script, fewer than three points). */
export function parseLong(reply: string): LongTelling | null {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(reply.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const script = text(raw.script, LONG_SCRIPT_CHARS);
  const points = (Array.isArray(raw.points) ? raw.points.map((x) => text(x, 60)).filter(Boolean) : []).slice(0, 5);
  return script && points.length >= 3 ? { script, title: text(raw.title, 40) || "মূল তথ্য", points } : null;
}

/**
 * A story told at length for its own video (docs/bulletin.md, "One story on its own"): about LONG_WORDS words and
 * its four or five main points, from the same article its bulletin script was written from (else the first of the
 * other outlets' reports that can be read). Held to the article like the short one: a figure the article lacks and
 * the telling is refused. `why` when there is none; the caller then cuts the story from the bulletin as before.
 */
export async function writeLongScript(story: BulletinStory, options: ScriptOptions): Promise<{ telling: LongTelling } | { telling: null; why: string }> {
  const no = (why: string) => ({ telling: null, why });
  let article = "";
  const unread: string[] = [];
  for (const candidate of [{ link: story.link, source: story.source }, ...(story.reports ?? [])]) {
    try {
      const text = await readArticle(candidate.link, options.fetchImpl ?? fetch);
      if (text.length >= MIN_ARTICLE_CHARS) {
        article = text;
        break;
      }
      unread.push(`${candidate.source}: no article text on its page`);
    } catch (e) {
      unread.push(`${candidate.source}: ${(e as Error).message}`);
    }
  }
  if (!article) return no(`no article could be read (${unread.join("; ")})`);
  const first: Turn = { role: "user", content: `Headline: ${story.headline}\nOutlet: ${story.source}\n\nArticle:\n${article}` };
  let reply: string;
  try {
    reply = await claude(SYSTEM_LONG, [first], LONG_TOKENS, options);
  } catch (e) {
    return no((e as Error).message);
  }
  let telling = parseLong(reply);
  if (!telling) return no(`the writer's reply wasn't usable (${reply.replace(/\s+/g, " ").trim().slice(0, 300) || "empty"})`);
  const holds = (t: LongTelling) => !unsupportedFigures({ script: t.script, visual: { type: "points", items: t.points } }, article, story.headline).length;
  if (wordsIn(telling.script) > LONG_WORDS_MAX) {
    try {
      const again = parseLong(
        await claude(SYSTEM_LONG, [first, { role: "assistant", content: reply }, { role: "user", content: `The script is ${wordsIn(telling.script)} words. Cut it to at most ${LONG_WORDS} words in five short sentences, keeping the main facts. Reply with the same JSON object.` }], LONG_TOKENS, options),
      );
      if (again && wordsIn(again.script) < wordsIn(telling.script) && holds(again)) telling = again;
    } catch {
      // The first telling stands, if it is short enough below.
    }
    if (wordsIn(telling.script) > LONG_WORDS_MAX + 12) return no(`the script came out too long (${wordsIn(telling.script)} words)`);
  }
  if (wordsIn(telling.script) < LONG_WORDS_MIN) return no(`the script came out too short (${wordsIn(telling.script)} words) to be worth a video of its own`);
  const made = unsupportedFigures({ script: telling.script, visual: { type: "points", items: telling.points } }, article, story.headline);
  if (made.length) return no(`the script had figures the article doesn't (${made.join(", ")})`);
  return { telling };
}

/**
 * A drafted bulletin's scripts: each story's is written (`write`: writeScript), and a story whose script can't be
 * written (no article could be read, the reply wasn't usable, a figure the article lacks) gives way to the next
 * runner-up whose can, in its place. A story with no script is its headline read out and nothing more, eight seconds
 * of a bulletin, and there are runners-up for that. A runner-up is taken only if it keeps the bulletin's rules (no more
 * than `perSection` from a section, no story twice); when none can be written, the story stays as its headline, and
 * the notes say so. The stories that gave way go to the end of the runners-up, to be put back by hand.
 */
export async function writeScripts(
  picks: BulletinStory[],
  alternatives: BulletinStory[],
  write: (story: BulletinStory) => Promise<ScriptResult>,
  perSection = 2,
): Promise<{ stories: BulletinStory[]; alternatives: BulletinStory[]; notes: string[] }> {
  const stories: BulletinStory[] = [];
  const notes: string[] = [];
  const left = [...alternatives];
  const gaveWay: BulletinStory[] = [];
  const subjectsOf = (s: BulletinStory) => titleSubjects([s.headline, s.short]);
  // Whether a runner-up fits beside the stories taken so far and the picks still to come.
  const fits = (candidate: BulletinStory, at: number) => {
    const others = [...stories, ...picks.slice(at + 1)];
    return others.filter((o) => o.section === candidate.section).length < perSection && !others.some((o) => sameStory(subjectsOf(o), subjectsOf(candidate)));
  };
  for (const [i, pick] of picks.entries()) {
    const first = await write(pick);
    if (first.written) {
      stories.push(first.story);
      if (first.warnings.length) notes.push(`Story ${i + 1}: ${first.warnings.join(" ")}`);
      continue;
    }
    let taken: ScriptResult | null = null;
    for (let k = 0; k < left.length && !taken; k++) {
      if (!fits(left[k], i)) continue;
      const tried = await write(left[k]);
      // One that can't be written either stays a runner-up; the next is tried.
      if (tried.written) {
        taken = tried;
        left.splice(k, 1);
      }
    }
    if (taken) {
      stories.push(taken.story);
      gaveWay.push(pick);
      notes.push(`Story ${i + 1} is a runner-up ("${taken.story.headline}"): no script could be written for "${pick.headline}". ${first.warnings.join(" ")}${taken.warnings.length ? ` ${taken.warnings.join(" ")}` : ""}`);
    } else {
      stories.push(first.story);
      notes.push(`Story ${i + 1} is its headline only, and no runner-up's script could be written either. ${first.warnings.join(" ")}`);
    }
  }
  return { stories, alternatives: [...left, ...gaveWay], notes };
}
