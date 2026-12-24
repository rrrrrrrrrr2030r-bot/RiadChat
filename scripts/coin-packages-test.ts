// Coin packages above the competitor (owner-approved 2026-12-25):
// every Marah package gives more coins than the competitor package
// at the same USD price, consistently across the wallet catalog,
// the Play catalog, the client fallback and the store docs. Legacy
// Play IDs stay verifiable at their original amount, and the saved
// legacy wallet defaults migrate without touching owner-customized
// packages or any balance.
// Run: bun x tsx scripts/coin-packages-test.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_RECHARGE_SETTINGS, ensureRechargeSettings } from '../server/economy.ts';
import {
  CURRENT_PLAY_PRODUCTS,
  PLAY_PRODUCTS,
  creditPlayProduct,
  findPlayProduct,
} from '../server/playBilling.ts';
import type { UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

// Competitor packages from the owner's screenshots (internal only;
// the brand name never appears in the public UI).
const COMPETITOR = [
  { usd: 0.99, gold: 5_000_000 },
  { usd: 4.99, gold: 25_000_000 },
  { usd: 9.99, gold: 50_000_000 },
  { usd: 19.99, gold: 100_000_000 },
  { usd: 49.99, gold: 250_000_000 },
  { usd: 99.99, gold: 500_000_000 },
  { usd: 199.99, gold: 1_000_000_000 },
];
const APPROVED = [
  { usd: 0.99, gold: 6_000_000 },
  { usd: 4.99, gold: 30_000_000 },
  { usd: 9.99, gold: 65_000_000 },
  { usd: 19.99, gold: 140_000_000 },
  { usd: 49.99, gold: 380_000_000 },
  { usd: 99.99, gold: 800_000_000 },
  { usd: 199.99, gold: 1_700_000_000 },
];

console.log('wallet catalog');
check('seven approved packages, exact amounts and prices',
  DEFAULT_RECHARGE_SETTINGS.packages.length === 7
  && APPROVED.every((a, i) => {
    const p = DEFAULT_RECHARGE_SETTINGS.packages[i];
    return p.gold === a.gold && p.usd === a.usd && p.active === true;
  }));
check('every wallet package beats the competitor at the same price',
  COMPETITOR.every((c, i) => DEFAULT_RECHARGE_SETTINGS.packages[i].usd === c.usd
    && DEFAULT_RECHARGE_SETTINGS.packages[i].gold > c.gold));
const seedData = read('src/data/seedData.ts');
check('client fallback mirrors the server catalog',
  DEFAULT_RECHARGE_SETTINGS.packages.every((p) =>
    seedData.includes(`{ id: '${p.id}', gold: ${p.gold.toLocaleString('en-US').replace(/,/g, '_')}, usd: '${p.usd.toFixed(2)}' }`)));

console.log('legacy wallet migration');
const legacyState = {
  rechargeSettings: {
    diamondExchangeRate: 15_000,
    packages: [
      { id: 'wp-1', gold: 1_000_000, usd: 0.99, active: true },
      { id: 'wp-5', gold: 5_000_000, usd: 4.99, active: true },
      { id: 'wp-10', gold: 10_000_000, usd: 9.99, active: true },
      { id: 'wp-25', gold: 25_000_000, usd: 24.99, active: true },
      { id: 'wp-50', gold: 50_000_000, usd: 49.99, active: true },
      { id: 'wp-100', gold: 100_000_000, usd: 99.99, active: true },
    ],
    agents: [{ id: 'a1', name: 'منفذ', country: 'SA', contact: 'x', active: true }],
    rechargeUrl: 'https://pay.example/x',
  },
};
const migrated = ensureRechargeSettings(legacyState as never);
check('saved legacy defaults migrate to the approved packages',
  migrated.packages.length === 7 && migrated.packages[0].gold === 6_000_000
  && migrated.packages[6].gold === 1_700_000_000);
check('migration keeps agents and recharge URL untouched',
  migrated.agents.length === 1 && migrated.rechargeUrl === 'https://pay.example/x');
const customState = {
  rechargeSettings: {
    diamondExchangeRate: 9000,
    packages: [{ id: 'mine', gold: 123, usd: 1, active: true }],
    agents: [],
    rechargeUrl: '',
  },
};
const custom = ensureRechargeSettings(customState as never);
check('owner-customized packages are never overwritten',
  custom.packages.length === 1 && custom.packages[0].id === 'mine'
  && custom.diamondExchangeRate === 9000);

console.log('play catalog');
const currentCoins = CURRENT_PLAY_PRODUCTS.filter((p) => p.id.startsWith('gold_'));
check('current Play coin products are the seven approved packages',
  currentCoins.length === 7
  && APPROVED.every((a, i) => currentCoins[i].gold === a.gold && currentCoins[i].priceUsd === a.usd));
check('every current Play package beats the competitor at the same price',
  COMPETITOR.every((c, i) => currentCoins[i].priceUsd === c.usd && currentCoins[i].gold > c.gold));
check('luxury packages remain current; legacy IDs are not offered',
  CURRENT_PLAY_PRODUCTS.length === 10
  && CURRENT_PLAY_PRODUCTS.every((p) => p.catalog === 'current')
  && !CURRENT_PLAY_PRODUCTS.some((p) => (p.id as string) === 'gold_1m'));
check('all product IDs unique, legacy still findable at original amount',
  new Set(PLAY_PRODUCTS.map((p) => p.id)).size === PLAY_PRODUCTS.length
  && findPlayProduct('gold_1m')?.gold === 1_000_000
  && findPlayProduct('gold_100m')?.gold === 100_000_000);

console.log('credit + idempotency');
const mkUser = (id: string): UserAccount =>
  ({ id, gold: 0, diamonds: 0, ownedEntries: [], title: '' } as unknown as UserAccount);
const deps = { awardSvipPoints: () => undefined, now: () => 1766700000000 };
const state = { users: [mkUser('u1')], playOrders: [] as never[] };
const product = findPlayProduct('gold_6m')!;
const first = creditPlayProduct(state as never, 'u1', product, 'tok-new', deps);
const retry = creditPlayProduct(state as never, 'u1', product, 'tok-new', deps);
check('new package credits 6,000,000 exactly once on retry',
  first.ok && retry.ok && retry.already === true && state.users[0].gold === 6_000_000);
const legacyState2 = { users: [mkUser('u2')], playOrders: [] as never[] };
creditPlayProduct(legacyState2 as never, 'u2', findPlayProduct('gold_1m')!, 'tok-old', deps);
check('legacy receipt credits its original 1,000,000, never retroactively more',
  legacyState2.users[0].gold === 1_000_000);

console.log('surfaces');
const wallet = read('src/components/WalletView.tsx');
check('wallet maps every package to its new Play product',
  ['wp-6m', 'wp-30m', 'wp-65m', 'wp-140m', 'wp-380m', 'wp-800m', 'wp-1700m']
    .every((id) => wallet.includes(`'${id}': 'gold_${id.slice(3)}'`)));
check('wallet says more than the competitor, no brand, no free coins',
  wallet.includes('أكثر من المنافس') && !/AYO/i.test(wallet)
  && wallet.includes('لا توجد عملات مجانية'));
const productsDoc = read('store-listing/PRODUCTS.md');
check('store docs list the new IDs and prices',
  ['gold_6m', 'gold_30m', 'gold_65m', 'gold_140m', 'gold_380m', 'gold_800m', 'gold_1700m']
    .every((id) => productsDoc.includes(`\`${id}\``))
  && productsDoc.includes('1,700,000,000'));
const server = read('server.ts');
check('public products endpoint serves current catalog only',
  server.includes('products: CURRENT_PLAY_PRODUCTS'));

console.log(`\ncoin-packages: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
