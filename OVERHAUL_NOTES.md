# Comprehensive Overhaul — Slice 1 Notes

Branch: `feat/comprehensive-overhaul` (local only; not pushed/deployed by this slice).

## 1. Demo model removed

- Fresh installs start empty except the owner account (ID 900, gold/diamonds 0)
  and product settings/catalogs. No seeded users, rooms, hosts, or invites.
  (A personal room is auto-created when a real user, including the owner,
  first logs in — that is real user data, not a seed.)
- One-time migration `purge-legacy-demo-v1` runs on persisted state load:
  - Legacy demo IDs are deleted only when the record is not a real account
    (no password credential, no real email, no `createdAt`).
  - The marker is stamped after the first run, so a future real user who
    later receives a legacy numeric ID can never be deleted by it.
  - Untouched seeded `room-900`/`host-900`/seed invite are removed only when
    they carry no real activity; an official room with real members/messages
    is preserved.
  - Existing persisted owner balance is NOT confiscated.
- Client-side demo filtering mirrors the same composite rule (display only).
- `nextUserNumericId` no longer resets to 1001 when one user remains.

## 2. Real server-side coin games (`server/overhaul.ts`)

- **فواكه الحظ (fruit)**: 3×3 grid, 8 symbols ×5/×5/×5/×5/×10/×15/×25/×45.
- **عجلة المائدة (wheel)**: circular layout, 8 symbols, same multiplier ladder.
- Rounds are globally synchronized by wall-clock round ID (default 45s round,
  35s betting). Bets are persisted in state, so a restart can still settle.
  Empty rounds are recorded so result history stays continuous.
- Probabilities are proportional to `1/multiplier`, scaled by
  `(1 - houseEdge)`. Default house edge 5% lands on the house star ⭐ (no
  symbol wins). Every symbol therefore has equal expected return; overall
  RTP ≈ 92.3% at default settings (≈97.2% with 0% edge). Probabilities are
  disclosed in the UI («عرض الاحتمالات المعلنة»).
- All gold movements go through `adjustGoldWithLedger`: atomic balance change
  + ledger entry (`coinLedger`, capped 5000), insufficient funds rejected,
  balance can never go negative. Per-round cap = `maxBet × 8`.
- UI shows countdown, bet chips 10K/100K/1M/10M/100M, my bets per symbol,
  balance, today's winnings, last-round biggest winners (podium), recent
  results, my bet history, and daily ranking (Asia/Riyadh day key).
- Coins are virtual in-app only; no cash-out. Stated in the UI.
- The old fake-coin FortuneGames modal/grid were deleted and replaced
  everywhere (games hall + in-room games drawer).

## 3. Gifts panel

- Tabs: هدية / النشاط / العشاق / مكافأة / SVIP / بلد (country gifts for
  Saudi, UAE, Kuwait, Qatar, Oman, Bahrain, Yemen).
- Catalog is server state (`giftCatalog`, 23 gifts), editable/deactivatable
  by the owner in the admin panel; client falls back to `ROOM_GIFTS`.
- `POST /api/rooms/:id/gift-send`: single recipient or `all-mic` (everyone
  seated except sender), quantity, idempotency by `clientMessageId`,
  room-access check, atomic ledger debit, recipient diamonds
  (`floor(cost/20000)`), charisma, host commission, room heat/wealth badge,
  host bonus pool 12%, room gift message, `giftLog` (capped 1000), and a
  `gift:animation` WebSocket broadcast so other room members see the banner.
- The legacy `/api/rooms/:id/gift` endpoint now consults the state catalog
  and also debits through the ledger + gift log.

## 4. Room VIP frames, badges, cost bar

- Seat frame ring by real data: SVIP≥3 fuchsia, SVIP≥1 amber, level≥50
  violet, level≥20 sky, otherwise gold. SVIP/Lv badges on seats.
- Fake level fallback (30) replaced with real level (default 1).
- Room cost/heat progress bar toward the next wealth milestone
  (50M → 100B ladder) with compact current/target numbers.

## 5. Owner admin dashboard

- New `AdminPanel` as the default tab in the owner-only System view, backed
  by owner-only server endpoints (`requireOwner`, 403 for non-owners):
  - `GET /api/admin/overview?q=` — stats, searchable users, rooms, hosts,
    agency requests, reports, gift catalog/log, coin settings/rounds,
    ledger, audit log.
  - `POST /api/admin/users/:id/grant` (`deltaGold`, ledger + audit),
    `POST /api/admin/users/:id/ban` (cannot ban owner, revokes sessions),
    `DELETE /api/admin/rooms/:id`,
    `POST /api/admin/gifts` + `DELETE /api/admin/gifts/:id` (deactivate),
    `POST /api/admin/coin-games/settings` (clamped),
    `POST /api/admin/reports/:id` (resolve/dismiss).
- Legacy `/api/system/user/adjust-gold` now also writes ledger + audit.
- State sync sanitization: non-owners never receive other users' ledger,
  pending bets, gift log, or audit log.

## Verification (local)

- `bun run typecheck` ✅, `bun run build` ✅ (known bundle-size warning).
- Local server, fresh data dir, owner + 2 registered users: **39/39 checks**
  passed — fresh state (only owner, 0 gold, no hosts/demo), non-owner 403s,
  fruit + wheel bets with exact debit, over-max/bad-symbol rejection,
  settlement + history + results + balance reconciliation, single gift exact
  debit, idempotent duplicate (no double debit), all-mic gift, admin grant
  with ledger record, ban (sessions revoked) / unban.
- Migration safety: crafted legacy state with demo user `51115` (no real
  credential) and real user `882001` (email + createdAt), marker cleared →
  after restart demo removed, real user preserved, marker stamped.
- Local dev `data/` restored after tests; no test users in tracked files.

## Deferred to later slices

- Remaining multiplayer games: Jackaroo, Okey101, Domino, Baloot,
  color-card game; matchmaking/invites/tournaments; table fees/prizes.
- Families depth (tasks, family chat/games/levels), events/rewards engine,
  agency/host payout flows beyond current records.
- Relational DB migration (state is still one JSON blob in Postgres);
  in-memory room grants/kick cooldowns; SFU for voice at scale; adaptive
  bitrate; seat-management UI buttons (Phase 2 API ready); CI workflow
  (GitHub App lacks workflows permission).
- Owner email fallback in code + placeholder owner phone: keep until
  `PRIMARY_ADMIN_EMAIL` is confirmed set in Railway env, then require env
  in production.
- Google Play readiness: Play Console products/subscriptions, signing,
  store listing, privacy/data-safety forms, target API, testing track.
- Backups/restore drills for production Postgres.
