# Comprehensive Overhaul — Slice 3 Notes

Branch: `feat/overhaul-slice3` from `origin/main` (Phases 1–3, overhaul
slices 1–2). Local only; not pushed/deployed by this slice.

## 1. Jackaroo multiplayer (4 players, teams)

Engine `src/games/jackaroo.ts` on the server-authoritative tables,
Arabic playable UI in `MultiplayerTables.tsx` (perimeter board, safe
cells, bases/home counts, card + marble selection).

- Partners opposite (seats 0+2 vs 1+3), 4 marbles each, 52-card deck,
  4 cards per hand, redeal when all hands empty (discard reshuffled).
- Documented basic rules: exit base only with Ace/King; number cards
  move that many cells (J=11/Q=12/K=13/A=1); 4 moves backwards;
  landing captures an opponent marble back to base except on the four
  safe entry cells; own/partner marbles block landing; full lap →
  4-cell home column → finish (exact roll, overshoot illegal); no
  legal move → discard and pass; first team to finish all 8 wins.
- Declared simplifications: 7 moves one marble 7 (no split), 5 does
  not move opponent marbles, no extra turn on capture/finish, no
  burning rule. Hand privacy per viewer; leave/timeouts = team loss.

## 2. Okey 101 multiplayer (2–4 players)

Engine `src/games/okey.ts`, Arabic UI (rack selection, meld builder,
indicator/okey display, public melds, penalties).

- 106 tiles (1–13 × 4 colors × 2 + 2 false jokers), indicator flipped,
  okey = next number in indicator color (13→1), false jokers wild.
- Deal 21 each, starter 22 discards first; turn = draw (pile or top
  discard) then discard. Opening requires melds (sets 3–4 distinct
  colors, same-color runs 3+ with 13→1 wrap only at the end, wilds
  fill) totalling ≥101; further melds after opening. Finish by
  discarding the last tile after opening; opponents score hand-value
  penalties (okey in hand = 25). Pile exhausted → lowest hand wins
  the round. Rounds repeat; match ends when someone reaches 500+
  penalty, lowest penalty wins.
- Declared simplifications: no pair-opening, no adding to others'
  melds, taking the discard does not force immediate use, no penalty
  doubling rules. Rack privacy per viewer; leave ends table no winner.

## 3. Matchmaking, invites, weekly ranking

- `POST /api/games/matchmaking`: joins the fullest waiting table of the
  game or creates one; auto-starts when the table fills. UI: ⚡ quick
  match buttons for all 8 games.
- Table invites: `POST /api/games/tables/:id/invite` (players only,
  waiting tables), `GET /api/games/invites`, accept/decline via
  `POST /api/games/invites/:id/respond` (10-minute expiry, WS
  `game:invite` push). UI: invite picker in waiting room, invite cards
  with accept/decline in the lobby.
- Weekly ranking: finished tables record points (win 3 / draw 1,
  team members share wins) in memory per ISO week;
  `GET /api/games/ranking/weekly`, shown in the lobby. In-memory like
  tables — resets on restart (relational migration later).

## 4. Google Play pre-submission requirements

- Public Arabic RTL pages, cross-linked: `public/terms.html` (new),
  `public/privacy.html` (updated), `public/delete-account.html`
  (in-app + web request paths, what is deleted vs anonymised).
- In-app account deletion: ProfileView danger zone (type «حذف» +
  password), `POST /api/auth/delete-account` — owner protected (403),
  sessions/WebSockets revoked, account/content/rooms/families removed
  (ownership transferred), financial/gift/report logs anonymised,
  audit entry with no personal data. Verified live in an isolated
  temp-data server (wrong confirm 400, wrong password 401, owner 403,
  deletion 200, old token/re-login 401, content gone).
- `public/.well-known/assetlinks.json` template for `com.riadchat.app`
  with placeholder fingerprint; server only serves it once a real
  SHA-256 fingerprint replaces the placeholder (404 until then).
- Store graphics generated locally from app identity in
  `store-listing/graphics/` (feature graphic 1024×500 + 3 promo panels
  1080×1920 + generator script); promo art, to compare/replace with
  real device screenshots before submission.
- Still on Riad: support email, Play signing fingerprint after first
  AAB, Console steps in PLAY_RELEASE.md. Note: pre-deletion backups
  may retain data up to 30 days; restoring an old backup could revive
  a deleted account (no deletion-replay mechanism yet).

## 5. UI reorganisation («تطبيق مرتب»)

- Games hall categorised, real games first: ١) multiplayer tables grid
  (all 8 games, each opens the tables lobby filtered to that game),
  ٢) coin games (fruit/wheel), ٣) vs-computer training (ludo/carrom),
  ٤) rewards + leaderboard. Header clutter (luck mode/multiplier)
  removed.
- Room tools drawer: real multiplayer games first (ludo/carrom/domino/
  colors/baloot/jackaroo/okey101/crush open server tables, not
  vs-computer modals), then real coin games; fake fortune entries
  (ألعاب الحظ/عجلة الحظ/سلوت الفواكه cards and the old fortune grid)
  removed. Room game button opens the tables lobby.
- Bottom nav labels clarified: الغرف / الألعاب / الساحة / الرسائل /
  حسابي. All real features preserved.

## Verification (local)

- `tsc --noEmit` ✅.
- Engines: 30 full random jackaroo matches to a team winner, card
  conservation (52), exit/capture/privacy rules; okey meld validation
  (sets/runs/wrap/wilds/false joker), 121-point opening + finish flow,
  10 full 4-player okey matches to a winner — 98/98 checks.
- API integration (express harness, fake auth): jackaroo matchmaking
  auto-start at 4, hand/spectator privacy, out-of-turn 403, leave =
  team forfeit, weekly ranking points, okey invite send/list/accept,
  22/21 deal, rack privacy, discard/draw flow, invalid meld 400 —
  20/20 checks.
