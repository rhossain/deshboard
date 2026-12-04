/**
 * The video bulletins for the website (src/lib/bulletin-site.ts): written to public/data/bulletins.json by the deploy,
 * before the build, from the admin's database. When the database can't be read, the live site's file is kept, so a
 * hiccup never empties the page; with neither, an empty list.
 *
 * Environment: CLOUDFLARE_ACCOUNT_ID and SOCIAL_DB_TOKEN; SITE_URL (default https://bartaboard.com).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BULLETINS_FILE, bulletinsFile, type BulletinsFile, SITE_DAYS } from "../src/lib/bulletin-site";
import { listBulletins } from "../src/lib/bulletin-store";
import { apiAccessFromEnv, fromApi } from "../src/lib/social-db";

const env = process.env;
const SITE = env.SITE_URL?.trim() || "https://bartaboard.com";
const file = path.join("public", BULLETINS_FILE);

async function read(): Promise<BulletinsFile> {
  const now = Date.now();
  const access = apiAccessFromEnv(env, existsSync("wrangler.toml") ? readFileSync("wrangler.toml", "utf8") : undefined);
  if (access) {
    try {
      const list = await listBulletins(fromApi(access), { statuses: ["ready", "posted"], from: new Date(now - SITE_DAYS * 86_400_000).toISOString(), to: new Date(now).toISOString(), limit: 200 });
      return bulletinsFile(list, now);
    } catch (e) {
      console.log(`The admin's database couldn't be read (${(e as Error).message}); keeping the live site's bulletins.`);
    }
  }
  try {
    const res = await fetch(`${SITE}${BULLETINS_FILE}`, { signal: AbortSignal.timeout(20_000) });
    if (res.ok) return (await res.json()) as BulletinsFile;
  } catch {
    // Nothing to keep.
  }
  return { generatedAt: new Date(now).toISOString(), bulletins: [] };
}

read().then((data) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
  console.log(`${file}: ${data.bulletins.length} bulletin(s)`);
});
