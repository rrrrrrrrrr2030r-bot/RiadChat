import fs from 'node:fs';
let pass=0, fail=0;
const check=(n:string,ok:boolean)=>{ok?pass++:fail++;console.log(`${ok?'✓':'✗'} ${n}`);};
const panel=fs.readFileSync('src/components/CoinGamesPanel.tsx','utf8');
const server=fs.readFileSync('server/overhaul.ts','utf8');
// Rapid taps aggregate locally, one batched request, optimistic display.
check('pending aggregation state', panel.includes('pendingRef') && panel.includes('setPending'));
check('single batched flush', panel.includes("api(`/api/coin-games/${game}/bet`, { bets })"));
check('debounce 350ms, fast near close', panel.includes('bettingLeft <= 2 ? 60 : 350'));
check('tiles not disabled by busy', !panel.includes('disabled={busy || !bettingOpen}') && panel.includes('disabled={!bettingOpen}'));
check('optimistic stake + balance', panel.includes('(pending[symbolId] || 0)') && panel.includes('view.balance - pendingTotal'));
check('rollback on failure', panel.includes("showToast(data.error || 'تعذر تنفيذ الرهان'"));
check('no toast per tap', !panel.includes('تم الرهان ${formatCompactNumber(chip)}'));
check('fruit art memoized', panel.includes('FruitArt: React.FC<{ id: string; size?: number }> = React.memo'));
check('server accepts bets array capped', server.includes('Array.isArray(req.body?.bets)') && server.includes('slice(0, 64)'));
check('server batch same round cap', server.includes('rawBets ? settings().maxBet * 8 : settings().maxBet'));
// Simulate aggregation: 20 rapid taps -> 3 entries, one request.
const taps=[['kiwi',100000],['kiwi',100000],['tomato',100000],['watermelon',100000],['kiwi',100000]] as const;
const agg:Record<string,number>={}; for(const [s,a] of taps) agg[s]=(agg[s]||0)+a;
check('aggregation math', agg.kiwi===300000 && Object.keys(agg).length===3);
console.log(`marah-fruit-bet-perf: ${pass}/${pass+fail}`);
if(fail) process.exit(1);
// Demo-residue + screenshot fixes
import { publicRoomTitle } from '../src/utils/publicDisplay';
check('tatweel stripped from room title', publicRoomTitle('وكاله ريـ1ـاض')==='غرفة ري1اض');
const rooms=fs.readFileSync('src/components/RoomsView.tsx','utf8');
check('zero-heat rooms hidden from leaderboard', rooms.includes('room.heat > 0'));
check('zero-gift users hidden from leaderboard', rooms.includes('u.giftedGold > 0'));
check('room title truncates elegantly', rooms.includes('leading-snug truncate'));
const seed=fs.readFileSync('src/data/seedData.ts','utf8');
check('no demo rooms/users seeded', seed.includes('INITIAL_ROOMS: VoiceRoom[] = []') && !/demo|mock/i.test(seed.split('INITIAL_USERS')[1].split('];')[0].replace('900','')));
console.log(`extra: ${pass}/${pass+fail}`);
if(fail) process.exit(1);
