# Bartaboard ads v2 (December 2026): which image goes where, and the text for each

Site and bring-back images are 1080×1350 (4:5); the three follow ads use the 1080×1080 versions, because Meta flags a 4:5 image on a Page-visit ad. All Bangla. Rebuild with `social/source/ads_v2.mjs`.
In every ad: "Add music" off, no AI image variations. Website ads get the URL-parameters line from `docs/promotion.md`.

## A. page-followers-dec26 (Engagement → Facebook Page) · CTA: Follow / Visit Facebook Page

| Ad name | Image | Primary text |
| --- | --- | --- |
| follow-all-news-bn | bartaboard-v2-1-follow-all-news-1080x1080.png | দেশের সব খবর, এক বোর্ডে। ৫০টির বেশি পত্রিকা আর ৩০টির বেশি টিভি চ্যানেলের খবর এক জায়গায়। পেজটি ফলো করুন, কোনো খবর মিস করবেন না। |
| follow-bulletin-bn | bartaboard-v2-2-follow-bulletin-1080x1080.png | দিনের সব খবর, দিনে ৩ বার। সকাল ১০টা, বিকেল ৪টা আর রাত ৯টায় বার্তাবোর্ডের ভিডিও বুলেটিন। ফলো করে রাখুন। |
| follow-sports-bn | bartaboard-v2-3-follow-sports-1080x1080.png | খেলার সব খবর, এক পেজে। ক্রিকেট, ফুটবল আর অন্যান্য খেলার খবর, সব পত্রিকা ও টিভি থেকে। পেজটি ফলো করুন। |

## B. site-visitors-dec26 (Traffic → Website, landing page views) · CTA: Learn more

| Ad name | Image | Link | Primary text | Headline |
| --- | --- | --- | --- | --- |
| feed-4-fifty-outlets-bn | bartaboard-feed-4-fifty-outlets.png (October's winner, unchanged) | https://bartaboard.com/bn/ | as in October | as in October |
| site-one-story-bn | bartaboard-v2-5-site-one-story.png | https://bartaboard.com/bn/ | একই খবর, কোন পত্রিকা কী বলছে? বার্তাবোর্ডে এক নজরে মিলিয়ে পড়ুন। ফ্রি, অ্যাপ নামাতে হবে না। | সব পত্রিকা, এক পেজে |
| site-sports-bn | bartaboard-v2-6-site-sports.png | https://bartaboard.com/bn/news/sports/ | ম্যাচ শেষ? সব পত্রিকার খেলার খবর একসাথে পড়ুন বার্তাবোর্ডে। | খেলার সব খবর, একসাথে |
| site-tv-videos-bn | bartaboard-v2-9-site-tv-videos.png | https://bartaboard.com/bn/videos/ | সব টিভির খবর, এক পেজে। ৩০টির বেশি টিভি চ্যানেলের সংবাদ ভিডিও একসাথে দেখুন বার্তাবোর্ডে। চ্যানেল ঘোরাতে হবে না। | সব টিভির খবরের ভিডিও |

## C. bring-back-dec26 (Traffic → Website, past visitors) · CTA: Learn more

| Ad name | Image | Link | Primary text | Headline |
| --- | --- | --- | --- | --- |
| back-home-screen-bn | bartaboard-v2-7-back-home-screen.png | https://bartaboard.com/bn/ | বার্তাবোর্ড হোম স্ক্রিনে রাখুন। এক ট্যাপে দেশের সব খবর, অ্যাপ স্টোর লাগবে না। | এক ট্যাপে সব খবর |
| back-today-bn | bartaboard-v2-8-back-today.png | https://bartaboard.com/bn/ | আজ কী ঘটল? সব পত্রিকার শীর্ষ খবর এক নজরে দেখে নিন। | আজকের শীর্ষ খবর |

Notes:

- Ads 5 and 6 show real screens of the live sports pages, taken 10 Dec 2026 (football and cricket headlines only). For a
  later run, take fresh ones with `social/source/ads_v2_capture.mjs`, check that nothing political is on screen, and rebuild.
- The other ads use section names and grey lines as illustrations, not real headlines. No ad shows a play button or
  any other control that does not work when tapped (Meta rejects those).
- Rotate: when an ad's frequency passes 3 in 7 days, swap in another image from the same group.
