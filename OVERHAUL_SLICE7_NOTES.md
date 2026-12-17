# Overhaul slice 7 — cleanup, bundle/PWA, TWA/Play preparation

Local branch: `feat/overhaul-slice7`, based on merged slice 6.
No push or deployment was performed by this slice.

## Deep cleanup

Measured with the same method before/after for TypeScript/TSX in `src`,
`server`, and root `server.ts`:

- Before: 80 files / 45,489 lines.
- After: 76 files / 44,425 lines.
- Net application-code reduction: 4 files / 1,064 lines, even after adding
  the real TWA Digital Goods purchase/reconciliation client.
- Deleted paths in Git: 58 files, about 38.96 MB.
- Production `dist`: about 42 MB before, 7.9 MB after.
- PWA precache: 74 entries / 39,196.17 KiB before;
  41 entries / 2,179.10 KiB after.
- Main JS chunk: 1,850,509 bytes before; `index` is 468.21 kB after.
  Initial preloaded JS is 862,651 bytes including React/Motion/Query/icons.

Removed:

- All 45 files under `public/assets/aistudio/` (Farah screenshots, Chrome/AI
  Studio screenshots, WhatsApp images, and a screen-recording MP4). The only
  referenced icon now uses `/pwa-512x512.png`.
- `_archive/` unused game images.
- Tracked generated `dev-dist/` service-worker output.
- Duplicate/stale `pnpm-lock.yaml`; the project and Docker use `bun.lock`.
- Dead fake fortune-game components `FortuneGamesGrid.tsx` and
  `FortuneGamesModal.tsx`.
- Unreferenced `server/socialDiscovery.ts` and its unused client types.
- Duplicate `RoyalDragonOverlay.tsx`; global toasts remain the one path.
- Dead client owner-claim flow. The server endpoint remains fail-closed.
- Five unused server-query hooks and other unused locals/parameters.
- Unused `@google/genai` dependency.
- Unbuyable `pkg-legend` store package with no Play/server product.

`tsconfig.json` now enables `noUnusedLocals` and `noUnusedParameters`, so
dead code fails typecheck instead of accumulating again.

Important publishing limitation: the current GitHub snapshot-push method is
text-only and cannot apply deletions. The parent/publisher must apply these
58 deletions through a deletion-capable Git path; otherwise the remote build
will retain dead public assets even though local `dist` is clean.

## Bundle and PWA

- Heavy screens are lazy-loaded: room, games, square, messages, wallet,
  agencies/owner dashboard, store, system, profile, family, and two modals.
- Vendor chunks separate React, React Query, Motion, and Lucide icons.
  Recharts stays with lazy `SystemView` and is not initially preloaded.
- Service worker precaches only the app shell, legal pages, icons, JS, and
  CSS. Photos use bounded runtime stale-while-revalidate caching.
- Manifest now uses entertainment positioning, categories, display override,
  and real shortcuts for rooms/games/wallet (`?tab=...` allowlisted in app).
- Index/Open Graph and dev manifest no longer describe agencies/hosts.
- Vite config uses `import.meta.dirname`; the previous `__dirname` warning is
  gone. The build has no chunk-size warning at the configured threshold.

## TWA and Play Billing

- Added `twa/twa-manifest.json` for Bubblewrap:
  package `com.riadchat.app`, Railway host, version 2.5.0/code 25,
  standalone portrait, Play Billing enabled, signing key outside the repo.
- Added `twa/README.md` with exact doctor/update/build/signing/assetlinks,
  API 36, screenshot, and Play Billing steps.
- Added scripts: `release:check`, `twa:validate`, `twa:doctor`,
  `twa:update`, and `twa:build`.
- Implemented Digital Goods API + Payment Request in
  `src/lib/playBilling.ts`, including owned-purchase reconciliation when
  wallet/store opens. Server verification remains authoritative/idempotent.
- Store package IDs now match Play/server IDs:
  `pkg_knight`, `pkg_duke`, `pkg_emperor`.
- Unknown custom wallet packages no longer fall back to buying `gold_1m`.
- Server Permissions Policy now allows `payment=(self)` for TWA billing while
  keeping camera/geolocation disabled and microphone self-only.
- Root and mobile versions aligned to 2.5.0/code 25.

Bubblewrap 1.28.1 was downloaded through `npx`, but this machine has no JDK,
Android SDK, Gradle, adb, or keytool. Bubblewrap attempted to download JDK 17
and failed with an SSL `wrong version number` error. Therefore no Android
project, AAB, or APK was generated locally. `twa/README.md` gives the exact
commands for a machine with JDK 17/Android SDK or a successful Bubblewrap
toolchain download. Verify generated `targetSdkVersion >= 36` before upload.

## Screenshots

Old screenshots were inspected and rejected: they showed AI Studio/Chrome
chrome, old agency UI, restricted-account banners, old balances, or Farah.
They were deleted and must not be used in Play or the manifest. Capture real
screenshots from the installed test build as documented in `twa/README.md`.

## Railway production check (18 December 2026)

Read-only checks before this local slice was deployed:

- `/api/health`: 200, Postgres mode, email OTP ready, SMS OTP not ready,
  `dbEncryptedAtRest: false`, single-server, WebSocket voice relay,
  server-authoritative games.
- HTTP redirects 301 to HTTPS.
- `/`, manifest, `sw.js`, privacy, terms, and delete-account: 200.
- HSTS, `nosniff`, referrer policy, and permissions policy present.
- `/.well-known/assetlinks.json`: intentional 404 until Play App Signing
  SHA-256 fingerprint exists.
- No CSP or X-Frame-Options was observed; add/test deliberately if desired,
  because a strict CSP can break fonts, inline styles, and payment flows.

Backups exist in-app, but Railway disk is ephemeral. External offsite backup
push/destination and restore testing remain owner configuration. Optional
custom-domain steps are documented in `PLAY_RELEASE.md`; nothing was bought.

## Verification

- `bun run typecheck`: passed with unused-code checks enabled.
- `bun run build`: passed; precache 41 entries / 2,179.10 KiB.
- `bun run release:check`: 38 passed, 0 failed.
- Local server: health 200; manifest/legal/root 200; assetlinks placeholder
  404; `payment=(self)` and microphone self in Permissions Policy.
- Slice 6 regression: 19 passed, 0 failed.
- Slice 5 regression: 21 passed, 0 failed after updating its obsolete SVIP
  daily-gift expectation to the paid-recharge economy gate.
- Local `data/` hashes were restored and verified after server tests.

## Still owner-only / deferred

- Google Play developer account, fee, identity, payments/tax/bank setup.
- Upload keystore generation/custody outside Git.
- Play Console products/prices, license tester, service-account keys in
  Railway, real purchase test, and App Signing fingerprint for assetlinks.
- Real device screenshots and feature-graphic approval.
- Resend custom domain or SMTP for arbitrary email OTP delivery.
- SMS provider for phone OTP.
- External backup destination; decide/configure `DB_ENCRYPTION_KEY`.
- Relational database migration, persistent locked-room grants/cooldowns,
  SFU only if concurrent voice usage justifies it, and CI workflow permission.
