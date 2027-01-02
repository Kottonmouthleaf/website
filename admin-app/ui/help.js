// Plain-English help for every page, button and setting (1.3.3).
// 1. Each page gets a "What is this page?" box under its title that lists what every part does.
//    Click "Hide" to fold it away; it stays folded on that page until you open it again.
// 2. Hover over (or keyboard-focus) any button, setting or tab to see what it does.
// The app itself is untouched: this file only reads the page and adds help next to it.
(function () {
  'use strict';
  const main = document.getElementById('main');

  // ---------- what each page is for ----------
  // items: [name on screen, what it does]. "Careful" marks things that change what customers see or pay.
  const PAGES = {
    home: {
      what: 'Your starting point. It shows what needs your attention and how this month is going. Nothing on this page changes anything. Clicking an item just takes you to the right page.',
      items: [
        ['Needs attention', 'A to-do list made from everything the app can check: settings that aren\'t finished, things waiting for you to approve, warnings. Red is important, yellow is "should do", grey is just so you know.'],
        ['This month', 'Money in, refunds, sales tax collected and sales for this calendar month, across every program.'],
        ['Quick actions', 'Shortcuts to the things you do most often. Each one just opens a page.'],
        ['Version / Check for updates', 'Bottom left. Shows which version of this app you have. The app checks for a newer one by itself every few hours.'],
      ],
    },
    customers: {
      what: 'Look someone up. Type an email, name or key and it searches every program at once. Searching never changes anything. Only the buttons on a result do.',
      items: [
        ['Keys and licenses', 'Every key that matches: what program, who has it, how they got it (bought or free), whether it works, and how many PCs use it.'],
        ['Turn off (on a free key)', 'Careful: the key stops working in the program. You can\'t turn it back on from here; make them a new key instead.'],
        ['Cancel billing', 'Careful: PayPal stops charging them for Updates & Priority Support. Their program keeps working. They keep updates until the time they paid for runs out.'],
        ['Choose… (Leafious keys)', 'A menu of actions for a Leafious key: give free days, remove one of their devices, turn access off or back on, cancel their PayPal billing, or delete the key. Each one asks you first.'],
        ['Payments', 'Money they paid you (and refunds), from the tax ledger.'],
        ['Free downloads', 'Times they downloaded a free program and accepted your Terms.'],
        ['Terms agreed at checkout', 'Proof they accepted your Terms and Privacy Policy when they bought. Keep this in case of a dispute.'],
      ],
    },
    payments: {
      what: 'Connects your PayPal business account so people can pay you. You normally set this up once and leave it alone.',
      items: [
        ['1. Your PayPal app keys', 'The Client ID and Secret are like a username and password that let your website talk to PayPal. You get them at developer.paypal.com under Apps & Credentials. Live keys = real money, Sandbox keys = fake test money.'],
        ['Save PayPal keys', 'Careful: checks the keys with PayPal and saves them. If they\'re wrong, people can\'t pay. Leafious and the website store both use them.'],
        ['2. Real money or test money', 'Live means customers are really charged. Sandbox is a pretend mode for testing with fake PayPal accounts. Only switch Leafious to Live when you\'re ready to take real money.'],
        ['3. Payment alerts', 'Lets PayPal tell your website the moment someone pays, renews or gets a refund, so keys and the tax ledger update by themselves. Clicking Connect again is harmless.'],
        ['Open PayPal', 'Opens your PayPal business account in the browser.'],
      ],
    },
    prices: {
      what: 'What each program costs. Changing a price here changes it on the website and in PayPal at the same time.',
      items: [
        ['Lifetime license', 'The one-time price to buy the program and keep it forever.'],
        ['Updates & Priority Support', 'The yearly (or monthly) price for new versions and faster help. Optional for buyers.'],
        ['Save prices', 'Careful: new buyers pay the new price within about a minute. People who already pay keep their old price.'],
        ['Back to the website default', 'Removes your price change and goes back to the price written in the website\'s own files.'],
        ['On sale / Not on sale yet', 'Whether people can buy that program on the website right now. This is set in the website itself, not here.'],
        ['Leafious subscriptions', 'Leafious plans (name, price, and whether it bills every month or year). Saving sends the new prices to PayPal and to the Leafious app.'],
      ],
    },
    free: {
      what: 'Give someone a program for free: a beta tester, a friend, a giveaway winner. Free keys are not sales, so they don\'t count as income.',
      items: [
        ['Program', 'Which program the key is for.'],
        ['Their email / name', 'Who it\'s for. For store programs they use this email with the key to sign in at 4leafsoftware.com/account and download.'],
        ['How long / Updates', 'Leafious: how many days the key works. Other programs: the key works forever, and this sets how long they get new versions.'],
        ['Note to yourself', 'Only you see this. Write why you gave it, like "beta tester".'],
        ['Make key', 'Creates the key and copies it so you can paste it to them. Nothing is emailed to them; you send it yourself.'],
        ['Keys you\'ve given', 'Every free key, who has it, and whether it still works.'],
        ['Turn off', 'Careful: that key stops working.'],
      ],
    },
    taxes: {
      what: 'Your bookkeeping for taxes. Every sale through PayPal lands here by itself. Use it at tax time and for quarterly estimated payments. Looking around changes nothing.',
      items: [
        ['Program / Year / Show (top)', 'Pick which program and which dates the numbers cover. Only changes what you see.'],
        ['Overview', 'Totals for Schedule C (the business part of your tax return): money in, refunds, PayPal fees and profit. Also quarters, IRS estimated-tax periods, and sales by state.'],
        ['Mark paid', 'Ticks off an estimated-tax payment you made to the IRS, just as a reminder for you.'],
        ['Sales tax nexus', 'If you sell a lot into another state, that state may want you to collect its sales tax. This warns you when you get close (Watch = 70% of the limit).'],
        ['Ledger & exports', 'Every payment and refund, one per line. Download spreadsheets (CSV) for your tax preparer.'],
        ['Add an entry by hand', 'Only for money that didn\'t go through PayPal, like a cash sale. PayPal sales are added by themselves.'],
        ['Receipt', 'Prints a receipt for one payment.'],
        ['Filing & sales tax', 'The 1099-K check (compares PayPal\'s numbers with yours), Illinois sales tax settings, and a checklist of tax forms and due dates.'],
        ['Collect Illinois sales tax', 'Careful: when On, Illinois buyers are charged sales tax at checkout. Only turn it on once you\'re registered with Illinois.'],
        ['Check with PayPal now', 'Downloads this year\'s payments from PayPal and adds any the ledger missed. Safe to click any time.'],
      ],
    },
    activity: {
      what: 'A diary of every change made from this app on this PC, newest first, so you can see what you (or anyone using this PC) changed and when. Passwords and keys are never written here.',
      items: [
        ['Everything / Search / Only failed', 'Filters for the list. They only change what you see.'],
        ['Result', 'Done means it worked. Failed shows the reason.'],
      ],
    },
    livestats: {
      what: 'Controls for LIVE Stats, your TikTok LIVE analytics app. Most of this runs by itself on a schedule; these are manual buttons for checking or catching up.',
      items: [
        ['Connect LIVE Stats', 'One-time setup: the LIVE Stats web address and its sign-in code (ADMIN_TOKEN from Cloudflare).'],
        ['Health', 'Whether the LIVE Stats server is answering.'],
        ['Check who is LIVE now', 'Looks right now for tracked creators who are live. Harmless.'],
        ['Preview reports', 'Builds the reports without sending anyone a notification. Harmless.'],
        ['Send report notifications now', 'Careful: every creator gets a push notification with their stats so far.'],
        ['Resend failed notifications', 'Tries again for notifications that didn\'t go through earlier.'],
        ['Delete data older than 180 days', 'Careful: deletes old raw LIVE data. Saved reports stay. This also happens by itself.'],
        ['Creators being tracked', 'The TikTok accounts LIVE Stats is recording. Add or remove them in the LIVE Stats app itself.'],
        ['Disconnect LIVE Stats', 'This app forgets the LIVE Stats address and code. LIVE Stats keeps running.'],
      ],
    },
    ringside: {
      what: 'Your master controls for Ringside, the TikTok LIVE battle board. Agencies apply, you approve them, and their owners manage their own members.',
      items: [
        ['Open Ringside', 'Opens the Ringside website in your browser.'],
        ['Admin access codes', 'A code lets an agency owner sign in at 4leafsoftware.com/ringside/admin and manage only their own agency. Pick the agency, type who it\'s for, click Make code, and send them the code. It\'s shown only once.'],
        ['Turn off / Turn on (code)', 'Turn off signs that person out and stops the code working. Turn on lets it work again.'],
        ['Remove (code)', 'Careful: deletes the code for good.'],
        ['Agency applications', 'Agencies waiting for you. Approve lets them in; Reject turns them down.'],
        ['Agencies', 'Approved agencies. New code makes a new join code for their creators (the old one stops working). Change lead picks a new person in charge. Revoke removes their approval.'],
        ['Matches', 'Battles that are scheduled, live, disputed or finished. You can fix scores, winner, MVP and status, then Save changes.'],
        ['Clear no-show flags', 'Removes "didn\'t show up" marks from a match, for example if it was a mistake.'],
        ['Delete match', 'Careful: removes the match completely.'],
        ['Creator tools', 'Reset PIN gives a creator a new 4-digit PIN. Set league moves them to league A to D. Delete profile frees a TikTok handle someone claimed by mistake, and deletes their matches too (careful).'],
        ['Score watcher', 'The robot that reads scores during battles. Release lease is only for when it crashed and a new one won\'t start.'],
      ],
    },
    statdrop: {
      what: 'Your master control for Statdrop. You see and edit every manager, every team and every creator, without signing in on the website. Use the buttons along the top to switch between creators, managers, health and your master key.',
      items: [
        ['Push stats now', 'Sends the "report so far" notification right now to everyone, one team, or (with the Push stats button on a row) one creator. It doesn\'t change any data. The usual reports on the 15th and month end still go out.'],
        ['All creators', 'Every creator on every team. Filter by team or search. "Recorder" shows if Statdrop is recording them right now: LIVE now, Reconnecting, Error (the red text says why) or Idle (not live).'],
        ['Add creator', 'Starts recording a TikTok @handle. Pick a team, or "No team" to keep them under you.'],
        ['Choose… (creator)', 'Show stats, open them in Statdrop, move them to another team, change their display name, pause or resume recording, copy or reset their private link, or remove them.'],
        ['🔔 Alerts on', 'How many phones (or computers) turned on Statdrop notifications for that creator. Just opening the link doesn\'t count: they have to tap "Turn on notifications" in Statdrop and allow it. On iPhone that only works after "Add to Home Screen" and opening Statdrop from the Home Screen. Push stats only reaches these devices.'],
        ['Pause recording', 'Stops recording but keeps all their stats. Use this instead of Remove if you might want them back.'],
        ['Remove creator', 'Careful: permanently deletes every LIVE recorded for that creator. You must type their handle to confirm. This is the only thing in Statdrop control that deletes data.'],
        ['Managers', 'People who run a team. Each one has a private link: they open it on their phone and they\'re signed in, and they only see their own team. The key is the same sign-in, typed by hand.'],
        ['Add manager', 'Makes a new manager and shows their link and key with Copy buttons. Send them the link.'],
        ['Turn off sign-in', 'Signs that manager out right away. Their creators keep recording. You can turn it back on.'],
        ['Reset link', 'Careful: their old link and key stop working immediately, and you get new ones to send. Use it if a link leaked.'],
        ['Delete manager', 'You pick which team their creators move to, then confirm. Creators and their stats are never deleted by this.'],
        ['Health & alerts', 'Whether the free listener is online (seen in the last 6 minutes), how many creators it can watch, the last heartbeat, database size, and recent alerts. Looking changes nothing.'],
        ['Master key', 'The Statdrop admin code this app uses. It\'s saved encrypted on this PC and never shown. Change it here if you change it in Statdrop.'],
      ],
    },
    product: {
      what: 'One program\'s page: whether it\'s on sale, its downloadable versions, and the free keys and free downloads for it.',
      items: [
        ['Store', 'Whether the program is on sale on the website, and its prices. Change prices on the Prices page.'],
        ['Upload a new version', 'Careful: puts a new installer file on the website. Buyers download it from their account page. Type the version number (like 1.5.2), pick the file, click Upload.'],
        ['Versions', 'Every version you\'ve uploaded. Buyers can download versions released before they bought, or while their updates plan is active.'],
        ['Free keys given', 'Free keys for this program. Make new ones on the Free access page.'],
        ['Free downloads', 'People who downloaded this program for free and accepted your Terms first.'],
      ],
    },
    leafious: {
      what: 'Everything about Leafious: who can use it, subscribers, their keys and devices.',
      items: [
        ['Right now', 'A quick status: PayPal, prices, and how many people use it.'],
        ['Who can use Leafious', 'Careful: Free for everyone = no paywall. Free trial, then subscribe = they get a few free days, then must pay. Must subscribe = pay before using it.'],
        ['Free trial length', 'How many days the free trial lasts.'],
        ['Beta testers get free (months) / Beta cutoff', 'Anyone who used Leafious before the cutoff date counts as a beta tester and gets this many months free as a thank-you.'],
        ['Subscribe screen title / message', 'The words people see on the screen asking them to subscribe.'],
        ['Banner', 'A message shown at the top of Leafious for everyone. Leave empty for none.'],
        ['Save settings', 'Careful: sends the new settings to every Leafious app. They pick it up the next time they check in.'],
        ['Subscribers & keys', 'Everyone with a key: their plan, status and devices. Use the Choose… menu on a row to give free days, remove a device, turn access off or on, cancel billing, or delete the key.'],
        ['Device limit button', 'How many PCs/phones one key can be used on.'],
        ['Devices', 'Every PC and phone that has opened Leafious, and which version it runs.'],
      ],
    },
  };

  // ---------- hover help for buttons, settings and tabs (matched by their words on screen) ----------
  const TIPS = {
    // sidebar
    'Home': 'Start page: what needs you and how this month is going.',
    'Find a customer': 'Search everyone by email, name or key, across all programs.',
    'LIVE Stats': 'Controls for your TikTok LIVE analytics app.',
    'Ringside': 'Master controls for the Ringside battle board: agencies, codes, matches.',
    'PayPal': 'Connect your PayPal account so people can pay. Usually set up once.',
    'Prices': 'Change what each program costs.',
    'Free access': 'Give someone a free key for any program.',
    'Taxes': 'Your bookkeeping: income, sales tax, tax forms and spreadsheets for your preparer.',
    'Activity log': 'A list of every change made from this app on this PC.',
    '↻ Refresh': 'Loads fresh information from the website. Changes nothing.',
    'Refresh': 'Loads fresh information. Changes nothing.',
    'Forget saved sign-ins': 'Makes this PC forget your owner password and keys. You\'ll have to type them again next time. Use it if someone else will use this PC.',
    'Check for updates': 'Looks for a newer version of this app right now.',
    'Publish an update': 'For when Claude builds you a new version of this app: uploads it privately so your other PCs can update. Only you can see it.',
    'Update now': 'Downloads the new version of this app, checks it, and reopens the app.',
    "What's new": 'Shows what changed in the new version before you install it.',
    'Statdrop': 'Your master control for Statdrop: every manager, team and creator.',
    'Open Statdrop': 'Opens the Statdrop app in your browser.',
    'Unlock Statdrop': 'Checks your master key with Statdrop and saves it, encrypted, on this PC.',
    'Push stats now': 'Sends the "report so far" stats notification now to the creators you picked.',
    'Push stats': 'Sends this creator their stats so far, as a notification on their phone.',
    'Send to': 'Everyone, or just one team.',
    'Add manager': 'Creates a manager and shows their sign-in link and key to send them.',
    'Add creator': 'Starts recording this TikTok @handle.',
    'All creators': 'Every creator on every team.',
    'Managers': 'The people who run teams, and their sign-in links.',
    'Health & alerts': 'Is recording working? Listener status and recent alerts.',
    'Master key': 'Change or forget the Statdrop master key on this PC.',
    'Change master key': 'Checks the new key with Statdrop and saves it.',
    'Forget the key on this PC': 'This PC forgets the master key. Statdrop itself is not changed.',
    'Copy link': 'Copies the link so you can paste it to them.',
    'Copy key': 'Copies the key so you can paste it to them.',
    "Check the listener's own health page": 'Asks the free listener directly if it is running. Can take 30 seconds to wake it.',
    'Display name (optional)': 'A friendlier name shown instead of the @handle.',
    'Team': 'Which manager\'s team this creator belongs to. "No team" means yours.',
    // common actions
    'Search': 'Searches. Changes nothing.',
    'Make key': 'Creates a free key and copies it for you to send. Nothing is emailed.',
    'Turn off': 'Careful: stops this key or code from working.',
    'Turn on': 'Lets this code work again.',
    'Remove': 'Careful: deletes it for good.',
    'Cancel billing': 'Careful: PayPal stops charging them. Their program keeps working until paid time runs out.',
    'Save PayPal keys': 'Careful: checks these keys with PayPal and saves them. Wrong keys = nobody can pay.',
    'Save': 'Saves this one setting.',
    'Connect payment alerts (store)': 'Lets PayPal tell the website about sales and refunds right away. Safe to click again.',
    'Open PayPal': 'Opens PayPal in your browser.',
    '🎁 Give free access': 'Opens Free access with this program picked.',
    '🎁 Give someone free Leafious': 'Opens Free access with Leafious picked.',
    '🏷️ Prices': 'Opens the Prices page.',
    '🏷️ Change a price': 'Opens the Prices page.',
    '🔎 Find a customer': 'Opens customer search.',
    '🧾 Taxes': 'Opens the Taxes page.',
    '📜 What did I change?': 'Opens the Activity log.',
    'Upload': 'Careful: puts this installer on the website for buyers to download.',
    'Save settings': 'Careful: sends these settings to every Leafious app.',
    'Set cutoff to right now': 'Fills in the beta cutoff with the current time. Still needs Save settings.',
    'Print / save as PDF': 'Opens the print window. Pick "Save as PDF" to keep a copy.',
    'Download these transactions (CSV)': 'A spreadsheet of every payment in the dates shown.',
    'Download CSV': 'Downloads a spreadsheet. Changes nothing.',
    'Add to ledger': 'Adds a sale or refund that didn\'t go through PayPal (like cash).',
    'Receipt': 'Prints a receipt for this payment.',
    'Delete': 'Careful: removes this entry.',
    'Mark paid': 'A reminder tick that you paid this estimated tax. Doesn\'t pay anything.',
    'Mark done': 'A reminder tick that you filed this. Doesn\'t file anything.',
    'Open MyTax Illinois': 'Opens the Illinois tax website.',
    'Check the rate (Tax Rate Finder)': 'Opens Illinois\'s tool to look up your sales tax rate.',
    'Download Illinois months (CSV)': 'Spreadsheet of Illinois sales by month, for your ST-1 return.',
    'Download the check (CSV)': 'Spreadsheet comparing PayPal\'s payments with your ledger.',
    'Show': 'Shows the dates you picked.',
    'Connect': 'Saves the LIVE Stats address and code on this PC.',
    'Check who is LIVE now': 'Looks for tracked creators who are live right now. Harmless.',
    'Preview reports (no notifications)': 'Builds reports without notifying anyone. Harmless.',
    'Send report notifications now': 'Careful: sends every creator a notification with their stats.',
    'Resend failed notifications': 'Tries again for notifications that failed.',
    'Delete data older than 180 days': 'Careful: deletes old raw data. Reports stay.',
    'Open the LIVE Stats app': 'Opens LIVE Stats in your browser.',
    'Disconnect LIVE Stats from this app': 'This app forgets LIVE Stats. LIVE Stats keeps running.',
    'Open Ringside': 'Opens the Ringside website.',
    'Make code': 'Creates a sign-in code for the agency owner you picked. Shown once; send it to them.',
    'Approve': 'Lets this agency into Ringside.',
    'Reject': 'Turns this agency down.',
    'New code': 'Makes a new join code for this agency. The old one stops working.',
    'Change lead': 'Picks a new person in charge of this agency.',
    'Revoke': 'Careful: removes this agency\'s approval.',
    'Save changes': 'Saves your edits to this match.',
    'Clear no-show flags': 'Removes "didn\'t show up" marks from this match.',
    'Delete match': 'Careful: removes this match completely.',
    'Reset PIN': 'Gives this creator the new 4-digit PIN you typed.',
    'Set league': 'Moves this creator to the league you picked.',
    'Delete profile': 'Careful: frees this TikTok handle and deletes their matches.',
    'Release lease': 'Only if the score watcher crashed and won\'t restart.',
    'Unlock Ringside': 'Reads your Ringside master key from the ringside-handoff folder on your Desktop, once.',
    'Sign in': 'Signs in with your owner password. This PC remembers it.',
    'Try again': 'Tries loading this page again.',
    // settings (labels)
    'Which': 'Live = real money. Sandbox = fake test money.',
    'Client ID': 'From developer.paypal.com → Apps & Credentials. Like a username for your website.',
    'Secret': 'From developer.paypal.com → Apps & Credentials. Like a password. Keep it private.',
    'Leafious takes': 'Live = real money. Sandbox = fake test money for testing.',
    'Program': 'Which program this is for.',
    'Their email': 'Who it\'s for. Store programs: they sign in with this email and the key.',
    'Their name (optional)': 'Just for your records.',
    'How long': 'How many days this Leafious key works.',
    'Updates': 'How long they get new versions. The program itself works forever.',
    'Note to yourself (optional)': 'Only you see this.',
    'Who can use Leafious': 'Free for everyone, free trial then pay, or pay first.',
    'Free trial length (days)': 'Days a new user gets free before they must subscribe.',
    'Beta testers get free (months)': 'Months free for people who used Leafious before the cutoff.',
    'Subscribe screen title': 'Big words on the "please subscribe" screen.',
    'Subscribe screen message (optional)': 'Smaller words under that title.',
    'Banner shown to everyone in the app (optional)': 'A message across the top of Leafious for everyone. Empty = none.',
    'Collect Illinois sales tax': 'Careful: On charges Illinois buyers sales tax. Only after you register with Illinois.',
    'Rate (%)': 'Your total Illinois sales tax rate.',
    'Illinois Account ID': 'Your number from MyTax Illinois after you register.',
    'Year': 'Which year the numbers cover.',
    'Version': 'The version number, like 1.5.2.',
    'Program file': 'The installer to upload.',
    '@handle': 'The creator\'s TikTok name.',
    'New 4-digit PIN': 'The new PIN to give this creator.',
    'League': 'A is the top league, D the lowest.',
  };
  // Beginnings of labels that change (e.g. "Save Gearleaf prices", "Lifetime license ($, one time)").
  const STARTS = [
    ['Save ', ' prices', 'Careful: saves these prices. New buyers pay them within a minute; current customers keep theirs.'],
    ['Lifetime license', '', 'One-time price to own the program forever.'],
    ['Updates &', '', 'Optional yearly (or monthly) price for new versions and faster support.'],
    ['Back to the website default', '', 'Undo your price change and use the website\'s built-in price.'],
    ['Beta cutoff', '', 'Anyone who used Leafious before this date and time counts as a beta tester.'],
    ['Check with PayPal now', '', 'Gets this year\'s payments from PayPal and adds any missing ones. Safe.'],
    ['Price (', '', 'How much each payment is.'],
    ['Every', '', 'Charge every month or every year.'],
    ['Amount received', '', 'Everything they paid you, including any tax.'],
    ['Fee', '', 'Any fee taken out (0 for cash).'],
    ['Sales tax in that amount', '', 'How much of the amount was sales tax (0 if none).'],
    ['Device limit', '', 'How many PCs/phones one Leafious key can be used on.'],
  ];
  function tipFor(text) {
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) return '';
    if (TIPS[text]) return TIPS[text];
    for (const [a, b, t] of STARTS) if (text.startsWith(a) && text.endsWith(b)) return t;
    return '';
  }
  // A label's own words are its first text, before the input inside it.
  const labelText = el => { let s = ''; for (const n of el.childNodes) { if (n.nodeType === 3) s += n.textContent; else if (n.tagName === 'SPAN' || n.tagName === 'B') s += n.textContent; else break; } return s; };
  // Runs again whenever the page changes, because some buttons change their words (e.g. "Updates" / "How long").
  const setTip = (el, t) => { if (t) { if (el.dataset.tip !== t) el.dataset.tip = t; } else if (el.dataset.tip) delete el.dataset.tip; };
  function tagTips(root) {
    root.querySelectorAll('button, a[data-go]').forEach(b => {
      if (b.closest('.tip, .explain')) return;
      setTip(b, tipFor(b.closest('#tabs') ? (b.querySelectorAll('span')[1] || b).textContent : b.textContent));
    });
    root.querySelectorAll('label.field').forEach(l => setTip(l, tipFor(labelText(l))));
  }

  // ---------- the hover bubble ----------
  const bubble = document.createElement('div');
  bubble.className = 'tip'; bubble.hidden = true; bubble.setAttribute('role', 'tooltip');
  document.body.appendChild(bubble);
  let showT = 0, shownFor = null;
  function show(el) {
    bubble.textContent = el.dataset.tip; bubble.hidden = false; shownFor = el;
    const r = el.getBoundingClientRect(), bw = Math.min(320, window.innerWidth - 16);
    bubble.style.maxWidth = bw + 'px';
    const bh = bubble.offsetHeight, w = bubble.offsetWidth;
    let x = Math.min(Math.max(8, r.left), window.innerWidth - w - 8), y = r.bottom + 8;
    if (y + bh > window.innerHeight - 8) y = Math.max(8, r.top - bh - 8);
    bubble.style.left = x + 'px'; bubble.style.top = y + 'px';
  }
  const hide = () => { clearTimeout(showT); bubble.hidden = true; shownFor = null; };
  document.addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el === shownFor) return;
    hide(); if (el) showT = setTimeout(() => show(el), 350);
  });
  document.addEventListener('focusin', e => { const el = e.target.closest && e.target.closest('[data-tip]'); hide(); if (el && e.target.matches(':focus-visible')) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('mousedown', hide);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });

  // ---------- the "What is this page?" box ----------
  const KEY = 'help-hidden:';
  function pageId() {
    const h = location.hash.slice(1) || 'home';
    if (PAGES[h]) return h;
    return h === 'store' ? 'payments' : 'product';
  }
  function explainBox(id) {
    const p = PAGES[id], closed = localStorage.getItem(KEY + id) === '1';
    const box = document.createElement('details');
    box.className = 'explain'; if (!closed) box.open = true;
    box.innerHTML = '<summary><span>❓ What is this page?</span><span class="explain-hint">' + (closed ? 'Click to read' : 'Hide') + '</span></summary>';
    const body = document.createElement('div');
    const what = document.createElement('p'); what.textContent = p.what; body.appendChild(what);
    const dl = document.createElement('dl');
    for (const [k, v] of p.items) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k;
      if (v.startsWith('Careful: ')) { const b = document.createElement('b'); b.className = 'warn'; b.textContent = 'Careful: '; dd.appendChild(b); dd.appendChild(document.createTextNode(v.slice(9))); }
      else dd.textContent = v;
      dl.appendChild(dt); dl.appendChild(dd);
    }
    body.appendChild(dl);
    const foot = document.createElement('p'); foot.className = 'small muted';
    foot.textContent = 'Tip: rest your mouse on any button or setting to see what it does. Anything marked Careful asks you before it changes something.';
    body.appendChild(foot);
    box.appendChild(body);
    box.addEventListener('toggle', () => {
      localStorage.setItem(KEY + id, box.open ? '0' : '1');
      box.querySelector('.explain-hint').textContent = box.open ? 'Hide' : 'Click to read';
    });
    return box;
  }
  function addExplain() {
    if (main.querySelector('.explain')) return;
    const h1 = main.querySelector('h1'); if (!h1) return;
    if (/^(Sign in once|Unlock)/.test(h1.textContent)) return; // one-time sign-in screens explain themselves
    let id = pageId();
    if (id === 'product' && /leafious/i.test(h1.textContent)) id = 'leafious';
    const after = h1.closest('.head') || (h1.nextElementSibling && h1.nextElementSibling.matches('p.muted') ? h1.nextElementSibling : h1);
    after.insertAdjacentElement('afterend', explainBox(id));
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return; queued = true;
    requestAnimationFrame(() => { queued = false; addExplain(); tagTips(document.body); });
  }).observe(document.body, { childList: true, subtree: true });
  addExplain(); tagTips(document.body);
})();
