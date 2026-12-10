// Bartaboard ads, second set (December 2026): seven Bangla feed ads, 1080×1350, drawn with Playwright.
// Run from a build folder that has node_modules (playwright-core, @fontsource/sora, noto-sans-bengali,
// noto-serif-bengali), kit/ (brand-kit/svg) and map-full.txt:  node ads_v2.mjs [chromium path]
// Ads 5 and 6 show real screens of the live site from cap/ (make them first: node ads_v2_capture.mjs).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(".");
const OUT = path.join(ROOT, "out-ads-v2");
fs.mkdirSync(OUT, { recursive: true });
const f = (p) => "file://" + path.join(ROOT, p);
const face = (fam, w, file) =>
  `@font-face{font-family:'${fam}';font-weight:${w};src:url('${f("node_modules/@fontsource/" + file)}') format('woff2');}`;
const FONTS = [
  ...[500, 600, 700].map((w) => face("Sora", w, `sora/files/sora-latin-${w}-normal.woff2`)),
  ...[500, 600, 700, 800].map((w) => face("Bengali", w, `noto-sans-bengali/files/noto-sans-bengali-bengali-${w}-normal.woff2`)),
  ...[700, 800, 900].map((w) => face("BnSerif", w, `noto-serif-bengali/files/noto-serif-bengali-bengali-${w}-normal.woff2`)),
].join("\n");
const MAP = fs.readFileSync(path.join(ROOT, "map-full.txt"), "utf8").trim();
const G = "#006a4e", R = "#f42a41", INK = "#0b1220", CREAM = "#f6f4ef", MINT = "#34d08a", MUTED = "#5b6470";

const css = `
${FONTS}
*{box-sizing:border-box;margin:0;padding:0}
body{width:1080px;height:1350px;overflow:hidden}
.page{position:relative;width:1080px;height:1350px;overflow:hidden;font-family:Bengali,Sora,sans-serif;color:#fff}
.abs{position:absolute}
.dark{background:radial-gradient(ellipse 90% 60% at 50% 105%,#0a5a45 0%,rgba(10,90,69,0) 70%),radial-gradient(ellipse 70% 45% at 85% -5%,#0c4a3a 0%,rgba(12,74,58,0) 70%),linear-gradient(#071a16,#04130f)}
.ink{background:radial-gradient(ellipse 80% 50% at 15% 0%,#1b2a3f 0%,rgba(27,42,63,0) 70%),radial-gradient(ellipse 70% 50% at 100% 100%,#3a0f18 0%,rgba(58,15,24,0) 70%),linear-gradient(#0b1220,#070b14)}
.pitch{background:radial-gradient(ellipse 90% 55% at 50% 0%,#0f8a66 0%,rgba(15,138,102,0) 70%),linear-gradient(#006a4e,#03382a)}
.cream{background:radial-gradient(ellipse 80% 50% at 100% 0%,#e6efe6 0%,rgba(230,239,230,0) 70%),${CREAM};color:${INK}}
.grain{position:absolute;inset:0;opacity:.07;mix-blend-mode:overlay;pointer-events:none;z-index:20}
.sq{height:1080px}
.sq .cta{bottom:62px}
.sq .top{top:62px}
.frame{position:absolute;inset:26px;border:1.5px solid rgba(255,255,255,.14);border-radius:44px;pointer-events:none;z-index:19}
.cream .frame{border-color:rgba(11,18,32,.10)}
.top{position:absolute;left:76px;right:76px;top:74px;display:flex;align-items:center;justify-content:space-between;z-index:10}
.top img{height:62px}
.tag{font-weight:600;font-size:30px;letter-spacing:.01em;padding:12px 26px;border-radius:999px;border:1.5px solid rgba(255,255,255,.28);color:rgba(255,255,255,.88);white-space:nowrap}
.cream .tag{border-color:rgba(11,18,32,.18);color:${MUTED}}
.kicker{display:inline-flex;align-items:center;gap:14px;font-weight:700;font-size:34px;letter-spacing:.02em;color:${MINT}}
.kicker i{width:44px;height:3px;border-radius:2px;background:currentColor;display:block}
.cream .kicker{color:${G}}
.h{font-family:BnSerif,Bengali,serif;font-weight:800;font-size:104px;line-height:1.24;letter-spacing:-.005em}
.h em{font-style:normal;color:${MINT}}
.cream .h em{color:${G}}
.h b{font-weight:800;color:${R}}
.sub{font-weight:500;font-size:40px;line-height:1.5;color:rgba(255,255,255,.80)}
.cream .sub{color:${MUTED}}
.cta{position:absolute;left:76px;right:76px;bottom:82px;display:flex;align-items:center;justify-content:space-between;z-index:12}
.btn{display:inline-flex;align-items:center;gap:18px;font-weight:700;font-size:40px;padding:24px 44px 24px 26px;border-radius:999px;background:#fff;color:${G};box-shadow:0 30px 60px -24px rgba(0,0,0,.6);white-space:nowrap}
.btn.g{background:${G};color:#fff;box-shadow:0 30px 50px -24px rgba(0,106,78,.7)}
.btn.url{font-family:Sora;padding-left:44px}
.btn s{flex:0 0 58px;height:58px;border-radius:50%;background:${G};display:grid;place-items:center;text-decoration:none}
.btn.g s{background:#fff}
.btn s svg{width:30px;height:30px}
.note{font-weight:600;font-size:32px;line-height:1.4;color:rgba(255,255,255,.72);text-align:right}
.cream .note{color:${MUTED}}
.pill{display:inline-block;font-weight:700;font-size:24px;padding:7px 18px;border-radius:999px;color:#fff;white-space:nowrap}
.bar{height:13px;border-radius:7px;background:#d5d9df;margin-top:15px}
.card{position:absolute;background:#fff;border-radius:28px;padding:26px 28px;color:${INK};box-shadow:0 40px 70px -30px rgba(0,0,0,.65),0 2px 0 rgba(255,255,255,.6) inset}
.glass{position:absolute;border-radius:36px;background:linear-gradient(rgba(255,255,255,.10),rgba(255,255,255,.04));border:1.5px solid rgba(255,255,255,.16);box-shadow:0 50px 90px -40px rgba(0,0,0,.7)}
`;
const GRAIN = `<svg class="grain" width="1080" height="1350"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`;
const plus = (c) => `<svg viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="3.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
const arrow = (c) => `<svg viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
const top = (dark, tag) => `<div class="top"><img src="${f(`kit/bartaboard-logo-compact-${dark ? "dark" : "light"}.svg`)}"><span class="tag">${tag}</span></div>`;
const follow = (label = "পেজটি ফলো করুন", note = "ফ্রি · প্রতি ১৫ মিনিটে<br>নতুন খবর") =>
  `<div class="cta"><span class="btn"><s>${plus("#fff")}</s>${label}</span><span class="note">${note}</span></div>`;
const visit = (url, note, green = true) =>
  `<div class="cta"><span class="btn url ${green ? "g" : ""}">${url}<s style="margin-left:6px">${arrow(green ? G : "#fff")}</s></span><span class="note">${note}</span></div>`;
const wrap = (cls, inner) => `<div class="page ${cls}">${inner}<div class="frame"></div>${GRAIN}</div>`;
const SECT = { sports: ["খেলা", "#e8452c"], ent: ["বিনোদন", "#c2417d"], tech: ["প্রযুক্তি", "#6a55d8"], biz: ["অর্থনীতি", "#a87412"], world: ["আন্তর্জাতিক", "#2f6fd6"], nat: ["জাতীয়", G] };
const newsCard = (key, { x, y, w = 330, rot = 0, bars = [92, 78, 54], z = 1, op = 1 }) => {
  const [name, color] = SECT[key];
  return `<div class="card" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg);z-index:${z};opacity:${op}">
  <span class="pill" style="background:${color}">${name}</span>${bars.map((b, i) => `<div class="bar" style="width:${b}%;${i === 0 ? "height:16px;background:#aab1bb;margin-top:20px" : ""}"></div>`).join("")}</div>`;
};
// A cricket ball: red sphere, a seam and its stitches.
const ball = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 200 200">
  <defs><radialGradient id="bg" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#ff6b78"/><stop offset=".45" stop-color="#e21f38"/><stop offset="1" stop-color="#7d0b1c"/></radialGradient>
  <clipPath id="bc"><circle cx="100" cy="100" r="96"/></clipPath></defs>
  <circle cx="100" cy="100" r="96" fill="url(#bg)"/>
  <g clip-path="url(#bc)" fill="none" stroke-linecap="round">
    <path d="M-10 62 Q100 118 210 62" stroke="#fff" stroke-opacity=".92" stroke-width="2.6"/>
    <path d="M-10 78 Q100 134 210 78" stroke="#fff" stroke-opacity=".92" stroke-width="2.6"/>
    <path d="M-10 52 Q100 108 210 52" stroke="#fff" stroke-opacity=".8" stroke-width="7" stroke-dasharray="1.6 7"/>
    <path d="M-10 88 Q100 144 210 88" stroke="#fff" stroke-opacity=".8" stroke-width="7" stroke-dasharray="1.6 7"/>
  </g>
  <ellipse cx="68" cy="52" rx="34" ry="18" fill="#fff" opacity=".16" transform="rotate(-28 68 52)"/></svg>`;

// 1 · Follow: every paper, one board (dark, fanned cards)
const ad1 = wrap("dark", `${top(true, "৫০+ পত্রিকা · ৩০+ টিভি")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker"><i></i>বাংলাদেশের খবর, এক জায়গায়</div>
  <div class="h" style="margin-top:22px">দেশের সব খবর,<br><em>এক বোর্ডে</em>।</div>
</div>
<div class="abs" style="left:140px;top:640px;width:800px;height:420px;border-radius:50%;background:radial-gradient(closest-side,rgba(52,208,138,.30),rgba(52,208,138,0))"></div>
<div class="abs" style="left:0;top:0;width:1080px;height:1350px;transform:scale(1.1);transform-origin:540px 830px">
${newsCard("world", { x: 60, y: 742, rot: -13, z: 1, op: .92 })}
${newsCard("ent", { x: 690, y: 742, rot: 13, z: 1, op: .92, bars: [88, 70, 60] })}
${newsCard("biz", { x: 200, y: 696, rot: -6, z: 2, bars: [84, 90, 48] })}
${newsCard("tech", { x: 550, y: 696, rot: 6, z: 2, bars: [90, 66, 72] })}
${newsCard("sports", { x: 355, y: 668, w: 370, z: 3, bars: [94, 80, 62, 40] })}
<div class="abs" style="left:540px;top:640px;z-index:4;width:44px;height:44px;margin-left:-22px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ff7d8a,${R} 55%,#a0122a);box-shadow:0 14px 20px -8px rgba(0,0,0,.6)"></div></div>
${follow()}`);

// 2 · Follow: video bulletins three times a day (ink, screen mock)
const ad2 = wrap("ink", `${top(true, "ভিডিও বুলেটিন")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker" style="color:#ff8f9b"><i></i>বার্তাবোর্ড বুলেটিন</div>
  <div class="h" style="margin-top:22px;font-size:100px">দিনের সব খবর,<br>দিনে <b>৩ বার</b>।</div>
</div>
<div class="glass" style="left:76px;right:76px;top:570px;height:540px;overflow:hidden;background:linear-gradient(135deg,#0d5f49,#06281f 70%)">
  <svg class="abs" style="right:-60px;top:10px;opacity:.14" width="460" height="520" viewBox="0 0 60 68"><path d="${MAP}" fill="#fff"/></svg>
  <div class="abs" style="left:40px;top:34px;display:flex;align-items:center;gap:12px;font-weight:700;font-size:28px;background:rgba(0,0,0,.35);padding:10px 22px;border-radius:999px"><i style="width:14px;height:14px;border-radius:50%;background:${R};display:block"></i>প্রতিদিনের ভিডিও বুলেটিন</div>
  <div class="abs" style="left:40px;right:40px;top:118px">
    ${[["সকাল ১০টা", "সকালের বুলেটিন"], ["বিকেল ৪টা", "বিকেলের বুলেটিন"], ["রাত ৯টা", "রাতের বুলেটিন"]].map(([t, n], i) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:26px 0;${i ? "border-top:1.5px solid rgba(255,255,255,.16)" : ""}">
      <span style="font-family:BnSerif;font-weight:800;font-size:64px;line-height:1.2">${t}</span>
      <span style="font-weight:600;font-size:30px;padding:10px 24px;border-radius:999px;${i === 0 ? `background:${R}` : "background:rgba(255,255,255,.12)"}">${n}</span></div>`).join("")}
  </div>
</div>
${follow("ফলো করুন", "শীর্ষ খবর,<br>এক ভিডিওতে")}`);

// 3 · Follow: sports (pitch green, cricket ball)
const ad3 = wrap("pitch", `${top(true, "ক্রিকেট · ফুটবল · আরও")}
<svg class="abs" style="left:0;top:0" width="1080" height="1350" viewBox="0 0 1080 1350" fill="none" stroke="#fff" stroke-opacity=".13" stroke-width="3">
  <circle cx="830" cy="840" r="330"/><circle cx="830" cy="840" r="470"/><path d="M-20 1130H1100"/><rect x="640" y="700" width="360" height="460" rx="6" stroke-opacity=".09"/></svg>
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker" style="color:#bff3dc"><i></i>খেলার পাতা</div>
  <div class="h" style="margin-top:22px">খেলার সব খবর,<br>এক পেজে।</div>
  <div class="sub" style="margin-top:26px;max-width:640px">ম্যাচ রিপোর্ট, বিশ্লেষণ, সাক্ষাৎকার: সব পত্রিকা ও টিভি থেকে, একসাথে।</div>
</div>
<div class="abs" style="right:-90px;top:600px;filter:drop-shadow(0 60px 50px rgba(0,0,0,.45))">${ball(480)}</div>
<div class="abs" style="left:76px;top:850px;display:flex;flex-direction:column;gap:18px;z-index:3">
  ${["ক্রিকেট, ফুটবল ও অন্যান্য খেলা", "৫০+ সংবাদমাধ্যম থেকে"].map((t) => `<span style="display:inline-flex;align-items:center;gap:14px;align-self:flex-start;font-weight:600;font-size:30px;padding:14px 26px;border-radius:999px;background:rgba(4,36,28,.55);border:1.5px solid rgba(255,255,255,.2)"><i style="width:12px;height:12px;border-radius:50%;background:${MINT};display:block"></i>${t}</span>`).join("")}
</div>
${follow()}`);

// A phone showing a real screen of the live site (cap/*.png, 1170 px wide, taken with capture.mjs): `w` wide,
// `h` tall, starting `skip` CSS px (of the 390-wide page) down the shot.
const phone = (shot, { x, y, w, h, skip = 0, rot = 0, z = 3 }) => `<div class="abs" style="left:${x}px;top:${y}px;width:${w + 32}px;height:${h + 32}px;z-index:${z};transform:rotate(${rot}deg);border-radius:76px;background:#0c1118;padding:16px;box-shadow:0 0 0 3px #2a323d inset,0 70px 110px -50px rgba(0,0,0,.75)">
  <div style="position:relative;height:100%;border-radius:60px;overflow:hidden;background:#f6f4ef"><div style="height:64px"></div>
  <img src="${f("cap/" + shot)}" style="display:block;width:100%;margin-top:${-Math.round((skip * w) / 390)}px">
  <div style="position:absolute;left:0;right:0;top:0;height:64px;background:#f6f4ef"></div>
  <div style="position:absolute;left:50%;top:15px;width:140px;height:38px;margin-left:-70px;border-radius:22px;background:#05080c"></div></div></div>`;
const callout = (style, big, small, color = G) => `<div class="abs" style="${style};z-index:8;background:#fff;color:${INK};border-radius:26px;padding:20px 28px;box-shadow:0 30px 50px -24px rgba(11,18,32,.5);border:1px solid #e4e7eb;white-space:nowrap">
  <div style="font-family:BnSerif;font-weight:800;font-size:44px;line-height:1.2;color:${color}">${big}</div><div style="font-weight:600;font-size:28px;color:${MUTED};margin-top:2px">${small}</div></div>`;

// 5 · Site: one story, every paper (cream, the live Top stories screen)
const ad5 = wrap("cream", `${top(false, "ফ্রি · বাংলা ও English")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker"><i></i>শীর্ষ খবর</div>
  <div class="h" style="margin-top:22px;font-size:112px">একই খবর।</div>
  <div class="h" style="font-size:76px;line-height:1.3"><em>কোন পত্রিকা কী বলছে?</em></div>
</div>
<div class="abs" style="left:190px;top:640px;width:700px;height:700px;border-radius:50%;background:radial-gradient(closest-side,rgba(0,106,78,.16),rgba(0,106,78,0))"></div>
${phone("sports-top-first.png", { x: 274, y: 580, w: 500, h: 860, skip: 352 })}
${callout("left:48px;top:800px;transform:rotate(-4deg)", "৭টি মাধ্যম", "একটি খবর")}
${callout("right:44px;top:970px;transform:rotate(3deg)", "এক নজরে", "মিলিয়ে পড়ুন", R)}
<div class="abs" style="left:0;right:0;bottom:0;height:300px;background:linear-gradient(rgba(246,244,239,0),${CREAM} 46%);z-index:7"></div>
${visit("bartaboard.com", "ফ্রি · অ্যাপ<br>লাগবে না")}`);

// 6 · Site: sports section (ink, the live Latest screen)
const ad6 = wrap("ink", `${top(true, "খেলার পাতা")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker" style="color:#ff8f9b"><i></i>ম্যাচ শেষ?</div>
  <div class="h" style="margin-top:22px;font-size:96px">সব পত্রিকার<br><em>খেলার খবর</em>, একসাথে।</div>
</div>
<div class="abs" style="right:-120px;top:600px;z-index:2;filter:drop-shadow(0 50px 50px rgba(0,0,0,.5))">${ball(400)}</div>
${phone("sports-latest-first.png", { x: 110, y: 590, w: 520, h: 860, skip: 300, rot: -3 })}
${callout("right:56px;top:985px;transform:rotate(3deg)", "প্রতি ১৫ মিনিটে", "নতুন খবর")}
<div class="abs" style="left:0;right:0;bottom:0;height:300px;background:linear-gradient(rgba(7,11,20,0),#070b14 46%);z-index:7"></div>
${visit("bartaboard.com", "খেলার সব খবর,<br>ফ্রি", false)}`);

// 7 · Bring back: add to home screen (dark, phone)
const ad7 = wrap("dark", `${top(true, "অ্যাপ স্টোর লাগবে না")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker"><i></i>প্রতিদিনের অভ্যাস</div>
  <div class="h" style="margin-top:22px;font-size:98px">হোম স্ক্রিনে রাখুন।<br><em>এক ট্যাপে</em> সব খবর।</div>
</div>
<div class="abs" style="left:230px;top:600px;width:620px;height:900px;border-radius:84px;background:#0c1118;padding:18px;box-shadow:0 0 0 3px #2a323d inset,0 60px 100px -40px rgba(0,0,0,.8)">
  <div style="position:relative;height:100%;border-radius:68px;overflow:hidden;background:linear-gradient(160deg,#16364a,#0c2a22 60%,#06130f)">
    <div style="position:absolute;left:50%;top:16px;width:150px;height:40px;margin-left:-75px;border-radius:22px;background:#05080c"></div>
    <div style="position:absolute;left:48px;right:48px;top:110px;display:grid;grid-template-columns:repeat(4,1fr);gap:58px 30px">
      ${[0, 1, 2, 3, 4].map(() => `<div style="aspect-ratio:1;border-radius:26px;background:rgba(255,255,255,.13)"></div>`).join("")}
      <div style="position:relative;aspect-ratio:1;border-radius:26px;background:#fff;display:grid;place-items:center;box-shadow:0 0 0 6px rgba(52,208,138,.95),0 0 60px 18px rgba(52,208,138,.55)"><img src="${f("kit/bartaboard-mark.svg")}" style="width:72%">
        <span style="position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:14px;font-family:Sora;font-weight:600;font-size:24px;color:#fff;white-space:nowrap">Bartaboard</span></div>
      ${[0, 1, 2, 3, 4, 5].map(() => `<div style="aspect-ratio:1;border-radius:26px;background:rgba(255,255,255,.13)"></div>`).join("")}
    </div>
  </div>
</div>
<div class="abs" style="left:0;right:0;bottom:0;height:330px;background:linear-gradient(rgba(4,19,15,0),#04130f 55%);z-index:6"></div>
${visit("bartaboard.com", "ফ্রি · ইনস্টল<br>ছাড়াই", false)}`);

// 8 · Bring back: what happened today (emerald, numbered list)
const BN = ["১", "২", "৩", "৪", "৫"];
const row = (i, key, w, n) => `<div style="display:flex;align-items:center;gap:24px;padding:15px 0;${i ? "border-top:1.5px solid #eef0f3" : ""}">
  <span style="flex:0 0 58px;font-family:BnSerif;font-weight:800;font-size:54px;line-height:1;color:${i === 0 ? R : "#c3c9d1"}">${BN[i]}</span>
  <div style="flex:1"><span class="pill" style="background:${SECT[key][1]};font-size:21px;padding:5px 15px">${SECT[key][0]}</span><div class="bar" style="width:${w}%;margin-top:12px;height:15px;background:#aab1bb"></div></div>
  <span style="font-weight:700;font-size:24px;color:${MUTED};white-space:nowrap">${n}টি মাধ্যম</span></div>`;
const ad8 = wrap("pitch", `${top(true, "প্রতি ১৫ মিনিটে হালনাগাদ")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker" style="color:#bff3dc"><i></i>আজকের শীর্ষ খবর</div>
  <div class="h" style="margin-top:22px;font-size:124px">আজ কী ঘটল<b style="color:#ffd7dc">?</b></div>
  <div class="sub" style="margin-top:14px">সব পত্রিকার শীর্ষ খবর, এক নজরে।</div>
</div>
<div class="card" style="left:76px;right:76px;top:560px;padding:14px 38px 16px;z-index:3">
  ${row(0, "nat", 90, "১৬")}${row(1, "sports", 76, "১২")}${row(2, "biz", 82, "৯")}${row(3, "world", 68, "৮")}${row(4, "ent", 74, "৭")}
</div>
${visit("bartaboard.com", "এখনই দেখুন<br>ফ্রি", false)}`);

// 9 · Site: TV news videos page (ink, a wall of channel tiles; no play buttons, they would not work in an image)
const CH = [["যমুনা টিভি", "#e8452c"], ["সময় টিভি", "#2f6fd6"], ["চ্যানেল ২৪", "#e8a317"], ["একাত্তর টিভি", "#34d08a"], ["ইনডিপেনডেন্ট", "#c2417d"], ["এনটিভি", "#16a37a"],
  ["ডিবিসি নিউজ", "#6a55d8"], ["এটিএন বাংলা", "#e8452c"]];
const tvIcon = (c) => `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M8 21h8M9 3l3 3 3-3"/></svg>`;
const tile = ([n, c]) => `<div style="position:relative;height:132px;border-radius:26px;padding:18px 24px;background:linear-gradient(rgba(255,255,255,.11),rgba(255,255,255,.05));border:1.5px solid rgba(255,255,255,.16);overflow:hidden">
  <i style="position:absolute;left:0;top:0;bottom:0;width:8px;background:${c};display:block"></i>
  <div style="display:flex;align-items:center;gap:10px;font-weight:600;font-size:22px;color:rgba(255,255,255,.66)">${tvIcon(c)}<span>সংবাদ ভিডিও</span></div>
  <div style="font-weight:700;font-size:35px;margin-top:8px;white-space:nowrap">${n}</div></div>`;
const ad9 = wrap("ink", `${top(true, "৩০+ টিভি চ্যানেল")}
<div class="abs" style="left:76px;right:76px;top:200px">
  <div class="kicker" style="color:#ff8f9b"><i></i>টিভি সংবাদ ভিডিও</div>
  <div class="h" style="margin-top:22px;font-size:108px">সব টিভির খবর,<br><em>এক পেজে</em>।</div>
  <div class="sub" style="margin-top:22px">চ্যানেল ঘোরাতে হবে না। সব ভিডিও একসাথে।</div>
</div>
<div class="abs" style="left:76px;right:76px;top:650px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px">
  ${CH.map(tile).join("")}
  <div style="height:132px;border-radius:26px;display:grid;place-items:center;background:${R};font-weight:700;font-size:34px;box-shadow:0 30px 50px -24px rgba(244,42,65,.7)">+ আরও ২৩টি</div>
</div>
${visit("bartaboard.com", "ভিডিও পাতা<br>ফ্রি", false)}`);

// Square (1080×1080) versions of the three follow ads: Meta's Page-visit ads flag a 4:5 image on its own.
const slotRow = ([t, n], i) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:17px 0;${i ? "border-top:1.5px solid rgba(255,255,255,.16)" : ""}">
  <span style="font-family:BnSerif;font-weight:800;font-size:56px;line-height:1.2">${t}</span>
  <span style="font-weight:600;font-size:28px;padding:9px 22px;border-radius:999px;${i === 0 ? `background:${R}` : "background:rgba(255,255,255,.12)"}">${n}</span></div>`;
const ad1s = wrap("dark sq", `${top(true, "৫০+ পত্রিকা · ৩০+ টিভি")}
<div class="abs" style="left:76px;right:76px;top:168px">
  <div class="kicker"><i></i>বাংলাদেশের খবর, এক জায়গায়</div>
  <div class="h" style="margin-top:14px;font-size:94px">দেশের সব খবর,<br><em>এক বোর্ডে</em>।</div>
</div>
<div class="abs" style="left:140px;top:470px;width:800px;height:380px;border-radius:50%;background:radial-gradient(closest-side,rgba(52,208,138,.30),rgba(52,208,138,0))"></div>
<div class="abs" style="left:0;top:0;width:1080px;height:1350px;transform:translateY(-128px) scale(.94);transform-origin:540px 800px">
${newsCard("world", { x: 60, y: 742, rot: -13, z: 1, op: .92 })}
${newsCard("ent", { x: 690, y: 742, rot: 13, z: 1, op: .92, bars: [88, 70, 60] })}
${newsCard("biz", { x: 200, y: 696, rot: -6, z: 2, bars: [84, 90, 48] })}
${newsCard("tech", { x: 550, y: 696, rot: 6, z: 2, bars: [90, 66, 72] })}
${newsCard("sports", { x: 355, y: 668, w: 370, z: 3, bars: [94, 80, 62, 40] })}
<div class="abs" style="left:540px;top:640px;z-index:4;width:44px;height:44px;margin-left:-22px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ff7d8a,${R} 55%,#a0122a);box-shadow:0 14px 20px -8px rgba(0,0,0,.6)"></div></div>
${follow()}`);
const ad2s = wrap("ink sq", `${top(true, "ভিডিও বুলেটিন")}
<div class="abs" style="left:76px;right:76px;top:168px">
  <div class="kicker" style="color:#ff8f9b"><i></i>বার্তাবোর্ড বুলেটিন</div>
  <div class="h" style="margin-top:14px;font-size:90px">দিনের সব খবর,<br>দিনে <b>৩ বার</b>।</div>
</div>
<div class="glass" style="left:76px;right:76px;top:478px;height:398px;overflow:hidden;background:linear-gradient(135deg,#0d5f49,#06281f 70%)">
  <svg class="abs" style="right:-50px;top:0;opacity:.14" width="350" height="398" viewBox="0 0 60 68"><path d="${MAP}" fill="#fff"/></svg>
  <div class="abs" style="left:40px;right:40px;top:26px">
    ${[["সকাল ১০টা", "সকালের বুলেটিন"], ["বিকেল ৪টা", "বিকেলের বুলেটিন"], ["রাত ৯টা", "রাতের বুলেটিন"]].map(slotRow).join("")}
  </div>
</div>
${follow("ফলো করুন", "শীর্ষ খবর,<br>এক ভিডিওতে")}`);
const ad3s = wrap("pitch sq", `${top(true, "ক্রিকেট · ফুটবল · আরও")}
<svg class="abs" style="left:0;top:0" width="1080" height="1080" viewBox="0 0 1080 1080" fill="none" stroke="#fff" stroke-opacity=".13" stroke-width="3">
  <circle cx="850" cy="660" r="290"/><circle cx="850" cy="660" r="420"/><path d="M-20 890H1100"/></svg>
<div class="abs" style="left:76px;right:76px;top:168px">
  <div class="kicker" style="color:#bff3dc"><i></i>খেলার পাতা</div>
  <div class="h" style="margin-top:14px;font-size:94px">খেলার সব খবর,<br>এক পেজে।</div>
</div>
<div class="abs" style="right:-80px;top:470px;filter:drop-shadow(0 50px 44px rgba(0,0,0,.45))">${ball(400)}</div>
<div class="abs" style="left:76px;top:520px;display:flex;flex-direction:column;gap:16px;z-index:3">
  ${["ম্যাচ রিপোর্ট ও বিশ্লেষণ", "ক্রিকেট, ফুটবল ও অন্যান্য খেলা", "৫০+ সংবাদমাধ্যম থেকে"].map((t) => `<span style="display:inline-flex;align-items:center;gap:14px;align-self:flex-start;font-weight:600;font-size:30px;padding:13px 26px;border-radius:999px;background:rgba(4,36,28,.55);border:1.5px solid rgba(255,255,255,.2)"><i style="width:12px;height:12px;border-radius:50%;background:${MINT};display:block"></i>${t}</span>`).join("")}
</div>
${follow()}`);

const IMAGES = [
  ["bartaboard-v2-1-follow-all-news", ad1],
  ["bartaboard-v2-2-follow-bulletin", ad2],
  ["bartaboard-v2-3-follow-sports", ad3],
  ["bartaboard-v2-5-site-one-story", ad5],
  ["bartaboard-v2-6-site-sports", ad6],
  ["bartaboard-v2-7-back-home-screen", ad7],
  ["bartaboard-v2-8-back-today", ad8],
  ["bartaboard-v2-9-site-tv-videos", ad9],
  ["bartaboard-v2-1-follow-all-news-1080x1080", ad1s, 1080],
  ["bartaboard-v2-2-follow-bulletin-1080x1080", ad2s, 1080],
  ["bartaboard-v2-3-follow-sports-1080x1080", ad3s, 1080],
];
const browser = await chromium.launch({ executablePath: process.argv[2] || "/opt/pw-browsers/chromium", args: ["--allow-file-access-from-files"] });
const pg = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
for (const [name, body, h = 1350] of IMAGES) {
  const file = path.join(OUT, `${name}.html`);
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`);
  await pg.goto("file://" + file);
  await pg.evaluate(() => document.fonts.ready);
  await pg.waitForTimeout(300);
  await pg.screenshot({ path: path.join(OUT, `${name}.png`), clip: { x: 0, y: 0, width: 1080, height: h } });
  console.log(name);
}
await browser.close();
