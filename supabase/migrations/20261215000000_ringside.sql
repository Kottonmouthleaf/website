-- =====================================================================
-- Ringside — Supabase schema (free tier)
-- 4leafsoftware.com/ringside
--
-- Run this whole file once in Supabase Dashboard > SQL Editor.
-- It is idempotent where practical (IF NOT EXISTS / OR REPLACE).
--
-- Security model
--   * Every table has RLS enabled.
--   * The browser never talks to Supabase directly. Cloudflare Pages
--     Functions do:
--       - public reads with SUPABASE_ANON_KEY (bound by the SELECT
--         policies below),
--       - all writes with SUPABASE_SERVICE_ROLE_KEY (bypasses RLS),
--         after checking the creator's session token / PIN.
--   * Secrets (PIN hashes, session tokens, agency join codes) are never
--     readable by the anon role: column grants hide them.
-- =====================================================================

create extension if not exists citext;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Creator profiles (one per TikTok @handle)
-- ---------------------------------------------------------------------
create table if not exists public.rs_profiles (
  id                   uuid primary key default gen_random_uuid(),
  handle               citext not null unique
                         check (handle ~ '^[A-Za-z0-9._]{2,24}$'),
  display_name         text not null default '',
  avatar_url           text not null default '',
  league               char(1) not null check (league in ('A','B','C','D')),
  pin_hash             text not null,
  pin_salt             text not null,
  failed_pin_attempts  int  not null default 0,
  locked_until         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- Session tokens (sha-256 of the random token kept in the phone's localStorage)
create table if not exists public.rs_sessions (
  token_hash    text primary key,
  profile_id    uuid not null references public.rs_profiles(id) on delete cascade,
  user_agent    text not null default '',
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz not null default now()
);
create index if not exists rs_sessions_profile_idx on public.rs_sessions(profile_id);

-- ---------------------------------------------------------------------
-- Agencies / crews
-- ---------------------------------------------------------------------
create table if not exists public.rs_agencies (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(name) between 2 and 60),
  tag              citext not null check (tag ~ '^[A-Za-z0-9]{2,6}$'),
  lead_handle      citext not null,
  lead_profile_id  uuid references public.rs_profiles(id) on delete set null,
  contact_link     text not null default '',
  notes            text not null default '',
  status           text not null default 'pending'
                     check (status in ('pending','approved','rejected')),
  join_code        text unique,
  review_note      text not null default '',
  created_at       timestamptz not null default now(),
  reviewed_at      timestamptz
);
-- A tag is unique among live (pending/approved) agencies only, so a rejected
-- application doesn't block the tag forever.
create unique index if not exists rs_agencies_tag_live_uidx
  on public.rs_agencies(tag) where status in ('pending','approved');
create index if not exists rs_agencies_status_idx on public.rs_agencies(status);

create table if not exists public.rs_agency_members (
  agency_id    uuid not null references public.rs_agencies(id) on delete cascade,
  profile_id   uuid not null references public.rs_profiles(id) on delete cascade,
  role         text not null default 'member' check (role in ('lead','member')),
  status       text not null default 'pending' check (status in ('pending','approved')),
  requested_at timestamptz not null default now(),
  approved_at  timestamptz,
  primary key (agency_id, profile_id)
);
-- A creator can be an approved member of only one agency at a time.
create unique index if not exists rs_agency_members_one_agency_uidx
  on public.rs_agency_members(profile_id) where status = 'approved';

-- ---------------------------------------------------------------------
-- Matches (open challenges -> locked fight card -> live -> result)
-- ---------------------------------------------------------------------
create table if not exists public.rs_matches (
  id                    uuid primary key default gen_random_uuid(),
  status                text not null default 'open'
                          check (status in ('open','locked','live','completed',
                                            'no_show','disputed','expired','cancelled')),
  start_at              timestamptz not null,
  timezone              text not null default 'UTC',
  format                text not null check (format in ('1v1','2v2','bo3')),
  gloves                boolean not null default true,
  scope                 text not null default 'public'
                          check (scope in ('public','inter_agency','my_agency')),
  league                char(1) not null check (league in ('A','B','C','D')),
  notes                 text not null default '',

  -- side A = poster, side B = acceptor
  side_a_profile_id     uuid not null references public.rs_profiles(id) on delete cascade,
  side_a_handle         citext not null,
  side_a_league         char(1) not null,
  side_a_agency_id      uuid references public.rs_agencies(id) on delete set null,
  side_a_partner_handle citext,
  side_b_profile_id     uuid references public.rs_profiles(id) on delete set null,
  side_b_handle         citext,
  side_b_league         char(1),
  side_b_agency_id      uuid references public.rs_agencies(id) on delete set null,
  side_b_partner_handle citext,
  accepted_at           timestamptz,

  -- live tracking (written by cron-scores)
  score_a               bigint not null default 0,
  score_b               bigint not null default 0,
  rounds_a              int not null default 0,
  rounds_b              int not null default 0,
  a_seen_live_at        timestamptz,
  b_seen_live_at        timestamptz,
  no_show_a             boolean not null default false,
  no_show_b             boolean not null default false,
  a_offline_checks      int not null default 0,   -- confirmed "not live" readings after start
  b_offline_checks      int not null default 0,
  last_live_check_at    timestamptz,
  last_tracked_at       timestamptz,
  tracking_note         text not null default '',

  -- result
  winner_side           text check (winner_side in ('a','b','draw')),
  mvp_name              text,
  mvp_score             bigint,
  mvp_side              text check (mvp_side in ('a','b')),
  result_source         text check (result_source in ('auto','snapshot','admin')),
  completed_at          timestamptz,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists rs_matches_status_start_idx on public.rs_matches(status, start_at);
create index if not exists rs_matches_side_a_idx on public.rs_matches(side_a_profile_id);
create index if not exists rs_matches_side_b_idx on public.rs_matches(side_b_profile_id);

-- One row per TikTok battle (PK round) seen for a match. Best of 3 has up to 3.
create table if not exists public.rs_match_rounds (
  match_id      uuid not null references public.rs_matches(id) on delete cascade,
  battle_id     text not null,
  round_no      int  not null default 1,
  score_a       bigint not null default 0,
  score_b       bigint not null default 0,
  ended         boolean not null default false,
  winner_side   text check (winner_side in ('a','b','draw')),
  mvp_name      text,
  mvp_score     bigint,
  mvp_side      text check (mvp_side in ('a','b')),
  started_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (match_id, battle_id)
);

-- Single-row lease so only one background watcher runs at a time.
create table if not exists public.rs_watcher_lease (
  id          int primary key default 1 check (id = 1),
  holder      text,
  expires_at  timestamptz not null default 'epoch',
  dispatched_at timestamptz
);
insert into public.rs_watcher_lease (id) values (1) on conflict do nothing;

-- Ringside admin access codes. Your command center makes them with the
-- master key (RINGSIDE_ADMIN_PASSWORD). Someone signs in to /ringside/admin
-- with a code once and stays signed in until the code is turned off or removed.
create table if not exists public.rs_admin_codes (
  id            uuid primary key default gen_random_uuid(),
  label         text not null default '',
  code_hash     text not null unique,      -- sha-256, the code itself is never stored
  code_hint     text not null default '',  -- last 4 characters, to tell codes apart
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  disabled_at   timestamptz
);

-- Simple audit log for admin actions
create table if not exists public.rs_admin_log (
  id         bigint generated always as identity primary key,
  action     text not null,
  target     text not null default '',
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------
create or replace function public.rs_touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists rs_profiles_touch on public.rs_profiles;
create trigger rs_profiles_touch before update on public.rs_profiles
  for each row execute function public.rs_touch_updated_at();
drop trigger if exists rs_matches_touch on public.rs_matches;
create trigger rs_matches_touch before update on public.rs_matches
  for each row execute function public.rs_touch_updated_at();
drop trigger if exists rs_rounds_touch on public.rs_match_rounds;
create trigger rs_rounds_touch before update on public.rs_match_rounds
  for each row execute function public.rs_touch_updated_at();

-- ---------------------------------------------------------------------
-- League guardrail, enforced in the database as well as the UI
-- A <-> A, B <-> B, C/D <-> C/D
-- ---------------------------------------------------------------------
create or replace function public.rs_leagues_compatible(poster char, acceptor char)
returns boolean language sql immutable as $$
  select case
    when poster in ('A','B') then acceptor = poster
    when poster in ('C','D') then acceptor in ('C','D')
    else false end
$$;

-- Atomic accept: locks the row, checks status, league, scope and self-accept.
-- Called by /api/ringside with the service role after the PIN/session check.
create or replace function public.rs_accept_match(
  p_match_id uuid, p_profile_id uuid, p_partner_handle text default null)
returns public.rs_matches
language plpgsql security definer set search_path = public as $$
declare
  m public.rs_matches;
  p public.rs_profiles;
  acc_agency uuid;
begin
  select * into m from rs_matches where id = p_match_id for update;
  if not found then raise exception 'MATCH_NOT_FOUND'; end if;
  if m.status <> 'open' then raise exception 'MATCH_NOT_OPEN'; end if;
  if m.start_at < now() - interval '10 minutes' then raise exception 'MATCH_STARTED'; end if;
  if m.side_a_profile_id = p_profile_id then raise exception 'CANNOT_ACCEPT_OWN'; end if;

  select * into p from rs_profiles where id = p_profile_id;
  if not found then raise exception 'PROFILE_NOT_FOUND'; end if;
  if not rs_leagues_compatible(m.league, p.league) then raise exception 'LEAGUE_LOCKED'; end if;

  select agency_id into acc_agency from rs_agency_members
   where profile_id = p_profile_id and status = 'approved' limit 1;

  if m.scope = 'my_agency' and (acc_agency is null or acc_agency is distinct from m.side_a_agency_id) then
    raise exception 'SCOPE_MY_AGENCY';
  end if;
  if m.scope = 'inter_agency' and (acc_agency is null or m.side_a_agency_id is null
                                   or acc_agency = m.side_a_agency_id) then
    raise exception 'SCOPE_INTER_AGENCY';
  end if;
  if m.format = '2v2' and coalesce(trim(p_partner_handle), '') = '' then
    raise exception 'PARTNER_REQUIRED';
  end if;

  update rs_matches set
    status = 'locked',
    side_b_profile_id = p.id,
    side_b_handle = p.handle,
    side_b_league = p.league,
    side_b_agency_id = acc_agency,
    side_b_partner_handle = nullif(lower(trim(p_partner_handle)), ''),
    accepted_at = now()
  where id = p_match_id
  returning * into m;
  return m;
end $$;

revoke all on function public.rs_accept_match(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.rs_accept_match(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- Leaderboard views
-- ---------------------------------------------------------------------
-- One row per (creator, finished match) from that creator's point of view.
create or replace view public.rs_match_sides
with (security_invoker = true) as
  select m.id as match_id, m.side_a_profile_id as profile_id, 'a'::text as side,
         m.status, m.winner_side, m.score_a as coins, m.no_show_a as no_show,
         case when m.mvp_side = 'a' then m.mvp_name end as mvp_name,
         case when m.mvp_side = 'a' then m.mvp_score end as mvp_score,
         m.start_at
    from public.rs_matches m
   where m.status in ('completed','no_show')
  union all
  select m.id, m.side_b_profile_id, 'b', m.status, m.winner_side, m.score_b,
         m.no_show_b,
         case when m.mvp_side = 'b' then m.mvp_name end,
         case when m.mvp_side = 'b' then m.mvp_score end,
         m.start_at
    from public.rs_matches m
   where m.status in ('completed','no_show') and m.side_b_profile_id is not null;

create or replace view public.rs_solo_leaderboard
with (security_invoker = true) as
  with s as (
    select profile_id,
           count(*) filter (where winner_side = side)                                as wins,
           count(*) filter (where winner_side is not null and winner_side not in (side,'draw')) as losses,
           count(*) filter (where winner_side = 'draw')                              as draws,
           coalesce(sum(coins), 0)                                                   as total_coins,
           count(*)                                                                  as scheduled,
           count(*) filter (where no_show)                                           as no_shows
      from public.rs_match_sides
     group by profile_id
  ), top_mvp as (
    select distinct on (profile_id) profile_id, mvp_name, mvp_score
      from public.rs_match_sides
     where mvp_name is not null
     order by profile_id, mvp_score desc nulls last
  )
  select p.id as profile_id, p.handle, p.display_name, p.league,
         a.tag as agency_tag,
         coalesce(s.wins,0) as wins, coalesce(s.losses,0) as losses, coalesce(s.draws,0) as draws,
         coalesce(s.total_coins,0) as total_coins,
         coalesce(s.scheduled,0) as scheduled, coalesce(s.no_shows,0) as no_shows,
         case when coalesce(s.scheduled,0) = 0 then 100
              else round(100.0 * (s.scheduled - s.no_shows) / s.scheduled, 1) end as reliability_pct,
         t.mvp_name as top_mvp_name, t.mvp_score as top_mvp_score
    from public.rs_profiles p
    left join s on s.profile_id = p.id
    left join top_mvp t on t.profile_id = p.id
    left join public.rs_agency_members am on am.profile_id = p.id and am.status = 'approved'
    left join public.rs_agencies a on a.id = am.agency_id and a.status = 'approved'
   where coalesce(s.scheduled,0) > 0;

create or replace view public.rs_agency_standings
with (security_invoker = true) as
  select a.id as agency_id, a.name, a.tag,
         count(distinct am.profile_id)                       as members,
         coalesce(sum(l.wins),0)                             as wins,
         coalesce(sum(l.losses),0)                           as losses,
         coalesce(sum(l.total_coins),0)                      as total_coins,
         coalesce(sum(l.scheduled),0)                        as scheduled,
         coalesce(sum(l.no_shows),0)                         as no_shows,
         case when coalesce(sum(l.scheduled),0) = 0 then 100
              else round(100.0 * (sum(l.scheduled) - sum(l.no_shows)) / sum(l.scheduled), 1) end
                                                             as reliability_pct
    from public.rs_agencies a
    join public.rs_agency_members am on am.agency_id = a.id and am.status = 'approved'
    left join public.rs_solo_leaderboard l on l.profile_id = am.profile_id
   where a.status = 'approved'
   group by a.id, a.name, a.tag;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.rs_profiles        enable row level security;
alter table public.rs_sessions        enable row level security;
alter table public.rs_agencies        enable row level security;
alter table public.rs_agency_members  enable row level security;
alter table public.rs_matches         enable row level security;
alter table public.rs_match_rounds    enable row level security;
alter table public.rs_watcher_lease   enable row level security;
alter table public.rs_admin_log       enable row level security;
alter table public.rs_admin_codes     enable row level security;

-- Public (anon) read policies. No anon INSERT/UPDATE/DELETE policies exist,
-- so all writes must go through the service role in Pages Functions.
drop policy if exists rs_profiles_read on public.rs_profiles;
create policy rs_profiles_read on public.rs_profiles for select to anon, authenticated using (true);

drop policy if exists rs_agencies_read on public.rs_agencies;
create policy rs_agencies_read on public.rs_agencies for select to anon, authenticated
  using (status = 'approved');

drop policy if exists rs_members_read on public.rs_agency_members;
create policy rs_members_read on public.rs_agency_members for select to anon, authenticated
  using (status = 'approved');

drop policy if exists rs_matches_read on public.rs_matches;
create policy rs_matches_read on public.rs_matches for select to anon, authenticated
  using (status <> 'cancelled');

drop policy if exists rs_rounds_read on public.rs_match_rounds;
create policy rs_rounds_read on public.rs_match_rounds for select to anon, authenticated using (true);

-- rs_sessions, rs_watcher_lease, rs_admin_log, rs_admin_codes: no policies => no anon access at all.

-- Column-level grants: hide PIN hashes and join codes from anon even though
-- the row policies above allow the row.
revoke all on public.rs_profiles from anon, authenticated;
grant select (id, handle, display_name, avatar_url, league, created_at)
  on public.rs_profiles to anon, authenticated;

revoke all on public.rs_agencies from anon, authenticated;
grant select (id, name, tag, lead_handle, contact_link, status, created_at)
  on public.rs_agencies to anon, authenticated;

revoke all on public.rs_agency_members, public.rs_matches, public.rs_match_rounds
  from anon, authenticated;
grant select on public.rs_agency_members, public.rs_matches, public.rs_match_rounds
  to anon, authenticated;

revoke all on public.rs_sessions, public.rs_watcher_lease, public.rs_admin_log, public.rs_admin_codes
  from anon, authenticated;

grant select on public.rs_match_sides, public.rs_solo_leaderboard, public.rs_agency_standings
  to anon, authenticated;

-- =====================================================================
-- OPTIONAL: run the score clock from Supabase (free, every minute)
-- ---------------------------------------------------------------------
-- GitHub's scheduled workflows run at most every 5 minutes, can be
-- delayed, and on a private repo every run bills at least 1 Actions
-- minute. Supabase pg_cron + pg_net can call /api/ringside/cron-scores every
-- minute for free; that endpoint then starts the GitHub watcher only
-- when a battle is actually due. See RINGSIDE_SETUP.md.
--
-- 1. Database > Extensions: enable pg_cron and pg_net.
-- 2. Replace YOUR_CRON_SECRET below, then run this block.
--
-- select vault.create_secret('YOUR_CRON_SECRET', 'ringside_cron_secret');
--
-- select cron.schedule(
--   'ringside-score-tick',
--   '* * * * *',
--   $$
--   select net.http_post(
--     url     := 'https://4leafsoftware.com/api/ringside/cron-scores',
--     headers := jsonb_build_object(
--                  'Content-Type', 'application/json',
--                  'Authorization', 'Bearer ' || (select decrypted_secret
--                                                   from vault.decrypted_secrets
--                                                  where name = 'ringside_cron_secret')),
--     body    := '{"action":"tick","source":"supabase"}'::jsonb,
--     timeout_milliseconds := 20000
--   );
--   $$
-- );
-- =====================================================================
