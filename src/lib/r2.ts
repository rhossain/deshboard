/**
 * Cloudflare R2, through its S3 API (signed with aws4fetch): where the video bulletins' files are kept, served at
 * MEDIA_URL (the bucket's own domain, media.bartaboard.com). Used by the scripts only.
 *
 * Environment: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (an R2 API token with Object Read & Write on the
 * bucket); R2_BUCKET (default bartaboard-media) and MEDIA_URL (default https://media.bartaboard.com).
 */
import { AwsClient } from "aws4fetch";

export interface R2Access {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Where the bucket is served, without a trailing slash. */
  publicUrl: string;
}

export const MEDIA_URL = "https://media.bartaboard.com";

export function r2FromEnv(env: Record<string, string | undefined>): R2Access | null {
  const accountId = env.R2_ACCOUNT_ID?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket: env.R2_BUCKET?.trim() || "bartaboard-media", publicUrl: (env.MEDIA_URL?.trim() || MEDIA_URL).replace(/\/+$/, "") };
}

const endpoint = (a: R2Access, key: string) => `https://${a.accountId}.r2.cloudflarestorage.com/${a.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

async function send(a: R2Access, key: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const client = new AwsClient({ accessKeyId: a.accessKeyId, secretAccessKey: a.secretAccessKey, service: "s3", region: "auto" });
  const signed = await client.sign(endpoint(a, key), init);
  return fetchImpl(signed, { signal: AbortSignal.timeout(120_000) });
}

/** Stores a file; its public address. Files are named by content (a bulletin's id and version), so cached forever. */
export async function putObject(a: R2Access, key: string, body: Uint8Array, contentType: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const res = await send(a, key, { method: "PUT", body: body as unknown as BodyInit, headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" } }, fetchImpl);
  if (!res.ok) throw new Error(`R2 answered ${res.status} to storing ${key}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return `${a.publicUrl}/${key}`;
}

/** Removes a file; gone already counts as removed. */
export async function deleteObject(a: R2Access, key: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await send(a, key, { method: "DELETE" }, fetchImpl);
  if (!res.ok && res.status !== 404) throw new Error(`R2 answered ${res.status} to removing ${key}`);
}
