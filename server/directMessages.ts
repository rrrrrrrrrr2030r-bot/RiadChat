// ─── Slice 17: direct-message logic, extracted from server.ts ─────────
// Behaviour is identical to the inline original: regular users write
// to a named real recipient or fall back to official management (the
// primary admin); the owner must name a real recipient other than
// themselves. Do-not-disturb (SVIP privilege) and mutual blocks reject
// with the same Arabic messages and status codes; the owner as
// recipient is exempt from both. The list is capped at 500 stored /
// 200 returned, newest first. Dependencies arrive as callbacks into
// live server state (the state object is replaced on restore/reset,
// so the message list is read/written per call, never captured).
import type { UserAccount } from '../src/types.ts';

export interface DirectMessageRecord {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  recipientId?: string;
  recipientName?: string;
  text: string;
  /** Private voice note (data URL, capped) — only served via /api/messages. */
  audioDataUrl?: string;
  audioDurationSec?: number;
  createdAt: string;
  read: boolean;
}

export const VOICE_MESSAGE_MAX_CHARS = 700_000; // ~512KB of audio
export const VOICE_MESSAGE_MAX_SEC = 60;
const VOICE_MIME = /^data:audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)(;codecs=[^;,]+)?;base64,[A-Za-z0-9+/=]+$/;

export function validateVoiceMessage(audioDataUrl: unknown, durationSec: unknown): { ok: true; audioDataUrl: string; audioDurationSec: number } | { ok: false; error: string } {
  const url = String(audioDataUrl || '');
  if (!url || url.length > VOICE_MESSAGE_MAX_CHARS || !VOICE_MIME.test(url)) {
    return { ok: false, error: 'الرسالة الصوتية غير صالحة أو أكبر من الحد المسموح' };
  }
  const sec = Math.round(Number(durationSec) || 0);
  if (sec < 1 || sec > VOICE_MESSAGE_MAX_SEC) {
    return { ok: false, error: 'مدة الرسالة الصوتية يجب أن تكون بين ثانية و60 ثانية' };
  }
  return { ok: true, audioDataUrl: url, audioDurationSec: sec };
}

export interface DirectMessagesDeps {
  /** Primary admin (owner) user id — official-management recipient. */
  primaryAdminId: () => string;
  findUser: (userId: string) => UserAccount | undefined;
  getMessages: () => DirectMessageRecord[];
  setMessages: (messages: DirectMessageRecord[]) => void;
  /** Mutual block check between two accounts. */
  isBlockedBetween: (a: UserAccount, b: UserAccount | undefined) => boolean;
  /** Whether the user holds the SVIP do-not-disturb privilege. */
  hasDndPrivilege: (user: UserAccount) => boolean;
}

export type DirectMessageResult =
  | { ok: true; recipient: UserAccount }
  | { ok: false; status: number; error: string };

export function createDirectMessages(deps: DirectMessagesDeps) {
  /** Messages visible to a viewer: owner sees all, others only their own. */
  function listMessagesForViewer(me: UserAccount): DirectMessageRecord[] {
    const isOwnerViewer = me.id === deps.primaryAdminId();
    return (deps.getMessages() || [])
      .filter((dm) => isOwnerViewer || dm.senderId === me.id || dm.recipientId === me.id)
      .slice(0, 200);
  }

  /** Resolve the exact recipient (see header for the original rules). */
  function resolveRecipient(me: UserAccount, requestedRecipientId: string): DirectMessageResult {
    if (me.id === deps.primaryAdminId()) {
      const target = deps.findUser(requestedRecipientId);
      if (!target || target.id === me.id) {
        return { ok: false, status: 400, error: 'حدد مستلم الرسالة (معرف مستخدم حقيقي غيرك)' };
      }
      return { ok: true, recipient: target };
    }
    const target =
      requestedRecipientId && requestedRecipientId !== me.id
        ? deps.findUser(requestedRecipientId)
        : undefined;
    const dest = target || deps.findUser(deps.primaryAdminId());
    if (!dest) {
      return { ok: false, status: 400, error: 'تعذر تحديد مستلم الرسالة' };
    }
    return { ok: true, recipient: dest };
  }

  /** Do-not-disturb / block gate; the owner as recipient is exempt. */
  function checkCanMessage(me: UserAccount, recipient: UserAccount): DirectMessageResult {
    if (
      recipient.id !== deps.primaryAdminId() &&
      recipient.settings?.doNotDisturb &&
      deps.hasDndPrivilege(recipient)
    ) {
      return { ok: false, status: 403, error: 'هذا المستخدم في وضع عدم الإزعاج حالياً' };
    }
    if (recipient.id !== deps.primaryAdminId() && deps.isBlockedBetween(me, recipient)) {
      return { ok: false, status: 403, error: 'لا يمكن مراسلة هذا المستخدم بسبب الحظر' };
    }
    return { ok: true, recipient };
  }

  function createMessage(me: UserAccount, recipient: UserAccount, text: string, voice?: { audioDataUrl: string; audioDurationSec: number }): DirectMessageRecord {
    return {
      id: `dm-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      senderId: me.id,
      senderName: me.name,
      senderAvatar: me.avatar,
      recipientId: recipient.id,
      recipientName: recipient.name,
      text,
      ...(voice ? { audioDataUrl: voice.audioDataUrl, audioDurationSec: voice.audioDurationSec } : {}),
      createdAt: new Date().toISOString(),
      read: false,
    };
  }

  /** Prepend and cap the stored list at 500, as the original did. */
  function appendMessage(message: DirectMessageRecord): void {
    deps.setMessages([message, ...(deps.getMessages() || [])].slice(0, 500));
  }

  /** Mark everything addressed to the reader as read (incl. legacy owner mail). */
  function markMessagesRead(me: UserAccount): void {
    const isOwnerReader = me.id === deps.primaryAdminId();
    deps.setMessages(
      (deps.getMessages() || []).map((dm) =>
        dm.recipientId === me.id || (isOwnerReader && dm.recipientId === undefined && dm.senderId !== me.id)
          ? { ...dm, read: true }
          : dm
      )
    );
  }

  return {
    listMessagesForViewer,
    resolveRecipient,
    checkCanMessage,
    createMessage,
    appendMessage,
    markMessagesRead,
  };
}
