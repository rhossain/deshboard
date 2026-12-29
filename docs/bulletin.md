# Video bulletins

A bulletin is a 60–90 second vertical video (1080×1920) of four to six stories from the board: an opener, the list of headlines, one segment per story with its own graphic, an AI Bangla voice with word-by-word captions, and a closer. It has no presenter; the voice is labelled "AI কণ্ঠ" on screen. The plan and the decisions behind it are in the project doc `video-bulletin-plan.md`.

Status: the **renderer**, the bulletins **table** and **store**, the **settings**, the **picker**, the **script writer**, the **voice** call and a **try run** that chains them and sends the video to Telegram and the **queue** (drafts an hour ahead, review on Telegram, the video made at the lock and sent as a preview) are built (this page). The admin's **Bulletins tab** and **posting to the Page** (as a scheduled Reel, with `BULLETINS` on) are built too, and so are the **other destinations** (the website, the Page's story, the Instagram Reel and the YouTube Short: see "Where a bulletin goes"). The story, Instagram and YouTube have only been checked against stand-ins of their APIs; YouTube stays off until Google's audit of the API project passes.

## When bulletins go out

- **The table:** four a day since 22 December 2026, 08:00, 13:00, 18:00 and 22:00 Dhaka (three before: 10:00, 16:00, 21:00) (`bulletinTimes` in the admin's settings replaces them).
- **By hand:** a bulletin can also be made for any time, outside the table (`kind` manual). It takes no slot, so it never collides with the table's, and it is reviewed, rendered and posted the same way.
- **Timeline:** the draft is made 60 minutes before its time (`bulletinLeadMinutes`); edits close 30 minutes before (`bulletinLockMinutes`, always at least ten minutes less than the lead), because the voice, the render and the preview need that long.
- **Stories:** five a bulletin (`bulletinStories`, 3 to 6); the renderer takes up to six.
- **Without a decision:** one of the table's drafts nobody approved, rejected or skipped by its lock goes out by itself (`bulletinPolicy`: `auto_unless_rejected`, the default since 17 November 2026 at Sazzad's request; `manual` skips it). Its scripts are then the script writer's, unread: the checks on them (the article's facts only, no figure the article lacks) are all that stands between a wrong script and the Page, which is why it can be stopped before its time and taken down after.

These settings sit beside the Page's own lead (40 minutes) and lock (5 minutes), which they leave alone.

## The table and the rules

- `migrations/0005_bulletin.sql`: the `bulletins` table, one row a bulletin: draft → approved → rendering → ready → posting → posted, or rejected, skipped, failed, dry. One live bulletin per time of the table; none of that for ones made by hand. Apply with the ops workflow's `d1-migrate`.
- `src/lib/bulletin.ts`: the times (`bulletinSlots`, `bulletinsToDraft`, `bulletinLockAt`), Bangla labels (`clockBn`, `dateLineBn`, `nextLineBn`), each section's colour, a story as the picker drafts it (`draftStory`: the headline as the script and the outlets carrying it as the graphic, both true without reading the article), what stops a bulletin (`bulletinProblems`) and the renderer's spec (`bulletinSpec`).
- `src/lib/bulletin-store.ts`: the rows and what a person does to one: `createBulletin` (by hand, for now or any time ahead), `editBulletin` (stories, scripts, caption, time; closed at the lock for the table's, open for one made by hand; an approved one whose script changes goes back to draft), `approveBulletin`, `rejectBulletin`, `skipBulletin`, `reopenBulletin`. Every change is made against the version read and written to the audit log.
- `npm run test:bulletin`: 58 checks of all of this, on the real schema.

## Scripts and voice

- `src/lib/bulletin-script.ts`: `writeScript` reads the story's article and asks Claude (the Claude API, `ANTHROPIC_API_KEY`; model `claude-sonnet-5-5` unless told otherwise) for the script, the short line and the graphic, from the article alone. The reply must be the JSON asked for, lengths are capped, and every figure in the script and the graphic must be in the article or the headline ("১ হাজার ১৪৬" and "১,১৪৬" count as the same number, and so do "দুটি" and "২টি"). A script that runs past 34 words is sent back once to be cut to 28; if the cut is no shorter or brings in a figure the article lacks, the long one stays and the report says so. When the credited article can't be read (a page that needs a browser, a site that turns scripts away), the script is written from the first of up to four other outlets' reports that can, and that outlet is credited instead; a page drawn by a script is read from its structured data when it has any. Anything else wrong, and the story has no script: in a bulletin the run drafts, it then gives way to the next runner-up whose script can be written (`writeScripts`: one that keeps the bulletin's rules, two a section and no story twice), and goes to the end of the runners-up, to be put back by hand; only when no runner-up can be written does it stay as its headline, and the draft's note says so either way. A bulletin made by hand keeps its stories as chosen. A person approves every script before it is voiced.
- `src/lib/elevenlabs.ts`: `findVoice` and `speak` (ElevenLabs, `ELEVENLABS_API_KEY`; voice "Subhajit", model `eleven_v4`): the clip and each word's time, which the renderer takes as a story's `words`.

**The allowance.** After the voice, the make step reads what is left of the account's credits (`voiceCredits`; the key needs User: read) and says so in its report; under 5,000 (`VOICE_CREDITS_LOW`, about three days of four bulletins) it also warns on Telegram, with about how many more bulletins that is and when the allowance renews. Four bulletins of five stories use about 1,400 credits a day (0.4 a character with eleven_v4), more than the Starter plan's 30,000 a month.

Neither can be run from the laptop: the keys live in GitHub's secrets, so real runs are in Actions.

## The queue

`BULLETINS` (a repository variable): `dry` (everything but posting) or `on` (posted to the Page); unset or `off`, nothing happens. While posting is paused in the admin, `on` behaves as `dry`.

1. **Plan** (`scripts/run-bulletins.ts plan`, the deploy's "Video bulletins" step, every 15 minutes):
   - drafts each of the table's bulletins an hour ahead: stories no other bulletin of the day has had, a script for each from its article, saved as a draft and sent to Telegram for review;
   - at a draft's lock, if nobody touched it: has it made as it stands, so it goes out at its time (the `bulletinPolicy` setting's default, `auto_unless_rejected`; set to `manual`, an untouched draft is skipped instead). A rejected or skipped one stays that way. A making that never finished is marked failed;
   - for each approved bulletin that is due (at its lock; one made by hand for now, at once), marks it `rendering` and starts the **Bulletins** workflow with its id.
2. **Review** (Telegram, `src/lib/telegram-bulletin.ts`): the message lists the scripts with ✅ Approve, ❌ Reject (the next run drafts another, with other stories; twice at most) and ⏭ Skip, and is rewritten as the bulletin moves on. The webhook (`functions/api/telegram.ts`) tells a bulletin's buttons by their `b-` prefix.
3. **Make** (`scripts/run-bulletins.ts make <id>`, `.github/workflows/bulletins.yml`): the voice, the render, the video to Telegram as a preview. In a trial the bulletin ends `dry`. Anything that fails marks it `failed` with the reason, on Telegram too. The files are the run's artifact for three days.
4. **Post** (`on`; `src/lib/facebook-reels.ts`): the same run puts the video on the Page as a **Reel**, labelled as made with AI, with the bulletin's headlines as its text (`bulletinCaption`). Made at the lock, it is **scheduled** for the bulletin's time, about twenty minutes off (`ready`); less than eleven minutes off (one made by hand for now), it goes out at once. Until its time it can be stopped — 🛑 on Telegram, "Stop it" in the admin — which takes the scheduled video off Facebook and skips the bulletin. Once it is out it can be **taken down at any time** the same way (🗑 on Telegram, "Take it down" in the admin): the video is removed from the Page and the bulletin's note says so. The plan run after its time asks Facebook whether it is out and marks it `posted`, with its address, or `failed`.

A Reel is 3 to 90 seconds; a bulletin longer than 89 goes up as an ordinary Page video instead (not tried against Facebook yet). The renderer's output is what Reels ask for: H.264, 30 fps, a key frame every three seconds, AAC at 48 kHz stereo. The token needs `pages_manage_posts`, `pages_read_engagement` and `pages_show_list`, as the Page's other posts do.

`src/lib/bulletin-queue.ts` holds the rule for what a run does with a bulletin at a given moment (`bulletinStep`).

**When GitHub is slow.** On 16 November 2026 GitHub kept the 21:00 bulletin's run (and the deploy after it) waiting about fifty minutes for a runner; the plan had given the bulletin up as lost after 25, so when the run started there was nothing for it to make, and nothing was posted. Since then a making is only given up after 90 minutes; a run that starts late takes its bulletin up again even if it was given up; one of the table's is still made and sent out (at once, late) up to 45 minutes after its time, and past that it is skipped with a message on Telegram saying why. One made by hand has no hour to miss and is always made.

To switch it on: push `static-export`; copy `deploy.yml`, `ops.yml` and `bulletins.yml` to `main` (the timer starts the deploy there, and the deploy starts Bulletins there); run the ops task `d1-migrate` (migration 0005); set the variable `BULLETINS` to `dry`.

## Where a bulletin goes

| Destination | How | When |
| --- | --- | --- |
| Facebook Reel | uploaded when the video is made, scheduled for its time (a Page video past 89 s) | its time |
| Website | its page `/bulletin/<date-time>/`, the board's rings and the Videos tab's card, `/bulletin/` | the first build after its time (within 15 minutes) |
| Facebook story | the story's cut (60 s at most: the opener, the list, whole stories while they fit, the closer), fetched by Facebook from R2 | the timed run at its time (within 15 minutes) |
| Instagram Reel | a container made with the video, from R2, with the cover; published | the timed run at its time |
| YouTube Short | uploaded when the video is made, the first story first (below), publishAt its time (`containsSyntheticMedia`) | its time |

**The YouTube Short opens on the news** (21 December 2026). In the Short's first two days, four viewers in five swiped away from the opener, and nobody searches for a bulletin's time. So the Short is its own cut (`leadFirstPlan` in `bulletin-media.ts`, made with the story cut's ffmpeg join): the first story, then the headline list, the other stories and the closer; the opener is left out, about 3 seconds shorter. Its title is the first story's headline and "| বার্তাবোর্ড" (`bulletinShortText`; cut at a word with "…" past YouTube's 100 characters); the bulletin's time and date open the description. If the cut can't be made, the bulletin goes up whole and the run says so. Facebook, Instagram and the website keep the bulletin as rendered.

**One story on its own** (21 December 2026). One story of each bulletin also goes out as a video of its own, an hour and a half after the bulletin (`CLIP_DELAY_MS`): its scene and the closer, cut from the rendered video when the bulletin is made (`clipPlan`, `prepareClip` in `run-bulletins.ts`), so it costs no voice. The first story isn't taken: it leads the bulletin's cover and opens its YouTube Short. Of the others, the one that suits best goes (`clipStoryIndex`, `clipScore` in `bulletin-channels.ts`, since 28 December): an incident, news that touches daily life (fares, prices, banks, exams) or a well-known name scores up, a visit, a meeting or a formal statement scores down, and the earlier story wins a tie. Where it goes:

**Told at length** (29 December 2026). Two sentences cut from the bulletin (sixteen seconds) left a viewer with the headline and little more, so the story on its own now has a telling of its own (`scripts/long-clip.ts`, `writeLongScript` in `bulletin-script.ts`): five short sentences of about seventy words and the story's four or five main points, written from the same article and held to it the same way (a figure the article lacks and it is refused); its own voice clip; and a render of its own (a bulletin of one story, cut to the story and the closer), about forty seconds. The points come in one by one as the voice reaches them (`points` with four or five items in `template.html`), and the "০১ / ০১" count is left out. It costs voice: about 450 characters, 180 credits, per story, four a day. Whenever it can't be made (no `ANTHROPIC_API_KEY` in the make step, no article to read, a script that doesn't hold, a failed render) the run says why and the story is cut from the bulletin as before; `BULLETIN_CLIP_LONG=off` (a repository variable) switches it off. Nobody sees this script before it goes out: it is written when the bulletin is made, after the review on Telegram; what it said is kept (`clip.script`). To try it without posting: ops.yml, task `clip-try`, which sends the video and its script to Telegram.

| Destination | How | Which bulletins |
| --- | --- | --- |
| Facebook Reel | uploaded when the bulletin is made, scheduled; a settled frame as its thumbnail | every one |
| Instagram Reel | container made then (from R2, `clip.mp4`), published by the timed run at its time | every one (unless `BULLETIN_INSTAGRAM` is off) |
| YouTube Short | uploaded then, publishAt its time; the headline is its title | every one, four a day at most (`BULLETIN_CLIP_YOUTUBE`, 0 to 6) |

**What YouTube takes** (28 December 2026). In the Shorts' first week (45 of them), a story on its own had a median of 172 views and a whole bulletin 7; nine of 13 stories passed 100 views, two of 32 bulletins. So YouTube now gets a story after every bulletin, and the bulletin itself only from 17:00 (the 18:00 and the 22:00; `bulletinOnYoutube`; one made by hand always): six videos a day, as before. The closer's button reads "ফলো ও সাবস্ক্রাইব করুন" on every platform (one render serves them all).

YouTube's cap is for its spam policy, which names channels that put out many like videos with the same music and an AI-read script. `BULLETIN_CLIPS=off` stops clips altogether. Its state is in the bulletin's `channels.clip` (no migration: the column is JSON) and shows in the admin and on Telegram as "Story 2 on its own · …". Stopping or taking down the bulletin takes the clip with it at the next run: the Page's Reel and YouTube's Short are removed, Instagram's is stopped if it isn't out yet, and one already out must be deleted in the app. A clip has no stop button of its own yet, and its views aren't counted in "How each time does".

**Thumbnails on YouTube** (28 December 2026). Left to itself YouTube picks a frame of each Short, a different kind every time (a story, the closer, a scene change's flat colour), so the channel's grid looked random. Each Short now gets its own (`thumbnails.set`, which takes Shorts; `thumbnailWhenReady` in `youtube-upload.ts`): the bulletin's cover for the bulletin, a settled frame of the story (`clip.jpg`, kept in R2) for a story on its own. YouTube only takes it once the video is processed, so the make step asks for up to two minutes; if it still isn't, the channel's `thumb` is `pending` and the timed run sets it from the copy in R2. A refusal (the channel must be verified for custom thumbnails) is said in the report and the Short keeps YouTube's frame. The channel's phone number was verified on 28 December 2026 (Studio, Feature eligibility: Intermediate features), which is what YouTube asks for before it takes custom thumbnails; every upload before that was refused with a 403. Shorts already on the channel get theirs from `scripts/youtube-thumbnails.ts` (ops.yml, task `yt-thumbnails`; arg: days back, and `dry` to only list): the designed thumbnail described next. It marks each one `thumb: "set"`, so it is safe to run again, and stops at YouTube's limit on thumbnails or a refusal.

**The designed thumbnail** (28 December 2026, later the same day). The cover and a frame of a story carried eight or nine things each and read as congested in the channel's grid, where a thumbnail is small and cropped to 2:3 (about 150px off the top and the bottom). A Short's thumbnail is now a picture of its own (`scripts/bulletin/thumbnail.html`, rendered by `scripts/render-thumbnail.mjs`; what it says, `thumbnailCard` in `bulletin-thumbnail.ts`): the logo, one chip, the headline as large as it fits (168px down to 60px), the site, all inside the middle of the frame, in the colours of the bulletin's time of day. The bulletin's own Short says "বুলেটিন · <its time>" over its first headline; a story on its own says its section over its headline. The video still opens on its cover, and Facebook keeps the cover and the story's frame. When the picture can't be rendered (no Chrome), the cover or the frame is sent as before. The channel records which design was set (`thumbV`, `THUMB_VERSION`), and `yt-thumbnails` sets the current one on every Short that has an older one or none: after changing the design, raise `THUMB_VERSION` and run the task. YouTube also limits how many thumbnails a channel may set in a while (429, "too many thumbnails recently"; setting a hundred on 28 December left the next day's story videos refused): a thumbnail refused that way is left `pending` and the timed run sets it later from its kept copy (`poster`).

**The same thumbnail on the Page and Instagram** (28 December 2026). The designed picture is made once when the bulletin is (kept in R2 as `thumb.jpg`, `media.poster`; a story's as `clip.thumb.jpg`, `clip.poster`) and sent everywhere: the Page's video (`setThumbnail`), Instagram's Reel (`cover_url`) and YouTube's Short, for the bulletin and for the story on its own. Its content sits between y=290 and y=1630, inside Instagram's 4:5 preview as well as YouTube's 2:3 grid. Without it (no Chrome) each falls back to what it had: the cover, or the story's frame. The Page's videos already out get it from the ops task `fb-thumbnails` (the same script with `facebook`), which marks them (`media.fbThumbV`, the clip's `facebook.thumbV`). Instagram's Reels already out keep their covers: the API can't change one after it is published.

A cut that begins with a story (this one, and the YouTube Short) starts 0.45 s into the scene, after the cover that opens it has lifted, so the first frame isn't a flat colour.

**The files** (`src/lib/r2.ts`, `src/lib/bulletin-media.ts`): after the render, the make step makes the website's copy (720×1280, about 2 Mbit/s) and the story's cut, and keeps them with the video and the cover in R2 (bucket `bartaboard-media`, served at `media.bartaboard.com`), recorded on the bulletin (`channels.media`, migration 0006) with each story's place in the video. Without R2 (no `R2_ACCESS_KEY_ID`) the Reel goes out as before and the run says the rest can't.

**Switches** (repository variables): `BULLETIN_STORY` and `BULLETIN_INSTAGRAM` are on unless set to `off`; `BULLETIN_YOUTUBE` only when `on`. Each destination's state is in the bulletin's `channels` (waiting, posted, failed with why, stopped, off), shown in the admin and the Telegram message. A destination not out 45 minutes after its time is given up.

**Stopping or taking down** a bulletin (admin, Telegram) takes the Reel off the Page at once; the website drops it at the next build; the next run removes the YouTube Short and stops a story or Instagram Reel not yet out. A story or Instagram Reel already out can't be deleted through their APIs: the note says which to delete in the app.

**The website** (`src/lib/bulletin-site.ts`, `src/components/bulletin/`): `scripts/export-bulletins.ts` writes `public/data/bulletins.json` before the build (the last 30 days; the live site's file kept when the database can't be read). In News (Newsstand, Top stories, Latest) the day's bulletins are story rings in the row with the views (`BulletinRings`): one per bulletin from the last day and a half, the ring in the accent colour until it has been opened on that device (`bartaboard:bulletins-seen` in localStorage), and "সব" for `/bulletin/`; as 40 px pills, the same as My news and Filters, beside the views from 1280 px and on a line of their own under them below that, so they take a row's room and not a card's. The Videos tab keeps the big card (`BulletinStrip`). The player plays it full screen, with the stories as chapters and each story's article a tap away; each bulletin's page has the player inline, the chapters with their transcripts, Open Graph video and schema.org VideoObject with a Clip per story (`?t=` starts it there). `/bulletin/latest/` is the newest.

**YouTube setup**: a Google Cloud project with the YouTube Data API v3, an OAuth client (web, redirect `https://developers.google.com/oauthplayground`), the consent screen in production with the scope `https://www.googleapis.com/auth/youtube`, the channel's refresh token from the OAuth Playground; secrets `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`. Then the YouTube API Services audit form: until the audit passes, uploads through the API are locked private for good, so `BULLETIN_YOUTUBE` stays unset until then.

## Numbers

To choose the times by who watches (`src/lib/bulletin-stats.ts`): a day after each bulletin went out, and again after three days (Instagram's numbers can arrive up to 48 hours late), the timed run reads its views on every destination and keeps them on the bulletin (`channels.stats`), at most four bulletins a run:

| Destination | What | From | Needs |
| --- | --- | --- | --- |
| Facebook Reel | plays, reach, average watch time | `/{video}/video_insights` | `read_insights` on FB_PAGE_TOKEN |
| Instagram Reel | views, reach, average watch time | `/{media}/insights` | `instagram_manage_insights` on FB_PAGE_TOKEN |
| YouTube Short | views | videos.list statistics | `YOUTUBE_API_KEY` |
| Website | plays | `bulletin_plays` (migration 0007) | — |

The Page's story isn't counted. Whatever can't be read is noted on the bulletin ("Not read: … needs the read_insights permission"), never fatal.

The website counts a play once per bulletin per visit (`functions/api/bulletin-play.ts`, from the player): a count per bulletin and day, nothing about who played it, only from the site's own pages and only for a bulletin that went out.

The admin's Bulletins tab opens with **How each time does**: the last 30 days' bulletins with a day's numbers, by time of day: how many, the average views (all, and each destination's), the Reel's average watch time, the best and the worst. Each card shows its own numbers, and so does its Telegram message. A time is worth moving once it has about ten bulletins and stays well behind the others for two weeks; move one at a time (Times and timing), keeping the others as they are.

## In the admin

The **Bulletins** tab (`src/components/admin/BulletinsView.tsx`, `/admin/#bulletins`) lists the last day's bulletins and the coming two days'.

- **A draft**: every story's script, its line in the headline list and its graphic's text can be changed; stories can be reordered or removed. Save, then Approve (or Reject, Skip). An approved bulletin whose stories change goes back to draft. Scheduled ones close at the lock; the card says when.
- **New bulletin**: the board's most covered fresh stories, picked in the browser as the run picks them; tick up to six, choose "as soon as it is approved" or a time, and whether the scripts are written from the articles (by the next run, within 15 minutes) or start as the headlines for you to write. It holds no slot of the table.
- **Times and timing**: the day's times, the draft lead, the lock and the number of stories.

The API is `functions/api/admin/bulletins` (list and create; one bulletin: read and edit; `:action`: approve, reject, skip, reopen), behind the same door as the rest. `src/lib/bulletin-admin.ts` makes what the browser sends into stories the store can trust (texts capped, the graphic one the renderer draws, no voice clips or word times) and keeps the Telegram message in step.

A bulletin made for "now" still waits for the timed runs: its scripts with the next one, its video with the one after it is approved, so up to about half an hour in all.

## Trying the whole chain

The ops workflow's **`bulletin-try`** task (Actions → Ops → Run workflow, branch `static-export`, task `bulletin-try`; `arg`: how many stories, 3 to 6) makes one bulletin from the live board and sends it to the admin's Telegram chat, with the scripts in a second message. Nothing is queued and nothing is posted.

1. **Pick** (`src/lib/bulletin-pick.ts`): the news of the time since the bulletin before was drafted (08:00 takes from 21:00 the evening before, 13:00 from 07:00, 18:00 from 12:00, 22:00 from 17:00; with the three before, 10:00 took from 20:00, 16:00 from 09:00, 21:00 from 15:00): the stories with the most outlets reporting them in that time (three or more) come first, and the board's other fresh stories only fill a place left empty. Nothing sensitive, no opinion, two a section at most, no story twice. A bulletin made by hand, and the try run, take the most covered stories of the last three hours.
   - **Told before.** A story a bulletin of the last 20 hours told, or is about to (drafts and approved ones count; skipped and failed ones told nothing), is recognised by its id, any of its reports' links or its subject, and is left out, unless it has news since. A rejected draft's stories never come back.
   - **Updates.** A told story that three outlets or more have reported since its telling goes to a judge (`judgeUpdate` in `bulletin-script.ts`, the same Claude model as the scripts): it reads those reports' headlines against what the bulletin said and answers whether there is a new development (an arrest, a toll changed, a body found, a verdict, a decision, a resignation, a result) or the same facts in other words. Words alone can't tell: outlets reword freely ("দুজন" for "দুই", "নিহত" for "মৃত্যু"). At most six are judged per bulletin, and the run's log has each verdict. One judged new comes back as an update, ranked by the outlets reporting it since, credited to the report of the new development, at most two in a bulletin. Its script is asked for what is new, with what was said before beside it; it is marked "আপডেট" in the video, "🔄 Update (what is new)" on Telegram and "Update" in the admin. Without an `ANTHROPIC_API_KEY` nothing is judged and told stories stay out. When the judge finds the reports are a different story after all (its words matched a told one's, the events don't: another person arrested, another toll), it is picked as any untold story, with no update mark.
   - **The daily round.** News that comes every day in the same words with the day's numbers ("৮ জেলায় ১২৬ প্লাটুন বিজিবি মোতায়েন", "ডিএমপির অভিযানে ২৪ ঘণ্টায় গ্রেপ্তার ৫১৮", "হাম উপসর্গে আরও ৫ মৃত্যু") ranks high every day, because every outlet carries it, and comes back a day later, past the 20 hours. A story whose title, numbers and dates aside, the bulletins already told on two of the four days before is left out (`isRoutine` in `page-posts.ts`); after a few days' rest it is told again. It can always be swapped in by hand.
2. **Scripts**: each story's article is read and Claude writes its script; a story whose script can't be trusted keeps its headline draft, and the report says why.
3. **Voice**: one clip a story, with word times.
4. **Render**, then **Telegram**. The spec, the clips and the video are also the run's artifact for three days.

A step that can't be done says so and the rest carries on: without `ANTHROPIC_API_KEY` the stories keep their headline drafts; without `ELEVENLABS_API_KEY`, or when the voice isn't among the account's voices, the bulletin is silent with estimated captions. Repository variables can replace the defaults: `BULLETIN_MODEL`, `BULLETIN_VOICE_ID`, `BULLETIN_VOICE_MODEL`, `ANTHROPIC_WORKSPACE_ID` (needed only with a key that isn't tied to one workspace).

`scripts/make-bulletin.ts` is the run; `BULLETIN_FEED=<news.json>` reads a saved feed in place of the site's.

## Rendering one

```
npm run bulletin:render -- scripts/bulletin/sample.json --out bulletin.mp4
```

- `--out` where the MP4 goes (default `bulletin.mp4`).
- `--jobs` how many Chrome pages draw at once (default 2). About five minutes for a one-minute bulletin on three.
- `--stills 2.5,12,30` writes those moments as JPEGs beside `--out` instead of rendering: the quick way to check a layout.

Needs Chrome or Chromium (`CHROME_PATH`, or one of the usual install places) and `ffmpeg`/`ffprobe` on the path. `playwright-core` drives Chrome; it downloads no browser of its own.

## The spec

One JSON file per bulletin. `scripts/bulletin/sample.json` is the bulletin of 15 November 2026.

| Field | What it is |
|---|---|
| `slotLabel` | The opener's time line, e.g. `বিকেল ৪টা` |
| `slotChip` | The chip at the top right of every story, e.g. `বিকেল ৪টা · ১৫ নভেম্বর` |
| `dateLine` | The opener's date |
| `tagline` | The opener's foot line |
| `nextLine` | The closer's "next bulletin" line |
| `stories` | 1 to 6 stories, in order |

Each story:

| Field | What it is |
|---|---|
| `section`, `color` | The pill's text and the story's accent colour |
| `headline` | Shown under the graphic; wrapped to three lines at most, the type shrinking if it must |
| `short` | The line used in the headline list and the ticker (falls back to `headline`) |
| `source`, `more` | The outlet credited, and how many other outlets carry the story |
| `script` | What the voice says. Captions are this text, four words at a time |
| `audio` | The voice clip, a path relative to the spec. Without it the story is silent and its timing estimated |
| `words` | Each word's start and end in the clip, in seconds (`[[0, 0.31], …]`), from the voice service. Without it, or when it doesn't have one pair per word of `script`, the timing is estimated |
| `visual` | The graphic, one of the four below |

Graphics:

- `{"type":"number","label":…,"value":1146,"unit":…,"chips":[…]}`: a figure that counts up. `value` may be text, which is shown as it is.
- `{"type":"quote","text":…,"by":…,"chips":[…]}`: a quotation and who said it.
- `{"type":"versus","title":…,"a":{"name","code","color"},"b":{…},"facts":[{"k","v"}]}`: two sides and up to three facts, for matches.
- `{"type":"points","title":…,"items":[…]}`: two or three short facts. What a story gets when nothing else fits.

Text in graphics must come from the story's sources; the renderer shows what it is given.

## The looks

Each bulletin has the look of its time of day (`lookAt` in `bulletin.ts`, `look` in the spec), so the day's bulletins don't look alike:

- **Morning** (04:00–11:59, the 08:00 bulletin): light paper, a sun rising in the opener, scenes changing with a sweep up from below, the light logo.
- **Afternoon** (12:00–16:59, the 13:00 bulletin): Bartaboard's dark board, rings in the opener, scenes changing across.
- **Evening** (17:00–20:59, the 18:00 bulletin): a dusk of ink-plum with champagne hairlines: glass panels, finer bars, a small sun setting behind a horizon among thin arcs in the opener, scenes changing with a sweep down from the top, the cover's time in a champagne gradient.
- **Night** (21:00–03:59, the 22:00 bulletin): navy and gold among stars, the headline above the graphic, the headline list as an index, scenes changing through a circle opening; the cover's time in gold.

The section colours are the same in all three (on the morning's paper, their text is deepened to read). Colours are the CSS variables of `body[data-look]` in `template.html`; what the looks draw and move differently is in its script (`LOOK`). The evening look came with the fourth bulletin (21 December 2026, approved by Sazzad from stills). A bulletin made by hand takes the look of its time. `--look night` draws any spec in a look.

## Nothing cut, nothing overlapping

Text is fitted, never cut: a headline takes up to three lines and gets smaller, or four lines smaller still; a line of the headline list up to three lines, smaller; the source line drops "আরও …টি সংবাদমাধ্যমে" before it would run past the edge; a team's name shrinks to its badge; the cover's further headlines shrink or take two lines, and one that doesn't fit is left off whole.

`layoutProblems` in the template is the check: drawn once each scene has settled, it lists text past the picture's edge or out of the box that clips it, text shortened with "…" or with lines it doesn't show, any words left out of a headline, and blocks that overlap. Every render runs it and logs the result ("layout: nothing out of place"); `--check` runs only it and fails on a problem. `scripts/bulletin/stress.json` is a worst case (six stories, every text at the longest the system allows, every graphic at its fullest, all marked as updates): `node scripts/render-bulletin.mjs scripts/bulletin/stress.json --check --look morning` (and afternoon, night) passes.

## The cover

The video's first frame is a cover: Bartaboard's name, the bulletin's time and date, the first story's headline in large type and the next three under it. It is held for the first half second and then lifts away into the opener. The renderer also writes it as a picture beside the video (`<name>.cover.jpg`), and the run that posts the bulletin sends that to Facebook as the video's thumbnail (`setThumbnail`, POST `/{video-id}/thumbnails` with `is_preferred`), trying three times because Facebook only takes a thumbnail once the video is the Page's. If Facebook still refuses, the post stands and the run says so: the frame Facebook picks itself is then usually the first, which is the same picture.

## Timing

- The opener and the headline list are 8.4 seconds, fixed, because the intro music is cut to them. The closer is 3.6 seconds.
- A story lasts as long as its voice clip plus 0.9 s before and 0.55 s after, and never less than 8.6 s (the graphics need that long).
- Captions: the clip's longest pauses mark where sentences end; inside a sentence, words share the time by their length. This is close, not exact. When the voice comes from the ElevenLabs API, its own word timings should replace the estimate.

## The closer's spoken line

Since 28 December 2026 the voice says "বার্তাবোর্ড ফলো ও সাবস্ক্রাইব করুন।" over the closer (`CLOSE_LINE` in `bulletin.ts`), on every platform, since one render serves them all; the single stories and the YouTube cut carry it with the closer. It is voiced once (`closeLineClip` in `run-bulletins.ts`) and kept in R2 as `bulletin-audio/close-<hash>.mp3`, the hash made of the line, the voice and the model: later bulletins fetch it, so it costs credits once (about 14), and changing the line, the voice or the model voices it anew. The renderer (`spec.closeAudio`) starts it 0.45 s into the closer with the closer's music at half, plays a clip longer than 3 s a little faster (up to 1.25×) and fades one still too long. Without R2, or when it can't be fetched or voiced, the closer is music only and the report says so.

## Music

The theme is original and fixed: `assets/bulletin/audio` holds it as stems (intro, a note per headline row, a loop that plays quietly under the voice, a soft hit at each story change, the closer), already at the levels they are mixed at. `scripts/bulletin/make-theme.py` writes them again when the music changes (needs numpy).

## Files

- `scripts/render-bulletin.mjs`: the spec to an MP4.
- `scripts/bulletin/template.html`: the picture. Every element's state is a function of the time passed to `window.render(seconds)`, so frames do not depend on how fast they were drawn.
- `scripts/bulletin/sample.json`: a full example.
- `scripts/bulletin/make-theme.py`, `assets/bulletin/audio/*.flac`: the music.
