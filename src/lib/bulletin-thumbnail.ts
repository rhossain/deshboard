/**
 * A video's thumbnail on YouTube, the Page and Instagram (docs/bulletin.md, "Thumbnails on YouTube"): what it says. The picture itself is
 * scripts/bulletin/thumbnail.html, rendered by scripts/render-thumbnail.mjs: the logo, one chip, the headline as large
 * as it fits, the site. The video's cover and a frame of a story carry too much to read in the channel's grid.
 */
import { type BulletinLook, type BulletinStory, bulletinSpec } from "./bulletin";

/** Which design a Short's thumbnail is (ChannelState.thumbV): 1 was the cover or a frame, 2 is this one. */
export const THUMB_VERSION = 2;

export interface ThumbnailCard {
  look: BulletinLook;
  chip: string;
  headline: string;
}

/**
 * The bulletin's own Short (`story` null): its first headline under "বুলেটিন · <its time>". A story on its own: its
 * headline under its section. In the colours of the bulletin's time of day. Null when the story isn't there.
 */
export function thumbnailCard(at: number, stories: BulletinStory[], story: number | null): ThumbnailCard | null {
  if (!stories.length) return null;
  const spec = bulletinSpec(at, stories);
  const of = spec.stories[story ?? 0];
  if (!of) return null;
  return { look: spec.look, chip: story === null ? `বুলেটিন · ${spec.slotLabel}` : of.section, headline: of.headline };
}
