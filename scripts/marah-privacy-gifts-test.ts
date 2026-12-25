// Privacy + gift-abuse + honest-login slice (2026-12-25).
// - Strangers never receive another user's diamonds / referral
//   earnings / referral code / referrer / auth provider; anonymous
//   viewers receive no gold either (no balance scraping).
// - Signed-in strangers still see gold (honor wall ranks by it);
//   self and owner always see the full record.
// - Both gift paths are rate-limited per sender and require the
//   single recipient to be seated, the room owner, or the sender.
// - health advertises emailCode only when the public gate is on
//   with a delivery provider, and the login screen hides the
//   email-code button until then (no dead button).
// Run: bun x tsx scripts/marah-privacy-gifts-test.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sanitizeUserForClient } from '../server/userIdentity.ts';
import type { UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
}

const rich = {
  id: '1001', name: 'غني', gold: 9_000_000, diamonds: 4321,
  referralCode: 'REFX', referredBy: '900', referralCount: 3,
  referralRewardsGold: 777_000, authProvider: 'email',
  email: 'a@x.test', level: 9,
} as unknown as UserAccount;

const stranger = sanitizeUserForClient(structuredClone(rich), '1002', '900') as unknown as Record<string, unknown>;
check('stranger: diamonds zeroed', stranger.diamonds === 0);
check('stranger: referral earnings zeroed', stranger.referralRewardsGold === 0);
check('stranger: referral code/referrer/provider dropped',
  !('referralCode' in stranger) && !('referredBy' in stranger) && !('authProvider' in stranger));
check('stranger (signed in): gold kept for honor-wall ranking', stranger.gold === 9_000_000);
check('stranger: email still dropped', !('email' in stranger));

const anon = sanitizeUserForClient(structuredClone(rich), null, '900') as unknown as Record<string, unknown>;
check('anonymous: gold zeroed (no scraping without account)', anon.gold === 0 && anon.diamonds === 0);

const self = sanitizeUserForClient(structuredClone(rich), '1001', '900') as unknown as Record<string, unknown>;
check('self: full balances kept', self.gold === 9_000_000 && self.diamonds === 4321 && self.referralCode === 'REFX');
const owner = sanitizeUserForClient(structuredClone(rich), '900', '900') as unknown as Record<string, unknown>;
check('owner: full record kept', owner.gold === 9_000_000 && owner.diamonds === 4321 && owner.email === 'a@x.test');
check('input record not mutated', (rich as unknown as Record<string, unknown>).diamonds === 4321);

const server = read('server.ts');
const overhaul = read('server/overhaul.ts');
const auth = read('src/components/AuthScreen.tsx');
check('cached public variant uses signed-in sentinel, not anonymous',
  server.includes("sanitizeUserForClient(u, '__public__')"));
check('health emailCode honest (public gate + provider)',
  server.includes('emailCode: EMAIL_OTP_PUBLIC && isEmailDeliveryConfigured()'));
check('login screen hides email-code button while gate closed',
  (auth.match(/\{emailOtpPublic && \(/g) || []).length >= 2);
check('gift-send rate-limited per sender',
  overhaul.includes("app.post('/api/rooms/:id/gift-send', deps.requireAuth, giftRateLimiter")
  && overhaul.includes('maxRequests: 30'));
check('legacy gift rate-limited per sender',
  server.includes("app.post('/api/rooms/:id/gift', requireAuth, giftRateLimiter"));
check('gift-send requires recipient present (seated/owner/self)',
  overhaul.includes("code: 'RECIPIENT_NOT_IN_ROOM'") && overhaul.includes('room.seats.some'));
check('legacy gift requires recipient present (seated/owner)',
  server.includes("code: 'RECIPIENT_NOT_IN_ROOM'") && server.includes('room.seats.some'));
check('self-gifting still allowed in gift-send', overhaul.includes('target.id !== me.id'));

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
