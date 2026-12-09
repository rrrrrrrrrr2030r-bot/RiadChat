# Google Play Release — Riad Chat (com.riadchat.app)
Status: PWA live at https://riadchat-production.up.railway.app (health: /api/health dbMode postgres).
## Package identity
- packageId: com.riadchat.app (store bundle v2.4.0 code 24 — bump versionCode on every AAB)
- Icons: public/pwa-512x512.png (512), public/pwa-192x192.png, public/pwa-maskable-512x512.png, public/apple-touch-icon.png (180). Play needs 512x512 PNG.
- Screenshots: capture from the live Railway URL on a phone (rooms, games, square).
- Privacy policy URL (required): https://riadchat-production.up.railway.app/privacy.html
- Store listing (original Arabic, no Farah assets): store-listing/ar/full.txt + short.txt
## Build AAB from PWA (TWA)
1. npm run build
2. Use PWA Builder (pwabuilder.com) or Bubblewrap with the live manifest URL, package com.riadchat.app, generate signed AAB. Keep the keystore safe — losing it loses the package identity.
3. Upload AAB to Play Console > Production, fill listing, content rating, data safety (uses email/display name, payments via Play Billing), target API per Play policy.
4. Test on internal track with license testers before production.
Do NOT copy any Farah/LiteStarGroup logo, icon, screenshot or marketing text. All art/text here is original Riad Chat.
