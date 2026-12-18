// Slice 46 verification: narrowing the remaining whole-section
// consumers (reports/hosts/transfers/agencyRequests/distributions/
// tasks/giftCatalog/giftLog/invites/moderators/economySettings) to
// rendered rows, aggregates and tab/modal/section gates.
// System: pending counts always + report/pending-agency/moderator
// rows tab-gated. Wallet/Agencies: transfer rows modal-gated, 24h
// aggregate, my latest request. Dashboard: pending rows always,
// distribution rows section-gated; hosts stays whole on purpose
// (every field rendered/aggregated — asserted below). ActiveHosts:
// host rows. Profile: my request/host rows + tasks modal rows.
// LiveRoom: gift catalog drawer rows + this room's ticker rows.
// Invite modal: my rows + fallback slice + count, open-gated.
// AdminPanel: one economy boolean.
// Docs range extended 10-45 -> 10-47 -> 10-48 (slice 48).
// Simulation: 95 broadcasts; old whole-sections consumer wakes
// 95/95, narrowed selectors wake only for rendered changes.
// Live: local server smoke (health, register, shell), data/
// restored byte-identical afterwards.
// Run: bun x tsx scripts/slice46-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual, shallowListEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3246;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';
const metrics: Record<string, unknown> = {};

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- Selector mirrors: copied logic from the nine components ---
const pendingCountsSelector = (app: any) => ({
  pendingReportsCount: app.state.reports.filter((r: any) => r.status === 'pending').length,
  pendingAgencyCount: app.state.agencyRequests.filter((r: any) => r.status === 'pending')
    .length,
});
const reportRowsSelector = (topTab: string, superSubTab: string) => (app: any) =>
  topTab === 'superadmin' && superSubTab === 'reports'
    ? app.state.reports.map((rep: any) => ({
        id: rep.id, targetName: rep.targetName, targetId: rep.targetId,
        category: rep.category, severity: rep.severity, reason: rep.reason,
        reporterName: rep.reporterName, roomTitle: rep.roomTitle,
        timestamp: rep.timestamp, status: rep.status,
      }))
    : [];
const pendingAgencyRowsSelector = (app: any) =>
  app.state.agencyRequests
    .filter((r: any) => r.status === 'pending')
    .map((req: any) => ({
      id: req.id, userAvatar: req.userAvatar, userName: req.userName,
      agencyTitle: req.agencyTitle, userId: req.userId,
      createdAt: req.createdAt, contactNote: req.contactNote,
    }));
const systemPendingAgencyRowsSelector = (topTab: string, superSubTab: string) => (app: any) =>
  topTab === 'superadmin' && superSubTab === 'agencies'
    ? pendingAgencyRowsSelector(app)
    : [];
const moderatorCountSelector = (topTab: string) => (app: any) =>
  topTab === 'moderators' ? app.state.moderators.length : 0;
const moderatorRowsSelector = (topTab: string, modSubTab: string) => (app: any) =>
  topTab === 'moderators' && modSubTab === 'list'
    ? app.state.moderators.map((mod: any) => ({
        id: mod.id, specialId: mod.specialId, name: mod.name, role: mod.role,
        whatsapp: mod.whatsapp, custodyGold: mod.custodyGold,
        status: mod.status, createdAt: mod.createdAt,
      }))
    : [];

const walletTransferRowsSelector = (historyOpen: boolean) => (app: any) =>
  historyOpen
    ? app.state.transfers.map((tr: any) => ({
        id: tr.id, recipientName: tr.recipientName, recipientId: tr.recipientId,
        agentName: tr.agentName, timestamp: tr.timestamp, totalGold: tr.totalGold,
      }))
    : [];
const transferSummarySelector = (statsOpen: boolean) => (app: any) =>
  app.isApprovedAgent
    ? {
        recent24hGold: app.state.transfers
          .filter((t: any) => t.timestamp === 'الآن' || t.timestamp.startsWith('اليوم'))
          .reduce((sum: number, t: any) => sum + t.baseGold, 0),
        transferCount: statsOpen ? app.state.transfers.length : 0,
      }
    : { recent24hGold: 0, transferCount: 0 };
const agencyTransferRowsSelector = (statsOpen: boolean) => (app: any) =>
  statsOpen
    ? app.state.transfers.map((tr: any) => ({
        id: tr.id, recipientName: tr.recipientName, recipientId: tr.recipientId,
        agentName: tr.agentName, timestamp: tr.timestamp,
        totalGold: tr.totalGold, bonusGold: tr.bonusGold,
      }))
    : [];
const agenciesMyLatestSelector = (app: any) => {
  if (app.isApprovedAgent) return null;
  const req = app.state.agencyRequests.find((r: any) => r.userId === app.currentUser.id);
  return req
    ? {
        status: req.status, agencyTitle: req.agencyTitle,
        contactNote: req.contactNote, createdAt: req.createdAt,
      }
    : null;
};
const distributionRowsSelector = (section: string) => (app: any) =>
  section === 'all' || section === 'payouts'
    ? app.state.distributions.map((dist: any) => ({
        id: dist.id, mode: dist.mode, note: dist.note, timestamp: dist.timestamp,
        hostsCount: dist.hostsCount, hostsShareGold: dist.hostsShareGold,
        agencyShareGold: dist.agencyShareGold,
      }))
    : [];
const activeHostRowsSelector = (app: any) =>
  app.state.hosts.map((host: any) => ({
    userId: host.userId, name: host.name, avatar: host.avatar, status: host.status,
  }));
const profileMyLatestSelector = (app: any) => {
  const req = app.state.agencyRequests.find((r: any) => r.userId === app.currentUser.id);
  return req
    ? { status: req.status, agencyTitle: req.agencyTitle, contactNote: req.contactNote }
    : null;
};
const profileMyHostSelector = (app: any) => {
  if (!app.isPrimaryAdmin) return null;
  const host = app.state.hosts.find((h: any) => h.userId === app.currentUser.id);
  return host
    ? {
        giftsReceivedGold: host.giftsReceivedGold, targetGold: host.targetGold,
        pendingCommissionGold: host.pendingCommissionGold,
        commissionRate: host.commissionRate,
      }
    : null;
};
const taskRowsSelector = (modal: string | null) => (app: any) =>
  modal === 'tasks'
    ? app.state.tasks.map((task: any) => ({
        id: task.id, title: task.title, description: task.description,
        rewardGold: task.rewardGold, rewardDiamonds: task.rewardDiamonds,
        progress: task.progress, target: task.target, claimed: task.claimed,
      }))
    : [];
const FALLBACK_GIFTS = [
  { id: 'fg1', name: 'fallback1', costGold: 10, heatGain: 1, icon: '🎁', category: 'هدية' },
  { id: 'fg2', name: 'fallback2', costGold: 20, heatGain: 2, icon: '🌹', category: 'هدية' },
];
const giftCatalogRowsSelector = (drawerOpen: boolean) => (app: any) =>
  drawerOpen
    ? (app.state.giftCatalog?.length ? app.state.giftCatalog : FALLBACK_GIFTS)
        .filter((g: any) => g.active !== false)
        .map((g: any) => ({
          id: g.id, name: g.name, costGold: g.costGold, icon: g.icon,
          badge: g.badge, category: g.category,
        }))
    : [];
const roomGiftTickerSelector = (activeRoomId: string) => (app: any) =>
  app.currentUser.settings?.hideGifts
    ? []
    : (app.state.giftLog || [])
        .filter((g: any) => g.roomId === activeRoomId)
        .slice(-10)
        .map((g: any) => ({
          senderName: g.senderName, quantity: g.quantity,
          giftName: g.giftName, totalCost: g.totalCost,
        }));
const inviteRow = (i: any) => ({
  code: i.code, inviterName: i.inviterName, roomId: i.roomId,
  roomTitle: i.roomTitle, uses: i.uses,
});
const myInviteRowsSelector = (open: boolean) => (app: any) =>
  open
    ? app.state.invites.filter((i: any) => i.inviterId === app.currentUser.id).map(inviteRow)
    : [];
const fallbackInviteRowsSelector = (open: boolean, myCount: number) => (app: any) =>
  open && myCount === 0 ? app.state.invites.slice(0, 6).map(inviteRow) : [];
const inviteCountSelector = (open: boolean) => (app: any) =>
  open ? app.state.invites.length : 0;
const freeRewardsSelector = (app: any) => ({
  freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
});

function makeState() {
  return {
    reports: [
      { id: 'rep1', reporterName: 'a', reporterId: '7', targetId: '8', targetName: 't1', reason: 'r1', roomTitle: 'room1', roomId: 'r1', status: 'pending', timestamp: 'اليوم', category: 'spam', severity: 2, createdAt: 1 },
      { id: 'rep2', reporterName: 'b', reporterId: '7', targetId: '9', targetName: 't2', reason: 'r2', roomTitle: 'room2', roomId: 'r2', status: 'resolved', timestamp: 'أمس', category: 'abuse', severity: 5, createdAt: 2 },
    ],
    agencyRequests: [
      { id: 'req-me', userId: 'me', userName: 'Me', userAvatar: 'me.png', agencyTitle: 'وكالتي', contactNote: 'note-me', status: 'pending', createdAt: 'اليوم', reviewedAt: undefined, reviewedBy: undefined },
      { id: 'req-other', userId: 'other', userName: 'Other', userAvatar: 'o.png', agencyTitle: 'وكالة أخرى', contactNote: 'note-other', status: 'approved', createdAt: 'أمس', reviewedAt: 'اليوم', reviewedBy: '900' },
    ],
    moderators: [
      { id: 'mod1', specialId: '101', name: 'مشرف', role: 'مشرف غرف', whatsapp: '967700000000', custodyGold: 1000, status: 'active', createdAt: 'اليوم' },
    ],
    transfers: [
      { id: 'tr1', recipientId: '30', recipientName: 'rec1', baseGold: 100, bonusGold: 25, totalGold: 125, agentName: 'agent', timestamp: 'الآن' },
      { id: 'tr2', recipientId: '31', recipientName: 'rec2', baseGold: 200, bonusGold: 50, totalGold: 250, agentName: 'agent', timestamp: 'اليوم 10:00' },
      { id: 'tr3', recipientId: '32', recipientName: 'rec3', baseGold: 999, bonusGold: 1, totalGold: 1000, agentName: 'agent', timestamp: 'أمس' },
    ],
    hosts: [
      { id: 'h-me', userId: 'me', name: 'Me', avatar: 'me.png', roomId: 'r1', roomTitle: 'room1', hoursLive: 3, giftsReceivedGold: 500, diamondsEarned: 5, targetGold: 1000, commissionRate: 15, pendingCommissionGold: 50, status: 'online' },
      { id: 'h-other', userId: 'other', name: 'Other', avatar: 'o.png', roomId: 'r2', roomTitle: 'room2', hoursLive: 2, giftsReceivedGold: 700, diamondsEarned: 7, targetGold: 1000, commissionRate: 10, pendingCommissionGold: 70, status: 'offline' },
    ],
    distributions: [
      { id: 'dist1', timestamp: 'اليوم', totalPoolGold: 1000, hostsCount: 2, agencyShareGold: 100, hostsShareGold: 900, mode: 'auto', note: 'توزيع' },
    ],
    tasks: [
      { id: 'task1', title: 'مهمة', description: 'وصف', rewardGold: 100, rewardDiamonds: 1, progress: 1, target: 3, claimed: false },
    ],
    giftCatalog: [
      { id: 'g1', name: 'وردة', costGold: 10, heatGain: 5, icon: '🌹', category: 'هدية', active: true },
      { id: 'g2', name: 'مخفي', costGold: 20, heatGain: 5, icon: '🎁', category: 'هدية', active: false },
      { id: 'g3', name: 'سيارة', costGold: 100, heatGain: 50, icon: '🚗', isGrand: true, badge: '3D', category: 'فاخرة' },
    ],
    giftLog: [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `gl${i}`, roomId: 'r1', giftId: 'g1', giftName: 'وردة',
        senderId: 'x', senderName: `sender${i}`, recipientIds: ['me'],
        quantity: 1, totalCost: 10, createdAt: i,
      })),
      { id: 'gl-other', roomId: 'r2', giftId: 'g1', giftName: 'وردة', senderId: 'y', senderName: 'otherRoom', recipientIds: [], quantity: 2, totalCost: 20, createdAt: 99 },
    ],
    invites: [
      { code: 'MINE1', inviterId: 'me', inviterName: 'Me', roomId: 'r1', roomTitle: 'room1', uses: 3, rewardGold: 100, createdAt: 'اليوم' },
      { code: 'OTHER1', inviterId: 'other', inviterName: 'Other', uses: 1, rewardGold: 100, createdAt: 'اليوم' },
    ],
    economySettings: { freeRewardsEnabled: false, updatedAt: 1 },
  };
}
const makeApp = (state: any, extra: any = {}) => ({
  state,
  currentUser: { id: 'me', name: 'Me', settings: {} },
  isApprovedAgent: true,
  isPrimaryAdmin: true,
  ...extra,
});

function equivalence() {
  console.log('— old vs narrowed logic equivalence —');
  const state = makeState();
  const app = makeApp(state);

  const counts = pendingCountsSelector(app);
  check('system: pending counts = old pending filters',
    counts.pendingReportsCount ===
      state.reports.filter((r) => r.status === 'pending').length &&
    counts.pendingAgencyCount ===
      state.agencyRequests.filter((r) => r.status === 'pending').length &&
    counts.pendingReportsCount === 1 && counts.pendingAgencyCount === 1);
  const reportRows = reportRowsSelector('superadmin', 'reports')(app);
  check('system: report rows tab-gated, rendered fields only',
    reportRowsSelector('superadmin', 'users')(app).length === 0 &&
    reportRowsSelector('admin', 'reports')(app).length === 0 &&
    reportRows.length === 2 && reportRows[0].reason === 'r1' &&
    !('reporterId' in reportRows[0]) && !('roomId' in reportRows[0]) &&
    !('createdAt' in reportRows[0]));
  check('system/dashboard: pending agency rows = old pending filter, gated in system',
    systemPendingAgencyRowsSelector('superadmin', 'users')(app).length === 0 &&
    JSON.stringify(systemPendingAgencyRowsSelector('superadmin', 'agencies')(app)) ===
      JSON.stringify(pendingAgencyRowsSelector(app)) &&
    pendingAgencyRowsSelector(app).length === 1 &&
    pendingAgencyRowsSelector(app)[0].id === 'req-me' &&
    !('reviewedBy' in pendingAgencyRowsSelector(app)[0]));
  check('system: moderator count/rows gated by tab/sub-tab',
    moderatorCountSelector('admin')(app) === 0 &&
    moderatorCountSelector('moderators')(app) === 1 &&
    moderatorRowsSelector('moderators', 'create')(app).length === 0 &&
    moderatorRowsSelector('moderators', 'list')(app)[0].whatsapp === '967700000000');

  check('wallet: transfer rows modal-gated, rendered fields only',
    walletTransferRowsSelector(false)(app).length === 0 &&
    walletTransferRowsSelector(true)(app).length === 3 &&
    walletTransferRowsSelector(true)(app)[0].totalGold === 125 &&
    !('baseGold' in walletTransferRowsSelector(true)(app)[0]) &&
    !('bonusGold' in walletTransferRowsSelector(true)(app)[0]));
  const old24h = state.transfers
    .filter((t) => t.timestamp === 'الآن' || t.timestamp.startsWith('اليوم'))
    .reduce((sum, t) => sum + t.baseGold, 0);
  check('agencies: 24h summary = old aggregate, count stats-gated, unapproved zero',
    transferSummarySelector(false)(app).recent24hGold === old24h &&
    transferSummarySelector(false)(app).transferCount === 0 &&
    transferSummarySelector(true)(app).transferCount === 3 &&
    JSON.stringify(transferSummarySelector(true)(makeApp(state, { isApprovedAgent: false }))) ===
      JSON.stringify({ recent24hGold: 0, transferCount: 0 }));
  check('agencies: transfer rows stats-gated with bonus field',
    agencyTransferRowsSelector(false)(app).length === 0 &&
    agencyTransferRowsSelector(true)(app)[0].bonusGold === 25);
  check('agencies: my latest request only unapproved, rendered fields',
    agenciesMyLatestSelector(app) === null &&
    agenciesMyLatestSelector(makeApp(state, { isApprovedAgent: false }))?.agencyTitle ===
      'وكالتي' &&
    agenciesMyLatestSelector(
      makeApp(state, { isApprovedAgent: false, currentUser: { id: 'nobody', settings: {} } })
    ) === null);
  check('dashboard: distribution rows section-gated, totalPoolGold dropped',
    distributionRowsSelector('hosts')(app).length === 0 &&
    distributionRowsSelector('rooms')(app).length === 0 &&
    distributionRowsSelector('payouts')(app).length === 1 &&
    distributionRowsSelector('all')(app)[0].hostsShareGold === 900 &&
    !('totalPoolGold' in distributionRowsSelector('all')(app)[0]));
  check('active hosts: rows carry identity/name/avatar/status only',
    JSON.stringify(activeHostRowsSelector(app)[0]) ===
      JSON.stringify({ userId: 'me', name: 'Me', avatar: 'me.png', status: 'online' }));
  check('profile: my request/host rows + tasks modal gate',
    profileMyLatestSelector(app)?.status === 'pending' &&
    profileMyHostSelector(app)?.giftsReceivedGold === 500 &&
    profileMyHostSelector(makeApp(state, { isPrimaryAdmin: false })) === null &&
    taskRowsSelector(null)(app).length === 0 &&
    taskRowsSelector('level')(app).length === 0 &&
    taskRowsSelector('tasks')(app)[0].progress === 1);

  const catalogRows = giftCatalogRowsSelector(true)(app);
  const oldCatalog = state.giftCatalog.filter((g) => g.active !== false);
  const chosenOld = oldCatalog.find((g) => g.id === 'g3') || oldCatalog[0];
  const chosenNew = catalogRows.find((g: any) => g.id === 'g3') || catalogRows[0];
  check('live room: catalog drawer-gated, active filter + chosen gift identical',
    giftCatalogRowsSelector(false)(app).length === 0 &&
    catalogRows.map((g: any) => g.id).join(',') === oldCatalog.map((g) => g.id).join(',') &&
    chosenNew.id === chosenOld.id && chosenNew.costGold === chosenOld.costGold &&
    !('heatGain' in catalogRows[0]) && !('isGrand' in catalogRows[1]));
  const emptyCatalogApp = makeApp({ ...state, giftCatalog: [] });
  check('live room: empty catalog falls back to seed gifts like before',
    giftCatalogRowsSelector(true)(emptyCatalogApp).map((g: any) => g.id).join(',') ===
      'fg1,fg2');
  const ticker = roomGiftTickerSelector('r1')(app);
  const oldTicker = state.giftLog.filter((g) => g.roomId === 'r1').slice(-10);
  check('live room: ticker = this room last 10, hideGifts selects none',
    ticker.length === 10 &&
    ticker[0].senderName === oldTicker[0].senderName &&
    ticker[9].senderName === 'sender11' &&
    roomGiftTickerSelector('r1')(
      makeApp(state, { currentUser: { id: 'me', settings: { hideGifts: true } } })
    ).length === 0);

  const myRows = myInviteRowsSelector(true)(app);
  const featuredOld =
    state.invites.filter((i) => i.inviterId === 'me').find((i) => i.roomId === 'r1') ||
    state.invites.filter((i) => i.inviterId === 'me')[0];
  const featuredNew = myRows.find((i: any) => i.roomId === 'r1') || myRows[0];
  check('invites: my rows/featured/count identical, open-gated',
    myInviteRowsSelector(false)(app).length === 0 &&
    myRows.length === 1 && featuredNew.code === featuredOld.code &&
    featuredNew.uses === featuredOld.uses &&
    inviteCountSelector(true)(app) === 2 && inviteCountSelector(false)(app) === 0 &&
    !('rewardGold' in myRows[0]) && !('createdAt' in myRows[0]));
  check('invites: fallback slice only while I have none',
    fallbackInviteRowsSelector(true, 1)(app).length === 0 &&
    fallbackInviteRowsSelector(false, 0)(app).length === 0 &&
    fallbackInviteRowsSelector(true, 0)(app).map((i: any) => i.code).join(',') ===
      state.invites.slice(0, 6).map((i) => i.code).join(','));
  check('admin: free-rewards boolean = old economySettings check',
    freeRewardsSelector(app).freeRewardsEnabled === false &&
    freeRewardsSelector(makeApp({ ...state, economySettings: { freeRewardsEnabled: true } }))
      .freeRewardsEnabled === true &&
    freeRewardsSelector(makeApp({ ...state, economySettings: undefined }))
      .freeRewardsEnabled === false);
}

function simulation() {
  console.log('— wake simulation (95 broadcasts) —');
  let state: any = makeState();
  const store = createSelectorStore<any>(makeApp(state));
  const wakes: Record<string, number> = {
    old: 0, pendingCounts: 0, reportClosed: 0, reportOpen: 0,
    systemPendingClosed: 0, systemPendingOpen: 0, dashboardPending: 0,
    moderatorCount: 0, moderatorClosed: 0, moderatorOpen: 0,
    walletClosed: 0, walletOpen: 0, summary: 0, summaryUnapproved: 0,
    agencyRowsClosed: 0, agencyRowsOpen: 0, agenciesMyLatest: 0,
    distPayouts: 0, distHosts: 0, activeHosts: 0,
    profileLatest: 0, profileHostOwner: 0, profileHostNonOwner: 0,
    tasksClosed: 0, tasksOpen: 0, catalogClosed: 0, catalogOpen: 0,
    ticker: 0, tickerHidden: 0, myInvitesOpen: 0, myInvitesClosed: 0,
    fallback: 0, inviteCount: 0, freeRewards: 0,
  };
  const sub = (name: string, selector: any, equal?: any) =>
    store.subscribeSelector(selector, () => { wakes[name]++; }, equal);
  const whole = (app: any) => ({ ...app.state });
  sub('old', whole, (a: any, b: any) =>
    Object.keys(a).every((k) => a[k] === b[k]));
  sub('pendingCounts', pendingCountsSelector, shallowEqual);
  sub('reportClosed', reportRowsSelector('superadmin', 'users'), shallowListEqual);
  sub('reportOpen', reportRowsSelector('superadmin', 'reports'), shallowListEqual);
  sub('systemPendingClosed', systemPendingAgencyRowsSelector('superadmin', 'users'), shallowListEqual);
  sub('systemPendingOpen', systemPendingAgencyRowsSelector('superadmin', 'agencies'), shallowListEqual);
  sub('dashboardPending', pendingAgencyRowsSelector, shallowListEqual);
  sub('moderatorCount', moderatorCountSelector('moderators'));
  sub('moderatorClosed', moderatorRowsSelector('moderators', 'create'), shallowListEqual);
  sub('moderatorOpen', moderatorRowsSelector('moderators', 'list'), shallowListEqual);
  sub('walletClosed', walletTransferRowsSelector(false), shallowListEqual);
  sub('walletOpen', walletTransferRowsSelector(true), shallowListEqual);
  sub('summary', transferSummarySelector(false), shallowEqual);
  sub('summaryUnapproved', (app: any) =>
    transferSummarySelector(false)({ ...app, isApprovedAgent: false }), shallowEqual);
  sub('agencyRowsClosed', agencyTransferRowsSelector(false), shallowListEqual);
  sub('agencyRowsOpen', agencyTransferRowsSelector(true), shallowListEqual);
  sub('agenciesMyLatest', (app: any) =>
    agenciesMyLatestSelector({ ...app, isApprovedAgent: false }), shallowEqual);
  sub('distPayouts', distributionRowsSelector('payouts'), shallowListEqual);
  sub('distHosts', distributionRowsSelector('hosts'), shallowListEqual);
  sub('activeHosts', activeHostRowsSelector, shallowListEqual);
  sub('profileLatest', profileMyLatestSelector, shallowEqual);
  sub('profileHostOwner', profileMyHostSelector, shallowEqual);
  sub('profileHostNonOwner', (app: any) =>
    profileMyHostSelector({ ...app, isPrimaryAdmin: false }), shallowEqual);
  sub('tasksClosed', taskRowsSelector(null), shallowListEqual);
  sub('tasksOpen', taskRowsSelector('tasks'), shallowListEqual);
  sub('catalogClosed', giftCatalogRowsSelector(false), shallowListEqual);
  sub('catalogOpen', giftCatalogRowsSelector(true), shallowListEqual);
  sub('ticker', roomGiftTickerSelector('r1'), shallowListEqual);
  sub('tickerHidden', (app: any) =>
    roomGiftTickerSelector('r1')({
      ...app, currentUser: { ...app.currentUser, settings: { hideGifts: true } },
    }), shallowListEqual);
  sub('myInvitesOpen', myInviteRowsSelector(true), shallowListEqual);
  sub('myInvitesClosed', myInviteRowsSelector(false), shallowListEqual);
  sub('fallback', fallbackInviteRowsSelector(true, 1), shallowListEqual);
  sub('inviteCount', inviteCountSelector(true));
  sub('freeRewards', freeRewardsSelector, shallowEqual);

  const patch = (section: string, fn: (rows: any) => any) => {
    state = { ...state, [section]: fn(state[section]) };
    store.set(makeApp(state));
  };
  const patchRow = (section: string, id: string, change: any) =>
    patch(section, (rows: any[]) =>
      rows.map((r) => (r.id === id ? { ...r, ...change } : r)));

  for (let i = 0; i < 10; i++) patchRow('reports', 'rep2', { reason: `edited${i}` });
  for (let i = 0; i < 5; i++) patchRow('agencyRequests', 'req-other', { contactNote: `n${i}` });
  for (let i = 0; i < 5; i++) patchRow('moderators', 'mod1', { whatsapp: `96771111111${i}` });
  for (let i = 0; i < 10; i++) patchRow('transfers', 'tr3', { recipientName: `old${i}` });
  for (let i = 0; i < 5; i++) patchRow('transfers', 'tr1', { baseGold: 100 + i + 1 });
  for (let i = 0; i < 5; i++) patchRow('hosts', 'h-other', { giftsReceivedGold: 700 + i + 1 });
  for (let i = 0; i < 5; i++) patchRow('distributions', 'dist1', { note: `note${i}` });
  for (let i = 0; i < 5; i++) patchRow('tasks', 'task1', { progress: i + 2 });
  for (let i = 0; i < 5; i++) patchRow('giftCatalog', 'g1', { name: `وردة${i}` });
  for (let i = 0; i < 10; i++)
    patch('giftLog', (rows: any[]) => [...rows, {
      id: `glx${i}`, roomId: 'r2', giftId: 'g1', giftName: 'وردة', senderId: 'y',
      senderName: `other${i}`, recipientIds: [], quantity: 1, totalCost: 10, createdAt: 100 + i,
    }]);
  for (let i = 0; i < 5; i++)
    patch('giftLog', (rows: any[]) => [...rows, {
      id: `gly${i}`, roomId: 'r1', giftId: 'g1', giftName: 'وردة', senderId: 'x',
      senderName: `mine${i}`, recipientIds: ['me'], quantity: 1, totalCost: 10, createdAt: 200 + i,
    }]);
  for (let i = 0; i < 5; i++)
    patch('invites', (rows: any[]) =>
      rows.map((r) => (r.code === 'OTHER1' ? { ...r, uses: i + 2 } : r)));
  for (let i = 0; i < 5; i++)
    patch('economySettings', (s: any) => ({ ...s, updatedAt: i + 2 }));
  for (let i = 0; i < 5; i++)
    patchRow('hosts', 'h-other', { status: i % 2 === 0 ? 'online' : 'offline' });
  for (let i = 0; i < 5; i++) patchRow('hosts', 'h-me', { giftsReceivedGold: 500 + i + 1 });
  for (let i = 0; i < 5; i++)
    patch('agencyRequests', (rows: any[]) => [...rows, {
      id: `req-new${i}`, userId: `u${i}`, userName: `U${i}`, userAvatar: 'u.png',
      agencyTitle: `وكالة ${i}`, status: 'pending', createdAt: 'الآن',
    }]);

  check('old whole-sections consumer wakes on every broadcast (95/95)',
    wakes.old === 95, JSON.stringify(wakes));
  check('system: counts 5 (new pending only), reports closed 0/open 10, pending closed 0/open 5',
    wakes.pendingCounts === 5 && wakes.reportClosed === 0 && wakes.reportOpen === 10 &&
    wakes.systemPendingClosed === 0 && wakes.systemPendingOpen === 5,
    JSON.stringify(wakes));
  check('system/dashboard: moderator count 0, rows closed 0/open 5, dashboard pending 5',
    wakes.moderatorCount === 0 && wakes.moderatorClosed === 0 &&
    wakes.moderatorOpen === 5 && wakes.dashboardPending === 5,
    JSON.stringify(wakes));
  check('wallet/agencies: rows closed 0/open 10, summary 5, unapproved 0, my latest 0',
    wakes.walletClosed === 0 && wakes.walletOpen === 10 &&
    wakes.agencyRowsClosed === 0 && wakes.agencyRowsOpen === 10 &&
    wakes.summary === 5 && wakes.summaryUnapproved === 0 &&
    wakes.agenciesMyLatest === 0, JSON.stringify(wakes));
  check('dashboard/active/profile: distributions payouts 5/hosts 0, host rows 5, profile host owner 5/non-owner 0, latest 0',
    wakes.distPayouts === 5 && wakes.distHosts === 0 && wakes.activeHosts === 5 &&
    wakes.profileHostOwner === 5 && wakes.profileHostNonOwner === 0 &&
    wakes.profileLatest === 0, JSON.stringify(wakes));
  check('profile/live: tasks closed 0/open 5, catalog closed 0/open 5, ticker 5/hidden 0',
    wakes.tasksClosed === 0 && wakes.tasksOpen === 5 &&
    wakes.catalogClosed === 0 && wakes.catalogOpen === 5 &&
    wakes.ticker === 5 && wakes.tickerHidden === 0, JSON.stringify(wakes));
  check('invites/admin: my open 0/closed 0, fallback 0, count 0, free-rewards 0',
    wakes.myInvitesOpen === 0 && wakes.myInvitesClosed === 0 &&
    wakes.fallback === 0 && wakes.inviteCount === 0 && wakes.freeRewards === 0,
    JSON.stringify(wakes));
  metrics.wakes = wakes;
}

function staticWiring() {
  console.log('— static wiring + docs range —');
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
  const system = read('src/components/SystemView.tsx');
  const wallet = read('src/components/WalletView.tsx');
  const agencies = read('src/components/AgenciesView.tsx');
  const dashboard = read('src/components/AgencyDashboardView.tsx');
  const activeHosts = read('src/components/ActiveHostsPanel.tsx');
  const profile = read('src/components/ProfileView.tsx');
  const liveRoom = read('src/components/LiveRoomView.tsx');
  const invite = read('src/components/InviteFriendsModal.tsx');
  const admin = read('src/components/AdminPanel.tsx');

  // Automated remaining-wide scan: whole-section picks across src.
  const wholePattern =
    /\b(reports|hosts|transfers|agencyRequests|distributions|tasks|giftCatalog|giftLog|invites|moderators|economySettings|users|rooms): app\.state\./g;
  const wide: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx$/.test(entry.name)) {
        const src = fs.readFileSync(full, 'utf8');
        for (const m of src.matchAll(wholePattern)) {
          wide.push(`${path.relative(root, full)}:${m[1]}`);
        }
      }
    }
  };
  walk(path.join(root, 'src'));
  check('only whole section left: dashboard hosts (documented, all fields used)',
    JSON.stringify(wide) ===
      JSON.stringify(['src/components/AgencyDashboardView.tsx:hosts']),
    wide.join(','));
  const hostFields = [
    'id', 'userId', 'name', 'avatar', 'roomId', 'roomTitle', 'hoursLive',
    'giftsReceivedGold', 'diamondsEarned', 'targetGold', 'commissionRate',
    'pendingCommissionGold', 'status',
  ];
  check('dashboard hosts: every AgencyHostRecord field referenced in the screen',
    hostFields.every((f) => dashboard.includes(`.${f}`)) &&
    dashboard.includes('hosts stays whole on'));
  check('system: pending counts + gated report/agency/moderator rows wired',
    system.includes('const pendingCounts = useAppSelector(') &&
    system.includes('const reportRows = useAppSelector(') &&
    system.includes("superSubTab === 'reports'") &&
    system.includes('const pendingAgencyRows = useAppSelector(') &&
    system.includes('const moderatorCount = useAppSelector(') &&
    system.includes('const moderatorRows = useAppSelector('));
  check('wallet/agencies: modal rows + summary + my latest wired',
    wallet.includes('const transferRows = useAppSelector(') &&
    wallet.includes('historyOpen') &&
    agencies.includes('const transferSummary = useAppSelector(') &&
    agencies.includes('const transferRows = useAppSelector(') &&
    agencies.includes('const myLatestRequest = useAppSelector('));
  check('dashboard/active/profile: pending/distribution/host/task rows wired',
    dashboard.includes('const pendingAgencyRows = useAppSelector(') &&
    dashboard.includes('const distributionRows = useAppSelector(') &&
    dashboard.includes("section === 'all' || section === 'payouts'") &&
    activeHosts.includes('const hosts = useAppSelector(') &&
    !profile.includes('myLatestAgencyReq') && // slice 58: agency-request flow removed from profile
    profile.includes('const myHostRecord = useAppSelector(') &&
    profile.includes('const taskRows = useAppSelector(') &&
    profile.includes("modal === 'tasks'"));
  check('live/invite/admin: catalog/ticker/invite rows + economy boolean wired',
    liveRoom.includes('const giftCatalogRows = useAppSelector(') &&
    liveRoom.includes('giftDrawerOpen') &&
    liveRoom.includes('const roomGiftTicker = useAppSelector(') &&
    invite.includes('const myInviteRows = useAppSelector(') &&
    invite.includes('const fallbackInviteRows = useAppSelector(') &&
    invite.includes('const inviteCount = useAppSelector(') &&
    admin.includes('freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true'));

  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('docs range 10-48 (README/DEPLOY/ARCHITECTURE, rows 41-48, head-48 publish, 39 deploys)',
    readme.includes('الشرائح 10–58') && readme.includes('scripts/slice58-test.ts') &&
    deploy.includes('نشر الشرائح المتراكمة 10–58') &&
    deploy.includes('دفع رأس الشريحة 58 وحده فرعاً واحداً') &&
    deploy.includes('بدل 49 نشراً') &&
    arch.includes('حالة الشرائح 10–58') &&
    arch.includes('| 41 |') && arch.includes('| 42 |') &&
    arch.includes('| 43 |') && arch.includes('| 44 |') &&
    arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |'));
  metrics.stillWide = wide;
}

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice46.test', PRIMARY_ADMIN_PASSWORD: 'slice46-owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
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

async function main() {
  equivalence();
  simulation();
  staticWiring();

  console.log('— live smoke —');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice46-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await (await fetch(`${BASE}/api/health`)).json();
    check('health ok', health.ok === true);
    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'slice46', email: 'a@slice46.test', password: 'slice46-pass-123' }),
    });
    const regJson = await reg.json();
    check('register works', Boolean(regJson.token));
    const rootHtml = await (await fetch(`${BASE}/`)).text();
    check('app shell served', rootHtml.includes('<div id="root">') || rootHtml.length > 100);
    check('no server errors in log', !/Error:|error:/.test(serverLog), serverLog.slice(-500));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }

  console.log(`\nmetrics: ${JSON.stringify(metrics)}`);
  console.log(`slice46: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
