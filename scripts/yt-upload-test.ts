/**
 * Why real bulletin Shorts stay at "Processing will begin shortly" while test uploads of the same file process in a
 * minute: the same kept bulletin video sent through uploadShort with its real text and with one thing taken out at a
 * time (the link, the tags, "#Shorts", the near publish time). Each is private, watched for six minutes, then deleted.
 *
 *   npx tsx scripts/yt-upload-test.ts <media.bartaboard.com …/video.mp4> [quiet]
 *
 * quiet: two uploads of the real text only; nothing asks YouTube about the first for eight minutes (as nothing does
 * after a bulletin's upload), while the second is asked about every 30 s as usual. Then both are looked at.
 *
 * Environment: YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN; REPORT (optional, a file the findings are added to).
 */
import { appendFileSync } from "node:fs";
import { type BulletinStory, bulletinShortText } from "../src/lib/bulletin";
import { deleteShort, type Short, uploadShort, youtubeFromEnv, youtubeToken } from "../src/lib/youtube-upload";

const say = (line: string) => {
  console.log(line);
  if (process.env.REPORT) appendFileSync(process.env.REPORT, `${line}\n`);
};

async function main() {
  const url = process.argv[2] ?? "";
  const quiet = process.argv[3] === "quiet";
  if (!/^https:\/\/media\.bartaboard\.com\/bulletins\/[\w-]+\/video\.mp4$/.test(url)) throw new Error("give a https://media.bartaboard.com/bulletins/…/video.mp4 link");
  const yt = youtubeFromEnv(process.env);
  if (!yt) throw new Error("YT_CLIENT_ID, YT_CLIENT_SECRET or YT_REFRESH_TOKEN isn't set");

  const video = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const list = (await (await fetch("https://bartaboard.com/data/bulletins.json")).json()) as { bulletins?: { full?: string; at: string; slug: string; stories: BulletinStory[] }[] } | { full?: string; at: string; slug: string; stories: BulletinStory[] }[];
  const all = Array.isArray(list) ? list : (list.bulletins ?? []);
  const b = all.find((x) => x.full === url) ?? all[0];
  const at = Date.parse(b.at);
  const real = bulletinShortText(at, b.stories, `https://bartaboard.com/bulletin/${b.slug}/`);
  say(`file: ${url} (${(video.byteLength / 1e6).toFixed(1)} MB), text of the ${b.slug} bulletin`);

  const soon = Date.now() + 25 * 60_000;
  const later = Date.now() + 2 * 3600_000;
  const noLink = real.description.split("\n").filter((l) => !l.startsWith("বিস্তারিত:")).join("\n");
  const variants: [string, Short][] = quiet
    ? [
        ["real text, left alone for 8 min", { ...real, at: soon }],
        ["real text, asked about every 30 s", { ...real, at: soon }],
      ]
    : [
        ["real text, publish in 25 min (as the bulletins)", { ...real, at: soon }],
        ["real text, publish in 2 h", { ...real, at: later }],
        ["no link in the description", { ...real, description: noLink, at: soon }],
        ["no tags", { title: real.title, description: real.description, at: soon }],
        ["no #Shorts in the title", { ...real, title: real.title.replace(/\s*#Shorts$/, ""), at: soon }],
        ["plain English text", { title: "api test", description: "test", at: soon }],
      ];

  const ids: [string, string][] = [];
  for (const [name, short] of variants) {
    try {
      const { id } = await uploadShort(yt, video, short);
      ids.push([name, id]);
    } catch (e) {
      say(`✗ ${name}: ${(e as Error).message}`);
    }
  }

  const token = await youtubeToken(yt);
  const states = new Map<string, string>();
  // In quiet mode the first upload is left out of the questions until the last one.
  const asked = quiet ? ids.slice(1) : ids;
  for (let i = 0; i < (quiet ? 16 : 12); i++) {
    await new Promise((r) => setTimeout(r, 30_000));
    const last = quiet && i === 15;
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${(last ? ids : asked).map(([, id]) => id).join(",")}`, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await res.json()) as { items?: { id: string; status?: { uploadStatus?: string }; processingDetails?: { processingStatus?: string } }[] };
    for (const v of body.items ?? []) states.set(v.id, `${v.status?.uploadStatus}/${v.processingDetails?.processingStatus}`);
    console.log(`after ${(i + 1) * 30} s: ${[...states.values()].join(" ")}`);
    if (!quiet && [...states.values()].every((s) => !s.endsWith("/processing"))) break;
  }
  for (const [name, id] of ids) say(`${states.get(id)?.endsWith("/succeeded") ? "✓" : "✗"} ${name}: ${states.get(id) ?? "not found"} (${id})`);

  for (const [, id] of ids) {
    try {
      await deleteShort(yt, id);
    } catch (e) {
      say(`✗ couldn't delete ${id}: ${(e as Error).message}`);
    }
  }
  say(`deleted the ${ids.length} test uploads`);
}

main().catch((e) => {
  say(`✗ ${(e as Error).message}`);
  process.exit(1);
});
