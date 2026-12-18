import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`ok - ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL - ${name}${detail ? ` (${detail})` : ''}`);
  }
}

function read(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function exists(relativePath: string): boolean {
  return fs.existsSync(path.join(root, relativePath));
}

function pngSize(relativePath: string): { width: number; height: number } {
  const buffer = fs.readFileSync(path.join(root, relativePath));
  const signature = buffer.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') throw new Error(`${relativePath} is not PNG`);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const pkg = JSON.parse(read('package.json')) as {
  name: string;
  version: string;
  dependencies: Record<string, string>;
  scripts: Record<string, string>;
};
const twa = JSON.parse(read('twa/twa-manifest.json')) as Record<string, unknown> & {
  features?: { playBilling?: { enabled?: boolean } };
  signingKey?: { path?: string; alias?: string };
};
const viteConfig = read('vite.config.ts');
const indexHtml = read('index.html');
const playBilling = read('src/lib/playBilling.ts');
const server = read('server.ts');
const seedData = read('src/data/seedData.ts');
const assetLinks = JSON.parse(read('public/.well-known/assetlinks.json')) as Array<{
  target?: { package_name?: string; sha256_cert_fingerprints?: string[] };
}>;

check('package identity/version aligned', pkg.name === 'riadchat' && pkg.version === '2.5.0');
check('unused GenAI dependency removed', !('@google/genai' in pkg.dependencies));
check(
  'release scripts present',
  Boolean(pkg.scripts['release:check'] && pkg.scripts['twa:build'] && pkg.scripts['twa:doctor'])
);
check('TWA package id is final', twa.packageId === 'com.riadchat.app');
check('TWA host is Railway production', twa.host === 'riadchat-production.up.railway.app');
check('TWA version aligned', twa.appVersion === '2.5.0' && twa.appVersionCode === 25);
check('TWA Play Billing enabled', twa.features?.playBilling?.enabled === true);
check(
  'signing key stays outside repo',
  twa.signingKey?.path === '../riadchat-upload.keystore' && twa.signingKey?.alias === 'upload'
);
check('assetlinks package matches TWA', assetLinks[0]?.target?.package_name === 'com.riadchat.app');
check(
  'assetlinks placeholder is explicit until Play signing exists',
  assetLinks[0]?.target?.sha256_cert_fingerprints?.[0]?.includes('REPLACE_WITH_SHA256') === true
);

for (const [file, size] of [
  ['public/pwa-192x192.png', 192],
  ['public/pwa-512x512.png', 512],
  ['public/pwa-maskable-512x512.png', 512],
] as const) {
  const actual = pngSize(file);
  check(`${file} is ${size}x${size}`, actual.width === size && actual.height === size);
}

check('manifest is entertainment-positioned', viteConfig.includes('غرف صوتية ترفيهية مباشرة'));
check('manifest has no agencies positioning', !viteConfig.includes('الوكالات المعتمدة'));
check('index has no agencies positioning', !indexHtml.includes('الوكالات'));
check('manifest shortcuts use supported tabs', viteConfig.includes("url: '/?tab=games'"));
// Slice 23 tightened this: boot shell only, lazy chunks runtime-cached.
check('service worker precaches shell only',
  viteConfig.includes("'assets/index-*.js'")
  && viteConfig.includes("'assets/vendor-*.js'")
  && !viteConfig.includes("'assets/*.js'")
  && viteConfig.includes("cacheName: 'riadchat-lazy-chunks'"));
check('service worker does not precache photos', !viteConfig.includes("'**/*.{js,css,html,ico,png,jpg"));
check('service worker runtime-caches images', viteConfig.includes("cacheName: 'riadchat-images'"));
check('Digital Goods API implemented', playBilling.includes('getDigitalGoodsService'));
check('Payment Request Play provider implemented', playBilling.includes('https://play.google.com/billing'));
check('purchase reconciliation implemented', playBilling.includes('listPurchases()'));
check('payment permission allows self for TWA billing', server.includes('payment=(self)'));
check(
  'store package ids match Play products',
  ['pkg_knight', 'pkg_duke', 'pkg_emperor'].every((id) => seedData.includes(`id: '${id}'`))
);
check('unbuyable legend package removed', !seedData.includes('pkg-legend'));

for (const removed of [
  'src/components/FortuneGamesGrid.tsx',
  'src/components/FortuneGamesModal.tsx',
  'src/components/RoyalDragonOverlay.tsx',
  'server/socialDiscovery.ts',
  'public/assets/aistudio',
  '_archive',
  'dev-dist',
  'pnpm-lock.yaml',
]) {
  check(`dead/demo path removed: ${removed}`, !exists(removed));
}

if (exists('dist/manifest.webmanifest') && exists('dist/sw.js')) {
  const manifest = JSON.parse(read('dist/manifest.webmanifest')) as {
    name?: string;
    icons?: unknown[];
    shortcuts?: unknown[];
  };
  const sw = read('dist/sw.js');
  check('built manifest name is entertainment-positioned', manifest.name?.includes('هدايا') === true);
  check('built manifest has icons and shortcuts', (manifest.icons?.length || 0) >= 3 && (manifest.shortcuts?.length || 0) === 3);
  check('built service worker has image runtime cache', sw.includes('riadchat-images'));
  check('built service worker does not precache Farah screenshots', !sw.includes('Screenshot_________________Farah'));
} else {
  console.log('skip - dist checks (run bun run build first)');
}

console.log(`\nslice7 release check: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
