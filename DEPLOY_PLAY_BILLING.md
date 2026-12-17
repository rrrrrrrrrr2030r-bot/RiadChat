# Google Play Billing — Owner steps (keys stay in Railway, never in Git)
## Why
Riad Chat is an entertainment app with paid coin recharge. Digital coins sold in the Google Play TWA must go through Google Play Billing. The web app uses Digital Goods API + Payment Request inside the TWA, and the server verifies every receipt before crediting — no fake free recharge for non-owner accounts.
## Owner checklist (one time)
1. Play Console (play.google.com/console): create app, package com.riadchat.app, upload AAB (PLAY_RELEASE.md).
2. Monetize > Products > In-app products: create exactly: gold_1m, gold_5m, gold_10m, gold_25m, gold_50m, gold_100m, pkg_knight, pkg_duke, pkg_emperor (prices in Console; server catalog in server.ts PLAY_PRODUCTS must match IDs).
3. Setup > API access: create/select a service account with "View financial data / manage orders" role, download its JSON key.
4. Railway > project wholesome-wholeness > RiadChat > Variables > New Variable:
   - GOOGLE_PLAY_PACKAGE_NAME = com.riadchat.app
   - GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = (paste the full JSON file content)
   - GOOGLE_PLAY_RTDN_SECRET = (pick a long random string; same value in the webhook config below)
   Press Add, then Deploy / Redeploy.
5. Play Console > Monetize > Monetization setup > Real-time developer notifications: endpoint https://riadchat-production.up.railway.app/api/payments/play/webhook with the same secret header x-webhook-secret.
6. Add yourself as a License tester, install the AAB build, buy gold_1m, check /api/health and your balance. Verify endpoint: POST /api/payments/play/verify (called by the TWA after Payment Request returns a purchase token). Opening the wallet/store also reconciles owned, unconsumed purchases.
## Server behavior
- GET /api/payments/play/products → {configured:false} until step 4 is done.
- TWA prerequisite: `features.playBilling.enabled=true` in `twa/twa-manifest.json`, Digital Asset Links working, and `Permissions-Policy: payment=(self)` from the server.
- POST /api/payments/play/verify → verifies token via Android Publisher API, credits gold/diamonds once (idempotent), consumes the product.
- POST /api/payments/play/webhook → RTDN fallback credits the same way. `GOOGLE_PLAY_RTDN_SECRET` is **required**: without it the webhook fails closed (503) and credits nobody; canceled/refunded notifications claw back the credited gold/diamonds.
- Legacy /api/wallet/recharge + /api/store/purchase now return 402 for non-owners (owner ID 900 keeps a test path).
