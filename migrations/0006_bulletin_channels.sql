-- Video bulletins beyond the Facebook Reel (docs/bulletin.md): where the video's files are kept (Cloudflare R2, for
-- the website and for what is posted from an address at its time) and how far each other destination got: the Page's
-- story, the Instagram Reel, the YouTube Short. One JSON object (src/lib/bulletin-store.ts BulletinChannels).
ALTER TABLE bulletins ADD COLUMN channels TEXT NOT NULL DEFAULT '{}';
