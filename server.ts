import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { ensureOverhaulState, registerOverhaul } from './server/overhaul.ts';
import {
  buildContentSecurityPolicy,
  getSafeImageUrl,
  isValidDataImageUrl,
  parseFrameAncestorsExtra,
} from './server/security.ts';
import { createSession } from './server/session.ts';
import {
  createRoomAccess,
  sanitizeRoomAccessRecord,
  ROOM_ACCESS_GRANT_MS,
  ROOM_KICK_COOLDOWN_MS,
  type RoomAccessRecord,
} from './server/roomAccess.ts';
import { createDirectMessages, validateVoiceMessage, type DirectMessageRecord } from './server/directMessages.ts';
import {
  createOwnerTotp,
  sanitizeOwnerTotpRecord,
  OWNER_TOTP_STEP_UP_MS,
  type OwnerTotpRecord,
} from './server/ownerTotp.ts';
import { clampGiftQuantity, giftRecipientRewards, resolveGift } from './server/gifts.ts';
import {
  generateOtpCode,
  hashPassword,
  normalizeEmail,
  normalizeLoginDigits,
  normalizePhone,
  otpCodesMatch,
  verifyPassword,
} from './server/auth.ts';
import {
  buildCreatedRoom,
  buildPersonalRoom,
  computeWealthBadge,
  dedupRoomMessages,
  isRoomManager,
  LEGACY_DEMO_ROOM_IDS,
  normalizeRoomCreateInput,
  normalizeRoomSeats,
  pushRoomSystemMessage,
  resizeRoomSeats,
  ROOM_THEME_IDS,
  VISITOR_CHAT_REQUIREMENTS,
} from './server/rooms.ts';
import { matchesSearch, normalizeSearchText } from './src/utils/searchText.ts';
import {
  FAMILY_CHAT_CAP,
  FAMILY_COLORS,
  FAMILY_ICONS,
  FAMILY_JOIN_REQUEST_CAP,
  FAMILY_LEVEL_THRESHOLDS,
  FAMILY_MAX_MEMBERS,
  FAMILY_TASKS,
  familyRoleOf,
  familySummaryView,
  rankedFamilies,
} from './server/families.ts';
import { resolveVoiceProvider } from './server/voiceProvider.ts';
import {
  ensureEconomySettings,
  ensureRechargeSettings,
  freeRewardsEnabled,
  FREE_REWARDS_OFF_MSG,
} from './server/economy.ts';
import {
  createPushSubscriptionStore,
  createWebPushSender,
  registerWebPushRoutes,
  resolveWebPushConfig,
  sanitizePushSubscriptions,
  type PushSubscriptionStore,
} from './server/webPush.ts';
import {
  anonymizeReportsForDeletedUser,
  filterForState,
  ownerUserBanDecision,
  recordModeratorAction,
  registerModeration,
  reportResolutionDecision,
  roomBanDecision,
  roomKickDecision,
  sortReportsForOwner,
} from './server/moderation.ts';
import {
  applySvipSettingsPatch,
  awardSvipPoints,
  ensureSvip,
  hasPrivilege,
  svipDailyClaimDecision,
  svipView,
} from './server/svip.ts';
import { createOperationalMetrics, summarizeRooms } from './server/metrics.ts';
import {
  createOpsAlertEvaluator,
  createOpsAlertPushDispatcher,
  opsAlertThresholdsFromEnv,
} from './server/metricsAlerts.ts';
import {
  agencyCommissionPatch,
  agencyDistributionPlan,
  agencyHostBoost,
  agencyHostDefaults,
  agencyRequestDecision,
  agencySplitPercent,
  agencyTransferQuote,
} from './server/agency.ts';
import { Pool } from 'pg';
import type {
  AgencyApplicationRequest,
  AgencyHostRecord,
  AgencyTransfer,
  CommissionDistribution,
  DailyTask,
  InviteLinkRecord,
  ModeratorRecord,
  ReportRecord,
  RoomThemeId,
  UserAccount,
  VisitorChatRequirement,
  VoiceRoom,
  AdminAuditEntry,
  CoinBetRecord,
  CoinGameSettings,
  CoinLedgerEntry,
  CoinRoundRecord,
  GiftItem,
  GiftLogEntry,
  FamilyRecord,
  ActivityRewardSettings,
  ActivityRewardGrant,
  ActivityRewardRule,
  RechargeSettings,
  EconomySettings,
  ModerationSettings,
  ModeratorActionEntry,
} from './src/types.ts';
import {
  AGENCY_2FA_SESSION_MS,
  Agency2FAManager,
  dispatchAgencyOtp,
  dispatchEmailLoginOtp,
  isEmailDeliveryConfigured,
  isSmsDeliveryConfigured,
  isWhatsAppDeliveryConfigured,
  maskEmail,
  maskPhone,
  type Agency2FAChannel,
} from './server/agency2fa.ts';
import {
  DATABASE_MIGRATIONS,
  applyMigrationTransactionally,
  dryRunMigrationOnCopy,
} from './migrations/index.ts';
import {
  DAILY_BACKUP_RETENTION_DAYS,
  DataProtectionManager,
  assertSafeDeleteCondition,
  validateSafeWebhookUrl,
  type DataGovernanceState,
} from './server/dataProtection.ts';
import {
  StateIndexManager,
  TrafficSurgeProtector,
  UptimeHealthMonitor,
  WriteBatchPool,
  paginateItems,
  runProgressiveStressTest,
  type StressTestReport,
} from './server/highTraffic.ts';
import {
  LiveNotificationManager,
  type InAppNotification,
  type PersistedNotificationsState,
} from './server/liveNotifications.ts';
import {
  familyNotificationRecipients,
  markNotificationReadDecision,
  sanitizeNotificationPreferencePatch,
} from './server/notifications.ts';
import {
  OwnerRecoveryManager,
  maskIpAddress,
  type OwnerRecoveryAuditEntry,
} from './server/ownerRecovery.ts';
import { createRateLimiter, getClientIp } from './server/rateLimit.ts';
import { mirrorLedgerEntry, reconcileLedgerMirror } from './server/ledgerMirror.ts';
import { apiNotFound, jsonErrorHandler } from './server/errors.ts';
import {
  DEFAULT_ACTIVITY_REWARD_SETTINGS,
  clampActivityRewardSettings,
  riyadhDayKey,
  type ActivityDailyRecord,
  type FamilyTaskDailyRecord,
} from './server/activityRewards.ts';
import { resolveBackupPushConfig } from './server/backupPush.ts';
import {
  applyRechargeConfigPatch,
  diamondExchangeDecision,
  rechargeConfigView,
  recordRechargeDecision,
  walletRechargeDecision,
  OWNER_GOLD_DELTA_CAP,
} from './server/wallet.ts';
import {
  buildRecordPatches,
  computeBaselineArrayBaselines,
  computeBaselineFieldHashes,
  createBroadcastSectionCache,
  diffFromSectionHashes,
  sanitizeKnownSectionHashes,
  serializeStateSections,
  type BroadcastSectionCache,
  type RecordPatches,
  type SectionArrayBaselines,
  type SectionFieldHashes,
  type SectionHashes,
} from './server/stateDelta.ts';
import {
  applyServerXpGain,
  ensureUserStreakRecord,
  ensureUserTaskState,
  getUserStreakView,
  markUserTaskProgress,
  taskForUser,
  todayUtcKey,
  type UserStreakRecord,
  type UserTaskRecord,
} from './server/userProgress.ts';
import { createRoomTelemetry } from './server/roomTelemetry.ts';
import {
  applyReferralOnRegistration,
  ensureUserReferralMetadata,
  findReferrerByCode,
} from './server/referral.ts';
import {
  applyPlayRefund,
  creditPlayProduct,
  findPlayProduct,
  CURRENT_PLAY_PRODUCTS,
  type PlayOrderRecord,
} from './server/playBilling.ts';
import {
  bumpFamilyTaskCounter,
  ensureSlice2State,
  familyTaskDailyFor,
  familyTasksView,
} from './server/familyTasks.ts';
import {
  decodeBackupPayload,
  decryptDatabasePayload,
  deriveDbEncryptionKey,
  encryptDatabasePayload,
  isEncryptedDbEnvelope,
} from './server/dbEnvelope.ts';
import { ensureUserSettings, isBlockedBetween } from './server/userSettings.ts';
import { allocateUniqueUserIdFrom, sanitizeUserForClient as sanitizeUserRecord } from './server/userIdentity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
// Canonical public URL of the deployed app. APP_URL env wins; otherwise the live
// Railway URL. Legacy references to the old Vercel frontend are treated as unset.
const LEGACY_FRONTEND_HOST = 'riadchat.vercel.app';
const RAW_PUBLIC_APP_URL = (process.env.APP_URL || '').trim();
const PUBLIC_APP_URL = (
  /^https?:\/\//i.test(RAW_PUBLIC_APP_URL) && !RAW_PUBLIC_APP_URL.includes(LEGACY_FRONTEND_HOST)
    ? RAW_PUBLIC_APP_URL
    : 'https://riadchat-production.up.railway.app'
).replace(/\/+$/, '');
const PRIMARY_ADMIN_ID = '900';
const SESSION_COOKIE_NAME = 'riad_chat_session';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
// OTP codes may only ever be echoed back (previewOtp) when a developer
// explicitly opts in for LOCAL development. Merely forgetting to set
// NODE_ENV=production on a hosted deploy must never leak login codes,
// and the flag is ignored entirely in production.
const ALLOW_OTP_PREVIEW =
  !IS_PRODUCTION && String(process.env.ALLOW_OTP_PREVIEW || '').trim().toLowerCase() === 'true';
// Slice 8: email-code login is hidden from the public until the owner has a
// mail provider that can actually deliver to arbitrary addresses (verified
// Resend domain or working SMTP). Default OFF: password + Google + Facebook
// + phone are the public paths, and the owner email keeps its code path so
// the owner never loses access. Set EMAIL_OTP_PUBLIC=true only after a real
// delivery test to a non-owner address succeeds.
const EMAIL_OTP_PUBLIC = /^(1|true|yes)$/i.test(
  String(process.env.EMAIL_OTP_PUBLIC || '').trim()
);
// Cryptographically secure secret if SESSION_SECRET is not configured.
// When env is unset we persist a generated secret to disk/Postgres so that
// login sessions (stateless HMAC tokens) survive restarts/redeploys.
const SESSION_SECRET_FROM_ENV = Boolean((process.env.SESSION_SECRET || '').trim());
let SESSION_SECRET = (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

// Try to load a persisted file secret (file mode) synchronously so the
// Agency2FA manager (created later) gets the stable secret on most boots.
try {
  if (!SESSION_SECRET_FROM_ENV) {
    const _secretPath = path.join(path.resolve(__dirname, 'data'), 'session-secret.txt');
    if (fs.existsSync(_secretPath)) {
      const _fileSecret = fs.readFileSync(_secretPath, 'utf8').trim();
      if (_fileSecret.length >= 32) {
        SESSION_SECRET = _fileSecret;
      }
    }
  }
} catch {
  // best-effort; Postgres copy (if configured) is loaded async in startServer()
}
// Slice 54: key derivation + envelope encrypt/decrypt/detect live in
// server/dbEnvelope.ts (pure, key injected); env reading, persistence
// and boot fail-closed policy stay here.
const DB_ENCRYPTION_KEY = deriveDbEncryptionKey(process.env.DB_ENCRYPTION_KEY || '');

interface PostCommentRecord {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  createdAt: string;
}

interface SquarePostRecord {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  authorFlag: string;
  authorLevel: number;
  content: string;
  image?: string;
  roomId?: string;
  likes: number;
  likedBy: string[];
  comments: PostCommentRecord[];
  createdAt: string;
}

// FamilyRecord lives in src/types.ts (legacy fields + optional expanded fields).

interface ServerAppState {
  currentUserId: string;
  users: UserAccount[];
  rooms: VoiceRoom[];
  transfers: AgencyTransfer[];
  moderators: ModeratorRecord[];
  reports: ReportRecord[];
  tasks: DailyTask[];
  posts: SquarePostRecord[];
  families: FamilyRecord[];
  playOrders: PlayOrderRecord[];
  directMessages: DirectMessageRecord[];
  globalAnnouncement: string;
  maintenanceMode: boolean;
  ultraNightMode: boolean;
  streakDay: number;
  lastCheckInDate: string | null;
  agentInviteCount: number;
  hosts: AgencyHostRecord[];
  distributions: CommissionDistribution[];
  autoDistributeEnabled: boolean;
  agencyCommissionSplit: number;
  hostBonusPoolGold: number;
  invites: InviteLinkRecord[];
  agencyRequests: AgencyApplicationRequest[];
  userTaskState?: Record<string, Record<string, UserTaskRecord>>;
  userStreaks?: Record<string, UserStreakRecord>;
  coinLedger?: CoinLedgerEntry[];
  coinBets?: CoinBetRecord[];
  coinRounds?: CoinRoundRecord[];
  coinAutoBets?: import('./src/types.ts').CoinAutoBetRecord[];
  coinPrizePool?: import('./src/types.ts').CoinPrizePool;
  coinProgressClaims?: import('./src/types.ts').CoinProgressClaim[];
  coinGameSettings?: CoinGameSettings;
  giftCatalog?: GiftItem[];
  giftLog?: GiftLogEntry[];
  adminAuditLog?: AdminAuditEntry[];
  appliedMigrations?: string[];
  /** Owner-configured declared room-activity reward rules. */
  activityRewardSettings?: ActivityRewardSettings;
  /** Append-only log of automatic activity-reward grants (capped). */
  activityRewardGrants?: ActivityRewardGrant[];
  /** `${dayKey}:${userId}:${roomId}` -> today's per-room activity counters. */
  activityDaily?: Record<string, ActivityDailyRecord>;
  /** userId -> today's real-action counters + claimed family tasks. */
  familyTaskDaily?: Record<string, FamilyTaskDailyRecord>;
  /** Owner-configured recharge packages/agents/exchange rate (slice 5). */
  rechargeSettings?: RechargeSettings;
  /** Paid-recharge economy gate (slice 6): free faucets off by default. */
  economySettings?: EconomySettings;
  /** Slice 10 moderation: moderator action log + word-filter switch. */
  moderatorLog?: ModeratorActionEntry[];
  moderationSettings?: ModerationSettings;
  /** Slice 17: locked-room password grants `${roomId}:${userId}` -> expiry.
      Server-only: stripped from every client state sync. */
  roomAccessGrants?: RoomAccessRecord;
  /** Slice 17: room kick cooldowns `${roomId}:${userId}` -> expiry. Server-only. */
  roomKickUntil?: RoomAccessRecord;
  /** Slice 17: Web Push subscriptions by user id. Server-only. */
  pushSubscriptions?: PushSubscriptionStore;
  /** Slice 20: optional owner TOTP 2FA. Server-only; disabled by
      default and stripped from every client state sync. */
  ownerTotp?: OwnerTotpRecord;
}

// Slice 56: user-settings backfill + two-way block check live in
// server/userSettings.ts (pure); settings/block routes, persistence
// and broadcast stay here.

// ============================================================================
// GOOGLE PLAY BILLING — server verification + RTDN webhook (real payments)
// Slice 49: catalog + credit/refund decisions live in
// server/playBilling.ts (pure, state injected); env keys, OAuth,
// verification/consume HTTP and routes stay here.
// NEVER commit keys. Owner sets these in Railway Variables (see DEPLOY_PLAY_BILLING.md):
//   GOOGLE_PLAY_PACKAGE_NAME=com.riadchat.app
//   GOOGLE_PLAY_SERVICE_ACCOUNT_JSON={...}   (full JSON of the service account)
//   -- or split form --
//   GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL=...
//   GOOGLE_PLAY_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n..."
//   GOOGLE_PLAY_RTDN_SECRET=... (optional shared secret for webhook)
// ============================================================================
const PLAY_PACKAGE_NAME = (process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.riadchat.app').trim();

function playServiceAccount(): { clientEmail: string; privateKey: string } | null {
  const rawJson = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const j = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
      if (j.client_email && j.private_key) return { clientEmail: j.client_email, privateKey: j.private_key.replace(/\\n/g, '\n') };
    } catch { return null; }
  }
  const email = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL || '').trim();
  const key = (process.env.GOOGLE_PLAY_PRIVATE_KEY || '').trim();
  if (email && key) return { clientEmail: email, privateKey: key.replace(/\\n/g, '\n') };
  return null;
}
function isPlayConfigured(): boolean { return Boolean(playServiceAccount()); }
function b64url(input: Buffer | string): string {
  return Buffer.from(input as string).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
let playTokenCache: { token: string; exp: number } | null = null;
async function getPlayAccessToken(): Promise<string> {
  const sa = playServiceAccount();
  if (!sa) throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  if (playTokenCache && playTokenCache.exp > Date.now() + 60_000) return playTokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: sa.clientEmail,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(sa.privateKey);
  const jwt = `${signingInput}.${b64url(signature)}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(data.error_description || 'PLAY_TOKEN_FAILED');
  playTokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return data.access_token;
}
async function fetchPlayPurchase(productId: string, purchaseToken: string): Promise<Record<string, unknown>> {
  const token = await getPlayAccessToken();
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PLAY_PACKAGE_NAME)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String((data as { error?: { message?: string } }).error?.message || 'PLAY_VERIFY_FAILED'));
  return data;
}
async function consumePlayPurchase(productId: string, purchaseToken: string): Promise<void> {
  const token = await getPlayAccessToken();
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PLAY_PACKAGE_NAME)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`;
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('PLAY_CONSUME_FAILED');
}

// ── Overhaul slice 2: families (roles/chat/tasks/levels) + room activity
// rewards (declared rules). Slice 53: state backfill + daily family-task
// counters/views live in server/familyTasks.ts (pure, state injected);
// routes, claims, ledger grants and broadcast stay here.
const LEGACY_DEMO_USER_IDS = new Set([
  '10',
  '200016',
  '51115',
  '882001',
  '774100',
  '660500',
]);
const LEGACY_DEMO_HOST_IDS = new Set([
  'host-51115',
  'host-200016',
  'host-882001',
  'host-774100',
]);
const LEGACY_DEMO_TRANSFER_IDS = new Set(['tr-102', 'tr-103', 'tr-104', 'tr-105']);
const LEGACY_DEMO_REPORT_IDS = new Set(['rep-1', 'rep-2']);
const LEGACY_DEMO_DISTRIBUTION_IDS = new Set(['dist-101', 'dist-102']);

function createInitialUsers(): UserAccount[] {
  return [
    {
      id: '900',
      name: 'رياض | Riad',
      avatar: 'avatar_riad_1794519702310.jpg',
      role: 'OWNER',
      level: 1,
      xp: 0,
      svip: 0,
      aristocratTier: null,
      title: 'ملك المجد',
      country: 'اليمن',
      flag: '🇾🇪',
      gold: 0,
      diamonds: 0,
      charisma: 0,
      giftedGold: 0,
      following: 0,
      followers: 0,
      visitors: 0,
      isVerifiedAgent: true,
      isAdmin: true,
      ownedEntries: [],
      referralCode: 'RIYADH900',
    },
  ];
}

function createDefaultState(): ServerAppState {
  const users = createInitialUsers();
  const rooms: VoiceRoom[] = [];

  const hosts: AgencyHostRecord[] = [];

  const transfers: AgencyTransfer[] = [];
  const reports: ReportRecord[] = [];
  const distributions: CommissionDistribution[] = [];

  const tasks: DailyTask[] = [
    {
      id: 'task-1',
      title: 'تسجيل الدخول اليومي الملكي',
      description: 'افتح تطبيق مرح واستلم مكافأة الحضور اليومي',
      rewardGold: 500_000,
      rewardDiamonds: 25,
      progress: 1,
      target: 1,
      claimed: false,
    },
    {
      id: 'task-2',
      title: 'المشاركة في غرف الصوت',
      description: 'أرسل رسالة أو اعتلِ المايك في أي غرفة صوتية',
      rewardGold: 1_500_000,
      rewardDiamonds: 50,
      progress: 0,
      target: 1,
      claimed: false,
    },
    {
      id: 'task-3',
      title: 'جولة في ألعاب الحظ',
      description: 'العب جولة واحدة في فواكه الحظ أو عجلة المائدة',
      rewardGold: 3_000_000,
      rewardDiamonds: 100,
      progress: 0,
      target: 1,
      claimed: false,
    },
  ];

  return {
    currentUserId: '900',
    users,
    rooms,
    transfers,
    moderators: [],
    reports,
    tasks,
    posts: [],
    families: [],
    playOrders: [],
    directMessages: [],
    globalAnnouncement: '',
    maintenanceMode: false,
    ultraNightMode: false,
    streakDay: 0,
    lastCheckInDate: null,
    agentInviteCount: 0,
    hosts,
    distributions,
    autoDistributeEnabled: true,
    agencyCommissionSplit: 20,
    hostBonusPoolGold: 0,
    invites: [],
    agencyRequests: [],
    userTaskState: {},
    userStreaks: {},
    coinLedger: [],
    coinBets: [],
    coinRounds: [],
    giftLog: [],
    adminAuditLog: [],
    appliedMigrations: ['purge-legacy-demo-v1'],
    activityRewardSettings: { ...DEFAULT_ACTIVITY_REWARD_SETTINGS },
    activityRewardGrants: [],
    activityDaily: {},
    familyTaskDaily: {},
    roomAccessGrants: {},
    roomKickUntil: {},
    pushSubscriptions: {},
  };
}

interface AuthCredentialRecord {
  userId: string;
  email?: string;
  phone?: string;
  googleId?: string;
  facebookId?: string;
  supabaseUid?: string;
  passwordHash?: string;
  passwordSalt?: string;
  tokenVersion?: number;
}

interface RoomPasswordHashRecord {
  hash: string;
  salt: string;
}

interface PersistedDbPayload {
  schemaVersion: number;
  nextUserNumericId: number;
  state: ServerAppState;
  credentials: AuthCredentialRecord[];
  roomPasswordHashes?: Record<string, RoomPasswordHashRecord>;
  governance?: DataGovernanceState;
  notifications?: PersistedNotificationsState;
  ownerRecoveryAudit?: OwnerRecoveryAuditEntry[];
  /** Legacy deleted-games snapshot: kept opaque and untouched so old
   *  data never breaks boot or loses balances/ledger history. The
   *  two remaining coin games live in state.coinBets/coinRounds. */
  games?: unknown;
}

const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'riyadh-chat-db.json');
const SESSION_SECRET_FILE_PATH = path.join(DATA_DIR, 'session-secret.txt');

// Permanent persistence: when DATABASE_URL is set (Railway Postgres / Supabase / any Postgres),
// the whole state blob (users, rooms, posts, credentials incl. tokenVersion) is also saved
// to Postgres so it survives redeploys. When unset, local JSON file is used (fallback).
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();

// Fail fast in production: never silently generate/persist a session secret
// or fall back to an ephemeral local file when the operator forgot to
// configure the deployment. Local development keeps the file fallback.
if (IS_PRODUCTION) {
  const missing: string[] = [];
  if (!SESSION_SECRET_FROM_ENV) missing.push('SESSION_SECRET');
  if (!DATABASE_URL) missing.push('DATABASE_URL');
  if (missing.length > 0) {
    throw new Error(
      `[config] Refusing to start in production: missing required environment variable(s): ${missing.join(', ')}. ` +
        'Set them in the deployment environment (e.g. Railway Variables) and redeploy.'
    );
  }
}
let pgPool: Pool | null = null;
const APP_STATE_ROW_KEY = 'riads_state';
const SESSION_SECRET_ROW_KEY = 'session_secret';

// Root-cause persistence guard: until the server has finished bootstrapping
// (Postgres connect + persisted state applied), scheduled writes are no-ops.
// This kills the boot race where a default/file snapshot could overwrite
// Postgres before the real persisted state was loaded.
let dbBootstrapped = false;
// Slice 8: set when a plaintext payload was loaded while DB_ENCRYPTION_KEY is
// configured. schedulePersistDatabase() is a no-op before bootstrap, so the
// re-encryption write must be replayed once bootstrapping finishes.
let pendingEncryptionMigration = false;

async function initPostgresPool(): Promise<void> {
  if (!DATABASE_URL) return;
  try {
    const needsSsl =
      DATABASE_URL.includes('sslmode=require') ||
      (process.env.PGSSLMODE || '').toLowerCase() === 'require';
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      max: 5,
    });
    await pgPool.query('SELECT 1');
    await pgPool.query(
      'CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())'
    );
    console.log('[DB] Postgres connected (mode=postgres)');
  } catch (err) {
    try {
      await pgPool?.end();
    } catch {}
    pgPool = null;
    if (IS_PRODUCTION) {
      // A configured-but-unreachable production database must stop the
      // boot, not silently run on an ephemeral file that loses data.
      throw new Error('[DB] Postgres init failed in production; refusing file-mode fallback.', {
        cause: err,
      });
    }
    console.error('[DB] Postgres init failed, falling back to file mode:', err);
  }
}

async function pgUpsertRow(key: string, value: string): Promise<void> {
  if (!pgPool) return;
  await pgPool.query(
    'INSERT INTO app_state (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()',
    [key, value]
  );
}

async function pgLoadRow(key: string): Promise<string | null> {
  if (!pgPool) return null;
  try {
    const result = await pgPool.query('SELECT value FROM app_state WHERE key = $1', [key]);
    const v = result.rows?.[0]?.value;
    return typeof v === 'string' ? v : null;
  } catch (err) {
    console.error('[DB] Postgres load failed:', err);
    return null;
  }
}

function persistSessionSecretFile(): void {
  if (SESSION_SECRET_FROM_ENV) return;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(SESSION_SECRET_FILE_PATH, SESSION_SECRET, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(SESSION_SECRET_FILE_PATH, 0o600); } catch {}
  } catch {}
}

async function restoreSessionSecretFromPostgres(): Promise<void> {
  if (SESSION_SECRET_FROM_ENV || !pgPool) return;
  const stored = await pgLoadRow(SESSION_SECRET_ROW_KEY);
  if (stored && stored.trim().length >= 32) {
    const candidate = stored.trim();
    if (candidate !== SESSION_SECRET) {
      SESSION_SECRET = candidate;
      try { agency2faManager.updateSecret(SESSION_SECRET); } catch {}
      console.log('[DB] Restored persisted session secret from Postgres');
      persistSessionSecretFile();
      return;
    }
    return;
  }
  // First run with Postgres: persist current (file or random) secret
  await pgUpsertRow(SESSION_SECRET_ROW_KEY, SESSION_SECRET).catch((e) => console.error('[DB] persist secret failed:', e));
  persistSessionSecretFile();
}

function createDefaultGovernanceState(): DataGovernanceState {
  return {
    readOnlyAutomationMode: true,
    alertWebhookUrl: (process.env.ALERT_WEBHOOK_URL || '').trim(),
    backupWebhookUrl: (process.env.BACKUP_WEBHOOK_URL || '').trim(),
    appliedMigrations: [],
    lastDryRuns: {},
    lastRestoreDrill: null,
    lastOffsitePushAt: null,
    lastOffsitePushBackupId: null,
    lastOffsitePushOk: null,
    lastOffsitePushAttempts: null,
    lastOffsitePushError: null,
    lastOffsitePushAttemptAt: null,
    archivedRooms: [],
    archivedModerators: [],
  };
}

let governanceState: DataGovernanceState = createDefaultGovernanceState();
let lastStressTestReport: StressTestReport | null = null;

const RAW_ENV_ADMIN_EMAIL = normalizeEmail(process.env.PRIMARY_ADMIN_EMAIL || '');
const PRIMARY_ADMIN_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(RAW_ENV_ADMIN_EMAIL)
  ? RAW_ENV_ADMIN_EMAIL
  : 'rrrrrrrrrr2030r@gmail.com';
const ENV_PRIMARY_ADMIN_PASSWORD = (process.env.PRIMARY_ADMIN_PASSWORD || '').trim();

let roomPasswordHashes: Record<string, RoomPasswordHashRecord> = {};

function migrateLegacyRoomPasswords(state: ServerAppState): boolean {
  let changed = false;
  for (const room of state.rooms) {
    if (typeof room.password === 'string') {
      const clean = room.password.trim();
      if (clean && !roomPasswordHashes[room.id]) {
        roomPasswordHashes[room.id] = hashPassword(clean);
      }
      delete room.password;
      changed = true;
    }
    const hasHash = Boolean(roomPasswordHashes[room.id]);
    if (room.hasPassword !== hasHash) {
      room.hasPassword = hasHash;
      changed = true;
    }
    if (hasHash && !room.isLocked) {
      room.isLocked = true;
      changed = true;
    }
  }
  return changed;
}

function buildDefaultCredentials(users: UserAccount[]): AuthCredentialRecord[] {
  const creds: AuthCredentialRecord[] = [];
  const ownerPass = ENV_PRIMARY_ADMIN_PASSWORD ? hashPassword(ENV_PRIMARY_ADMIN_PASSWORD) : null;
  for (const u of users) {
    if (u.id === PRIMARY_ADMIN_ID) {
      u.email = PRIMARY_ADMIN_EMAIL;
      u.phone = u.phone || '+966500000900';
      u.authProvider = u.authProvider || 'email';
      u.referralCode = u.referralCode || 'RIYADH900';
      creds.push({
        userId: u.id,
        email: PRIMARY_ADMIN_EMAIL,
        phone: u.phone,
        ...(ownerPass
          ? { passwordHash: ownerPass.hash, passwordSalt: ownerPass.salt }
          : {}),
      });
    } else {
      const email = u.email || `user${u.id}@riadchat.app`;
      u.email = email;
      u.referralCode = u.referralCode || `RIAD-${u.id}`;
      u.authProvider = u.authProvider || 'email';
      // Never seed hardcoded default passwords for non-owner accounts
      creds.push({
        userId: u.id,
        email,
      });
    }
  }
  return creds;
}

function syncPrimaryOwnerCredentials(state: ServerAppState, creds: AuthCredentialRecord[]): boolean {
  let changed = false;
  const ownerUser = state.users.find((u) => u.id === PRIMARY_ADMIN_ID);
  if (ownerUser) {
    if (ownerUser.email !== PRIMARY_ADMIN_EMAIL) {
      ownerUser.email = PRIMARY_ADMIN_EMAIL;
      changed = true;
    }
    if (!ownerUser.phone) {
      ownerUser.phone = '+966500000900';
      changed = true;
    }
    if (!ownerUser.referralCode) {
      ownerUser.referralCode = 'RIYADH900';
      changed = true;
    }
  }

  // Ensure no non-owner credential claims the primary owner email
  for (const c of creds) {
    if (c.userId !== PRIMARY_ADMIN_ID && c.email === PRIMARY_ADMIN_EMAIL) {
      c.email = `user${c.userId}@riadchat.app`;
      changed = true;
    }
  }

  const existingOwnerCred = creds.find((c) => c.userId === PRIMARY_ADMIN_ID);
  if (!existingOwnerCred) {
    const ownerPass = ENV_PRIMARY_ADMIN_PASSWORD ? hashPassword(ENV_PRIMARY_ADMIN_PASSWORD) : null;
    creds.unshift({
      userId: PRIMARY_ADMIN_ID,
      email: PRIMARY_ADMIN_EMAIL,
      phone: ownerUser?.phone || '+966500000900',
      ...(ownerPass ? { passwordHash: ownerPass.hash, passwordSalt: ownerPass.salt } : {}),
    });
    changed = true;
  } else {
    if (existingOwnerCred.email !== PRIMARY_ADMIN_EMAIL) {
      existingOwnerCred.email = PRIMARY_ADMIN_EMAIL;
      changed = true;
    }
    // Only overwrite the persisted owner hash when PRIMARY_ADMIN_PASSWORD is explicitly configured in env
    if (
      ENV_PRIMARY_ADMIN_PASSWORD &&
      (!existingOwnerCred.passwordHash ||
        !existingOwnerCred.passwordSalt ||
        !verifyPassword(
          ENV_PRIMARY_ADMIN_PASSWORD,
          existingOwnerCred.passwordHash,
          existingOwnerCred.passwordSalt
        ))
    ) {
      const ownerPass = hashPassword(ENV_PRIMARY_ADMIN_PASSWORD);
      existingOwnerCred.passwordHash = ownerPass.hash;
      existingOwnerCred.passwordSalt = ownerPass.salt;
      changed = true;
    }
  }
  return changed;
}

function isOwnerPasswordClaimRequired(): boolean {
  // Fail-closed: never advertise or permit an HTTP owner-claim bootstrap.
  // The owner password is provisioned only via PRIMARY_ADMIN_PASSWORD in the
  // deployment environment (Railway Variables); email recovery remains below.
  void ENV_PRIMARY_ADMIN_PASSWORD;
  return false;
}

let serverState: ServerAppState = createDefaultState();
let authCredentials: AuthCredentialRecord[] = buildDefaultCredentials(serverState.users);
let nextUserNumericId = 1001;

function purgeLegacyDemoRecords(
  state: ServerAppState,
  creds: AuthCredentialRecord[]
): boolean {
  // One-time migration: after it is stamped, demo id lists never delete
  // again, so a future real user who reaches a legacy numeric id is safe.
  if ((state.appliedMigrations || []).includes('purge-legacy-demo-v1')) {
    ensureOverhaulState(state);
    return false;
  }
  const credByUser = new Map(creds.map((c) => [c.userId, c]));
  const isRealAccount = (u: UserAccount): boolean => {
    const cred = credByUser.get(u.id);
    if (cred?.passwordHash) return true;
    const email = (cred?.email || u.email || '').toLowerCase();
    if (email && !email.endsWith('@riadchat.app')) return true;
    if (u.createdAt) return true;
    return false;
  };
  const demoUserIds = new Set(
    state.users.filter((u) => LEGACY_DEMO_USER_IDS.has(u.id) && !isRealAccount(u)).map((u) => u.id)
  );

  state.users = state.users.filter((u) => !demoUserIds.has(u.id));

  if (!state.users.some((u) => u.id === PRIMARY_ADMIN_ID)) {
    state.users.unshift(...createInitialUsers());
  }
  const validUserIds = new Set(state.users.map((u) => u.id));
  if (!validUserIds.has(state.currentUserId)) {
    state.currentUserId = PRIMARY_ADMIN_ID;
  }

  state.rooms = state.rooms
    .filter((r) => {
      if (LEGACY_DEMO_ROOM_IDS.has(r.id) && demoUserIds.has(r.ownerId)) return false;
      if (demoUserIds.has(r.ownerId)) return false;
      // Untouched seeded official room: remove only when it carries no real
      // activity (no members, no seated users, only the seed message).
      if (
        r.id === 'room-900' &&
        (r.membershipCount || 0) === 0 &&
        !(r.seats || []).some((seat) => seat.userId) &&
        (r.messages || []).every((m) => m.id === 'm1') &&
        (r.heat || 0) === 0
      ) return false;
      return true;
    })
    .map((r) => {
      const cleanedMessages = (r.messages || []).filter((m) => !demoUserIds.has(m.senderId));
      const cleanedSeats = (r.seats || []).map((seat) =>
        seat.userId && demoUserIds.has(seat.userId)
          ? { ...seat, userId: null, userName: null, avatar: null, isSpeaking: false }
          : seat
      );
      const fixedListeners = r.id === 'room-900' && r.listeners === 3653 ? 0 : r.listeners;
      return {
        ...r,
        listeners: fixedListeners,
        seats: cleanedSeats,
        messages: cleanedMessages,
        bannedUserIds: (r.bannedUserIds || []).filter((id) => !demoUserIds.has(id)),
        kickedUserIds: (r.kickedUserIds || []).filter((id) => !demoUserIds.has(id)),
      };
    });
  const validRoomIds = new Set(state.rooms.map((r) => r.id));
  for (const roomId of Object.keys(roomPasswordHashes)) {
    if (!validRoomIds.has(roomId)) {
      delete roomPasswordHashes[roomId];
      }
  }

  state.hosts = state.hosts.filter((h) => {
    if (LEGACY_DEMO_HOST_IDS.has(h.id) && demoUserIds.has(h.userId)) return false;
    if (demoUserIds.has(h.userId)) return false;
    if (
      h.id === 'host-900' &&
      !validRoomIds.has(h.roomId) &&
      (h.hoursLive || 0) === 0 &&
      (h.giftsReceivedGold || 0) === 0 &&
      (h.pendingCommissionGold || 0) === 0
    ) return false;
    return true;
  });

  const filterCount = <T,>(arr: T[], keep: (item: T) => boolean): T[] => {
    const next = arr.filter(keep);
    return next;
  };
  state.transfers = filterCount(state.transfers, (t) =>
    !(LEGACY_DEMO_TRANSFER_IDS.has(t.id) && demoUserIds.has(t.recipientId)) && !demoUserIds.has(t.recipientId));
  state.reports = filterCount(state.reports, (rep) =>
    !(LEGACY_DEMO_REPORT_IDS.has(rep.id) && demoUserIds.has(rep.targetId)) && !demoUserIds.has(rep.targetId));
  state.distributions = filterCount(state.distributions, (d) => !LEGACY_DEMO_DISTRIBUTION_IDS.has(d.id));
  state.posts = filterCount(state.posts || [], (post) => !demoUserIds.has(post.authorId));
  state.directMessages = filterCount(state.directMessages || [], (dm) =>
    !demoUserIds.has(dm.senderId) && !(dm.recipientId && demoUserIds.has(dm.recipientId)));
  state.families = filterCount(state.families || [], (f) => !demoUserIds.has(f.ownerId))
    .map((f) => ({ ...f, memberIds: (f.memberIds || []).filter((id) => !demoUserIds.has(id)) }));
  state.invites = filterCount(state.invites || [], (inv) =>
    !demoUserIds.has(inv.inviterId) && !(inv.code === 'RIYADH900' && !validRoomIds.has(inv.roomId || '')));
  state.agencyRequests = filterCount(state.agencyRequests || [], (r) => !demoUserIds.has(r.userId));
  state.playOrders = filterCount(state.playOrders || [], (o) => !demoUserIds.has(o.userId));
  for (const record of [state.userTaskState, state.userStreaks]) {
    if (!record) continue;
    for (const key of Object.keys(record)) {
      if (demoUserIds.has(key)) {
        delete record[key];
          }
    }
  }

  for (let i = creds.length - 1; i >= 0; i--) {
    if (demoUserIds.has(creds[i].userId)) creds.splice(i, 1);
  }

  if (state.globalAnnouncement === 'مرحباً بكم في الانطلاقة الرسمية لتطبيق رياض شات — أنشئ حسابك وغرفتك الصوتية الآن!') {
    state.globalAnnouncement = '';
  }

  state.appliedMigrations = [...(state.appliedMigrations || []), 'purge-legacy-demo-v1'];
  ensureOverhaulState(state);
  return true;
}

// Legacy deleted-games data as loaded from disk/Postgres. It is never
// parsed, exposed or executed again — only carried through saves and
// backups untouched so balances and financial history are preserved.
let persistedGamesSnapshot: unknown = null;
function currentGamesSnapshot(): unknown {
  return persistedGamesSnapshot;
}

function buildEncryptedPayload(): string {
  migrateLegacyRoomPasswords(serverState);
  const payload: PersistedDbPayload = {
    schemaVersion: 4,
    nextUserNumericId,
    state: serverState,
    credentials: authCredentials,
    roomPasswordHashes,
    governance: governanceState,
    notifications: liveNotificationManager.exportState(),
    ownerRecoveryAudit: ownerRecoveryManager.exportAuditLog(),
    games: currentGamesSnapshot(),
  };
  return encryptDatabasePayload(JSON.stringify(payload), DB_ENCRYPTION_KEY);
}

function persistDatabaseNow() {
  if (!dbBootstrapped) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    try {
      fs.chmodSync(DATA_DIR, 0o700);
    } catch {
      // Ignore chmod errors on platforms without POSIX mode support
    }
    const serialized = buildEncryptedPayload();
    const tmpPath = `${DB_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Ignore chmod error
    }
    fs.renameSync(tmpPath, DB_FILE_PATH);
    try {
      fs.chmodSync(DB_FILE_PATH, 0o600);
    } catch {
      // Ignore chmod error
    }
    persistSessionSecretFile();
    if (pgPool) {
      pgUpsertRow(APP_STATE_ROW_KEY, serialized).catch((e) =>
        console.error('Failed to persist state to Postgres:', e)
      );
      if (!SESSION_SECRET_FROM_ENV) {
        pgUpsertRow(SESSION_SECRET_ROW_KEY, SESSION_SECRET).catch((e) =>
          console.error('Failed to persist session secret to Postgres:', e)
        );
        persistSessionSecretFile();
      }
    }
  } catch (err) {
    console.error('Failed to persist Riyadh Chat database:', err);
  }
}

// Awaited variant: the HTTP response is not sent until the state is durable
// in Postgres (and the local file). Mutating endpoints use this so a
// post/login can never be acknowledged and then lost on restart.
async function persistDatabaseNowAsync(): Promise<void> {
  if (!dbBootstrapped) return;
  const serialized = buildEncryptedPayload();
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const tmpPath = `${DB_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, DB_FILE_PATH);
  } catch (err) {
    console.error('Failed to persist Riyadh Chat database (file):', err);
  }
  persistSessionSecretFile();
  if (pgPool) {
    try {
      await pgUpsertRow(APP_STATE_ROW_KEY, serialized);
    } catch (err) {
      console.error('Failed to persist state to Postgres:', err);
    }
    if (!SESSION_SECRET_FROM_ENV) {
      await pgUpsertRow(SESSION_SECRET_ROW_KEY, SESSION_SECRET).catch((e) =>
        console.error('Failed to persist session secret to Postgres:', e)
      );
    }
  }
}

const stateIndexManager = new StateIndexManager<UserAccount, VoiceRoom, InviteLinkRecord>();
const writeBatchPool = new WriteBatchPool(() => {
  persistDatabaseNow();
}, 150);

const dataProtectionManager = new DataProtectionManager({
  dataDir: DATA_DIR,
  encodePayload: (plaintext) => ({
    body: encryptDatabasePayload(plaintext, DB_ENCRYPTION_KEY),
    encrypted: Boolean(DB_ENCRYPTION_KEY),
  }),
  decodePayload: (raw) => decodeBackupPayload(raw, DB_ENCRYPTION_KEY),
});

let agency2faManager = new Agency2FAManager(SESSION_SECRET);
const requireAgency2FA = agency2faManager.createMiddleware<AuthedRequest>();
const liveNotificationManager = new LiveNotificationManager();
const ownerRecoveryManager = new OwnerRecoveryManager();
const trafficSurgeProtector = new TrafficSurgeProtector({
  maxPerIpPerMinute: 180,
  maxConcurrentInFlight: 90,
});

function buildCurrentBackupPayload(): Record<string, unknown> {
  return {
    schemaVersion: 4,
    nextUserNumericId,
    state: serverState,
    credentials: authCredentials,
    roomPasswordHashes,
    governance: governanceState,
    notifications: liveNotificationManager.exportState(),
    ownerRecoveryAudit: ownerRecoveryManager.exportAuditLog(),
    games: currentGamesSnapshot(),
  };
}

// Shared applier for a decrypted payload (used by both file and Postgres loads).
// Returns true when a non-empty persisted state was applied.
function applyParsedDatabasePayload(
  parsed: Partial<PersistedDbPayload>,
  wasEncrypted: boolean
): boolean {
  try {
    if (parsed && parsed.state && Array.isArray(parsed.state.users) && parsed.state.users.length > 0) {
      const defaults = createDefaultState();
      serverState = {
        ...defaults,
        ...parsed.state,
        invites: Array.isArray(parsed.state.invites) ? parsed.state.invites : defaults.invites,
        agencyRequests: Array.isArray(parsed.state.agencyRequests)
          ? parsed.state.agencyRequests
          : [],
        directMessages: Array.isArray((parsed.state as Partial<ServerAppState>).directMessages)
          ? ((parsed.state as Partial<ServerAppState>).directMessages as DirectMessageRecord[])
              .filter((dm) => dm && typeof dm.id === 'string' && typeof dm.text === 'string')
              .map((dm) => ({
                ...dm,
                senderId: typeof dm.senderId === 'string' ? dm.senderId : '',
                senderName: typeof dm.senderName === 'string' ? dm.senderName : '',
                senderAvatar: typeof dm.senderAvatar === 'string' ? dm.senderAvatar : '',
                createdAt: typeof dm.createdAt === 'string' ? dm.createdAt : new Date(0).toISOString(),
                read: Boolean(dm.read),
              }))
              .slice(0, 500)
          : [],
        families: Array.isArray((parsed.state as Partial<ServerAppState>).families)
          ? ((parsed.state as Partial<ServerAppState>).families as FamilyRecord[])
          : [],
        playOrders: Array.isArray((parsed.state as Partial<ServerAppState>).playOrders)
          ? ((parsed.state as Partial<ServerAppState>).playOrders as PlayOrderRecord[])
          : [],
        // Slice 17 fields: absent in older state -> empty; present but
        // expired/invalid entries are dropped at load (boot cleanup).
        roomAccessGrants: sanitizeRoomAccessRecord(
          (parsed.state as Partial<ServerAppState>).roomAccessGrants,
          ROOM_ACCESS_GRANT_MS
        ),
        roomKickUntil: sanitizeRoomAccessRecord(
          (parsed.state as Partial<ServerAppState>).roomKickUntil,
          ROOM_KICK_COOLDOWN_MS
        ),
        pushSubscriptions: sanitizePushSubscriptions(
          (parsed.state as Partial<ServerAppState>).pushSubscriptions
        ),
        // Slice 20: owner TOTP record; absent/invalid -> disabled.
        ownerTotp: sanitizeOwnerTotpRecord(
          (parsed.state as Partial<ServerAppState>).ownerTotp
        ),
        posts: Array.isArray((parsed.state as Partial<ServerAppState>).posts)
          ? ((parsed.state as Partial<ServerAppState>).posts as SquarePostRecord[]).map((pt) => ({ ...pt, comments: Array.isArray((pt as SquarePostRecord).comments) ? (pt as SquarePostRecord).comments : [] }))
              .filter((pt) => pt && typeof pt.id === 'string' && typeof pt.content === 'string')
              .map((pt) => ({
                ...pt,
                authorId: typeof pt.authorId === 'string' ? pt.authorId : '',
                authorName: typeof pt.authorName === 'string' ? pt.authorName : '',
                authorAvatar: typeof pt.authorAvatar === 'string' ? pt.authorAvatar : '',
                authorFlag: typeof pt.authorFlag === 'string' ? pt.authorFlag : '',
                authorLevel: Number.isFinite(Number(pt.authorLevel)) ? Number(pt.authorLevel) : 1,
                likedBy: Array.isArray(pt.likedBy)
                  ? pt.likedBy.filter((id) => typeof id === 'string')
                  : [],
                likes: Array.isArray(pt.likedBy)
                  ? pt.likedBy.length
                  : Number.isFinite(Number(pt.likes))
                    ? Number(pt.likes)
                    : 0,
                createdAt: typeof pt.createdAt === 'string' ? pt.createdAt : new Date(0).toISOString(),
              }))
              .slice(0, 500)
          : [],
      };
      roomPasswordHashes =
        parsed.roomPasswordHashes && typeof parsed.roomPasswordHashes === 'object'
          ? { ...parsed.roomPasswordHashes }
          : {};
      if (parsed.governance && typeof parsed.governance === 'object') {
        governanceState = {
          ...createDefaultGovernanceState(),
          ...parsed.governance,
          alertWebhookUrl:
            parsed.governance.alertWebhookUrl || (process.env.ALERT_WEBHOOK_URL || '').trim(),
          backupWebhookUrl:
            parsed.governance.backupWebhookUrl || (process.env.BACKUP_WEBHOOK_URL || '').trim(),
        };
      }
      if (parsed.notifications && typeof parsed.notifications === 'object') {
        liveNotificationManager.load(parsed.notifications);
      }
      if (Array.isArray(parsed.ownerRecoveryAudit)) {
        ownerRecoveryManager.loadAuditLog(parsed.ownerRecoveryAudit);
      }
      persistedGamesSnapshot =
        parsed.games && typeof parsed.games === 'object' ? parsed.games : null;
      // Migrate the daily game task text to the two remaining games.
      const gameTask = serverState.tasks.find((t) => t.id === 'task-3');
      if (gameTask) gameTask.description = 'العب جولة واحدة في فواكه الحظ أو عجلة المائدة';
      ensureUserReferralMetadata(serverState, PRIMARY_ADMIN_ID);
      let roomMessagesDeduped = false;
      serverState.rooms.forEach((r) => {
        // Slice 57: legacy rooms may persist totalMics=20 with an
        // empty/missing seats array (empty seat stage in the room).
        normalizeRoomSeats(r);
        const before = (r.messages || []).length;
        r.messages = dedupRoomMessages(r.messages || []);
        if (r.messages.length !== before) roomMessagesDeduped = true;
      });
      if (Array.isArray(parsed.credentials) && parsed.credentials.length > 0) {
        authCredentials = parsed.credentials;
      } else {
        authCredentials = buildDefaultCredentials(serverState.users);
      }
      const demoPurged = purgeLegacyDemoRecords(serverState, authCredentials);
      ensureSlice2State(serverState);
      const roomPasswordsMigrated = migrateLegacyRoomPasswords(serverState);
      // Guarantee primary admin (ID 900) stays bound to configured owner email & persisted/env hash
      const ownerUpdated = syncPrimaryOwnerCredentials(serverState, authCredentials);
      const maxNumeric = serverState.users.reduce((max, u) => {
        const n = Number(u.id);
        return Number.isFinite(n) && n < 500000 ? Math.max(max, n) : max;
      }, 1000);
      const parsedNextId = Number(parsed.nextUserNumericId) || 1001;
      nextUserNumericId = Math.max(
        parsedNextId < 200000 ? parsedNextId : 1001,
        maxNumeric + 1,
        1001
      );
      const needsEncryptionMigration = Boolean(DB_ENCRYPTION_KEY && !wasEncrypted);
      if (needsEncryptionMigration) pendingEncryptionMigration = true;
      if (
        demoPurged ||
        ownerUpdated ||
        roomPasswordsMigrated ||
        roomMessagesDeduped ||
        needsEncryptionMigration ||
        Number(parsed.schemaVersion) < 4
      ) {
        schedulePersistDatabase();
      }
      return true;
    }
    return false;
  } catch (err) {
    console.warn('Could not apply persisted DB payload:', err);
    return false;
  } finally {
    stateIndexManager.rebuild(serverState);
  }
}

function loadPersistedDatabase() {
  let rawOnDisk = '';
  try {
    if (!fs.existsSync(DB_FILE_PATH)) {
      ensureSlice2State(serverState);
      ensureUserReferralMetadata(serverState, PRIMARY_ADMIN_ID);
      migrateLegacyRoomPasswords(serverState);
      stateIndexManager.rebuild(serverState);
      // NOTE: no early schedulePersistDatabase() here. The pre-bootstrap write
      // could overwrite Postgres with a default snapshot. The initial state is
      // seeded in startServer() only after the Postgres bootstrap completes.
      return;
    }
    rawOnDisk = fs.readFileSync(DB_FILE_PATH, 'utf8');
    const { parsed, wasEncrypted } = decryptDatabasePayload<Partial<PersistedDbPayload>>(rawOnDisk, DB_ENCRYPTION_KEY);
    applyParsedDatabasePayload(parsed, wasEncrypted);
  } catch (err) {
    // Slice 8 fail-closed: an encrypted state file that cannot be decrypted
    // (missing/wrong DB_ENCRYPTION_KEY) must stop the boot. Falling back to
    // fresh defaults would let the first save overwrite the encrypted state
    // and destroy every account.
    if (rawOnDisk && isEncryptedDbEnvelope(rawOnDisk)) {
      throw new Error(
        'Encrypted database file detected but it could not be decrypted. ' +
          'Restore the correct DB_ENCRYPTION_KEY and restart; refusing to boot ' +
          'with fresh defaults so the encrypted state is not overwritten.'
      );
    }
    console.warn('Could not load persisted DB, using fresh defaults:', err);
    stateIndexManager.rebuild(serverState);
  }
}

function schedulePersistDatabase() {
  stateIndexManager.rebuild(serverState);
  // No-op before bootstrap: prevents a pre-bootstrap snapshot from being
  // coalesced into Postgres before the persisted state is loaded.
  if (!dbBootstrapped) return;
  writeBatchPool.scheduleWrite();
}

loadPersistedDatabase();

// Slice 14: flush the coalesced write-batch on shutdown so the last
// <150ms of mutations (coin games, ledger) survive a restart
// instead of reverting to the previous snapshot.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    try { persistDatabaseNow(); } catch { /* already logged inside */ }
    process.exit(0);
  });
}

// Pending SMS OTP codes (5-minute expiry)
const pendingOtpStore = new Map<string, { code: string; expiresAt: number; attempts: number }>();

const SERVER_STARTED_AT = Date.now();
function computeServerBuildVersion(): string {
  try {
    const distIndex = path.resolve(__dirname, 'dist', 'index.html');
    if (fs.existsSync(distIndex)) {
      const html = fs.readFileSync(distIndex, 'utf8');
      const digest = crypto.createHash('sha1').update(html).digest('hex').slice(0, 10);
      return `2.5.${digest}`;
    }
  } catch {
    // fallback to startup timestamp version in dev mode
  }
  return `2.5.dev-${SERVER_STARTED_AT}`;
}
const SERVER_BUILD_VERSION = computeServerBuildVersion();

// Approved Marah icon (embedded in icon.svg) — the old /assets/*.png
// files are not in the deployed bundle and rendered as broken images.
const DEFAULT_USER_AVATARS = ['/icon.svg'];

// Slice 57: id allocation + user sanitization live in
// server/userIdentity.ts (pure; corrupt records sanitized there).
function allocateUniqueUserId(): string {
  const allocated = allocateUniqueUserIdFrom(serverState.users, nextUserNumericId);
  nextUserNumericId = allocated.nextUserNumericId;
  return allocated.id;
}


function ensurePersonalRoom(user: UserAccount): VoiceRoom | null {
  const personalId = `room-personal-${user.id}`;
  const exists = serverState.rooms.some((r) => r.id === personalId || r.ownerId === user.id);
  if (exists) return null;
  const room = buildPersonalRoom(user);
  serverState.rooms = [room, ...serverState.rooms];
  schedulePersistDatabase();
  return room;
}

function createNewRegisteredUser(params: {
  name: string;
  email?: string;
  phone?: string;
  avatar?: string;
  authProvider: 'email' | 'google' | 'facebook' | 'phone' | 'supabase';
  password?: string;
  googleId?: string;
  facebookId?: string;
  supabaseUid?: string;
  referralCode?: string;
}): {
  user: UserAccount;
  referralResult: ReturnType<typeof applyReferralOnRegistration>;
} {
  const id = allocateUniqueUserId();
  const personalCode = `RIAD-${id}`;
  const cleanName = params.name.trim().slice(0, 32) || `عضو ${id}`;
  const avatar =
    params.avatar || DEFAULT_USER_AVATARS[Number(id) % DEFAULT_USER_AVATARS.length];

  const user: UserAccount = {
    id,
    name: cleanName,
    avatar,
    role: 'USER',
    level: 1,
    xp: 120,
    svip: 0,
    aristocratTier: null,
    title: 'عضو جديد',
    country: 'السعودية',
    flag: '🇸🇦',
    // Paid-recharge economy (slice 6/9): no free starting balance unless
    // the owner explicitly enables free rewards.
    gold: freeRewardsEnabled(serverState) ? 250_000 : 0,
    diamonds: freeRewardsEnabled(serverState) ? 25 : 0,
    charisma: 10,
    giftedGold: 0,
    following: 0,
    followers: 0,
    visitors: 1,
    isVerifiedAgent: false,
    isAdmin: false,
    isBanned: false,
    ownedEntries: [],
    email: params.email ? normalizeEmail(params.email) : undefined,
    phone: params.phone ? normalizePhone(params.phone) : undefined,
    authProvider: params.authProvider,
    referralCode: personalCode,
    referralCount: 0,
    referralRewardsGold: 0,
    createdAt: new Date().toISOString(),
  };

  serverState.users.push(user);

  const cred: AuthCredentialRecord = {
    userId: user.id,
    email: user.email,
    phone: user.phone,
    googleId: params.googleId,
    facebookId: params.facebookId,
    supabaseUid: params.supabaseUid,
  };
  if (params.password) {
    const hashed = hashPassword(params.password);
    cred.passwordHash = hashed.hash;
    cred.passwordSalt = hashed.salt;
  }
  authCredentials.push(cred);

  // Auto-create permanent personal referral invite record for the new user
  serverState.invites = [
    {
      code: personalCode,
      inviterId: user.id,
      inviterName: user.name,
      uses: 0,
      rewardGold: 1_000_000,
      createdAt: 'الآن',
    },
    ...serverState.invites,
  ].slice(0, 80);

  // Auto-create the new user's personal room (empty, clean, with his number)
  ensurePersonalRoom(user);

  const referralResult = applyReferralOnRegistration(serverState, user, params.referralCode, freeRewardsEnabled(serverState));
  schedulePersistDatabase();

  return { user, referralResult };
}

// Idempotency cache preventing duplicate credit on retries/double-clicks
const idempotencyCache = new Map<
  string,
  { status: number; body: Record<string, unknown>; createdAt: number }
>();

function getUserTokenVersion(uid: string): number {
  const cred = authCredentials.find((c) => c.userId === uid);
  const v = Number(cred?.tokenVersion || 1);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
}

// Slice 15: session tokens/cookies live in server/session.ts. The secret
// and token-version are read through callbacks (both can change at boot).
const {
  signToken, verifyToken, parseCookies, isRequestHttps, setSessionCookie, clearSessionCookie,
  extractSessionToken, resolveOptionalViewerId: resolveViewerIdWithBanCheck,
} = createSession({
  getSecret: () => SESSION_SECRET,
  cookieName: SESSION_COOKIE_NAME,
  getTokenVersion: getUserTokenVersion,
});

interface AuthedRequest extends Request {
  authUser?: UserAccount;
  authViaCookie?: boolean;
}

function isAccountBanned(userId: string): boolean {
  if (userId === PRIMARY_ADMIN_ID) return false;
  const user = serverState.users.find((u) => u.id === userId);
  return Boolean(user?.isBanned);
}

function resolveOptionalViewerId(req: Request): string | null {
  return resolveViewerIdWithBanCheck(req, isAccountBanned);
}

// Slice 16/17: room access control lives in server/roomAccess.ts
// (grants, kick cooldowns, manager/ban/members-only/password checks,
// client sanitization). Slice 17 persists grants/cooldowns inside the
// encrypted server state, so they survive restarts; the store
// callbacks read the current state object per call (restore/reset
// replace it) and every mutation schedules a state save.
function ensureRoomAccessRecord(field: 'roomAccessGrants' | 'roomKickUntil'): RoomAccessRecord {
  const current = serverState[field];
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    serverState[field] = {};
  }
  return serverState[field] as RoomAccessRecord;
}
const {
  isRoomManagerUser, grantRoomAccess, revokeRoomAccess, markRoomKick,
  clearUserRoomAccess, checkRoomAccess, sanitizeRoomForClient, pruneRoomAccess,
} = createRoomAccess({
  primaryAdminId: () => PRIMARY_ADMIN_ID,
  hasRoomPassword: (roomId) => Boolean(roomPasswordHashes[roomId]),
  findUser: (userId) => serverState.users.find((u) => u.id === userId),
  grantsStore: () => ensureRoomAccessRecord('roomAccessGrants'),
  kickStore: () => ensureRoomAccessRecord('roomKickUntil'),
  onChanged: () => schedulePersistDatabase(),
});
// Boot cleanup of anything expired while the server was down (state
// loaded from disk was already sanitized; this also covers defaults).
pruneRoomAccess();

// Slice 17/18: Web Push subscription storage + real sending (see
// server/webPush.ts). Records live in the encrypted state, keyed by
// user, and are stripped from client state sync below. The sender
// no-ops until VAPID configuration is complete and valid.
const pushSubscriptions = createPushSubscriptionStore({
  store: () => {
    const current = serverState.pushSubscriptions;
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      serverState.pushSubscriptions = {};
    }
    return serverState.pushSubscriptions as PushSubscriptionStore;
  },
  onChanged: () => schedulePersistDatabase(),
});
// Slice 20: optional owner TOTP 2FA (server/ownerTotp.ts). Disabled by
// default; enforcement is a 10-minute step-up grant for sensitive owner
// mutations, never a login gate, so the owner cannot be locked out of
// the app. The grant is in-memory: a restart simply asks for a fresh
// code. The secret lives only in the encrypted state (stripped below).
const ownerTotp = createOwnerTotp({
  state: () => serverState,
  onChanged: () => schedulePersistDatabase(),
});
let ownerTotpStepUpUntil = 0;
const webPushSender = createWebPushSender({
  subscriptions: pushSubscriptions,
  isEnabledForUser: (userId) =>
    serverState.users.find((u) => u.id === userId)?.settings?.notificationsEnabled !== false,
  log: (message) => console.error(message),
});

// Slice 17: direct-message logic lives in server/directMessages.ts.
const directMessages = createDirectMessages({
  primaryAdminId: () => PRIMARY_ADMIN_ID,
  findUser: (userId) => serverState.users.find((u) => u.id === userId),
  getMessages: () => serverState.directMessages || [],
  setMessages: (messages) => { serverState.directMessages = messages; },
  isBlockedBetween,
  hasDndPrivilege: (user) => hasPrivilege(user, 'dnd'),
});

function sanitizeUserForClient(user: UserAccount, viewerUserId: string | null): UserAccount {
  return sanitizeUserRecord(user, viewerUserId, PRIMARY_ADMIN_ID);
}


// Slice 48: user-progress helpers (XP, daily tasks, streak)
// live in server/userProgress.ts.

// Slice 33: shared sanitized variants for ONE broadcast pass. The
// cache is created by broadcastStateSyncNow, shared by every socket
// in that pass, and discarded afterwards — never reused across
// broadcasts, so in-place mutations are always re-read next pass.
// Only viewer-independent variants are cached, each keyed so it can
// only reach viewers entitled to exactly that variant:
// - public user records (no email/phone/settings/SVIP-private fields;
//   the viewer's own record is always built fresh with private PII);
// - public rooms (unlocked, messages visible to everyone as today)
//   and locked-room outsider shells (messages: []); a locked room's
//   insider view is always built fresh per viewer, and a cached
//   variant is reused only while the room's lock/password state is
//   unchanged, so locking/unlocking mid-pass cannot leak chat;
// - non-owner moderators (whatsapp blanked), non-agent hosts
//   (commission zeroed), non-member family shells (no chat, no join
//   requests; a viewer's own pending request is built fresh).
// The owner never uses the cache: owner-only data (reports, ledger,
// private PII…) is sanitized fresh exactly as before.
interface SharedSanitizeCache {
  publicUsers: WeakMap<object, UserAccount>;
  publicRooms: WeakMap<object, { locked: boolean; hasPassword: boolean; room: VoiceRoom }>;
  moderatorsPublic: ServerAppState['moderators'] | null;
  hostsPublic: ServerAppState['hosts'] | null;
  familyShells: WeakMap<object, ServerAppState['families'][number]>;
}

function createSharedSanitizeCache(): SharedSanitizeCache {
  return {
    publicUsers: new WeakMap(),
    publicRooms: new WeakMap(),
    moderatorsPublic: null,
    hostsPublic: null,
    familyShells: new WeakMap(),
  };
}

function sanitizeStateForClient(
  state: ServerAppState,
  viewerUserId: string | null,
  shared?: SharedSanitizeCache
): ServerAppState {
  const isViewerOwner = viewerUserId === PRIMARY_ADMIN_ID;
  // Owner view is never shared or cached (see cache rules above).
  const cache = isViewerOwner ? undefined : shared;
  const viewerUser = viewerUserId ? state.users.find((u) => u.id === viewerUserId) : undefined;
  const isAgentViewer = Boolean(isViewerOwner || viewerUser?.isVerifiedAgent || viewerUser?.role === 'AGENCY_AGENT' || viewerUser?.isAdmin);
  const streakView = getUserStreakView(state, viewerUserId);
  // Server-only slices (coin bets/auto-bets/pool/claims, access
  // grants, push, TOTP) and legacy deleted-game fields never sync.
  const {
    userTaskState: _ut, userStreaks: _us, coinBets: _cb,
    coinAutoBets: _cab, coinPrizePool: _cpp, coinProgressClaims: _cpc,
    activityDaily: _ad, familyTaskDaily: _ftd, roomAccessGrants: _rag,
    roomKickUntil: _rku, pushSubscriptions: _ps, ownerTotp: _ot,
    ...restState
  } = state as ServerAppState & Record<string, unknown>;
  void _ut; void _us; void _cb; void _cab; void _cpp; void _cpc;
  void _ad; void _ftd; void _rag; void _rku; void _ps; void _ot;
  for (const legacy of ['gameLuckMode', 'diceMultiplier', 'jackpotProgress', 'dailyStakedGold', 'cashbackClaimedBase', 'userStakeState', 'jackpotContributions']) {
    delete (restState as Record<string, unknown>)[legacy];
  }
  return {
    ...restState,
    users: state.users.map((u) => {
      if (!cache || u.id === viewerUserId) return sanitizeUserForClient(u, viewerUserId);
      let pub = cache.publicUsers.get(u);
      if (!pub) {
        // Sentinel viewer: the shared public variant serves signed-in
        // strangers (gold visible for rankings); true anonymous
        // viewers take the uncached path and get gold zeroed.
        pub = sanitizeUserForClient(u, '__public__');
        cache.publicUsers.set(u, pub);
      }
      return pub;
    }),
    rooms: state.rooms.map((r) => {
      if (!cache) return sanitizeRoomForClient(r, viewerUserId);
      const hasPassword = Boolean(roomPasswordHashes[r.id]);
      const locked = Boolean(r.isLocked || hasPassword);
      if (locked) {
        // Insider view of a locked room is per-viewer, never cached.
        const viewer = viewerUserId ? state.users.find((u) => u.id === viewerUserId) : undefined;
        if (checkRoomAccess(r, viewer ?? null).ok) return sanitizeRoomForClient(r, viewerUserId);
      }
      const hit = cache.publicRooms.get(r);
      if (hit && hit.locked === locked && hit.hasPassword === hasPassword) return hit.room;
      const room = sanitizeRoomForClient(r, locked ? null : viewerUserId);
      cache.publicRooms.set(r, { locked, hasPassword, room });
      return room;
    }),
    moderators: isViewerOwner
      ? state.moderators
      : cache
        ? (cache.moderatorsPublic ??= state.moderators.map((m) => ({ ...m, whatsapp: '' })))
        : state.moderators.map((m) => ({ ...m, whatsapp: '' })),
    // Voice-note audio stays out of state sync (weak networks); it is
    // served only to sender/recipient via GET /api/messages.
    // Moment photos stay out of state sync (weak networks); served via GET /api/posts.
    posts: (state.posts || []).map((pt) => pt.image && pt.image.startsWith('data:') ? { ...pt, image: undefined } : pt),
    directMessages: (isViewerOwner ? state.directMessages : viewerUserId ? state.directMessages.filter((dm) => dm.senderId === viewerUserId || dm.recipientId === viewerUserId) : []).map((dm) => dm.audioDataUrl ? { ...dm, audioDataUrl: undefined } : dm),
    reports: isViewerOwner ? sortReportsForOwner(state.reports) : [],
    moderatorLog: isViewerOwner ? (state.moderatorLog || []).slice(0, 200) : [],
    moderationSettings: isViewerOwner ? state.moderationSettings : undefined,
    agencyRequests: isViewerOwner ? state.agencyRequests : viewerUserId ? state.agencyRequests.filter((r) => r.userId === viewerUserId) : [],
    transfers: isViewerOwner || isAgentViewer ? state.transfers : viewerUserId ? state.transfers.filter((t) => t.recipientId === viewerUserId) : [],
    playOrders: isViewerOwner ? state.playOrders : viewerUserId ? state.playOrders.filter((o) => o.userId === viewerUserId) : [],
    // Entertainment positioning: legacy host/agency records are
    // owner/agent-admin data only; ordinary users receive none.
    hosts: isViewerOwner || isAgentViewer ? state.hosts : [],
    tasks: state.tasks.map((t) => taskForUser(state, viewerUserId, t)),
    coinLedger: isViewerOwner ? (state.coinLedger || []).slice(-200) : viewerUserId ? (state.coinLedger || []).filter((e) => e.userId === viewerUserId).slice(-100) : [],
    giftLog: isViewerOwner ? (state.giftLog || []).slice(0, 100) : [],
    adminAuditLog: isViewerOwner ? (state.adminAuditLog || []).slice(0, 100) : [],
    // Family chat is member-only: non-members receive the family shell only.
    families: (state.families || []).map((fam) => {
      const role = viewerUserId ? familyRoleOf(fam, viewerUserId) : null;
      const canManage = role === 'owner' || role === 'admin';
      const ownRequests = role || canManage
        ? null
        : (fam.joinRequests || []).filter((r) => r.userId === viewerUserId);
      if (cache && !role && ownRequests !== null && ownRequests.length === 0) {
        // Non-member shell with nothing viewer-specific: shareable.
        let shell = cache.familyShells.get(fam);
        if (!shell) {
          shell = { ...fam, messages: [], joinRequests: [] };
          cache.familyShells.set(fam, shell);
        }
        return shell;
      }
      return {
        ...fam,
        messages: role ? fam.messages : [],
        joinRequests: canManage
          ? fam.joinRequests || []
          : ownRequests ?? (fam.joinRequests || []).filter((r) => r.userId === viewerUserId),
      };
    }),
    // Declared activity rules are public; the grant log is owner/own only.
    activityRewardSettings: state.activityRewardSettings || { ...DEFAULT_ACTIVITY_REWARD_SETTINGS },
    activityRewardGrants: isViewerOwner
      ? (state.activityRewardGrants || []).slice(0, 100)
      : viewerUserId
        ? (state.activityRewardGrants || []).filter((g) => g.userId === viewerUserId).slice(0, 50)
        : [],
    streakDay: streakView.streakDay,
    lastCheckInDate: streakView.lastCheckInDate,
  };
}

async function verifySupabaseAccessToken(accessToken: string): Promise<{
  id: string;
  email?: string;
  phone?: string;
  provider: string;
  name?: string;
  avatar?: string;
  emailConfirmed?: boolean;
} | null> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) return null;
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (
    !supabaseUrl.startsWith('https://') ||
    supabaseUrl.includes('YOUR_PROJECT_REF') ||
    !supabaseKey ||
    supabaseKey.includes('YOUR_SUPABASE_ANON_KEY')
  ) {
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        apikey: supabaseKey,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      id?: string;
      email?: string | null;
      email_confirmed_at?: string | null;
      phone?: string | null;
      app_metadata?: Record<string, unknown>;
      user_metadata?: Record<string, unknown>;
    };
    if (!data?.id || typeof data.id !== 'string') return null;
    const meta = data.user_metadata || {};
    const appMeta = data.app_metadata || {};
    const displayName = String(
      meta.full_name || meta.name || meta.display_name || ''
    ).trim();
    const avatar =
      typeof meta.avatar_url === 'string'
        ? meta.avatar_url
        : typeof meta.picture === 'string'
        ? meta.picture
        : undefined;
    return {
      id: data.id,
      email: data.email ? normalizeEmail(data.email) : undefined,
      phone: data.phone ? normalizePhone(data.phone) : undefined,
      provider: typeof appMeta.provider === 'string' ? appMeta.provider : 'supabase',
      name: displayName || undefined,
      avatar: getSafeImageUrl(avatar) || undefined,
      emailConfirmed: Boolean(data.email_confirmed_at),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function clientStateForRequest(req: unknown): ServerAppState {
  const id = (req as { authUser?: { id: string } | null } | null | undefined)?.authUser?.id ?? null;
  return sanitizeStateForClient(serverState, id);
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const { token, fromCookie } = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً', code: 'AUTH_REQUIRED' });
    return;
  }
  const verified = verifyToken(token);
  if (!verified) {
    res.status(401).json({ error: 'انتهت الجلسة أو لم تعد صالحة، سجل الدخول مجدداً', code: 'AUTH_INVALID' });
    return;
  }
  // CSRF guard for cookie-authenticated state-changing mutations
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
  if (fromCookie && isMutation) {
    const requestedWith = String(req.headers['x-requested-with'] || '').toLowerCase();
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (requestedWith !== 'xmlhttprequest' && !contentType.includes('application/json')) {
      res.status(403).json({
        error: 'تعذر التحقق من سلامة الطلب، حدّث الصفحة وحاول مجدداً',
        code: 'CSRF_REJECTED',
      });
      return;
    }
  }
  const user = serverState.users.find((u) => u.id === verified.uid);
  if (!user) {
    res.status(401).json({ error: 'الحساب غير موجود، سجل الدخول مجدداً', code: 'USER_NOT_FOUND' });
    return;
  }
  if (user.isBanned && user.id !== PRIMARY_ADMIN_ID) {
    res.status(403).json({ error: 'تم إيقاف هذا الحساب', code: 'ACCOUNT_BANNED' });
    return;
  }
  req.authUser = user;
  req.authViaCookie = fromCookie;
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = req.authUser;
  if (!user || user.id !== PRIMARY_ADMIN_ID) {
    res.status(403).json({
      error: 'هذه الصفحة للمالك فقط',
      code: 'RBAC_FORBIDDEN',
    });
    return;
  }
  next();
}

function requireApprovedAgent(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = req.authUser;
  if (!user || (user.id !== PRIMARY_ADMIN_ID && !user.isVerifiedAgent)) {
    res.status(403).json({
      error: 'بوابة الشحن متاحة فقط للوكلاء المعتمدين بعد موافقة المالك',
      code: 'AGENT_APPROVAL_REQUIRED',
    });
    return;
  }
  next();
}

function handleIdempotent(
  req: Request,
  res: Response,
  handler: () => { status: number; body: Record<string, unknown> }
) {
  const key = req.header('Idempotency-Key')?.trim();
  if (key && idempotencyCache.has(key)) {
    const cached = idempotencyCache.get(key)!;
    res.status(cached.status).json({ ...cached.body, idempotentReplay: true });
    return;
  }
  const result = handler();
  if (key && result.status < 400) {
    idempotencyCache.set(key, { ...result, createdAt: Date.now() });
    if (idempotencyCache.size > 500) {
      const oldestKey = idempotencyCache.keys().next().value;
      if (oldestKey) idempotencyCache.delete(oldestKey);
    }
  }
  res.status(result.status).json(result.body);
}


async function startServer() {
  // Permanent DB: connect + load persisted state BEFORE handling requests,
  // so posts/users/rooms and login sessions (incl. tokenVersion) survive restarts.
  let postgresHadState = false;
  let postgresHadUnreadableState = false;
  try {
    await initPostgresPool();
    if (pgPool) {
      await restoreSessionSecretFromPostgres();
      const rawPostgres = await pgLoadRow(APP_STATE_ROW_KEY);
      if (rawPostgres) {
        try {
          const { parsed, wasEncrypted } = decryptDatabasePayload<Partial<PersistedDbPayload>>(rawPostgres, DB_ENCRYPTION_KEY);
          applyParsedDatabasePayload(parsed, wasEncrypted);
          postgresHadState = true;
          console.log('[DB] Loaded persisted state from Postgres');
        } catch (err) {
          postgresHadUnreadableState = true;
          // Slice 8 fail-closed: encrypted Postgres state with a missing/wrong
          // DB_ENCRYPTION_KEY must stop the boot, never be seeded over.
          if (isEncryptedDbEnvelope(rawPostgres)) {
            throw new Error(
              'Encrypted Postgres state detected but it could not be decrypted. ' +
                'Restore the correct DB_ENCRYPTION_KEY and restart; refusing to ' +
                'boot so the encrypted state is not overwritten.'
            );
          }
          console.warn('[DB] Could not parse Postgres state, keeping file/default state:', err);
        }
      } else {
        console.log('[DB] Postgres empty on first run; current file/default state will be seeded below');
      }
    }
  } catch (err) {
    // Encrypted-state decryption failure is fatal in every environment:
    // continuing in file mode would eventually persist over the encrypted row.
    if (IS_PRODUCTION || postgresHadUnreadableState) throw err;
    console.warn('[DB] Postgres bootstrap failed, continuing with file mode:', err);
  } finally {
    // From this point the in-memory state is authoritative and writes are
    // allowed. If Postgres is empty, seed it with the file/default state so
    // the next restart loads from Postgres rather than the ephemeral file.
    dbBootstrapped = true;
    // Never replay the migration write over an unreadable Postgres row:
    // that row may be the encrypted production state (fail-closed above).
    if (pendingEncryptionMigration && !postgresHadUnreadableState) {
      // Plaintext state was loaded with DB_ENCRYPTION_KEY configured: rewrite
      // it encrypted (file + Postgres) now instead of waiting for the next
      // unrelated mutation. Reading plaintext with a key set is supported,
      // so a failure here never loses data — it only delays encryption.
      try {
        await persistDatabaseNowAsync();
        pendingEncryptionMigration = false;
        console.log('[DB] State re-encrypted at rest (DB_ENCRYPTION_KEY migration)');
      } catch (err) {
        console.warn('[DB] Encryption migration write failed, will retry on next save:', err);
      }
    }
    if (pgPool && !postgresHadState && !postgresHadUnreadableState) {
      try {
        await persistDatabaseNowAsync();
        console.log('[DB] Seeded Postgres with current state');
      } catch (err) {
        console.warn('[DB] Could not seed Postgres after bootstrap:', err);
      }
    }
  }
  persistSessionSecretFile();
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Slice 27: owner-only operational metrics. Aggregates only —
  // status class, method, coarse route class, latency; never raw
  // paths, queries, IPs or user ids (see server/metrics.ts).
  const operationalMetrics = createOperationalMetrics();
  // Slice 28: owner operational alerts over the aggregate 5-minute
  // window (5xx / latency / WS disconnections), one notification per
  // kind per 30-minute cooldown. Assigned once the notification
  // dispatch helpers exist; aggregates only, no user data.
  // Slice 29: fired alerts also go to the owner account alone via
  // Web Push when VAPID is configured (same cooldown: only fired
  // alerts are dispatched, suppressed repeats send nothing). The
  // sender respects the owner's notifications opt-out, counts a
  // delivery only on a push-service 2xx, and cleans up 404/410.
  const opsAlertEvaluator = createOpsAlertEvaluator({
    thresholds: opsAlertThresholdsFromEnv(),
  });
  const opsAlertPush = createOpsAlertPushDispatcher({
    ownerId: PRIMARY_ADMIN_ID,
    sender: webPushSender,
    isConfigured: () => resolveWebPushConfig().enabled,
    log: (message) => console.error(message),
  });
  let checkOperationalAlerts: () => void = () => {};
  app.use((req, res, next) => {
    const startedAt = performance.now();
    res.on('finish', () => {
      operationalMetrics.recordHttp({
        method: req.method,
        pathname: req.path,
        status: res.statusCode,
        durationMs: performance.now() - startedAt,
      });
      checkOperationalAlerts();
    });
    next();
  });

  // Transport security & hardening headers (compatible with preview iframe & voice microphone)
  app.use((req, res, next) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isLocalReq =
      reqHost.startsWith('localhost') ||
      reqHost.startsWith('127.0.0.1') ||
      reqHost.startsWith('[::1]');

    if (
      isProd &&
      !isLocalReq &&
      req.path !== '/api/health' &&
      String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'http'
    ) {
      res.redirect(301, `https://${reqHost}${req.originalUrl}`);
      return;
    }

    // Slice 25: CSP reflecting the real asset graph (see
    // server/security.ts) + clickjacking lock. Extra embed origins
    // only via CSP_FRAME_ANCESTORS (bare https origins); X-Frame-
    // Options is the legacy twin and is skipped when extras are set
    // because it cannot express an allowlist.
    const frameAncestorsExtra = parseFrameAncestorsExtra(process.env.CSP_FRAME_ANCESTORS);
    res.setHeader(
      'Content-Security-Policy',
      buildContentSecurityPolicy({
        production: isProd,
        https: isRequestHttps(req),
        frameAncestorsExtra,
      })
    );
    if (frameAncestorsExtra.length === 0) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), geolocation=(), payment=(self), microphone=(self)'
    );
    if (isProd || isRequestHttps(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Credentialed CORS is an exact allowlist only. Defaults cover the
  // production origin and the standard native-app WebView origins; add any
  // other exact origin (custom domain, Expo dev origin like
  // exp://192.168.1.10:8081) via ALLOWED_ORIGINS (comma separated).
  // CORS_ALLOWED_ORIGINS is still honoured as a legacy alias.
  const allowedCorsOrigins = new Set(
    [
      'https://riadchat-production.up.railway.app',
      'capacitor://localhost',
      'ionic://localhost',
      ...String(process.env.ALLOWED_ORIGINS || '').split(','),
      ...String(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
    ]
      .map((item) => item.trim().toLowerCase().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  const isAllowedCorsOrigin = (origin: string, req: Request): boolean => {
    const normalized = origin.trim().toLowerCase().replace(/\/+$/, '');
    if (!normalized) return false;
    if (allowedCorsOrigins.has(normalized)) return true;
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname.toLowerCase();
      const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      // Same-origin requests (the deployed frontend calling its own API).
      if (reqHost && parsed.host.toLowerCase() === reqHost) return true;
      // Local development only; never trust localhost origins in production.
      if (!IS_PRODUCTION && (host === 'localhost' || host === '127.0.0.1')) return true;
      return false;
    } catch {
      return false;
    }
  };
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (origin && isAllowedCorsOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
      // Reject cross-origin state-changing requests from untrusted origins
      res.status(403).json({ error: 'طلب من مصدر غير موثوق', code: 'CORS_ORIGIN_DENIED' });
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Cache-Control, Pragma, Idempotency-Key, X-Idempotency-Key, X-Client-Platform, X-Requested-With, X-Agency-2FA-Token, X-Stress-Client-Id'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  // Slice 25: the room-background upload promises 1.2MB images, whose
  // base64 form (~1.6MB) never fit the global 1mb JSON limit — every
  // upload over ~786KB died with 413 before reaching validation.
  // Only PATCH room settings gets a 2mb parser; everything else
  // keeps 1mb. body-parser marks the body parsed, so the global
  // parser below skips requests this one already handled.
  const roomSettingsJson = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    if (req.method === 'PATCH' && /^\/api\/rooms\/[^/]+\/settings$/.test(req.path)) {
      roomSettingsJson(req, res, next);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(trafficSurgeProtector.middleware());

  // Defense-in-depth response sanitizer: guarantees no route can ever leak plaintext room passwords or other users' PII
  app.use((req, res, next) => {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const record = body as Record<string, unknown>;
        const viewerId =
          (req as AuthedRequest).authUser?.id ?? resolveOptionalViewerId(req);
        let cloned: Record<string, unknown> | null = null;
        if (record.state === serverState) {
          cloned = { ...record, state: sanitizeStateForClient(serverState, viewerId) };
        }
        if (
          record.room &&
          typeof record.room === 'object' &&
          'seats' in (record.room as Record<string, unknown>)
        ) {
          cloned = {
            ...(cloned || record),
            room: sanitizeRoomForClient(record.room as VoiceRoom, viewerId),
          };
        }
        if (cloned) {
          return origJson(cloned);
        }
      }
      return origJson(body);
    }) as typeof res.json;
    next();
  });

  const server = http.createServer(app);
  // 128 KiB bound rejects memory-exhaustion payloads while covering the
  // largest legitimate frames (64 KiB base64 audio chunks).
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
    // Compress large state:sync frames on weak mobile networks; small
    // frames (ping/voice frames) skip compression below threshold.
    perMessageDeflate: { threshold: 1024, zlibDeflateOptions: { level: 6 } },
  });

  const wsClientIp = (request: http.IncomingMessage): string => {
    const forwarded = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return (forwarded || request.socket.remoteAddress || 'unknown').replace(/^::ffff:/i, '');
  };
  const wsSocketsByIp = new Map<string, Set<WebSocket>>();
  const WS_MAX_PER_IP = 20;
  const WS_MAX_PER_USER = 5;

  // Handle only /ws upgrades so Vite HMR WebSocket upgrades on /__vite_hmr are never aborted
  server.on('upgrade', (request, socket, head) => {
    try {
      const parsedUrl = new URL(request.url || '/', 'http://localhost');
      if (parsedUrl.pathname !== '/ws') {
        return;
      }
      const origin = request.headers.origin;
      if (origin && !isAllowedCorsOrigin(origin, request as unknown as Request)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      const ip = wsClientIp(request);
      if ((wsSocketsByIp.get(ip)?.size || 0) >= WS_MAX_PER_IP) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const set = wsSocketsByIp.get(ip) || new Set<WebSocket>();
        set.add(ws);
        wsSocketsByIp.set(ip, set);
        ws.on('close', () => {
          set.delete(ws);
          if (set.size === 0) wsSocketsByIp.delete(ip);
        });
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  const broadcastJson = (payload: Record<string, unknown>, exclude?: WebSocket) => {
    const serialized = JSON.stringify(payload);
    wss.clients.forEach((client) => {
      if (client !== exclude && client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    });
  };

  // Slice 51: room telemetry (history/spikes/seq/point formula) is a
  // pure factory in server/roomTelemetry.ts; the heartbeat timer,
  // room lookup, client count and room broadcast are injected here.
  // broadcastToRoom is defined below, hence the lazy arrow.
  const { ensureRoomTelemetry, recordRoomTelemetry, pruneRoomTelemetry } =
    createRoomTelemetry({
      clientCount: () => wss.clients.size,
      findRoom: (roomId) => serverState.rooms.find((r) => r.id === roomId),
      broadcastToRoom: (roomId, payload) => broadcastToRoom(roomId, payload),
    });

  // Authoritative server heartbeat broadcasting live telemetry snapshots only while clients are connected
  const telemetryInterval = setInterval(() => {
    pruneRoomTelemetry(serverState.rooms.map((room) => room.id));
    if (wss.clients.size === 0) return;
    serverState.rooms.forEach((room) => {
      recordRoomTelemetry(room.id, undefined, true);
    });
  }, 3000);
  telemetryInterval.unref();

  const wsAuthUserIds = new WeakMap<WebSocket, string | null>();
  // Voice presence: which room each socket is currently viewing (for
  // receive-only listeners as well as seated speakers).
  const wsVoiceWatchRoomIds = new Map<WebSocket, string>();
  const voiceRoomParticipantIds = (roomId: string): Set<string> => {
    const ids = new Set<string>();
    const room = serverState.rooms.find((r) => r.id === roomId);
    if (room) {
      room.seats.forEach((seat) => {
        if (seat.userId) ids.add(seat.userId);
      });
    }
    wss.clients.forEach((client) => {
      if (wsVoiceWatchRoomIds.get(client) === roomId) {
        const uid = wsAuthUserIds.get(client) ?? null;
        if (uid) ids.add(uid);
      }
    });
    return ids;
  };
  const broadcastVoicePresence = (roomId: string, userId: string | null, watching: boolean) => {
    if (!userId) return;
    wss.clients.forEach((client) => {
      if (client.readyState !== WebSocket.OPEN) return;
      const uid = wsAuthUserIds.get(client) ?? null;
      if (!uid || uid === userId) return;
      if (!voiceRoomParticipantIds(roomId).has(uid)) return;
      client.send(JSON.stringify({ type: 'voice:presence', roomId, userId, watching }));
    });
  };
  const sendVoicePresenceList = (client: WebSocket, roomId: string) => {
    if (client.readyState !== WebSocket.OPEN) return;
    client.send(
      JSON.stringify({ type: 'voice:presence-list', roomId, userIds: [...voiceRoomParticipantIds(roomId)] })
    );
  };

  // Room-scoped broadcast: only seated speakers and watchers of that room
  // receive its live updates instead of every connected client.
  const broadcastToRoom = (roomId: string, payload: Record<string, unknown>, exclude?: WebSocket) => {
    const participants = voiceRoomParticipantIds(roomId);
    const serialized = JSON.stringify(payload);
    wss.clients.forEach((client) => {
      if (client === exclude || client.readyState !== WebSocket.OPEN) return;
      const uid = wsAuthUserIds.get(client) ?? null;
      if (!uid || !participants.has(uid)) return;
      client.send(serialized);
    });
  };

  // Weak-network sync economy + slice 32 sectioned delta.
  //
  // Legacy clients (no opt-in) keep the exact old behaviour: full
  // state:sync frames, per-socket hash dedupe, and dropping a coalesced
  // frame when a slow client already has >256 KiB queued.
  //
  // Delta clients opt in with ?delta=1 on the WS URL (and delta:true on
  // state:request). For them the server remembers the section hashes of
  // the last frame actually sent to that socket (its baseline) plus a
  // per-socket version; broadcasts then carry only changed sections
  // (state:delta). Every doubt falls back to a full frame: no baseline,
  // viewer change, forceFull, or a delta that is not at least 15%
  // smaller than the full frame. A frame dropped by the bufferedAmount
  // guard does NOT advance the baseline, so the next delta is computed
  // against what the client really holds and stays cumulative. The
  // client verifies baseVersion and requests forceFull on any gap.
  //
  // Slice 34 adds a separate explicit level: ?delta=2 and/or
  // deltaLevel:2 on state:request (the client still sends delta:true,
  // so a slice-32/33 server answers with plain section delta and an
  // older server with full frames; neither ever sends a patch it
  // cannot produce). Patch-capable baselines also keep per-field
  // hashes of large records (hashes only, never old values) so a
  // changed record can travel as changed-fields-only. Slice-32/33
  // clients (delta=1) and legacy/mobile clients never receive
  // patches; a reconnect answered from client section hashes has no
  // field baseline, so changed records go whole that once. Slice 35
  // extends the same delta=2 level with message-list append patches
  // (drop+items) against a per-item-hash baseline; delta=1/legacy
  // clients still never receive any patch.
  interface SocketStateBaseline {
    viewerId: string | null;
    version: number;
    hash: string;
    sectionHashes: SectionHashes;
    fieldHashes?: SectionFieldHashes;
    /** Slice 35: message-array item-hash baseline (append patches). */
    arrayBaselines?: SectionArrayBaselines;
  }
  const stateBaselineBySocket = new WeakMap<WebSocket, SocketStateBaseline>();
  const deltaCapableSockets = new WeakSet<WebSocket>();
  const patchCapableSockets = new WeakSet<WebSocket>();
  const pendingInitialStateTimers = new WeakMap<WebSocket, ReturnType<typeof setTimeout>>();

  // Hash of the canonical full frame; stateJson is computed once per
  // socket and reused for the hash, the size comparison and the frame
  // itself so a broadcast never stringifies the state twice.
  const fullStateHash = (stateJson: string): string =>
    crypto
      .createHash('sha1')
      .update(`{"type":"state:sync","state":${stateJson}}`)
      .digest('hex');

  interface SendStateOptions {
    knownHash?: string;
    knownSections?: SectionHashes | null;
    forceFull?: boolean;
    /** Explicit request (connect/resume): always answer. Broadcasts pass false. */
    explicit?: boolean;
    /** Pre-sanitized state (cached public view during broadcast). */
    preparedState?: ServerAppState;
    /** Slice 33: per-broadcast-pass shared caches (discarded after). */
    sharedSanitize?: SharedSanitizeCache;
    sectionCache?: BroadcastSectionCache;
  }

  const sendSanitizedStateToSocket = (client: WebSocket, options: SendStateOptions = {}) => {
    if (client.readyState !== WebSocket.OPEN) return;
    const viewerId = wsAuthUserIds.get(client) ?? null;
    const state =
      options.preparedState ??
      sanitizeStateForClient(serverState, viewerId, options.sharedSanitize);
    const deltaCapable = deltaCapableSockets.has(client);
    const patchCapable = deltaCapable && patchCapableSockets.has(client);
    // Slice 33: assemble the frame from section fragments; shared
    // records are stringified/hashed once per broadcast pass. The
    // assembled JSON is byte-identical to JSON.stringify(state), so
    // hashes, baselines and legacy frames are unchanged.
    const serialized = serializeStateSections(
      state as unknown as Record<string, unknown>,
      options.sectionCache,
      deltaCapable
    );
    const stateJson = serialized.json;
    const hash = fullStateHash(stateJson);
    const baseline = stateBaselineBySocket.get(client);
    const baselineForViewer =
      baseline && baseline.viewerId === viewerId ? baseline : undefined;
    // Slice 34: field-hash baseline for the frame about to be sent.
    // Source follows the frame type (fragment bytes for full/
    // unchanged, fresh object for whole records inside a delta,
    // derived for patched records) so stored hashes always describe
    // what the client actually holds. See server/stateDelta.ts.
    const nextFieldHashes = (
      source: 'fragment' | 'object',
      patches?: RecordPatches
    ): SectionFieldHashes | undefined =>
      patchCapable
        ? computeBaselineFieldHashes({
            sections: serialized.sections,
            hashes: serialized.hashes,
            sectionLengths: serialized.sectionLengths,
            cache: options.sectionCache,
            source,
            prevHashes: baselineForViewer?.sectionHashes,
            prevFieldHashes: baselineForViewer?.fieldHashes,
            patches,
          })
        : undefined;
    const nextArrayBaselines = (
      source: 'fragment' | 'object',
      patches?: RecordPatches
    ): SectionArrayBaselines | undefined =>
      patchCapable
        ? computeBaselineArrayBaselines({
            sections: serialized.sections,
            hashes: serialized.hashes,
            sectionLengths: serialized.sectionLengths,
            cache: options.sectionCache,
            source,
            prevHashes: baselineForViewer?.sectionHashes,
            prevArrayBaselines: baselineForViewer?.arrayBaselines,
            patches,
          })
        : undefined;

    if (options.knownHash && options.knownHash === hash) {
      // Reconnect with an identical state: tiny frame, but (re)establish
      // the delta baseline so later broadcasts can diff against it.
      let version = baselineForViewer?.version ?? 1;
      if (
        deltaCapable &&
        (!baselineForViewer || (patchCapable && !baselineForViewer.fieldHashes))
      ) {
        stateBaselineBySocket.set(client, {
          viewerId,
          version,
          hash,
          sectionHashes: serialized.hashes,
          fieldHashes: nextFieldHashes('fragment'),
          arrayBaselines: nextArrayBaselines('fragment'),
        });
      }
      client.send(
        JSON.stringify({
          type: 'state:unchanged',
          hash,
          ...(deltaCapable ? { version } : {}),
        })
      );
      return;
    }

    const explicit = Boolean(options.explicit);
    if (!explicit && baselineForViewer?.hash === hash) return; // dedupe
    if (!explicit && client.bufferedAmount > 256 * 1024) return; // slow client: drop, keep baseline

    if (deltaCapable && !options.forceFull) {
      const baseHashes = baselineForViewer?.sectionHashes ?? options.knownSections ?? null;
      if (baseHashes) {
        const baseVersion = baselineForViewer?.version ?? 0;
        const diff = diffFromSectionHashes(baseHashes, serialized.sections, serialized.hashes);
        if (Object.keys(diff.changed).length === 0 && diff.removed.length === 0) {
          const version = baselineForViewer?.version ?? 1;
          stateBaselineBySocket.set(client, {
            viewerId,
            version,
            hash,
            sectionHashes: diff.hashes,
            fieldHashes: nextFieldHashes('fragment'),
            arrayBaselines: nextArrayBaselines('fragment'),
          });
          client.send(JSON.stringify({ type: 'state:unchanged', hash, version }));
          return;
        }
        const hashUpdates: SectionHashes = {};
        for (const key of Object.keys(diff.changed)) hashUpdates[key] = diff.hashes[key];
        // Slice 34: patch-capable sockets with a field baseline get
        // changed-fields-only for large records; everyone else (and
        // every doubtful record) keeps whole sections as before.
        const built =
          patchCapable && baselineForViewer?.fieldHashes
            ? buildRecordPatches(
                baselineForViewer.fieldHashes,
                diff.changed,
                serialized.sectionLengths,
                options.sectionCache,
                baselineForViewer?.arrayBaselines
              )
            : null;
        const patches =
          built && Object.keys(built.patches).length > 0 ? built.patches : undefined;
        const deltaFrame = JSON.stringify({
          type: 'state:delta',
          hash,
          baseVersion,
          version: baseVersion + 1,
          sections: built ? built.sections : diff.changed,
          ...(patches ? { patches } : {}),
          removed: diff.removed,
          sectionHashes: hashUpdates,
        });
        const fullFrameBytes = Buffer.byteLength(stateJson) + 64;
        if (Buffer.byteLength(deltaFrame) < fullFrameBytes * 0.85) {
          stateBaselineBySocket.set(client, {
            viewerId,
            version: baseVersion + 1,
            hash,
            sectionHashes: diff.hashes,
            fieldHashes: nextFieldHashes('object', patches),
            arrayBaselines: nextArrayBaselines('object', patches),
          });
          client.send(deltaFrame);
          return;
        }
        // Not meaningfully smaller: fall through to the full frame,
        // which also resets the baseline below.
      }
    }

    const version = deltaCapable ? (baselineForViewer?.version ?? 0) + 1 : undefined;
    const sectionHashes = deltaCapable ? serialized.hashes : undefined;
    stateBaselineBySocket.set(client, {
      viewerId,
      version: version ?? 0,
      hash,
      sectionHashes: sectionHashes ?? {},
      fieldHashes: nextFieldHashes('fragment'),
      arrayBaselines: nextArrayBaselines('fragment'),
    });
    client.send(
      deltaCapable
        ? `{"type":"state:sync","hash":${JSON.stringify(hash)},"version":${version},"sectionHashes":${JSON.stringify(sectionHashes)},"state":${stateJson}}`
        : `{"type":"state:sync","hash":${JSON.stringify(hash)},"state":${stateJson}}`
    );
  };

  let stateSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let lastStateBroadcastAt = 0;
  const broadcastStateSync = () => {
    schedulePersistDatabase();
    // Coalesce bursts of mutations into one state frame instead of one
    // frame per mutation per client on weak networks. Slice 9 load test
    // measured ~94 MB of raw state:sync in 10 s of room chat for 20
    // clients at a 150 ms coalesce; cap broadcasts to ~1/s during
    // sustained bursts (instant room:message frames keep chat live).
    if (stateSyncTimer) return;
    const sinceLast = Date.now() - lastStateBroadcastAt;
    // Slice 31: full-state frames grow with users/rooms (~266 KB at 60
    // clients); stretch the coalesce interval as sockets grow so state
    // sync cannot starve voice relay. Instant room:message frames are
    // unaffected; at 60 clients state updates land at most every ~3 s.
    const clientCount = wss.clients.size;
    const intervalMs = clientCount <= 20 ? 1000 : clientCount <= 40 ? 2000 : 3000;
    const delay = Math.max(150, intervalMs - sinceLast);
    stateSyncTimer = setTimeout(() => {
      stateSyncTimer = null;
      lastStateBroadcastAt = Date.now();
      broadcastStateSyncNow();
    }, delay);
    stateSyncTimer.unref?.();
  };

  // Slice 31 load test (60 clients, 5 rooms, 30 speakers) measured voice
  // p95 latency 2.5 s: sanitizing + stringifying a ~266 KB per-viewer
  // state frame for every socket in one synchronous loop blocked the
  // event loop that relays voice:audio. Process sockets in small chunks
  // with setImmediate yields so voice/messages interleave. Slice 32
  // keeps the chunking; delta-capable sockets receive only changed
  // sections, legacy sockets the same full frame as before.
  let stateBroadcastRunning = false;
  let stateBroadcastQueued = false;
  const broadcastStateSyncNow = () => {
    if (stateBroadcastRunning) { stateBroadcastQueued = true; return; }
    stateBroadcastRunning = true;
    const clients = [...wss.clients];
    let cachedPublicState: ServerAppState | null = null;
    // Slice 33: shared sanitized variants + section fragments live
    // only for this pass (see SharedSanitizeCache rules); a queued
    // follow-up pass builds fresh caches and re-reads mutations.
    const sharedSanitize = createSharedSanitizeCache();
    const sectionCache = createBroadcastSectionCache();
    let index = 0;
    // Measured: one socket per yield keeps voice p95 lowest at ~40
    // clients (slice 32), but at 60 the broadcast itself stretches too
    // long and queues back-to-back; two per yield was slice 31's pass.
    const chunkSize = clients.length > 40 ? 2 : 1;
    const step = () => {
      const end = Math.min(clients.length, index + chunkSize);
      for (; index < end; index++) {
        const client = clients[index];
        if (client.readyState !== WebSocket.OPEN) continue;
        const viewerId = wsAuthUserIds.get(client) ?? null;
        if (!viewerId) {
          if (!cachedPublicState) {
            cachedPublicState = sanitizeStateForClient(serverState, null, sharedSanitize);
          }
          sendSanitizedStateToSocket(client, {
            preparedState: cachedPublicState,
            sectionCache,
          });
        } else {
          sendSanitizedStateToSocket(client, { sharedSanitize, sectionCache });
        }
      }
      if (index < clients.length) {
        setImmediate(step);
        return;
      }
      stateBroadcastRunning = false;
      if (stateBroadcastQueued) {
        stateBroadcastQueued = false;
        broadcastStateSyncNow();
      }
    };
    step();
  };

  const sendNotificationsInitToSocket = (client: WebSocket) => {
    if (client.readyState !== WebSocket.OPEN) return;
    const viewerId = wsAuthUserIds.get(client) ?? null;
    if (!viewerId) return;
    const snapshot = liveNotificationManager.getUserSnapshot(viewerId);
    client.send(
      JSON.stringify({
        type: 'notifications:init',
        ...snapshot,
      })
    );
  };

  const pushLiveNotificationsToSockets = (dispatched: Map<string, InAppNotification>) => {
    if (dispatched.size === 0) return;
    wss.clients.forEach((client) => {
      if (client.readyState !== WebSocket.OPEN) return;
      const viewerId = wsAuthUserIds.get(client) ?? null;
      if (!viewerId) return;
      const notif = dispatched.get(viewerId);
      if (!notif) return;
      client.send(
        JSON.stringify({
          type: 'notification:new',
          notification: notif,
          unreadCount: liveNotificationManager.getUnreadCount(viewerId),
        })
      );
    });
  };

  checkOperationalAlerts = () => {
    try {
      const fired = opsAlertEvaluator.evaluate(operationalMetrics.alertWindow());
      if (fired.length === 0) return;
      const dispatched = new Map<string, InAppNotification>();
      for (const alert of fired) {
        dispatched.set(
          PRIMARY_ADMIN_ID,
          liveNotificationManager.dispatchDirectNotification(PRIMARY_ADMIN_ID, {
            kind: 'owner_ops_alert',
            title: alert.title,
            message: alert.message,
            category: 'ops',
          })
        );
      }
      pushLiveNotificationsToSockets(dispatched);
      schedulePersistDatabase();
      // Slice 29: Web Push to the owner account only, after the
      // in-app alert so a slow/failing push service can never delay
      // or break it (or the request/disconnect being evaluated).
      // Dispatch never throws; the catch is a belt-and-braces log.
      void opsAlertPush.dispatch(fired).catch((err) => {
        console.error('[ops-alert-push] dispatch failed:', err);
      });
    } catch (err) {
      console.error('[ops-alert] evaluation failed:', err);
    }
  };
  const opsAlertInterval = setInterval(checkOperationalAlerts, 60_000);
  opsAlertInterval.unref();

  // Scheduled-night reminders: in-app notification 15 minutes before
  // and at start, to the room owner, room followers and seated users.
  // Each fires once (flags on the night); the night auto-clears 2h
  // after start. Web Push rides along when VAPID is configured.
  const checkScheduledNightReminders = () => {
    try {
      const now = Date.now();
      let changed = false;
      for (const room of serverState.rooms) {
        const night = room.scheduledNight;
        if (!night) continue;
        const notifyNight = (title: string, message: string) => {
          const recipients = new Set<string>([room.ownerId, night.createdBy]);
          const followed = liveNotificationManager.exportState().followedRoomsByUser;
          for (const [uid, roomIds] of Object.entries(followed)) {
            if (roomIds.includes(room.id)) recipients.add(uid);
          }
          for (const seat of room.seats) if (seat.userId) recipients.add(seat.userId);
          const dispatched = new Map<string, InAppNotification>();
          for (const uid of recipients) {
            if (!serverState.users.some((u) => u.id === uid)) continue;
            dispatched.set(uid, liveNotificationManager.dispatchDirectNotification(uid, {
              kind: 'scheduled_night', title, message,
              roomId: room.id, roomTitle: room.title,
              hostId: room.ownerId, hostName: room.ownerName, category: 'night',
            }));
          }
          pushLiveNotificationsToSockets(dispatched);
          void webPushSender.sendToUsers([...dispatched.keys()], {
            title, body: message, kind: 'scheduled_night', url: '/', tag: `night-${room.id}`,
          }).catch(() => undefined);
        };
        if (!night.reminderSentAt && now >= night.startsAt - 15 * 60_000 && now < night.startsAt) {
          night.reminderSentAt = now; changed = true;
          notifyNight('🌙 سهرة قريبة في مرح', `سهرة «${night.title}» في غرفة «${room.title}» تبدأ خلال 15 دقيقة.`);
        }
        if (!night.startedSentAt && now >= night.startsAt && now < night.startsAt + 2 * 3600_000) {
          night.startedSentAt = now; changed = true;
          room.messages = [...room.messages.slice(-59), {
            id: `msg-night-start-${now}`, senderId: room.ownerId, senderName: room.ownerName,
            senderLevel: 1, text: `🌙 بدأت السهرة الآن: ${night.title}`, type: 'system', timestamp: 'الآن',
          }];
          notifyNight('🌙 بدأت السهرة الآن', `سهرة «${night.title}» بدأت الآن في غرفة «${room.title}».`);
        }
        if (now >= night.startsAt + 2 * 3600_000) { room.scheduledNight = null; changed = true; }
      }
      if (changed) { broadcastStateSync(); schedulePersistDatabase(); }
    } catch (err) {
      console.error('[scheduled-night] reminder check failed:', err);
    }
  };
  const scheduledNightInterval = setInterval(checkScheduledNightReminders, 60_000);
  scheduledNightInterval.unref();

  const revokeAllUserSessions = (userId: string): number => {
    const cred = authCredentials.find((c) => c.userId === userId);
    if (cred) {
      cred.tokenVersion = getUserTokenVersion(userId) + 1;
    }
    agency2faManager.revokeAllForUser(userId);
    let closedSockets = 0;
    wss.clients.forEach((client) => {
      if (wsAuthUserIds.get(client) === userId) {
        wsAuthUserIds.delete(client);
        closedSockets += 1;
        if (client.readyState === WebSocket.OPEN) {
          try {
            client.send(
              JSON.stringify({
                type: 'session:revoked',
                reason: 'owner_recovery',
              })
            );
            client.close(4001, 'Session revoked');
          } catch {
            // Ignore socket close error
          }
        }
      }
    });
    return closedSockets + 1;
  };

  // Atomic gold adjustment with ledger entry (coin games, gifts, admin grants).
  const adjustGoldWithLedger = (
    userId: string,
    delta: number,
    reason: string,
    ref?: string
  ): number | null => {
    const user = serverState.users.find((u) => u.id === userId);
    if (!user || !Number.isFinite(delta)) return null;
    const amount = Math.floor(delta);
    if (amount < 0 && user.gold < -amount) return null;
    user.gold += amount;
    ensureOverhaulState(serverState);
    const entry = {
      id: `led-${crypto.randomUUID()}`,
      userId,
      delta: amount,
      balanceAfter: user.gold,
      reason,
      ref,
      createdAt: Date.now(),
    };
    serverState.coinLedger = [...(serverState.coinLedger || []), entry].slice(-5000);
    // Slice 14: optional relational dual-write (flag off by default,
    // fire-and-forget; the state payload remains the source of truth).
    void mirrorLedgerEntry(entry, pgPool ? (sql, params) => pgPool!.query(sql, params as never[]) : null);
    return user.gold;
  };

  // ── Overhaul slice 2: room activity rewards engine ──────────────────────
  // Declared rules (owner-configured settings): reaching a threshold in one
  // room today grants gold once per rule per user per room per day, through
  // the coin ledger, subject to daily per-user and per-room caps. Counters
  // only move on real server-verified events: room chat messages, successful
  // gift sends, and presence heartbeats (≥50s apart, so minutes cannot be
  // farmed faster than real time). Every grant is logged + pushed to the user.
  const presenceHeartbeatAt = new Map<string, number>();

  const activityDailyFor = (userId: string, roomId: string): ActivityDailyRecord => {
    ensureSlice2State(serverState);
    const key = `${riyadhDayKey()}:${userId}:${roomId}`;
    let rec = serverState.activityDaily![key];
    if (!rec) {
      rec = { messages: 0, giftGold: 0, presenceMinutes: 0, grantedGold: 0, grantedRules: [] };
      serverState.activityDaily![key] = rec;
    }
    return rec;
  };

  const activityGrantedTodayForUser = (userId: string): number => {
    ensureSlice2State(serverState);
    const prefix = `${riyadhDayKey()}:${userId}:`;
    return Object.entries(serverState.activityDaily!)
      .filter(([key]) => key.startsWith(prefix))
      .reduce((sum, [, rec]) => sum + (rec.grantedGold || 0), 0);
  };

  const maybeGrantActivityRewards = (user: UserAccount, roomId: string): ActivityRewardGrant[] => {
    ensureSlice2State(serverState);
    const settings = serverState.activityRewardSettings!;
    if (!settings.enabled || !freeRewardsEnabled(serverState)) return [];
    const rec = activityDailyFor(user.id, roomId);
    const rules: Array<{ rule: ActivityRewardRule; threshold: number; reward: number; value: number }> = [
      { rule: 'messages', threshold: settings.messageThreshold, reward: settings.messageRewardGold, value: rec.messages },
      { rule: 'gifts', threshold: settings.giftGoldThreshold, reward: settings.giftRewardGold, value: rec.giftGold },
      { rule: 'presence', threshold: settings.presenceMinutesThreshold, reward: settings.presenceRewardGold, value: rec.presenceMinutes },
    ];
    const grants: ActivityRewardGrant[] = [];
    for (const { rule, threshold, reward, value } of rules) {
      if (threshold <= 0 || reward <= 0 || value < threshold) continue;
      if (rec.grantedRules.includes(rule)) continue;
      let amount = reward;
      if (settings.dailyCapPerRoom > 0) {
        amount = Math.min(amount, settings.dailyCapPerRoom - rec.grantedGold);
      }
      if (settings.dailyCapPerUser > 0) {
        amount = Math.min(amount, settings.dailyCapPerUser - activityGrantedTodayForUser(user.id));
      }
      if (amount <= 0) continue; // cap reached; rule stays ungranted (caps only shrink today)
      if (adjustGoldWithLedger(user.id, amount, `activity-reward:${rule}`, roomId) === null) continue;
      rec.grantedGold += amount;
      rec.grantedRules.push(rule);
      const grant: ActivityRewardGrant = {
        id: `act-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        userId: user.id,
        userName: user.name,
        roomId,
        rule,
        amountGold: amount,
        dayKey: riyadhDayKey(),
        createdAt: Date.now(),
      };
      serverState.activityRewardGrants = [grant, ...(serverState.activityRewardGrants || [])].slice(0, 1000);
      grants.push(grant);
      wss.clients.forEach((client) => {
        if (wsAuthUserIds.get(client) === user.id && client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'activity:reward', grant }));
        }
      });
    }
    return grants;
  };

  // Single entry point for real activity events. Also feeds family daily-task
  // counters so both systems observe the same verified actions.
  const recordRoomActivity = (
    user: UserAccount,
    roomId: string,
    kind: 'message' | 'gift' | 'presence' | 'seat',
    amount = 1
  ): ActivityRewardGrant[] => {
    const rec = activityDailyFor(user.id, roomId);
    if (kind === 'message') {
      rec.messages += 1;
      bumpFamilyTaskCounter(serverState, user.id, 'roomMessages');
    } else if (kind === 'gift') {
      rec.giftGold += Math.max(0, Math.floor(amount));
      bumpFamilyTaskCounter(serverState, user.id, 'giftsSent');
      bumpFamilyTaskCounter(serverState, user.id, 'giftGold', Math.max(0, Math.floor(amount)));
    } else if (kind === 'presence') {
      rec.presenceMinutes += 1;
      bumpFamilyTaskCounter(serverState, user.id, 'presenceMinutes');
    } else if (kind === 'seat') {
      bumpFamilyTaskCounter(serverState, user.id, 'seatJoins');
    }
    return maybeGrantActivityRewards(user, roomId);
  };

  // Gift sends live in server/overhaul.ts (gift-send) and below (legacy gift).
  // Observe successful responses here so activity/family counters stay in
  // server.ts without touching the overhaul module. Duplicates (idempotent
  // retries) never count twice.
  app.use((req, res, next) => {
    const match = req.method === 'POST' ? req.path.match(/^\/api\/rooms\/([^/]+)\/(gift-send|gift)$/) : null;
    if (!match) { next(); return; }
    const roomId = decodeURIComponent(match[1]);
    const room = serverState.rooms.find((r) => r.id === roomId);
    const gift = (serverState.giftCatalog || []).find(
      (g) => g.id === String(req.body?.giftId || '') && g.active !== false
    );
    const quantity = Math.min(100, Math.max(1, Math.floor(Number(req.body?.quantity) || 1)));
    let recipientCount = 1;
    if (room && req.body?.recipientId === 'all-mic') {
      recipientCount = Math.max(
        1,
        [...new Set(room.seats.map((s) => s.userId).filter(Boolean))].length - 1
      );
    }
    const totalCost = gift ? gift.costGold * quantity * recipientCount : 0;
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      const payload = body as { ok?: boolean; duplicate?: boolean } | null;
      const sender = (req as AuthedRequest).authUser;
      if (payload?.ok && !payload.duplicate && sender && totalCost > 0) {
        const grants = recordRoomActivity(sender, roomId, 'gift', totalCost);
        if (grants.length) broadcastStateSync();
        else schedulePersistDatabase();
      }
      return originalJson(body as never);
    }) as typeof res.json;
    next();
  });

  // Slice 20: owner TOTP step-up gate. Only when the owner has enabled
  // 2FA, only for the owner's own sensitive mutations under
  // /api/admin|ops|system (plus the backup export download), and never
  // for the TOTP management endpoints themselves. Unauthenticated or
  // non-owner requests pass through untouched so routes keep returning
  // their usual 401/403. A fresh code may be sent inline via the
  // x-owner-totp header, or verified once via /api/admin/totp/verify
  // for a 10-minute grant. Login itself is never gated.
  app.use(
    [
      '/api/admin', '/api/ops', '/api/system',
      // Owner money endpoints living outside /api/admin.
      '/api/wallet/recharge', '/api/agency/distribute', '/api/agency/payout',
      '/api/agency/commission', '/api/agency/split', '/api/agency/toggle-auto',
      '/api/agency/host', '/api/agency/requests',
    ],
    (req, res, next) => {
    if (!ownerTotp.isEnabled()) { next(); return; }
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    const fullPath = req.originalUrl.split('?')[0];
    const isBackupExport = req.method === 'GET' && fullPath === '/api/ops/backups/export';
    if (!isMutation && !isBackupExport) { next(); return; }
    if (fullPath.startsWith('/api/admin/totp/')) { next(); return; }
    const { token } = extractSessionToken(req as AuthedRequest);
    const verified = token ? verifyToken(token) : null;
    if (!verified || verified.uid !== PRIMARY_ADMIN_ID) { next(); return; }
    if (Date.now() < ownerTotpStepUpUntil) { next(); return; }
    const inlineCode = String(req.headers['x-owner-totp'] || '').trim();
    if (inlineCode) {
      const result = ownerTotp.verify(inlineCode);
      if (result.ok) {
        ownerTotpStepUpUntil = Date.now() + OWNER_TOTP_STEP_UP_MS;
        next();
        return;
      }
      res.status(result.status).json({ error: result.error, code: result.code, totpRequired: true });
      return;
    }
    res.status(403).json({
      error: 'يلزم تأكيد التحقق بخطوتين قبل هذا الإجراء الحساس؛ أدخل رمز تطبيق المصادقة من بطاقة التحقق في لوحة المالك',
      code: 'OWNER_TOTP_REQUIRED',
      totpRequired: true,
    });
    }
  );

  registerOverhaul(app, {
    requireAuth: requireAuth as never,
    requireOwner: requireOwner as never,
    getState: () => serverState as never,
    adjustGold: adjustGoldWithLedger,
    onStateChanged: broadcastStateSync,
    broadcastAll: (payload) => broadcastJson(payload),
    broadcastToRoom,
    checkRoomAccess: (room, user) => checkRoomAccess(room, user),
    computeWealthBadge,
    revokeSessions: (userId) => {
      revokeAllUserSessions(userId);
    },
    ownerId: PRIMARY_ADMIN_ID,
    onCoinBet: (userId) => {
      const task3 = serverState.tasks.find((t) => t.id === 'task-3');
      if (task3) markUserTaskProgress(serverState, userId, 'task-3', task3.target);
    },
  });

  // Deleted games (owner order 2026-12-18): only fruit + wheel remain.
  // Old table/tournament/card/legacy-bet endpoints answer 410 Gone so
  // stale clients learn the games were removed, not silently broken.
  const deletedGameGone = (_req: Request, res: Response) => {
    res.status(410).json({
      ok: false,
      error: 'هذه اللعبة حُذفت — المتاح الآن فواكه الحظ وعجلة المائدة فقط',
      code: 'GAME_DELETED',
    });
  };
  app.all('/api/games/*', deletedGameGone);
  app.all('/api/jackpot/claim', deletedGameGone);
  app.all('/api/cashback/claim', deletedGameGone);
  app.all('/api/system/luck', deletedGameGone);
  app.all('/api/system/multiplier', deletedGameGone);
  app.all('/api/rooms/:id/game-win', deletedGameGone);

  registerModeration(app, {
    requireAuth: requireAuth as never,
    requireOwner: requireOwner as never,
    getState: () => serverState as never,
    onStateChanged: broadcastStateSync,
  });

  const triggerRoomLiveNotifications = (params: {
    room: VoiceRoom;
    hostId: string;
    hostName: string;
    topic?: string;
    explicit?: boolean;
  }) => {
    const result = liveNotificationManager.dispatchLiveStartNotifications({
      room: params.room,
      allRooms: serverState.rooms,
      allUserIds: serverState.users.map((u) => u.id),
      hostId: params.hostId,
      hostName: params.hostName,
      topic: params.topic,
      explicit: params.explicit,
    });
    if (result.dispatched.size > 0) {
      schedulePersistDatabase();
      pushLiveNotificationsToSockets(result.dispatched);
    }
    return result;
  };

  // Seat grace: a seated speaker who drops (weak network) keeps the seat
  // for 90 seconds; reconnecting inside the window restores it silently.
  const seatDisconnectedAt = new Map<string, number>();
  const SEAT_GRACE_MS = 90 * 1000;
  const seatGraceInterval = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [key, since] of [...seatDisconnectedAt.entries()]) {
      if (now - since < SEAT_GRACE_MS) continue;
      seatDisconnectedAt.delete(key);
      const [roomId, userId] = key.split(':');
      const room = serverState.rooms.find((r) => r.id === roomId);
      const seat = room?.seats.find((s) => s.userId === userId);
      if (room && seat) {
        seat.userId = null;
        seat.userName = null;
        seat.avatar = null;
        seat.isMuted = false;
        seat.isSpeaking = false;
        seat.forceMuted = false;
        if (!room.seats.some((s) => s.userId)) room.isLive = false;
        changed = true;
      }
    }
    if (changed) broadcastStateSync();
  }, 15000);
  seatGraceInterval.unref();

  const markSeatDisconnected = (userId: string | null) => {
    if (!userId) return;
    const stillConnected = [...wss.clients].some(
      (client) => client.readyState === WebSocket.OPEN && wsAuthUserIds.get(client) === userId
    );
    if (stillConnected) return;
    serverState.rooms.forEach((room) => {
      if (room.seats.some((s) => s.userId === userId)) {
        seatDisconnectedAt.set(`${room.id}:${userId}`, Date.now());
      }
    });
  };

  const restoreSeatOnReconnect = (ws: WebSocket, userId: string | null) => {
    if (!userId) return;
    serverState.rooms.forEach((room) => {
      const key = `${room.id}:${userId}`;
      if (!seatDisconnectedAt.has(key)) return;
      seatDisconnectedAt.delete(key);
      const seat = room.seats.find((s) => s.userId === userId);
      if (seat && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({ type: 'room:seat:restored', roomId: room.id, seatNumber: seat.seatNumber })
        );
      }
    });
  };

  wss.on('connection', (ws, request) => {
    operationalMetrics.recordWsConnect(wss.clients.size);
    // Count outbound frames without changing send semantics: record
    // only after the original send returns, rethrow untouched.
    const originalSend = ws.send.bind(ws);
    ws.send = ((data: Parameters<WebSocket['send']>[0], ...rest: unknown[]) => {
      const result = (originalSend as (...args: unknown[]) => unknown)(data, ...rest);
      operationalMetrics.recordWsFrameOut(
        typeof data === 'string' ? Buffer.byteLength(data) : (data as { byteLength?: number })?.byteLength || 0
      );
      return result;
    }) as typeof ws.send;
    // Slice 25: a socket-level error (e.g. a frame over maxPayload,
    // WS_ERR_UNSUPPORTED_MESSAGE_LENGTH) must close only that socket.
    // Without an 'error' listener Node rethrows it as an uncaught
    // exception and the whole server process dies — one oversize
    // frame was a full denial of service.
    ws.on('error', () => {
      try { ws.terminate(); } catch { /* already gone */ }
    });
    let initialViewerId: string | null = null;
    // Slice 32: delta clients opt in via ?delta=1; slice 34 field
    // patches need the separate ?delta=2. Legacy/mobile clients send
    // neither and keep receiving full state:sync frames; delta=1
    // clients keep section delta and never receive patches.
    let deltaOptIn = false;
    let patchOptIn = false;
    try {
      const parsedUrl = new URL(request.url || '/ws', 'http://localhost');
      const deltaParam = parsedUrl.searchParams.get('delta');
      deltaOptIn = deltaParam === '1' || deltaParam === '2';
      patchOptIn = deltaParam === '2';
      const queryToken = parsedUrl.searchParams.get('token')?.trim() || '';
      const cookies = parseCookies(request.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
      const rawToken = queryToken || cookieToken;
      if (rawToken) {
        const verified = verifyToken(rawToken);
        if (
          verified &&
          serverState.users.some((u) => u.id === verified.uid) &&
          !isAccountBanned(verified.uid)
        ) {
          initialViewerId = verified.uid;
        }
      }
    } catch {
      initialViewerId = null;
    }
    wsAuthUserIds.set(ws, initialViewerId);
    if (initialViewerId) {
      const userSockets = [...wss.clients].filter(
        (client) => client !== ws && wsAuthUserIds.get(client) === initialViewerId
      );
      if (userSockets.length >= WS_MAX_PER_USER) {
        ws.close(4429, 'Too many connections for this account');
        return;
      }
    }
    if (deltaOptIn) deltaCapableSockets.add(ws);
    if (patchOptIn) patchCapableSockets.add(ws);
    ws.on('close', () => {
      const pendingInitial = pendingInitialStateTimers.get(ws);
      if (pendingInitial) {
        clearTimeout(pendingInitial);
        pendingInitialStateTimers.delete(ws);
      }
      operationalMetrics.recordWsDisconnect();
      checkOperationalAlerts();
      const watchedRoomId = wsVoiceWatchRoomIds.get(ws);
      if (watchedRoomId) {
        wsVoiceWatchRoomIds.delete(ws);
        broadcastVoicePresence(watchedRoomId, wsAuthUserIds.get(ws) ?? initialViewerId, false);
      }
      markSeatDisconnected(wsAuthUserIds.get(ws) ?? initialViewerId);
    });

    if (deltaOptIn) {
      // Defer the first state frame until the client's state:request so
      // a reconnect can answer with state:unchanged/state:delta against
      // its stored section hashes instead of a full snapshot. A client
      // that never asks still gets the full frame after 1.5 s.
      const timer = setTimeout(() => {
        pendingInitialStateTimers.delete(ws);
        sendSanitizedStateToSocket(ws, { explicit: true });
      }, 1500);
      timer.unref?.();
      pendingInitialStateTimers.set(ws, timer);
    } else {
      sendSanitizedStateToSocket(ws, { explicit: true });
    }
    sendNotificationsInitToSocket(ws);
    restoreSeatOnReconnect(ws, initialViewerId);
    // Telemetry is room-scoped now: clients subscribe per room instead of
    // receiving every room's series on connect.
    ws.send(JSON.stringify({ type: 'room:telemetry:init', telemetryByRoomId: {} }));

    // Per-socket message rate limits. Audio chunks get their own bucket
    // because a live speaker legitimately sends many per second.
    const rateBuckets = {
      audio: { windowStart: Date.now(), count: 0, limit: 50, windowMs: 1000 },
      other: { windowStart: Date.now(), count: 0, limit: 60, windowMs: 10000 },
    };
    let rateViolations = 0;
    const withinRateLimit = (isAudio: boolean): boolean => {
      const bucket = isAudio ? rateBuckets.audio : rateBuckets.other;
      const now = Date.now();
      if (now - bucket.windowStart >= bucket.windowMs) {
        bucket.windowStart = now;
        bucket.count = 0;
      }
      bucket.count += 1;
      return bucket.count <= bucket.limit;
    };

    ws.on('message', (raw) => {
      operationalMetrics.recordWsFrameIn(
        Buffer.isBuffer(raw) ? raw.length : Buffer.byteLength(String(raw))
      );
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          ts?: number;
          roomId?: string;
          seatNumber?: number;
          userId?: string;
          isSpeaking?: boolean;
          to?: string;
          payload?: unknown;
          data?: unknown;
          seq?: unknown;
          knownHash?: string;
          delta?: unknown;
          deltaLevel?: unknown;
          forceFull?: unknown;
          knownSections?: unknown;
        };

        if (!withinRateLimit(msg.type === 'voice:audio')) {
          rateViolations += 1;
          if (rateViolations >= 20) {
            ws.close(4429, 'Message rate limit exceeded');
          }
          return;
        }

        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const verified = verifyToken(msg.token.trim());
          const verifiedUid =
            verified &&
            serverState.users.some((u) => u.id === verified.uid) &&
            !isAccountBanned(verified.uid)
              ? verified.uid
              : null;
          wsAuthUserIds.set(ws, verifiedUid);
          // Delta clients send state:request right after auth; answering
          // here too would waste the reconnect delta. Legacy clients and
          // viewer changes on an established socket still get state now.
          if (!pendingInitialStateTimers.has(ws)) {
            sendSanitizedStateToSocket(ws, { explicit: true });
          }
          sendNotificationsInitToSocket(ws);
          restoreSeatOnReconnect(ws, verifiedUid);
          return;
        }

        if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'pong',
                ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
                serverTime: Date.now(),
              })
            );
          }
          return;
        }

        if (msg.type === 'state:request') {
          // delta:true = slice-32 section delta (also sent by slice-34
          // clients so older servers still answer section delta);
          // deltaLevel:2 (or delta:2) additionally declares field
          // patches. Anything else declares nothing.
          const deltaLevel =
            msg.deltaLevel === 2 || msg.delta === 2
              ? 2
              : msg.delta === true || msg.delta === 1
                ? 1
                : 0;
          if (deltaLevel >= 1) deltaCapableSockets.add(ws);
          if (deltaLevel >= 2) patchCapableSockets.add(ws);
          const pendingInitial = pendingInitialStateTimers.get(ws);
          if (pendingInitial) {
            clearTimeout(pendingInitial);
            pendingInitialStateTimers.delete(ws);
          }
          sendSanitizedStateToSocket(ws, {
            explicit: true,
            knownHash: typeof msg.knownHash === 'string' ? msg.knownHash : undefined,
            knownSections: sanitizeKnownSectionHashes(msg.knownSections),
            forceFull: msg.forceFull === true,
          });
          return;
        }

        if (msg.type === 'room:seats:request' && typeof msg.roomId === 'string') {
          const targetRoomId = msg.roomId.trim();
          if (!targetRoomId || ws.readyState !== WebSocket.OPEN) return;
          const room = serverState.rooms.find((r) => r.id === targetRoomId);
          if (!room) {
            ws.send(
              JSON.stringify({
                type: 'room:seats:sync',
                roomId: targetRoomId,
                notFound: true,
                syncedAt: Date.now(),
              })
            );
            return;
          }
          const seatsViewerId = wsAuthUserIds.get(ws) ?? null;
          const seatsViewer = seatsViewerId
            ? serverState.users.find((u) => u.id === seatsViewerId)
            : undefined;
          const seatsAccess = checkRoomAccess(room, seatsViewer ?? null);
          if (!seatsAccess.ok) {
            ws.send(
              JSON.stringify({
                type: 'room:seats:sync',
                roomId: room.id,
                denied: true,
                code: seatsAccess.code,
                seats: room.seats.map((s) => ({ ...s, userName: null, avatar: null })),
                messages: [],
                listeners: room.listeners,
                heat: room.heat,
                isLocked: true,
                hasPassword: Boolean(roomPasswordHashes[room.id]),
                syncedAt: Date.now(),
              })
            );
            return;
          }
          ws.send(
            JSON.stringify({
              type: 'room:seats:sync',
              roomId: room.id,
              seats: room.seats,
              messages: room.messages.slice(-60),
              listeners: room.listeners,
              heat: room.heat,
              isLocked: Boolean(room.isLocked || roomPasswordHashes[room.id]),
              hasPassword: Boolean(roomPasswordHashes[room.id]),
              syncedAt: Date.now(),
            })
          );
          return;
        }

        if (msg.type === 'room:telemetry:subscribe' && msg.roomId) {
          const room = serverState.rooms.find((r) => r.id === msg.roomId);
          if (!room) return;
          ws.send(
            JSON.stringify({
              type: 'room:telemetry:init',
              roomId: room.id,
              points: ensureRoomTelemetry(room),
            })
          );
          return;
        }

        if (
          msg.type === 'room:speaking' &&
          msg.roomId &&
          typeof msg.seatNumber === 'number'
        ) {
          // Strict server-side WebSocket identity verification: ignore spoofed msg.userId
          const verifiedUserId = wsAuthUserIds.get(ws) ?? null;
          if (!verifiedUserId) return;
          const room = serverState.rooms.find((r) => r.id === msg.roomId);
          if (!room) return;
          const seat = room.seats.find((s) => s.seatNumber === msg.seatNumber);
          if (!seat || seat.userId !== verifiedUserId || seat.isMuted) return;
          seat.isSpeaking = Boolean(msg.isSpeaking);
          broadcastToRoom(
            msg.roomId,
            {
              type: 'room:speaking',
              roomId: msg.roomId,
              seatNumber: msg.seatNumber,
              isSpeaking: seat.isSpeaking,
            },
            ws
          );
          if (seat.isSpeaking) {
            recordRoomTelemetry(room.id, { interaction: 10, voice: 14 }, false);
          }
        }

        if (msg.type === 'voice:watch' || msg.type === 'voice:unwatch') {
          const verifiedUserId = wsAuthUserIds.get(ws) ?? null;
          if (msg.type === 'voice:unwatch') {
            const wasRoomId = wsVoiceWatchRoomIds.get(ws);
            wsVoiceWatchRoomIds.delete(ws);
            const targetRoomId =
              msg.roomId && wasRoomId === msg.roomId ? msg.roomId : wasRoomId;
            if (targetRoomId) {
              broadcastVoicePresence(targetRoomId, verifiedUserId, false);
            }
            return;
          }
          if (!verifiedUserId || !msg.roomId) return;
          const room = serverState.rooms.find((r) => r.id === msg.roomId);
          if (!room) return;
          const watcher = serverState.users.find((u) => u.id === verifiedUserId);
          if (!checkRoomAccess(room, watcher ?? null).ok) return;
          wsVoiceWatchRoomIds.set(ws, msg.roomId);
          broadcastVoicePresence(msg.roomId, verifiedUserId, true);
          sendVoicePresenceList(ws, msg.roomId);
          return;
        }

        if (msg.type === 'voice:audio') {
          // Server-relayed voice transport (SFU-lite): compressed audio
          // chunks (base64 Opus) from a seated, unmuted speaker to everyone
          // seated in or watching the room. Works on any network, including
          // symmetric-NAT mobile carriers where peer-to-peer WebRTC media
          // cannot connect (STUN only). Nothing is persisted.
          const verifiedUserId = wsAuthUserIds.get(ws) ?? null;
          if (!verifiedUserId || !msg.roomId) return;
          const room = serverState.rooms.find((r) => r.id === msg.roomId);
          if (!room) return;
          const senderSeat = room.seats.find((s) => s.userId === verifiedUserId);
          if (!senderSeat || senderSeat.isMuted) return;
          const data = typeof msg.data === 'string' ? msg.data : '';
          if (!data || data.length > 65536) return;
          const seq = typeof msg.seq === 'number' ? msg.seq : 0;
          // Serialize once for all recipients (slice 9 load test: per-
          // recipient JSON.stringify of the same chunk was pure waste at
          // 10 speakers x 19 listeners x 5 chunks/s).
          const frame = JSON.stringify({
            type: 'voice:audio',
            roomId: msg.roomId,
            from: verifiedUserId,
            data,
            seq,
          });
          const seatedIds = new Set(room.seats.map((s) => s.userId).filter(Boolean));
          wss.clients.forEach((client) => {
            if (client === ws || client.readyState !== WebSocket.OPEN) return;
            const uid = wsAuthUserIds.get(client) ?? null;
            if (!uid || uid === verifiedUserId) return;
            if (!seatedIds.has(uid) && wsVoiceWatchRoomIds.get(client) !== msg.roomId)
              return;
            client.send(frame);
          });
          return;
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });
  });

  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyFn: (req) => {
      const b = (req as { body?: Record<string, unknown> }).body || {};
      return String(b.email || b.identifier || b.phone || '').trim().toLowerCase();
    },
    message: 'تم تجاوز عدد محاولات تسجيل الدخول المسموح بها، يرجى المحاولة بعد قليل',
  });
  const otpRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 8,
    keyFn: (req) => normalizePhone(req.body?.phone) || normalizeEmail(req.body?.email) || 'otp',
    message: 'تم إرسال عدد كبير من رموز التحقق لهذا الرقم، يرجى الانتظار',
  });
  const roomPasswordRateLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 12,
    keyFn: (req) => String(req.params?.id || 'room'),
    message: 'تم تجاوز عدد محاولات كلمة مرور الغرفة، يرجى المحاولة لاحقاً',
  });
  // Gift sends: cap per sender so one account cannot flood a room
  // (heat/animation spam) faster than a human tapping. The client
  // already debounces identical sends for 1.5s; 30/min is generous.
  const giftRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    keyFn: (req) => String((req as AuthedRequest).authUser?.id || 'anon'),
    message: 'أرسلت هدايا كثيرة بسرعة، انتظر قليلاً ثم تابع الإهداء',
  });

  // Digital Asset Links for the TWA build. The committed file is a TEMPLATE
  // with a placeholder fingerprint; it is only served once Riad replaces the
  // placeholder with the real Play App Signing SHA-256 fingerprint (see
  // PLAY_RELEASE.md). Serving a placeholder would publish a broken statement,
  // and express.static ignores dotfiles, so this explicit route is required.
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const candidates = [
      path.resolve(__dirname, 'public', '.well-known', 'assetlinks.json'),
      path.resolve(__dirname, 'dist', '.well-known', 'assetlinks.json'),
    ];
    for (const candidate of candidates) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Array<{
          target?: { sha256_cert_fingerprints?: string[] };
        }>;
        const fingerprints = parsed?.[0]?.target?.sha256_cert_fingerprints || [];
        const isRealFingerprint = (fp: string) =>
          /^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/.test(String(fp || '').trim());
        if (!fingerprints.length || !fingerprints.every(isRealFingerprint)) {
          res.setHeader('Cache-Control', 'no-store');
          res.status(404).json({ error: 'ملف الربط غير مهيأ بعد' });
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.json(parsed);
        return;
      } catch {
        // fall through to the next candidate / 404
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'ملف الربط غير مهيأ بعد' });
  });

  // Health, Cache-Busting Version Check & Bootstrap
  app.get('/api/health', (_req, res) => {
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || '').trim();
    const supabaseKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
    const hasValidSupabaseUrl =
      supabaseUrl.startsWith('https://') &&
      !supabaseUrl.includes('YOUR_PROJECT_REF') &&
      supabaseUrl.length > 16;
    const hasValidSupabaseKey =
      !supabaseKey.includes('YOUR_SUPABASE_ANON_KEY') &&
      !/\s/.test(supabaseKey) &&
      ((supabaseKey.startsWith('eyJ') && supabaseKey.split('.').length === 3 && supabaseKey.length > 80) ||
        (supabaseKey.startsWith('sb_publishable_') && supabaseKey.length > 24));
    const rawInviteUrl = (process.env.VITE_PUBLIC_INVITE_URL || '').trim();
    const publicInviteUrl = /^https?:\/\//i.test(rawInviteUrl) && !rawInviteUrl.includes(LEGACY_FRONTEND_HOST)
      ? rawInviteUrl.replace(/\/+$/, '')
      : PUBLIC_APP_URL;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      clients: wss.clients.size,
      wsPath: '/ws',
      supabaseLinked: hasValidSupabaseUrl && hasValidSupabaseKey,
      emailOtpReady: isEmailDeliveryConfigured(),
      emailOtpPublic: EMAIL_OTP_PUBLIC,
      smsOtpReady: isSmsDeliveryConfigured(),
      whatsappOtpReady: isWhatsAppDeliveryConfigured(),
      // Which sign-in paths actually work right now, so the login screen
      // only shows configured buttons (slice 9 login simplification).
      // Email code is public only when EMAIL_OTP_PUBLIC is on AND a
      // delivery provider is configured; until then it is owner-only
      // server-side and must not be advertised to everyone.
      authProviders: {
        emailPassword: true,
        emailCode: EMAIL_OTP_PUBLIC && isEmailDeliveryConfigured(),
        google: hasValidSupabaseUrl && hasValidSupabaseKey,
        facebook: hasValidSupabaseUrl && hasValidSupabaseKey,
        phone: isSmsDeliveryConfigured() || isWhatsAppDeliveryConfigured(),
        whatsapp: isWhatsAppDeliveryConfigured(),
      },
      dbEncryptedAtRest: Boolean(DB_ENCRYPTION_KEY),
      dbMode: pgPool ? 'postgres' : 'file',
      hostingMode: (process.env.RIADCHAT_HOSTING || '').trim() || 'single-server',
      stack: {
        // Live voice path is still the relay; voiceProvider is the
        // slice-16 configuration decision (SFU flag off by default,
        // no LiveKit connection yet). No secrets are exposed here.
        voice: 'websocket-relay',
        voiceProvider: (() => {
          const decision = resolveVoiceProvider(process.env);
          return {
            kind: decision.kind,
            sfuEnabled: decision.sfuEnabled,
            livekitConfigured: decision.livekitConfigured,
          };
        })(),
        games: 'fruit+wheel-server-authoritative',
        livekitConfigured: Boolean(
          (process.env.LIVEKIT_API_KEY || '').trim() && (process.env.LIVEKIT_API_SECRET || '').trim()
        ),
        colyseusConfigured: Boolean((process.env.COLYSEUS_URL || '').trim()),
        turnConfigured: Boolean((process.env.VITE_TURN_URL || '').trim()),
      },
      publicInviteUrl,
      version: SERVER_BUILD_VERSION,
      serverTime: Date.now(),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // Slice 16-18: Web Push config + owner-scoped subscription storage
  // (routes in server/webPush.ts; sending only when VAPID is valid).
  registerWebPushRoutes(app, requireAuth, pushSubscriptions);

  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      version: SERVER_BUILD_VERSION,
      startedAt: SERVER_STARTED_AT,
      appName: 'مرح',
    });
  });

  app.get('/api/state', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ state: sanitizeStateForClient(serverState, req.authUser?.id || null) });
  });

  // ============================================================================
  // REAL MULTI-PROVIDER AUTHENTICATION & REFERRAL ATTRIBUTION ROUTES
  // ============================================================================
  const recentOtpVerifiedUsers = new Map<string, number>();
  const otpFailureLockouts = new Map<string, number>();
  const otpFailureCounts = new Map<string, number>();
  const OTP_FAILURE_LIMIT = 5;
  const OTP_FAILURE_LOCK_MS = 15 * 60 * 1000;
  const otpLockRemainingSec = (target: string): number => {
    const until = otpFailureLockouts.get(target) || 0;
    return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
  };
  const recordOtpFailure = (target: string): void => {
    const fails = (otpFailureCounts.get(target) || 0) + 1;
    if (fails >= OTP_FAILURE_LIMIT) {
      otpFailureLockouts.set(target, Date.now() + OTP_FAILURE_LOCK_MS);
      otpFailureCounts.set(target, 0);
    } else {
      otpFailureCounts.set(target, fails);
    }
  };

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const freshToken = signToken(me.id, me.role);
    setSessionCookie(req, res, freshToken);
    res.json({
      ok: true,
      token: freshToken,
      user: sanitizeUserForClient(me, me.id),
      state: sanitizeStateForClient(serverState, me.id),
    });
  });

  // ── Slice 5: community guidelines consent + account settings ─────────────
  app.post('/api/auth/guidelines/accept', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    if (!me.guidelinesAcceptedAt) {
      me.guidelinesAcceptedAt = new Date().toISOString();
      schedulePersistDatabase();
      broadcastStateSync();
    }
    res.json({ ok: true, guidelinesAcceptedAt: me.guidelinesAcceptedAt });
  });

  app.patch('/api/user/settings', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const settings = ensureUserSettings(me);
    if (typeof req.body?.notificationsEnabled === 'boolean') {
      settings.notificationsEnabled = req.body.notificationsEnabled;
    }
    if (typeof req.body?.hideGifts === 'boolean') {
      settings.hideGifts = req.body.hideGifts;
    }
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, settings });
  });

  app.post('/api/user/block', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const targetId = String(req.body?.userId || '').trim();
    if (!targetId || targetId === me.id) {
      res.status(400).json({ error: 'مستخدم غير صالح للحظر' });
      return;
    }
    if (!serverState.users.some((u) => u.id === targetId)) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    const settings = ensureUserSettings(me);
    const blocked = settings.blockedUserIds.includes(targetId);
    settings.blockedUserIds = blocked
      ? settings.blockedUserIds.filter((id) => id !== targetId)
      : [...settings.blockedUserIds, targetId].slice(-500);
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, blocked: !blocked, settings });
  });

  // ── Slice 5: owner-configured recharge data (packages/agents/rate) ───────
  app.get('/api/wallet/recharge-config', requireAuth, (_req: AuthedRequest, res) => {
    const cfg = ensureRechargeSettings(serverState);
    res.json(rechargeConfigView(cfg, serverState.users));
  });

  // Slice 20: optional owner TOTP 2FA management (owner-only). The
  // secret is returned only by setup, recovery codes only by
  // confirm/regenerate; neither is ever logged or audited. Confirming
  // setup and verifying a code both open the 10-minute step-up grant
  // the gate above checks for sensitive owner mutations.
  const auditOwnerTotp = (action: string) => {
    serverState.adminAuditLog = [
      {
        id: `audit-${Date.now()}-${crypto.randomInt(1e6)}`,
        actorId: PRIMARY_ADMIN_ID,
        action,
        detail: '',
        createdAt: Date.now(),
      },
      ...(serverState.adminAuditLog || []),
    ].slice(0, 500);
  };
  app.get('/api/admin/totp/status', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    res.json({
      ok: true,
      ...ownerTotp.status(),
      stepUpActive: Date.now() < ownerTotpStepUpUntil,
      stepUpUntil: ownerTotpStepUpUntil || undefined,
    });
  });
  app.post('/api/admin/totp/setup', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    const account = PRIMARY_ADMIN_EMAIL || `owner-${PRIMARY_ADMIN_ID}`;
    const result = ownerTotp.beginSetup(account);
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
    res.json({
      ok: true,
      secret: result.secretBase32,
      otpauthUri: result.otpauthUri,
      pendingExpiresAt: result.pendingExpiresAt,
    });
  });
  app.post('/api/admin/totp/confirm', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
    const result = ownerTotp.confirmSetup(String(req.body?.code || ''));
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
    ownerTotpStepUpUntil = Date.now() + OWNER_TOTP_STEP_UP_MS;
    auditOwnerTotp('owner-totp-enabled');
    await persistDatabaseNowAsync();
    res.json({ ok: true, enabled: true, recoveryCodes: result.recoveryCodes, stepUpUntil: ownerTotpStepUpUntil });
  });
  app.post('/api/admin/totp/cancel', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    ownerTotp.cancelSetup();
    res.json({ ok: true, ...ownerTotp.status() });
  });
  app.post('/api/admin/totp/verify', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const result = ownerTotp.verify(String(req.body?.code || ''));
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
    ownerTotpStepUpUntil = Date.now() + OWNER_TOTP_STEP_UP_MS;
    res.json({ ok: true, method: result.method, stepUpUntil: ownerTotpStepUpUntil });
  });
  app.post('/api/admin/totp/disable', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
    const result = ownerTotp.disable(String(req.body?.code || ''));
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
    ownerTotpStepUpUntil = 0;
    auditOwnerTotp('owner-totp-disabled');
    await persistDatabaseNowAsync();
    res.json({ ok: true, enabled: false });
  });
  app.post('/api/admin/totp/recovery-codes', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
    const result = ownerTotp.regenerateRecoveryCodes(String(req.body?.code || ''));
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
    ownerTotpStepUpUntil = Date.now() + OWNER_TOTP_STEP_UP_MS;
    auditOwnerTotp('owner-totp-recovery-regenerated');
    await persistDatabaseNowAsync();
    res.json({ ok: true, recoveryCodes: result.recoveryCodes, stepUpUntil: ownerTotpStepUpUntil });
  });

  // Slice 8: owner-assisted password recovery. While public email-code login
  // is off, a user who forgot their password contacts the owner, who resets
  // it here after verifying identity out-of-band. The new password is hashed
  // immediately, never logged, never echoed, and all of the user's sessions
  // are revoked (tokenVersion bump + live sockets closed) so the old
  // password/session cannot be reused.
  app.post('/api/admin/users/:id/reset-password', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
    const target = serverState.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    if (target.id === PRIMARY_ADMIN_ID) {
      res.status(400).json({ error: 'لا يمكن إعادة تعيين كلمة مرور المالك من هنا — استخدم تغيير كلمة المرور أو استعادة المالك' });
      return;
    }
    if (req.body?.confirm !== true) {
      res.status(400).json({ error: 'يلزم تأكيد إعادة التعيين' });
      return;
    }
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون بين 8 و128 حرفاً' });
      return;
    }
    let cred = authCredentials.find((c) => c.userId === target.id);
    if (!cred) {
      cred = { userId: target.id, email: target.email };
      authCredentials.push(cred);
    }
    const hashed = hashPassword(newPassword);
    cred.passwordHash = hashed.hash;
    cred.passwordSalt = hashed.salt;
    if (!cred.email && target.email) cred.email = target.email;
    revokeAllUserSessions(target.id);
    serverState.adminAuditLog = [
      {
        id: `audit-${Date.now()}-${crypto.randomInt(1e6)}`,
        actorId: req.authUser!.id,
        action: 'user-password-reset',
        detail: target.id,
        createdAt: Date.now(),
      },
      ...(serverState.adminAuditLog || []),
    ].slice(0, 500);
    await persistDatabaseNowAsync();
    broadcastStateSync();
    res.json({ ok: true, userId: target.id, sessionsRevoked: true });
  });

  // Owner-recorded recharge (e.g. via approved recharge outlets): credits
  // through the ledger and awards SVIP points from the recorded USD value.
  app.post('/api/admin/record-recharge', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const target = serverState.users.find((u) => u.id === String(req.body?.userId || ''));
    if (!target) { res.status(404).json({ error: 'المستخدم غير موجود' }); return; }
    const decision = recordRechargeDecision(req.body);
    if (!decision.ok) { res.status(decision.status).json({ error: decision.error }); return; }
    const { gold, diamonds, priceUsd } = decision;
    if (gold > 0) adjustGoldWithLedger(target.id, gold, 'recorded-recharge', `usd:${priceUsd}`);
    if (diamonds > 0) target.diamonds = Number((target.diamonds + diamonds).toFixed(2));
    const svipLevel = awardSvipPoints(target, priceUsd);
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, userId: target.id, gold: target.gold, diamonds: target.diamonds, svipLevel, svipPoints: target.svipPoints || 0 });
  });

  app.post('/api/admin/recharge-config', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const cfg = applyRechargeConfigPatch(ensureRechargeSettings(serverState), req.body);
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, config: cfg });
  });

  app.patch('/api/auth/credentials', requireAuth, authRateLimiter, async (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';

    if (!rawPhone && !newPassword) {
      res.status(400).json({ error: 'يرجى تحديد رقم الهاتف الجديد أو كلمة المرور الجديدة' });
      return;
    }

    let nextPhone = '';
    if (rawPhone) {
      nextPhone = normalizePhone(normalizeLoginDigits(rawPhone));
      if (!nextPhone || nextPhone.length < 9 || nextPhone.length > 20) {
        res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح مع رمز الدولة' });
        return;
      }
      const phoneTaken = authCredentials.some(
        (c) => c.userId !== me.id && c.phone && c.phone === nextPhone
      );
      if (phoneTaken) {
        res.status(409).json({ error: 'رقم الهاتف مستخدم بالفعل في حساب آخر' });
        return;
      }
    }

    let cred = authCredentials.find((c) => c.userId === me.id);
    if (!cred) {
      cred = {
        userId: me.id,
        email: me.email,
        phone: me.phone,
      };
      authCredentials.push(cred);
    }

    const otpExpiry = recentOtpVerifiedUsers.get(me.id) || 0;
    const hasRecentOtp = otpExpiry > Date.now();
    const hasExistingPassword = Boolean(cred.passwordHash && cred.passwordSalt);

    if (newPassword) {
      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون بين 8 و128 حرفاً' });
        return;
      }
      if (hasExistingPassword && !hasRecentOtp) {
        if (
          !currentPassword ||
          !verifyPassword(currentPassword, cred.passwordHash!, cred.passwordSalt!)
        ) {
          res.status(401).json({
            error: 'يرجى إدخال كلمة المرور الحالية بشكل صحيح أو التحقق أولاً عبر رمز الهاتف (OTP)',
          });
          return;
        }
      }
    } else if (nextPhone && hasExistingPassword && !hasRecentOtp) {
      if (
        !currentPassword ||
        !verifyPassword(currentPassword, cred.passwordHash!, cred.passwordSalt!)
      ) {
        res.status(401).json({
          error: 'يرجى تأكيد كلمة المرور الحالية أو التحقق عبر رمز الهاتف (OTP) قبل تغيير رقم الهاتف',
        });
        return;
      }
    }

    if (nextPhone) {
      cred.phone = nextPhone;
      me.phone = nextPhone;
    }
    if (newPassword) {
      const hashed = hashPassword(newPassword);
      cred.passwordHash = hashed.hash;
      cred.passwordSalt = hashed.salt;
    }

    recentOtpVerifiedUsers.delete(me.id);
    await persistDatabaseNowAsync();
    broadcastStateSync();

    res.json({
      ok: true,
      user: sanitizeUserForClient(me, me.id),
      phoneUpdated: Boolean(nextPhone),
      passwordUpdated: Boolean(newPassword),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const { token } = extractSessionToken(req);
    const verified = token ? verifyToken(token) : null;
    clearSessionCookie(req, res);
    agency2faManager.revokeFromRequest(req, res);
    if (verified) {
      // Invalidate the token itself, not just the cookie: bump tokenVersion
      // and close live sockets. Tokens are per-user (not per-device), so
      // this signs the account out everywhere — intentional and documented.
      revokeAllUserSessions(verified.uid);
      schedulePersistDatabase();
      broadcastStateSync();
    }
    res.json({ ok: true });
  });

  // ============================================================================
  // ACCOUNT DELETION (Google Play requirement): self-service, immediate.
  // Strong confirmation: the user must type «حذف», and when the account has a
  // password (and was not just OTP-verified) must also re-enter it. The
  // primary owner (ID 900 / OWNER) can never delete themself through here.
  // Personal data and content are removed; financial/operational records that
  // must be retained (Play orders, coin ledger, gifts, transfers, moderation
  // reports) are anonymized instead. The audit entry carries no personal data.
  // Public explanation: /delete-account.html
  // ============================================================================
  app.post('/api/auth/delete-account', requireAuth, authRateLimiter, async (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const uid = me.id;

    if (uid === PRIMARY_ADMIN_ID || me.role === 'OWNER') {
      res.status(403).json({
        error: 'حساب المالك محمي ولا يمكن حذفه من داخل التطبيق',
        code: 'OWNER_ACCOUNT_PROTECTED',
      });
      return;
    }

    const confirmation = typeof req.body?.confirmation === 'string' ? req.body.confirmation.trim() : '';
    if (confirmation !== 'حذف') {
      res.status(400).json({
        error: 'للتأكيد اكتب كلمة «حذف» في خانة التأكيد',
        code: 'DELETE_CONFIRMATION_REQUIRED',
      });
      return;
    }

    const cred = authCredentials.find((c) => c.userId === uid);
    const hasPassword = Boolean(cred?.passwordHash && cred?.passwordSalt);
    const hasRecentOtp = (recentOtpVerifiedUsers.get(uid) || 0) > Date.now();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (hasPassword && (!hasRecentOtp || password)) {
      if (!password || !verifyPassword(password, cred!.passwordHash!, cred!.passwordSalt!)) {
        res.status(401).json({
          error: 'أدخل كلمة مرور حسابك بشكل صحيح لتأكيد حذف الحساب',
          code: 'DELETE_PASSWORD_REQUIRED',
        });
        return;
      }
    }

    const DELETED = 'deleted-account';
    const DELETED_NAME = 'مستخدم محذوف';
    const summary = {
      roomsDeleted: 0,
      postsDeleted: 0,
      directMessagesDeleted: 0,
      familiesLeft: 0,
    };

    // 1) Revoke every session first (tokenVersion bump + live sockets +
    //    agency 2FA), so no in-flight request can act as this user afterwards.
    revokeAllUserSessions(uid);
    agency2faManager.revokeFromRequest(req, res);
    recentOtpVerifiedUsers.delete(uid);
    if (cred?.email) pendingOtpStore.delete(cred.email);
    if (cred?.phone) pendingOtpStore.delete(cred.phone);
    if (me.email) pendingOtpStore.delete(me.email);
    if (me.phone) pendingOtpStore.delete(me.phone);
    idempotencyCache.clear();

    // 2) Rooms: rooms the user owns (incl. the personal room) are deleted with
    //    their password hashes and access grants; in other rooms the user's
    //    seat, messages and ban/kick entries are removed.
    const ownedRoomIds = new Set(
      serverState.rooms.filter((r) => r.ownerId === uid).map((r) => r.id)
    );
    summary.roomsDeleted = ownedRoomIds.size;
    serverState.rooms = serverState.rooms.filter((r) => !ownedRoomIds.has(r.id));
    for (const roomId of ownedRoomIds) {
      delete roomPasswordHashes[roomId];
      revokeRoomAccess(roomId);
    }
    clearUserRoomAccess(uid);
    pushSubscriptions.clearUser(uid);
    for (const key of [...presenceHeartbeatAt.keys()]) {
      if (key.endsWith(`:${uid}`)) presenceHeartbeatAt.delete(key);
    }
    for (const key of [...seatDisconnectedAt.keys()]) {
      if (key.endsWith(`:${uid}`)) seatDisconnectedAt.delete(key);
    }
    for (const room of serverState.rooms) {
      room.messages = (room.messages || []).filter((m) => m.senderId !== uid);
      room.seats = (room.seats || []).map((seat) =>
        seat.userId === uid
          ? { ...seat, userId: null, userName: null, avatar: null, isMuted: false, isSpeaking: false, forceMuted: false }
          : seat
      );
      if (room.bannedUserIds) room.bannedUserIds = room.bannedUserIds.filter((id) => id !== uid);
      if (room.kickedUserIds) room.kickedUserIds = room.kickedUserIds.filter((id) => id !== uid);
    }

    // 3) Posts, comments, likes and direct messages.
    summary.postsDeleted = serverState.posts.filter((p) => p.authorId === uid).length;
    serverState.posts = serverState.posts
      .filter((p) => p.authorId !== uid)
      .map((p) => {
        const likedBy = (p.likedBy || []).filter((id) => id !== uid);
        return {
          ...p,
          likedBy,
          likes: likedBy.length,
          comments: (p.comments || []).filter((c) => c.authorId !== uid),
        };
      });
    const beforeDms = serverState.directMessages.length;
    serverState.directMessages = serverState.directMessages.filter(
      (dm) => dm.senderId !== uid && dm.recipientId !== uid
    );
    summary.directMessagesDeleted = beforeDms - serverState.directMessages.length;

    // 4) Families: remove membership and own messages; ownership passes to the
    //    earliest-joined admin/member (same rule as leaving), or the family is
    //    deleted when it becomes empty.
    const remainingFamilies: FamilyRecord[] = [];
    for (const fam of serverState.families || []) {
      fam.messages = (fam.messages || []).filter((m) => m.senderId !== uid);
      if (!fam.memberIds.includes(uid)) {
        remainingFamilies.push(fam);
        continue;
      }
      summary.familiesLeft += 1;
      fam.memberIds = fam.memberIds.filter((id) => id !== uid);
      if (fam.memberRoles) delete fam.memberRoles[uid];
      if (fam.memberJoinedAt) delete fam.memberJoinedAt[uid];
      if (fam.memberPoints) delete fam.memberPoints[uid];
      if (fam.memberIds.length === 0) continue;
      if (fam.ownerId === uid) {
        const byJoin = [...fam.memberIds].sort((a, b) =>
          String(fam.memberJoinedAt?.[a] || '').localeCompare(String(fam.memberJoinedAt?.[b] || ''))
        );
        const heir = byJoin.find((id) => fam.memberRoles?.[id] === 'admin') || byJoin[0];
        fam.ownerId = heir;
        fam.ownerName = serverState.users.find((u) => u.id === heir)?.name || DELETED_NAME;
        fam.memberRoles = { ...(fam.memberRoles || {}), [heir]: 'owner' };
      }
      remainingFamilies.push(fam);
    }
    serverState.families = remainingFamilies;

    // 5) Personal records deleted outright.
    serverState.invites = serverState.invites.filter((inv) => inv.inviterId !== uid);
    serverState.agencyRequests = serverState.agencyRequests.filter((r) => r.userId !== uid);
    serverState.hosts = serverState.hosts.filter((h) => h.userId !== uid);
    serverState.moderators = serverState.moderators.filter((m) => m.specialId !== uid);
    serverState.coinBets = (serverState.coinBets || []).filter((b) => b.userId !== uid);
    if (serverState.userTaskState) delete serverState.userTaskState[uid];
    if (serverState.userStreaks) delete serverState.userStreaks[uid];
    serverState.coinAutoBets = (serverState.coinAutoBets || []).filter((a) => a.userId !== uid);
    serverState.coinProgressClaims = (serverState.coinProgressClaims || []).filter((c) => c.userId !== uid);
    if (serverState.familyTaskDaily) delete serverState.familyTaskDaily[uid];
    if (serverState.activityDaily) {
      for (const key of Object.keys(serverState.activityDaily)) {
        if (key.split(':')[1] === uid) delete serverState.activityDaily[key];
      }
    }
    for (const user of serverState.users) {
      if (user.referredBy === uid) delete user.referredBy;
    }

    // 6) Records retained for accounting / fraud prevention / moderation are
    //    anonymized: no name, email, phone or account id remains attached.
    serverState.playOrders = (serverState.playOrders || []).map((o) =>
      o.userId === uid ? { ...o, userId: DELETED } : o
    );
    serverState.transfers = serverState.transfers.map((t) =>
      t.recipientId === uid ? { ...t, recipientId: DELETED, recipientName: DELETED_NAME } : t
    );
    serverState.coinLedger = (serverState.coinLedger || []).map((e) =>
      e.userId === uid ? { ...e, userId: DELETED } : e
    );
    serverState.giftLog = (serverState.giftLog || []).map((g) => ({
      ...g,
      senderId: g.senderId === uid ? DELETED : g.senderId,
      senderName: g.senderId === uid ? DELETED_NAME : g.senderName,
      recipientIds: (g.recipientIds || []).map((id) => (id === uid ? DELETED : id)),
    }));
    serverState.activityRewardGrants = (serverState.activityRewardGrants || []).map((g) =>
      g.userId === uid ? { ...g, userId: DELETED } : g
    );
    serverState.coinRounds = (serverState.coinRounds || []).map((round) => ({
      ...round,
      winners: (round.winners || []).map((w) =>
        w.userId === uid ? { ...w, userId: DELETED, userName: DELETED_NAME, avatar: '' } : w
      ),
    }));
    // Slice 29: report anonymization in server/moderation.ts (verbatim).
    serverState.reports = anonymizeReportsForDeletedUser(
      serverState.reports, uid, DELETED, DELETED_NAME
    );
    serverState.adminAuditLog = (serverState.adminAuditLog || []).map((entry) => {
      const scrubbed = { ...entry } as typeof entry & { targetId?: string };
      if (scrubbed.actorId === uid) scrubbed.actorId = DELETED;
      if (scrubbed.targetId === uid) delete scrubbed.targetId;
      if (typeof scrubbed.detail === 'string') {
        scrubbed.detail = scrubbed.detail.replace(
          new RegExp(`\\b${uid.replace(/[.*+?^${'{}'}()|[\\]\\\\]/g, '\\$&')}\\b`, 'g'),
          DELETED
        );
      }
      return scrubbed;
    });

    // 7) Notifications and room follows, incl. notifications other users hold
    //    about the deleted user's rooms.
    const notifState = liveNotificationManager.exportState();
    delete notifState.notificationsByUser[uid];
    delete notifState.followedRoomsByUser[uid];
    delete notifState.preferencesByUser[uid];
    for (const otherId of Object.keys(notifState.notificationsByUser)) {
      notifState.notificationsByUser[otherId] = (
        notifState.notificationsByUser[otherId] || []
      ).filter((n) => n.hostId !== uid && !ownedRoomIds.has(n.roomId));
    }
    for (const otherId of Object.keys(notifState.followedRoomsByUser)) {
      notifState.followedRoomsByUser[otherId] = (
        notifState.followedRoomsByUser[otherId] || []
      ).filter((roomId) => !ownedRoomIds.has(roomId));
    }

    // 8) Archived rooms/moderators in governance state get the same treatment.
    governanceState.archivedRooms = governanceState.archivedRooms
      .filter((entry) => {
        const room = entry.room as { id?: string; ownerId?: string };
        return room.ownerId !== uid && !(room.id && ownedRoomIds.has(room.id));
      })
      .map((entry) => {
        const room = entry.room as {
          messages?: Array<{ senderId?: string }>;
          seats?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(room.messages)) {
          room.messages = room.messages.filter((m) => m.senderId !== uid);
        }
        if (Array.isArray(room.seats)) {
          room.seats = room.seats.map((seat) =>
            seat.userId === uid
              ? { ...seat, userId: null, userName: null, avatar: null }
              : seat
          );
        }
        return entry.archivedBy === uid ? { ...entry, archivedBy: DELETED } : entry;
      });
    governanceState.archivedModerators = governanceState.archivedModerators.filter((entry) => {
      const mod = entry.moderator as { specialId?: string };
      return mod.specialId !== uid;
    });

    // 9) The account and its credentials themselves, plus a PII-free audit
    //    entry (no id, name, email or phone — only that a deletion happened).
    serverState.users = serverState.users.filter((u) => u.id !== uid);
    authCredentials = authCredentials.filter((c) => c.userId !== uid);
    if (serverState.currentUserId === uid) serverState.currentUserId = PRIMARY_ADMIN_ID;
    ensureOverhaulState(serverState);
    serverState.adminAuditLog = [
      {
        id: `audit-${Date.now()}-${crypto.randomInt(1e6)}`,
        actorId: DELETED,
        action: 'account-deleted',
        detail: 'self-service account deletion completed',
        createdAt: Date.now(),
      },
      ...(serverState.adminAuditLog || []),
    ].slice(0, 500);

    await persistDatabaseNowAsync();
    broadcastStateSync();
    clearSessionCookie(req, res);
    res.json({ ok: true, deleted: true, summary });
  });

  // Fail-closed: the owner password is provisioned only via the
  // PRIMARY_ADMIN_PASSWORD environment variable (Railway Variables) or the
  // email recovery flow below. HTTP owner-claim is permanently disabled so a
  // first visitor can never become owner ID 900.
  app.post('/api/auth/owner-claim', authRateLimiter, async (_req, res) => {
    res.status(403).json({
      error: 'تفعيل كلمة مرور المالك يتم من متغيرات بيئة الخادم أو عبر استعادة البريد الإلكتروني فقط',
      code: 'OWNER_CLAIM_DISABLED',
    });
  });

  // ============================================================================
  // OWNER ACCOUNT RECOVERY VIA PRIMARY_ADMIN_EMAIL (ID: 900)
  // ============================================================================
  app.get('/api/auth/owner-recovery/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ...ownerRecoveryManager.getStatus({
        primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
        isProd: !ALLOW_OTP_PREVIEW,
      }),
    });
  });

  app.post('/api/auth/owner-recovery/request', otpRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ownerUser = serverState.users.find((u) => u.id === PRIMARY_ADMIN_ID);
    const ipHint = maskIpAddress(getClientIp(req));
    const result = await ownerRecoveryManager.requestRecoveryCode({
      inputEmail: String(req.body?.email || ''),
      primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
      ownerName: ownerUser?.name || 'المالك الرئيسي',
      isProd: !ALLOW_OTP_PREVIEW,
      ipHint,
    });
    schedulePersistDatabase();
    if (!result.ok) {
      if (result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      res.status(result.status).json({
        error: result.error,
        ...(result.retryAfterSec ? { retryAfterSec: result.retryAfterSec } : {}),
      });
      return;
    }
    res.json({
      ok: true,
      maskedEmail: result.maskedEmail,
      deliveryMode: result.deliveryMode,
      expiresInSec: result.expiresInSec,
      resendCooldownSec: result.resendCooldownSec,
      ...(result.previewOtp && ALLOW_OTP_PREVIEW ? { previewOtp: result.previewOtp } : {}),
    });
  });

  app.post('/api/auth/owner-recovery/complete', authRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const code = String(req.body?.code || '').trim();
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const ipHint = maskIpAddress(getClientIp(req));

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون بين 8 و128 حرفاً' });
      return;
    }

    let nextPhone = '';
    if (rawPhone) {
      nextPhone = normalizePhone(normalizeLoginDigits(rawPhone));
      if (!nextPhone || nextPhone.length < 9 || nextPhone.length > 20) {
        res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح مع رمز الدولة (مثال: +967...)' });
        return;
      }
      const phoneTaken = authCredentials.some(
        (c) => c.userId !== PRIMARY_ADMIN_ID && c.phone && c.phone === nextPhone
      );
      if (phoneTaken) {
        res.status(409).json({ error: 'رقم الهاتف مستخدم بالفعل في حساب آخر' });
        return;
      }
    }

    const ownerUser = serverState.users.find((u) => u.id === PRIMARY_ADMIN_ID);
    if (!ownerUser) {
      res.status(404).json({ error: 'حساب المالك الرئيسي غير موجود' });
      return;
    }

    const verified = ownerRecoveryManager.verifyRecoveryCode({ code, ipHint });
    if (!verified.ok) {
      schedulePersistDatabase();
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    let ownerCred = authCredentials.find((c) => c.userId === PRIMARY_ADMIN_ID);
    if (!ownerCred) {
      ownerCred = {
        userId: PRIMARY_ADMIN_ID,
        email: PRIMARY_ADMIN_EMAIL,
        phone: ownerUser.phone || '+966500000900',
        tokenVersion: 1,
      };
      authCredentials.unshift(ownerCred);
    }

    const hashed = hashPassword(newPassword);
    ownerCred.email = PRIMARY_ADMIN_EMAIL;
    ownerCred.passwordHash = hashed.hash;
    ownerCred.passwordSalt = hashed.salt;
    if (nextPhone) {
      ownerCred.phone = nextPhone;
      ownerUser.phone = nextPhone;
    }

    // Revoke ALL prior sessions (HTTP tokens, cookies, WebSockets, and Agency 2FA sessions)
    const revokedSessions = revokeAllUserSessions(PRIMARY_ADMIN_ID);
    ownerRecoveryManager.recordRecoveryCompleted({
      maskedEmail: verified.maskedEmail || maskEmail(PRIMARY_ADMIN_EMAIL),
      deliveryMode: verified.deliveryMode,
      phoneUpdated: Boolean(nextPhone),
      revokedSessions,
      ipHint,
    });
    await persistDatabaseNowAsync();
    broadcastStateSync();

    // Sign brand-new session with incremented tokenVersion for immediate login
    const freshToken = signToken(ownerUser.id, ownerUser.role);
    setSessionCookie(req, res, freshToken);
    agency2faManager.clearCookie(req, res);

    res.json({
      ok: true,
      token: freshToken,
      user: sanitizeUserForClient(ownerUser, ownerUser.id),
      state: sanitizeStateForClient(serverState, ownerUser.id),
      phoneUpdated: Boolean(nextPhone),
      revokedSessions,
    });
  });

  app.get('/api/system/owner-recovery-audit', requireAuth, requireOwner, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: ownerRecoveryManager.getStatus({
        primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
        isProd: !ALLOW_OTP_PREVIEW,
      }),
      auditLog: ownerRecoveryManager.exportAuditLog(),
    });
  });

  app.post('/api/auth/register', authRateLimiter, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const referralCode = String(req.body?.referralCode || '').trim();

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'يرجى إدخال اسم العرض (حرفان على الأقل)' });
      return;
    }
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون بين 8 و128 حرفاً' });
      return;
    }
    if (authCredentials.some((c) => c.email === email)) {
      res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقاً، يرجى تسجيل الدخول' });
      return;
    }

    const { user, referralResult } = createNewRegisteredUser({
      name,
      email,
      password,
      authProvider: 'email',
      referralCode,
    });

    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  app.post('/api/auth/login', authRateLimiter, (req, res) => {
    const rawIdentifier = String(req.body?.email || req.body?.identifier || '').trim();
    const identifier = normalizeLoginDigits(rawIdentifier);
    const password = String(req.body?.password || '');
    const email = normalizeEmail(identifier);
    const normalizedPhone = normalizePhone(identifier);

    if (!identifier || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور' });
      return;
    }

    const cred = authCredentials.find(
      (c) =>
        (c.email && c.email === email) ||
        c.userId === identifier ||
        (c.phone && normalizedPhone.length >= 9 && c.phone === normalizedPhone)
    );
    if (!cred) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
      return;
    }
    if (!cred.passwordHash || !cred.passwordSalt) {
      if (cred.userId === PRIMARY_ADMIN_ID && isOwnerPasswordClaimRequired()) {
        res.status(403).json({
          error: 'يرجى تفعيل كلمة مرور المالك لأول مرة أولاً',
          code: 'OWNER_CLAIM_REQUIRED',
        });
        return;
      }
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
      return;
    }
    if (!verifyPassword(password, cred.passwordHash, cred.passwordSalt)) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
      return;
    }

    const user = serverState.users.find((u) => u.id === cred.userId);
    if (!user) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
      return;
    }
    if (user.isBanned && user.id !== PRIMARY_ADMIN_ID) {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
      return;
    }

    // Ensure every registered user owns a personal room (created if missing)
    ensurePersonalRoom(user);

    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    res.json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: false,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });


  // Email-code login (passwordless) for regular users — same OTP store as phone, delivered via Resend/SMTP
  app.post('/api/auth/email/send-code', otpRateLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح (مثال: name@example.com)' });
      return;
    }
    // Slice 8 gate: while EMAIL_OTP_PUBLIC is off, only the owner email may
    // request a code (the current provider can only deliver there anyway).
    // Everyone else gets a clear Arabic pointer to the working paths instead
    // of a provider failure. No code is generated or stored for them.
    if (!EMAIL_OTP_PUBLIC && email !== PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'الدخول برمز البريد غير مفعّل حالياً — سجّل دخولك بكلمة المرور أو عبر Google أو Facebook',
        code: 'EMAIL_OTP_DISABLED',
      });
      return;
    }
    // Note: the owner email may use this same flow — receiving the code proves mailbox
    // ownership (same assurance as owner recovery). The owner-only UI stays hidden from users.
    const code = generateOtpCode();
    pendingOtpStore.set(`email:${email}`, {
      code,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
    });
    const dispatch = await dispatchEmailLoginOtp({
      destination: email,
      code,
      userName: String(req.body?.name || 'عضو مرح'),
      isProd: !ALLOW_OTP_PREVIEW,
    });
    if (!dispatch.ok) {
      pendingOtpStore.delete(`email:${email}`);
      res.status(503).json({
        error: dispatch.error || 'تعذر إرسال رمز التحقق إلى البريد حالياً',
        deliveryMode: dispatch.deliveryMode,
        errorCode: dispatch.errorCode,
      });
      return;
    }
    res.json({
      ok: true,
      email,
      expiresInSec: 300,
      deliveryMode: dispatch.deliveryMode,
      ...(dispatch.previewOtp && ALLOW_OTP_PREVIEW ? { previewOtp: dispatch.previewOtp } : {}),
    });
  });

  app.post('/api/auth/email/verify-code', otpRateLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    // Same slice 8 gate as send-code: a stale/foreign code must not become a
    // session while public email-code login is off (owner email excepted).
    if (!EMAIL_OTP_PUBLIC && email !== PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'الدخول برمز البريد غير مفعّل حالياً — سجّل دخولك بكلمة المرور أو عبر Google أو Facebook',
        code: 'EMAIL_OTP_DISABLED',
      });
      return;
    }
    const code = String(req.body?.code || '').trim();
    const displayName = String(req.body?.name || '').trim();
    const referralCode = String(req.body?.referralCode || '').trim();
    const key = `email:${email}`;
    const record = pendingOtpStore.get(key);
    if (!record) {
      res.status(400).json({ error: 'لم يتم إرسال رمز تحقق لهذا البريد أو انتهت صلاحيته' });
      return;
    }
    if (record.expiresAt < Date.now()) {
      pendingOtpStore.delete(key);
      res.status(400).json({ error: 'انتهت صلاحية رمز التحقق، يرجى طلب رمز جديد' });
      return;
    }
    {
      const lockedSec = otpLockRemainingSec(key);
      if (lockedSec > 0) {
        res.setHeader('Retry-After', String(lockedSec));
        res.status(429).json({ error: 'تم قفل محاولات رمز البريد مؤقتاً — حاول لاحقاً', code: 'OTP_LOCKED', retryAfterSec: lockedSec });
        return;
      }
    }
    const matches = otpCodesMatch(record.code, code);
    if (!matches) {
      record.attempts += 1;
      recordOtpFailure(key);
      if (record.attempts >= 5) pendingOtpStore.delete(key);
      res.status(401).json({ error: 'رمز التحقق غير صحيح' });
      return;
    }
    pendingOtpStore.delete(key);
    otpFailureLockouts.delete(key);
    otpFailureCounts.delete(key);

    const existingCred = authCredentials.find((c) => c.email === email);
    if (existingCred) {
      const user = serverState.users.find((u) => u.id === existingCred.userId);
      if (user) {
        if (user.isBanned && user.id !== PRIMARY_ADMIN_ID) {
          res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
          return;
        }
        recentOtpVerifiedUsers.set(user.id, Date.now() + 15 * 60 * 1000);
        const token = signToken(user.id, user.role);
        setSessionCookie(req, res, token);
        res.json({
          ok: true,
          token,
          user: sanitizeUserForClient(user, user.id),
          isNewUser: false,
          state: sanitizeStateForClient(serverState, user.id),
        });
        return;
      }
    }

    const fallbackName = displayName || `عضو ${email.split('@')[0]}`.slice(0, 32);
    const { user, referralResult } = createNewRegisteredUser({
      name: fallbackName,
      email,
      authProvider: 'email',
      referralCode,
    });
    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  app.post('/api/auth/phone/send-otp', otpRateLimiter, async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone || phone.length < 9) {
      res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح مع رمز الدولة (مثال: +9665...)' });
      return;
    }
    const channel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const configured = channel === 'whatsapp' ? isWhatsAppDeliveryConfigured() : isSmsDeliveryConfigured();
    // No provider configured = no code stored, no session possible. Fail honest.
    if (!configured) {
      res.status(503).json({
        error: channel === 'whatsapp'
          ? 'خدمة كود واتساب غير مفعّلة حالياً — سجّل دخولك بكلمة المرور'
          : EMAIL_OTP_PUBLIC
            ? 'خدمة رسائل SMS غير مفعّلة في إعدادات السيرفر بعد — يرجى استخدام كود البريد أو كلمة المرور'
            : 'خدمة رسائل SMS غير مفعّلة حالياً — سجّل دخولك بكلمة المرور أو عبر Google أو Facebook',
        deliveryMode: channel === 'whatsapp' ? 'whatsapp' : 'twilio',
        hint: EMAIL_OTP_PUBLIC ? 'email-code' : 'password',
      });
      return;
    }
    const code = generateOtpCode();
    pendingOtpStore.set(phone, {
      code,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
    });
    const dispatch = await dispatchAgencyOtp({
      channel,
      destination: phone,
      code,
      userName: String(req.body?.name || 'عضو مرح'),
      isProd: !ALLOW_OTP_PREVIEW,
    });
    if (!dispatch.ok) {
      pendingOtpStore.delete(phone);
      res.status(503).json({
        error: dispatch.error || (EMAIL_OTP_PUBLIC
          ? 'تعذر إرسال رمز التحقق عبر SMS حالياً — جرب الدخول بكود البريد الإلكتروني'
          : 'تعذر إرسال رمز التحقق عبر SMS حالياً — سجّل دخولك بكلمة المرور أو عبر Google أو Facebook'),
        deliveryMode: dispatch.deliveryMode,
        hint: EMAIL_OTP_PUBLIC ? 'email-code' : 'password',
      });
      return;
    }
    res.json({
      ok: true,
      phone,
      expiresInSec: 300,
      deliveryMode: dispatch.deliveryMode,
      // Preview OTP codes only with explicit ALLOW_OTP_PREVIEW=true in local dev
      ...(dispatch.previewOtp && ALLOW_OTP_PREVIEW ? { previewOtp: dispatch.previewOtp } : {}),
    });
  });

  app.post('/api/auth/phone/verify-otp', otpRateLimiter, async (req, res) => {
    // A code can only exist if Twilio actually dispatched it; never mint a
    // session from a phone flow when SMS delivery is unconfigured.
    if (!isSmsDeliveryConfigured() && !isWhatsAppDeliveryConfigured()) {
      res.status(503).json({
        error: 'خدمة رسائل SMS غير مفعّلة في إعدادات السيرفر بعد — يرجى استخدام البريد الإلكتروني أو إعداد Twilio',
        deliveryMode: 'twilio',
        hint: 'email-code',
      });
      return;
    }
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || '').trim();
    const displayName = String(req.body?.name || '').trim();
    const referralCode = String(req.body?.referralCode || '').trim();

    const record = pendingOtpStore.get(phone);
    if (!record) {
      res.status(400).json({ error: 'لم يتم إرسال رمز تحقق لهذا الرقم أو انتهت صلاحيته' });
      return;
    }
    if (record.expiresAt < Date.now()) {
      pendingOtpStore.delete(phone);
      res.status(400).json({ error: 'انتهت صلاحية رمز التحقق، يرجى طلب رمز جديد' });
      return;
    }
    {
      const lockedSec = otpLockRemainingSec(phone);
      if (lockedSec > 0) {
        res.setHeader('Retry-After', String(lockedSec));
        res.status(429).json({ error: 'تم قفل محاولات رمز الهاتف مؤقتاً — حاول لاحقاً', code: 'OTP_LOCKED', retryAfterSec: lockedSec });
        return;
      }
    }
    const matches = otpCodesMatch(record.code, code);
    if (!matches) {
      record.attempts += 1;
      recordOtpFailure(phone);
      if (record.attempts >= 5) pendingOtpStore.delete(phone);
      res.status(401).json({ error: 'رمز التحقق غير صحيح' });
      return;
    }

    pendingOtpStore.delete(phone);
    otpFailureLockouts.delete(phone);
    otpFailureCounts.delete(phone);

    const existingCred = authCredentials.find((c) => c.phone === phone);
    if (existingCred) {
      const user = serverState.users.find((u) => u.id === existingCred.userId);
      if (user) {
        if (user.isBanned && user.id !== PRIMARY_ADMIN_ID) {
          res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
          return;
        }
        recentOtpVerifiedUsers.set(user.id, Date.now() + 15 * 60 * 1000);
        const token = signToken(user.id, user.role);
        setSessionCookie(req, res, token);
        res.json({
          ok: true,
          token,
          user: sanitizeUserForClient(user, user.id),
          isNewUser: false,
          state: sanitizeStateForClient(serverState, user.id),
        });
        return;
      }
    }

    const fallbackName = displayName || `مستخدم ${phone.slice(-4)}`;
    const { user, referralResult } = createNewRegisteredUser({
      name: fallbackName,
      phone,
      authProvider: 'phone',
      referralCode,
    });
    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  app.post('/api/auth/facebook', authRateLimiter, async (req, res) => {
    // Verified social sign-in only: identity must come from a Supabase session we
    // validate server-side. Client-supplied ids/emails are never trusted (no random entry).
    const accessToken = String(
      req.body?.accessToken || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || ''
    ).trim();
    const verifiedSb = accessToken ? await verifySupabaseAccessToken(accessToken) : null;
    if (!verifiedSb || verifiedSb.provider !== 'facebook') {
      res.status(403).json({
        error: 'للدخول عبر فيسبوك يلزم تحقق Supabase الموثّق — استخدم «كود البريد» للدخول بدلاً من ذلك',
        code: 'SUPABASE_TOKEN_REQUIRED',
      });
      return;
    }
    const facebookId = verifiedSb.id;
    const email = verifiedSb.email || '';
    const name = verifiedSb.name || String(req.body?.name || '').trim();
    const avatar = verifiedSb.avatar || getSafeImageUrl(req.body?.avatar) || undefined;
    const referralCode = String(req.body?.referralCode || '').trim();

    if (!facebookId && !email) {
      res.status(400).json({ error: 'بيانات حساب فيسبوك مطلوبة للمتابعة' });
      return;
    }

    // Strict RBAC & anti-takeover protection: never allow unverified route to claim owner or any existing account
    if (email && email === PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'حساب المالك الأساسي محمي — يرجى تسجيل الدخول عبر كلمة المرور أو جلسة Supabase الموثّقة',
      });
      return;
    }

    const existingCred = authCredentials.find(
      (c) => (facebookId && c.facebookId === facebookId) || (email && c.email === email)
    );
    if (existingCred) {
      res.status(403).json({
        error:
          'هذا الحساب مسجل مسبقاً — لمنع اختطاف الحسابات يرجى تسجيل الدخول عبر كلمة المرور أو مصادقة Supabase الموثّقة',
        code: 'OAUTH_VERIFICATION_REQUIRED',
      });
      return;
    }

    const { user, referralResult } = createNewRegisteredUser({
      name: name || (email ? email.split('@')[0] : 'عضو فيسبوك'),
      email: email || undefined,
      facebookId: facebookId || `fb-${Date.now()}`,
      avatar,
      authProvider: 'facebook',
      referralCode,
    });
    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  app.post('/api/auth/google', authRateLimiter, async (req, res) => {
    // Verified social sign-in only: identity must come from a Supabase session we
    // validate server-side. Client-supplied ids/emails are never trusted (no random entry).
    const accessToken = String(
      req.body?.accessToken || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || ''
    ).trim();
    const verifiedSb = accessToken ? await verifySupabaseAccessToken(accessToken) : null;
    if (!verifiedSb || verifiedSb.provider !== 'google') {
      res.status(403).json({
        error: 'للدخول عبر جوجل يلزم تحقق Supabase الموثّق — استخدم «كود البريد» للدخول بدلاً من ذلك',
        code: 'SUPABASE_TOKEN_REQUIRED',
      });
      return;
    }
    const googleId = verifiedSb.id;
    const email = verifiedSb.email || '';
    const name = verifiedSb.name || String(req.body?.name || '').trim();
    const avatar = verifiedSb.avatar || getSafeImageUrl(req.body?.avatar) || undefined;
    const referralCode = String(req.body?.referralCode || '').trim();

    if (!googleId && !email) {
      res.status(400).json({ error: 'بيانات حساب جوجل مطلوبة للمتابعة المباشرة' });
      return;
    }

    // Strict RBAC & anti-takeover protection: never allow unverified route to claim owner or any existing account
    if (email && email === PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'حساب المالك الأساسي محمي — يرجى تسجيل الدخول عبر كلمة المرور أو جلسة Supabase الموثّقة',
      });
      return;
    }

    const existingCred = authCredentials.find(
      (c) => (googleId && c.googleId === googleId) || (email && c.email === email)
    );
    if (existingCred) {
      res.status(403).json({
        error:
          'هذا الحساب مسجل مسبقاً — لمنع اختطاف الحسابات يرجى تسجيل الدخول عبر كلمة المرور أو مصادقة Supabase الموثّقة',
        code: 'OAUTH_VERIFICATION_REQUIRED',
      });
      return;
    }

    const { user, referralResult } = createNewRegisteredUser({
      name: name || (email ? email.split('@')[0] : 'عضو جوجل'),
      email: email || undefined,
      googleId: googleId || `google_${email || Date.now()}`,
      avatar,
      authProvider: 'google',
      referralCode,
    });
    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  // Server-verified Supabase Auth synchronization: strictly validates Supabase JWT via /auth/v1/user
  app.post('/api/auth/supabase-sync', authRateLimiter, async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const accessToken = String(req.body?.accessToken || bearerToken || '').trim();
    const referralCode = String(req.body?.referralCode || '').trim();

    if (!accessToken) {
      res.status(401).json({
        error: 'مطلوب رمز جلسة Supabase الموثّق لإتمام المزامنة',
        code: 'SUPABASE_TOKEN_REQUIRED',
      });
      return;
    }

    const verifiedSb = await verifySupabaseAccessToken(accessToken);
    if (!verifiedSb) {
      res.status(401).json({
        error: 'فشل التحقق من جلسة Supabase — رمز الوصول غير صالح أو منتهي الصلاحية',
        code: 'SUPABASE_TOKEN_INVALID',
      });
      return;
    }

    const supabaseUid = verifiedSb.id;
    const email = verifiedSb.email || '';
    const phone = verifiedSb.phone || '';
    // No anonymous/email-less identity may enter: every synced account must
    // carry a verified email (or a verified phone).
    if (!email && !phone) {
      res.status(401).json({
        error: 'حساب Supabase بلا بريد أو هاتف موثّق لا يمكنه الدخول — استخدم «كود البريد» بدلاً من ذلك',
        code: 'SUPABASE_IDENTITY_UNVERIFIED',
      });
      return;
    }
    if (verifiedSb.provider === 'email' && !verifiedSb.emailConfirmed) {
      res.status(401).json({
        error: 'البريد في حساب Supabase غير مؤكّد — أكّد بريدك أولاً أو استخدم «كود البريد»',
        code: 'SUPABASE_EMAIL_UNCONFIRMED',
      });
      return;
    }
    const name = verifiedSb.name || String(req.body?.name || '').trim();
    const avatar = verifiedSb.avatar || getSafeImageUrl(req.body?.avatar) || undefined;
    const provider = verifiedSb.provider;

    const existingCred = authCredentials.find(
      (c) =>
        c.supabaseUid === supabaseUid ||
        (email && c.email === email) ||
        (phone && c.phone === phone)
    );

    if (existingCred) {
      const user = serverState.users.find((u) => u.id === existingCred.userId);
      if (user) {
        if (user.isBanned && user.id !== PRIMARY_ADMIN_ID) {
          res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
          return;
        }
        existingCred.supabaseUid = supabaseUid;
        broadcastStateSync();
        await persistDatabaseNowAsync();
        const token = signToken(user.id, user.role);
        setSessionCookie(req, res, token);
        res.json({
          ok: true,
          token,
          user: sanitizeUserForClient(user, user.id),
          isNewUser: false,
          state: sanitizeStateForClient(serverState, user.id),
        });
        return;
      }
    }

    const resolvedProvider: 'email' | 'google' | 'facebook' | 'phone' | 'supabase' =
      provider === 'google' ||
      provider === 'facebook' ||
      provider === 'phone' ||
      provider === 'email'
        ? provider
        : 'supabase';

    const { user, referralResult } = createNewRegisteredUser({
      name: name || (email ? email.split('@')[0] : phone ? `عضو ${phone.slice(-4)}` : 'عضو مرح'),
      email: email || undefined,
      phone: phone || undefined,
      avatar,
      supabaseUid,
      authProvider: resolvedProvider,
      referralCode,
    });

    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    broadcastStateSync();
    res.status(201).json({
      ok: true,
      token,
      user: sanitizeUserForClient(user, user.id),
      isNewUser: true,
      referral: referralResult,
      state: sanitizeStateForClient(serverState, user.id),
    });
  });

  // Strict Primary Admin (ID 900) account switch endpoint
  app.post('/api/auth/session', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const userId = String(req.body?.userId || '').trim();
    const user = serverState.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    const token = signToken(user.id, user.role);
    setSessionCookie(req, res, token);
    res.json({ token, user: sanitizeUserForClient(user, user.id) });
  });

  // ============================================================================
  // IDEMPOTENT ECONOMY & WALLET ROUTES (Authenticated User)
  // ============================================================================
  app.post('/api/wallet/recharge', requireAuth, (req: AuthedRequest, res) => {
    handleIdempotent(req, res, () => {
      const me = req.authUser!;
      const isOwner = me.id === PRIMARY_ADMIN_ID || me.role === 'OWNER' || Boolean(me.isAdmin);
      const decision = walletRechargeDecision(isOwner, req.body?.gold);
      if (!decision.ok) return { status: decision.status, body: decision.body };
      me.gold += decision.gold;
      broadcastStateSync();
      return { status: 200, body: { ok: true, gold: me.gold, state: clientStateForRequest(req) } };
    });
  });

  app.post('/api/wallet/exchange', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    ensureSvip(me);
    const baseRate = ensureRechargeSettings(serverState).diamondExchangeRate;
    const decision = diamondExchangeDecision(
      req.body?.diamondAmount, me.diamonds, baseRate, hasPrivilege(me, 'recharge-discount'));
    if (!decision.ok) {
      res.status(decision.status).json({ error: decision.error });
      return;
    }
    const { diamondAmount, rate, gainedGold } = decision;
    me.diamonds = Number((me.diamonds - diamondAmount).toFixed(2));
    // Gold credit goes through the coin ledger at the declared rate.
    adjustGoldWithLedger(me.id, gainedGold, 'diamond-exchange', `rate:${rate}`);
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, rate, gainedGold, state: clientStateForRequest(req) });
  });

  // ============================================================================
  // AGENCY 2FA (SMS / EMAIL OTP · 30-MINUTE VERIFIED WINDOW FOR AGENTS & OWNER 900)
  // ============================================================================
  const agency2faRateLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 12,
    keyFn: (req) => `agency2fa:${(req as AuthedRequest).authUser?.id || 'anon'}`,
    message: 'تم تجاوز عدد محاولات رمز المصادقة الثنائية — يرجى الانتظار قليلاً',
  });

  app.get('/api/agency/2fa/status', requireAuth, requireApprovedAgent, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const active = agency2faManager.getActiveSession(req, me.id);
    const cred = authCredentials.find((c) => c.userId === me.id);
    const rawEmail = normalizeEmail(me.email || cred?.email || '');
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
    const rawPhone = normalizePhone(me.phone || cred?.phone || '');
    const phone = rawPhone.replace(/\D/g, '').length >= 8 ? rawPhone : '';
    const remainingSec = active ? Math.max(0, Math.floor((active.exp - Date.now()) / 1000)) : 0;

    res.json({
      ok: true,
      verified: Boolean(active),
      expiresAt: active?.exp || null,
      remainingSec,
      channel: active?.channel || null,
      maskedEmail: maskEmail(email),
      maskedPhone: maskPhone(phone),
      hasEmail: Boolean(email),
      hasPhone: Boolean(phone),
      smsConfigured: isSmsDeliveryConfigured(),
      emailConfigured: isEmailDeliveryConfigured(),
      sessionDurationMin: Math.floor(AGENCY_2FA_SESSION_MS / 60000),
    });
  });

  app.post(
    '/api/agency/2fa/request',
    requireAuth,
    requireApprovedAgent,
    agency2faRateLimiter,
    async (req: AuthedRequest, res) => {
      const me = req.authUser!;
      const channel: Agency2FAChannel = req.body?.channel === 'sms' ? 'sms' : 'email';
      const cred = authCredentials.find((c) => c.userId === me.id);
      const rawDest = String(req.body?.destination || '').trim();

      // 2FA codes go ONLY to the contact already registered on the account.
      // A client-supplied destination is never trusted (prevents sending the
      // agency code to an attacker-controlled address/phone).
      const registeredDestination =
        channel === 'email'
          ? normalizeEmail(me.email || cred?.email)
          : normalizePhone(me.phone || cred?.phone);
      if (!registeredDestination) {
        res.status(400).json({
          error:
            channel === 'email'
              ? 'لا يوجد بريد إلكتروني مسجل على حسابك — حدّث بيانات حسابك أولاً'
              : 'لا يوجد رقم هاتف مسجل على حسابك — حدّث بيانات حسابك أولاً',
        });
        return;
      }
      if (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(registeredDestination)) {
        res.status(400).json({ error: 'البريد المسجل على حسابك غير صالح لاستلام رمز التحقق' });
        return;
      }
      if (channel === 'sms' && registeredDestination.replace(/\D/g, '').length < 8) {
        res.status(400).json({ error: 'رقم الهاتف المسجل على حسابك غير صالح لاستلام رسالة SMS' });
        return;
      }
      const requestedDestination = rawDest
        ? channel === 'email'
          ? normalizeEmail(rawDest)
          : normalizePhone(rawDest)
        : '';
      if (requestedDestination && requestedDestination !== registeredDestination) {
        res.status(400).json({ error: 'رمز التحقق يُرسل فقط إلى البريد أو الهاتف المسجل على حسابك' });
        return;
      }
      const destination = registeredDestination;

      const created = agency2faManager.createChallenge(me.id, channel, destination);
      if (!created.ok || !created.code || !created.challenge) {
        res.status(429).json({
          error: `يرجى الانتظار ${created.retryAfterSec || 60} ثانية قبل طلب رمز جديد`,
          code: 'OTP_COOLDOWN',
          retryAfterSec: created.retryAfterSec || 60,
        });
        return;
      }

      const dispatch = await dispatchAgencyOtp({
        channel,
        destination,
        code: created.code,
        userName: me.name,
        isProd: !ALLOW_OTP_PREVIEW,
      });

      if (!dispatch.ok) {
        res.status(503).json({
          error: dispatch.error || 'تعذر إرسال رمز التحقق الثنائي حالياً',
          deliveryMode: dispatch.deliveryMode,
        });
        return;
      }

      res.json({
        ok: true,
        channel,
        maskedDestination: created.challenge.maskedDestination,
        expiresInSec: 300,
        resendAfterSec: 60,
        deliveryMode: dispatch.deliveryMode,
        ...(dispatch.previewOtp && ALLOW_OTP_PREVIEW ? { previewOtp: dispatch.previewOtp } : {}),
      });
    }
  );

  app.post(
    '/api/agency/2fa/verify',
    requireAuth,
    requireApprovedAgent,
    agency2faRateLimiter,
    (req: AuthedRequest, res) => {
      const me = req.authUser!;
      const submittedCode = String(req.body?.code || '');
      const check = agency2faManager.verifyChallenge(me.id, submittedCode);
      if (!check.ok || !check.channel) {
        res.status(400).json({ error: check.error || 'رمز التحقق غير صالح', code: 'AGENCY_2FA_INVALID' });
        return;
      }

      // Bind newly verified contact channel if user profile lacked one
      if (check.destination) {
        const cred = authCredentials.find((c) => c.userId === me.id);
        if (check.channel === 'email' && !me.email) {
          me.email = check.destination;
          if (cred && !cred.email) cred.email = check.destination;
          schedulePersistDatabase();
        } else if (check.channel === 'sms' && !me.phone) {
          me.phone = check.destination;
          if (cred && !cred.phone) cred.phone = check.destination;
          schedulePersistDatabase();
        }
      }

      const issued = agency2faManager.signToken(me.id, check.channel);
      agency2faManager.setCookie(req, res, issued.token);
      res.json({
        ok: true,
        verified: true,
        channel: check.channel,
        expiresAt: issued.expiresAt,
        remainingSec: Math.floor(AGENCY_2FA_SESSION_MS / 1000),
        token: issued.token,
        agency2faToken: issued.token,
      });
    }
  );

  app.post('/api/agency/2fa/lock', requireAuth, requireApprovedAgent, (req: AuthedRequest, res) => {
    agency2faManager.revokeFromRequest(req, res);
    res.json({ ok: true, verified: false });
  });

  app.post(
    '/api/agency/transfer',
    requireAuth,
    requireApprovedAgent,
    requireAgency2FA,
    (req: AuthedRequest, res) => {
    handleIdempotent(req, res, () => {
      const recipientId = String(req.body?.recipientId || '').trim();
      const baseGold = Math.floor(Number(req.body?.baseGold) || 0);
      const agent = req.authUser!;
      const target = stateIndexManager.usersById.get(recipientId) || serverState.users.find((u) => u.id === recipientId);

      if (!target) return { status: 404, body: { error: 'المستلم غير موجود' } };
      if (baseGold <= 0) return { status: 400, body: { error: 'مبلغ تحويل غير صحيح' } };
      if (target.id === agent.id) {
        return { status: 400, body: { error: 'لا يمكن تحويل الذهب إلى نفسك كوكيل', code: 'SELF_TRANSFER' } };
      }

      const { bonusGold, totalGold, hostPoolGold } = agencyTransferQuote(baseGold);
      // The agent funds the full amount (base + 25% bonus) — no minted gold.
      if (agent.gold < totalGold) {
        return { status: 400, body: { error: 'رصيدك غير كافٍ' } };
      }
      agent.gold = Math.max(0, agent.gold - totalGold);
      target.gold += totalGold;

      const newRecord: AgencyTransfer = {
        id: `tr-${Date.now().toString().slice(-5)}`,
        recipientId: target.id,
        recipientName: target.name,
        baseGold,
        bonusGold,
        totalGold,
        agentName: agent.name,
        timestamp: 'الآن',
      };

      serverState.transfers = [newRecord, ...serverState.transfers];
      serverState.hostBonusPoolGold += hostPoolGold;
      broadcastStateSync();

      return { status: 200, body: { ok: true, transfer: newRecord, state: clientStateForRequest(req) } };
    });
  }
  );

  app.post(
    '/api/agency/wholesale',
    requireAuth,
    requireApprovedAgent,
    requireAgency2FA,
    (req: AuthedRequest, res) => {
    handleIdempotent(req, res, () => {
      // Fail-closed: wholesale stock is credited only against a verified
      // payment (Google Play Billing / owner-confirmed payment). This legacy
      // endpoint carried no payment proof and simply minted gold.
      return {
        status: 402,
        body: {
          ok: false,
          error: 'شراء مخزون الوكيل يتطلب دفعاً موثّقاً — أكمل الدفع عبر Google Play أو تواصل مع المالك لتأكيد التحويل',
          code: 'PAYMENT_VERIFICATION_REQUIRED',
        },
      };
    });
  }
  );

  app.post(
    '/api/agency/invite',
    requireAuth,
    requireApprovedAgent,
    requireAgency2FA,
    (req: AuthedRequest, res) => {
    // No gold is minted for merely calling this endpoint. The invite reward
    // is granted server-side exactly once when a real new user registers or
    // redeems the referral code (applyReferralOnRegistration).
    const me = req.authUser!;
    res.json({
      ok: true,
      rewardGold: 0,
      referralCode: me.referralCode || '',
      state: clientStateForRequest(req),
    });
  }
  );

  const handleAgencyRequestSubmission = (req: AuthedRequest, res: Response) => {
    const me = req.authUser!;
    // Marah is an entertainment app, not a hosts/agencies platform:
    // ordinary users cannot open agency applications through the API.
    // Legacy agency data stays owner-admin only.
    if (me.id !== PRIMARY_ADMIN_ID) {
      res.status(403).json({
        error: 'مرح تطبيق ترفيهي — طلبات الوكالات غير متاحة للمستخدمين',
        code: 'AGENCY_REQUESTS_CLOSED',
      });
      return;
    }
    const decision = agencyRequestDecision({
      isPrimaryAdmin: me.id === PRIMARY_ADMIN_ID,
      isVerifiedAgent: me.isVerifiedAgent,
      agencyTitle: req.body?.agencyTitle,
      contactNote: req.body?.contactNote,
      existingPending: serverState.agencyRequests.find(
        (r) => r.userId === me.id && r.status === 'pending'
      ),
    });
    if (!decision.ok) {
      res.status(decision.status).json({
        error: decision.error,
        ...(decision.existingPending
          ? { request: decision.existingPending, state: clientStateForRequest(req) }
          : {}),
      });
      return;
    }
    const { agencyTitle, contactNote } = decision;

    const newReq: AgencyApplicationRequest = {
      id: `agreq-${Date.now().toString().slice(-6)}`,
      userId: me.id,
      userName: me.name,
      userAvatar: me.avatar,
      agencyTitle,
      contactNote: contactNote || undefined,
      status: 'pending',
      createdAt: new Date().toLocaleString('ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
        day: 'numeric',
        month: 'short',
      }),
    };

    serverState.agencyRequests = [newReq, ...serverState.agencyRequests].slice(0, 100);
    broadcastStateSync();
    res.status(201).json({ ok: true, request: newReq, state: clientStateForRequest(req) });
  };

  app.post('/api/agency/request', requireAuth, handleAgencyRequestSubmission);
  app.post('/api/agency/register', requireAuth, handleAgencyRequestSubmission);

  app.post('/api/agency/requests/:id/approve', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const reqId = String(req.params.id || '');
    const record = serverState.agencyRequests.find((r) => r.id === reqId);
    if (!record) {
      res.status(404).json({ error: 'طلب الوكالة غير موجود' });
      return;
    }
    const targetUser = serverState.users.find((u) => u.id === record.userId);
    if (!targetUser) {
      res.status(404).json({ error: 'حساب مقدم الطلب غير موجود' });
      return;
    }

    record.status = 'approved';
    record.reviewedAt = 'الآن';
    record.reviewedBy = req.authUser!.id;

    targetUser.isVerifiedAgent = true;
    if (targetUser.id !== PRIMARY_ADMIN_ID) {
      targetUser.role = 'AGENCY_AGENT';
    }
    targetUser.title = record.agencyTitle;

    broadcastStateSync();
    res.json({ ok: true, request: record, user: targetUser, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/requests/:id/reject', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const reqId = String(req.params.id || '');
    const record = serverState.agencyRequests.find((r) => r.id === reqId);
    if (!record) {
      res.status(404).json({ error: 'طلب الوكالة غير موجود' });
      return;
    }

    record.status = 'rejected';
    record.reviewedAt = 'الآن';
    record.reviewedBy = req.authUser!.id;

    broadcastStateSync();
    res.json({ ok: true, request: record, state: clientStateForRequest(req) });
  });

  // ============================================================================
  // LIVE ROOMS REAL-TIME SYNC ROUTES (Authenticated User + WS Broadcast)
  // ============================================================================
  app.post('/api/rooms/:id/seat', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const seatNumber = Number(req.body?.seatNumber);
    const me = req.authUser!;

    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const clickedSeat = room.seats.find((s) => s.seatNumber === seatNumber);
    const isSteppingDownEarly = clickedSeat?.userId === me.id;
    if (!isSteppingDownEarly) {
      const access = checkRoomAccess(room, me);
      if (!access.ok) {
        res.status(access.status).json({ error: access.error, code: access.code });
        return;
      }
    }
    if (!clickedSeat || clickedSeat.isLocked) {
      res.status(400).json({ error: 'المقعد غير متاح' });
      return;
    }

    const isSteppingDown = clickedSeat.userId === me.id;
    if (
      !isSteppingDown &&
      room.allowVisitorsOnMic === false &&
      me.role === 'USER' &&
      room.ownerId !== me.id
    ) {
      res.status(403).json({ error: 'هذه الغرفة تقيد مايكات الزوار' });
      return;
    }
    if (clickedSeat.userId && !isSteppingDown) {
      res.status(409).json({ error: 'المقعد مشغول' });
      return;
    }

    const occupiedBefore = room.seats.filter((s) => Boolean(s.userId)).length;

    if (isSteppingDown) {
      clickedSeat.userId = null;
      clickedSeat.userName = null;
      clickedSeat.avatar = null;
      clickedSeat.isMuted = false;
      clickedSeat.isSpeaking = false;
      clickedSeat.forceMuted = false;
    } else {
      room.seats.forEach((s) => {
        if (s.userId === me.id) {
          s.userId = null;
          s.userName = null;
          s.avatar = null;
          s.isSpeaking = false;
        }
      });
      clickedSeat.userId = me.id;
      clickedSeat.userName = me.name;
      clickedSeat.avatar = me.avatar;
      clickedSeat.isMuted = false;
      clickedSeat.isSpeaking = true;
      clickedSeat.forceMuted = false;

      const shouldAutoGoLive =
        !room.isLive && (occupiedBefore === 0 || me.id === room.ownerId || me.role === 'OWNER');
      if (shouldAutoGoLive) {
        room.isLive = true;
        room.liveStartedAt = Date.now();
        triggerRoomLiveNotifications({
          room,
          hostId: me.id,
          hostName: me.name,
          explicit: false,
        });
      }
    }

    const occupiedAfter = room.seats.filter((s) => Boolean(s.userId)).length;
    if (occupiedAfter === 0) {
      room.isLive = false;
    }
    if (!isSteppingDown) {
      const entryLabel = me.activeEntry && me.activeEntry !== 'القياسية' ? ` بدخولية «${me.activeEntry}»` : '';
      const svipLabel = me.svip >= 1 ? ` · SVIP${me.svip}` : '';
      const tierLabel = me.aristocratTier ? ` · ${me.aristocratTier}` : '';
      room.messages = dedupRoomMessages([...room.messages.slice(-30), {
        id: `enter-${me.id}-${Date.now()}`, senderId: me.id, senderName: me.name,
        senderLevel: me.level, text: `✨ دخل ${me.name} الغرفة وصعد على المايك${entryLabel}${svipLabel}${tierLabel}`,
        type: 'system', timestamp: 'الآن',
      }]);
    }
    if (!isSteppingDown) recordRoomActivity(me, room.id, 'seat');

    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 12, voice: isSteppingDown ? 4 : 18 }, true);
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/verify-password', requireAuth, roomPasswordRateLimiter, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const me = req.authUser!;
    if (me.role === 'OWNER' || room.ownerId === me.id) {
      res.json({ ok: true });
      return;
    }
    const record = roomPasswordHashes[room.id];
    if (!record) {
      res.json({ ok: true });
      return;
    }
    const attempt = String(req.body?.password || '').trim();
    if (!attempt || !verifyPassword(attempt, record.hash, record.salt)) {
      res.status(403).json({ error: 'كلمة مرور الغرفة غير صحيحة', code: 'ROOM_PASSWORD_INVALID' });
      return;
    }
    grantRoomAccess(room.id, me.id);
    res.json({ ok: true });
  });

  app.post('/api/rooms/:id/mute', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const seatNumber = Number(req.body?.seatNumber);
    const me = req.authUser!;
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const seat = room.seats.find((s) => s.seatNumber === seatNumber);
    if (!seat) {
      res.status(404).json({ error: 'المقعد غير موجود' });
      return;
    }
    const isManager = isRoomManagerUser(room, me);
    const canMute = seat.userId === me.id || isManager;
    if (!canMute) {
      res.status(403).json({
        error: 'يمكنك كتم مايكك فقط، أو بصلاحية صاحب الغرفة/المشرف',
        code: 'RBAC_FORBIDDEN',
      });
      return;
    }
    const nextMuted = typeof req.body?.muted === 'boolean' ? req.body.muted : !seat.isMuted;
    if (!nextMuted && seat.forceMuted && !isManager) {
      res.status(403).json({
        error: 'تم كتمك من إدارة الغرفة، لا يمكنك فتح المايك حتى يرفع المشرف الكتم',
        code: 'ROOM_FORCE_MUTED',
      });
      return;
    }
    seat.isMuted = nextMuted;
    seat.isSpeaking = !seat.isMuted;
    if (isManager && seat.userId && seat.userId !== me.id) {
      seat.forceMuted = nextMuted;
      recordModeratorAction(serverState, {
        actorId: me.id, actorName: me.name,
        action: nextMuted ? 'room-force-mute' : 'room-force-unmute',
        targetId: seat.userId, targetName: seat.userName || undefined,
        roomId: room.id, roomTitle: room.title,
        detail: `مقعد ${seat.seatNumber}`,
      });
    } else if (!nextMuted) {
      seat.forceMuted = false;
    }
    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 8, voice: seat.isMuted ? 2 : 14 }, true);
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/message', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const rawText = String(req.body?.text || '').trim().slice(0, 500);
    const rawType = String(req.body?.type || 'chat');
    const text = rawType === 'achievement' ? rawText : filterForState(serverState, rawText);
    const msgType = rawType === 'achievement' ? 'achievement' : 'chat';
    const clientMessageId = String(req.body?.clientMessageId || '').trim().slice(0, 80);
    const me = req.authUser!;
    if (room && clientMessageId && room.messages.some((m) => m.id === clientMessageId)) {
      // Already stored (retry / double-fire) — return current state without adding a duplicate.
      res.json({ ok: true, state: clientStateForRequest(req), duplicate: true });
      return;
    }
    if (!room || !text) {
      res.status(400).json({ error: 'الغرفة أو الرسالة غير موجودة' });
      return;
    }
    const messageAccess = checkRoomAccess(room, me);
    if (!messageAccess.ok) {
      res.status(messageAccess.status).json({ error: messageAccess.error, code: messageAccess.code });
      return;
    }
    const reqLevel = room.visitorChatRequirement || 'all';
    const isStaff = me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id;
    if (!isStaff && msgType !== 'achievement') {
      if (reqLevel === 'disallowed') {
        res.status(403).json({ error: 'دردشة الزوار معطلة في هذه الغرفة' });
        return;
      }
      if (reqLevel === 'lv5' && me.level < 5) {
        res.status(403).json({ error: 'يلزم المستوى 5 على الأقل للدردشة' });
        return;
      }
      if (reqLevel === 'lv10' && me.level < 10) {
        res.status(403).json({ error: 'يلزم المستوى 10 على الأقل للدردشة' });
        return;
      }
    }
    room.messages = dedupRoomMessages([
      ...room.messages.slice(-30),
      {
        id: clientMessageId || `m-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text,
        type: msgType,
        timestamp: 'الآن',
      },
    ]);
    if (msgType === 'chat') markUserTaskProgress(serverState, me.id, 'task-2');
    const activityGrants = msgType === 'chat' ? recordRoomActivity(me, room.id, 'message') : [];
    // Instant lightweight frame so chat feels live without a full
    // state:sync per message; the capped broadcast below reconciles rest.
    broadcastToRoom(room.id, {
      type: 'room:message',
      roomId: room.id,
      message: room.messages[room.messages.length - 1],
    });
    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 18, voice: 4 }, true);
    res.json({ ok: true, activityGrants, state: clientStateForRequest(req) });
  });

  // Square (الساحة) posts — persisted in serverState so Postgres/file keeps them.
  app.get('/api/posts', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const posts = [...(serverState.posts || [])].slice(0, 100);
    res.json({ ok: true, posts });
  });

  app.post('/api/posts', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const content = String(req.body?.content || '').trim().slice(0, 500);
    const rawImage = typeof req.body?.image === 'string' ? req.body.image.trim() : '';
    const image = rawImage
      ? (isValidDataImageUrl(rawImage, 350_000) ? rawImage : getSafeImageUrl(rawImage) || undefined)
      : undefined;
    if (rawImage && !image) {
      res.status(400).json({ error: 'الصورة غير صالحة أو كبيرة — اختر صورة أصغر' });
      return;
    }
    if (!content && !image) {
      res.status(400).json({ error: 'اكتب لحظتك أو أضف صورة' });
      return;
    }
    if (me.isBanned && me.role !== 'OWNER') {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
      return;
    }
    let roomId: string | undefined;
    const rawRoomId = String(req.body?.roomId || '').trim();
    if (rawRoomId) {
      const room = serverState.rooms.find((r) => r.id === rawRoomId);
      if (!room) {
        res.status(400).json({ error: 'الغرفة غير موجودة' });
        return;
      }
      roomId = room.id;
    }
    const post: SquarePostRecord = {
      id: `post-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      authorId: me.id,
      authorName: me.name,
      authorAvatar: me.avatar,
      authorFlag: me.flag,
      authorLevel: me.level,
      content,
      image,
      roomId,
      likes: 0,
      likedBy: [],
      comments: [],
      createdAt: new Date().toISOString(),
    };
    serverState.posts = [post, ...(serverState.posts || [])].slice(0, 500);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, post, posts: serverState.posts.slice(0, 100) });
  });

  app.post('/api/posts/:id/like', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const post = (serverState.posts || []).find((pt) => pt.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'المنشور غير موجود' });
      return;
    }
    if (Array.isArray(post.likedBy) && post.likedBy.includes(me.id)) {
      post.likedBy = post.likedBy.filter((id) => id !== me.id);
    } else {
      post.likedBy = [...(post.likedBy || []), me.id];
    }
    post.likes = post.likedBy.length;
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, post });
  });

  app.delete('/api/posts/:id', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const post = (serverState.posts || []).find((pt) => pt.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'المنشور غير موجود' });
      return;
    }
    const isOwner = me.id === PRIMARY_ADMIN_ID || me.role === 'OWNER' || Boolean(me.isAdmin);
    if (post.authorId !== me.id && !isOwner) {
      res.status(403).json({ error: 'لا يمكنك حذف منشور غيرك' });
      return;
    }
    serverState.posts = (serverState.posts || []).filter((pt) => pt.id !== post.id);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, posts: serverState.posts.slice(0, 100) });
  });


  // ── Post comments (server-side, persisted in Postgres) ──
  app.post('/api/posts/:id/comment', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const post = (serverState.posts || []).find((pt) => pt.id === req.params.id);
    if (!post) { res.status(404).json({ error: 'المنشور غير موجود' }); return; }
    const text = String(req.body?.text || '').trim().slice(0, 200);
    if (!text) { res.status(400).json({ error: 'نص التعليق مطلوب' }); return; }
    if (me.isBanned && me.role !== 'OWNER') { res.status(403).json({ error: 'تم إيقاف هذا الحساب' }); return; }
    const comment: PostCommentRecord = { id: `c-${Date.now()}-${Math.floor(Math.random()*100000)}`, authorId: me.id, authorName: me.name, authorAvatar: me.avatar, text, createdAt: new Date().toISOString() };
    post.comments = [...(post.comments || []), comment].slice(-200);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, post, comment });
  });

  // ── Families (expanded: roles, member chat, daily tasks, points/levels) ──
  // Legacy endpoints/fields are preserved. Roles: owner > admin > member.
  // Only the owner promotes/demotes; owner kicks anyone, admins kick members.
  const familyDetailView = (fam: FamilyRecord, viewerId: string) => {
    const ranked = rankedFamilies(serverState).find((r) => r.fam.id === fam.id);
    const isMember = fam.memberIds.includes(viewerId);
    return {
      ...familySummaryView(fam, viewerId, ranked?.rank || 0),
      members: fam.memberIds.map((id) => {
        const u = serverState.users.find((x) => x.id === id);
        return {
          id,
          name: u?.name || (id === fam.ownerId ? fam.ownerName : 'عضو'),
          avatar: u?.avatar || '',
          level: u?.level || 1,
          role: familyRoleOf(fam, id) || 'member',
          joinedAt: fam.memberJoinedAt?.[id] || null,
          points: fam.memberPoints?.[id] || 0,
        };
      }),
      tasks: isMember ? familyTasksView(serverState, fam, viewerId) : undefined,
      joinRequests: ['owner', 'admin'].includes(familyRoleOf(fam, viewerId) || '')
        ? fam.joinRequests || []
        : undefined,
    };
  };

  const findFamily = (id: string): FamilyRecord | undefined => {
    ensureSlice2State(serverState);
    return (serverState.families || []).find((f) => f.id === id);
  };

  app.get('/api/families', requireAuth, (req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const families = rankedFamilies(serverState).map(({ fam, rank }) =>
      familySummaryView(fam, me.id, rank)
    );
    res.json({
      ok: true,
      families,
      mine: families.filter((f) => f.memberIds.includes(me.id)),
      tasks: FAMILY_TASKS,
      levelThresholds: FAMILY_LEVEL_THRESHOLDS,
    });
  });

  app.get('/api/families/leaderboard', requireAuth, (req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    res.json({
      ok: true,
      leaderboard: rankedFamilies(serverState)
        .slice(0, 50)
        .map(({ fam, rank }) => familySummaryView(fam, me.id, rank)),
    });
  });

  app.get('/api/families/:id', requireAuth, (req: AuthedRequest, res) => {
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, family: familyDetailView(fam, req.authUser!.id) });
  });

  app.post('/api/families', requireAuth, async (req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    const me = req.authUser!;
    const name = String(req.body?.name || '').trim().slice(0, 30);
    const description = String(req.body?.description || '').trim().slice(0, 200);
    if (name.length < 2) { res.status(400).json({ error: 'اسم العائلة قصير — اكتب حرفين على الأقل' }); return; }
    if ((serverState.families || []).some((f) => f.name === name)) { res.status(409).json({ error: 'هذا الاسم مستخدم لعائلة أخرى' }); return; }
    const now = new Date().toISOString();
    const fam: FamilyRecord = {
      id: `family-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      name,
      ownerId: me.id,
      ownerName: me.name,
      memberIds: [me.id],
      createdAt: now,
      lastTaskDate: null,
      totalTaskGold: 0,
      memberRoles: { [me.id]: 'owner' },
      memberJoinedAt: { [me.id]: now },
      memberPoints: {},
      points: 0,
      description,
      messages: [],
      icon: FAMILY_ICONS.includes(String(req.body?.icon || '')) ? String(req.body.icon) : '👑',
      color: FAMILY_COLORS.includes(String(req.body?.color || '')) ? String(req.body.color) : 'violet',
      requiresApproval: req.body?.requiresApproval === true,
      joinRequests: [],
    };
    serverState.families = [...(serverState.families || []), fam];
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  // Slice 13: in-app notifications for family join events (realtime push).
  const notifyFamilyEvent = (
    userIds: string[],
    kind: 'family_join_request' | 'family_join_approved' | 'family_join_rejected',
    title: string,
    message: string,
    fam: { id: string; name: string },
    actor: { id: string; name: string },
  ) => {
    const dispatched = new Map<string, InAppNotification>();
    for (const userId of familyNotificationRecipients(userIds, actor.id)) {
      dispatched.set(userId, liveNotificationManager.dispatchDirectNotification(userId, {
        kind, title, message,
        roomId: fam.id, roomTitle: fam.name,
        hostId: actor.id, hostName: actor.name,
      }));
    }
    if (dispatched.size > 0) {
      pushLiveNotificationsToSockets(dispatched);
      // Slice 18: real Web Push to the same recipients (no-op until
      // VAPID is configured; failures never break the family action).
      void webPushSender.sendToUsers([...dispatched.keys()], {
        title, body: message, kind, url: '/', tag: kind,
      }).catch((err) => console.error('[push] family notification send error:', err));
    }
  };
  const familyManagerIds = (fam: { ownerId: string; memberIds: string[]; memberRoles?: Record<string, string> }) =>
    fam.memberIds.filter((id) => id === fam.ownerId || fam.memberRoles?.[id] === 'admin');

  app.post('/api/families/:id/join', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    if (!fam.memberIds.includes(me.id)) {
      if (fam.memberIds.length >= FAMILY_MAX_MEMBERS) { res.status(400).json({ error: `العائلة ممتلئة (${FAMILY_MAX_MEMBERS} عضوًا)` }); return; }
      if (fam.requiresApproval) {
        fam.joinRequests = fam.joinRequests || [];
        if (!fam.joinRequests.some((r) => r.userId === me.id)) {
          if (fam.joinRequests.length >= FAMILY_JOIN_REQUEST_CAP) { res.status(400).json({ error: 'طلبات الانضمام ممتلئة حالياً', code: 'FAMILY_REQUESTS_FULL' }); return; }
          fam.joinRequests.push({ userId: me.id, name: me.name, avatar: me.avatar, createdAt: new Date().toISOString() });
          notifyFamilyEvent(
            familyManagerIds(fam), 'family_join_request',
            'طلب انضمام جديد لعائلتك',
            `${me.name} طلب الانضمام إلى عائلة «${fam.name}» — راجعه من صفحة العائلة.`,
            fam, me,
          );
        }
        broadcastStateSync();
        await persistDatabaseNowAsync();
        res.json({ ok: true, pending: true, family: familyDetailView(fam, me.id) });
        return;
      }
      fam.memberIds.push(me.id);
      fam.memberRoles = { ...(fam.memberRoles || {}), [me.id]: 'member' };
      fam.memberJoinedAt = { ...(fam.memberJoinedAt || {}), [me.id]: new Date().toISOString() };
    }
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  // Slice 12: family settings (emblem/colour/approval) — owner/admin only.
  app.patch('/api/families/:id/settings', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    const role = familyRoleOf(fam, me.id);
    if (role !== 'owner' && role !== 'admin') { res.status(403).json({ error: 'إعدادات العائلة للمالك والمشرفين فقط', code: 'FAMILY_MANAGERS_ONLY' }); return; }
    if (req.body?.icon !== undefined) {
      if (!FAMILY_ICONS.includes(String(req.body.icon))) { res.status(400).json({ error: 'أيقونة غير مسموحة', code: 'BAD_FAMILY_ICON' }); return; }
      fam.icon = String(req.body.icon);
    }
    if (req.body?.color !== undefined) {
      if (!FAMILY_COLORS.includes(String(req.body.color))) { res.status(400).json({ error: 'لون غير مسموح', code: 'BAD_FAMILY_COLOR' }); return; }
      fam.color = String(req.body.color);
    }
    if (typeof req.body?.requiresApproval === 'boolean') fam.requiresApproval = req.body.requiresApproval;
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  // Slice 12: approve/reject a join request — owner/admin only, realtime
  // via state sync; approval is idempotent for existing members.
  app.post('/api/families/:id/requests/:userId/:action', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    const role = familyRoleOf(fam, me.id);
    if (role !== 'owner' && role !== 'admin') { res.status(403).json({ error: 'طلبات الانضمام للمالك والمشرفين فقط', code: 'FAMILY_MANAGERS_ONLY' }); return; }
    const targetId = req.params.userId;
    const action = req.params.action;
    if (action !== 'approve' && action !== 'reject') { res.status(400).json({ error: 'إجراء غير معروف' }); return; }
    const request = (fam.joinRequests || []).find((r) => r.userId === targetId);
    if (!request && !fam.memberIds.includes(targetId)) { res.status(404).json({ error: 'طلب الانضمام غير موجود', code: 'FAMILY_REQUEST_NOT_FOUND' }); return; }
    if (action === 'approve' && !fam.memberIds.includes(targetId)) {
      if (fam.memberIds.length >= FAMILY_MAX_MEMBERS) { res.status(400).json({ error: `العائلة ممتلئة (${FAMILY_MAX_MEMBERS} عضوًا)` }); return; }
      if (!serverState.users.some((u) => u.id === targetId)) { res.status(404).json({ error: 'المستخدم غير موجود' }); return; }
      fam.memberIds.push(targetId);
      fam.memberRoles = { ...(fam.memberRoles || {}), [targetId]: 'member' };
      fam.memberJoinedAt = { ...(fam.memberJoinedAt || {}), [targetId]: new Date().toISOString() };
    }
    fam.joinRequests = (fam.joinRequests || []).filter((r) => r.userId !== targetId);
    if (request) {
      notifyFamilyEvent(
        [targetId],
        action === 'approve' ? 'family_join_approved' : 'family_join_rejected',
        action === 'approve' ? 'قُبل طلب انضمامك' : 'رُفض طلب انضمامك',
        action === 'approve'
          ? `أهلاً بك في عائلة «${fam.name}» — صرت عضواً فيها الآن.`
          : `لم يُقبل طلب انضمامك إلى عائلة «${fam.name}» هذه المرة.`,
        fam, me,
      );
    }
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, approved: action === 'approve', family: familyDetailView(fam, me.id) });
  });

  app.delete('/api/families/:id/requests/me', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    fam.joinRequests = (fam.joinRequests || []).filter((r) => r.userId !== me.id);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  app.post('/api/families/:id/leave', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    if (!fam.memberIds.includes(me.id)) { res.status(403).json({ error: 'لست عضوًا في هذه العائلة' }); return; }
    fam.memberIds = fam.memberIds.filter((id) => id !== me.id);
    if (fam.memberRoles) delete fam.memberRoles[me.id];
    if (fam.memberIds.length === 0) {
      serverState.families = (serverState.families || []).filter((f) => f.id !== fam.id);
    } else if (fam.ownerId === me.id) {
      // Ownership passes to the earliest-joined admin, else earliest member.
      const byJoin = [...fam.memberIds].sort((a, b) =>
        String(fam.memberJoinedAt?.[a] || '').localeCompare(String(fam.memberJoinedAt?.[b] || ''))
      );
      const heir = byJoin.find((id) => fam.memberRoles?.[id] === 'admin') || byJoin[0];
      fam.ownerId = heir;
      fam.ownerName = serverState.users.find((u) => u.id === heir)?.name || fam.ownerName;
      fam.memberRoles = { ...(fam.memberRoles || {}), [heir]: 'owner' };
    }
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({
      ok: true,
      families: rankedFamilies(serverState).map(({ fam: f, rank }) => familySummaryView(f, me.id, rank)),
    });
  });

  // Promote/demote: owner only, never the owner themself.
  app.post('/api/families/:id/members/:userId/role', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    if (familyRoleOf(fam, me.id) !== 'owner') { res.status(403).json({ error: 'ترقية/خفض الأعضاء لمالك العائلة فقط', code: 'FAMILY_OWNER_ONLY' }); return; }
    const targetId = req.params.userId;
    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;
    if (!role) { res.status(400).json({ error: 'الدور يجب أن يكون admin أو member' }); return; }
    if (targetId === fam.ownerId) { res.status(400).json({ error: 'لا يمكن تغيير دور مالك العائلة' }); return; }
    if (!fam.memberIds.includes(targetId)) { res.status(404).json({ error: 'المستخدم ليس عضوًا في العائلة' }); return; }
    fam.memberRoles = { ...(fam.memberRoles || {}), [targetId]: role };
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  // Kick: owner kicks anyone (except self); admin kicks plain members only.
  app.post('/api/families/:id/members/:userId/kick', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    const myRole = familyRoleOf(fam, me.id);
    const targetId = req.params.userId;
    const targetRole = familyRoleOf(fam, targetId);
    if (!targetRole) { res.status(404).json({ error: 'المستخدم ليس عضوًا في العائلة' }); return; }
    if (targetId === me.id) { res.status(400).json({ error: 'لا يمكنك طرد نفسك — استخدم المغادرة' }); return; }
    const allowed =
      myRole === 'owner' || (myRole === 'admin' && targetRole === 'member');
    if (!allowed) { res.status(403).json({ error: 'لا تملك صلاحية طرد هذا العضو', code: 'FAMILY_KICK_FORBIDDEN' }); return; }
    fam.memberIds = fam.memberIds.filter((id) => id !== targetId);
    if (fam.memberRoles) delete fam.memberRoles[targetId];
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, family: familyDetailView(fam, me.id) });
  });

  // Family chat: members only, persisted, capped.
  app.get('/api/families/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    if (!fam.memberIds.includes(me.id)) { res.status(403).json({ error: 'دردشة العائلة للأعضاء فقط', code: 'FAMILY_MEMBERS_ONLY' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, messages: (fam.messages || []).slice(-100) });
  });

  app.post('/api/families/:id/messages', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    if (!fam.memberIds.includes(me.id)) { res.status(403).json({ error: 'دردشة العائلة للأعضاء فقط', code: 'FAMILY_MEMBERS_ONLY' }); return; }
    const text = filterForState(serverState, String(req.body?.text || '').trim().slice(0, 500));
    if (!text) { res.status(400).json({ error: 'نص الرسالة مطلوب' }); return; }
    const last = (fam.messages || [])[ (fam.messages || []).length - 1 ];
    if (last && last.senderId === me.id && Date.now() - Date.parse(last.createdAt) < 1000) {
      res.status(429).json({ error: 'تمهّل قليلاً بين الرسائل' }); return;
    }
    const message = {
      id: `fm-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      senderId: me.id,
      senderName: me.name,
      senderAvatar: me.avatar,
      text,
      createdAt: new Date().toISOString(),
    };
    fam.messages = [...(fam.messages || []), message].slice(-FAMILY_CHAT_CAP);
    bumpFamilyTaskCounter(serverState, me.id, 'familyMessages');
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, message, messages: fam.messages.slice(-100), tasks: familyTasksView(serverState, fam, me.id) });
  });

  app.delete('/api/families/:id/messages/:messageId', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam) { res.status(404).json({ error: 'العائلة غير موجودة' }); return; }
    const msg = (fam.messages || []).find((m) => m.id === req.params.messageId);
    if (!msg) { res.status(404).json({ error: 'الرسالة غير موجودة' }); return; }
    const myRole = familyRoleOf(fam, me.id);
    if (msg.senderId !== me.id && myRole !== 'owner' && myRole !== 'admin') {
      res.status(403).json({ error: 'حذف الرسائل لصاحبها أو مشرفي العائلة' }); return;
    }
    fam.messages = (fam.messages || []).filter((m) => m.id !== msg.id);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, messages: fam.messages.slice(-100) });
  });

  // Claim a daily family task: progress is server-counted from real actions;
  // once per member per family per day. Points raise the family level/rank,
  // gold goes through the coin ledger.
  const claimFamilyTask = (fam: FamilyRecord, me: UserAccount, taskId: string) => {
    const task = FAMILY_TASKS.find((t) => t.id === taskId);
    if (!task) return { status: 404, body: { error: 'المهمة غير موجودة' } };
    const rec = familyTaskDailyFor(serverState, me.id);
    const claimKey = `${fam.id}:${task.id}`;
    if (rec.claimed.includes(claimKey)) {
      return { status: 400, body: { error: 'استلمت مكافأة هذه المهمة اليوم — عد غدًا', code: 'FAMILY_TASK_CLAIMED' } };
    }
    if (task.metric === 'checkin') {
      rec.counters.checkin = 1;
    } else if ((rec.counters[task.metric] || 0) < task.target) {
      return {
        status: 400,
        body: {
          error: `لم تكمل المهمة بعد (${Math.min(task.target, rec.counters[task.metric] || 0)}/${task.target})`,
          code: 'FAMILY_TASK_INCOMPLETE',
        },
      };
    }
    rec.claimed.push(claimKey);
    fam.points = (fam.points || 0) + task.points;
    fam.memberPoints = { ...(fam.memberPoints || {}), [me.id]: (fam.memberPoints?.[me.id] || 0) + task.points };
    const taskGold = freeRewardsEnabled(serverState) ? task.rewardGold : 0;
    fam.totalTaskGold += taskGold;
    fam.lastTaskDate = riyadhDayKey();
    if (taskGold > 0) adjustGoldWithLedger(me.id, taskGold, `family-task:${task.id}`, fam.id);
    applyServerXpGain(me, 30);
    return {
      status: 200,
      body: {
        ok: true,
        taskId: task.id,
        rewardGold: taskGold,
        points: task.points,
        family: familyDetailView(fam, me.id),
      },
    };
  };

  app.post('/api/families/:id/tasks/:taskId/claim', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam || !fam.memberIds.includes(me.id)) { res.status(403).json({ error: 'لست عضوًا في هذه العائلة' }); return; }
    const result = claimFamilyTask(fam, me, req.params.taskId);
    if (result.status === 200) {
      broadcastStateSync();
      await persistDatabaseNowAsync();
    }
    res.status(result.status).json({ ...result.body, state: clientStateForRequest(req) });
  });

  // Legacy daily-task endpoint: now the per-member daily check-in claim
  // (previously one claim per family per day blocked everyone else).
  app.post('/api/families/:id/task/complete', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const fam = findFamily(req.params.id);
    if (!fam || !fam.memberIds.includes(me.id)) { res.status(403).json({ error: 'لست عضوًا في هذه العائلة' }); return; }
    const result = claimFamilyTask(fam, me, 'checkin');
    if (result.status === 200) {
      broadcastStateSync();
      await persistDatabaseNowAsync();
    }
    res.status(result.status).json({ ...result.body, state: clientStateForRequest(req) });
  });

  // ── Room activity rewards: declared rules + presence heartbeat ──
  app.get('/api/activity-rewards/rules', requireAuth, (req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    const me = req.authUser!;
    const roomId = String(req.query.roomId || '');
    const rec = roomId ? activityDailyFor(me.id, roomId) : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      // Paid-recharge economy: while free rewards are off the room
      // card must not advertise activity rewards at all.
      settings: {
        ...serverState.activityRewardSettings,
        enabled: Boolean(serverState.activityRewardSettings?.enabled) && freeRewardsEnabled(serverState),
      },
      dayKey: riyadhDayKey(),
      grantedToday: activityGrantedTodayForUser(me.id),
      progress: rec
        ? {
            messages: rec.messages,
            giftGold: rec.giftGold,
            presenceMinutes: rec.presenceMinutes,
            grantedGoldToday: rec.grantedGold,
            grantedRules: rec.grantedRules,
          }
        : null,
      myGrants: (serverState.activityRewardGrants || []).filter((g) => g.userId === me.id).slice(0, 20),
    });
  });

  // Presence heartbeat: client pings every ~60s while inside the room.
  // Server credits at most one minute per ≥50s per user+room, so presence
  // cannot be farmed faster than real time. Room access is enforced.
  app.post('/api/rooms/:id/activity/heartbeat', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const access = checkRoomAccess(room, me);
    if (!access.ok) { res.status(access.status).json({ error: access.error, code: access.code }); return; }
    const key = `${room.id}:${me.id}`;
    const now = Date.now();
    const last = presenceHeartbeatAt.get(key) || 0;
    let credited = false;
    let grants: ActivityRewardGrant[] = [];
    if (now - last >= 50_000) {
      presenceHeartbeatAt.set(key, now);
      credited = true;
      grants = recordRoomActivity(me, room.id, 'presence');
      if (grants.length) broadcastStateSync();
      else schedulePersistDatabase();
    }
    const rec = activityDailyFor(me.id, room.id);
    res.json({
      ok: true,
      credited,
      presenceMinutes: rec.presenceMinutes,
      activityGrants: grants,
      settings: {
        ...serverState.activityRewardSettings,
        enabled: Boolean(serverState.activityRewardSettings?.enabled) && freeRewardsEnabled(serverState),
      },
    });
  });

  // Slice 15: owner-only, read-only reconciliation of the coin-ledger
  // state window against its relational mirror (same flag; off by
  // default, in which case the report simply says disabled).
  app.get('/api/admin/ledger-reconciliation', requireAuth, requireOwner, async (_req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const report = await reconcileLedgerMirror(
      serverState.coinLedger || [],
      pgPool ? (sql, params) => pgPool!.query(sql, params as never[]) : null,
    );
    res.json({ ok: true, reconciliation: report });
  });

  // Owner-only activity-reward administration (declared rules + grant log).
  app.get('/api/admin/activity-rewards', requireAuth, requireOwner, (_req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      settings: serverState.activityRewardSettings,
      grants: (serverState.activityRewardGrants || []).slice(0, 100),
      grantedTodayTotal: (serverState.activityRewardGrants || [])
        .filter((g) => g.dayKey === riyadhDayKey())
        .reduce((sum, g) => sum + g.amountGold, 0),
    });
  });

  app.post('/api/admin/activity-rewards/settings', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
    ensureSlice2State(serverState);
    serverState.activityRewardSettings = clampActivityRewardSettings(
      req.body as Partial<ActivityRewardSettings>,
      serverState.activityRewardSettings!
    );
    ensureOverhaulState(serverState);
    serverState.adminAuditLog = [
      {
        id: `audit-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        actorId: req.authUser!.id,
        action: 'activity-rewards-settings',
        detail: JSON.stringify(serverState.activityRewardSettings),
        createdAt: Date.now(),
      },
      ...(serverState.adminAuditLog || []),
    ].slice(0, 500);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, settings: serverState.activityRewardSettings });
  });

  // ── Google Play Billing: products / verify / RTDN webhook ──
  app.get('/api/payments/play/products', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, configured: isPlayConfigured(), packageName: PLAY_PACKAGE_NAME, products: CURRENT_PLAY_PRODUCTS });
  });
  app.post('/api/payments/play/verify', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    if (!isPlayConfigured()) {
      res.status(503).json({ ok: false, configured: false, error: 'الدفع عبر Google Play لم يُعد بعد — على المالك إدخال مفاتيح GOOGLE_PLAY_* في Railway (DEPLOY_PLAY_BILLING.md)' });
      return;
    }
    const productId = String(req.body?.productId || '');
    const purchaseToken = String(req.body?.purchaseToken || '');
    const product = findPlayProduct(productId);
    if (!product || !purchaseToken) { res.status(400).json({ error: 'بيانات الشراء ناقصة' }); return; }
    try {
      const purchase = await fetchPlayPurchase(productId, purchaseToken);
      const boundAccountId = typeof purchase.obfuscatedExternalAccountId === 'string' ? purchase.obfuscatedExternalAccountId : '';
      if (boundAccountId && boundAccountId !== me.id) {
        res.status(403).json({ error: 'هذا الشراء مربوط بحساب آخر', code: 'PLAY_ACCOUNT_MISMATCH' });
        return;
      }
      if (purchase.purchaseState !== 0) { res.status(400).json({ error: 'المشتريات غير مكتملة في Google Play' }); return; }
      if (purchase.consumptionState === 1) { res.status(400).json({ error: 'تم استهلاك هذا الإيصال مسبقًا' }); return; }
      const credited = creditPlayProduct(serverState, me.id, product, purchaseToken, { awardSvipPoints });
      if (!credited.ok) { res.status(404).json({ error: 'المستخدم غير موجود' }); return; }
      if (!credited.already) {
        try { await consumePlayPurchase(productId, purchaseToken); } catch { /* credit already applied; consume retry via RTDN */ }
        broadcastStateSync();
        await persistDatabaseNowAsync();
      }
      res.json({ ok: true, already: Boolean(credited.already), product, gold: credited.user!.gold, diamonds: credited.user!.diamonds, state: clientStateForRequest(req) });
    } catch (err) {
      res.status(502).json({ error: 'تعذر التحقق من الإيصال لدى Google Play', detail: err instanceof Error ? err.message : 'unknown' });
    }
  });
  app.post('/api/payments/play/webhook', async (req, res) => {
    const secret = (process.env.GOOGLE_PLAY_RTDN_SECRET || '').trim();
    // Fail-closed: without a configured webhook secret, never credit anyone.
    if (!secret) { res.status(503).json({ error: 'خدمة الإشعارات غير مهيأة بعد' }); return; }
    {
      const provided = String(req.headers['x-webhook-secret'] || req.headers['x-rtdn-secret'] || '');
      const a = Buffer.from(provided, 'utf8');
      const b = Buffer.from(secret, 'utf8');
      const okSecret = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!okSecret) { res.status(401).json({ error: 'طلب غير مصرح' }); return; }
    }
    res.status(200).json({ ok: true });
    try {
      const body = (req.body || {}) as { message?: { data?: string }; event?: { oneTimeProductNotification?: { productId?: string; purchaseToken?: string; obfuscatedExternalAccountId?: string; notificationType?: number } } };
      let notif = body.event?.oneTimeProductNotification;
      if (!notif && body.message?.data) {
        const decoded = JSON.parse(Buffer.from(body.message.data, 'base64').toString('utf8')) as { oneTimeProductNotification?: { productId?: string; purchaseToken?: string; obfuscatedExternalAccountId?: string; notificationType?: number } };
        notif = decoded.oneTimeProductNotification;
      }
      if (!notif?.productId || !notif?.purchaseToken || !isPlayConfigured()) return;
      // notificationType: 1 = PURCHASED, 2 = CANCELED (refunded/canceled order).
      if (typeof notif.notificationType === 'number' && notif.notificationType !== 1) {
        if (applyPlayRefund(serverState, notif.purchaseToken)) {
          broadcastStateSync();
          await persistDatabaseNowAsync();
        }
        return;
      }
      const product = findPlayProduct(notif!.productId);
      if (!product) return;
      const userId = notif.obfuscatedExternalAccountId || '';
      const user = serverState.users.find((u) => u.id === userId);
      if (!user) return;
      const purchase = await fetchPlayPurchase(notif.productId, notif.purchaseToken);
      const boundAccountId = typeof purchase.obfuscatedExternalAccountId === 'string' ? purchase.obfuscatedExternalAccountId : '';
      if (boundAccountId && boundAccountId !== user.id) return;
      if (purchase.purchaseState !== 0) return;
      const credited = creditPlayProduct(serverState, user.id, product, notif.purchaseToken, { awardSvipPoints });
      if (credited.ok && !credited.already) {
        try { await consumePlayPurchase(notif.productId, notif.purchaseToken); } catch (e) { console.warn('[Play] consume after RTDN failed (will retry):', e); }
        broadcastStateSync();
        await persistDatabaseNowAsync();
      }
    } catch (e) { console.error('[Play] RTDN webhook error (still answering 200):', e); }
  });


  // ── Direct messages (logic in server/directMessages.ts, slice 17) ──
  app.get('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, messages: directMessages.listMessagesForViewer(req.authUser!) });
  });

  app.post('/api/messages', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.authUser!;
    let voice: { audioDataUrl: string; audioDurationSec: number } | undefined;
    if (req.body?.audioDataUrl) {
      const checked = validateVoiceMessage(req.body.audioDataUrl, req.body.audioDurationSec);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error, code: 'VOICE_MESSAGE_INVALID' });
        return;
      }
      voice = checked;
    }
    const text = filterForState(serverState, String(req.body?.text || '').trim().slice(0, 500)) || (voice ? '🎙️ رسالة صوتية' : '');
    if (!text) {
      res.status(400).json({ error: 'نص الرسالة مطلوب' });
      return;
    }
    if (me.isBanned && me.role !== 'OWNER') {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
      return;
    }
    // Exact recipient: regular users write to official management (900)
    // or a named real user; the owner must name a real recipient.
    const requestedRecipientId = String(req.body?.recipientId || '').trim();
    const resolved = directMessages.resolveRecipient(me, requestedRecipientId);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    const canMessage = directMessages.checkCanMessage(me, resolved.recipient);
    if (!canMessage.ok) {
      res.status(canMessage.status).json({ error: canMessage.error });
      return;
    }
    const msg = directMessages.createMessage(me, resolved.recipient, text, voice);
    directMessages.appendMessage(msg);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true, message: msg });
  });

  app.post('/api/messages/read', requireAuth, async (req: AuthedRequest, res) => {
    directMessages.markMessagesRead(req.authUser!);
    broadcastStateSync();
    await persistDatabaseNowAsync();
    res.json({ ok: true });
  });

  app.post('/api/rooms/:id/gift', requireAuth, giftRateLimiter, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const giftId = String(req.body?.giftId || '');
    const recipientId = String(req.body?.recipientId || room?.ownerId || '');
    const quantity = clampGiftQuantity(req.body?.quantity);
    const clientMessageId = String(req.body?.clientMessageId || '').trim().slice(0, 80);
    // Slice 20: catalog resolution lives in server/gifts.ts.
    const gift = resolveGift(serverState.giftCatalog, giftId);
    const me = req.authUser!;
    if (room && clientMessageId && room.messages.some((m) => m.id === clientMessageId)) {
      // Same send retried/double-fired — do not charge gold or add a second copy.
      res.json({ ok: true, state: clientStateForRequest(req), duplicate: true });
      return;
    }

    if (!room || !gift) {
      res.status(400).json({ error: 'الغرفة أو الهدية غير موجودة' });
      return;
    }
    if (
      recipientId &&
      recipientId !== me.id &&
      isBlockedBetween(me, serverState.users.find((u) => u.id === recipientId))
    ) {
      res.status(403).json({ error: 'لا يمكن إهداء هذا المستخدم بسبب الحظر' });
      return;
    }

    const giftAccess = checkRoomAccess(room, me);
    if (!giftAccess.ok) {
      res.status(giftAccess.status).json({ error: giftAccess.error, code: giftAccess.code }); return;
    }
    const totalCost = gift.costGold * quantity;
    const totalHeat = gift.heatGain * quantity;
    if (me.gold < totalCost) {
      res.status(400).json({ error: 'عملاتك غير كافية' });
      return;
    }

    if (recipientId === me.id) {
      res.status(400).json({ error: 'لا يمكنك إهداء نفسك', code: 'SELF_GIFT' }); return;
    }
    const target =
      serverState.users.find((u) => u.id === recipientId) ||
      serverState.users.find((u) => u.id === room.ownerId) ||
      me;
    if (target.id === me.id) {
      res.status(400).json({ error: 'لا يمكنك إهداء نفسك', code: 'SELF_GIFT' }); return;
    }
    // Recipient must actually be in this room (seated) or its owner;
    // gifting arbitrary absent accounts inflates heat/charisma remotely.
    if (target.id !== room.ownerId && !room.seats.some((s) => s.userId === target.id)) {
      res.status(403).json({ error: 'المستلم غير حاضر في هذه الغرفة', code: 'RECIPIENT_NOT_IN_ROOM' }); return;
    }
    const { diamondBonus, charismaGain } = giftRecipientRewards(totalCost);

    if (adjustGoldWithLedger(me.id, -totalCost, `gift:${giftId}`, room.id) === null) {
      res.status(400).json({ error: 'عملاتك غير كافية' });
      return;
    }
    me.giftedGold = (me.giftedGold || 0) + totalCost;
    ensureOverhaulState(serverState);
    serverState.giftLog = [
      {
        id: clientMessageId || `gift-${Date.now()}`,
        roomId: room.id,
        senderId: me.id,
        senderName: me.name,
        recipientId: target.id,
        recipientIds: [target.id],
        recipientName: target.name,
        giftId,
        giftName: gift.name,
        giftIcon: gift.icon,
        quantity,
        totalCost,
        createdAt: Date.now(),
      },
      ...(serverState.giftLog || []),
    ].slice(0, 1000);
    target.diamonds = Number((target.diamonds + diamondBonus).toFixed(2));
    target.charisma = (target.charisma || 0) + charismaGain;
    room.heat += totalHeat;
    room.wealthBadge = computeWealthBadge(room.heat) || room.wealthBadge;
    let giftGoalCelebration: string | null = null;
    if (room.giftGoal && !room.giftGoal.celebratedAt) {
      room.giftGoal.progressGold += totalCost;
      if (room.giftGoal.progressGold >= room.giftGoal.targetGold) {
        room.giftGoal.celebratedAt = Date.now();
        giftGoalCelebration = `🎉 اكتمل هدف هدايا الغرفة! ${room.giftGoal.targetGold.toLocaleString('en-US')} ذهبية — شكراً لكل من أهدى في «${room.title}».`;
      }
    }
    room.messages = dedupRoomMessages([
      ...room.messages.slice(-30),
      {
        id: clientMessageId || `g-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text: `أرسل ${quantity > 1 ? `${quantity}× ` : ''}${gift.icon} ${gift.name} إلى ${target.name} (+${totalHeat.toLocaleString('en-US')} حرارة)`,
        type: 'gift',
        timestamp: 'الآن',
      },
    ]);

    if (giftGoalCelebration) {
      room.messages = dedupRoomMessages([...room.messages.slice(-30), {
        id: `goal-done-${Date.now()}`, senderId: room.ownerId, senderName: room.ownerName,
        senderLevel: 1, text: giftGoalCelebration, type: 'system', timestamp: 'الآن',
      }]);
    }
    serverState.hostBonusPoolGold += Math.floor(totalCost * 0.12);
    serverState.hosts.forEach((h) => {
      if (h.userId === target.id || h.roomId === room.id) {
        h.giftsReceivedGold += totalCost;
        h.diamondsEarned += diamondBonus;
        h.pendingCommissionGold += Math.floor((totalCost * h.commissionRate) / 100);
      }
    });

    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 24, voice: 6, heatGames: 28 }, true);
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  // ============================================================================
  // STRICT OWNER-ONLY ADMINISTRATIVE & AGENCY ENDPOINTS (403 FORBIDDEN FOR NON-OWNER)
  // ============================================================================
  app.post('/api/agency/distribute', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const mode: 'auto' | 'manual' = req.body?.mode === 'manual' ? 'manual' : 'auto';
    const plan = agencyDistributionPlan({
      hosts: serverState.hosts,
      bonusPool: serverState.hostBonusPoolGold,
      agencyCommissionSplit: serverState.agencyCommissionSplit,
    });
    const { totalDistributable, agencyShare, payoutsByUserId, hostsDistributedTotal } = plan;

    if (totalDistributable <= 0) {
      res.status(400).json({ error: 'لا توجد عمولة أو مكافأة معلقة للتوزيع' });
      return;
    }

    serverState.hosts.forEach((h) => {
      h.pendingCommissionGold = 0;
    });

    serverState.hostBonusPoolGold = 0;
    serverState.users.forEach((u) => {
      const hostGain = payoutsByUserId.get(u.id) || 0;
      const agencyGain = u.id === req.authUser!.id ? agencyShare : 0;
      u.gold += hostGain + agencyGain;
    });

    const nowTime = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
    const entry: CommissionDistribution = {
      id: `dist-${Date.now().toString().slice(-5)}`,
      timestamp: `الآن · ${nowTime}`,
      totalPoolGold: totalDistributable,
      hostsCount: serverState.hosts.length,
      agencyShareGold: agencyShare,
      hostsShareGold: hostsDistributedTotal,
      mode,
      note:
        mode === 'auto'
          ? `توزيع آلي لـ ${serverState.hosts.length} مضيفين (حصة الوكالة ${serverState.agencyCommissionSplit}%)`
          : `تسوية يدوية فورية لـ ${serverState.hosts.length} مضيفين`,
    };
    serverState.distributions = [entry, ...serverState.distributions];
    broadcastStateSync();
    res.json({ ok: true, entry, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/payout', requireAuth, requireOwner, (req, res) => {
    const hostId = String(req.body?.hostId || '');
    const host = serverState.hosts.find((h) => h.id === hostId);
    if (!host || host.pendingCommissionGold <= 0) {
      res.status(400).json({ error: 'العضو غير موجود أو لا توجد عمولة معلقة' });
      return;
    }
    const payout = host.pendingCommissionGold;
    host.pendingCommissionGold = 0;
    const user = serverState.users.find((u) => u.id === host.userId);
    if (user) user.gold += payout;

    const nowTime = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
    const entry: CommissionDistribution = {
      id: `dist-${Date.now().toString().slice(-5)}`,
      timestamp: `الآن · ${nowTime}`,
      totalPoolGold: payout,
      hostsCount: 1,
      agencyShareGold: 0,
      hostsShareGold: payout,
      mode: 'manual',
      note: `صرف عمولة فردية إلى ${host.name} (${host.commissionRate}%)`,
    };
    serverState.distributions = [entry, ...serverState.distributions];
    broadcastStateSync();
    res.json({ ok: true, entry, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/commission', requireAuth, requireOwner, (req, res) => {
    const hostId = String(req.body?.hostId || '');
    const host = serverState.hosts.find((h) => h.id === hostId);
    if (!host) {
      res.status(404).json({ error: 'العضو غير موجود' });
      return;
    }
    const patch = agencyCommissionPatch(host, req.body?.rate);
    host.commissionRate = patch.rate;
    host.pendingCommissionGold = patch.pendingCommissionGold;
    broadcastStateSync();
    res.json({ ok: true, host, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/split', requireAuth, requireOwner, (req, res) => {
    const pct = agencySplitPercent(req.body?.pct);
    serverState.agencyCommissionSplit = pct;
    broadcastStateSync();
    res.json({ ok: true, agencyCommissionSplit: pct, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/toggle-auto', requireAuth, requireOwner, (req, res) => {
    serverState.autoDistributeEnabled = !serverState.autoDistributeEnabled;
    broadcastStateSync();
    res.json({ ok: true, autoDistributeEnabled: serverState.autoDistributeEnabled, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/host/add', requireAuth, requireOwner, (req, res) => {
    const userId = String(req.body?.userId || '').trim();
    const roomId = String(req.body?.roomId || '');
    const defaults = agencyHostDefaults({
      targetGold: req.body?.targetGold,
      commissionRate: req.body?.commissionRate,
    });

    const user = serverState.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    if (serverState.hosts.some((h) => h.userId === user.id)) {
      res.status(409).json({ error: 'هذا العضو مسجل بالفعل' });
      return;
    }
    const room = serverState.rooms.find((r) => r.id === roomId) || serverState.rooms[0];
    const newHost: AgencyHostRecord = {
      id: `host-${user.id}`,
      userId: user.id,
      name: user.name,
      avatar: user.avatar,
      roomId: room.id,
      roomTitle: room.title,
      hoursLive: defaults.hoursLive,
      giftsReceivedGold: defaults.giftsReceivedGold,
      diamondsEarned: defaults.diamondsEarned,
      targetGold: defaults.targetGold,
      commissionRate: defaults.commissionRate,
      pendingCommissionGold: defaults.pendingCommissionGold,
      status: 'online',
    };
    serverState.hosts = [newHost, ...serverState.hosts];
    broadcastStateSync();
    res.json({ ok: true, host: newHost, state: clientStateForRequest(req) });
  });

  app.post('/api/agency/host/boost', requireAuth, requireOwner, (req, res) => {
    const hostId = String(req.body?.hostId || '');
    const host = serverState.hosts.find((h) => h.id === hostId);
    if (!host) {
      res.status(404).json({ error: 'العضو غير موجود' });
      return;
    }
    const boost = agencyHostBoost(host, req.body?.amountGold);
    const reachedTarget = boost.reachedTarget;
    host.giftsReceivedGold = boost.giftsReceivedGold;
    host.diamondsEarned += boost.diamondsGain;
    host.pendingCommissionGold += boost.pendingGain;
    serverState.hostBonusPoolGold += boost.hostPoolGain;
    broadcastStateSync();
    res.json({ ok: true, reachedTarget, host, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/create', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    if (me.isBanned && me.role !== 'OWNER') {
      res.status(403).json({ error: 'حسابك مقيد من إنشاء الغرف حالياً' });
      return;
    }
    const input = normalizeRoomCreateInput(req.body, me.name);
    const { description } = input;
    const newRoom = buildCreatedRoom(
      me,
      `room-${Date.now().toString().slice(-5)}-${crypto.randomBytes(2).toString('hex')}`,
      input
    );
    serverState.rooms = [newRoom, ...serverState.rooms];
    triggerRoomLiveNotifications({
      room: newRoom,
      hostId: me.id,
      hostName: me.name,
      topic: description,
      explicit: false,
    });
    broadcastStateSync();
    res.json({ ok: true, room: newRoom, state: clientStateForRequest(req) });
  });

  // ============================================================================
  // IN-APP LIVE BROADCAST NOTIFICATIONS & ROOM FOLLOW ROUTES
  // ============================================================================
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const me = req.authUser!;
    const snapshot = liveNotificationManager.getUserSnapshot(me.id);
    res.json({ ok: true, ...snapshot });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const decision = markNotificationReadDecision(req.params.id);
    if (!decision.ok) {
      res.status(decision.status).json({ error: decision.error });
      return;
    }
    const notifId = decision.notificationId;
    liveNotificationManager.markRead(me.id, notifId);
    schedulePersistDatabase();
    res.json({
      ok: true,
      unreadCount: liveNotificationManager.getUnreadCount(me.id),
    });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const marked = liveNotificationManager.markAllRead(me.id);
    schedulePersistDatabase();
    res.json({ ok: true, marked, unreadCount: 0 });
  });

  app.delete('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    liveNotificationManager.clearAll(me.id);
    schedulePersistDatabase();
    res.json({ ok: true, unreadCount: 0 });
  });

  app.patch('/api/notifications/preferences', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const preferences = liveNotificationManager.updatePreferences(
      me.id,
      sanitizeNotificationPreferencePatch(req.body),
    );
    schedulePersistDatabase();
    res.json({ ok: true, preferences });
  });

  app.post('/api/rooms/:id/follow', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const roomId = String(req.params.id || '').trim();
    const room = stateIndexManager.roomsById.get(roomId) || serverState.rooms.find((r) => r.id === roomId);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const result = liveNotificationManager.toggleFollowRoom(me.id, room.id);
    room.followersCount = result.roomFollowersCount;
    broadcastStateSync();
    res.json({
      ok: true,
      roomId: room.id,
      following: result.following,
      followedRoomIds: result.followedRoomIds,
      roomFollowersCount: result.roomFollowersCount,
    });
  });

  app.post('/api/rooms/:id/live/start', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const roomId = String(req.params.id || '').trim();
    const room = stateIndexManager.roomsById.get(roomId) || serverState.rooms.find((r) => r.id === roomId);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const isSeatedHost = room.seats.some((s) => s.userId === me.id);
    if (room.ownerId !== me.id && me.role !== 'OWNER' && !isSeatedHost) {
      res.status(403).json({
        error: 'بدء البث المباشر وإرسال الإشعارات متاح لصاحب الغرفة أو المتحدثين على المايك فقط',
      });
      return;
    }

    const topic = String(req.body?.topic || '').trim().slice(0, 90);
    room.isLive = true;
    room.liveStartedAt = Date.now();
    if (topic) {
      room.liveTitle = topic;
    }
    room.messages = [
      ...room.messages.slice(-59),
      {
        id: `msg-live-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text: topic
          ? `🔴 بدأ البث المباشر الآن: ${topic}`
          : `🔴 بدأ ${me.name} البث المباشر الآن في الغرفة — أهلاً بالمتابعين والضيوف!`,
        type: 'system',
        timestamp: 'الآن',
      },
    ];

    const outcome = triggerRoomLiveNotifications({
      room,
      hostId: me.id,
      hostName: me.name,
      topic: topic || room.liveTitle,
      explicit: true,
    });

    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 25, voice: 20 }, true);
    res.json({
      ok: true,
      room,
      notifiedCount: outcome.dispatched.size,
      isPopular: outcome.isPopular,
      throttled: outcome.throttled,
      state: clientStateForRequest(req),
    });
  });

  app.post('/api/rooms/:id/live/stop', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const roomId = String(req.params.id || '').trim();
    const room = stateIndexManager.roomsById.get(roomId) || serverState.rooms.find((r) => r.id === roomId);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    if (room.ownerId !== me.id && me.role !== 'OWNER') {
      res.status(403).json({ error: 'إنهاء البث المباشر متاح لصاحب الغرفة أو المالك فقط' });
      return;
    }
    room.isLive = false;
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  // Scheduled entertainment night + song requests/voting (entertainment
  // parity slice, Marah identity; no free coins involved).
  app.post('/api/rooms/:id/scheduled-night', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    if (room.ownerId !== me.id && me.role !== 'OWNER') {
      res.status(403).json({ error: 'جدولة السهرة متاحة لصاحب الغرفة فقط' }); return;
    }
    if (req.body?.clear) {
      room.scheduledNight = null;
    } else {
      const title = String(req.body?.title || '').trim().slice(0, 90);
      const startsAt = Number(req.body?.startsAt || 0);
      if (!title || !Number.isFinite(startsAt) || startsAt < Date.now() - 60000 || startsAt > Date.now() + 30*24*3600*1000) {
        res.status(400).json({ error: 'أدخل عنوان سهرة ووقتاً صحيحاً خلال 30 يوماً' }); return;
      }
      room.scheduledNight = { title, startsAt, createdBy: me.id };
      room.messages = [...room.messages.slice(-59), {
        id: `msg-night-${Date.now()}`, senderId: me.id, senderName: me.name, senderLevel: me.level,
        text: `🌙 سهرة مجدولة: ${title} — ${new Date(startsAt).toLocaleString('ar-SA')}`,
        type: 'system', timestamp: 'الآن',
      }];
    }
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  // Room gift goal: owner sets a gold target; progress counts real
  // gifts sent in this room only; one celebration message at 100%.
  app.post('/api/rooms/:id/gift-goal', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    if (room.ownerId !== me.id && me.role !== 'OWNER') {
      res.status(403).json({ error: 'هدف الهدايا متاح لصاحب الغرفة فقط' }); return;
    }
    if (req.body?.clear) {
      room.giftGoal = null;
    } else {
      const targetGold = Math.floor(Number(req.body?.targetGold || 0));
      if (!Number.isFinite(targetGold) || targetGold < 10_000 || targetGold > 10_000_000_000) {
        res.status(400).json({ error: 'أدخل هدف هدايا بين 10 آلاف و10 مليارات ذهبية' }); return;
      }
      room.giftGoal = { targetGold, progressGold: 0, createdBy: me.id, createdAt: Date.now() };
      room.messages = [...room.messages.slice(-59), {
        id: `msg-goal-${Date.now()}`, senderId: me.id, senderName: me.name, senderLevel: me.level,
        text: `🎯 هدف هدايا الغرفة: ${targetGold.toLocaleString('en-US')} ذهبية — الهدايا الحقيقية في الغرفة تقدّمه.`,
        type: 'system', timestamp: 'الآن',
      }];
    }
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/song-requests', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const title = String(req.body?.title || '').trim().slice(0, 90);
    if (!title) { res.status(400).json({ error: 'اكتب اسم الأغنية المطلوبة' }); return; }
    room.songRequests = (room.songRequests || []).filter((r) => !r.played).slice(-49);
    if (room.songRequests.some((r) => r.requestedBy === me.id && r.title === title)) {
      res.status(409).json({ error: 'طلبت هذه الأغنية من قبل' }); return;
    }
    room.songRequests.push({
      id: `song-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title, requestedBy: me.id, requestedByName: me.name,
      votes: [me.id], createdAt: Date.now(),
    });
    broadcastStateSync();
    res.json({ ok: true, songRequests: room.songRequests, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/song-requests/:songId/vote', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const song = room?.songRequests?.find((r) => r.id === req.params.songId);
    if (!room || !song) { res.status(404).json({ error: 'طلب الأغنية غير موجود' }); return; }
    song.votes = song.votes.includes(me.id) ? song.votes.filter((v) => v !== me.id) : [...song.votes, me.id];
    broadcastStateSync();
    res.json({ ok: true, songRequests: room.songRequests, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/song-requests/:songId/played', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    if (room.ownerId !== me.id && me.role !== 'OWNER') {
      res.status(403).json({ error: 'تعليم الأغنية كمُشغّلة لصاحب الغرفة فقط' }); return;
    }
    const song = room.songRequests?.find((r) => r.id === req.params.songId);
    if (!song) { res.status(404).json({ error: 'طلب الأغنية غير موجود' }); return; }
    song.played = true;
    broadcastStateSync();
    res.json({ ok: true, songRequests: room.songRequests, state: clientStateForRequest(req) });
  });

  app.patch('/api/rooms/:id/settings', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const me = req.authUser!;
    const canManage = me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id;
    if (!canManage) {
      res.status(403).json({ error: 'إعدادات الغرفة لصاحبها أو المشرفين فقط' });
      return;
    }

    const body = req.body || {};
    if (typeof body.title === 'string' && body.title.trim()) {
      room.title = body.title.trim().slice(0, 60);
    }
    if (typeof body.description === 'string') {
      room.description = body.description.trim().slice(0, 140);
    }
    if (typeof body.coverImage === 'string' && body.coverImage.trim()) {
      const safeCover = getSafeImageUrl(body.coverImage);
      if (safeCover) {
        room.coverImage = safeCover;
        room.ownerAvatar = safeCover;
      }
    }
    if (typeof body.welcomeMessage === 'string') {
      room.welcomeMessage = body.welcomeMessage.trim().slice(0, 80);
    }
    if (
      typeof body.themeId === 'string' &&
      (ROOM_THEME_IDS as string[]).includes(body.themeId)
    ) {
      room.themeId = body.themeId as RoomThemeId;
    }
    if (typeof body.backgroundImage === 'string') {
      const rawBg = body.backgroundImage.trim();
      if (!rawBg) {
        delete room.backgroundImage;
      } else if (isValidDataImageUrl(rawBg)) {
        room.backgroundImage = rawBg;
      } else {
        const safeBg = getSafeImageUrl(rawBg);
        if (safeBg) room.backgroundImage = safeBg;
        else {
          res.status(400).json({ error: 'صورة خلفية غير صالحة — ارفع PNG/JPEG/WebP حتى 1.2MB أو رابط https' });
          return;
        }
      }
    }
    if (typeof body.useThemeFilter === 'boolean') {
      room.useThemeFilter = body.useThemeFilter;
    }
    if (typeof body.password === 'string') {
      const cleanPass = body.password.trim();
      delete room.password;
      if (cleanPass) {
        roomPasswordHashes[room.id] = hashPassword(cleanPass);
        room.hasPassword = true;
        room.isLocked = true;
      } else {
        delete roomPasswordHashes[room.id];
        room.hasPassword = false;
        room.isLocked = false;
      }
      // A password change invalidates every earlier entry grant.
      revokeRoomAccess(room.id);
    }
    if (typeof body.diceCount === 'number' && Number.isFinite(body.diceCount)) {
      room.diceCount = Math.min(3, Math.max(1, Math.round(body.diceCount)));
    }
    if (typeof body.membershipCount === 'number' && Number.isFinite(body.membershipCount)) {
      room.membershipCount = Math.max(0, Math.round(body.membershipCount));
    }
    if (typeof body.membersOnlyEntry === 'boolean') {
      room.membersOnlyEntry = body.membersOnlyEntry;
    }
    if (typeof body.allowVisitorsOnMic === 'boolean') {
      room.allowVisitorsOnMic = body.allowVisitorsOnMic;
    }
    if (typeof body.sendEmojiToChat === 'boolean') {
      room.sendEmojiToChat = body.sendEmojiToChat;
    }
    if (typeof body.autoSleepEnabled === 'boolean') {
      room.autoSleepEnabled = body.autoSleepEnabled;
    }
    if (
      typeof body.visitorChatRequirement === 'string' &&
      (VISITOR_CHAT_REQUIREMENTS as string[]).includes(body.visitorChatRequirement)
    ) {
      room.visitorChatRequirement = body.visitorChatRequirement as VisitorChatRequirement;
    }
    if (typeof body.totalMics === 'number' && Number.isFinite(body.totalMics)) {
      const resized = resizeRoomSeats(room.seats, body.totalMics);
      room.totalMics = resized.totalMics;
      room.seats = resized.seats;
    }

    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  // --- Room management: kick / ban (owner & supervisor only) ---
  const ejectUserFromRoom = (room: VoiceRoom, targetId: string, reason: 'kick' | 'ban' | 'remove' = 'kick') => {
    room.seats.forEach((s) => {
      if (s.userId === targetId) { s.userId = null; s.userName = null; s.avatar = null; s.isSpeaking = false; s.isMuted = false; s.forceMuted = false; }
    });
    seatDisconnectedAt.delete(`${room.id}:${targetId}`);
    if (reason !== 'remove') revokeRoomAccess(room.id, targetId);
    wss.clients.forEach((client: any) => {
      if (wsAuthUserIds.get(client) === targetId) {
        if (wsVoiceWatchRoomIds.get(client) === room.id) {
          wsVoiceWatchRoomIds.delete(client);
        }
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'room:ejected', roomId: room.id, reason }));
        }
      }
    });
    broadcastVoicePresence(room.id, targetId, false);
    if (!room.seats.some((s) => s.userId)) room.isLive = false;
  };

  app.post('/api/rooms/:id/join', requireAuth, roomPasswordRateLimiter, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    const me = req.authUser!;
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    // Joining a locked room may carry the password directly.
    const attempt = String(req.body?.password || '').trim();
    const record = roomPasswordHashes[room.id];
    if (attempt && record && verifyPassword(attempt, record.hash, record.salt)) {
      grantRoomAccess(room.id, me.id);
    }
    const access = checkRoomAccess(room, me);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error, code: access.code });
      return;
    }
    room.kickedUserIds = (room.kickedUserIds || []).filter((id) => id !== me.id);
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/kick', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const me = req.authUser!;
    const targetId = String(req.body?.userId || '').trim();
    const targetUser = serverState.users.find((u) => u.id === targetId);
    // Slice 29: decision order/messages in server/moderation.ts;
    // thunks keep ensureSvip/presence evaluation timing verbatim.
    const decision = roomKickDecision({
      isManager: isRoomManager(room, me),
      targetExists: Boolean(targetUser),
      targetRole: targetUser?.role,
      targetId,
      roomOwnerId: room.ownerId,
      actorId: me.id,
      actorIsPlatformOwner: me.role === 'OWNER' || me.id === PRIMARY_ADMIN_ID,
      targetAntiKick: () => {
        ensureSvip(targetUser!);
        return hasPrivilege(targetUser!, 'anti-kick');
      },
      targetPresent: () =>
        room.seats.some((s) => s.userId === targetId) || voiceRoomParticipantIds(room.id).has(targetId),
    });
    if (!decision.ok) {
      res.status(decision.status).json({
        error: decision.error,
        ...(decision.code ? { code: decision.code } : {}),
      });
      return;
    }
    markRoomKick(room.id, targetId);
    ejectUserFromRoom(room, targetId, 'kick');
    room.kickedUserIds = [...new Set([...(room.kickedUserIds || []), targetId])];
    recordModeratorAction(serverState, {
      actorId: me.id, actorName: me.name, action: 'room-kick',
      targetId: targetUser!.id, targetName: targetUser!.name,
      roomId: room.id, roomTitle: room.title,
    });
    pushRoomSystemMessage(room, `تم طرد ${targetUser!.name} من الغرفة بواسطة ${me.name}`, me);
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });
  app.post('/api/rooms/:id/ban', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const me = req.authUser!;
    const targetId = String(req.body?.userId || '').trim();
    const targetUser = serverState.users.find((u) => u.id === targetId);
    // Slice 29: decision/toggle in server/moderation.ts (verbatim).
    const decision = roomBanDecision({
      canManage: me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id,
      targetExists: Boolean(targetUser),
      targetRole: targetUser?.role,
      targetId,
      roomOwnerId: room.ownerId,
      bannedUserIds: room.bannedUserIds,
    });
    if (!decision.ok) {
      res.status(decision.status).json({
        error: decision.error,
        ...(decision.code ? { code: decision.code } : {}),
      });
      return;
    }
    const exists = decision.exists;
    room.bannedUserIds = decision.nextBannedUserIds;
    recordModeratorAction(serverState, {
      actorId: me.id, actorName: me.name,
      action: decision.action,
      targetId: targetUser!.id, targetName: targetUser!.name,
      roomId: room.id, roomTitle: room.title,
    });
    if (!exists) {
      ejectUserFromRoom(room, targetId, 'ban');
      room.kickedUserIds = [...new Set([...(room.kickedUserIds || []), targetId])];
      pushRoomSystemMessage(room, `تم حظر ${targetUser!.name} من الغرفة بواسطة ${me.name}`, me);
    } else {
      room.kickedUserIds = (room.kickedUserIds || []).filter((id) => id !== targetId);
      pushRoomSystemMessage(room, `تم رفع الحظر عن ${targetUser!.name} من الغرفة`, me);
    }
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  // --- Seat management: lock / remove / invite (room manager only) ---
  const seatInvites = new Map<string, { roomId: string; seatNumber: number; expiresAt: number }>();

  app.post('/api/rooms/:id/seat/lock', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const me = req.authUser!;
    if (!isRoomManager(room, me)) { res.status(403).json({ error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' }); return; }
    const seat = room.seats.find((s) => s.seatNumber === Number(req.body?.seatNumber));
    if (!seat) { res.status(404).json({ error: 'المقعد غير موجود' }); return; }
    const locked = typeof req.body?.locked === 'boolean' ? req.body.locked : !seat.isLocked;
    if (locked && seat.userId && seat.userId !== room.ownerId) {
      ejectUserFromRoom(room, seat.userId, 'remove');
    }
    seat.isLocked = locked;
    recordModeratorAction(serverState, {
      actorId: me.id, actorName: me.name,
      action: locked ? 'seat-lock' : 'seat-unlock',
      roomId: room.id, roomTitle: room.title,
      detail: `مقعد ${seat.seatNumber}`,
    });
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/seat/remove', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const me = req.authUser!;
    if (!isRoomManager(room, me)) { res.status(403).json({ error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' }); return; }
    const targetId = String(req.body?.userId || '').trim();
    const seat = targetId
      ? room.seats.find((s) => s.userId === targetId)
      : room.seats.find((s) => s.seatNumber === Number(req.body?.seatNumber));
    if (!seat || !seat.userId) { res.status(400).json({ error: 'المقعد فارغ' }); return; }
    if (seat.userId === room.ownerId || seat.userId === PRIMARY_ADMIN_ID) {
      res.status(400).json({ error: 'لا يمكن إنزال مالك الغرفة أو المالك' }); return;
    }
    recordModeratorAction(serverState, {
      actorId: me.id, actorName: me.name, action: 'seat-remove',
      targetId: seat.userId, targetName: seat.userName || undefined,
      roomId: room.id, roomTitle: room.title,
      detail: `مقعد ${seat.seatNumber}`,
    });
    ejectUserFromRoom(room, seat.userId, 'remove');
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/seat/invite', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const me = req.authUser!;
    if (!isRoomManager(room, me)) { res.status(403).json({ error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' }); return; }
    const targetId = String(req.body?.userId || '').trim();
    const target = serverState.users.find((u) => u.id === targetId);
    const seat = room.seats.find((s) => s.seatNumber === Number(req.body?.seatNumber));
    if (!target || !seat) { res.status(400).json({ error: 'المستخدم أو المقعد غير موجود' }); return; }
    if (seat.userId || seat.isLocked) { res.status(409).json({ error: 'المقعد غير متاح' }); return; }
    const access = checkRoomAccess(room, target);
    if (!access.ok) { res.status(access.status).json({ error: access.error, code: access.code }); return; }
    recordModeratorAction(serverState, {
      actorId: me.id, actorName: me.name, action: 'seat-invite',
      targetId: target.id, targetName: target.name,
      roomId: room.id, roomTitle: room.title,
      detail: `مقعد ${seat.seatNumber}`,
    });
    seatInvites.set(`${room.id}:${targetId}`, {
      roomId: room.id,
      seatNumber: seat.seatNumber,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    wss.clients.forEach((client) => {
      if (wsAuthUserIds.get(client) === targetId && client.readyState === WebSocket.OPEN) {
        client.send(
          JSON.stringify({ type: 'room:seat:invite', roomId: room.id, seatNumber: seat.seatNumber, from: me.id })
        );
      }
    });
    res.json({ ok: true, invited: targetId, seatNumber: seat.seatNumber });
  });

  app.post('/api/rooms/:id/seat/invite/accept', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) { res.status(404).json({ error: 'الغرفة غير موجودة' }); return; }
    const me = req.authUser!;
    const invite = seatInvites.get(`${room.id}:${me.id}`);
    if (!invite || invite.expiresAt <= Date.now()) {
      res.status(400).json({ error: 'لا توجد دعوة صالحة للصعود على المايك', code: 'SEAT_INVITE_EXPIRED' });
      return;
    }
    const access = checkRoomAccess(room, me);
    if (!access.ok) { res.status(access.status).json({ error: access.error, code: access.code }); return; }
    const seat = room.seats.find((s) => s.seatNumber === invite.seatNumber);
    if (!seat || seat.userId || seat.isLocked) { res.status(409).json({ error: 'المقعد لم يعد متاحاً' }); return; }
    seatInvites.delete(`${room.id}:${me.id}`);
    room.seats.forEach((s) => {
      if (s.userId === me.id) { s.userId = null; s.userName = null; s.avatar = null; s.isSpeaking = false; s.forceMuted = false; }
    });
    seat.userId = me.id;
    seat.userName = me.name;
    seat.avatar = me.avatar;
    seat.isMuted = false;
    seat.isSpeaking = true;
    seat.forceMuted = false;
    if (!room.isLive) { room.isLive = true; room.liveStartedAt = Date.now(); }
    recordRoomActivity(me, room.id, 'seat');
    broadcastStateSync();
    res.json({ ok: true, room, state: clientStateForRequest(req) });
  });

  app.delete('/api/rooms/:id', requireAuth, (req: AuthedRequest, res) => {
    const safeCheck = assertSafeDeleteCondition({ targetId: req.params.id, entityType: 'الغرفة' });
    if (!safeCheck.ok) {
      res.status(400).json({ error: safeCheck.error, code: 'UNSAFE_DELETE_BLOCKED' });
      return;
    }
    const room =
      stateIndexManager.roomsById.get(req.params.id) ||
      serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const me = req.authUser!;
    const canManage = me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id;
    if (!canManage) {
      res.status(403).json({ error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' });
      return;
    }
    if (serverState.rooms.length <= 1) {
      res.status(400).json({ error: 'لا يمكن حذف آخر غرفة متبقية' });
      return;
    }
    // Create automatic pre-archive PITR snapshot + Soft-Delete (Archive) instead of hard deletion
    try {
      dataProtectionManager.createSnapshot({
        kind: 'pitr',
        reason: `archive-room-${room.id}`,
        payloadObject: buildCurrentBackupPayload(),
      });
    } catch {
      // Proceed even if disk snapshot cannot be written
    }
    governanceState.archivedRooms = [
      {
        archivedAt: new Date().toISOString(),
        archivedBy: me.id,
        reason: 'أرشفة بديلة للحذف (قابلة للاستعادة)',
        room: JSON.parse(JSON.stringify(room)) as Record<string, unknown>,
      },
      ...governanceState.archivedRooms.filter((e) => (e.room as { id?: string }).id !== room.id),
    ].slice(0, 50);

    serverState.rooms = serverState.rooms.filter((r) => r.id !== room.id);
    delete roomPasswordHashes[room.id];
    broadcastStateSync();
    res.json({ ok: true, archived: true, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/clear', requireAuth, (req: AuthedRequest, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const me = req.authUser!;
    const canManage = me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id;
    if (!canManage) {
      res.status(403).json({
        error: 'مسح دردشة الغرفة لصاحبها أو المشرفين فقط',
        code: 'RBAC_FORBIDDEN',
      });
      return;
    }
    room.messages = [
      {
        id: `clr-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text: 'قام مالك الغرفة بمسح رسالة دردشة الغرفة',
        type: 'system',
        timestamp: 'الآن',
      },
    ];
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/store/purchase', requireAuth, (req: AuthedRequest, res) => {
    handleIdempotent(req, res, () => {
      const me0 = req.authUser!;
      const isOwner0 = me0.id === PRIMARY_ADMIN_ID || me0.role === 'OWNER' || Boolean(me0.isAdmin);
      if (!isOwner0) {
        return { status: 402, body: { error: 'الشراء يتم فقط عبر Google Play Billing بعد التحقق من الإيصال في السيرفر', code: 'PLAY_BILLING_REQUIRED' } };
      }
      const gold = Math.max(0, Math.floor(Number(req.body?.gold) || 0));
      const bonusGold = Math.max(0, Math.floor(Number(req.body?.bonusGold) || 0));
      const diamonds = Math.max(0, Math.floor(Number(req.body?.diamonds) || 0));
      const entryItem = req.body?.entryItem ? String(req.body.entryItem) : undefined;
      const titleGrant = req.body?.titleGrant ? String(req.body.titleGrant) : undefined;

      const me = req.authUser!;
      me.gold += gold + bonusGold;
      me.diamonds += diamonds;
      if (entryItem && !me.ownedEntries.includes(entryItem)) {
        me.ownedEntries.push(entryItem);
      }
      if (entryItem) me.activeEntry = entryItem;
      if (titleGrant) me.title = titleGrant;

      broadcastStateSync();
      return { status: 200, body: { ok: true, state: clientStateForRequest(req) } };
    });
  });

  app.post('/api/tasks/:id/progress', requireAuth, (req: AuthedRequest, res) => {
    const task = serverState.tasks.find((t) => t.id === req.params.id);
    const me = req.authUser!;
    if (!task) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }
    // Only the caller’s own daily progress. task-3 (play a game) can only be
    // completed by server-side game/bet/card events, never by this endpoint.
    if (task.id === 'task-1') {
      markUserTaskProgress(serverState, me.id, task.id, task.target);
    } else if (task.id === 'task-2') {
      markUserTaskProgress(serverState, me.id, task.id);
    } else {
      res.status(400).json({ error: 'هذه المهمة تُكملها أحداث اللعب على الخادم فقط' });
      return;
    }
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/tasks/:id/claim', requireAuth, (req: AuthedRequest, res) => {
    if (!freeRewardsEnabled(serverState)) {
      res.status(403).json({ error: FREE_REWARDS_OFF_MSG, code: 'FREE_REWARDS_OFF' });
      return;
    }
    const task = serverState.tasks.find((t) => t.id === req.params.id);
    const me = req.authUser!;
    if (!task) {
      res.status(404).json({ error: 'المهمة غير موجودة' });
      return;
    }
    const effective = taskForUser(serverState, me.id, task);
    if (effective.claimed || effective.progress < task.target) {
      res.status(400).json({ error: 'المهمة غير جاهزة أو استُلمت بالفعل' });
      return;
    }
    const all = ensureUserTaskState(serverState);
    const today = todayUtcKey();
    all[me.id] = { ...(all[me.id] || {}), [task.id]: { date: today, progress: task.target, claimed: true } };
    me.gold += task.rewardGold;
    me.diamonds += task.rewardDiamonds;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/streak/claim', requireAuth, (req: AuthedRequest, res) => {
    if (!freeRewardsEnabled(serverState)) {
      res.status(403).json({ error: FREE_REWARDS_OFF_MSG, code: 'FREE_REWARDS_OFF' });
      return;
    }
    const today = todayUtcKey();
    const me = req.authUser!;
    const rec = ensureUserStreakRecord(serverState, me.id);
    if (rec.lastCheckInDate === today) {
      res.status(400).json({ error: 'استلمت مكافأة اليوم بالفعل' });
      return;
    }
    const nextDay = rec.streakDay >= 7 ? 1 : rec.streakDay + 1;
    const goldRewards = [500_000, 1_000_000, 2_000_000, 4_000_000, 7_500_000, 12_000_000, 25_000_000];
    const diamondRewards = [15, 25, 40, 65, 100, 150, 300];
    rec.streakDay = nextDay;
    rec.lastCheckInDate = today;
    me.gold += goldRewards[nextDay - 1] || 500_000;
    me.diamonds += diamondRewards[nextDay - 1] || 15;
    applyServerXpGain(me, nextDay * 40);
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/user/follow', requireAuth, (req: AuthedRequest, res) => {
    const targetUserId = String(req.body?.targetUserId || '');
    const following = Boolean(req.body?.following);
    const me = req.authUser!;
    const target = serverState.users.find((u) => u.id === targetUserId);
    if (!target || target.id === me.id) {
      res.status(400).json({ error: 'لا يمكن متابعة هذا المستخدم' });
      return;
    }
    const delta = following ? 1 : -1;
    target.followers = Math.max(0, (target.followers || 0) + delta);
    me.following = Math.max(0, (me.following || 0) + delta);
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/user/entry', requireAuth, (req: AuthedRequest, res) => {
    const entry = String(req.body?.entry || '').trim();
    if (!entry) {
      res.status(400).json({ error: 'اسم الدخول مطلوب' });
      return;
    }
    const me = req.authUser!;
    if (!me.ownedEntries.includes(entry)) {
      me.ownedEntries.push(entry);
    }
    me.activeEntry = entry;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  const ARISTOCRAT_PRICES: Record<string, number> = {
    'فارس المنصة': 25_000_000,
    'دوق الشحن': 100_000_000,
    'أمير الخليج': 250_000_000,
    'إمبراطور المنصة': 500_000_000,
  };
  app.post('/api/user/aristocrat', requireAuth, (req: AuthedRequest, res) => {
    const tierName = String(req.body?.tierName || '').trim();
    // Price comes from the server table only; any client-sent cost is ignored.
    const costGold = ARISTOCRAT_PRICES[tierName];
    const me = req.authUser!;
    if (!costGold || me.gold < costGold) {
      res.status(400).json({ error: 'مستوى غير صحيح أو عملاتك غير كافية' });
      return;
    }
    me.gold -= costGold;
    me.aristocratTier = tierName;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.get('/api/svip/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ ok: true, svip: svipView(req.authUser!) });
  });

  app.post('/api/svip/daily-claim', requireAuth, (req: AuthedRequest, res) => {
    if (!freeRewardsEnabled(serverState)) {
      res.status(403).json({ error: FREE_REWARDS_OFF_MSG, code: 'FREE_REWARDS_OFF' });
      return;
    }
    const me = req.authUser!;
    const today = riyadhDayKey();
    const decision = svipDailyClaimDecision(me, today);
    if (!decision.ok) {
      res.status(decision.status).json({ error: decision.error });
      return;
    }
    me.svipDailyClaimedDay = today;
    adjustGoldWithLedger(me.id, decision.amountGold, `svip-daily:${decision.level}`, today);
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, amountGold: decision.amountGold, svip: svipView(me), state: clientStateForRequest(req) });
  });

  app.patch('/api/admin/economy-settings', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const settings = ensureEconomySettings(serverState);
    if (typeof req.body?.freeRewardsEnabled === 'boolean') {
      settings.freeRewardsEnabled = req.body.freeRewardsEnabled;
    }
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, economySettings: settings, state: clientStateForRequest(req) });
  });

  app.patch('/api/svip/settings', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const settings = ensureUserSettings(me);
    const patch = applySvipSettingsPatch(me, req.body, settings);
    if (!patch.ok) {
      res.status(patch.status).json({ error: patch.error });
      return;
    }
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, svip: svipView(me) });
  });

  // Legacy gold-bought SVIP is retired: levels now come from recorded recharge.
  app.post('/api/user/svip', requireAuth, (req: AuthedRequest, res) => {
    res.status(400).json({
      error: 'مستوى SVIP يُكتسب من الشحن الحقيقي المسجل (نقطة لكل دولار) — اشحن من المحفظة لرفع مستواك',
      svip: svipView(req.authUser!),
    });
  });

  // Friend Invite Links & Deep-Linking API
  app.get('/api/invites', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const invites = me.id === PRIMARY_ADMIN_ID
      ? serverState.invites
      : serverState.invites.filter((inv) => inv.inviterId === me.id);
    res.json({ ok: true, invites });
  });

  app.get('/api/invites/resolve/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const { referrer, invite } = findReferrerByCode(serverState, code);
    if (!referrer) {
      res.status(404).json({ ok: false, error: 'كود الدعوة غير موجود' });
      return;
    }
    res.json({
      ok: true,
      code: invite?.code || referrer.referralCode || code,
      inviterId: referrer.id,
      inviterName: referrer.name,
      inviterAvatar: referrer.avatar,
      roomId: invite?.roomId || null,
      roomTitle: invite?.roomTitle || null,
      welcomeGold: freeRewardsEnabled(serverState) ? 500_000 : 0,
      referrerRewardGold: freeRewardsEnabled(serverState) ? invite?.rewardGold || 1_000_000 : 0,
    });
  });

  app.post('/api/invites/create', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const roomId = req.body?.roomId ? String(req.body.roomId) : undefined;
    const room = roomId ? serverState.rooms.find((r) => r.id === roomId) : undefined;
    const code = `RC-${me.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const invite: InviteLinkRecord = {
      code,
      inviterId: me.id,
      inviterName: me.name,
      roomId: room?.id,
      roomTitle: room?.title,
      uses: 0,
      rewardGold: 1_000_000,
      createdAt: 'الآن',
    };
    serverState.invites = [invite, ...serverState.invites].slice(0, 80);
    broadcastStateSync();
    res.json({
      ok: true,
      invite,
      publicUrl: room
        ? `${PUBLIC_APP_URL}/?invite=${code}&room=${room.id}`
        : `${PUBLIC_APP_URL}/?invite=${code}`,
      nativeDeepLink: room
        ? `riyadhchat://invite/${code}?room=${room.id}`
        : `riyadhchat://invite/${code}`,
      state: clientStateForRequest(req),
    });
  });

  app.post('/api/invites/:code/redeem', requireAuth, (req: AuthedRequest, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const me = req.authUser!;
    const { referrer, invite } = findReferrerByCode(serverState, code);
    if (!referrer) {
      res.status(404).json({ error: 'رمز الدعوة غير موجود' });
      return;
    }
    if (referrer.id === me.id) {
      res.status(400).json({ error: 'لا يمكنك استخدام كود الدعوة الخاص بك' });
      return;
    }
    if (me.referredBy) {
      res.status(409).json({ error: 'تم ربط حسابك بكود إحالة مسبقاً' });
      return;
    }
    const result = applyReferralOnRegistration(serverState, me, code, freeRewardsEnabled(serverState));
    broadcastStateSync();
    res.json({
      ok: true,
      invite,
      referrerName: referrer.name,
      targetRoomId: result.targetRoomId || invite?.roomId || null,
      welcomeGold: result.welcomeGold,
      referrerRewardGold: result.referrerRewardGold,
      state: clientStateForRequest(req),
    });
  });

  app.post('/api/system/announcement', requireAuth, requireOwner, (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 500);
    if (!text) {
      res.status(400).json({ error: 'نص الإعلان مطلوب' });
      return;
    }
    serverState.globalAnnouncement = text;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/maintenance', requireAuth, requireOwner, (req, res) => {
    serverState.maintenanceMode = !serverState.maintenanceMode;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/ultra-night', requireAuth, requireOwner, (req, res) => {
    serverState.ultraNightMode = !serverState.ultraNightMode;
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/grant-all', requireAuth, requireOwner, (req, res) => {
    serverState.users.forEach((u) => {
      adjustGoldWithLedger(u.id, 1_000_000, 'owner-grant-all');
    });
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/treasury', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    adjustGoldWithLedger(req.authUser!.id, 50_000_000, 'owner-treasury');
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/boost-rooms', requireAuth, requireOwner, (req, res) => {
    serverState.rooms.forEach((r) => {
      r.heat += 10_000_000;
    });
    broadcastStateSync();
    serverState.rooms.forEach((r) => {
      recordRoomTelemetry(r.id, { interaction: 10, heatGames: 25 }, true);
    });
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/rooms/:id/boost', requireAuth, requireOwner, (req, res) => {
    const room = serverState.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const amount = Math.max(100_000, Number(req.body?.amount) || 1_000_000);
    room.heat += amount;
    broadcastStateSync();
    recordRoomTelemetry(room.id, { interaction: 12, heatGames: 30 }, true);
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/moderators', requireAuth, requireOwner, (req, res) => {
    const record: ModeratorRecord = {
      id: `mod-${Date.now().toString().slice(-5)}`,
      name: String(req.body?.name || '').trim().slice(0, 80),
      specialId: String(req.body?.specialId || '').trim().slice(0, 40),
      role: String(req.body?.role || 'مشرف غرف صوتية').slice(0, 60),
      whatsapp: String(req.body?.whatsapp || '').slice(0, 30),
      custodyGold: Math.max(0, Number(req.body?.custodyGold) || 0),
      status: 'active',
      createdAt: 'اليوم',
    };
    serverState.moderators = [record, ...serverState.moderators];
    broadcastStateSync();
    res.json({ ok: true, record, state: clientStateForRequest(req) });
  });

  app.post('/api/system/moderators/:id/toggle', requireAuth, requireOwner, (req, res) => {
    const mod = serverState.moderators.find((m) => m.id === req.params.id);
    if (!mod) {
      res.status(404).json({ error: 'المشرف غير موجود' });
      return;
    }
    mod.status = mod.status === 'active' ? 'suspended' : 'active';
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.delete('/api/system/moderators/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const safeCheck = assertSafeDeleteCondition({ targetId: req.params.id, entityType: 'المشرف' });
    if (!safeCheck.ok) {
      res.status(400).json({ error: safeCheck.error, code: 'UNSAFE_DELETE_BLOCKED' });
      return;
    }
    const targetMod = serverState.moderators.find((m) => m.id === req.params.id);
    if (!targetMod) {
      res.status(404).json({ error: 'المشرف غير موجود' });
      return;
    }
    governanceState.archivedModerators = [
      {
        archivedAt: new Date().toISOString(),
        archivedBy: req.authUser!.id,
        reason: 'أرشفة مشرف بدل الحذف النهائي',
        moderator: JSON.parse(JSON.stringify(targetMod)) as Record<string, unknown>,
      },
      ...governanceState.archivedModerators.filter(
        (e) => (e.moderator as { id?: string }).id !== targetMod.id
      ),
    ].slice(0, 50);

    serverState.moderators = serverState.moderators.filter((m) => m.id !== req.params.id);
    broadcastStateSync();
    res.json({ ok: true, archived: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/reports/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const report = serverState.reports.find((r) => r.id === req.params.id);
    // Slice 29: resolution decision in server/moderation.ts (verbatim).
    const decision = reportResolutionDecision(report, req.body?.status);
    if (!decision.ok) {
      res.status(decision.status).json({ error: decision.error });
      return;
    }
    report!.status = decision.status;
    recordModeratorAction(serverState, {
      actorId: req.authUser!.id, actorName: req.authUser!.name,
      action: decision.action,
      targetId: report!.targetId, targetName: report!.targetName,
      detail: report!.id,
    });
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/user/ban', requireAuth, requireOwner, (req, res) => {
    const userId = String(req.body?.userId || '');
    const target = serverState.users.find((u) => u.id === userId);
    // Slice 29: ban-toggle decision in server/moderation.ts (verbatim).
    const decision = ownerUserBanDecision(target);
    if (!decision.ok) {
      res.status(decision.status).json({ error: decision.error });
      return;
    }
    target!.isBanned = decision.nextIsBanned;
    if (target!.isBanned) {
      // Cut existing sessions/sockets immediately, not just future logins.
      revokeAllUserSessions(target!.id);
      schedulePersistDatabase();
    }
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/user/verify-agent', requireAuth, requireOwner, (req, res) => {
    const userId = String(req.body?.userId || '');
    const target = serverState.users.find((u) => u.id === userId);
    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    if (target.id === PRIMARY_ADMIN_ID) {
      target.isVerifiedAgent = true;
    } else {
      target.isVerifiedAgent = !target.isVerifiedAgent;
      target.role = target.isVerifiedAgent ? 'AGENCY_AGENT' : 'USER';
    }
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/user/adjust-gold', requireAuth, requireOwner, (req, res) => {
    const userId = String(req.body?.userId || '');
    const deltaGold = Number(req.body?.deltaGold) || 0;
    const deltaDiamonds = Number(req.body?.deltaDiamonds) || 0;
    const target = serverState.users.find((u) => u.id === userId);
    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    if (Math.abs(Math.floor(deltaGold)) > OWNER_GOLD_DELTA_CAP || Math.abs(Math.floor(deltaDiamonds)) > 10_000_000) {
      res.status(400).json({ error: 'المبلغ يتجاوز حد العملية الواحدة؛ قسّمه على عمليات أصغر' });
      return;
    }
    const appliedDelta = Math.max(-target.gold, Math.floor(deltaGold));
    if (appliedDelta !== 0) {
      adjustGoldWithLedger(target.id, appliedDelta, 'admin-adjust-gold');
    }
    target.diamonds = Math.max(0, target.diamonds + deltaDiamonds);
    ensureOverhaulState(serverState);
    serverState.adminAuditLog = [
      {
        id: `audit-${Date.now()}`,
        actorId: PRIMARY_ADMIN_ID,
        action: 'adjust-gold',
        targetId: target.id,
        detail: `gold ${appliedDelta}, diamonds ${deltaDiamonds}`,
        createdAt: Date.now(),
      },
      ...(serverState.adminAuditLog || []),
    ].slice(0, 500);
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  app.post('/api/system/reset', requireAuth, requireOwner, (req, res) => {
    const preservedOwnerCred = authCredentials.find((c) => c.userId === PRIMARY_ADMIN_ID);
    serverState = createDefaultState();
    roomPasswordHashes = {};
    authCredentials = buildDefaultCredentials(serverState.users);
    if (!ENV_PRIMARY_ADMIN_PASSWORD && preservedOwnerCred?.passwordHash && preservedOwnerCred?.passwordSalt) {
      const nextOwnerCred = authCredentials.find((c) => c.userId === PRIMARY_ADMIN_ID);
      if (nextOwnerCred) {
        nextOwnerCred.passwordHash = preservedOwnerCred.passwordHash;
        nextOwnerCred.passwordSalt = preservedOwnerCred.passwordSalt;
      }
    }
    nextUserNumericId = 1001;
    idempotencyCache.clear();
    persistedGamesSnapshot = null;
    schedulePersistDatabase();
    broadcastStateSync();
    res.json({ ok: true, state: clientStateForRequest(req) });
  });

  // ============================================================================
  // INDEXED & PAGINATED DATA ENDPOINTS (O(1) INDEXES + PAGE-BY-PAGE QUERIES)
  // ============================================================================
  app.get('/api/rooms', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const q = String(req.query.q || '').slice(0, 100);
    const category = String(req.query.category || '').trim().slice(0, 60);
    const filtered = serverState.rooms.filter((r) => {
      if (category && category !== 'الكل'
        && normalizeSearchText(r.category) !== normalizeSearchText(category)) return false;
      // Slice 21: same Arabic-normalized search as the client feed.
      return matchesSearch(q, [r.title, r.id, r.ownerName, r.ownerId, r.description, r.country, r.category]);
    });
    const paginated = paginateItems(
      filtered.map((r) => sanitizeRoomForClient(r, resolveOptionalViewerId(req))),
      req.query.page,
      req.query.limit
    );
    res.json({ ok: true, ...paginated });
  });

  app.get('/api/rooms/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const room = stateIndexManager.roomsById.get(req.params.id);
    if (!room) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    const access = checkRoomAccess(room, req.authUser!);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error, code: access.code });
      return;
    }
    const ordered = [...room.messages].reverse();
    const paginated = paginateItems(ordered, req.query.page, req.query.limit || 25);
    res.json({ ok: true, roomId: room.id, ...paginated });
  });

  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const viewerId = req.authUser!.id;
    const q = String(req.query.q || '').slice(0, 100);
    const filtered = serverState.users.filter((u) => matchesSearch(q, [u.name, u.id, u.country]));
    const paginated = paginateItems(
      filtered.map((u) => sanitizeUserForClient(u, viewerId)),
      req.query.page,
      req.query.limit
    );
    res.json({ ok: true, ...paginated });
  });

  app.get('/api/transfers', requireAuth, requireApprovedAgent, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const paginated = paginateItems(serverState.transfers, req.query.page, req.query.limit);
    res.json({ ok: true, ...paginated });
  });

  // ============================================================================
  // OWNER (ID: 900) DATA PROTECTION, MIGRATIONS, MONITORING & STRESS TEST OPS
  // ============================================================================
  const uptimeMonitor = new UptimeHealthMonitor(() => ({
    wsClients: wss.clients.size,
    activeRequests: trafficSurgeProtector.getStats().activeRequests,
    ownerIntact: Boolean(stateIndexManager.usersById.get(PRIMARY_ADMIN_ID)),
    alertWebhookUrl: governanceState.alertWebhookUrl,
  }));
  uptimeMonitor.start();

  // Slice 26: optional automatic offsite push of the daily backup.
  // Disabled by default: requires a public HTTPS webhook URL (governance
  // or BACKUP_WEBHOOK_URL) AND BACKUP_WEBHOOK_SECRET for HMAC signing.
  // A daily backup already delivered is not pushed again; failures are
  // recorded honestly and retried on the next scheduler tick.
  let offsitePushInFlight = false;
  const recordOffsitePush = (
    backupId: string,
    pushed: { ok: boolean; attempts: number; error?: string }
  ) => {
    governanceState.lastOffsitePushBackupId = backupId;
    governanceState.lastOffsitePushOk = pushed.ok;
    governanceState.lastOffsitePushAttempts = pushed.attempts;
    governanceState.lastOffsitePushError = pushed.ok ? null : pushed.error || 'فشل الدفع الخارجي';
    governanceState.lastOffsitePushAttemptAt = new Date().toISOString();
    if (pushed.ok) governanceState.lastOffsitePushAt = governanceState.lastOffsitePushAttemptAt;
    schedulePersistDatabase();
  };
  const maybeAutoPushDailyBackup = async (dailyId: string) => {
    if (offsitePushInFlight) return;
    const config = resolveBackupPushConfig({
      url: governanceState.backupWebhookUrl,
      secret: process.env.BACKUP_WEBHOOK_SECRET,
    });
    if (!config.enabled) return;
    if (governanceState.lastOffsitePushOk && governanceState.lastOffsitePushBackupId === dailyId) return;
    offsitePushInFlight = true;
    try {
      const pushed = await dataProtectionManager.pushToOffsiteWebhook(config.url, dailyId, {
        secret: config.secret,
      });
      recordOffsitePush(dailyId, pushed);
      if (!pushed.ok) {
        console.error(`[BackupPush] automatic push failed after ${pushed.attempts} attempt(s): ${pushed.error}`);
      }
    } catch (err) {
      console.error('[BackupPush] automatic push error:', err);
    } finally {
      offsitePushInFlight = false;
    }
  };

  // Automated daily encrypted backup (30-day retention) + periodic restore drill scheduler
  const ensureDailyBackupAndMonthlyDrill = () => {
    try {
      const daily = dataProtectionManager.ensureDailyBackup(buildCurrentBackupPayload());
      const lastDrillTs = governanceState.lastRestoreDrill
        ? Date.parse(governanceState.lastRestoreDrill.ranAt)
        : 0;
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      if (!lastDrillTs || Number.isNaN(lastDrillTs) || Date.now() - lastDrillTs >= thirtyDaysMs) {
        governanceState.lastRestoreDrill = dataProtectionManager.runRestoreDrill(daily.id);
        schedulePersistDatabase();
      }
      void maybeAutoPushDailyBackup(daily.id);
    } catch (err) {
      console.error('[DataProtection] Scheduled backup/drill error:', err);
    }
  };
  ensureDailyBackupAndMonthlyDrill();
  const dailyBackupInterval = setInterval(ensureDailyBackupAndMonthlyDrill, 6 * 60 * 60 * 1000);
  dailyBackupInterval.unref();

  // Slice 27: operational metrics for the owner card. Aggregates
  // since process start only; no user data of any kind.
  app.get('/api/ops/metrics', requireAuth, requireOwner, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      metrics: operationalMetrics.snapshot({
        wsClients: wss.clients.size,
        rooms: summarizeRooms(serverState.rooms, wsVoiceWatchRoomIds.values()),
      }),
      alerts: { ...opsAlertEvaluator.snapshot(), push: opsAlertPush.snapshot() },
    });
  });

  app.get('/api/ops/overview', requireAuth, requireOwner, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const backups = dataProtectionManager.listBackups();
    const migrations = DATABASE_MIGRATIONS.map((m) => {
      const applied = governanceState.appliedMigrations.find((a) => a.id === m.id) || null;
      const lastDryRun = governanceState.lastDryRuns[m.id] || null;
      return {
        id: m.id,
        filename: m.filename,
        titleAr: m.titleAr,
        descriptionAr: m.descriptionAr,
        createdAt: m.createdAt,
        applied,
        lastDryRun,
      };
    });
    res.json({
      ok: true,
      retentionDays: DAILY_BACKUP_RETENTION_DAYS,
      dbEncryptedAtRest: Boolean(DB_ENCRYPTION_KEY),
      readOnlyAutomationMode: governanceState.readOnlyAutomationMode,
      alertWebhookConfigured: Boolean(governanceState.alertWebhookUrl),
      backupWebhookConfigured: Boolean(governanceState.backupWebhookUrl),
      backupPushAutoEnabled: resolveBackupPushConfig({
        url: governanceState.backupWebhookUrl,
        secret: process.env.BACKUP_WEBHOOK_SECRET,
      }).enabled,
      lastOffsitePushAt: governanceState.lastOffsitePushAt,
      lastOffsitePushBackupId: governanceState.lastOffsitePushBackupId ?? null,
      lastOffsitePushOk: governanceState.lastOffsitePushOk ?? null,
      lastOffsitePushAttempts: governanceState.lastOffsitePushAttempts ?? null,
      lastOffsitePushError: governanceState.lastOffsitePushError ?? null,
      lastOffsitePushAttemptAt: governanceState.lastOffsitePushAttemptAt ?? null,
      backups,
      lastRestoreDrill: governanceState.lastRestoreDrill,
      migrations,
      archivedRooms: governanceState.archivedRooms.map((e) => ({
        archivedAt: e.archivedAt,
        archivedBy: e.archivedBy,
        reason: e.reason,
        roomId: String((e.room as { id?: string }).id || ''),
        roomTitle: String((e.room as { title?: string }).title || 'غرفة مؤرشفة'),
        ownerName: String((e.room as { ownerName?: string }).ownerName || ''),
      })),
      archivedModerators: governanceState.archivedModerators.map((e) => ({
        archivedAt: e.archivedAt,
        archivedBy: e.archivedBy,
        reason: e.reason,
        moderatorId: String((e.moderator as { id?: string }).id || ''),
        name: String((e.moderator as { name?: string }).name || ''),
        role: String((e.moderator as { role?: string }).role || ''),
      })),
      monitor: uptimeMonitor.getOverview(),
      traffic: trafficSurgeProtector.getStats(),
      indexes: stateIndexManager.getStats(),
      writePool: writeBatchPool.getStats(),
      lastStressTest: lastStressTestReport,
    });
  });

  app.post('/api/ops/backups/create', requireAuth, requireOwner, (req, res) => {
    const reason = String(req.body?.reason || 'manual-owner-backup').slice(0, 40);
    const kind = req.body?.kind === 'daily' ? 'daily' : 'manual';
    writeBatchPool.flushNow();
    const meta = dataProtectionManager.createSnapshot({
      kind,
      reason,
      payloadObject: buildCurrentBackupPayload(),
    });
    res.json({ ok: true, backup: meta, backups: dataProtectionManager.listBackups() });
  });

  app.get('/api/ops/backups/export', requireAuth, requireOwner, (req, res) => {
    const requestedId = String(req.query.backupId || '').trim();
    const backups = dataProtectionManager.listBackups();
    let targetId = requestedId || backups[0]?.id;
    if (!targetId) {
      const created = dataProtectionManager.createSnapshot({
        kind: 'manual',
        reason: 'offsite-export',
        payloadObject: buildCurrentBackupPayload(),
      });
      targetId = created.id;
    }
    const found = dataProtectionManager.readBackupRawEnvelope(targetId);
    if (!found) {
      res.status(404).json({ error: 'النسخة الاحتياطية المطلوبة غير موجودة' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${found.meta.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(found.rawEnvelope);
  });

  app.post('/api/ops/backups/offsite-push', requireAuth, requireOwner, async (req, res) => {
    const targetUrl = String(req.body?.webhookUrl || governanceState.backupWebhookUrl || '').trim();
    const backups = dataProtectionManager.listBackups();
    const backupId = String(req.body?.backupId || backups[0]?.id || '').trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'يرجى ضبط رابط Webhook خارجي (HTTPS) أولاً للنسخ خارج السيرفر' });
      return;
    }
    if (!backupId) {
      res.status(400).json({ error: 'لا توجد نسخة احتياطية لإرسالها' });
      return;
    }
    // Signing secret comes from the environment only, never the request.
    const pushed = await dataProtectionManager.pushToOffsiteWebhook(targetUrl, backupId, {
      secret: process.env.BACKUP_WEBHOOK_SECRET,
    });
    recordOffsitePush(backupId, pushed);
    if (!pushed.ok) {
      res.status(400).json({ error: pushed.error, attempts: pushed.attempts });
      return;
    }
    res.json({
      ok: true,
      pushedAt: governanceState.lastOffsitePushAt,
      backupId,
      attempts: pushed.attempts,
    });
  });

  app.post('/api/ops/backups/restore-drill', requireAuth, requireOwner, (req, res) => {
    const backupId = typeof req.body?.backupId === 'string' ? req.body.backupId.trim() : undefined;
    const drill = dataProtectionManager.runRestoreDrill(backupId);
    governanceState.lastRestoreDrill = drill;
    schedulePersistDatabase();
    res.json({ ok: true, drill });
  });

  app.post('/api/ops/backups/rollback', requireAuth, requireOwner, (req, res) => {
    if (req.body?.ownerConfirmed !== true) {
      res.status(400).json({
        error: 'مطلوب تأكيد صريح من المالك (ownerConfirmed: true) قبل تنفيذ الاسترجاع',
        code: 'OWNER_CONFIRMATION_REQUIRED',
      });
      return;
    }
    const backups = dataProtectionManager.listBackups();
    const targetId = String(req.body?.backupId || backups[0]?.id || '').trim();
    if (!targetId) {
      res.status(404).json({ error: 'لا توجد لقطة احتياطية صالحة للاسترجاع' });
      return;
    }

    // Always capture a safety pre-rollback PITR snapshot first
    dataProtectionManager.createSnapshot({
      kind: 'pitr',
      reason: 'pre-rollback-safety',
      payloadObject: buildCurrentBackupPayload(),
    });

    const loaded = dataProtectionManager.loadAndVerifyBackup(targetId);
    if (!loaded.ok || !loaded.payload) {
      res.status(400).json({ error: loaded.error || 'فشل التحقق من سلامة النسخة المختارة' });
      return;
    }

    const restored = loaded.payload as Partial<PersistedDbPayload>;
    if (!restored.state || !Array.isArray(restored.state.users)) {
      res.status(400).json({ error: 'بنية النسخة الاحتياطية غير مكتملة' });
      return;
    }

    // Shared applier: same migrations/sanitisation as boot load, plus
    // governance/notifications (legacy games data stays opaque).
    if (!applyParsedDatabasePayload(restored, false)) {
      res.status(400).json({ error: 'بنية النسخة الاحتياطية غير مكتملة' });
      return;
    }
    writeBatchPool.flushNow();
    broadcastStateSync();
    res.json({ ok: true, restoredBackupId: targetId, state: clientStateForRequest(req) });
  });

  app.post('/api/ops/migrations/dry-run', requireAuth, requireOwner, (req, res) => {
    const migrationId = String(req.body?.migrationId || '').trim();
    const result = dryRunMigrationOnCopy(
      serverState as unknown as Record<string, unknown>,
      migrationId
    );
    governanceState.lastDryRuns[migrationId] = result;
    schedulePersistDatabase();
    res.json({ ok: result.passed, result });
  });

  app.post('/api/ops/migrations/apply', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const migrationId = String(req.body?.migrationId || '').trim();
    if (req.body?.ownerConfirmed !== true) {
      res.status(400).json({
        error: 'مطلوب موافقة وتأكيد المالك قبل تنفيذ الترحيل داخل المعاملة الذرية',
        code: 'OWNER_CONFIRMATION_REQUIRED',
      });
      return;
    }

    const outcome = applyMigrationTransactionally({
      liveState: serverState as unknown as Record<string, unknown>,
      migrationId,
      appliedBy: req.authUser!.id,
      alreadyApplied: governanceState.appliedMigrations,
      createPreSnapshot: (reason) => {
        try {
          const snap = dataProtectionManager.createSnapshot({
            kind: 'pitr',
            reason,
            payloadObject: buildCurrentBackupPayload(),
          });
          return snap.id;
        } catch {
          return undefined;
        }
      },
      commitState: (nextState) => {
        serverState = nextState as unknown as ServerAppState;
        stateIndexManager.rebuild(serverState);
        writeBatchPool.flushNow();
      },
    });

    if (!outcome.ok || !outcome.record) {
      res.status(400).json({ error: outcome.error || 'فشل تطبيق الترحيل وتم التراجع التلقائي' });
      return;
    }

    governanceState.appliedMigrations = [outcome.record, ...governanceState.appliedMigrations];
    writeBatchPool.flushNow();
    broadcastStateSync();
    res.json({ ok: true, record: outcome.record, state: clientStateForRequest(req) });
  });

  app.post('/api/ops/archive/restore-room/:id', requireAuth, requireOwner, (req, res) => {
    const roomId = String(req.params.id || '').trim();
    const entry = governanceState.archivedRooms.find(
      (e) => (e.room as { id?: string }).id === roomId
    );
    if (!entry) {
      res.status(404).json({ error: 'الغرفة غير موجودة في الأرشيف' });
      return;
    }
    const restoredRoom = entry.room as unknown as VoiceRoom;
    if (!serverState.rooms.some((r) => r.id === restoredRoom.id)) {
      serverState.rooms = [restoredRoom, ...serverState.rooms];
    }
    governanceState.archivedRooms = governanceState.archivedRooms.filter(
      (e) => (e.room as { id?: string }).id !== roomId
    );
    broadcastStateSync();
    res.json({ ok: true, room: restoredRoom, state: clientStateForRequest(req) });
  });

  app.post('/api/ops/archive/restore-moderator/:id', requireAuth, requireOwner, (req, res) => {
    const modId = String(req.params.id || '').trim();
    const entry = governanceState.archivedModerators.find(
      (e) => (e.moderator as { id?: string }).id === modId
    );
    if (!entry) {
      res.status(404).json({ error: 'المشرف غير موجود في الأرشيف' });
      return;
    }
    const restoredMod = entry.moderator as unknown as ModeratorRecord;
    if (!serverState.moderators.some((m) => m.id === restoredMod.id)) {
      serverState.moderators = [restoredMod, ...serverState.moderators];
    }
    governanceState.archivedModerators = governanceState.archivedModerators.filter(
      (e) => (e.moderator as { id?: string }).id !== modId
    );
    broadcastStateSync();
    res.json({ ok: true, moderator: restoredMod, state: clientStateForRequest(req) });
  });

  app.post('/api/ops/governance', requireAuth, requireOwner, (req, res) => {
    if (typeof req.body?.readOnlyAutomationMode === 'boolean') {
      governanceState.readOnlyAutomationMode = req.body.readOnlyAutomationMode;
    }
    if (typeof req.body?.alertWebhookUrl === 'string') {
      const check = validateSafeWebhookUrl(req.body.alertWebhookUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      governanceState.alertWebhookUrl = check.normalized;
    }
    if (typeof req.body?.backupWebhookUrl === 'string') {
      const check = validateSafeWebhookUrl(req.body.backupWebhookUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      governanceState.backupWebhookUrl = check.normalized;
    }
    schedulePersistDatabase();
    res.json({
      ok: true,
      readOnlyAutomationMode: governanceState.readOnlyAutomationMode,
      alertWebhookConfigured: Boolean(governanceState.alertWebhookUrl),
      backupWebhookConfigured: Boolean(governanceState.backupWebhookUrl),
    });
  });

  app.post('/api/ops/monitor/check-now', requireAuth, requireOwner, async (_req, res) => {
    const latest = await uptimeMonitor.runProbeNow();
    res.json({ ok: true, latest, monitor: uptimeMonitor.getOverview() });
  });

  app.post('/api/ops/stress-test', requireAuth, requireOwner, async (_req, res) => {
    const report = await runProgressiveStressTest(PORT);
    lastStressTestReport = report;
    res.json({ ok: true, report });
  });

  // Vite dev middleware or static dist serving
  // Slice 11: unknown API paths are JSON 404 (never the SPA shell), and
  // every thrown/parse error leaves as Arabic JSON via jsonErrorHandler.
  app.use('/api', apiNotFound);
  app.use(jsonErrorHandler);

  if (!isProd) {
    // Dev-mode self-healing guards for browsers with cached pre-fix HTML or stale dev-sw.js
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.send('export default function registerDevSW() {}\n');
    });

    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      res.send(
        [
          "self.addEventListener('install', () => { self.skipWaiting(); });",
          "self.addEventListener('activate', (event) => {",
          '  event.waitUntil((async () => {',
          '    try {',
          '      const keys = await caches.keys();',
          '      await Promise.all(keys.map((k) => caches.delete(k)));',
          '    } catch {}',
          '    try {',
          '      await self.registration.unregister();',
          '    } catch {}',
          '  })());',
          '});',
        ].join('\n')
      );
    });

    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.json({
        id: '/',
        name: 'مرح | Marah — غرف صوتية وألعاب وهدايا',
        short_name: 'مرح',
        description:
          'غرف صوتية ترفيهية مباشرة، ألعاب اجتماعية جماعية، هدايا وفعاليات وشحن عملات مدفوع.',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#09071A',
        background_color: '#09071A',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        prefer_related_applications: false,
        categories: ['entertainment', 'social', 'games'],
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
    });

    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: { server, path: '/__vite_hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (/\.(png|jpe?g|webp|svg|ico|woff2?|ttf)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
          }
          if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      // Missing static assets must 404 literally, not fall back to the SPA shell.
      const reqPath = req.path.toLowerCase();
      if (reqPath === '/assets' || reqPath.startsWith('/assets/')) {
        res.status(404).type('text').send('Not Found');
        return;
      }
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application build not found. Run npm run build first.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(indexHtmlPath);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Riyadh Chat server running on http://0.0.0.0:${PORT} (VERSION=${SERVER_BUILD_VERSION})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Riyadh Chat server:', err);
  process.exit(1);
});
