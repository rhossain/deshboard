-- Plays of the video bulletins on the website (functions/api/bulletin-play.ts): a count per bulletin and Dhaka day,
-- nothing about who played it. Read by the timed run into each bulletin's numbers (src/lib/bulletin-stats.ts).
CREATE TABLE bulletin_plays (
  bulletin_id TEXT NOT NULL,
  day TEXT NOT NULL,
  plays INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bulletin_id, day)
);
