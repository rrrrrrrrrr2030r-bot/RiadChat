export type MainTab =
  | 'rooms'
  | 'games'
  | 'square'
  | 'messages'
  | 'me'
  | 'wallet'
  | 'agencies'
  | 'agency-dashboard'
  | 'store'
  | 'system';

export type UserRole = 'OWNER' | 'AGENCY_AGENT' | 'HOST' | 'SUPERVISOR' | 'USER';


export interface UserAccount {
  id: string;
  name: string;
  avatar: string;
  role: UserRole;
  level: number;
  xp: number;
  svip: number;
  aristocratTier: string | null;
  title: string;
  country: string;
  flag: string;
  gold: number;
  diamonds: number;
  charisma?: number;
  giftedGold?: number;
  following: number;
  followers: number;
  visitors: number;
  isVerifiedAgent?: boolean;
  isAdmin?: boolean;
  isBanned?: boolean;
  ownedEntries: string[];
  activeEntry?: string;
  email?: string;
  phone?: string;
  authProvider?: 'email' | 'google' | 'facebook' | 'phone' | 'supabase';
  referralCode?: string;
  referredBy?: string;
  referralCount?: number;
  referralRewardsGold?: number;
  createdAt?: string;
  /** ISO timestamp when the user accepted the community guidelines (first login). */
  guidelinesAcceptedAt?: string;
  /** SVIP points from recorded real recharge (1 point per $1). */
  svipPoints?: number;
  /** SVIP validity expiry (epoch ms); level settles to 0 after expiry. */
  svipExpiresAt?: number;
  /** Riyadh day key of last SVIP daily gift claim. */
  svipDailyClaimedDay?: string;
  /** Per-user account settings, enforced/persisted server-side. */
  settings?: UserSettings;
}

export interface UserSettings {
  notificationsEnabled: boolean;
  hideGifts: boolean;
  blockedUserIds: string[];
  /** SVIP do-not-disturb (level-gated server-side). */
  doNotDisturb?: boolean;
  /** SVIP anti-tracking: hide from public rankings/visitor counts. */
  antiTrack?: boolean;
}

export interface SvipPrivilege {
  id: string;
  label: string;
  icon: string;
  minLevel: number;
}

export interface SvipLevelInfo {
  level: number;
  pointsRequired: number;
  dailyGiftGold: number;
}

export interface RechargePackage {
  id: string;
  gold: number;
  usd: number;
  bonusGold?: number;
  active?: boolean;
}

export interface RechargeAgent {
  id: string;
  name: string;
  country: string;
  contact: string;
  note?: string;
  active?: boolean;
}

/** Owner-configured wallet/recharge data shown to users (no payment processing). */
export interface RechargeSettings {
  /** Gold received per 1 diamond exchanged. */
  diamondExchangeRate: number;
  packages: RechargePackage[];
  agents: RechargeAgent[];
  rechargeUrl: string;
}

/** Paid-recharge economy gate. Free coin faucets are off unless owner enables. */
export interface EconomySettings {
  freeRewardsEnabled: boolean;
}

export interface Top3Winner {
  id: string;
  name: string;
  avatar: string;
  wonGold: number;
  rank: 1 | 2 | 3;
}

export interface MicSeat {
  seatNumber: number;
  userId: string | null;
  userName: string | null;
  avatar: string | null;
  isMuted: boolean;
  isSpeaking: boolean;
  isLocked: boolean;
  /** Set when a room manager force-mutes this seat; the seated user cannot unmute until a manager clears it. */
  forceMuted?: boolean;
}

export interface RoomMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderLevel: number;
  text: string;
  type: 'chat' | 'gift' | 'system' | 'achievement';
  timestamp: string;
}

export type RoomThemeId = 'ocean-stars' | 'sea-beach' | 'cosmic-purple' | 'ramadan-green' | 'royal-gold';
export type VisitorChatRequirement = 'all' | 'disallowed' | 'lv5' | 'lv10';

export interface VoiceRoom {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  ownerAvatar: string;
  coverImage?: string;
  /** Full-screen room background (owner-uploaded image or https URL). */
  backgroundImage?: string;
  country: string;
  flag: string;
  category: 'الكل' | 'وكالات' | 'ترفيه' | 'طرب' | 'مسابقات' | 'دردشة';
  description: string;
  welcomeMessage?: string;
  themeId?: RoomThemeId;
  useThemeFilter?: boolean;
  password?: string;
  hasPassword?: boolean;
  diceCount?: number;
  membershipCount?: number;
  membersOnlyEntry?: boolean;
  allowVisitorsOnMic?: boolean;
  sendEmojiToChat?: boolean;
  autoSleepEnabled?: boolean;
  visitorChatRequirement?: VisitorChatRequirement;
  bannedUserIds?: string[];
  kickedUserIds?: string[];
  heat: number;
  listeners: number;
  totalMics: number;
  wealthBadge?: string;
  isLocked?: boolean;
  isPinned?: boolean;
  isLive?: boolean;
  liveTitle?: string;
  liveStartedAt?: number;
  /** Scheduled entertainment night (Samar-parity, Marah identity). */
  scheduledNight?: { title: string; startsAt: number; createdBy: string; reminderSentAt?: number; startedSentAt?: number } | null;
  /** Room gift goal: progress from real gifts only, celebration once. */
  giftGoal?: { targetGold: number; progressGold: number; createdBy: string; createdAt: number; celebratedAt?: number } | null;
  /** Song requests with voting inside the room music sheet. */
  songRequests?: Array<{
    id: string;
    title: string;
    requestedBy: string;
    requestedByName: string;
    votes: string[];
    createdAt: number;
    played?: boolean;
  }>;
  followersCount?: number;
  jetCount?: number;
  createdAt?: number;
  seats: MicSeat[];
  messages: RoomMessage[];
}

export interface AgencyTransfer {
  id: string;
  recipientId: string;
  recipientName: string;
  baseGold: number;
  bonusGold: number;
  totalGold: number;
  agentName: string;
  timestamp: string;
}

export interface ModeratorRecord {
  id: string;
  specialId: string;
  name: string;
  role: string;
  whatsapp: string;
  custodyGold: number;
  status: 'active' | 'suspended';
  createdAt: string;
}

export type ReportCategory = 'abuse' | 'spam' | 'fraud' | 'inappropriate' | 'other';

export interface ReportRecord {
  id: string;
  reporterName: string;
  targetId: string;
  targetName: string;
  reason: string;
  roomTitle: string;
  status: 'pending' | 'resolved' | 'dismissed';
  timestamp: string;
  /** Slice 10 moderation; optional so persisted legacy reports still load. */
  category?: ReportCategory;
  severity?: number;
  reporterId?: string;
  roomId?: string;
  createdAt?: number;
}

export interface ModeratorActionEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  targetId?: string;
  targetName?: string;
  roomId?: string;
  roomTitle?: string;
  detail?: string;
  createdAt: number;
}

export interface ModerationSettings {
  wordFilterEnabled: boolean;
  /** Owner-managed extra blocked words (slice 13), whole-token matching. */
  customBlockedWords?: string[];
}

export interface DailyTask {
  id: string;
  title: string;
  description: string;
  rewardGold: number;
  rewardDiamonds: number;
  progress: number;
  target: number;
  claimed: boolean;
}

export interface StorePackage {
  id: string;
  name: string;
  badgeText?: string;
  gold: number;
  bonusGold: number;
  diamonds: number;
  priceUsd: number;
  perks: string[];
  accentTheme: 'amber' | 'purple' | 'crimson' | 'emerald';
  entryItem?: string;
  titleGrant?: string;
}

export type GiftCategory = 'هدية' | 'النشاط' | 'العشاق' | 'مكافأة' | 'SVIP' | 'بلد';

export interface GiftItem {
  id: string;
  name: string;
  costGold: number;
  heatGain: number;
  icon: string;
  isGrand?: boolean;
  category?: GiftCategory;
  badge?: '3D' | 'magic';
  active?: boolean;
}

export interface ActiveGiftAnimation {
  id: string;
  roomId: string;
  giftId: string;
  giftName: string;
  giftIcon: string;
  senderName: string;
  recipientId: string;
  recipientName: string;
  recipientAvatar: string;
  quantity: number;
  costGold: number;
  isGrand?: boolean;
}

export interface AgencyHostRecord {
  id: string;
  userId: string;
  name: string;
  avatar: string;
  roomId: string;
  roomTitle: string;
  hoursLive: number;
  giftsReceivedGold: number;
  diamondsEarned: number;
  targetGold: number;
  commissionRate: number;
  pendingCommissionGold: number;
  status: 'on-mic' | 'online' | 'offline';
}

export interface CommissionDistribution {
  id: string;
  timestamp: string;
  totalPoolGold: number;
  hostsCount: number;
  agencyShareGold: number;
  hostsShareGold: number;
  mode: 'auto' | 'manual';
  note: string;
}

export interface InviteLinkRecord {
  code: string;
  inviterId: string;
  inviterName: string;
  roomId?: string;
  roomTitle?: string;
  uses: number;
  rewardGold: number;
  createdAt: string;
}

export interface AgencyApplicationRequest {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  agencyTitle: string;
  contactNote?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface RoomTelemetryPoint {
  seq: number;
  timestamp: number;
  label: string;
  interaction: number;
  voiceOnline: number;
  heatGames: number;
  activeMics: number;
  speakingMics: number;
  listeners: number;
  messagesCount: number;
  giftsCount: number;
  roomHeat: number;
}

export type Agency2FAChannel = 'sms' | 'email';

export interface Agency2FAStatus {
  verified: boolean;
  expiresAt: number | null;
  remainingSec: number;
  channel: Agency2FAChannel | null;
  maskedEmail: string;
  maskedPhone: string;
  hasEmail: boolean;
  hasPhone: boolean;
  smsConfigured: boolean;
  emailConfigured: boolean;
  sessionDurationMin: number;
}

export interface OpsBackupItem {
  id: string;
  kind: 'daily' | 'pitr' | 'manual';
  reason: string;
  createdAt: string;
  sizeBytes: number;
  encrypted: boolean;
  checksumSha256: string;
  filename: string;
}

export interface OpsRestoreDrillResult {
  ranAt: string;
  backupId: string;
  passed: boolean;
  usersVerified: number;
  roomsVerified: number;
  owner900Intact: boolean;
  checksumMatched: boolean;
  durationMs: number;
  error?: string;
}

export interface OpsMigrationItem {
  id: string;
  filename: string;
  titleAr: string;
  descriptionAr: string;
  createdAt: string;
  applied: {
    id: string;
    appliedAt: string;
    appliedBy: string;
    changedCount: number;
    summary: string;
    preSnapshotId?: string;
  } | null;
  lastDryRun: {
    migrationId: string;
    passed: boolean;
    changedCount: number;
    summary: string;
    durationMs: number;
    error?: string;
  } | null;
}

export interface OpsHealthProbe {
  checkedAt: string;
  status: 'healthy' | 'degraded' | 'down';
  responseMs: number;
  eventLoopLagMs: number;
  heapUsedMb: number;
  rssMb: number;
  wsClients: number;
  activeRequests: number;
  note?: string;
}

export interface OpsStressStage {
  stageName: string;
  concurrency: number;
  totalRequests: number;
  okCount: number;
  rateLimited429Count: number;
  errorCount: number;
  rps: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

export interface OpsStressReport {
  ranAt: string;
  targetPath: string;
  durationMs: number;
  peakRps: number;
  saturationStage: string | null;
  stages: OpsStressStage[];
}

export interface OpsOverviewResponse {
  ok: boolean;
  retentionDays: number;
  dbEncryptedAtRest: boolean;
  readOnlyAutomationMode: boolean;
  alertWebhookConfigured: boolean;
  backupWebhookConfigured: boolean;
  lastOffsitePushAt: string | null;
  backups: OpsBackupItem[];
  lastRestoreDrill: OpsRestoreDrillResult | null;
  migrations: OpsMigrationItem[];
  archivedRooms: Array<{
    archivedAt: string;
    archivedBy: string;
    reason: string;
    roomId: string;
    roomTitle: string;
    ownerName: string;
  }>;
  archivedModerators: Array<{
    archivedAt: string;
    archivedBy: string;
    reason: string;
    moderatorId: string;
    name: string;
    role: string;
  }>;
  monitor: {
    intervalSec: number;
    latest: OpsHealthProbe | null;
    uptimePct: number;
    history: OpsHealthProbe[];
    alerts: Array<{
      id: string;
      triggeredAt: string;
      severity: 'warning' | 'critical';
      message: string;
      webhookDispatched: boolean;
    }>;
  };
  traffic: {
    activeRequests: number;
    peakConcurrent: number;
    maxConcurrentInFlight: number;
    maxPerIpPerMinute: number;
    totalServed: number;
    totalRejected429: number;
    retryAfterSec: number;
  };
  indexes: {
    indexedUsers: number;
    indexedRooms: number;
    indexedInvites: number;
    rebuildCount: number;
    lastRebuiltAt: string;
  };
  writePool: {
    coalesceMs: number;
    pendingWrites: number;
    flushedBatches: number;
    lastFlushMs: number;
    lastFlushedAt: string | null;
  };
  lastStressTest: OpsStressReport | null;
}

export type InAppNotificationKind =
  | 'followed_room_live'
  | 'popular_room_live'
  | 'family_join_request'
  | 'family_join_approved'
  | 'family_join_rejected'
  | 'owner_ops_alert';

export interface InAppNotification {
  id: string;
  kind: InAppNotificationKind;
  roomId: string;
  roomTitle: string;
  roomAvatar: string;
  hostId: string;
  hostName: string;
  category: string;
  title: string;
  message: string;
  topic?: string;
  listeners: number;
  heat: number;
  createdAt: number;
  read: boolean;
}

export interface NotificationPreferences {
  followedRoomsLive: boolean;
  popularRoomsLive: boolean;
  soundEnabled: boolean;
}

export type OwnerRecoveryAuditEvent =
  | 'code_requested'
  | 'code_rejected'
  | 'locked_out'
  | 'recovery_completed';

export interface OwnerRecoveryAuditEntry {
  id: string;
  timestamp: string;
  event: OwnerRecoveryAuditEvent;
  maskedEmail: string;
  deliveryMode?: 'resend' | 'smtp' | 'dev_preview';
  phoneUpdated?: boolean;
  revokedSessions?: number;
  ipHint: string;
  note: string;
}

export interface OwnerRecoveryStatus {
  emailDeliveryConfigured: boolean;
  devPreviewEnabled: boolean;
  maskedAdminEmailHint: string;
  cooldownRemainingSec: number;
  lockoutRemainingSec: number;
  hasPendingChallenge: boolean;
}







// ─── Comprehensive overhaul slice 1: coin games, gifts, admin ─────────────
export type CoinGameKind = 'fruit' | 'wheel';

export interface CoinSymbol {
  id: string;
  label: string;
  icon: string;
  multiplier: number;
  /** Declared probability (0..1) of this symbol landing, server-computed. */
  probability: number;
}

export interface CoinGameSettings {
  enabled: boolean;
  roundSeconds: number;
  bettingSeconds: number;
  minBet: number;
  maxBet: number;
  /** Responsible-play daily stake cap per user (0 = default cap). */
  dailyStakeCap?: number;
  /** Percent of rounds that land on the house star (no symbol wins). */
  houseEdgePercent: number;
}

export interface CoinBetRecord {
  id: string;
  game: CoinGameKind;
  roundId: number;
  userId: string;
  userName: string;
  symbolId: string;
  amount: number;
  createdAt: number;
  settled?: boolean;
  payout?: number;
}

export interface CoinRoundRecord {
  game: CoinGameKind;
  roundId: number;
  dayKey: string;
  resultSymbolId: string;
  settledAt: number;
  totalStaked: number;
  totalPaid: number;
  jackpotPaid?: number;
  winners: Array<{ userId: string; userName: string; avatar: string; payout: number; staked: number }>;
}

/** Server-side auto-bet: repeats a captured pattern every round until
 *  balance / daily cap / disabled games stop it. Server-only state. */
export interface CoinAutoBetRecord {
  userId: string;
  game: CoinGameKind;
  pattern: Array<{ symbolId: string; amount: number }>;
  enabled: boolean;
  lastRoundId: number;
  stoppedReason?: string;
  updatedAt: number;
}

/** Real prize pool funded by 1% of actual coin-game stakes. The
 *  jackpot display is this balance (hidden at zero — never invented);
 *  landing x45 pays it to that symbol's winners, progress-box rewards
 *  are paid from it too. Server-only state. */
export interface CoinPrizePool {
  balance: number;
  totalContributed: number;
  totalPaid: number;
}

export interface CoinProgressClaim {
  userId: string;
  dayKey: string;
  threshold: number;
  reward: number;
  createdAt: number;
}

export interface CoinLedgerEntry {
  id: string;
  userId: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  ref?: string;
  createdAt: number;
}

export interface GiftLogEntry {
  id: string;
  roomId: string;
  giftId: string;
  giftName: string;
  senderId: string;
  senderName: string;
  recipientIds: string[];
  quantity: number;
  totalCost: number;
  createdAt: number;
}

export interface AdminAuditEntry {
  id: string;
  actorId: string;
  action: string;
  detail: string;
  createdAt: number;
}

// ── Families (expanded: roles, chat, daily tasks, points/levels) ──
// Legacy fields (id/name/ownerId/ownerName/memberIds/createdAt/lastTaskDate/
// totalTaskGold) are kept verbatim for backward compatibility with persisted
// production state; every new field is optional and backfilled server-side.
export type FamilyRole = 'owner' | 'admin' | 'member';

export interface FamilyMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
  createdAt: string;
}

export interface FamilyJoinRequest {
  userId: string;
  name: string;
  avatar: string;
  createdAt: string;
}

export interface FamilyRecord {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  memberIds: string[];
  createdAt: string;
  lastTaskDate: string | null;
  totalTaskGold: number;
  /** userId -> role. Owner is always 'owner'; missing entries mean 'member'. */
  memberRoles?: Record<string, FamilyRole>;
  /** userId -> ISO join timestamp. */
  memberJoinedAt?: Record<string, string>;
  /** userId -> lifetime family points contributed by that member. */
  memberPoints?: Record<string, number>;
  /** Lifetime family points (drives family level + ranking). */
  points?: number;
  description?: string;
  /** Member-only chat, capped server-side. Stripped for non-members in state sync. */
  messages?: FamilyMessage[];
  /** Slice 12: safe-list emblem + colour, approval-gated joining. */
  icon?: string;
  color?: string;
  requiresApproval?: boolean;
  joinRequests?: FamilyJoinRequest[];
}

export type FamilyTaskMetric =
  | 'checkin'
  | 'familyMessages'
  | 'roomMessages'
  | 'giftsSent'
  | 'giftGold'
  | 'presenceMinutes'
  | 'seatJoins';

export interface FamilyTaskView {
  id: string;
  title: string;
  description: string;
  metric: FamilyTaskMetric;
  target: number;
  points: number;
  rewardGold: number;
  progress: number;
  claimedToday: boolean;
  claimable: boolean;
}

export interface FamilyMemberView {
  id: string;
  name: string;
  avatar: string;
  level: number;
  role: FamilyRole;
  joinedAt: string | null;
  points: number;
}

export interface FamilyView {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  memberIds: string[];
  memberCount: number;
  maxMembers: number;
  createdAt: string;
  lastTaskDate: string | null;
  totalTaskGold: number;
  description: string;
  points: number;
  level: number;
  nextLevelPoints: number | null;
  rank: number;
  myRole: FamilyRole | null;
  icon: string;
  color: string;
  requiresApproval: boolean;
  myRequestPending: boolean;
  joinRequests?: FamilyJoinRequest[];
  members?: FamilyMemberView[];
  tasks?: FamilyTaskView[];
}

// ── Room activity rewards (declared rules, owner-configured) ──
export interface ActivityRewardSettings {
  enabled: boolean;
  /** Room chat messages in one room today needed for the chat reward. */
  messageThreshold: number;
  messageRewardGold: number;
  /** Total gift gold sent in one room today needed for the gift reward. */
  giftGoldThreshold: number;
  giftRewardGold: number;
  /** Verified presence minutes in one room today (60s heartbeats). */
  presenceMinutesThreshold: number;
  presenceRewardGold: number;
  /** Max activity-reward gold per user per day (all rooms). 0 = no cap beyond rules. */
  dailyCapPerUser: number;
  /** Max activity-reward gold per user per room per day. 0 = no cap beyond rules. */
  dailyCapPerRoom: number;
}

export type ActivityRewardRule = 'messages' | 'gifts' | 'presence';

export interface ActivityRewardGrant {
  id: string;
  userId: string;
  userName: string;
  roomId: string;
  rule: ActivityRewardRule;
  amountGold: number;
  dayKey: string;
  createdAt: number;
}

export interface ActivityRewardProgress {
  messages: number;
  giftGold: number;
  presenceMinutes: number;
  grantedGoldToday: number;
  grantedRules: ActivityRewardRule[];
}
