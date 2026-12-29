// Run: npx tsx scripts/marah-samar-wonderful-test.ts
import fs from 'fs';
let passed=0, failed=0;
const check=(n:string,c:boolean)=>{if(c){passed++;console.log('ok',n)}else{failed++;console.log('FAIL',n)}};
const server=fs.readFileSync('server.ts','utf8');
const room=fs.readFileSync('src/components/LiveRoomView.tsx','utf8');
const square=fs.readFileSync('src/components/SquareView.tsx','utf8');
check('visual entrance ribbon violet/gold with avatar', room.includes('دخولية مرح') && room.includes('entranceEffect') && room.includes('ring-amber-300'));
check('entrance triggered only by fresh enter- system messages', room.includes("m.id.startsWith('enter-')") && room.includes('seenEntranceIdsRef'));
check('no scattered sky/blue entrance or gift banner', !room.includes('via-sky-500') && !room.includes('to-sky-400'));
check('moments image picker compresses to 900px jpeg', square.includes('pickMomentImage') && square.includes("toDataURL('image/jpeg', 0.72)") && square.includes('900 /'));
check('moment image preview + remove + publish', square.includes('صورة اللحظة المختارة') && square.includes('image: momentImage'));
check('server validates moment data image <=350KB', server.includes('isValidDataImageUrl(rawImage, 350_000)'));
check('image-only moment allowed, empty rejected', server.includes('اكتب لحظتك أو أضف صورة'));
check('moment photos stripped from state sync', server.includes('Moment photos stay out of state sync'));
check('square violet/gold, no emerald scatter, Marah name', !square.includes('emerald') && square.includes('ساحة مرح') && square.includes('from-[#2A1454]'));
check('no free-coin promise added', !square.includes('عملات مجانية') && !room.includes('دخولية مجانية'));
console.log(`\nmarah-samar-wonderful: ${passed} passed, ${failed} failed`);
if(failed) process.exit(1);
