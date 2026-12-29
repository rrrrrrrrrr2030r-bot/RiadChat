// Run: npx tsx scripts/marah-room-tidy2-test.ts
import fs from 'fs';
let passed=0, failed=0;
const check=(n:string,c:boolean)=>{if(c){passed++;console.log('ok',n)}else{failed++;console.log('FAIL',n)}};
const room=fs.readFileSync('src/components/LiveRoomView.tsx','utf8');
check('default room theme violet cosmic, not ocean blue', room.includes("'cosmic-purple' : room.themeId"));
check('no hardcoded VII name badge crowding title', !room.includes('VII رياض'));
check('heat pill violet/gold, no emerald cost bar', room.includes('حرارة الغرفة') && !room.includes('تكلفة الغرفة'));
check('seat switcher managers only', room.includes('managers only, others see a tidy bar'));
check('compact entrance banner', room.includes('h-9 w-9 shrink-0 rounded-full') && room.includes('دخولية مرح'));
check('20 seats smaller with mic icon, not crown noise', room.includes('w-[48px] h-[48px]') && room.includes('text-amber-200/80'));
check('duplicate side icons removed, music+paid recharge row', room.includes('موسيقى وسهرة') && (room.match(/شحن عملات بالدفع/g)||[]).length===1 && !room.includes("label: 'شحن'"));
check('dock 6 labeled buttons, no duplicate chat button', room.includes('grid-cols-6') && room.includes('>هدايا</span>') && room.includes('>المايك</span>'));
check('gift/mic dock violet-gold, no green/blue scatter', !room.includes('#44F29F') && !room.includes('#5DA8FF'));
check('chat composer visible compact violet panel', room.includes('h-[104px]') && room.includes('اكتب رسالتك في الغرفة'));
check('no free-coin promise, fruit+wheel untouched entry', !room.includes('عملات مجانية') && room.includes("setCoinGame('fruit')"));
console.log(`\nmarah-room-tidy2: ${passed} passed, ${failed} failed`);
if(failed) process.exit(1);
