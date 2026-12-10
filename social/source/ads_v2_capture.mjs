// Takes the phone screens of the live sports pages that ads_v2.mjs puts in ads 5 and 6 (into ./cap).
// Check the headlines before using them: sports only, nothing political.
import { chromium } from "playwright-core";
import fs from "node:fs";
fs.mkdirSync("cap", { recursive: true });
const OUT = "cap";
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, timezoneId: "Asia/Dhaka", colorScheme: "light", isMobile: true, hasTouch: true, ignoreHTTPSErrors: false,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
await ctx.route(/googletagmanager|google-analytics|facebook\.(net|com)|cloudflareinsights/, (r) => r.abort());
await ctx.addInitScript(() => { try { localStorage.setItem("bartaboard:tour", "seen"); localStorage.setItem("bartaboard:return-prompt", JSON.stringify({ closedAt: new Date().toISOString() })); } catch {} });
for (const [name, path] of [["sports-stand", "/bn/news/sports/"], ["sports-top", "/bn/news/sports/?view=top"], ["sports-latest", "/bn/news/sports/?view=latest"]]) {
  const page = await ctx.newPage();
  try {
    await page.goto("https://bartaboard.com" + path, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/${name}-first.png` });
    console.log(name, page.url());
  } catch (e) { console.log(name, "ERR", e.message.slice(0, 200)); }
  await page.close();
}
await browser.close();
