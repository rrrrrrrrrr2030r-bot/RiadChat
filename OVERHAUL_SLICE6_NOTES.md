# Overhaul Slice 6 — Room picture parity + paid-recharge economy

Local branch `feat/overhaul-slice6` from `origin/main`. Not pushed/deployed by this slice.
Riad approved local processing explicitly («وافق، أكمل الشريحة السادسة») and clarified:
«ترفيهي وشحن بأموال وليس مجاني».

## 1. Room picture (Riad Chat identity, no Farah assets/people)
Already present from earlier slices: dark room, circular numbered seats with gold
throne/VIP frames and locks, wealth crests + ID + heat trophy + room-cost bar,
moving gift ticker, entry ribbon, bottom circular dock
(gifts/games/chat/effects/sound/tools).
Added in this slice:
- **Full-screen room background**: `VoiceRoom.backgroundImage`; room owner/
  supervisor uploads PNG/JPEG/WebP ≤1.2MB (data URL, server-validated ≤1.6MB
  encoded) or https URL from إعدادات الغرفة ← الموضوعات, with remove-to-theme.
  Rendered cover + dark gradient overlay under seats/chat. Strangers get 403,
  invalid schemes 400. `sea-beach` theme added to the server whitelist.
- **Side event icons** (🎪 فعاليات / 🚀 ألعاب / 💬 رسائل / 🌳 شحن) opening real
  destinations (tools sheet, multiplayer tables, chat composer, wallet), plus a
  prominent «🪙 شحن عملات بالدفع» pill in the room.
- **Translucent dark chat**: panel/bubbles now black/45–55 over the background,
  with a pinned system welcome line (entertainment room, respect, abuse banned).

## 2. Paid-recharge economy («شحن بأموال وليس مجاني»)
- New owner gate `economySettings.freeRewardsEnabled`, **default OFF** for new
  and existing state (migration-safe: balances and coin ledger untouched).
  Owner-only toggle in AdminPanel («💰 اقتصاد الشحن المدفوع») via
  `PATCH /api/admin/economy-settings`.
- Gated faucets while OFF (403 `FREE_REWARDS_OFF` with paid-recharge message):
  daily streak check-in, daily tasks claim, SVIP daily gift, jackpot claim,
  cashback claim. Silently zeroed: room-activity reward grants (default
  settings also now `enabled:false`), family-task gold (points/levels still
  accrue), invite welcome + referrer gold (referral still recorded).
- Coin source is recorded paid recharge: Play packages, owner-recorded
  recharge, diamond exchange, game winnings, gifts, owner adjustments.
- Wallet opens with a paid-recharge banner («لا توجد عملات مجانية»); room has
  the recharge pill; store listing updated to paid recharge via Play/agents;
  profile invite/promo labels no longer promise free coins.
- Slice 5 test expectation updated for the gated SVIP daily gift.

## Verification
- `bun run typecheck` ✅, `bun run build` ✅.
- `bun x tsx scripts/slice6-test.ts`: **19/19** — five faucets off by default,
  toggle owner-only, paid packages listed, background set/persist/invalid-400/
  stranger-403/clear, owner re-enable makes streak work, disable again.
  Throwaway data dir restored after.

## Deferred
- SMS provider for phone OTP, Resend domain/SMTP for email codes, relational
  migration, SFU at scale, Play Console steps on Riad (developer account,
  signing fingerprint, support email).
