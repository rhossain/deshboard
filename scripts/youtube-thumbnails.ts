/**
 * Sets the thumbnail of the YouTube Shorts already on the channel that don't have the current design (docs/bulletin.md,
 * "Thumbnails on YouTube"; bulletin-thumbnail.ts): the first headline under the bulletin's time for a bulletin's
 * Short, the story's headline under its section for a story on its own. For Shorts uploaded before thumbnails were
 * set, while YouTube refused them (the channel's phone number wasn't verified until 28 December 2026), or with an
 * earlier design. Needs Chrome. Run by hand: ops.yml, task yt-thumbnails.
 *
 *   npx tsx scripts/youtube-thumbnails.ts [days=30] [--dry]
 *
 * Safe to run again: a Short whose thumbnail was set is marked (thumb "set", thumbV the design) and passed over. Stops at YouTube's
 * limit on thumbnails (429) or a refusal (403), saying how far it got.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderThumbnail } from "../src/lib/bulletin-media";
import { type Bulletin, type ChannelState, getBulletin, listBulletins, setChannel } from "../src/lib/bulletin-store";
import { THUMB_VERSION, thumbnailCard } from "../src/lib/bulletin-thumbnail";
import { apiAccessFromEnv, fromApi } from "../src/lib/social-db";
import { setShortThumbnail, shortProcessed, youtubeFromEnv } from "../src/lib/youtube-upload";

const env = process.env;
const dry = process.argv.includes("--dry");
const days = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a))) || 30;
const say = (line: string) => console.log(line);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A Short that can take a thumbnail: on YouTube (waiting for its time, or out) and without the current design. */
const wants = (c?: ChannelState): c is ChannelState & { id: string } => !!c?.id && (c.state === "posted" || c.state === "waiting") && (c.thumb !== "set" || (c.thumbV ?? 1) < THUMB_VERSION);

/** The designed thumbnail of the bulletin's own Short (`story` null) or of one story's. */
function designed(b: Bulletin, story: number | null, dir: string): Uint8Array {
  const card = thumbnailCard(Date.parse(b.scheduledAt), b.stories, story);
  if (!card) throw new Error("its story isn't in the bulletin");
  const file = path.join(dir, `thumb-${Date.now()}.jpg`);
  if (!renderThumbnail(card, file)) throw new Error("the thumbnail couldn't be rendered");
  return readFileSync(file);
}

async function main(): Promise<void> {
  const yt = youtubeFromEnv(env);
  const access = apiAccessFromEnv(env, readFileSync("wrangler.toml", "utf8"));
  if (!yt || !access) throw new Error("YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN and the database's token are needed");
    const db = fromApi(access);
  const dir = mkdtempSync(path.join(tmpdir(), "yt-thumbs-"));
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  const all = await listBulletins(db, { from, limit: 500 });

  let set = 0;
  let passed = 0;
  let stopped = "";
  for (const b of all) {
    const jobs: { what: string; id: string; image: () => Promise<Uint8Array>; mark: () => Promise<unknown> }[] = [];
    const own = b.channels.youtube;
    if (wants(own))
      jobs.push({
        what: "bulletin",
        id: own.id,
        image: async () => designed(b, null, dir),
        mark: async () => {
          // Read again first: the timed run may have moved the Short on (waiting to posted) meanwhile.
          const now = (await getBulletin(db, b.id))?.channels.youtube ?? own;
          return setChannel(db, b.id, "youtube", { ...now, thumb: "set", thumbV: THUMB_VERSION }, "ops");
        },
      });
    const clip = b.channels.clip;
    const short = clip?.youtube;
    if (clip && wants(short))
      jobs.push({
        what: `story ${clip.story + 1}`,
        id: short.id,
        image: async () => designed(b, clip.story, dir),
        mark: async () => {
          const now = (await getBulletin(db, b.id))?.channels.clip ?? clip;
          return setChannel(db, b.id, "clip", { ...now, youtube: { ...(now.youtube ?? short), thumb: "set", thumbV: THUMB_VERSION } }, "ops");
        },
      });

    for (const job of jobs) {
      const label = `${b.scheduledAt.slice(0, 16)} ${job.what} (${job.id})`;
      try {
        if (!(await shortProcessed(yt, job.id))) {
          passed++;
          say(`- ${label}: passed over (not on YouTube any more, or still processing)`);
          continue;
        }
        const image = await job.image();
        if (dry) {
          say(`- ${label}: would be set (${Math.round(image.byteLength / 1024)} KB)`);
          continue;
        }
        await setShortThumbnail(yt, job.id, image);
        await job.mark();
        set++;
        say(`- ${label}: set`);
        await sleep(1500);
      } catch (e) {
        const why = (e as Error).message;
        if (/answered (403|429)/.test(why)) {
          stopped = why;
          break;
        }
        passed++;
        say(`- ${label}: couldn't be set (${why})`);
      }
    }
    if (stopped) break;
  }
  say(`${set} thumbnail(s) set, ${passed} passed over, of ${all.length} bulletin(s) in ${days} days${stopped ? `; stopped: ${stopped}. Run it again later for the rest.` : ""}`);
  if (stopped) process.exitCode = 1;
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
