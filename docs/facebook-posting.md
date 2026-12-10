# Posting to the Facebook Page

The deploy posts the day's most covered stories to Bartaboard's Facebook Page
([facebook.com/bartaboard.bd](https://www.facebook.com/bartaboard.bd)) by itself, through Facebook's Page API. It
runs in the same GitHub Actions job as the news fetch, after the site is uploaded, so every post's link already
works. Paid ads are a different plan: [promotion.md](promotion.md).

- What to post: `src/lib/page-posts.ts` (headlines, and when), `src/lib/page-video-posts.ts` (videos)
- Posting it: `scripts/post-facebook.ts`, run by `.github/workflows/deploy.yml` (step "Post to the Facebook Page")
- Reviewing it first: the admin and its Telegram bot, [admin.md](admin.md) (`FB_QUEUE`)

## What gets posted

**When.** Ten posts a day, at set times of the Dhaka day:

| Time | Post |
| --- | --- |
| 08:00 | 5 headlines (carousel) |
| 09:15 | video |
| 10:30 | 5 headlines (carousel) |
| 12:00 | video |
| 13:00 | roundup of 5 videos |
| 16:00 | 5 headlines (carousel) |
| 17:30 | video |
| 19:00 | 5 headlines (carousel) |
| 21:00 | roundup of 5 videos |
| 22:30 | 5 headlines (carousel) |

A headline story breaking between those times (8 or more outlets within 90 minutes of its first headline) is posted
at once, at most twice a day. No two posts are less than 45 minutes apart. The deploy runs every 15 minutes, so a
post goes out within about 15 minutes of its time. After two weeks, Page Insights shows when the Page's readers are
actually online; the `FB_SLOTS` variable replaces the table: times, each five headlines unless followed by `news`
(one headline), `video` (one video) or `roundup` (five videos): `08:00, 09:15 video, 13:00 roundup, 21:30`.

### Headlines

**Five at a time.** Each headline time posts a carousel of the five most covered stories that pass the rules below,
each card from a **different outlet**, at most **two from one section**, opinion never. The cards link each story's
short link (`bartaboard.com/s/…`) with the article's own picture; the post itself links the board (`/bn/`), and its
text numbers the five as the carousel has them:

```
রাতের শীর্ষ ৫ খবর

১. বিমানের দাম্মাম ও রিয়াদগামী সব ফ্লাইট ১৮ অক্টোবর পর্যন্ত স্থগিত — যুগান্তর
২. …
```

With fewer than five stories, or if Facebook refuses the carousel, one headline goes out instead, chosen as below.
Breaking news is always one headline.

**Which story.** The story the most outlets are reporting lately (the Top stories ranking), if it:

- is in Bangla, and reported by **3 or more outlets**. A headline only one outlet has is too often a rumour, a
  scoop or a slant;
- is **still being reported**: its newest headline is under 2 hours old, its first under 12;
- wasn't posted in the last 24 hours, as the same headlines or as **another story about the same thing** (see
  "Same story, told another way" below);
- has **no sensitive words** in any of its headlines: sexual violence, suicide, graphic violence (কুপিয়ে, গলা কেটে,
  জবাই…), acid attacks, and pages that aren't news (রাশিফল, prayer times). The list is `SENSITIVE_BN` and
  `SENSITIVE_EN`;
- for a single headline, keeps its section under the **daily cap**: national 3, crime 1, other sections 2, opinion
  never. A story from the same section as the post before counts half, so sections take turns (carousels mix
  sections instead: two at most from one);
- has a headline **with a picture** in the share index (posts without one get a bare preview, so the story waits).

**Which outlet.** Of the story's headlines with a picture, the one from the outlet credited **least recently**. Over a
week every paper gets its turn, rather than the same few big ones: the Page is even-handed, as the board is.

**A single post.** The headline, then the outlet and how many others report it, linking the headline's short link
(`bartaboard.com/s/…`). The link's preview shows the headline, the outlet's picture and "also reported by N other
outlets"; it opens Bartaboard's share page, with a button to the article. It goes out only once it passes the
checks below. No article text, and no summary: the headline is the outlet's own.

```
সাবেক উপমন্ত্রী বীর মুক্তিযোদ্ধা আব্দুল হাই আর নেই

সংবাদ · আরও ২১টি সংবাদমাধ্যমেও এই খবর
https://bartaboard.com/s/261015-1npk6zjl
```

### Videos

TV channels' news videos from the Videos view (the channels' YouTube uploads). Each post links Bartaboard's page for
the video (`bartaboard.com/s/youtu.be/…`), which plays it there; its preview shows YouTube's thumbnail. Videos are
never downloaded or uploaded to the Page: the footage is the channels', and linking to it is what they publish it for.

**A video post** (09:15, 12:00, 17:30) is the video story most covered and watched lately, if:

- **2 or more channels** have it, and the newest is under 3 hours old;
- **no sensitive words** in any of its titles, the same list as headlines. Channels mask such words ("ধ/র্ষ/ণ",
  "আ গু ন"); they are unmasked first;
- neither its videos nor its subject were posted in the last 24 hours, **as a video or as a headline**: the Page
  doesn't post a fire as a headline at 10:30 and as a video at 12:00.

It credits the story's channel credited least recently (of its videos from the last 6 hours), the most watched among
equals.

### Same story, told another way

Outlets and channels tell one story in many ways, and grouping can split it in two: on 16 October the 12:00 video
("নিরাপত্তা নিয়ে নেই শঙ্কা, ঝুঁকি মোকাবেলায় প্রস্তুত আইনশৃঙ্খলা বাহিনী") and the 17:30 one ("মহাষষ্ঠীতে দুর্গোৎসব শুরু,
মণ্ডপ ঘিরে নিরাপত্তা শঙ্কা নেই: ডিএমপি কমিশনার") were the same news, from two groups whose leads share only two words.
So a story counts as posted when:

- **any** of its titles is about the same thing as **any** title of a story posted in the last 24 hours: half or more
  of the shorter title's words are in the other, two at least, and **one of them is a word of the story's own** (a
  name, a place, a thing), not just the two leads;
- the news's **common words** don't make two stories one by themselves (`COMMON` in `src/lib/page-posts.ts`: offices,
  parties, countries, "গ্রেপ্তার", "মৃত্যু", "জন", "কার্যক্রম নিষিদ্ধ আওয়ামী লীগ"…): two arrests, two tolls or two
  former MPs are two stories. Dates and small numbers never count. Add to the list when a new stock phrase starts
  joining stories that aren't one;
- the posted story is taken **as it is now**: the titles it has gathered since it was posted (more outlets, other
  channels' takes) count too, as headlines and as videos, when they are about what was posted;
- a word and its compound or longer form are one word ("শঙ্কা" in "আশঙ্কা"; five letters or more, so "এমপি" isn't in
  "ডিএমপি"), each counted once; words that say nothing about the story ("ঘিরে", "উপলক্ষে", "শুরু", "চলছে") don't count.

The same rule keeps a carousel's cards about different things. It doesn't hold back a story that only shares the
occasion: a Puja celebration story still goes out after a Puja security one.

**Follow-ups.** News that has moved on can go out again, but never within **8 hours** of its last post. After 8
hours (and up to the 24 hours the repeat rule covers), the same story goes out again only when:

- **3 more outlets** (2 more channels, for a video) have reported it since the last post, **and**
- **Claude finds a new development** in those reports' headlines, read against the headlines from before the post
  (`src/lib/follow-up-judge.ts`, the same judge as the bulletins'): an arrest, a verdict, a changed toll, a decision.
  The same facts in other words are not news, and a story still in the news always has three outlets writing about it.

The post links the report of the news, never one posted before, and its headline is marked **"আপডেট: "** in the text
and on its card. A carousel carries **one follow-up at most**. If the judge finds the story is a different one after
all (its words matched an earlier post's, the events don't), it goes out as any new story. A story with nothing new
waits out the 24 hours.

The judge needs `ANTHROPIC_API_KEY` in the posting step (`deploy.yml`; `BULLETIN_MODEL` and `ANTHROPIC_WORKSPACE_ID` as
for the bulletins). Without it, or when the API doesn't answer, a story comes back only when it is in the news again
in a big way: **8 more outlets** (4 channels). Rulings are kept in `.social/follow-ups.json` with the history, by the
story and its reports since, so a draft refreshed every run asks once. The run's log says what was ruled ("Follow-up:
posted before, 6 reports since: … → nothing new"), and its note says when a post is a follow-up.

**The daily round.** Some news comes every day in the same words with the day's numbers: "৮ জেলায় ১২৬ প্লাটুন বিজিবি
মোতায়েন", "ডিএমপির অভিযানে ২৪ ঘণ্টায় গ্রেপ্তার ৫১৮", "হাম উপসর্গে আরও ৫ মৃত্যু", "টিভিতে আজকের খেলা". Every outlet carries
it, so it ranks high every day, and the repeat rule's 24 hours never catch what comes back a day later. A story whose
title, numbers and dates aside, was already posted on **two of the four days before** is left out (`isRoutine` in
`src/lib/page-posts.ts`; the titles must be the same but for a word, so a running story, whose titles change from day
to day, isn't caught). After a few days' rest it goes out again. It can always be added by hand in the admin.

```
গাজীপুরে বকেয়া বেতনের দাবিতে শ্রমিকদের মহাসড়ক অবরোধ

সময় টিভি · আরও ৬টি চ্যানেলেও এই খবর
https://bartaboard.com/s/youtu.be/89OZbHgCD2Y
```

**A roundup** (13:00, 21:00) is a carousel: the top five video stories since the last roundup (8 hours at most), one
card each, **every card from a different channel** and about a different thing. Stories two or more channels have
come first; a video only one channel has can fill in when it is much watched (2,000 views an hour). Each card links
the video's Bartaboard page, with its thumbnail, title and channel; the post's own link is the Videos page
(`/bn/videos/`). Its text numbers the five as the carousel has them:

```
দুপুরের শীর্ষ ৫ ভিডিও খবর

১. গাজীপুরে বকেয়া বেতনের দাবিতে শ্রমিকদের মহাসড়ক অবরোধ — সময় টিভি
২. ড্রাগ ইন্টারন্যাশনালে আগুনের পর বন্ধ উৎপাদন, গঠন হবে তদন্ত কমিটি — যমুনা টিভি
৩. আমানতকারীদের ১৮৮ কোটি টাকা ফেরত দিচ্ছে ন্যাশনাল ব্যাংক — চ্যানেল ২৪
৪. সারা দেশের মণ্ডপগুলোতে চলছে শেষ মুহূর্তের প্রস্তুতি — এখন টিভি
৫. বিএনপির সাবেক উপমন্ত্রী আব্দুল হাই মারা গেছেন — দেশ টিভি নিউজ
```

With fewer than three stories, a video post goes out instead. So does it if **Facebook refuses the carousel**:
carousels of links (`child_attachments`) are allowed only for links the Page can show as its own, which is what
**domain verification** (below) is for. Until bartaboard.com is verified, expect the roundups to come out as video
posts; the run's summary says so ("Roundup not posted …; posting a video instead").

### The cards' pictures

Carousel cards are square, and Facebook fetches each card's picture itself. Outlets' pictures used to come out
**blurry or broken** there: small thumbnails blown up (Daily Bangladesh's feed pictures are 300×169, Prothom Alo's 280
across, TBS's and RTV's 600×315), WebP files behind a `.jpg` name (Channel i's), photos framed by the outlet's own
banner whose words the square cut in half (Channel 24's "PLATE", Dhaka Post's, NTV's, Jugantor's, The Daily Star's,
bdnews24's strip), the outlet's logo standing in for a photo.

So Bartaboard makes each card's picture itself (`src/lib/card-pictures.ts`) and Facebook gets that:

1. **The best copy.** Where an outlet's addresses say how, its larger, unbranded copy of the same photo is tried first
   (Channel 24 without `/PLATE/`, Daily Bangladesh without `/SM/`, Dhaka Post without `/og-image/`, Drupal sites
   without `/styles/…/public/`, YouTube's 1280×720 thumbnail before the letterboxed 480×360 one, …), then the picture
   as the feed gave it. A copy that doesn't answer with a good picture is passed over.
2. **Checked.** It must load and decode whole (a cut-off file is refused rather than shown half grey), be at least
   **400 pixels each way** after any bars around it are trimmed, and be a photo: not named as a logo or placeholder,
   and not mostly one flat colour.
3. **Made square.** Cropped to 1080×1080 around what matters in it (faces, colour, detail), and saved as a plain JPEG.
4. **Served from Bartaboard**, at `bartaboard.com/fb/<key>.jpg` (`functions/fb`), from the admin's database where
   Instagram's pictures are kept; deleted after four days (Facebook keeps its own copy once a post is made).

A picture that fails is a card that fails (below): the headline is left out and the pick made again. Drafts show the
made pictures in the admin; cards added in the admin get theirs just before the post goes out. If the database can't
be reached, cards keep the outlet's (checked) pictures. Locally (`--site`), the pictures are written to
`.social/fb-cards/` to look at.

### Checked before anything goes out

Every post, and every card of a carousel, is checked from the run just before it is made (`src/lib/post-checks.ts`).
Nothing goes out with a missing or broken part:

| Checked | Fails when |
| --- | --- |
| The Bartaboard link, read as Facebook's crawler reads it | it doesn't answer, redirects (a video gone from YouTube), shows the site's fallback card, or shows a different headline or video title than the post's. Read four times over a minute before giving up, in case the upload isn't everywhere yet |
| A card's picture (see above) | no copy of it loads and decodes whole as a photo at least 400 pixels each way: too small, cut off, the outlet's logo or a flat graphic |
| A single post's picture, from its link's page | it doesn't load, isn't a picture, is the site's stand-in picture, or is smaller than 200×150 (or 2 KB) |
| The video, on YouTube | it is private or gone, or its channel doesn't let other sites play it (Bartaboard plays it on its own page) |
| The article, at the outlet | the outlet has taken it down (404 or 410). Other answers pass: some outlets refuse GitHub's servers |
| The text | the post's text, a headline, title, outlet or channel name is empty or has a gap ("undefined", "null") |
| The carousel | it has fewer cards than it should (5 headlines; 3 videos at least), or a card lacks its link, title, outlet or picture; or the page the post links (`/bn/`, `/bn/videos/`) doesn't answer |

**A card that fails is left out** and the pick made again without it: the next story in line, or the same story from
another outlet or channel, takes its place (four tries). If a carousel can't be filled with cards that pass, a single
post goes out instead, checked the same way; if nothing passes, **nothing is posted** and the next run (15 minutes
later) tries again. Each card left out is a warning on the run ("Left out of the headlines carousel: …"), so a source
whose pictures keep failing shows up there.

Then, for a single post, Facebook is asked to read the link afresh. With the app token set (FB_APP_ID and
FB_APP_SECRET, below), the post is made only once Facebook's own read shows the headline too, and single posts whose
preview wasn't confirmed are read again on later runs, which corrects the preview on the post itself.

## Turning it on: `FB_POSTING`

A repository variable (GitHub → Settings → Secrets and variables → Actions → Variables), in lower case:

| `FB_POSTING` | What happens |
| --- | --- |
| unset or `off` | Nothing. The posting steps are skipped. |
| `dry` | Each run picks as it would, posts nothing, and writes the pick to the run's summary page (Actions → the Deploy run → Summary). Needs no Facebook token: use it to judge the picks for a few days. |
| `review` | Each post is **scheduled 45 minutes ahead** of its time. It appears in Meta Business Suite → Content → Scheduled, where it can be edited or deleted before it goes out. A deleted post isn't replaced. |
| `on` | Posts at once. |

Setting it back to `off` stops posting from the next run (within 15 minutes); posts already scheduled in review
stay scheduled, so delete those in Business Suite if needed.

Suggested: `dry` for two or three days, then `review` for two weeks, then `on` once the picks are trusted.

### Going straight to `review`

Skipping the dry run is safe: in `review` nothing goes out without 45 minutes in which it can be deleted. The picks
are then judged on the Page instead of in the runs' summaries.

- **The first post comes soon.** A slot is acted on from 45 minutes before its time until 15 minutes after it, so
  switching shortly before a slot schedules that one; when the run is already late, it is scheduled 15 minutes from
  the run instead (never sooner, which is as close as Facebook allows). Each later post is scheduled about 45 minutes
  ahead of its time (the 19:00 headline around 18:15, the 21:00 roundup around 20:15).
- **Where to check:** Meta Business Suite → Content → **Scheduled**. A post deleted there before its time doesn't go
  out, and nothing replaces it in that slot.
- **Breaking stories** (8 or more outlets within 90 minutes) are scheduled only 15 minutes ahead, at most twice a day:
  less time to catch them.
- **Dry runs don't count.** Their picks are left out of the history once posting is real, so the repeat, per-day and
  outlet-turn rules start fresh.

On the first day, look at:

- the first post: its preview on the Page shows the headline and the outlet's picture;
- the first roundup (13:00 or 21:00): five slides, or the run's note that Facebook refused the carousel and a video
  post went out instead (see Videos above: the domain must be verified, with the Page connected to it).

To stop everything: `FB_POSTING` to `off` (from the next run, within 15 minutes), and delete what is still in
Scheduled in Business Suite.

## One-time setup in Meta

A Page access token that doesn't expire, made by a **system user** of the Bartaboard business portfolio (the one that
already has the Pixel). It belongs to the business, not to a person, so it keeps working if someone's password
changes or they leave.

1. **An app.** [developers.facebook.com](https://developers.facebook.com/apps) → Create app. Name it "Bartaboard
   poster", pick the use case for managing a Page's content (“Manage everything on your Page”), and connect it to the
   Bartaboard business portfolio.
2. **Make it live.** First, in **App settings → Basic**, fill in the privacy policy URL
   (`https://bartaboard.com/privacy/`), the terms of service URL (`https://bartaboard.com/terms/`), a category
   (News) and an app icon, and save. Then, in the app's left-hand menu, open **Publish** (an app made from use cases,
   as this one is, has no App mode switch any more). It lists what is still missing; when the list is clear, click
   **Go live**. (An older app, made by app type, has an **App Mode** switch in the bar at the top instead.) While an
   app is in development, only people with a role on it can use it. No App Review is needed for this: the app only
   posts to a Page of its own business, with the business's own system user.
3. **A system user.** [business.facebook.com](https://business.facebook.com/settings) → Business settings → Users →
   System users → Add, an **Admin** system user called "bartaboard-poster". Then Assign assets → Pages → the
   Bartaboard Page, with **full control** (or at least "Create content").
4. **Its token.** On the system user, Generate new token → the app from step 1 → token expiry **Never** →
   permissions `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`. Copy the token.
5. **The Page's id.** Business settings → Accounts → **Pages** → Bartaboard: the number under its name (or the
   Page's About → Page transparency).
6. **GitHub.** Repository → Settings → Secrets and variables → Actions:
   - secret `FB_PAGE_TOKEN`: the system user's token from step 4. Each run asks Facebook for the Page's own token
     with it, so there is no separate Page token to make. (A Page's own token works here too, if you have one.)
   - variable `FB_PAGE_ID`: the Page's id from step 5;
   - variable `FB_POSTING`: `dry`, then `review`, then `on` (above).
   - variable `FB_APP_ID` and secret `FB_APP_SECRET`: the app's App ID and App secret (developers.facebook.com → the
     app → App settings → Basic; "Show" next to App secret). Optional, but without them Facebook can't be asked to
     re-read a link (it takes that only from an app token), so a post's preview can't be checked or corrected.

   If step 4 says "No permissions available", the system user has no role on the app: Business settings → Accounts →
   **Apps** → the app (add it with "Connect an app ID" if it isn't listed) → **Assign people** → the system user,
   with full control. If a permission is still missing from the list, add the Page use case ("Manage everything on
   your Page") under the app's **Use cases** on developers.facebook.com.

The token is a password to the Page: only ever in the GitHub secret, never in the code, a chat or a document.

Also worth doing once, for the Page and the site:

- **Domain verification** (Business settings → Brand safety → Domains → Add `bartaboard.com`): pick the DNS TXT
  record and add it in Cloudflare's DNS (keep it there: Meta checks it again now and then), then **Connect assets**
  on the domain and pick the Page. It proves
  Bartaboard's links are the Page's own, lets the business control how they are previewed, and is what the video
  roundups' carousels need.
- The Page's **"Visit website"** button to `https://bartaboard.com/bn/`, and a **pinned post** saying what
  Bartaboard is, so a reader who arrives from a post knows what the Page is.

## Checking on it

- **Each run's pick**: Actions → Deploy → a run → Summary: what was posted (or would have been), its section, how
  many outlets, which was credited. A run with nothing due says so in the step's log.
- **Problems**: a Facebook error (an expired token, a permission missing) shows as a warning on the run and is tried
  again next run; it never stops the deploy. Error code 190 means the token is no longer valid: make a new one
  (steps 4–5).
- **Cards left out**: "Left out of the … carousel: …" warnings name the card and what failed (a picture that didn't
  load, a link showing the wrong title). One now and then is the checks doing their job; the same outlet's pictures
  failing run after run means its pictures don't reach GitHub's servers (or Facebook's), worth a look.
- **What was posted** is kept in `.social/facebook.json`, in the Actions cache `facebook-posts-…`, for the repeat,
  daily-cap and outlet-turn rules. Deleting that cache only forgets the last week's history.
- **How it does**: Page Insights → Content: reach and link clicks per post, which sections and times work. Shared
  links stay untagged (promotion.md), so in Google Analytics they show as referrals from facebook.com.

## Trying it locally

```
npx tsx scripts/post-facebook.ts --site https://bartaboard.com
```

prints the five headlines the next headline time would post from the live site, whatever the time; add
`--content news` for a single headline, `--content video` or `--content roundup` for the videos. It never posts and keeps no history.
