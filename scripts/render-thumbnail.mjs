#!/usr/bin/env node
// Renders a YouTube Short's thumbnail (scripts/bulletin/thumbnail.html) as a JPEG, 1080×1920:
//   node scripts/render-thumbnail.mjs --look night --chip "বুলেটিন · রাত ১০টা" --headline "…" --out thumb.jpg
// Needs Chrome (CHROME_PATH, or one of the usual places). Exits 1 when it can't.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const card = { look: flag("look", "afternoon"), chip: flag("chip", ""), headline: flag("headline", "") };
const out = path.resolve(flag("out", "thumbnail.jpg"));
if (!card.headline || !["morning", "afternoon", "evening", "night"].includes(card.look)) {
  console.error('usage: node scripts/render-thumbnail.mjs --look morning|afternoon|evening|night --chip "…" --headline "…" [--out thumbnail.jpg]');
  process.exit(2);
}

function chromePath() {
  const found = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && fs.existsSync(p));
  if (!found) throw new Error("Chrome not found: set CHROME_PATH to a Chrome or Chromium binary");
  return found;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "thumbnail-"));
const page = path.join(work, "thumbnail.html");
fs.writeFileSync(
  page,
  fs
    .readFileSync(path.join(ROOT, "scripts/bulletin/thumbnail.html"), "utf8")
    .replaceAll("__FONTS__", pathToFileURL(path.join(ROOT, "assets/fonts")).href)
    .replaceAll("__BRAND__", pathToFileURL(path.join(ROOT, "public/brand")).href)
    .replace("/*CARD*/null", () => JSON.stringify(card).replace(/</g, "\\u003c")),
);

const { chromium } = require("playwright-core");
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--font-render-hinting=none"] });
try {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  await p.goto(pathToFileURL(page).href);
  await p.waitForFunction("window.READY", null, { timeout: 20_000 });
  const ready = await p.evaluate("window.READY");
  fs.writeFileSync(out, await p.screenshot({ type: "jpeg", quality: 90 }));
  console.log(`${out}: headline at ${ready.px}px in ${ready.lines} line(s)${ready.fits ? "" : ", cut short (too long to fit)"}`);
} finally {
  await browser.close();
  fs.rmSync(work, { recursive: true, force: true });
}
