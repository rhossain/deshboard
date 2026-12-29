/**
 * The news sources' order for the website (docs/admin.md, "The order of the news sources"): the admin's setting,
 * written by the deploy before the build to src/lib/source-order.json, which sources.ts reads, and to
 * public/data/source-order.json, the copy the next run falls back on. When the database can't be read, the live
 * site's order is kept, so a hiccup never puts the board back in the default order; with neither, the file in the
 * repository stays as it is (empty: the default order).
 *
 * Environment: CLOUDFLARE_ACCOUNT_ID and SOCIAL_DB_TOKEN; SITE_URL (default https://bartaboard.com).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { apiAccessFromEnv, fromApi } from "../src/lib/social-db";
import { queueSettings, sourceOrder } from "../src/lib/social-settings";
import { readSettings } from "../src/lib/social-store";

const env = process.env;
const SITE = env.SITE_URL?.trim() || "https://bartaboard.com";
const PUBLIC_FILE = "/data/source-order.json";
const BUILD_FILE = path.join("src", "lib", "source-order.json");

/** The order to build with, and where it came from; null when there is nothing to go by. */
async function read(): Promise<{ order: string[]; from: string } | null> {
  const access = apiAccessFromEnv(env, existsSync("wrangler.toml") ? readFileSync("wrangler.toml", "utf8") : undefined);
  if (access) {
    try {
      return { order: queueSettings(await readSettings(fromApi(access))).sourceOrder ?? [], from: "the admin's setting" };
    } catch (e) {
      console.log(`The admin's database couldn't be read (${(e as Error).message}); keeping the live site's order.`);
    }
  }
  try {
    const res = await fetch(`${SITE}${PUBLIC_FILE}`, { signal: AbortSignal.timeout(20_000) });
    if (res.ok) return { order: sourceOrder(await res.json()) ?? [], from: "the live site" };
  } catch {
    // Nothing to keep.
  }
  return null;
}

read().then((found) => {
  if (!found) return console.log(`${BUILD_FILE}: left as it is (no setting to read)`);
  const text = `${JSON.stringify(found.order)}\n`;
  writeFileSync(BUILD_FILE, text);
  const copy = path.join("public", PUBLIC_FILE);
  mkdirSync(path.dirname(copy), { recursive: true });
  writeFileSync(copy, text);
  console.log(`${BUILD_FILE}: ${found.order.length ? `${found.order.length} source(s) in the admin's order` : "the default order"} (from ${found.from})`);
});
