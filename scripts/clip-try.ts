/**
 * Tries the longer single-story video end to end with the real services and sends it to the admin's Telegram chat:
 * nothing is posted and nothing is saved. The story is the one the latest bulletin would send out on its own
 * (bulletin-channels.ts clipStoryIndex). The ops workflow's `clip-try` task runs it (docs/bulletin.md).
 *
 * Environment: ANTHROPIC_API_KEY, ELEVENLABS_API_KEY, SOCIAL_DB_TOKEN, CLOUDFLARE_ACCOUNT_ID, TELEGRAM_BOT_TOKEN,
 * TELEGRAM_ADMIN_CHAT_ID. Optional: BULLETIN_MODEL, ANTHROPIC_WORKSPACE_ID, BULLETIN_VOICE_ID, BULLETIN_VOICE_MODEL.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { clipStoryIndex } from "../src/lib/bulletin-channels";
import { listBulletins } from "../src/lib/bulletin-store";
import { apiAccessFromEnv, fromApi } from "../src/lib/social-db";
import { sendVideo, telegramFromEnv } from "../src/lib/telegram";
import { makeLongClip } from "./long-clip";

const env = process.env;
const say = (line: string) => console.log(line);

async function main(): Promise<void> {
  const access = apiAccessFromEnv(env, readFileSync("wrangler.toml", "utf8"));
  if (!access) throw new Error("the database's token is needed");
  const recent = await listBulletins(fromApi(access), { from: new Date(Date.now() - 2 * 86_400_000).toISOString(), limit: 40 });
  const b = recent.filter((x) => x.stories.length > 1 && x.stories.every((s) => s.script)).pop();
  if (!b) throw new Error("no recent bulletin to take a story from");
  const index = clipStoryIndex(b.stories) ?? 1;
  const story = b.stories[index];
  say(`- story ${index + 1} of the bulletin of ${b.scheduledAt}: ${story.headline}`);
  const dir = mkdtempSync(path.join(tmpdir(), "clip-try-"));
  const made = await makeLongClip(story, Date.parse(b.scheduledAt), dir, env, say);
  if (made.file === null) throw new Error(`not made: ${made.why}`);
  say(`- video: ${made.seconds} s`);
  say(`- script: ${made.telling.script}`);
  say(`- points: ${made.telling.points.join(" | ")}`);
  const tg = telegramFromEnv(env);
  if (!tg) return say("- Telegram isn't set up here, so it wasn't sent");
  const sent = await sendVideo(tg, readFileSync(made.file), `একক খবর (নমুনা) · ${Math.round(made.seconds)} সেকেন্ড\n${story.headline}\n\nNothing was posted. Script:\n${made.telling.script}`.slice(0, 1000));
  say(sent ? "- sent to Telegram" : "- couldn't be sent to Telegram");
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
