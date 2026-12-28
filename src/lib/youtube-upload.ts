/**
 * The YouTube Short (docs/bulletin.md): the bulletin's video uploaded to the Bartaboard channel through the YouTube
 * Data API, with fetch only. A vertical video of three minutes or less is a Short by itself. Scheduled with publishAt
 * (private until then, as YouTube requires), labelled as containing synthetic media (the voice is AI's).
 *
 * Until Google's audit of the API project passes, videos uploaded through the API are locked private for good, which
 * is why BULLETIN_YOUTUBE stays off until then (bulletin-channels.ts).
 *
 * Environment: YT_CLIENT_ID, YT_CLIENT_SECRET (the project's OAuth client) and YT_REFRESH_TOKEN (the channel's
 * consent, scope https://www.googleapis.com/auth/youtube: upload, and delete when a bulletin is taken down).
 */
export interface YouTubeAccess {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export function youtubeFromEnv(env: Record<string, string | undefined>): YouTubeAccess | null {
  const clientId = env.YT_CLIENT_ID?.trim();
  const clientSecret = env.YT_CLIENT_SECRET?.trim();
  const refreshToken = env.YT_REFRESH_TOKEN?.trim();
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

/** YouTube's title limit. */
export const TITLE_MAX = 100;
/** Nearer than this to its time, it goes public at once rather than scheduled. */
const SCHEDULE_MIN_MS = 5 * 60_000;

/** An access token for the channel, from its refresh token. */
export async function youtubeToken(yt: YouTubeAccess, fetchImpl: typeof fetch = fetch): Promise<string> {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: yt.clientId, client_secret: yt.clientSecret, refresh_token: yt.refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google refused the channel's sign-in (${res.status}${body.error ? `: ${body.error}` : ""}${body.error_description ? `, ${body.error_description}` : ""})`);
  return body.access_token;
}

export interface Short {
  title: string;
  description: string;
  tags?: string[];
  /** When it goes public (ms); omitted or too near, at once. */
  at?: number;
}

/** Uploads the video (resumable upload, picked up again where it broke off); its id, and whether it is scheduled. */
export async function uploadShort(yt: YouTubeAccess, video: Uint8Array, short: Short, now = Date.now(), fetchImpl: typeof fetch = fetch, pause = sleep): Promise<{ id: string; scheduled: boolean }> {
  const token = await youtubeToken(yt, fetchImpl);
  const scheduled = short.at !== undefined && short.at - now >= SCHEDULE_MIN_MS;
  const meta = {
    snippet: {
      title: short.title.slice(0, TITLE_MAX),
      description: short.description.slice(0, 5000),
      categoryId: "25", // News & Politics
      defaultLanguage: "bn",
      defaultAudioLanguage: "bn",
      ...(short.tags?.length ? { tags: short.tags } : {}),
    },
    status: {
      privacyStatus: scheduled ? "private" : "public",
      ...(scheduled ? { publishAt: new Date(short.at!).toISOString() } : {}),
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    },
  };
  const start = await fetchImpl("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(video.byteLength), "X-Upload-Content-Type": "video/mp4" },
    body: JSON.stringify(meta),
    signal: AbortSignal.timeout(30_000),
  });
  const session = start.headers.get("location");
  if (!start.ok || !session) throw new Error(`YouTube didn't open an upload (${start.status}): ${(await start.text().catch(() => "")).slice(0, 300)}`);
  const body = await sendResumable(session, video, fetchImpl, pause);
  if (!body.id) throw new Error(`YouTube didn't take the video: ${body.error?.message ?? "no reason given"}`);
  if (body.status?.uploadStatus === "rejected") throw new Error(`YouTube rejected the video (${body.status.rejectionReason ?? "no reason given"})`);
  return { id: body.id, scheduled };
}

interface UploadAnswer {
  id?: string;
  status?: { uploadStatus?: string; rejectionReason?: string };
  error?: { message?: string };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** How many times a broken-off upload is picked up again where YouTube's copy ends. */
const RESUMES = 5;

/** A network error's own reason: fetch only says "fetch failed", with the socket's error as its cause. */
const why = (e: unknown) => {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  return [err.message, err.cause?.code, err.cause?.message].filter(Boolean).join(": ");
};

/**
 * Sends the video into a resumable session. A connection that breaks off mid-way (fetch's "fetch failed") leaves
 * YouTube with part of the file, a video that stays at "Processing will begin shortly" for good; so after a break,
 * or a 5xx, it asks YouTube how much arrived and sends the rest, as Google's resumable protocol allows.
 */
async function sendResumable(session: string, video: Uint8Array, fetchImpl: typeof fetch, pause: (ms: number) => Promise<void>): Promise<UploadAnswer> {
  const size = video.byteLength;
  let from = 0;
  let last = "";
  for (let attempt = 0; attempt <= RESUMES; attempt++) {
    if (attempt > 0) {
      await pause(Math.min(2 ** attempt, 30) * 1000);
      // Where YouTube's copy ends: 308 with "Range: bytes=0-N" (or none yet), or done already.
      try {
        const probe = await fetchImpl(session, { method: "PUT", headers: { "Content-Length": "0", "Content-Range": `bytes */${size}` }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
        if (probe.status === 200 || probe.status === 201) return (await probe.json().catch(() => ({}))) as UploadAnswer;
        if (probe.status === 404 || probe.status === 410) throw new Error(`YouTube dropped the upload (${probe.status}) after: ${last}`);
        if (probe.status !== 308) {
          last = `asking how much arrived got ${probe.status}`;
          continue;
        }
        const range = probe.headers.get("range")?.match(/bytes=0-(\d+)/);
        from = range ? Number(range[1]) + 1 : 0;
      } catch (e) {
        if ((e as Error).message.startsWith("YouTube dropped")) throw e;
        last = `asking how much arrived: ${why(e)}`;
        continue;
      }
    }
    const part = video.subarray(from);
    try {
      const put = await fetchImpl(session, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4", ...(from > 0 ? { "Content-Range": `bytes ${from}-${size - 1}/${size}` } : {}) },
        body: part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer,
        redirect: "manual",
        signal: AbortSignal.timeout(600_000),
      });
      const answer = (await put.json().catch(() => ({}))) as UploadAnswer;
      if (put.ok) return answer;
      if (put.status < 500 && put.status !== 308) throw new Error(`YouTube didn't take the video (${put.status}): ${answer.error?.message ?? "no reason given"}`);
      last = `sending got ${put.status}`;
    } catch (e) {
      if ((e as Error).message.startsWith("YouTube didn't take")) throw e;
      last = `sending broke off: ${why(e)}`;
    }
  }
  throw new Error(`the upload didn't finish after ${RESUMES} resumes (${last})`);
}

/** Removes a video (a stopped or taken-down bulletin's); gone already counts as removed. */
export async function deleteShort(yt: YouTubeAccess, id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const token = await youtubeToken(yt, fetchImpl);
  const res = await fetchImpl(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok && res.status !== 404) throw new Error(`YouTube answered ${res.status} to removing the video`);
}

/** Whether YouTube has finished processing the video: only then does a Short take a thumbnail of its own. */
export async function shortProcessed(yt: YouTubeAccess, id: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const token = await youtubeToken(yt, fetchImpl);
  const res = await fetchImpl(`https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`YouTube answered ${res.status} to asking about the video`);
  const item = ((await res.json()) as { items?: { status?: { uploadStatus?: string }; processingDetails?: { processingStatus?: string } }[] }).items?.[0];
  return item?.processingDetails?.processingStatus === "succeeded" || item?.status?.uploadStatus === "processed";
}

/**
 * The Short's own thumbnail (thumbnails.set, which takes Shorts since 2026; a JPEG, 9:16). Without one YouTube picks
 * a frame itself, a different kind every time: a story, the closer, a scene change's flat colour.
 */
export async function setShortThumbnail(yt: YouTubeAccess, id: string, image: Uint8Array, fetchImpl: typeof fetch = fetch): Promise<void> {
  const token = await youtubeToken(yt, fetchImpl);
  const res = await fetchImpl(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(id)}&uploadType=media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    body: image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) as ArrayBuffer,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const why = ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(`YouTube answered ${res.status} to the thumbnail${why ? `: ${why}` : ""}`);
  }
}

/**
 * The thumbnail once the video is processed: asked for up to `tries` times, `waitMs` apart. "set", or "pending" when
 * YouTube was still processing at the end (the timed run tries again). Throws when YouTube refuses the thumbnail.
 */
export async function thumbnailWhenReady(yt: YouTubeAccess, id: string, image: Uint8Array, opts: { tries?: number; waitMs?: number } = {}, fetchImpl: typeof fetch = fetch, pause = sleep): Promise<"set" | "pending"> {
  const tries = opts.tries ?? 12;
  for (let i = 0; i < tries; i++) {
    if (await shortProcessed(yt, id, fetchImpl)) {
      await setShortThumbnail(yt, id, image, fetchImpl);
      return "set";
    }
    if (i < tries - 1) await pause(opts.waitMs ?? 10_000);
  }
  return "pending";
}

export const shortLink = (id: string) => `https://www.youtube.com/shorts/${id}`;
