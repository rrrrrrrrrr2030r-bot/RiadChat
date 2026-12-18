// ─── Slice 18: family domain module ───────────────────────────────────
// Extracted verbatim from server.ts (no behaviour change): family
// constants and daily-task definitions, record normalisation for
// persisted/legacy state, role and level rules, and the summary /
// ranking views. Routes, task counters/claims and chat stay in
// server.ts for now; this module is pure (no state access beyond the
// record handed to it), which is what makes the extraction safe.
import type { FamilyRecord, FamilyRole, FamilyTaskMetric } from '../src/types.ts';

export const FAMILY_MAX_MEMBERS = 20;
export const FAMILY_CHAT_CAP = 200;
export const FAMILY_ICONS = ['👑','🦁','🦅','🌙','⭐','🔥','💎','🌴','⚔️','🛡️'];
export const FAMILY_COLORS = ['violet','fuchsia','amber','emerald','cyan','rose'];
export const FAMILY_JOIN_REQUEST_CAP = 100;
export const FAMILY_LEVEL_THRESHOLDS = [0, 100, 300, 600, 1000, 1600, 2500, 4000, 6000, 9000, 13000, 20000];

export interface FamilyTaskDef {
  id: string;
  title: string;
  description: string;
  metric: FamilyTaskMetric;
  target: number;
  points: number;
  rewardGold: number;
}

// Daily family tasks. Progress comes only from real server-verified actions
// (counters incremented in the message/gift/seat/heartbeat handlers), except
// check-in, which is a once-per-day server-recorded claim. Each task can be
// claimed once per member per family per day (Asia/Riyadh day).
export const FAMILY_TASKS: FamilyTaskDef[] = [
  { id: 'checkin', title: 'تسجيل حضور العائلة', description: 'سجّل حضورك اليومي في العائلة مرة واحدة', metric: 'checkin', target: 1, points: 10, rewardGold: 100_000 },
  { id: 'family-chat', title: 'دردشة العائلة', description: 'أرسل 3 رسائل في دردشة العائلة اليوم', metric: 'familyMessages', target: 3, points: 15, rewardGold: 50_000 },
  { id: 'room-chat', title: 'نشاط الغرف', description: 'أرسل 5 رسائل في غرف الصوت اليوم', metric: 'roomMessages', target: 5, points: 15, rewardGold: 50_000 },
  { id: 'send-gift', title: 'إهداء', description: 'أرسل هدية واحدة على الأقل في أي غرفة اليوم', metric: 'giftsSent', target: 1, points: 20, rewardGold: 50_000 },
  { id: 'presence', title: 'حضور الغرف', description: 'ابقَ حاضراً 10 دقائق موثقة في الغرف اليوم', metric: 'presenceMinutes', target: 10, points: 20, rewardGold: 100_000 },
  { id: 'mic', title: 'اعتلِ المايك', description: 'اصعد على المايك مرة واحدة اليوم', metric: 'seatJoins', target: 1, points: 10, rewardGold: 50_000 },
];

export function normalizeFamilyRecord(fam: FamilyRecord): FamilyRecord {
  fam.memberIds = [...new Set((fam.memberIds || []).filter((id) => typeof id === 'string' && id))];
  if (fam.ownerId && !fam.memberIds.includes(fam.ownerId)) fam.memberIds.unshift(fam.ownerId);
  fam.memberIds = fam.memberIds.slice(0, FAMILY_MAX_MEMBERS);
  if (!fam.memberRoles || typeof fam.memberRoles !== 'object') fam.memberRoles = {};
  for (const id of Object.keys(fam.memberRoles)) {
    if (!fam.memberIds.includes(id)) delete fam.memberRoles[id];
  }
  for (const id of fam.memberIds) {
    if (id === fam.ownerId) fam.memberRoles[id] = 'owner';
    else if (fam.memberRoles[id] !== 'admin') fam.memberRoles[id] = 'member';
  }
  if (!fam.memberJoinedAt || typeof fam.memberJoinedAt !== 'object') fam.memberJoinedAt = {};
  if (!fam.memberPoints || typeof fam.memberPoints !== 'object') fam.memberPoints = {};
  if (typeof fam.points !== 'number' || !Number.isFinite(fam.points)) {
    // Legacy families earned task gold before points existed: credit
    // 10 points per completed legacy daily task (100K gold each).
    fam.points = Math.floor(Math.max(0, fam.totalTaskGold || 0) / 100_000) * 10;
  }
  if (typeof fam.description !== 'string') fam.description = '';
  if (!Array.isArray(fam.messages)) fam.messages = [];
  fam.messages = fam.messages
    .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string')
    .slice(-FAMILY_CHAT_CAP);
  if (typeof fam.totalTaskGold !== 'number' || !Number.isFinite(fam.totalTaskGold)) fam.totalTaskGold = 0;
  if (!FAMILY_ICONS.includes(fam.icon || '')) fam.icon = '👑';
  if (!FAMILY_COLORS.includes(fam.color || '')) fam.color = 'violet';
  fam.requiresApproval = fam.requiresApproval === true;
  const seenReq = new Set<string>();
  fam.joinRequests = (Array.isArray(fam.joinRequests) ? fam.joinRequests : [])
    .filter((r) => r && typeof r.userId === 'string' && r.userId && !fam.memberIds.includes(r.userId) && !seenReq.has(r.userId) && seenReq.add(r.userId))
    .slice(0, FAMILY_JOIN_REQUEST_CAP)
    .map((r) => ({ userId: r.userId, name: String(r.name || 'مستخدم').slice(0, 60), avatar: String(r.avatar || ''), createdAt: String(r.createdAt || new Date().toISOString()) }));
  return fam;
}

export function familyRoleOf(fam: FamilyRecord, userId: string): FamilyRole | null {
  if (!fam.memberIds.includes(userId)) return null;
  if (fam.ownerId === userId) return 'owner';
  return fam.memberRoles?.[userId] === 'admin' ? 'admin' : 'member';
}

export function familyLevelInfo(points: number): { level: number; nextLevelPoints: number | null } {
  let level = 1;
  for (let i = 0; i < FAMILY_LEVEL_THRESHOLDS.length; i++) {
    if (points >= FAMILY_LEVEL_THRESHOLDS[i]) level = i + 1;
  }
  const next = FAMILY_LEVEL_THRESHOLDS[level] ?? null;
  return { level, nextLevelPoints: next };
}

export function familySummaryView(fam: FamilyRecord, viewerId: string, rank: number) {
  const { level, nextLevelPoints } = familyLevelInfo(fam.points || 0);
  return {
    id: fam.id,
    name: fam.name,
    ownerId: fam.ownerId,
    ownerName: fam.ownerName,
    memberIds: fam.memberIds,
    memberCount: fam.memberIds.length,
    maxMembers: FAMILY_MAX_MEMBERS,
    createdAt: fam.createdAt,
    lastTaskDate: fam.lastTaskDate,
    totalTaskGold: fam.totalTaskGold,
    description: fam.description || '',
    points: fam.points || 0,
    level,
    nextLevelPoints,
    rank,
    myRole: familyRoleOf(fam, viewerId),
    icon: fam.icon || '👑',
    color: fam.color || 'violet',
    requiresApproval: fam.requiresApproval === true,
    myRequestPending: (fam.joinRequests || []).some((r) => r.userId === viewerId),
  };
}

export function rankedFamilies(state: { families?: FamilyRecord[] }): Array<{ fam: FamilyRecord; rank: number }> {
  return [...(state.families || [])]
    .sort((a, b) => (b.points || 0) - (a.points || 0) || b.memberIds.length - a.memberIds.length || a.createdAt.localeCompare(b.createdAt))
    .map((fam, i) => ({ fam, rank: i + 1 }));
}
