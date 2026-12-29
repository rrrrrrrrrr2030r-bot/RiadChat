// Run: npx tsx scripts/marah-games-tidy-test.ts
import fs from 'fs';
let passed = 0, failed = 0;
const check = (n: string, c: boolean) => { if (c) { passed++; console.log('ok', n); } else { failed++; console.log('FAIL', n); } };
const games = fs.readFileSync('src/components/GamesView.tsx', 'utf8');
check('title two games only', games.includes('الألعاب: الفواكه والعجلة فقط'));
check('balance + paid recharge wallet strip on top', games.includes('المحفظة والشحن بالدفع') && games.includes('فوزك اليوم'));
check('live round label from server view', games.includes('roundLabel') && games.includes('/api/coin-games/${game}'));
check('fruit entry card exact chips', games.includes('فواكه الحظ') && games.includes('رقائق 10K حتى 100M'));
check('wheel entry card violet not blue scatter', games.includes('عجلة المائدة') && !games.includes('#0284C7') && !games.includes('sky-'));
check('how to play three steps', games.includes('كيف تلعب؟') && games.includes('راهن على رمز قبل إغلاق الجولة'));
check('real daily winners ranking, not wealth', games.includes('فائزو اليوم في اللعبتين') && !games.includes('متصدرو الثروة'));
check('real my history section', games.includes('سجلّي الأخير') && games.includes('myHistory'));
check('dark violet gold body, no white body', games.includes('from-[#1E1148]') && !games.includes('from-[#FFFFFF]'));
check('no free coin promise, no other games', !games.includes('عملات مجانية') && !/لودو|كيرم|دومينو/.test(games));
check('coin games panel untouched entry', games.includes('CoinGamesPanelLazy') && games.includes("openGame('fruit')") && games.includes("openGame('wheel')"));
console.log(`\nmarah-games-tidy: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
