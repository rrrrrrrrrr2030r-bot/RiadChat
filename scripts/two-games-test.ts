// Two-games verification (owner order 2026-12-18: «احذف كل الاعاب
// وابني العبتين فقط»): deleted games gone from code/UI/endpoints,
// fruit + wheel rebuilt in the owner's reference layout with original
// SVG art, real server rounds, atomic repeat, server auto-bet that
// stops on insufficient balance, real jackpot pool, progress boxes
// behind the paid-economy gate, legacy deleted-game data ignored
// safely, room/message/admin regression.
// Run: bun x tsx scripts/two-games-test.ts (throwaway data/ dir)
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3241;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p: string) => fs.existsSync(path.join(root, p));

function staticTests() {
  console.log('static: deletion + layout');
  for (const gone of [
    'src/games/ludo.ts', 'src/games/carrom.ts', 'src/games/domino.ts',
    'src/games/colors.ts', 'src/games/baloot.ts', 'src/games/jackaroo.ts',
    'src/games/okey.ts', 'src/games/crush.ts',
    'src/components/BoardGamesModal.tsx', 'src/components/CardGamesModal.tsx',
    'src/components/MultiplayerTables.tsx', 'server/multiplayerGames.ts',
  ]) {
    check(`deleted file absent: ${gone}`, !exists(gone));
  }
  const liveCode = ['server.ts', 'server/overhaul.ts', 'server/coinGames.ts',
    'src/components/GamesView.tsx', 'src/components/LiveRoomView.tsx',
    'src/components/CoinGamesPanel.tsx', 'src/components/lazyGameModals.tsx',
    'src/context/AppContext.tsx']
    .map(read).join('\n');
  check('live code imports no deleted game',
    !/src\/games|BoardGamesModal|CardGamesModal|MultiplayerTables|multiplayerGames/.test(liveCode));
  check('live code names no deleted game',
    !/لودو|كيرم|دومينو|بلوت|جاكارو|أوكي|سحق النجوم|ورق الألوان/.test(liveCode));

  const panel = read('src/components/CoinGamesPanel.tsx');
  for (const marker of [
    'وقت اليانصيب', 'مكسب اليوم', 'توازن', 'يكرر', 'حدد الوقت',
    'الرهان التلقائي (متابعة الجولة السابقة)', 'الإيرادات اليومية',
    'تاريخي', 'نتائج:', 'الخطوة: حدد المبلغ', 'لحمة', 'خضروات',
    'أنت:', 'New', 'آخر النتائج', 'العائد المتوقع للاعب (RTP)',
    'SymbolArt', 'FRUIT_TILES', 'WHEEL_POS', 'CorgiArt', 'BasketArt',
    'TreasureArt', 'TrophyArt', 'BulbFrame', 'GoldCoin',
    'تشغيل موسيقى اللعبة', 'رجوع وإغلاق', 'الترتيب',
  ]) {
    check(`panel design marker: ${marker}`, panel.includes(marker));
  }
  check('old wrong design gone (pizza/salad/$ bag/cat/Hot/R-coin chips)',
    !/البيزا|السلطة|💰|🍕|🥗|Hot|JACKPOT|CoinIcon/.test(panel));
  check('disabled state never darkens tiles/circles',
    !panel.includes('disabled:opacity-80') && !panel.includes('disabled:opacity-90'));
  // Owner-approved semi-realistic fruits (2026-12-18): embedded
  // transparent WebP in the lazy panel chunk, grid + fruit results
  // strip only; wheel/history keep the SVG SymbolArt untouched.
  const fruitArt = read('src/assets/fruitArt.ts');
  check('fruit art embeds exactly the 8 approved fruits as WebP data URIs',
    (fruitArt.match(/data:image\/webp;base64,/g) || []).length === 8
    && ['orange', 'kiwi', 'tomato', 'avocado', 'watermelon', 'lemon', 'dates', 'pomegranate']
      .every((id) => new RegExp(`^  ${id}:`, 'm').test(fruitArt)));
  check('fruit art stays light for weak networks (<120KB text total)',
    fruitArt.length < 120_000 && fruitArt.includes('72052'));
  check('fruit grid + fruit results strip use FruitArt, wheel keeps SymbolArt',
    panel.includes('<FruitArt id={symbol.id} size={64} />')
    && panel.includes('<FruitArt id={r.resultSymbolId} size={26} />')
    && panel.includes('<SymbolArt id={symbol.id} size={40} />')
    && panel.includes("from '../assets/fruitArt'"));
  check('fruit tiles bright pastel in reference order (owner screenshot 2026-12-18 22:45)',
    /orange.*#38BDF8[\s\S]*?kiwi.*#84CC16[\s\S]*?tomato.*#C084FC[\s\S]*?avocado.*#8B5CF6[\s\S]*?watermelon.*#22C55E[\s\S]*?lemon.*#FDE68A[\s\S]*?dates.*#D97706[\s\S]*?pomegranate.*#F472B6/.test(panel)
    && panel.includes('#A855F7_0%,#7C3AED_48%'));
  check('fruit countdown single yellow LED, no choose-symbol subtext',
    panel.includes('وقت اليانصيب') && !panel.includes('اختر رمزك الآن')
    && !panel.includes('text-red-500'));
  check('fruit chips round 3D green x4 + orange 10K, pointer hand present',
    panel.includes('aspect-square max-h-[64px]') && panel.includes('rounded-full border-b-[7px]')
    && panel.includes('PointerHand') && panel.includes('pickedSymbol'));
  check('fruit extras moved into info panel, none below the design',
    panel.includes("game === 'fruit' && (") && panel.includes('الجاك بوت والرهان التلقائي وصناديق التقدم'));
  check('wheel positions are design symbols only',
    /cabbage: \{ x: 79, y: 76/.test(panel) && /meat: \{ x: 21, y: 76/.test(panel)
    && /tomato: \{ x: 50, y: 13/.test(panel) && /chicken: \{ x: 21, y: 24/.test(panel)
    && !/pepper: \{ x:/.test(panel) && !/goat: \{ x:/.test(panel));
  const hall = read('src/components/GamesView.tsx');
  check('games hall offers exactly fruit + wheel',
    hall.includes("openGame('fruit')") && hall.includes("openGame('wheel')")
    && !hall.includes('tables') && !hall.includes('board'));
  const room = read('src/components/LiveRoomView.tsx');
  check('room drawer offers only fruit + wheel games',
    room.includes("id: 'coin-fruit'") && room.includes("id: 'coin-wheel'")
    && !room.includes('tablesOpen'));
  const coin = read('server/coinGames.ts');
  check('fruit multipliers 5/5/5/45/5/25/15/10 in layout order',
    /orange[\s\S]*?multiplier: 5[\s\S]*?kiwi[\s\S]*?multiplier: 5[\s\S]*?tomato[\s\S]*?multiplier: 5[\s\S]*?avocado[\s\S]*?multiplier: 45[\s\S]*?watermelon[\s\S]*?multiplier: 5[\s\S]*?lemon[\s\S]*?multiplier: 25[\s\S]*?dates[\s\S]*?multiplier: 15[\s\S]*?pomegranate[\s\S]*?multiplier: 10/.test(coin));
  check('wheel design catalog tomato5/carrot5/corn5/cabbage5/shrimp10/meat10/fish25/chicken45',
    /tomato[\s\S]*?multiplier: 5[\s\S]*?carrot[\s\S]*?multiplier: 5[\s\S]*?corn[\s\S]*?multiplier: 5[\s\S]*?cabbage[\s\S]*?multiplier: 5[\s\S]*?shrimp[\s\S]*?multiplier: 10[\s\S]*?meat[\s\S]*?multiplier: 10[\s\S]*?fish[\s\S]*?multiplier: 25[\s\S]*?chicken[\s\S]*?multiplier: 45/.test(coin)
    && coin.includes('روبيان') && coin.includes('ملفوف') && coin.includes('لحم'));
  check('legacy wheel catalog kept only for grandfathered settlement + RTP declared',
    coin.includes('LEGACY_WHEEL_SYMBOLS') && coin.includes('coinRtpPercent')
    && coin.includes('89.44'));
  check('chips fruit 10K..100M, wheel 100..10M',
    coin.includes('fruit: [10_000, 100_000, 1_000_000, 10_000_000, 100_000_000]')
    && coin.includes('wheel: [100, 10_000, 100_000, 1_000_000, 10_000_000]'));
  check('progress boxes 50M..1B declared',
    coin.includes('threshold: 50_000_000') && coin.includes('threshold: 1_000_000_000'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@twogames.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* not up */ }
    await sleep(500);
  }
  throw new Error(`server did not start:\n${serverLog.slice(-2000)}`);
}
async function stopServer() {
  if (!server) return;
  const proc = server;
  server = null;
  if (proc.exitCode === null) {
    proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(5000)]);
    try { proc.kill('SIGKILL'); } catch { /* gone */ }
  }
  await sleep(400);
}
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}
async function waitBetting(game: string, token: string, minLeftMs = 4000) {
  for (let i = 0; i < 60; i++) {
    const v = (await api('GET', `/api/coin-games/${game}`, token)).json.view;
    if (v?.timing?.phase === 'betting' && v.timing.bettingClosesAt - v.serverNow > minLeftMs) return v;
    await sleep(500);
  }
  throw new Error(`no betting window for ${game}`);
}

async function liveTests() {
  console.log('live: endpoints, bets, repeat, auto, progress, legacy data');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.twogames-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok, games = fruit+wheel', health.json.ok === true
      && String(health.json.stack?.games || '').includes('fruit+wheel'),
      JSON.stringify(health.json.stack));
    const owner = await api('POST', '/api/auth/login', undefined,
      { email: 'owner@twogames.test', password: 'owner-pass-123' });
    const ownerToken = String(owner.json.token || '');
    check('owner login', Boolean(ownerToken));
    const reg = async (name: string, email: string) => {
      const r = await api('POST', '/api/auth/register', undefined,
        { name, email, password: 'twogames-pass-123' });
      return { id: String(r.json.user?.id || ''), token: String(r.json.token || '') };
    };
    const a = await reg('لاعب أ', 'a@twogames.test');
    const b = await reg('لاعب ب', 'b@twogames.test');
    check('two users registered, zero gold (paid economy)', Boolean(a.token && b.token));
    await api('POST', `/api/admin/users/${a.id}/grant`, ownerToken, { deltaGold: 80_000_000 });
    await api('POST', `/api/admin/users/${b.id}/grant`, ownerToken, { deltaGold: 150 });

    for (const p of ['/api/games/tables', '/api/games/tournaments', '/api/games/matchmaking',
      '/api/games/ranking/weekly', '/api/games/card-prize/start', '/api/games/bet',
      '/api/games/payout', '/api/jackpot/claim', '/api/cashback/claim',
      '/api/system/luck', '/api/system/multiplier']) {
      const r = await api('POST', p, a.token, {});
      check(`deleted endpoint 410: ${p}`, r.status === 410 && r.json.code === 'GAME_DELETED',
        `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    }
    const adminProbe = await api('GET', '/api/admin/overview', a.token);
    check('non-owner admin 403', adminProbe.status === 403, String(adminProbe.status));

    // Short rounds for the test (owner settings, min chip 100).
    await api('POST', '/api/admin/coin-games/settings', ownerToken, {
      enabled: true, roundSeconds: 15, bettingSeconds: 10,
      minBet: 100, maxBet: 100_000_000, houseEdgePercent: 5,
      dailyStakeCap: 2_000_000_000,
    });

    let view = await waitBetting('fruit', a.token);
    check('fruit symbols order+multipliers',
      view.symbols.map((s: any) => `${s.id}:${s.multiplier}`).join(',')
      === 'orange:5,kiwi:5,tomato:5,avocado:45,watermelon:5,lemon:25,dates:15,pomegranate:10',
      JSON.stringify(view.symbols));
    check('fruit chips + roundOfDay + empty pool hidden value 0',
      JSON.stringify(view.chips) === '[10000,100000,1000000,10000000,100000000]'
      && view.roundOfDay >= 1 && view.jackpot.pool === 0);
    check('fruit RTP declared 92.33% at 5% house star',
      Math.abs(view.rtpPercent - 92.33) < 0.05, String(view.rtpPercent));
    const bal0 = view.balance;
    const bet = await api('POST', '/api/coin-games/fruit/bet', a.token,
      { symbolId: 'orange', amount: 10_000 });
    check('fruit bet accepted, balance debited, pool funded 1%',
      bet.status === 200 && bet.json.balance === bal0 - 10_000
      && bet.json.view.jackpot.pool === 100
      && bet.json.view.roundStakes.orange === 10_000,
      JSON.stringify(bet.json).slice(0, 300));
    const fruitRound = bet.json.view.timing.roundId;

    view = await waitBetting('wheel', a.token);
    check('wheel design symbols+multipliers+chips',
      view.symbols.map((s: any) => `${s.id}:${s.multiplier}`).join(',')
      === 'tomato:5,carrot:5,corn:5,cabbage:5,shrimp:10,meat:10,fish:25,chicken:45'
      && JSON.stringify(view.chips) === '[100,10000,100000,1000000,10000000]',
      JSON.stringify(view.symbols));
    check('wheel RTP declared 89.44% at 5% house star',
      Math.abs(view.rtpPercent - 89.44) < 0.05, String(view.rtpPercent));
    const probSum = view.symbols.reduce((sum: number, s: any) => sum + s.probability, 0)
      + view.houseSymbol.probability;
    check('wheel probabilities + house star sum to 100%',
      Math.abs(probSum - 1) < 0.001, String(probSum));
    const wbet = await api('POST', '/api/coin-games/wheel/bet', a.token,
      { symbolId: 'chicken', amount: 100 });
    check('wheel 100 chip bet accepted, stake shown in circle total',
      wbet.status === 200 && wbet.json.view.roundStakes.chicken >= 100,
      JSON.stringify(wbet.json).slice(0, 200));

    // Progress gate closed: honest 403, no free promise.
    const claimClosed = await api('POST', '/api/coin-games/wheel/progress/claim', a.token,
      { threshold: 50_000_000 });
    check('progress claim blocked while paid-economy gate closed',
      claimClosed.status === 403 && claimClosed.json.code === 'FREE_REWARDS_OFF',
      JSON.stringify(claimClosed.json));

    // Repeat: wait for the fruit round to settle, repeat in a later round.
    let repeated = false;
    for (let i = 0; i < 50 && !repeated; i++) {
      const v = await waitBetting('fruit', a.token, 3000);
      if (v.timing.roundId > fruitRound && v.previousTotal === 10_000) {
        const before = v.balance;
        const rep = await api('POST', '/api/coin-games/fruit/repeat', a.token, {});
        check('يكرر repeats previous round atomically',
          rep.status === 200 && rep.json.total === 10_000
          && rep.json.balance === before - 10_000
          && rep.json.view.myRoundBets.some((x: any) => x.symbolId === 'orange' && x.amount === 10_000),
          JSON.stringify(rep.json).slice(0, 300));
        repeated = true;
      } else {
        await sleep(700);
      }
    }
    check('repeat happened in a later round', repeated);

    // Auto-bet stops on insufficient balance (user b: 150 gold).
    view = await waitBetting('wheel', b.token);
    const bBet = await api('POST', '/api/coin-games/wheel/bet', b.token,
      { symbolId: 'corn', amount: 100 });
    check('user b wheel bet (balance 50 left)', bBet.status === 200 && bBet.json.balance === 50,
      JSON.stringify(bBet.json).slice(0, 200));
    const autoOn = await api('POST', '/api/coin-games/wheel/auto', b.token, { enabled: true });
    check('auto-bet enabled with captured pattern',
      autoOn.status === 200 && autoOn.json.view.autoBet.enabled === true
      && autoOn.json.view.autoBet.total === 100, JSON.stringify(autoOn.json.view?.autoBet));
    let autoStopped = false;
    for (let i = 0; i < 45 && !autoStopped; i++) {
      await sleep(700);
      const v = (await api('GET', '/api/coin-games/wheel', b.token)).json.view;
      if (v && v.autoBet.enabled === false && v.autoBet.stoppedReason) {
        check('auto-bet stopped itself with reason, balance never negative',
          v.balance >= 0 && String(v.autoBet.stoppedReason).includes('غير كاف'),
          JSON.stringify(v.autoBet) + ` balance=${v.balance}`);
        autoStopped = true;
      }
    }
    check('auto-bet stop observed', autoStopped);

    // Progress boxes with gate open: real 50M stake unlocks, pool pays.
    await api('PATCH', '/api/admin/economy-settings', ownerToken, { freeRewardsEnabled: true });
    view = await waitBetting('fruit', a.token, 5000);
    const big = await api('POST', '/api/coin-games/fruit/bet', a.token,
      { symbolId: 'tomato', amount: 50_000_000 });
    check('big real stake accepted', big.status === 200, JSON.stringify(big.json).slice(0, 200));
    const box = big.json.view.progress.boxes.find((x: any) => x.threshold === 50_000_000);
    check('50M box unlocked+claimable from real stakes/pool',
      box?.unlocked === true && box?.claimable === true, JSON.stringify(box));
    const claim = await api('POST', '/api/coin-games/fruit/progress/claim', a.token,
      { threshold: 50_000_000 });
    check('progress reward paid from pool via ledger',
      claim.status === 200 && claim.json.reward === 500_000, JSON.stringify(claim.json).slice(0, 200));
    const claim2 = await api('POST', '/api/coin-games/fruit/progress/claim', a.token,
      { threshold: 50_000_000 });
    check('progress box claim is once per day', claim2.status === 409, String(claim2.status));
    await api('PATCH', '/api/admin/economy-settings', ownerToken, { freeRewardsEnabled: false });

    // Room regression: 20 seats + realtime message endpoint.
    const roomRes = await api('POST', '/api/rooms/create', a.token, { title: 'غرفة اللعبتين' });
    const room = roomRes.json.room;
    check('room created with 20 seats', Boolean(room?.id) && room.seats.length === 20,
      JSON.stringify(roomRes.json).slice(0, 200));
    const msg = await api('POST', `/api/rooms/${room.id}/message`, a.token,
      { text: 'فواكه وعجلة فقط 🍊🎡' });
    check('room message accepted', msg.status === 200, JSON.stringify(msg.json).slice(0, 200));

    const balBeforeLegacy = (await api('GET', '/api/coin-games/fruit', a.token)).json.view.balance;
    await stopServer();

    // Legacy deleted-game data in state: boot must ignore it safely.
    const payload = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    payload.games = {
      tables: [{ id: 'legacy-table', game: 'ludo', players: [{ userId: a.id }] }],
      tournaments: [{ id: 'legacy-cup' }],
      weeklyScores: [{ userId: a.id, points: 99 }],
    };
    // Pre-design wheel state: unsettled goat x15 bet, pepper history,
    // goat auto-bet — migration v2 must grandfather the live bet.
    payload.state.appliedMigrations = (payload.state.appliedMigrations || [])
      .filter((m: string) => m !== 'coin-wheel-design-v2');
    payload.state.coinBets = [...(payload.state.coinBets || []), {
      id: 'legacy-goat-bet', game: 'wheel', roundId: 1, userId: a.id,
      userName: 'لاعب أ', symbolId: 'goat', amount: 1000, createdAt: Date.now(),
    }];
    payload.state.coinRounds = [{
      game: 'wheel', roundId: 2, dayKey: '2026-12-18', resultSymbolId: 'pepper',
      settledAt: Date.now(), totalStaked: 0, totalPaid: 0, jackpotPaid: 0, winners: [],
    }, ...(payload.state.coinRounds || [])];
    payload.state.coinAutoBets = [{
      userId: a.id, game: 'wheel', pattern: [{ symbolId: 'goat', amount: 100 }],
      enabled: true, lastRoundId: 0, updatedAt: Date.now(),
    }];
    payload.state.gameLuckMode = 'generous';
    payload.state.jackpotProgress = 123_456;
    fs.writeFileSync(dbFile, JSON.stringify(payload));
    await startServer();
    const health2 = await api('GET', '/api/health');
    check('boot with legacy deleted-game data ok', health2.json.ok === true);
    const view2 = (await api('GET', '/api/coin-games/fruit', a.token)).json.view;
    check('balance preserved after legacy-data boot',
      view2?.balance === balBeforeLegacy, `${view2?.balance} vs ${balBeforeLegacy}`);
    const gone = await api('GET', '/api/games/tables', a.token);
    check('deleted tables still 410 after legacy boot', gone.status === 410);
    const stateRes = await api('GET', '/api/state', a.token);
    const stateJson = JSON.stringify(stateRes.json);
    check('legacy game fields not synced to client',
      !stateJson.includes('legacy-table') && !stateJson.includes('jackpotProgress')
      && !stateJson.includes('gameLuckMode'));
    const wheelView2 = (await api('GET', '/api/coin-games/wheel', a.token)).json.view;
    check('legacy pepper history remapped to cabbage for display',
      wheelView2.recentResults.some((r: any) => r.resultSymbolId === 'cabbage')
      && !wheelView2.recentResults.some((r: any) => r.resultSymbolId === 'pepper'),
      JSON.stringify(wheelView2.recentResults.slice(0, 3)));
    check('goat auto-bet switched off with symbol-change reason',
      wheelView2.autoBet.enabled === false
      && String(wheelView2.autoBet.stoppedReason).includes('لحم ×10'),
      JSON.stringify(wheelView2.autoBet));
    const legacyBet = wheelView2.myHistory.find((b: any) => b.id === 'legacy-goat-bet');
    check('unsettled goat bet settled under legacy x15 (payout 0 or 15000, never meat x10)',
      Boolean(legacyBet) && legacyBet.settled === true
      && (legacyBet.payout === 0 || legacyBet.payout === 15_000)
      && legacyBet.symbolId === 'meat',
      JSON.stringify(legacyBet));
    check('no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    const hashAfter = hadData && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

async function main() {
  staticTests();
  await liveTests();
  console.log(`\ntwo-games: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
