# Comprehensive Overhaul — Slice 2 Notes

Branch: `feat/overhaul-slice2` from `origin/main` (Phases 1–3, overhaul
slice 1, Docker hotfix). Local only; not pushed/deployed by this slice.

## 1. More real multiplayer games (server-authoritative tables)

New engines `src/games/domino.ts`, `src/games/colors.ts`, `src/games/baloot.ts`,
wired into `server/multiplayerGames.ts` + Arabic playable UI in
`MultiplayerTables.tsx`. Client sends intents only; server validates turn
and rules.

- **Hand privacy (critical):** `publicTable(table, viewerId)` now builds a
  per-viewer state. Hidden-hand games pass through
  `dominoView/colorsView/balootView`: each player receives only their own
  hand plus other players' hand counts; spectators/strangers receive no
  hands. Broadcasts are per-recipient frames; every HTTP response, the
  table list, and `handleGameWatch` are viewer-scoped. Full state (hands,
  boneyard, draw pile) never leaves the server. Ludo/Carrom/Crush behavior
  unchanged.
- **Domino 2–4:** double-6 set (28), deal 7/6/5, highest double opens,
  play on either end, forced draw when no playable tile, pass only when
  boneyard is empty, win by emptying hand or lowest pip total on a block.
- **«ورق الألوان» (original color-card game) 2–4:** 108 cards, 7 each,
  match color/number/symbol, skip/reverse (acts as skip with 2 players)/
  +2/wild/wild+4 with mandatory color choice, draw-then-play-or-pass,
  discard reshuffle, win by emptying hand, points from remaining hands.
  No UNO name or assets.
- **Baloot, 4 players, teams 2v2** (seats 0+2 vs 1+3; start refused below
  4): deal 5 + flipped card, one bidding round (pass / hokm in flipped
  suit / sun outranks hokm; all pass = redeal), draw 3 to 8, 8 tricks with
  suit-following and hokm trumping when void, real card points (hokm
  J=20, 9=14… round total 162; sun 130×2; last trick +10), bidder must
  exceed half or opponents take all, match target 500.
- Turn timeout auto-action per game (domino play/draw/pass; colors play a
  plain card or draw+pass; baloot pass bid or shed lowest legal card).
  3 timeouts: loss in 2-player, team loss in baloot. Leaving mid-game:
  baloot awards the other team; domino/colors with 3–4 end with no winner
  (no fair redeal of hidden hands).

## 2. Families (real, expanded)

Backward-compatible `FamilyRecord` extension (new fields optional,
backfilled on load; legacy families get 10 points per past task).

- Roles owner/moderator/member; promote/demote owner-only; kick: owner
  anyone, moderator members only; owner leaving transfers ownership to
  oldest moderator, then oldest member.
- Family chat: persisted (cap 200), members-only server-side, stripped
  from state-sync for non-members, delete by author/moderator/owner,
  1s per-member rate limit.
- 6 daily tasks (Asia/Riyadh day, once per member/family/day; gold via
  coin ledger + family points): check-in 100K/10pts, 3 family messages
  50K/15, 5 room messages, gift once 50K/20, 10 verified presence minutes
  100K/20, take mic 50K/10. Progress from server counters of real actions
  only. Legacy `task/complete` is now per-member check-in (was once per
  family, blocking everyone else).
- Levels from points (thresholds 0…20000, 12 levels); leaderboard by
  points then members. Full `FamilyView` UI (create, ranking, detail,
  roles, tasks with progress/claim, live chat).

## 3. Room activity events/rewards (declared rules, automatic)

- `activityRewardSettings` in server state; defaults: 10 room messages →
  50K, 100K of gifts → 50K, 15 presence minutes → 100K, daily caps 200K
  per user and per room; threshold 0 disables a rule. Owner-managed in a
  new AdminPanel section (`GET/POST /api/admin/activity-rewards*`,
  owner-only, clamped, audited, grant log shown).
- Automatic grants via `adjustGoldWithLedger`, once per
  rule/user/room/day, partial clamp at the daily cap,
  `activityRewardGrants` log (cap 1000), WS `activity:reward` notice.
  Hooked to real events: room messages, successful gifts (middleware
  intercepts `gift-send`/legacy `gift` success, idempotent duplicates
  excluded), presence heartbeat (`POST /api/rooms/:id/activity/heartbeat`,
  max 1 minute per ≥50s + room-access check — cannot farm faster than
  real time). Daily counters pruned and hidden from state-sync.
- Rules + my progress + claimed amounts shown to users in a collapsible
  card in the room (`GET /api/activity-rewards/rules?roomId=`).

## 4. Seat-management UI buttons (Phase 2 API)

Managers only (owner/SUPERVISOR/room owner, mirroring server RBAC):
tapping a seat opens a management sheet — force-mute/unmute (muted user
cannot self-unmute, server-enforced), lock/unlock seat, remove from mic,
invite to mic (user search), sit here, view profile. Room/platform owner
seat protected in UI and server. Invitee gets a WS `room:seat:invite`
banner in-room with accept/decline (`seat/invite/accept`).

## 5. Google Play readiness

- `mobile/` is **React Native 0.76.6, not Capacitor**, and not yet
  AAB-buildable (no `android/`/`ios/`, no `eas.json`, no `expo` package,
  no Play Billing library). Fastest launch path is TWA from the live PWA
  (purchase flow already designed around `window.PlayBilling`); both
  paths and blockers documented in `PLAY_RELEASE.md`.
- Identity verified: «رياض شات», `com.riadchat.app`, 2.4.0/versionCode 24.
  Fixed a conflicting package id in `mobile/react-native.config.js`.
  Icons measured: app-icon and PWA 512×512 (store icon ready), maskable
  512, 192, apple-touch 180.
- Permissions audited: biometric/face kept (really used for session
  quick-login), `WAKE_LOCK` removed (unused), no location/camera/contacts.
- The 9 `PLAY_PRODUCTS` ids in `server.ts` match
  `store-listing/PRODUCTS.md` (now a full table with gold/diamond amounts
  and reference prices; Console Gulf-currency prices are authoritative).
- `PLAY_RELEASE.md` is now a full Arabic guide: build paths, Play Console
  steps in order, internal/closed testing (incl. the 12-testers/14-days
  condition for new personal accounts, flagged to confirm in Console),
  recharge products, data-safety draft based on what the app actually
  collects (email, name, photos, messages/content, live room voice,
  Play purchase history without card data, on-device biometrics only),
  privacy links, content-rating disclosures (UGC/social interaction,
  virtual-coin games as simulated gambling, in-app purchases, not
  child-directed), the six Gulf states, upload-key ownership, pre-launch
  checklist.
- Gulf Arabic store listing (`store-listing/ar`): short 61/80 chars,
  full 1181/4000, Riad Chat identity, real features only, explicit
  "virtual coins, in-app only, never exchangeable for cash".
- Documented gaps: no public terms page and no public account-deletion
  page yet (Play requires in-app deletion + web link; privacy page
  exists); `assetlinks.json` must be verified for the TWA path.

## Verification (local)

- `tsc --noEmit` ✅; `vite build` ✅ (known bundle-size warning).
- Game engines: 900 domino + 900 colors + 200 full baloot random matches
  to a winner, illegal-move rejection, domino chain integrity, 108-card
  conservation, baloot round totals 162/130, view privacy — all pass.
  HTTP integration through `registerMultiplayerGames`: full matches of
  all three via API, privacy checked at every step (each player,
  spectator, stranger list, broadcast frames, `handleGameWatch`),
  out-of-turn 403, baloot start with 3 refused, existing Crush table OK.
- Families/rewards/seats: local server, temp data, **60/60 API checks**
  (roles/permissions/kick/ownership transfer, chat + non-member hiding,
  tasks claim/duplicate/incomplete, points, owner-only settings,
  message/gift/presence grants with daily-cap partial clamp and no
  double-counting, seat lock/invite/accept/force-mute/no-self-unmute/
  remove/403, grant log, state sanitization) + **3/3 backward-compat**
  (slice-1-shaped family injected → points/role/claim work, default
  reward settings backfilled).
- Coordinator combined smoke on the merged tree (4 registered users):
  domino + baloot tables with hand privacy, family create/join/chat/
  non-member block/task claim/leaderboard, public reward rules,
  owner-only admin rewards — 11/12 (the seat-lock check picked a room
  owned by the test user; non-manager 403 already covered in the 60/60).
- Local dev `data/` restored byte-identical after tests; no test users
  in tracked files; no secrets, no signing.

## Deferred

- **Jackaroo and Okey101** multiplayer: not implemented this slice —
  quality of the three required games + hand privacy took priority.
  Next slice on the same table infrastructure (Okey also needs hidden
  tile racks; the per-viewer state built here already supports it).
- Baloot simplifications (declared in code): no projects
  (sira/fifty/hundred/four-hundred), one bidding round instead of two,
  flipped card returns to the deck before drawing 3, no forced
  over-trumping, match target 500 instead of 152.
- Family: no join requests (open join up to 20), no family icon/photos,
  no push notifications for family/mic invites outside WS; task counters
  are global per day, claimed per family.
- Mic invite picker lists all non-seated users (no trusted room-presence
  list client-side); server still checks room access; offline invitee
  misses the banner (invite expires in 5 min server-side).
- Play: Riad must create the developer account, pay the registration
  fee, pass identity checks, set up payments/tax/bank profile, generate
  and safeguard the upload key outside Git, decide account type,
  countries, Gulf-currency prices and support email, recruit closed-test
  testers if the condition applies, and enter Play service-account keys
  in Railway himself (`DEPLOY_PLAY_BILLING.md`). Public terms page,
  account-deletion page/flow, and `assetlinks.json` verification still
  needed before submission.
- Unchanged from slice 1: relational DB migration, in-memory tables/
  grants (restart ends open tables), SFU at scale, CI workflow
  (GitHub App permission), matchmaking/invites/tournaments, table
  fees/prizes.
