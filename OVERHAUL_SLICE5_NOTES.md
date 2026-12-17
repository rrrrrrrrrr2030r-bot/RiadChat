# Overhaul Slice 5 — Video parity, SVIP, entertainment repositioning, cleanup

Local branch `feat/overhaul-slice5` from `origin/main`. Not pushed/deployed by this slice.

## Cleanup first (Riad: «مبعثر ونماذج تجريبية فاشلة وأكواد زائدة»)
- Full component inventory (44 components): only dead code was the legacy fortune
  games. Deleted `FortuneGamesGrid.tsx` (52 lines) and `FortuneGamesModal.tsx`
  (379 lines) — 431 lines, 2 files, zero remaining references. All other
  components are reachable from App/room/games/profile.
- Fake behaviours removed: PK tool no longer fake-boosts heat, treasure tool no
  longer claims a fake +25K (rewards come from declared activity rules),
  gold-bought SVIP retired server-side (400) and client-side.
- Lines (src + server, .ts/.tsx): before 76 files / 35,715 lines →
  after 77 files / 36,321 lines. Net +606 is the new real features below
  (SVIP engine+page, guidelines, phone login, wallet config, settings/block);
  431 dead lines were deleted in the same slice.
- Navigation stays single-source: bottom nav الغرف/الألعاب/الساحة/الرسائل/أنا;
  SVIP opens from profile only; wallet from profile/rooms quick card.

## Video 1 parity (Riad Chat identity, no Farah assets/text)
1. Light gradient login, logo, wide Google/Facebook, phone entry with country
   codes (+967 Yemen default, +966/+971/+965/+974/+968/+973), password +
   forgot-password, existing email paths kept. Phone OTP server-verified;
   without an SMS provider (Twilio env) it returns a clear 503 with email-code
   fallback hint — no fake sending.
2. Community-guidelines modal on first login (agree / disagree+exit), consent
   saved per user server-side, hidden from other users.
3. Rooms tabs (متعلق بي/النشاط/جديد/البلد), cards with counts/heat, NEW badge
   for rooms <24h, «جديد» sorts by real creation time.
4. Dark room, circular numbered seats with gold/VIP frames, moving gift ticker
   from real gift log (hidden when user hides gifts), cost/heat bar, tools grid
   with real functions or honest states.
5. Fruit/wheel as overlay above the room; bottom gifts panel tabs/prices/
   quantity/all-on-mic, block-list and SVIP-gift gates enforced server-side.
6. Account settings: account, change password, notifications, hide gifts,
   block list (enforced in DMs + gifts), logout — all server-backed.
7. Wallet: diamond→gold exchange at owner-declared rate via coin ledger,
   recharge outlets list/prices, USD recharge packages, send-recharge-link and
   recharge-invite — all real data from the owner dashboard, no new payment rail.

## Video 2: «أنا» + SVIP
- Profile: photo/name/ID/badges/levels, following/followers/visitors,
  مهمة/مستوى/متجر/جدار الشرف, SVIP + aristocrat cards, menu rows (دعوة أصدقاء
  لكسب عملات، طلب مكافأة ترويج، قبائل، مستوى لعبة، علاقة، غرفة رسمية، جوانب،
  إعدادات) with real destinations.
- Dark luxury SVIP page: SVIP1–12 scrollable with per-level emblem, 14-privilege
  grid, daily gift claimed once per Riyadh day via ledger, rules (points,
  30-day validity, settlement to 0 after expiry with points retained).
- SVIP points only from recorded real recharge: Play credit and the new
  owner-only `POST /api/admin/record-recharge` (ledger + USD value → points).
- Privileges enforced server-side where possible: SVIP gift gate (SVIP2+),
  room-list pinning for own room (SVIP5+), +5% exchange rate (SVIP7+),
  anti-kick + anti-track setting (SVIP8+), do-not-disturb DMs (SVIP9+),
  frames/badges/entry cosmetics. Letter-ID/ring/emoji are recorded cosmetics.

## Entertainment repositioning («التطبيق ترفيهي وليس مضيفين»)
- Public UI: room category وكالات → ترفيه (legacy rooms keep working), leaderboard
  «أكثر المضيفين نشاطاً» → «أنشط غرف الترفيه» (real room heat), recharge-agency
  cards → باقات/منافذ شحن, agencies tab owner-only («إدارة الشحن»), host banner
  and agency cards hidden from non-owners, role labels نجم غرفة/نخبة الترفيه,
  store description updated to social entertainment. Legacy agency/host data and
  endpoints untouched; owner admin access preserved.

## Better than Farah (real advantages)
- Self-gifting allowed (server + all-on-mic includes self).
- Free daily earning without recharge: daily check-in streak, daily tasks,
  family daily tasks, declared room-activity rewards, SVIP daily gift.
- Coin games: declared per-symbol probabilities in-panel, virtual coins only,
  no cash-out, per-round cap + new responsible-play daily stake cap enforced
  server-side (`dailyStakeCap`, default 2B/day).
- Safety: guidelines consent, block list enforced in DMs/gifts, hide-gifts,
  notifications control, reporting/moderation already server-side.
- Clean layout: no demo/fake cards, single navigation source.

## Verification
- `bun run typecheck` pass (also fixed 2 pre-existing slice4-test type errors).
- `bun run build` pass.
- `bun x tsx scripts/slice5-test.ts`: 22/22 (phone 503, guidelines privacy,
  settings, block DM, recharge config owner-only, SVIP award/claim/gates,
  exchange ledger rate, self-gift). Throwaway data dir restored after.

## Deferred / needs Riad
- Real SMS sending needs Twilio (or another provider) env vars in Railway.
- Google Play: developer account, fees, identity/payment-tax profile, upload
  key outside Git, closed-test testers, real assetlinks fingerprint after AAB.
- Relational DB migration, SFU at scale (~200 concurrent), CI workflows
  permission on the GitHub App, tournaments/table fees.
- Anti-track full presence hiding (currently setting + privilege gate);
  letter-ID/ring/emoji enforcement beyond cosmetics.
- Backups may contain deleted-account data up to 30 days (no delete-replay yet).
