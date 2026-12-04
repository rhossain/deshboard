/**
 * POST /api/bulletin-play — a video bulletin played on the website (src/components/bulletin/BulletinPlayer.tsx sends
 * it once per bulletin per visit): one more play on the bulletin's count for the day (migrations/0007), nothing about
 * who played it. Only from the site's own pages, and only for a bulletin that went out. Read by the timed run into
 * the bulletin's numbers (src/lib/bulletin-stats.ts).
 */
import { fromBinding, type D1Like } from "../../src/lib/social-db";

interface Env {
  SOCIAL_DB?: D1Like;
}

const ID = /^b_[A-Za-z0-9_-]{4,40}$/;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const done = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  // Plays from bartaboard.com's own pages (and a preview of it), not from anywhere that can post here.
  const origin = request.headers.get("origin") ?? "";
  if (origin && new URL(request.url).origin !== origin) return done(403);
  if (!env.SOCIAL_DB) return done(503);
  let id = "";
  try {
    id = String(((await request.json()) as { id?: unknown }).id ?? "");
  } catch {
    return done(400);
  }
  if (!ID.test(id)) return done(400);
  const db = fromBinding(env.SOCIAL_DB);
  const out = await db.first<{ ok: number }>("SELECT 1 AS ok FROM bulletins WHERE id = ? AND status IN ('posted', 'ready')", [id]);
  if (!out) return done(404);
  const day = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
  await db.run("INSERT INTO bulletin_plays (bulletin_id, day, plays) VALUES (?, ?, 1) ON CONFLICT (bulletin_id, day) DO UPDATE SET plays = plays + 1", [id, day]);
  return done(204);
};
