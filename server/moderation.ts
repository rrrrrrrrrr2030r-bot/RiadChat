// ─── Slice 10 moderation (from the global-platforms research) ─────────────
// Report categories with severity ordering, a moderator action log visible
// to the owner only, and a conservative Arabic word filter for room /
// direct / family messages (stars replacement, never whole-message blocks,
// owner can switch it off). Server is authoritative: categories are
// validated here, the log and settings are owner-only routes.
import crypto from 'crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type {
  ModerationSettings,
  ModeratorActionEntry,
  ReportCategory,
  ReportRecord,
  UserAccount,
  VoiceRoom,
} from '../src/types.ts';

export interface ModerationState {
  users: UserAccount[];
  rooms: VoiceRoom[];
  reports: ReportRecord[];
  moderatorLog?: ModeratorActionEntry[];
  moderationSettings?: ModerationSettings;
}

export const REPORT_CATEGORIES: Array<{
  id: ReportCategory;
  label: string;
  severity: number;
}> = [
  { id: 'inappropriate', label: 'محتوى غير لائق', severity: 50 },
  { id: 'abuse', label: 'إساءة أو تحرش', severity: 40 },
  { id: 'fraud', label: 'احتيال أو انتحال', severity: 30 },
  { id: 'spam', label: 'إزعاج أو سبام', severity: 20 },
  { id: 'other', label: 'أخرى', severity: 10 },
];

const CATEGORY_BY_ID = new Map(REPORT_CATEGORIES.map((c) => [c.id, c]));

export function severityForCategory(category: ReportCategory): number {
  return CATEGORY_BY_ID.get(category)?.severity ?? 10;
}

export function labelForCategory(category: ReportCategory): string {
  return CATEGORY_BY_ID.get(category)?.label ?? 'أخرى';
}

/**
 * Backward compatible: a missing category means a legacy client and maps to
 * 'other'; a present-but-unknown category is invalid (null) so the route
 * can reject it instead of silently storing garbage.
 */
export function normalizeReportCategory(raw: unknown): ReportCategory | null {
  if (raw === undefined || raw === null || raw === '') return 'other';
  const value = String(raw).trim();
  return CATEGORY_BY_ID.has(value as ReportCategory) ? (value as ReportCategory) : null;
}

export function ensureModerationState(state: ModerationState): void {
  if (!Array.isArray(state.moderatorLog)) state.moderatorLog = [];
  if (!state.moderationSettings || typeof state.moderationSettings.wordFilterEnabled !== 'boolean') {
    state.moderationSettings = { wordFilterEnabled: true, customBlockedWords: [] };
  }
  if (!Array.isArray(state.moderationSettings.customBlockedWords)) {
    state.moderationSettings.customBlockedWords = [];
  } else {
    state.moderationSettings.customBlockedWords = state.moderationSettings.customBlockedWords
      .filter((w): w is string => typeof w === 'string' && !!validateCustomWord(w))
      .slice(0, CUSTOM_WORD_CAP);
  }
  if (!Array.isArray(state.reports)) state.reports = [];
  for (const report of state.reports) {
    if (!report.category || !CATEGORY_BY_ID.has(report.category)) report.category = 'other';
    if (typeof report.severity !== 'number') report.severity = severityForCategory(report.category);
    if (typeof report.createdAt !== 'number') {
      const parsed = Date.parse(report.timestamp || '');
      report.createdAt = Number.isFinite(parsed) ? parsed : 0;
    }
  }
}

/** Pending first, then severity (highest first), then newest first. */
export function sortReportsForOwner(reports: ReportRecord[]): ReportRecord[] {
  return [...reports].sort((a, b) => {
    const pendingA = a.status === 'pending' ? 0 : 1;
    const pendingB = b.status === 'pending' ? 0 : 1;
    if (pendingA !== pendingB) return pendingA - pendingB;
    const severityDiff = (b.severity ?? severityForCategory(b.category || 'other'))
      - (a.severity ?? severityForCategory(a.category || 'other'));
    if (severityDiff !== 0) return severityDiff;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
}

export function recordModeratorAction(
  state: ModerationState,
  entry: Omit<ModeratorActionEntry, 'id' | 'createdAt'>,
): ModeratorActionEntry {
  ensureModerationState(state);
  const full: ModeratorActionEntry = {
    ...entry,
    id: `mod-${Date.now()}-${crypto.randomInt(1e6)}`,
    createdAt: Date.now(),
  };
  state.moderatorLog = [full, ...(state.moderatorLog || [])].slice(0, 500);
  return full;
}

// Conservative list: unambiguous vulgar words only, matched as whole tokens
// after Arabic normalization, so innocent words containing them as a
// substring (e.g. كسوة) are never touched.
const BLOCKED_WORDS = ['شرموطة', 'قحبة', 'عاهرة', 'منيوك', 'خول', 'طيز', 'زب', 'كس', 'نيك'];

function normalizeArabicToken(token: string): string {
  return token
    .replace(/[ً-ٰٟـ]/g, '') // diacritics + tatweel
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/(.)\1{2,}/g, '$1$1') // شرمووووطة -> شرمووطة-ish, still matched below
    .toLowerCase();
}

const BLOCKED_NORMALIZED = new Set(
  BLOCKED_WORDS.flatMap((w) => {
    const n = normalizeArabicToken(w);
    // Also accept the doubled-letter form the collapse above can produce.
    return [n, n.replace(/(.)\1/g, '$1')];
  }),
);

export const CUSTOM_WORD_CAP = 200;

/** A custom blocked word: one token, 2-30 letters/digits, nothing else. */
export function validateCustomWord(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const word = raw.trim();
  if (word.length < 2 || word.length > 30) return null;
  if (!/^[\p{L}\p{N}]+$/u.test(word)) return null;
  return word;
}

function customNormalizedSet(customWords: string[]): Set<string> {
  const set = new Set<string>();
  for (const w of customWords.slice(0, CUSTOM_WORD_CAP)) {
    const n = normalizeArabicToken(w);
    set.add(n);
    set.add(n.replace(/(.)\1/g, '$1'));
  }
  return set;
}

function isBlockedToken(token: string, custom?: Set<string>): boolean {
  const core = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!core) return false;
  const normalized = normalizeArabicToken(core);
  const collapsed = normalized.replace(/(.)\1/g, '$1');
  if (BLOCKED_NORMALIZED.has(normalized) || BLOCKED_NORMALIZED.has(collapsed)) return true;
  return !!custom && (custom.has(normalized) || custom.has(collapsed));
}

/** Replace blocked whole words with stars; everything else untouched. */
export function filterBlockedWords(text: string, enabled = true, customWords: string[] = []): string {
  if (!enabled || !text) return text;
  const custom = customWords.length ? customNormalizedSet(customWords) : undefined;
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (!part || /^\s+$/.test(part)) return part;
      if (!isBlockedToken(part, custom)) return part;
      // Keep surrounding punctuation, star the word itself.
      const match = part.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}]+)([^\p{L}\p{N}]*)$/u);
      if (!match) return '*'.repeat(Math.max(3, part.length));
      return `${match[1]}${'*'.repeat(Math.max(3, match[2].length))}${match[3]}`;
    })
    .join('');
}

export function filterForState(state: ModerationState, text: string): string {
  ensureModerationState(state);
  return filterBlockedWords(
    text,
    state.moderationSettings!.wordFilterEnabled,
    state.moderationSettings!.customBlockedWords || [],
  );
}

// ─── Slice 29: remaining pure report/moderation decisions ─────────────
// Moved verbatim from the server.ts routes (report resolution, owner
// user ban, room kick/ban, deleted-account report anonymization) so
// the decision order, Arabic messages and codes live with the report
// categories/severity ordering above. Routes keep every side effect:
// mutation, moderator log, ejection, session revocation, broadcast.
// A decision error carries a code only where the original route sent
// one; routes must not add fields the original response lacked.

export type ModerationDecisionError = {
  ok: false;
  status: number;
  error: string;
  code?: string;
};

/**
 * Owner resolves/dismisses a report: only an explicit 'dismissed'
 * dismisses; anything else (including a missing status) resolves,
 * exactly as the original route behaved.
 */
export function reportResolutionDecision(
  report: Pick<ReportRecord, 'id' | 'targetId' | 'targetName'> | undefined,
  rawStatus: unknown
):
  | ModerationDecisionError
  | { ok: true; status: 'dismissed' | 'resolved'; action: string } {
  if (!report) {
    return { ok: false, status: 404, error: 'البلاغ غير موجود' };
  }
  const status = rawStatus === 'dismissed' ? 'dismissed' : 'resolved';
  return { ok: true, status, action: 'report-' + status };
}

/** Owner toggles an account ban; the owner account can never be banned. */
export function ownerUserBanDecision(
  target: Pick<UserAccount, 'role' | 'isBanned'> | undefined
): ModerationDecisionError | { ok: true; nextIsBanned: boolean } {
  if (!target || target.role === 'OWNER') {
    return { ok: false, status: 400, error: 'لا يمكن حظر المالك أو مستخدم غير موجود' };
  }
  return { ok: true, nextIsBanned: !target.isBanned };
}

/**
 * Room kick decision, in the original route's exact order: manager
 * gate, protected target, SVIP anti-kick, presence. The two thunks
 * preserve the original evaluation timing: `targetAntiKick` runs
 * only after the protected-target check (the route's ensureSvip side
 * effect stays there) and `targetPresent` only after anti-kick
 * passes, so a rejected kick touches nothing it did not touch before.
 */
export function roomKickDecision(input: {
  isManager: boolean;
  targetExists: boolean;
  targetRole: string | undefined;
  targetId: string;
  roomOwnerId: string;
  actorId: string;
  actorIsPlatformOwner: boolean;
  targetAntiKick: () => boolean;
  targetPresent: () => boolean;
}): ModerationDecisionError | { ok: true } {
  if (!input.isManager) {
    return { ok: false, status: 403, error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' };
  }
  if (
    !input.targetExists ||
    input.targetRole === 'OWNER' ||
    input.targetId === input.roomOwnerId ||
    input.targetId === input.actorId
  ) {
    return { ok: false, status: 400, error: 'لا يمكن طرد مالك الغرفة أو المالك' };
  }
  const antiKick = input.targetAntiKick();
  if (!input.actorIsPlatformOwner && antiKick) {
    return { ok: false, status: 403, error: 'هذا العضو محمي بامتياز SVIP «ممنوع الطرد»' };
  }
  if (!input.targetPresent()) {
    return { ok: false, status: 400, error: 'المستخدم ليس داخل الغرفة الآن' };
  }
  return { ok: true };
}

/**
 * Room ban toggle decision: manager gate, protected target, then the
 * next banned list (append when banning, remove when unbanning).
 */
export function roomBanDecision(input: {
  canManage: boolean;
  targetExists: boolean;
  targetRole: string | undefined;
  targetId: string;
  roomOwnerId: string;
  bannedUserIds: string[] | undefined;
}):
  | ModerationDecisionError
  | { ok: true; exists: boolean; nextBannedUserIds: string[]; action: 'room-ban' | 'room-unban' } {
  if (!input.canManage) {
    return { ok: false, status: 403, error: 'ليست لديك صلاحية لهذا الإجراء', code: 'RBAC_FORBIDDEN' };
  }
  if (
    !input.targetExists ||
    input.targetRole === 'OWNER' ||
    input.targetId === input.roomOwnerId
  ) {
    return { ok: false, status: 400, error: 'لا يمكن حظر صاحب الغرفة أو مالك المنصة' };
  }
  const current = input.bannedUserIds || [];
  const exists = current.includes(input.targetId);
  return {
    ok: true,
    exists,
    nextBannedUserIds: exists
      ? current.filter((id) => id !== input.targetId)
      : [...current, input.targetId],
    action: exists ? 'room-unban' : 'room-ban',
  };
}

/**
 * Deleted-account sanitization for retained moderation reports:
 * reports about the deleted user keep their category/severity/reason
 * for fraud prevention but lose the target id, name and room title.
 * Every other report is returned untouched (same object), exactly as
 * the original inline map behaved.
 */
export function anonymizeReportsForDeletedUser(
  reports: ReportRecord[],
  deletedUserId: string,
  anonymizedId: string,
  anonymizedName: string
): ReportRecord[] {
  return reports.map((r) =>
    r.targetId === deletedUserId
      ? { ...r, targetId: anonymizedId, targetName: anonymizedName, roomTitle: '' }
      : r
  );
}

export interface ModerationDeps {
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requireOwner: (req: Request, res: Response, next: NextFunction) => void;
  getState: () => ModerationState;
  onStateChanged: () => void;
}

type AuthedRequest = Request & { authUser?: UserAccount };

export function registerModeration(app: Express, deps: ModerationDeps): void {
  // Any signed-in user can report another user with a category.
  app.post('/api/reports', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureModerationState(state);
    const me = req.authUser!;
    if (me.isBanned && me.role !== 'OWNER') {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الإدارة' });
      return;
    }
    const category = normalizeReportCategory(req.body?.category);
    if (!category) {
      res.status(400).json({
        error: 'تصنيف البلاغ غير صالح',
        code: 'REPORT_CATEGORY_INVALID',
        categories: REPORT_CATEGORIES.map((c) => c.id),
      });
      return;
    }
    const targetId = String(req.body?.targetId || '').trim();
    const target = state.users.find((u) => u.id === targetId);
    if (!target) {
      res.status(404).json({ error: 'المستخدم المُبلَّغ عنه غير موجود' });
      return;
    }
    if (target.id === me.id) {
      res.status(400).json({ error: 'لا يمكنك الإبلاغ عن نفسك' });
      return;
    }
    // One pending report per reporter/target/category per hour: a repeat
    // returns the original instead of flooding the owner's queue.
    const recent = state.reports.find(
      (r) => r.status === 'pending'
        && r.reporterId === me.id
        && r.targetId === target.id
        && r.category === category
        && Date.now() - (r.createdAt || 0) < 60 * 60 * 1000,
    );
    if (recent) {
      res.json({ ok: true, duplicate: true, report: recent });
      return;
    }
    const roomId = String(req.body?.roomId || '').trim();
    const room = roomId ? state.rooms.find((r) => r.id === roomId) : undefined;
    const reason = String(req.body?.reason || req.body?.details || '').trim().slice(0, 500)
      || labelForCategory(category);
    const now = Date.now();
    const report: ReportRecord = {
      id: `rep-${now}-${crypto.randomInt(1e6)}`,
      reporterId: me.id,
      reporterName: me.name,
      targetId: target.id,
      targetName: target.name,
      reason,
      roomId: room?.id,
      roomTitle: room?.title || String(req.body?.roomTitle || '').trim().slice(0, 120),
      status: 'pending',
      timestamp: new Date(now).toISOString(),
      createdAt: now,
      category,
      severity: severityForCategory(category),
    };
    state.reports = [report, ...state.reports].slice(0, 1000);
    deps.onStateChanged();
    res.json({ ok: true, report });
  });

  // Owner-only moderation queue: severity-sorted reports + moderator log.
  app.get('/api/admin/moderation', deps.requireAuth, deps.requireOwner, (_req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureModerationState(state);
    res.json({
      ok: true,
      categories: REPORT_CATEGORIES,
      reports: sortReportsForOwner(state.reports).slice(0, 200),
      moderatorLog: (state.moderatorLog || []).slice(0, 200),
      settings: state.moderationSettings,
    });
  });

  app.post('/api/admin/moderation/settings', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureModerationState(state);
    if (typeof req.body?.wordFilterEnabled !== 'boolean') {
      res.status(400).json({ error: 'قيمة مرشح الكلمات يجب أن تكون صحيحة أو خاطئة' });
      return;
    }
    state.moderationSettings = {
      wordFilterEnabled: req.body.wordFilterEnabled,
      customBlockedWords: state.moderationSettings!.customBlockedWords || [],
    };
    recordModeratorAction(state, {
      actorId: req.authUser!.id,
      actorName: req.authUser!.name,
      action: req.body.wordFilterEnabled ? 'word-filter-on' : 'word-filter-off',
      detail: 'مرشح الكلمات في رسائل الغرف والخاص',
    });
    deps.onStateChanged();
    res.json({ ok: true, settings: state.moderationSettings });
  });

  // Slice 13: owner-managed custom blocked words (add/remove, audited).
  const wordRoute = (mode: 'add' | 'remove') => (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureModerationState(state);
    const word = validateCustomWord(req.body?.word);
    if (!word) {
      res.status(400).json({ error: 'الكلمة يجب أن تكون كلمة واحدة من حرفين إلى 30 حرفاً', code: 'BAD_CUSTOM_WORD' });
      return;
    }
    const words = state.moderationSettings!.customBlockedWords || [];
    const key = normalizeArabicToken(word);
    const exists = words.some((w) => normalizeArabicToken(w) === key);
    if (mode === 'add') {
      if (exists) { res.json({ ok: true, duplicate: true, settings: state.moderationSettings }); return; }
      if (words.length >= CUSTOM_WORD_CAP) {
        res.status(400).json({ error: 'وصلت قائمة الكلمات المخصصة إلى حدها الأقصى', code: 'CUSTOM_WORDS_FULL' });
        return;
      }
      state.moderationSettings!.customBlockedWords = [...words, word];
    } else {
      if (!exists) { res.status(404).json({ error: 'الكلمة غير موجودة في القائمة', code: 'CUSTOM_WORD_NOT_FOUND' }); return; }
      state.moderationSettings!.customBlockedWords = words.filter((w) => normalizeArabicToken(w) !== key);
    }
    recordModeratorAction(state, {
      actorId: req.authUser!.id,
      actorName: req.authUser!.name,
      action: mode === 'add' ? 'word-filter-add' : 'word-filter-remove',
      detail: word,
    });
    deps.onStateChanged();
    res.json({ ok: true, settings: state.moderationSettings });
  };
  app.post('/api/admin/moderation/words', deps.requireAuth, deps.requireOwner, wordRoute('add'));
  app.delete('/api/admin/moderation/words', deps.requireAuth, deps.requireOwner, wordRoute('remove'));
}
