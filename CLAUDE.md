# Multi-Sport Tournament Platform

## Overview

Web-application for organizing tournaments across multiple sports with live scoring and real-time updates. Each user owns the tournaments they create; a single super-admin exists at the platform level. No clubs/organizations/memberships.

- **Sports (v1):** `tennis`, `padel`, `football`.
  - Tennis & padel share the "sets" scoring family (games/sets/tiebreaks). Padel is always doubles.
  - Football uses the "goals" scoring family (single integer per side; draws allowed in round-robin/group stages; penalty shootout breaks knockout ties). A football entry is one team (category `singles`).
- **Tournament formats (v1):** `single_elimination`, `round_robin`, `groups_playoff`, `double_elimination`; padel only: `americano`, `mexicano`, `team_americano`, `king_of_court` (points formats, spec in `docs/PADEL_FORMATS.md`).
  - Points formats: a match is played to a total of N points (`scoring_config.points_per_match`, sum of both scores = N); the table sums points (`get_points_standings`), a completed round of rest earns half a match, floor(N/2); ties go to wins, draws, then point difference; Mexicano/KotC round 1 is a random draw unless `format_config.first_round = 'seeded'`; KotC plays `format_config.rounds` rounds (set before the start), Mexicano is open-ended; Americano defaults to a full partner cycle. Americano/Mexicano/King of the Court: one player per entry (forced `pick_random` registration), partners in `matches.side_a2_entry_id`/`side_b2_entry_id`.
- **Create flow:** 6-step wizard — sport → format → details (name, slug, venue) → game rules → registration conditions → publication (visibility, QR).

## Tech Stack

- **Frontend:** Vue 3 (Composition API, `<script setup>`) + Vue Router 4 + Pinia 3 — plain **JavaScript** (no TypeScript)
- **Backend:** Supabase (PostgreSQL, Auth, Realtime)
- **Auth:** Google OAuth via Supabase (tournament owners); super-admin via `platform_admins`
- **i18n:** Vue I18n (ru/en/lt/lv), default locale `lt` (`DEFAULT_LOCALE` in `src/lib/localeRoute.js`), stored in `localStorage` key `champ_locale`; a first visit without a stored choice takes the browser language (`preferredLocale()`, crawlers stay on `lt`). Adding a language = `LOCALES` + a block in every `src/i18n/*.js` + `seo.js` LABELS + `api/_email.js` + `content/{blog,legal}/<code>/` + `vercel.json` rewrites + the `entries_notify_locale_check`/`request_locale()` lists in SQL
- **Build:** Vite 7
- **Styling:** Custom vanilla CSS with design tokens (no Tailwind/SCSS), dark theme support

## Project Structure

```
src/
  components/
    BracketBoard.vue          # Single-elim bracket visualization (tree via next_match_id)
    BracketMatchCard.vue      # Individual match card (shows sets OR goals+penalties; seed numbers from provide('bracketSeedNumbers'))
    InfiniteCanvas.vue        # Zoom/pan canvas for bracket rendering; outside fullscreen its height follows the fitted bracket (lib/canvasView.js `fitTransform` freeHeight), so no empty bands after a fit
    SportPicker.vue           # Create wizard step 1 (sport cards)
    FormatPicker.vue          # Create wizard step 2 (format cards)
    StandingsTable.vue        # Round-robin / group standings table
    GroupStageBoard.vue       # Per-group standings + fixtures (groups_playoff)
    DoubleElimBoard.vue       # Winners + losers + grand-final sections ("Final 2" column, or an "if necessary" note while it is not played)
    FootballScoreEditor.vue   # Goals + penalty result entry (goals sports)
    PointsRoundsBoard.vue     # Padel points formats: rounds → courts (2 v 2), score/live, resting players
    PointsStandingsTable.vue  # Padel points formats: player/pair points table (rest compensation, KotC court)
    ScoreEditor.vue           # Final set score editing (sets sports)
    LiveScoreViewerModal.vue  # Read-only live score display (spectator)
    LiveScoringModal.vue      # Point-by-point tennis scoring input (admin)
    ConsolationMatches.vue    # "Consolation matches" block under the bracket/stage (admin + public, public only when there are some): BracketMatchCard per match with its caption, "+ Add match" (admin/ConsolationMatchModal: two entries, players already out first, optional caption) and delete of an unplayed one
    MatchStreamLink.vue       # "Watch" YouTube link of a match (every board + live viewer); admin/MatchStreamButton + admin/MatchStreamModal set it
    RegistrationForm.vue      # Public registration form (sport-aware labels; PlayerRatingFields rows when the organizer asks for ratings)
    LanguageSwitcher.vue      # RU/EN/LT/LV locale selector
    MadeWithBracketa.vue      # "Made with Bracketa" footer on public pages (growth link with utm)
    EmbedCodeModal.vue        # "Website code" for club sites (snippet from lib/embedCode.js + public/embed.js)
    ShareTournamentModal.vue  # WhatsApp/Telegram/Viber/email share, opened after create (?created=1) and after start
    sponsor/                  # Public sponsor units: SponsorMark (logo, dark variant), SponsorLockup ("Presented by"), SponsorBanner(+Slot), SponsorPartners
    admin/SponsorsTab.vue     # "Sponsors" tab: access request card, then ad places (cards with PlacementDiagram) as the entry point → PlacementEditorModal (who/caption, banners, partners); sponsor list is secondary (+ SponsorEditorModal, BannerEditorModal, SponsorImageField, SponsorshipAccessCard)
    admin/AiImportPanel.vue    # AI participant import in the Entries tab (AiTextSource: text or TXT/CSV/XLSX/DOCX/PDF or a picture via lib/aiFileText.js — pictures are read in the browser by tesseract.js, engine and lt/ru/en data served from /ocr/<version>/ by scripts/vite-ocr-assets.js; ParticipantImportPreview: editable rows) → add_manual_entries
    admin/SponsorshipRequestsPanel.vue  # Super-admin table of sponsorship requests (in AdminPlatformView)
    admin/SeedOrderEditor.vue # Entries tab seed editor: drag rows (pointer: mouse + touch), "№" place field, arrow keys, reset to registration order, order by rating; seeds marked and a "drawn by lot" line for knockout formats; saves with set_entry_seed_order (logic in lib/seedOrder.js)
  i18n/
    index.js                  # Vue I18n config; loads only the active locale (setAppLocale / loadLocaleMessages)
    messages.js               # All translation strings (ru/en/lt/lv) — source of truth; the build splits it per locale
  lib/
    supabase.js               # Supabase client init
    seo.js                    # Head tags, OG, sitemap/robots builders (shared by api/, prerender and client; plain ESM)
    localeRoute.js            # DEFAULT_LOCALE (lt), landing language URLs (/ lt, /en, /ru) and the redirect rule for return visits
    analytics.js              # Umami page views + funnel events (off without VITE_UMAMI_WEBSITE_ID; no PII)
    tournamentCreate.js       # Create form defaults + create_tournament payload + follow-up writes (rules, participants, courts), shared by the wizard and the AI screen
    sportConfig.js            # Registry: sport -> capabilities (scoringFamily, forcedCategory, supports*)
    scoringEngines.js         # Registry: family (sets|goals|points) -> state/format helpers
    pointsFormat.js           # Points formats: rounds/rests from matches, plans mirroring the SQL generators
    aiSchemas.js              # AI answer checks shared by api/_ai-tasks.js and the browser (import: entryShape, checkImport, nameKey)
    sponsorship.js            # Sponsorship model (sponsors, places, partners): cached per tournament from `tournament_sponsorship`, saved via save_sponsorship (revision CAS, queued, optimistic); public view gated by approval + feature flag
    sponsorAssets.js          # Sponsor images: browser downscale to WebP (SVG rasterized), upload to Storage bucket `sponsor-assets` as `<tournament id>/<uuid>.webp`, public CDN URLs, draft cleanup
    sponsorshipRequests.js    # Paid-feature gate: request/list/decide RPCs, cached is_sponsorship_approved
    platformUsers.js          # Users page: search/filter/sort over platform_users_overview().users
    useTennisScoring.js       # Tennis scoring composable (sets family; reused by padel)
    entryDisplay.js           # Entry/member name display helper
    consolation.js            # Consolation matches (stage 'consolation'): split from the structure (`structureMatches` for boards/tables/champion/draw tools, `consolationMatches` for the block), titles from `matches.label`, availability/deletable mirrors of the RPCs, players already out (`eliminatedEntryIds`) for the add dialog
    seedNumbers.js            # Seed numbers on bracket cards, the mobile match list and the public participants list (`visibleSeedNumbers`, provided by both tournament views as 'bracketSeedNumbers'): strict draw = every seed, tennis draw = top seeds, random = none, by `format_config.draw_mode`; older brackets without it are read back from the first round (`detectDrawMode`); group playoff shows the playoff seeds once its playoff exists (`groupPlayoffSeeds`: the "No. N" of the "Start playoff" dialog, mirroring `group_playoff_seeding` from group standings and sets; the public participants list follows them); round robin, the group stage and the points formats none (consolation cards included)
    matchStream.js            # YouTube stream link of a match: normalize/validate (mirrors matches_stream_url_ck)
    shareLink.js              # Tournament link generation
    headerTitle.js            # Public header title ref
  router/
    index.js                  # Route definitions + auth guard
  stores/
    auth.js                   # Pinia auth store (user, session, currentPlayer, platformRole, tournamentRoles)
    featureFlags.js           # Pinia feature-flags store (flags map, enabledSports, setFlag via RPC, realtime)
  views/
    HomeView.vue              # Landing / Google sign-in
    AdminLayout.vue           # Admin wrapper with nav
    AdminTournamentListView.vue
    AdminTournamentCreateView.vue  # 6-step create wizard, manual (draft kept in sessionStorage)
    AdminTournamentAiCreateView.vue  # "Quick with AI" (/admin/tournaments/new/ai): describe → AI proposes a tournament (text values + suggestions, ✦ marked) and asks ≤3 questions → one-screen edit → create with participants (pending) and courts; entry via CreateTournamentButton menu while ai.create is on
    AdminTournamentView.vue   # Main admin page (7 tabs: Entries, Bracket/Stage, Courts, Schedule, Scores, Sponsors, Settings) - LARGEST FILE
    AdminSettingsView.vue     # User settings
    AdminPlatformView.vue     # Super-admin only: sponsorship requests + feature flags (sport toggles)
    AdminUsersView.vue        # Super-admin only: every account, its tournaments, platform totals (profile menu → Users)
    PublicTournamentView.vue  # Public tournament page (registration + bracket/standings/groups)
  App.vue                     # Root component
  main.js                     # App entry point
  styles.css                  # Global styles
api/                          # Vercel functions: preview.js (OG tags for messenger bots), og.js (per-tournament PNG via @vercel/og; _og-card.js layout, _fonts/), robots.js, sitemap.js, notifications.js (email sender; _notifier.js, _email.js), ai.js (DeepSeek AI tasks: import, create; _ai-*.js helpers, tasks in _ai-tasks.js), transcribe.js (voice → text, Groq Whisper; _ai-groq.js); both served locally by the dev plugin in vite.config.js
content/blog/<lang>/*.md      # Blog articles (front matter: title, description, key, date); every key in all 4 languages
content/legal/<lang>/{privacy,terms}.md  # Privacy policy + terms of use (scripts/legal.mjs -> /privacy, /terms, /ru/…, /en/…; linked from footers, registration form, emails)
public/embed.js               # Club-site loader: iframe + auto height (postMessage, origin-checked)
scripts/vite-locale-messages.js  # Vite plugin: virtual:bracketa-locale/<code> = one locale as JSON chunk
scripts/prerender.mjs         # Post-build: Vue SSR of the landing -> dist/index.html (lt), en.html, ru.html + dist/app.html shell
supabase/
  schema.sql                  # CANONICAL DB state (tables, RLS, functions, triggers). Reference + test oracle; NOT an install/upgrade procedure.
  migrations/                 # ACTIVE: baseline for a new DB + forward migrations (order and SHA-256 in database-release.json)
  database-release.json       # Release manifest: baseline, historical upgrade chain, forwardMigrations
  upgrades/                   # Historical upgrade chain (steps 1–8), applied only in manifest order
  archive/organizations/      # Org-era migrations — incompatible, never apply
  checks/                     # Read-only verification SQL for a live DB
```

## Routes

| Path | View | Auth |
|------|------|------|
| `/` (lt), `/en`, `/ru`, `/lv` | HomeView (one landing URL per language, route `/:lang(ru|en|lv)?`) | No (redirects to `/admin/tournaments` if logged in) |
| `/tournaments/:slug` | PublicTournamentView | No |
| `/embed/:slug` | PublicTournamentView `embed` mode (club-site widget, noindex) | No |
| `/tournaments/:slug/poster` | TournamentPosterView (A4 print, QR with utm_source=poster) | No |
| `/blog/…`, `/ru/blog/…`, `/en/blog/…`, `/lv/blog/…` | static pages from `content/blog/<lang>/*.md` (scripts/blog.mjs), not the SPA | No |
| `/privacy`, `/terms`, `/ru/…`, `/en/…`, `/lv/…` | static pages from `content/legal/<lang>/*.md` (scripts/legal.mjs), not the SPA | No |
| anything else | NotFoundView (HTTP 404 on Vercel via `dist/404.html`) | No |
| `/admin/tournaments` | AdminTournamentListView | Yes |
| `/admin/tournaments/new` | AdminTournamentCreateView | Yes |
| `/admin/tournaments/:id` | AdminTournamentView | Yes |
| `/admin/settings` | AdminSettingsView | Yes |
| `/admin/platform` | AdminPlatformView (sponsorship requests, feature flags) | Yes + `platform_admins` row (else redirect to list) |
| `/admin/users` | AdminUsersView (users, their tournaments, totals) | Yes + `platform_admins` row (else redirect to list) |

## Database (Supabase PostgreSQL)

### Key Tables

- **players** - global person records linked to auth.users (display_name, avatar_url, contact_hash)
- **platform_admins** - super-admin user_ids; `is_platform_admin()` checks membership
- **feature_flags** - platform-wide toggles (`key` PK, `enabled`, `description`, `updated_at/by`). Sports are gated by `sport.<enum>` keys; missing key = disabled. Seeded: tennis/padel on, football off (`on conflict do nothing`). Public read; write only super-admin.
- **tournaments** - name, slug, **sport**, **format**, category (singles/doubles), status, `set_format` (nullable; sets sports only), `visibility` (public/link/private/password; `is_public` is derived from it by trigger and stays the RLS gate), doubles_pairing_mode, **format_config** jsonb (incl. `draw_mode` of the last knockout draw, `double_gf_reset`, `advance_per_group`), **scoring_config** jsonb, `created_by` (owner), `settings_revision` (CAS for settings writes), contacts + `publish_contact`, registration rules (`registration_capacity`, `capacity_public`, `registration_deadline`, `entry_fee_mode/minor/currency/unit`, `waitlist_enabled`), `schedule_config` jsonb (`min_rest_minutes`, `timezone`, `match_minutes`, `start_at`) + `schedule_published_at`, `access_password_hash`/`access_password_version` (never granted to API roles)
- **tournament_admins** - roles: owner, editor, counter (`counter` = "results only": live scoring plus final results/corrections/stop; no management). Writes only via RPC; ownership is granted/removed by owners only; the last owner is protected.
- **tournament_admin_events** - journal of ownership transfers (admins read, nobody writes directly)
- **entries** - registrations with approval status (pending/approved/rejected/waitlisted), seed_order. Capacity is enforced by triggers when an entry becomes approved (approved entries occupy seats; pick_random doubles count people).
- **courts**, **match_schedule** - manual schedule: per-match court and/or time (`fixed` or `not_before`) or court queue; rows exist in `draft` or `published` state, the public sees published only
- **tournament_access_grants**, **tournament_unlock_attempts** - hashed 12-hour tokens for password pages and lockout counters; no API access
- **entry_members** - individual member names (doubles = 2), optional `player_id`
- **entry_member_ratings** - ratings a player gave at registration (`rating_type` tnl/lts for tennis, padel_level/tnl/padelution for padel; scales in `player_rating_valid()` and `src/lib/playerRatings.js`); closed to API roles, organizers read via `get_entry_ratings()`. `rating_value` = what the player gave, `organizer_value` = organizer's own (wins; set via `set_member_rating(member, type, value)`, null clears). "Seed by rating" in the Entries tab orders the field by one kind in the browser (`ratingSeedOrder`: pair = average, both rated > one > none, ties by lot, LTS lower is better) and saves it with `set_entry_seed_order`. Asked only when `tournaments.player_rating` is optional/required (default off). Pair forming/splitting moves member rows, so ratings follow the player. A rating change touches its entry's `updated_at` (trigger), so open admin pages get the `entries` Realtime signal and re-read ratings and contacts
- **groups**, **group_entries** - group-stage buckets (round_robin uses none; groups_playoff uses both)
- **matches** - canonical aggregate `side_a_score`/`side_b_score` (points total in points formats; partners in `side_a2_entry_id`/`side_b2_entry_id`) (+ `side_a_pens`/`side_b_pens` for football knockout); `stage` (main/group/winners/losers/grand_final/third_place/consolation); `group_id`; winner tree via `next_match_id`/`next_slot`; loser routing via `loser_next_match_id`/`loser_next_slot` (double-elim); unique on `(tournament_id, stage, round_number, match_number)`
  Consolation matches (stage `consolation`): extra matches outside the bracket the organizer adds during the tournament (usually between players already out, or a match for a place): round 1, `match_number` in the order added, no `next_match_id`/`loser_next_*`, optional caption `label` (≤ 60 chars, `matches_label_ck`). Scheduled, scored (manual + live), reminded and listed like any match; never read by standings, advancement, the champion, `bracket_versions` or the roster check. New enum values are compared as `stage::text` in SQL
  `stream_url` - YouTube broadcast link (https youtube.com / youtu.be only), set via `set_match_stream()`; changing only it keeps `score_revision`
- **match_sets** - per-set game scores (tennis/padel only)
- **bracket_versions** - bracket snapshots for undo
- **live_scores** - real-time point-by-point scoring state (JSON state/history/revision)
- **sponsorship_requests** - paid-feature gate, one row per tournament: `status` pending/approved/rejected, `message`, `requested_by`, `decided_by/at`. Read: tournament admins + platform admin (RLS); no direct writes
- **tournament_sponsorship** - one JSON document per tournament (sponsors, places, banners; shape in `src/lib/sponsorship.js`) + `revision`. Read: organizers always, others while the tournament is readable and sponsorship approved + `feature.sponsorship` on. Written only by `save_sponsorship()`. Images: public Storage bucket `sponsor-assets` (2 MB, webp/png/jpeg/gif, no SVG), upload/delete only by `can_manage_sponsorship()` of the folder's tournament
- **ai_usage** - AI call journal (user, task, tournament, tokens, ok/error code; never the request text). Read: platform admin only; written by `ai_begin_call()`/`ai_finish_call()`
- **notification_outbox** - participant emails queued by triggers on `entries` (received/waitlisted/approved/rejected) and by `enqueue_match_reminders()`; no addresses stored; closed to API roles. `entries.notify_locale` comes from the `x-bracketa-locale` request header (RegistrationForm sets it)

### Key PL/pgSQL Functions

- `register_entry(..., p_ratings jsonb)` - `[[member one ratings], [member two ratings]]` of `{type, value}`; ignored while `player_rating = 'off'`, `required` needs one per named player (`rating.required`/`rating.invalid`/`rating.duplicate`)
- `add_manual_entries(tournament, entries jsonb, status, notify)` - bulk manual entries (≤128) through `add_manual_entry()` row by row; returns per-row `{index, ok, id, status, error}`; `notify=false` sets `bracketa.quiet_entries` so `entries_queue_notification()` queues no emails
- `create_tournament()` - inserts tournament (forces padel→doubles, football→singles, nulls set_format for goals) + owner row; `register_entry(..., p_access_token)` returns `{id, status}` (pending or waitlisted) and enforces deadline, capacity and waitlist
- `tournament_registration_state()`, `approve_pending_entries()` - registration rules; `update_tournament_settings(p_patch, p_expected_revision)` - whitelisted settings write with CAS
- Schedule: `save_courts()`, `check_match_schedule()`, `set_match_schedule()`, `clear_match_schedule()`, `schedule_draft_conflicts()`, `publish_schedule()`, `revert_schedule_draft()`
- Automatic schedule: `src/lib/autoSchedule.js` plans every unplayed match as court + queue place + "not before" time (start, one match duration, rest; waits for feeder matches, group stage before playoff, previous round in points formats; exact-time rows stay pinned); `apply_auto_schedule(tournament, rows, config)` replaces the draft of unplayed matches in one step (played/live rows kept) and saves `match_minutes`/`start_at` to `schedule_config` (validated by `assert_schedule_config()`). "Recalculate from now" reuses it while the tournament runs
- Access: `add_tournament_admin_by_email()`/`remove_tournament_admin()` (owner rules), `transfer_tournament_ownership()`, `set_tournament_password()`, `tournament_access_mode()`, `unlock_tournament()` (returns `{ok, ...}`), `get_tournament_sync_state_with_token()`
- `get_tournament_sync_state()` - one RLS-respecting snapshot for public and admin pages (tournament, registration state, entries, matches, sets, live, groups, courts, schedule, standings)
- `generate_bracket()` / `rebuild_bracket()` - single-elimination; **dispatches to `generate_double_elim()`** when format is double_elimination
  Draw modes (`draw_mode`): `auto-random` (everyone by lot, BYEs spread evenly), `manual` = strict seeding (`knockout_seeded_slots`: 1 v last, no lot), `seeded` = tennis draw (`knockout_tennis_slots`: `tennis_seed_count()` seeds 2/4/8/16 by draw size on ITF lines — 1 top, 2 bottom, 3-4 / 5-8 / 9-16 drawn into their sections — BYEs to seeds first, unseeded by lot; mirrored by `src/lib/drawSeeding.js`). The draw select shows the mode picked on this device (`drawModePreference.js`, localStorage per tournament), else `format_config.draw_mode`, else random; only a pick is remembered. It shows who the seeds are and where the BYEs go. `generate_bracket` (so also `rebuild_bracket` and double elimination) stores the mode it used in `format_config.draw_mode` (written only when it changes); seed numbers follow it
- `generate_single_elim(seeds, stage)` - seed-array tree builder (reused by group playoff)
- `generate_round_robin()` / `generate_round_robin_matches()` - circle-method all-play-all
- `generate_groups(count)` - snake-distribute into groups + per-group round-robin
- `generate_group_playoff()` - cross-group seeding → knockout (stage `winners`)
- `generate_double_elim(slots)` - winners+losers brackets + grand final for any field size: first-round slots come from the draw mode (`knockout_random_slots` / `knockout_seeded_slots` / `knockout_tennis_slots`, NULL = BYE); BYE matches are decided at once and lose their losers-bracket link, losers-bracket first-round matches fed by two BYEs are deleted, and `de_resolve_bye()` (called from `propagate_winner`) passes an entrant whose other slot nothing feeds. BYE places are fixed in a double-elimination layout (`drafts.byeFixedDoubleElim`). Upper round r ≥ 2 losers drop crossed: match m → losers match ((m−1) XOR `de_drop_xor(depth, r)`)+1 — PrintYourBrackets charts for draws ≤ 64 lines (18 with strict seeding = their 18-seeded chart), computed max-delay constants above; brackets drawn earlier keep their links
- Second grand final "if necessary" (`format_config.double_gf_reset`, wizard default on for new double elimination, `set_double_elim_final_reset(id, enabled, revision)` before the start; older tournaments off): stage `grand_final` round 2, created by `de_sync_final_reset()` (from `propagate_winner` on the first final and from `reset_correction_descendants`) only while the first final went to the lower-bracket finalist (side B); the first final then links to it (winner → B, loser → A), so corrections reset it, and it is deleted with its schedule/live rows when that result goes away
- Consolation matches: `add_consolation_match(tournament, side_a, side_b, label)` (owner/editor; two different approved entries; after the bracket/stage exists, not completed, not the padel points formats; raises `consolation.*`), `delete_consolation_match(match)` (owner/editor, only before it starts: no score, sets or active live; also after completion). Regenerating (`generate_bracket`/`rebuild_bracket`, `generate_round_robin`, `generate_groups`) keeps them while both players are still approved (`prune_consolation_matches`), and their results do not lock a redraw (`tournament_has_results` skips them); pair forming/splitting, a category change and "Reset bracket" delete every match, consolation ones included. Football: a consolation draw stands, an entered shootout decides it
- `get_standings(tournament_id, group_id)` - computed standings (points→head-to-head→diff→score_for→name)
- `update_match_sets()` - tennis/padel scoring; writes aggregate + propagates winner
- `update_football_result(a_goals, b_goals, a_pens, b_pens)` - football scoring (draws/penalties) + propagate
- `propagate_winner()` - advances winner via `next_match_id`; routes loser via `loser_next_match_id` (double-elim)
- `swap_bracket_slots()`, `apply_bracket_layout()` - manual single-elim arrangement
- `form_random_pairs()`, `form_manual_pairs()`, `split_pairs()` - doubles pairing; the pair editor saves through `save_tournament_pairs(…, p_replace)` — an empty list with `p_replace` splits every pair ("Split all pairs")
- Points formats: `generate_points_format(id, rounds, courts, first_round)` (Americano schedule: full partner cycle by default, cyclic whist designs for 8/12/13/16/17/20/21/24/25 players, else circle/greedy with rest spread ≤ 1; Team Americano RR; Mexicano/KotC round 1, roster stored in `format_config.roster`), `generate_next_round()`, `undo_last_round()`, `update_match_points(match, a, b, rev)`, `get_points_standings()`; live `record_point` counts rallies to N; triggers `guard_points_format` (padel only, forced pick_random, odd N for KotC), `guard_individual_entry_members`, `guard_points_match_sets`
- `set_entry_seed_order(tournament_id, entry_ids[])` - manual seeding of the approved field before the draw (feeds manual draw and group snake); snapshot entries carry `seed_order`
- `start_live_match()`, `record_point()`, `stop_live_match()` - live scoring lifecycle
- `set_match_stream(match, url)` - sets/clears ('') a match's YouTube link; `can_live_score()` (owner, editor, counter), any tournament status; raises `stream.invalidUrl`
- `add_tournament_admin_by_email()`, `remove_tournament_admin()` - co-organizer management
- `is_tournament_admin()`, `can_live_score()`, `is_platform_admin()` - access checks
- `is_feature_enabled(key)` / `set_feature_flag(key, enabled, description)` - feature flags; `create_tournament()` rejects a sport whose `sport.<x>` flag is off
- Sponsorship: `request_sponsorship(tournament, message)` (owner only; approved stays approved, rejected → pending again), `decide_sponsorship_request(id, status)` and `list_sponsorship_requests()` (platform admin; owner name/email + tournament), `is_sponsorship_approved(tournament)` (anon ok; public sponsor slots render only when true); `can_manage_sponsorship(tournament)` (admin + approved + flag on), `save_sponsorship(tournament, config, expected_revision)` (validates http(s) links, own-folder/demo image refs, size; raises `Sponsorship changed` on a stale revision)
- AI: `is_ai_feature_enabled(feature)` (`ai` master switch AND `ai.<feature>`; features import/create/score/posts/voice, seeded off; voice rows keep audio seconds in tokens_in), `ai_begin_call(task, tournament)` (switches, rights, 24 h limit per user and task; raises `ai.disabled`/`ai.forbidden`/`ai.limit`), `ai_finish_call()`, `ai_usage_summary(days)` (platform admin)
- `platform_users_overview()` - super-admin Users page: totals + every `auth.users` account (name, email, avatar, `created_at`, `last_sign_in_at`, `last_seen_at` = later of sign-in and latest `auth.sessions` refresh) with the tournaments it administers (role, status, approved/pending entries, played/total matches); raises for non-platform-admins
- `claim_notifications(limit)`, `complete_notification(id, ok, error)`, `notifications_due()` - email sender (service_role only; `api/notifications.js`, triggered by pg_cron — setup in docs/GROWTH.md)

### Security

- RLS enabled on all tables. `is_tournament_admin()` / `can_live_score()` for access.
- Public read for published tournaments; admin write for organizers.

### Realtime

Tables `tournaments`, `entries`, `matches`, `match_sets`, `tournament_admins`, `live_scores`, `groups`, `group_entries`, `courts`, `match_schedule`, `feature_flags` are in the `supabase_realtime` publication. Payloads are only invalidation signals: the client re-reads the full snapshot (`src/lib/tournamentSync.js`). Password pages have no Realtime (RLS hides their rows); they poll every 30 s.

## Key Architecture Patterns

- **Canonical aggregate:** every sport in every format writes `matches.side_a_score`/`side_b_score` + `winner_entry_id`. Standings/propagation/badges read only this. Sport specifics (tennis sets, football penalties) live in satellites the aggregate consumers ignore.
- **Sport/format registries drive the UI:** `lib/sportConfig.js` (`getSportConfig`, `scoringFamily`) gates form fields and chooses which board/editor renders; `lib/scoringEngines.js` maps family → state/format helpers.
- **AI features:** `api/ai.js` calls DeepSeek with the server-only `DEEPSEEK_API_KEY` (never `VITE_*`) after `ai_begin_call()` runs as the user (their access token, no service key). The super-admin switches all AI (`ai`) or each feature (`ai.<feature>`) in `/admin/platform`; the UI checks `useAiFeature()` (`src/lib/aiFeatures.js`), the client calls `callAi()` (`src/lib/ai.js`), error codes `ai.*` translate via `src/i18n/ai.js`.
- **Feature flags gate sports:** `SPORTS` in `sportConfig.js` is the full registry; `SportPicker` renders only `featureFlags.enabledSports`. Adding a sport = enum + `sportConfig` + i18n + flip its `sport.<x>` flag in `/admin/platform` (or seed row in schema.sql).
- **Bracket vs standings:** single/double-elim & group playoff render bracket boards (tree via `next_match_id`); round_robin & group stage render `StandingsTable` + fixtures.
- **Consolation matches are outside the structure:** both tournament views pass `bracketMatches` (`structureMatches()`) to boards, cross tables, the RR fixture list, bracket editing and AI posts, and `consolationMatches()` to the `ConsolationMatches` block; the schedule, score tab, mobile "Matches" list, live/result/stream/schedule modals and the auto schedule get every match (`tournamentChampion`, `rosterMismatch` filter internally). The auto schedule plans them without feeders, keeps their players' rest, and gives bracket matches the court on a tie.
- **Tournaments accessed by slug** (public sharing).

### v1 limitations (documented)
- Double-elim: BYE places cannot be rearranged; the second final ("if necessary") is not planned by the automatic schedule until it exists.
- Schedule conflicts: without match durations a court/participant clash is detected only for identical fixed start times; minimum rest is a warning between start times. Automatic scheduling uses one duration for all matches and is recalculated only on request (no breaks, no per-stage durations).
- Group playoff seeding tuned for `advance_per_group = 2`.
- Standings head-to-head handles pairwise/group ties; circular ties fall through to goal difference.
- Football live scoring not implemented (final result entry only).
- Consolation matches: two entries and a caption only (no doubles pairing of individual players, no consolation bracket/draw); the finish dialog does not list unplayed ones; not in the padel points formats.
- Manual slot editing only for single-elim.
- Points formats: King of the Court needs a multiple of 4 players (≥ 8, no rests); Americano roster and courts are fixed at generation; no mixed Americano or "first to N"/timed matches; a dynamic-format result is locked once the next round exists (undo that round first).

## Roadmap / Missing Features

Planned/known gaps, roughly by priority. Not implemented yet.

### Formats & brackets
- **Third-place match** — for single-elim and group playoff (`format_config.third_place_match`, `stage='third_place'` reserved, not wired). Until then a consolation match with a caption ("For 3rd place") covers it by hand, outside the bracket.
- **Consolation draw** — an automatic consolation bracket for first-round losers (today consolation matches are added one by one).
- **Group playoff**: seeding for `advance_per_group > 2`, best-third-place qualification, configurable knockout size.
- **Manual slot editing** for double-elim / round-robin (currently single-elim only).

### Scoring
- **Football live scoring** — real-time ± goal counter (currently final-result entry only). Generalize `record_point` to `goals` family (`football_apply_goal` planned).
- **Standings tiebreaks** — full head-to-head mini-table for 3+ way circular ties; configurable tiebreak order via `scoring_config`; cards/fair-play, walkover/forfeit results.
- **New sports** — basketball, volleyball, table tennis, badminton: add to `sport` enum + `sportConfig`/`scoringEngines` (+ a scoring engine per family). Consider a "sets to N points" generic engine.

### Tournament management
- **Withdrawals / byes / re-open** after generation without full regen.
- **Undo/rebuild** across all formats — `bracket_versions` is single-elim oriented; extend snapshots to RR/groups/double-elim.

### Public & UX
- Penalty display in public RR/group fixtures (currently only knockout cards) — moot today (RR/group can't tie to penalties) but needed if rules change.
- Match detail pages, printable/exportable brackets, share images.
- Notifications (registration approved, match ready), player profiles/stats (player accounts were removed in the rebuild).
- i18n completeness pass for `lt` (some strings still English).

### Platform
- Super-admin dashboard: feature flags at `/admin/platform`, users with their tournaments and totals at `/admin/users`. No user actions yet (block, impersonate, contact).

## Dev Setup

```bash
# Required: .env with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (+ SUPABASE_DB_PASSWORD for psql apply)
npm install
npm run dev      # http://localhost:5173
npm run build    # Production build to dist/
```

Growth/SEO setup (analytics id, domain, `SITE_URL`, Search Console) is in `docs/GROWTH.md`. `vercel.json` routes messenger crawler user agents on `/tournaments/:slug` to `api/preview`; keep that rewrite before the SPA fallback. `npm run build` also prerenders the landing (`scripts/prerender.mjs`): landing code must not touch `window`/`document` at import or setup beyond what `scripts/prerender-env.mjs` stubs, and the SPA shell is `dist/app.html`, served by `vercel.json` only for `/admin…`, `/tournaments/:slug`, `/embed/:slug` — a new top-level route needs a rewrite there, otherwise Vercel answers 404. Translations: keep `messages.js` plain data (no functions); set the language through `setAppLocale()` so its chunk is loaded first. Icons/preview images are re-rendered with `npm run icons` / `npm run og:image` (Google Chrome).

DB changes follow `docs/RELEASE.md`: create a migration with `npx supabase migration new <name>` (redirect stdin from `/dev/null` in scripts, the CLI reads it), append the same SQL to `supabase/schema.sql` (canonical state), register the file with its SHA-256 in `supabase/database-release.json` (`forwardMigrations`), and keep `npm run test:sql` green in the `schema`, `fresh` and `upgrade` modes (`TENIS_TEST_INSTALL_MODE`). TENIS adopted the baseline history on 2026-09-27: its `supabase_migrations` journal matches `supabase/migrations/`, so production releases go through `npx supabase db push --db-url <TENIS>` after a backup and a `--dry-run` (see `docs/RELEASE.md`), then `tenisAppliedVersion` in the manifest. Every forward migration must be replayable (tests re-apply the whole chain). Never re-apply `schema.sql` to a working database. The free-tier project auto-pauses — resume it in the dashboard if connections fail.

## General Rules

- Always answer, provide progress updates, and write implementation plans in Russian unless the user explicitly asks for another language.
- Project is plain JavaScript (`.js`/`.vue` with `<script setup>`). Match existing style. Run `npm run build` after changes.

## UI/Frontend Development

- When modifying UI components, never remove existing elements (selects, dropdowns, inputs) unless explicitly asked. Verify the rendered output preserves all original interactive elements after refactoring.
- Before multi-file UI changes, list interactive elements in affected components; confirm none removed unintentionally after.

## Database

- Before referencing DB columns/tables, read `supabase/schema.sql` to confirm they exist (it is the canonical state). Never assume column names. New DB changes go into a new file in `supabase/migrations/` plus `schema.sql` plus the manifest — never edit the released baseline or `upgrades/`.
- Verify RPC function signatures against the schema before calling.

## Conventions

- All components use Vue 3 `<script setup>` syntax
- State via Pinia (`auth` + `featureFlags` stores)
- DB logic in PL/pgSQL functions, called from frontend via `supabase.rpc()`
- i18n keys structured as `section.subsection.key` (e.g., `sport.football`, `tournamentFormat.round_robin`, `standings.points`)
- No CSS framework - styles in `styles.css` (global) + scoped `<style>` in newer components
