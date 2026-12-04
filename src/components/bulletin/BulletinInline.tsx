"use client";

/** A bulletin's page player: BulletinPlayer inline, starting at ?t= when a chapter's link (Google's too) asks. */
import { useSyncExternalStore } from "react";
import type { SiteBulletin } from "@/lib/bulletin-site";
import { BulletinPlayer } from "./BulletinPlayer";

const noChange = () => () => undefined;

export function BulletinInline({ bulletin }: { bulletin: SiteBulletin }) {
  // The address's ?t= in the browser; none while the page is prerendered.
  const search = useSyncExternalStore(noChange, () => location.search, () => "");
  const t = Number(new URLSearchParams(search).get("t"));
  const at = Number.isFinite(t) && t > 0 && t < bulletin.duration ? t : undefined;
  return <BulletinPlayer bulletins={[bulletin]} at={at} />;
}
