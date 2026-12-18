// Marah approved icon: embedded WebP in public/icon.svg (text-pushable).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
let passed = 0;
let failed = 0;
function check(name: string, ok: boolean) {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
}

const svg = fs.readFileSync(path.join(root, 'public/icon.svg'), 'utf8');
check('icon.svg is an SVG titled مرح | Marah', svg.includes('<svg') && svg.includes('<title>مرح | Marah</title>'));
check('approved artwork embedded as WebP data URI', svg.includes('data:image/webp;base64,'));
check('icon.svg size reasonable for weak networks (<120KB)', Buffer.byteLength(svg) < 120_000);
check('icon.svg well-formed-ish (root closed, no bare &)',
  svg.trim().endsWith('</svg>') && !/&(?!amp;|lt;|gt;|quot;|#)/.test(svg));
const m = svg.match(/data:image\/webp;base64,([A-Za-z0-9+/=\s]+)/);
const raw = m ? Buffer.from(m[1].replace(/\s+/g, ''), 'base64') : Buffer.alloc(0);
check('embedded payload is a real WebP (RIFF/WEBP header)',
  raw.length > 10_000 && raw.subarray(0, 4).toString() === 'RIFF' && raw.subarray(8, 12).toString() === 'WEBP');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
check('favicon points at /icon.svg', indexHtml.includes('rel="icon" type="image/svg+xml" href="/icon.svg"'));
const vite = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
check('manifest lists /icon.svg first and precaches it',
  vite.includes("src: '/icon.svg'") && vite.includes("'icon.svg',"));
const seed = fs.readFileSync(path.join(root, 'src/data/seedData.ts'), 'utf8');
check('APP_ICON_PATH is /icon.svg (login/header/profile)', seed.includes("APP_ICON_PATH = '/icon.svg'"));
const gen = fs.readFileSync(path.join(root, 'scripts/generate-icons.py'), 'utf8');
check('generate-icons.py extracts embedded WebP for PNG/store icons',
  gen.includes('data:image/webp;base64,') && gen.includes('store-listing/graphics/icon-512.png'));

console.log(`\nmarah-icon-test: ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
