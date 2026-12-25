// Complete "Me" hub (owner order 2026-12-25: build Marah as a
// complete, comprehensive app). Every hub tile must open a real
// function: wallet, VIP club, invitation center, real game history
// (fruit+wheel only), favorite (followed) rooms with quick entry,
// tasks, store, items and medals derived from real account data.
// No dead buttons, no fake data, no free-coin promises.
// Run: bun x tsx scripts/marah-complete-hub-test.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

const profile = read('src/components/ProfileView.tsx');

console.log('hub tiles');
for (const label of ['المحفظة', 'نادي VIP', 'مركز الدعوات', 'سجل الألعاب', 'المفضلة', 'المهام', 'المتجر', 'العناصر', 'الميداليات']) {
  check(`tile present: ${label}`, profile.includes(`label: '${label}`) || profile.includes(`label: \`${label}`));
}
check('wallet tile opens real wallet', profile.includes("openWallet('gold')"));
check('VIP tile opens SVIP view', profile.includes('setSvipOpen(true)'));
check('invitations tile opens invite center', profile.includes('setInviteModalOpen(true)'));
check('store tile opens store tab', profile.includes("label: 'المتجر', action: () => setActiveTab('store')"));
check('items tile opens owned-items modal (not store duplicate)', profile.includes("setModal('items')"));
check('items modal lists real ownedEntries with equip', profile.includes('currentUser.ownedEntries.map') && profile.includes('setActiveEntry(entry)'));
check('honest empty state for items', profile.includes('لا عناصر بعد'));

console.log('game history (real, two games only)');
check('history fetches fruit and wheel views', profile.includes("['fruit', 'wheel']") && profile.includes('/api/coin-games/${game}'));
check('history renders real myHistory rows', profile.includes('myHistory'));
check('no deleted games in hub', !/لودو|كيرم|دومينو|بلوت/.test(profile.split('مركز أنا')[1]?.split('Slice 58')[0] || ''));

console.log('favorites (followed rooms, real)');
check('favorites derive from followedRoomIds', profile.includes('followedRoomIds.includes(room.id)'));
check('favorite room quick entry', profile.includes('setActiveRoomId(room.id)'));
check('favorite room removal toggles follow', profile.includes('toggleFollowRoom(room.id)'));
check('honest empty state for favorites', profile.includes('لا غرف مفضلة بعد'));

console.log('medals (real account data)');
check('medals use level/svip/referrals/followers',
  profile.includes('currentUser.level >= 10')
  && profile.includes('currentUser.svip >= 6')
  && profile.includes('referralCount')
  && profile.includes('currentUser.followers >= 100'));
check('no free-coin promise in hub', !profile.split('مركز أنا')[1]?.split('Slice 58')[0]?.includes('مجاني'));

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
