// Every product on the site lives in this list. The homepage cards, the category
// filters and the Patch Notes tabs are all built from it.
//
// To add a new product: copy one block below, paste it where you want it in the
// list, and change the words. That's it.
//
//   id          short name with no spaces (used in links, e.g. patch-notes.html#chip)
//   name        the name people see
//   icon        one emoji
//   category    any words you like. Each new category gets its own filter button.
//   status      'available', 'beta' or 'soon' (coming soon)
//   platforms   where it runs, e.g. ['Windows', 'Android', 'iOS', 'Web']
//   summary     a sentence or two about it
//   link        (optional) main button: { text: 'Open →', href: 'https://...' }
//   liveSwitch  (optional) name of an on/off switch in config.js. While it's false the
//               product shows as "Coming soon" with a disabled button, whatever
//               status and link say. When it's true, status and link are used.
//   downloads   (optional) name of the download switches in config.js (see "leafious" there)
//               Every download goes through a checkout with the Terms and Privacy boxes:
//               FREE (default): /get/ is a $0 checkout, then the download starts.
//               PAID: add the product with a price to worker/src/products.js and give it a
//                     store page (copy /gearleaf/). /get/ then sends people to that page.
//   storePage   (optional) the paid store page, if it isn't /<id>/
//   trial       (optional) for a subscription app that's free to download with a trial,
//               e.g. { badge: 'Free trial', text: 'Free 3-day trial, then ...' }
//   video       (optional) a short intro video shown on the card, e.g.
//                 { src: 'assets/videos/x.mp4', poster: 'assets/videos/x.jpg', length: '1:24', tall: true }
//                 tall = a phone-shaped (vertical) video
//   patchNotes  EVERY product gets a Patch Notes tab automatically, even while it's in
//               development. Its hand-written notes live in patch-notes/<id>.md (make that
//               file when you add a product). Optional extras:
//                 releasesRepo  GitHub repo whose releases are also shown as notes (automatic)
//                 file          use a different notes file
//                 platforms     true = Windows / Android / iOS sub-tabs
//                 noDownloads   true = never show download buttons on the notes
//               patchNotes: false hides a product from the Patch Notes page.
window.PRODUCTS = [
  {
    id: 'leafious',
    name: 'Leafious',
    icon: '⚡',
    category: 'Creator tools',
    // Beta or paid follows LEAFIOUS_PAID in config.js.
    status: (window.SITE || {}).LEAFIOUS_PAID ? 'available' : 'beta',
    platforms: ['Windows', 'Android', 'iOS'],
    trial: (window.SITE || {}).LEAFIOUS_PAID ? { badge: 'Free trial', text: 'Free 3-day trial, then $9.99 a month or $99 a year.' } : undefined,
    summary: 'An all-in-one stream companion for alerts, chat commands, gift actions and moderation across TikTok, Twitch, YouTube, Kick and more.',
    downloads: 'leafious',
    video: { src: 'assets/videos/leafious-intro-2026.mp4', poster: 'assets/videos/leafious-intro-2026.jpg', length: '1:02', tall: true },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/leafious-updates', file: 'patch-notes/leafious.md', platforms: true }
  },
  {
    id: 'codex',
    name: 'The Enigma Codex',
    icon: '📖',
    category: 'Guides',
    status: 'available',
    platforms: ['Web'],
    summary: 'The TikTok & TikTok LIVE strategy book. Practical, tested playbooks for growing your audience, running better LIVEs and turning viewers into a community.',
    link: { text: 'Open the Codex →', href: 'https://kottonmouthleaf.github.io/index.html/' },
    video: { src: 'assets/videos/codex-intro.mp4?v=2', poster: 'assets/videos/codex-intro.jpg', length: '0:50', tall: true },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/index.html', file: 'patch-notes/codex.md' }
  },
  {
    id: 'gearleaf',
    name: 'Gearleaf',
    icon: '🔧',
    category: 'Business tools',
    status: 'available',
    liveSwitch: 'GEARLEAF_LIVE',
    platforms: ['Windows'],
    summary: 'Fast, offline-first Windows shop management software built for independent mechanics, featuring instant repair orders, docked Identifix and parts lookup, one-click Google Drive backups, and zero monthly SaaS bloat.',
    link: { text: 'Get Gearleaf →', href: '/gearleaf/' },
    video: { src: 'assets/videos/gearleaf-intro.mp4', poster: 'assets/videos/gearleaf-intro.jpg', length: '1:24' }
  },
  {
    id: 'leafcast',
    name: 'Leafcast',
    icon: '🎭',
    category: 'Creator tools',
    status: 'soon',
    summary: 'Real-time avatar face tracking. Bring your own character to life on camera with expression and head tracking.',
    patchNotes: { file: 'patch-notes/leafcast.md' }
  },
  {
    id: 'ringside',
    name: 'Ringside',
    icon: '🥊',
    category: 'Creator tools',
    status: 'soon',
    platforms: ['Web'],
    summary: 'A battle board for TikTok LIVE creators and agencies: post open PK challenges, lock in fight cards, auto-track battle scores and climb the creator and agency leaderboards.',
    video: { src: 'assets/videos/ringside-intro.mp4', poster: 'assets/videos/ringside-intro.jpg', length: '0:46', tall: true }
  },
  {
    id: 'statdrop',
    name: 'Statdrop',
    icon: '📊',
    category: 'Creator tools',
    status: 'soon',
    platforms: ['Android', 'iOS'],
    summary: 'TikTok LIVE stats for creators and agencies. Add a creator\'s @handle and every LIVE is recorded automatically, with no creator logins. See what grows your LIVEs and get a report on the 15th and last day of every month.',
    video: { src: 'assets/videos/statdrop-intro.mp4', poster: 'assets/videos/statdrop-intro.jpg', length: '1:11', tall: true }
  },
  {
    id: 'streetfolk',
    name: 'Street Folk',
    icon: '🏘️',
    category: 'Games',
    status: 'soon',
    summary: 'A multiplayer life sim set in a shared neighborhood. Create your own character, claim a lot, build and furnish your home, work jobs to earn credits and keep up with everyday needs. Includes a Streamer Mode for playing live.'
  },
  {
    id: 'chip',
    name: 'Chip',
    icon: '🎛️',
    category: 'AI & automation',
    status: 'soon',
    summary: 'A personal AI co-pilot built for hands-free voice control, desktop automation and real-time OBS scene and graphic direction, without cloud lock-in.',
    video: { src: 'assets/videos/chip-intro.mp4', poster: 'assets/videos/chip-intro.jpg', length: '1:12' },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/chip-updates', file: 'patch-notes/chip.md', noDownloads: true }
  }
];
