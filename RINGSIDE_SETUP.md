# Ringside setup (4leafsoftware.com/ringside)

Ringside is a TikTok LIVE battle board on the same Cloudflare Pages project as the
rest of the site. It doesn't need its own domain or a build step.

| Part | Where |
| --- | --- |
| App | `ringside/index.html`, `ringside/app.js`, `ringside/flyer.js`, `ringside/ringside.css` |
| Admin panel | `ringside/admin/` (served at `/ringside/admin/`) |
| API | `functions/api/ringside.js`, `avatar.js`, `admin.js`, `cron-scores.js` (+ `_lib/ringside.js`) |
| Database | `supabase/migrations/20261215000000_ringside.sql` |
| Score watcher | `scripts/ringside-watcher/` + `.github/workflows/ringside-scores.yml` |

The new files in `functions/api/` take priority over the store's catch-all
`functions/api/[[path]].js`, which means `/api/store/*`, `/api/admin/*` and the rest of the store
keep working as before. `/api/admin` is Ringside's endpoint. `/api/admin/...` is still the store's.

---

## 1. Supabase (free tier)

1. Create a project at supabase.com.
2. In **SQL Editor**, paste all of `supabase/migrations/20261215000000_ringside.sql` and run it.
   You can run it again safely.
3. In **Project Settings → API**, copy the Project URL, the `anon` key and the `service_role` key.

## 2. Environment variable checklist

### Cloudflare Pages → project `4leafsoftware` → Settings → Variables and Secrets (Production)

| Name | Required | Value |
| --- | --- | --- |
| `SUPABASE_URL` | ✅ | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | ✅ | Supabase `anon` public key |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ (secret) | Supabase `service_role` key. Never put it in the browser. |
| `ADMIN_PASSWORD` | ✅ (already set) | **The store already uses this secret.** Ringside's admin panel uses the same password unless you set the next one. |
| `RINGSIDE_ADMIN_PASSWORD` | optional (secret) | A separate password for `/ringside/admin` only |
| `CRON_SECRET` | ✅ (secret) | A long random string, e.g. `openssl rand -hex 32`. It must match the GitHub secret. |
| `GH_DISPATCH_TOKEN` | recommended (secret) | Fine-grained GitHub token for `kottonmouthleaf/website` with **Actions: Read and write**. It lets the server start the score watcher only when a battle is due. |
| `GH_REPO` | recommended | `kottonmouthleaf/website` |
| `GH_REF` | optional | Branch the workflow lives on (default `main`) |

Redeploy after saving, because Pages only reads variables at deploy time.

### GitHub → `kottonmouthleaf/website` → Settings → Secrets and variables → Actions

| Name | Type | Required | Value |
| --- | --- | --- | --- |
| `CRON_SECRET` | Secret | ✅ | Same value as in Cloudflare |
| `EULER_API_KEY` | Secret | optional | Key from eulerstream.com. Without it the watcher uses Euler's free, rate-limited signing. |
| `RINGSIDE_BASE_URL` | Variable | optional | Defaults to `https://4leafsoftware.com` |

## 3. Turn on the score clock (pick one)

**A. Supabase pg_cron (recommended, free, runs every minute)**
1. In Supabase **Database → Extensions**, enable `pg_cron` and `pg_net`.
2. Run the commented block at the bottom of the SQL file. Uncomment it and put your
   `CRON_SECRET` in place of `YOUR_CRON_SECRET`.
3. With `GH_DISPATCH_TOKEN` and `GH_REPO` set, each tick starts the GitHub watcher only
   when a match is within 5 minutes of its start time. Actions minutes are only spent on real battles.

**B. GitHub cron only**
Uncomment the `schedule:` block in `.github/workflows/ringside-scores.yml`. GitHub runs it
every 5 minutes at best, and it can run late. Each run listens for about 4 minutes. On a
**private** repo, every run bills at least 1 Actions minute (about 8,600 a month against
2,000 free). This repo is public today, so that's free, but option A is still more punctual.

## 4. Smoke test

1. Open `https://4leafsoftware.com/ringside` on your phone. Enter a handle, a league and a PIN.
2. Post a challenge from one phone and accept it from another phone in a compatible league.
3. Open `/ringside/admin`, approve a test agency and check that the lead sees the join code under **Me**.
4. In GitHub → Actions → *Ringside scores* → **Run workflow**, check that the `tick` step logs `{"log":[...]}`.

---

## What is reliable and what is best-effort

**Reliable:** these run on your own code and database.
- Profiles, PIN sign-in, one-tap return on the same phone, open challenges, league and agency
  guardrails (enforced in Postgres too, so two people can't both accept the same challenge),
  the fight card, flyers, blurbs, agencies and roster approvals, admin overrides, leaderboards.
- Housekeeping on each tick: stale challenges expire, matches go live at start time, and
  battle snapshots finalise.

**Best-effort:** this depends on TikTok's unofficial, undocumented endpoints.
- **Profile photos and names** come from TikTok's public profile page. If TikTok blocks
  Cloudflare's IPs, Ringside falls back to an initials avatar. Flyers still render.
- **Live scores, the end of a battle and the MVP gifter** come from TikTok's LIVE websocket
  through `tiktok-live-connector`, a reverse-engineered library that depends on the Euler Stream
  signing service. TikTok changes these regularly, so expect occasional breakage until the
  library updates. Its own README says it is not production-ready. Using it may also go
  against TikTok's terms.
- The watcher records a battle only when **both** creators of the match are in it, so a PK
  against someone else is never counted.
- If the end event is missed (for example the watcher restarts mid-battle), the last live
  snapshot becomes final after 12 minutes. It's marked *"Final from last live snapshot"*.
- **No-shows** are flagged only for a side that a check *confirmed* was offline. If TikTok
  blocks every check, the match goes to **Under Review** for the admin instead of blaming
  someone unfairly.
- Anything unresolved 3 hours after start goes to **Under Review**.
- A handle is claimed by whoever registers it first. There's no TikTok login, by design. If
  someone grabs a handle that isn't theirs, delete the profile from the admin panel so the
  real owner can register it.
