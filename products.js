// Every product on the site lives in this list. The Software page, each
// product's own page (/product/?p=<id>) and the Patch Notes tabs are all built from it.
//
// To add a new product: copy one block below, paste it where you want it in the
// list, and change the words. That's it.
//
//   id          short name with no spaces (used in links, e.g. patch-notes.html#chip)
//   name        the name people see
//   icon        one emoji
//   category    any words you like. For your own sorting; not shown right now.
//   status      'available', 'beta' or 'soon' (coming soon)
//   platforms   where it runs, e.g. ['Windows', 'Android', 'iOS', 'Web']
//   tagline     a few words, shown on the Software page
//   cover       (optional) tall 720x900 picture for the Software page. Without one, the name is shown.
//   shot        (optional) picture for the product's own page: { src: '/assets/shots/x.jpg', pos: '50% 50%', size: 'cover' }
//               wide: true shows a wide screenshot uncropped on the product's own page.
//   points      (optional) three short [title, text] pairs for the product's own page
//   summary     a sentence or two about it, shown on the product's own page
//   link        (optional) main button: { text: 'Open →', href: 'https://...' }
//   liveSwitch  (optional) name of an on/off switch in config.js. While it's false the
//               product shows as "Coming soon" with a disabled button, whatever
//               status and link say. When it's true, status and link are used.
//   downloads   (optional) name of the download switches in config.js (see "leafious" there)
//               Every download goes through a checkout with the Terms and Privacy boxes:
//               FREE (default): /get/ is a $0 checkout, then the download starts.
//               PAID: add the product with a price to worker/src/products.js and give it a
//                     store page (copy /gearleaf/). /get/ then sends people to that page.
//   release     (optional) the newest version, for a product whose downloads are in its own releasesRepo:
//               { version: 'v1.0.0', windows: 'file name.exe' }. Without it, /download/<platform> is used.
//   stage       (optional) how far along it is, e.g. 'Early Access Beta': a label on its cover, its page, the checkout and its notes
//   note        (optional) small print under the buttons: what it needs, what to expect
//   storePage   (optional) the paid store page, if it isn't /<id>/
//   trial       (optional) for a subscription app that's free to download with a trial,
//               e.g. { badge: 'Free trial', text: 'Free 3-day trial, then ...' }
//   video       (optional) a short intro video, played from the product's own page, e.g.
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
    tagline: 'Alerts, chat commands and gift actions for live streamers.',
    cover: '/assets/covers/leafious.jpg',
    shot: { src: '/assets/shots/leafious.jpg', pos: '50% 40%', size: 'cover' },
    points: [['Alerts and gift actions', 'Show alerts and set off actions when gifts come in.'], ['Chat commands', 'Run chat commands and moderation from the same app.'], ['One app for every stream', 'Works across TikTok, Twitch, YouTube, Kick and more.']],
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
    tagline: 'The TikTok LIVE strategy book.',
    cover: '/assets/covers/codex.jpg',
    shot: { src: '/assets/videos/codex-intro.jpg' },
    points: [['Grow your audience', 'Practical, tested playbooks you can use right away.'], ['Run better LIVEs', 'Clear plans for before, during and after you go live.'], ['Build a community', 'Turn viewers into people who come back.']],
    icon: '📖',
    category: 'Guides',
    status: 'available',
    platforms: ['Web'],
    summary: 'The TikTok & TikTok LIVE strategy book. Practical, tested playbooks for growing your audience, running better LIVEs and turning viewers into a community.',
    link: { text: 'Open the Codex →', href: '/codex/' },
    video: { src: 'assets/videos/codex-intro.mp4?v=2', poster: 'assets/videos/codex-intro.jpg', length: '0:50', tall: true },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/index.html', file: 'patch-notes/codex.md' }
  },
  {
    id: 'gearleaf',
    name: 'Gearleaf',
    tagline: 'Shop management for independent mechanics.',
    cover: '/assets/covers/gearleaf.jpg',
    shot: { src: '/assets/shots/gearleaf.jpg', pos: '0 0', size: 'cover', wide: true },
    points: [['Instant repair orders', 'Find a customer or car and start a ticket in seconds.'], ['Parts lookup built in', 'Identifix and parts lookup stay docked next to the ticket.'], ['Backed up for you', 'One click saves everything to Google Drive.']],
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
    tagline: 'Avatar face tracking.',
    cover: '/assets/covers/leafcast.jpg',
    shot: { src: '/assets/shots/leafcast.jpg' },
    points: [['Bring your own character', 'Put your character on camera in real time.'], ['Expression tracking', 'Your avatar follows your face.'], ['Head tracking', 'It moves when you move.']],
    icon: '🎭',
    category: 'Creator tools',
    status: 'soon',
    summary: 'Real-time avatar face tracking. Bring your own character to life on camera with expression and head tracking.',
    patchNotes: { file: 'patch-notes/leafcast.md' }
  },
  {
    id: 'ringside',
    name: 'Ringside',
    tagline: 'A battle board for TikTok LIVE.',
    cover: '/assets/covers/ringside.jpg',
    shot: { src: '/assets/shots/ringside.jpg', pos: '50% 34%', size: 'cover' },
    points: [['Open challenges', 'Post PK challenges and lock in fight cards.'], ['Automatic scores', 'Battle scores are tracked for you.'], ['Leaderboards', 'Climb the creator and agency rankings.']],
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
    tagline: 'TikTok LIVE stats, recorded for you.',
    cover: '/assets/covers/statdrop.jpg',
    shot: { src: '/assets/shots/statdrop.jpg', pos: '50% 42%', size: '108% auto' },
    points: [['Just add a handle', 'Every LIVE is recorded automatically, with no creator logins.'], ['See what works', 'Find out what grows your LIVEs.'], ['Regular reports', 'A new report on the 15th and last day of every month.']],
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
    tagline: 'A multiplayer life sim.',
    cover: '/assets/covers/streetfolk.jpg',
    shot: { src: '/assets/shots/streetfolk.jpg' },
    points: [['Make it yours', 'Create a character, buy a home and furnish it your way.'], ['Live in the neighborhood', 'Work jobs, run a business and keep up with everyday needs.'], ['Streamer Mode', 'Made for playing live.']],
    icon: '🏘️',
    category: 'Games',
    status: 'beta',
    platforms: ['Windows'],
    summary: 'A multiplayer life sim set in a shared city. Create your own character, work jobs, run a business, buy and furnish a home and keep up with everyday needs, alone or with friends. Includes a Streamer Mode for playing live.',
    stage: 'Early Access Beta',
    note: 'Early version for Windows 10 or 11 with a DirectX 12 graphics card. The setup file downloads about 3.5 GB more while it installs and needs about 8 GB of free space. Grown-up characters can visit bars, a casino and a cannabis shop. Windows may show an "unknown publisher" warning, because this early version isn\'t signed yet. It\'s free during the beta. Later it becomes a paid game, and you\'ll need to buy it then to keep playing.',
    downloads: 'streetfolk',
    // Free or paid is switched in 4Leaf Admin (Street Folk tab), not here. Paid sends people to this page.
    storePage: '/streetfolk/',
    // The newest version: change both when a new one is out.
    release: { version: 'v0.8.0', windows: 'StreetFolk-Setup-0.8.0.exe' },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/streetfolk-updates' }
  },
  {
    id: 'gromwell',
    name: 'Gromwell',
    tagline: 'A magic academy RPG.',
    cover: '/assets/covers/gromwell.jpg',
    shot: { src: '/assets/shots/gromwell.jpg' },
    points: [['Go to class', 'Learn your magic in playable class drills, on a strict bell timetable.'], ['Climb the ranks', 'Eight ranks, all the way from Human to Headmaster.'], ['Mind the rules', 'Watch out for prefects and be back before curfew.']],
    icon: '🏰',
    category: 'Games',
    status: 'soon',
    summary: 'A magical academy RPG. Follow the bell, learn your spells in class, take on quests and a story in seven chapters, and work your way up from Human to Headmaster.'
  },
  {
    id: 'twobyfour',
    name: 'Two by Four',
    tagline: 'A zombie survival game.',
    cover: '/assets/covers/twobyfour.jpg',
    shot: { src: '/assets/shots/twobyfour.jpg' },
    points: [['Scavenge by day', 'Search houses and wrecks for food, tools and materials.'], ['Build and dig', 'Put up a base block by block, or dig down for stone and iron.'], ['Survive the Blood Moon', 'Every seventh night, they come for your base.']],
    icon: '🪓',
    category: 'Games',
    status: 'soon',
    summary: 'A survival game in a foggy, abandoned town. Scavenge by day, build a base out of blocks, and hold it when the Blood Moon comes on every seventh night.'
  },
  {
    id: 'chip',
    name: 'Chip',
    tagline: 'A hands-free AI co-pilot for your PC.',
    cover: '/assets/covers/chip.jpg',
    shot: { src: '/assets/shots/chip.jpg', pos: '50% 50%', size: 'cover' },
    points: [['Hands-free voice control', 'Talk to your PC and let it do the work.'], ['Desktop automation', 'Hand off the repetitive jobs.'], ['Runs your stream', 'Real-time OBS scene and graphic direction.']],
    icon: '🎛️',
    category: 'AI & automation',
    status: 'soon',
    summary: 'A personal AI co-pilot built for hands-free voice control, desktop automation and real-time OBS scene and graphic direction, without cloud lock-in.',
    video: { src: 'assets/videos/chip-intro.mp4', poster: 'assets/videos/chip-intro.jpg', length: '1:12' },
    patchNotes: { releasesRepo: 'Kottonmouthleaf/chip-updates', file: 'patch-notes/chip.md', noDownloads: true }
  }
];
