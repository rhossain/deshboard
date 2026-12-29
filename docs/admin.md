# The admin: reviewing the Facebook Page's posts

Bartaboard's admin, at [bartaboard.com/admin/](https://bartaboard.com/admin/), and its Telegram bot
([@bartaboard_bot](https://t.me/bartaboard_bot)) let the owner see, change, approve or stop each post before it goes to
the Facebook Page. How posts are picked is [facebook-posting.md](facebook-posting.md); this page is what sits on top of
it. Set up 19 October 2026.

Instagram goes through the same queue (Queue → Instagram; its drafts are marked 📸 on Telegram): carousels of
headlines drawn as Bartaboard cards, at its own times. See [instagram.md](instagram.md).

## How it works

```
every 15 minutes (deploy.yml → scripts/post-facebook.ts)
  1. the Page's posts made the old way are copied in (shadow; before the switch)
  2. drafts: each slot gets one about 40 minutes ahead (settings: draftLeadMinutes; the 16:45 run for a 17:30 slot),
     refreshed every run until someone
     touches it, and sent to Telegram with buttons
  3. what is due goes out: approved posts, and drafts whose policy lets them; an hour late, skipped
  4. breaking news between the slots, by its own policy
```

A draft is made about 40 minutes ahead (until 19 October an hour), not a day: a story is only posted while it is still being reported (its newest headline
under two hours old, see facebook-posting.md), so an earlier pick would be stale by its time. Those 40 minutes, less the edit lock, are the review window: for a 17:30 post, from about 16:47 to 17:25.

**Policies.** What happens to a draft nobody touched by its time:

| Policy | Slot drafts (default) | Breaking news (default) |
| --- | --- | --- |
| Posts unless rejected (`auto_unless_rejected`) | ✓ | |
| Posts by itself (`auto`) | | ✓, and Telegram says so, with a link to take it down |
| Needs approval (`manual`) | | |

A draft a person approved or edited is **locked**: it goes out exactly as they left it, and the picker no longer
refreshes it. One nobody touched is the picker's: if it no longer passes the checks at its time, a fresh pick replaces
it. **Rejecting** a draft leaves its story out for a day (and, if asked, its outlet or section), so the next run drafts
something else for the slot. **Skipping** leaves the slot empty.

**The edit lock.** A post can be edited until 5 minutes before its time (Settings: "Lock edits before a post goes
out", 0–15 minutes). From then on the picker stops refreshing its draft too, so what the admin and Telegram show at
that moment is exactly what goes out; approve, reject and skip stay open until it goes. A post's new time must be at
least the lock ahead. The deploy runs at :00, :15, :30 and :45 and posts about 2–3 minutes into the run, so a 17:30
post goes out around 17:32, and one set for 17:23 goes with the 17:30 run. With FB_POSTING=review the queue hands
each post to Facebook 20 minutes ahead (as a scheduled post), which closes editing earlier than the lock: once the
queue is live, FB_POSTING=on keeps the 5-minute window.

**Editing a post's items.** Edit lists the post's cards: reorder them, remove one (a carousel keeps at least two;
Facebook takes 2 to 10), or add one or several at once from the picker (below). A single post's item can be replaced.
The text follows the cards (heading, numbered list) until you type in it. Cards a person added are checked just
before the post goes out (each link answers, each picture loads); one that fails stops the post, and Telegram says
which. **Add a post** takes one or several headlines or videos from the board as a post of its own: one is a single
post, several a carousel with a card each (up to 10 on Facebook, linking the board or the Videos page; up to 9
headlines on Instagram, drawn by the next run), or text and a link you write (Facebook). Its text follows the cards
too. **Pause** stops everything going out; drafts are still made, and those whose time passes are skipped.

**The picker** (`src/components/admin/ItemPicker.tsx`) searches the board's headlines and videos the way the site's
search box does ([search.md](search.md): Bangla, English and Banglish, other forms and spellings of a word), with the
words found marked. As you type it suggests outlets or channels, sections and headlines; ↓ ↑ and Enter choose one.
Chips narrow the list by age (the last 2, 6 or 24 hours), section and outlet. The list shows every match, more as
you scroll, and for headlines reaches back through the last 30 days' day files: by itself when the board has fewer
than 20 matches for a search (as the site's search carries on into "Earlier headlines"), and further on request
("Load 3 more days"). The board's files are fetched again once they are two minutes old (the site is rebuilt every
15 minutes), so an admin page left open finds what the board shows now; until 23 October they were loaded once a
page view, and a search missed everything newer. On a phone it takes the whole screen; on a desktop it is a dialog; Esc closes it. When several are
wanted, tap each and then "Add".

**Saving from the board** (`src/components/admin-session.ts`, `ShareOptions.tsx`; `functions/api/admin/saved/*`;
the **Saved** tab, `SavedView.tsx`). While you are signed in to the admin, the public board is a way to pick items
too: the share sheet of every headline and video (Share on its card, on the home page, a section, Videos, Saved and
an outlet's page) opens with an **Admin · Save** tile at the top, and one tap puts the item on the admin's saved
list — "Saved for a social post", with Open the admin and Remove; saved again, it is refreshed, not doubled. On a
phone the Share button normally opens the system share menu straight away; for the signed-in admin it opens the
sheet instead (the system menu is in it, as "More"). The board knows you are signed in because the admin page, once
Access let you in, leaves a mark in the browser (`localStorage` `bartaboard:admin`), and only then does a board page
ask `/api/admin/ping` (once a page view, kept 10 minutes for the tab); for anyone else the board asks nothing and
shows nothing. When the session has run out the mark is taken away, and the tile returns once you sign in to the admin
again. The admin's **Saved** tab lists what was saved (newest first; headline or video, outlet, section, when published,
when saved; "In a post · HH:MM" once it went into one, "Posted" when it went out in the last 12 hours): choose some —
headlines or videos, not both; up to 10 — and **New Facebook post** or **New Instagram post** (headlines only, up to 9)
opens the queue's composer with them as its cards, for the usual text, time, preview and checks; **Remove** takes one
off the list (a post it went into keeps it). In the composer's picker the same items are marked **★ Saved** and the
**★ Saved** chip shows only them, on the board or not (a headline's NewsItem is kept with it, so its picture is still
looked up in the share index; a video's thumbnail is YouTube's). A saved item stays until removed, so a story can go
out again another day. Table `saved_items` (migration 0004; one row an item, by kind and key: a headline's share key
or the video's id). Apply it with the ops workflow's `d1-migrate` task before the first save, which otherwise answers
"no such table".

**Dead links** (`functions/api/admin/link.ts`, `src/components/admin/links.ts`). A card's Bartaboard link is
followed to what it shares, as the deploy checks it: a headline's article at its outlet (404 or 410 is gone; any
other answer passes, as some outlets refuse Cloudflare), a video on YouTube (private, deleted, or no longer playable
on other sites), and a headline past the share index by its own page ("has left Bartaboard"). In the picker an item
is checked as it is chosen, and a dead one is marked ⛔ on its row and not added. On the queue, every post that can
still go out, and every post up on the Page, has its links checked: a dead one is named on the post's card, with
"Remove the dead card" for a carousel that keeps two, "Replace it…" for a single post, or, once editing has closed,
reject or skip. A posted post can't lose one card on Facebook: its card says so, with Take down. History's "Check
links" checks every posted post shown (it is many requests, so only on request); a dead one is marked, with "Take
down from the Page" on its row; any posted Facebook post can be taken down there ("Take down…").

**Pictures are looked at before a post is queued** (`src/components/admin/pictures.ts`). Each card a person picks
has its picture loaded in the browser and judged by what Facebook will do with it: none, or one that doesn't load,
or too small (under 200×200 for a single post; under 400 pixels each way for a carousel card, which the deploy
redraws) is marked ⛔ with why — a carousel card like that would stop the whole post at its check before going
out; a small (under 600×315), tall or very wide one is marked ⚠️, since it posts but looks soft or cropped. The
thumbnail opens the picture full size; the button reads "Add to the queue anyway" while any card is marked. A
video's card is judged by YouTube's largest thumbnail, the one the deploy and the share page use. Instagram's cards
are drawn from the headline, so there is nothing to check there.

**Preview** (`src/components/admin/SocialPreview.tsx`), on every post's card and in the composer, shows the post as
the Facebook or Instagram app will: the apps' own layout, type and colours, the text folded where they fold it
("See more", "more"), a single post's link card, a carousel's square cards, Instagram's pictures as drawn (or
stand-ins with the same words until the next run draws them). Near enough to judge by; the apps may crop a little
differently.

**The layout.** On a desktop the sections (Queue, Saved, History, Settings, Health) are a sidebar, with the number of
drafts to review (and failures) on Queue and quick Pause and Refresh buttons; on a phone they are a bar along the
bottom. The section is in the address (`/admin/#history`), so a reload and the back button keep their place. Queue starts with today's counts (to review,
approved, posted, failed, skipped), each a filter over the list.

**The order of the news sources** (Settings; `src/components/admin/SourceOrder.tsx`, setting `sourceOrder`). The
website's news feed (the Newsstand's cards), its source filter and each group on the Sources page show the outlets in
one order: by default the one in `src/lib/sources.ts` (`PRIORITY`, then the list). Settings lists every outlet to put
in an order of your own: drag a row, type its place (1 is first), or use the arrows ("Find a source" marks the ones
you look for), then **Save settings**. **Back to the default** and a save puts the site's own order back. The website
is static, so the order reaches it with the next build, within 15 minutes: the deploy's step "The sources' order for
the website" (`scripts/export-source-order.ts`) reads the setting and writes it to `src/lib/source-order.json`, which
`sources.ts` reads (the file in the repository is empty, which is the default), and to `/data/source-order.json` on
the site; when the database can't be read, that copy on the live site is used, so a hiccup never resets the order.
What still comes before it on the board: a reader's own pinned sources, first for them; an outlet that is failing or
not read, last until it is back; and "Newest" when a reader picks that order. With an order of your own the board
shows it exactly: the rule that keeps six Bangla papers first (`BANGLA_LEAD` in `NewsBoard.tsx`) is then off, so put
the Bangla papers first yourself if you want them there. An outlet added to `sources.ts` later, which a saved order
doesn't name, follows the named ones.

**FB_QUEUE** (repository variable) chooses the path:

| FB_QUEUE | What happens |
| --- | --- |
| off (unset) | the old path only: each run picks and posts what is due |
| `shadow` | the old path posts; the queue runs after it **dry**: drafts, Telegram, "trial picks", nothing to Facebook |
| `on` | the queue posts (FB_POSTING still says how: `review` schedules each post 20 minutes ahead in Meta Business Suite, `on` posts at its time, `dry` posts nothing) |

Switching back to off loses nothing: in `on`, the queue keeps the old path's history file (`.social/facebook.json`) in
step from the database. "Post now" in the admin works only when the last run was a live queue run.

## Where things are

| Part | Code |
| --- | --- |
| The page | `src/app/admin/page.tsx`, `src/components/admin/*` |
| The API (Pages Functions, behind Access) | `functions/api/admin/*`; actions in `src/lib/social-actions.ts` |
| The door | `functions/api/admin/_middleware.ts` (checks the Access JWT, and that changes come from the admin's own origin) |
| The database | D1 `bartaboard-social`, bound as `SOCIAL_DB` (`wrangler.toml`); schema `migrations/`; `src/lib/social-db.ts`, `src/lib/social-store.ts` |
| The queue | `scripts/post-facebook.ts` (`queueMain`, `compose`); rules `src/lib/social-queue.ts`; settings `src/lib/social-settings.ts` |
| Telegram | `functions/api/telegram.ts` (buttons, /status, /pause, /resume); messages `src/lib/telegram-review.ts` |
| Setup and maintenance | `.github/workflows/ops.yml` (below) |
| Tests | `npm run test:social` (the store, the rules, the actions, the messages, on Node's SQLite against the real schema) |

### Database tables

`posts` (every post from draft to posted; one live post a slot; each Facebook post once; a `version` that every change
names, so an edit in the admin and a run never overwrite each other), `blocks` (what the picker leaves out, until
when), `settings`, `audit` (every change, by whom: `panel:<email>`, `telegram`, `deploy`), `insights`, `runs`, `media`
(Instagram's pictures), `saved_items` (headlines and videos saved from the board for a post, with the post each went
into).

## Signing in

Cloudflare Access (Zero Trust team `bartaboard.cloudflareaccess.com`, application "Bartaboard admin") covers
`bartaboard.com/admin` and `bartaboard.com/api/admin`. Its policy allows one address, `rshossain.bd@gmail.com`, which
signs in with a one-time code sent by email; the session lasts 24 hours. To let someone else in, add their address to
the policy (Zero Trust → Access → Applications → Bartaboard admin → Policies), or set `ADMIN_EMAIL` and rerun
`access-setup`. The API checks the Access token itself as well, and admits only the addresses in `ADMIN_EMAILS` (`wrangler.toml`),
so it stays closed even if the application or its policy were changed by mistake.

The sign-in page takes any address but sends a code only to an allowed one; for any other it looks the same and sends
nothing, so the page never reveals which address is the owner's. Its header and footer say that only the owner is
authorized (ops task `access-login-page`; Zero Trust → Settings → Custom pages → Login page).

`/api/telegram` is outside Access: it accepts only requests carrying the webhook's secret
(`X-Telegram-Bot-Api-Secret-Token`), and acts only for the admin's own chat (`TELEGRAM_ADMIN_CHAT_ID`).

## The ops workflow

The laptop's shells can't reach Cloudflare's, Telegram's or Facebook's APIs, so setup steps run on GitHub Actions:
`.github/workflows/ops.yml`, dispatched by hand (Actions tab → Ops → Run workflow, or the API). Each reports in the
run's summary.

| Task | Does |
| --- | --- |
| `whoami` | the token's account; KV namespaces, D1 databases, the Pages project's bindings |
| `d1-create`, `d1-migrate` | the database, and the schema (`migrations/`) applied remotely |
| `d1-query` | one SQL statement (`arg`), its rows reported |
| `d1-import-history` | the old path's history (`.social/facebook.json`, from the deploy's cache) copied in |
| `d1-token-check` | `SOCIAL_DB_TOKEN` can read the database |
| `access-setup` | the Zero Trust team (`arg`: its name, first time), the login method, the application and policy |
| `pages-secrets` | `FB_PAGE_TOKEN`, `FB_APP_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` copied to the Pages project |
| `telegram-chat-id`, `telegram-webhook`, `telegram-test` | who wrote to the bot; the webhook; a test message |
| `fb-token-check` | whose Facebook token it is, its scopes and expiry |

## Secrets and settings

| Name | Where | What |
| --- | --- | --- |
| `SOCIAL_DB_TOKEN` | GitHub secret | Cloudflare token, Account › D1 › Edit only: the deploy's way into the database |
| `CLOUDFLARE_OPS_TOKEN` | GitHub secret | Cloudflare token for the ops workflow (D1, Pages, Access, KV read, Zone read) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | GitHub and Pages secrets | the bot; the webhook's shared secret |
| `FB_PAGE_TOKEN`, `FB_APP_SECRET` | GitHub and Pages secrets | as for the deploy (facebook-posting.md) |
| `FB_QUEUE`, `ADMIN_EMAIL`, `TELEGRAM_ADMIN_CHAT_ID` | GitHub variables | the path; who may sign in; the admin's chat |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `FB_PAGE_ID`, `FB_APP_ID`, `TELEGRAM_ADMIN_CHAT_ID` | `wrangler.toml` `[vars]` | public ids the Functions need |

## When something breaks

- **The admin says "not signed in"**: the Access session ran out (24 hours). Reload the page and sign in again.
- **No drafts on Telegram**: Health shows when the deploy last ran; Telegram's webhook state is the `telegram-webhook`
  task's report. A draft also doesn't come when nothing passes the rules yet: the slot's row in the queue says so.
- **A post failed**: its card and Telegram message say Facebook's reason; the next run tries again until 45 minutes
  after its time. "Try again" re-approves it now.
- **Something went out that shouldn't have**: "Take down" on its card (or in History) removes it from the Page; it
  stays in the history, so the story isn't posted again.
- **Stop everything**: /pause on Telegram, or "Pause posting" in the admin. To leave the queue entirely, set FB_QUEUE
  to off: the old path takes over with nothing lost.
