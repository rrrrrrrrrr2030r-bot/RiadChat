import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, MessageCircle, Mic, Send, ShieldCheck, Square } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { AVATAR_RIAD_PATH } from '../data/seedData';

interface ServerDirectMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  recipientId?: string;
  recipientName?: string;
  text: string;
  audioDataUrl?: string;
  audioDurationSec?: number;
  createdAt: string;
  read: boolean;
}

function formatMsgTime(createdAt?: string): string {
  if (!createdAt) return 'الآن';
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return 'الآن';
  const diff = Date.now() - t;
  if (diff < 60_000) return 'الآن';
  if (diff < 3_600_000) return `قبل ${Math.max(1, Math.floor(diff / 60_000))} دقيقة`;
  if (diff < 86_400_000) return `قبل ${Math.max(1, Math.floor(diff / 3_600_000))} ساعة`;
  return new Date(createdAt).toLocaleDateString('ar-YE', { day: 'numeric', month: 'short' });
}

async function messagesFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(path), {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error((data as { error?: string }).error || 'تعذر الاتصال بالخادم');
  return data;
}

export const MessagesView: React.FC = () => {
  // Slice 39: section selector — only the announcement section wakes messages.
  const { globalAnnouncement, currentUser, isApprovedAgent, setActiveTab, openWallet, showToast } = useAppSelector(
    (app) => ({ globalAnnouncement: app.state.globalAnnouncement, currentUser: app.currentUser, isApprovedAgent: app.isApprovedAgent, setActiveTab: app.setActiveTab, openWallet: app.openWallet, showToast: app.showToast }),
    shallowEqual
  );
  const [messages, setMessages] = useState<ServerDirectMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [replyInput, setReplyInput] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);

  const loadMessages = useCallback(async () => {
    try {
      const data = await messagesFetch<{ ok: boolean; messages: ServerDirectMessage[] }>('/api/messages', { method: 'GET' });
      if (Array.isArray(data.messages)) setMessages([...data.messages].reverse());
    } catch {
      showToast('تعذر تحميل الرسائل', 'error');
    } finally {
      setLoading(false);
    }
    // Mark own view as read (server-side, persisted)
    messagesFetch<{ ok: boolean }>('/api/messages/read', { method: 'POST', body: '{}' }).catch(() => {});
  }, [showToast]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  // Single live channel: الإدارة الرسمية + all my server messages in one thread.

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = replyInput.trim().slice(0, 500);
    if (!clean || sending) return;
    setSending(true);
    try {
      const recipientId =
        currentUser.id === '900'
          ? [...messages].reverse().find((m) => m.senderId !== '900')?.senderId || ''
          : '900';
      const data = await messagesFetch<{ ok: boolean; message: ServerDirectMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ text: clean, recipientId }),
      });
      if (data.message) setMessages((prev) => [...prev, data.message]);
      setReplyInput('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إرسال الرسالة', 'error');
    } finally {
      setSending(false);
    }
  };

  const recipientForReply = () =>
    currentUser.id === '900'
      ? [...messages].reverse().find((m) => m.senderId !== '900')?.senderId || ''
      : '900';

  const sendVoice = async (blob: Blob, durationSec: number) => {
    if (blob.size > 512 * 1024) { showToast('الرسالة الصوتية أكبر من الحد المسموح', 'error'); return; }
    const audioDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(blob);
    }).catch(() => '');
    if (!audioDataUrl) { showToast('تعذر قراءة التسجيل', 'error'); return; }
    setSending(true);
    try {
      const data = await messagesFetch<{ ok: boolean; message: ServerDirectMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ text: '🎙️ رسالة صوتية', recipientId: recipientForReply(), audioDataUrl, audioDurationSec: Math.max(1, Math.min(60, durationSec)) }),
      });
      if (data.message) setMessages((prev) => [...prev, data.message]);
      showToast('أُرسلت الرسالة الصوتية', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إرسال الرسالة الصوتية', 'error');
    } finally {
      setSending(false);
    }
  };

  const toggleRecording = async () => {
    if (recording) { recorderRef.current?.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('التسجيل الصوتي غير مدعوم في هذا المتصفح', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 });
      chunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
        setRecording(false);
        const durationSec = Math.round((Date.now() - recordStartRef.current) / 1000);
        setRecordSec(0);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (durationSec >= 1 && blob.size) void sendVoice(blob, durationSec);
      };
      recorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordSec(0);
      setRecording(true);
      recorder.start();
      recordTimerRef.current = window.setInterval(() => {
        const sec = Math.round((Date.now() - recordStartRef.current) / 1000);
        setRecordSec(sec);
        if (sec >= 60) recorder.stop();
      }, 500);
    } catch {
      showToast('اسمح بالميكروفون لتسجيل رسالة صوتية', 'error');
    }
  };

  return (
    <div dir="rtl" className="mx-auto flex h-[calc(100dvh-8.75rem)] min-h-[480px] w-full max-w-3xl flex-col gap-3 lg:h-[calc(100dvh-4.75rem)]">
      {/* Live System Banner (only when the owner set an announcement) */}
      {globalAnnouncement.trim() && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-gradient-to-l from-[#16246B] to-[#0A1140] p-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-300">
              <Bell className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-white">إعلان النظام المباشر</div>
              <div className="break-words [overflow-wrap:anywhere] text-[11px] leading-relaxed text-slate-300">{globalAnnouncement}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => (isApprovedAgent ? setActiveTab('agencies') : openWallet('gold'))}
            className="flex min-h-[44px] shrink-0 items-center rounded-full bg-gradient-to-l from-amber-400 to-yellow-300 px-3.5 text-[#3B1470] text-xs font-bold text-white cursor-pointer"
          >
            شحن الآن
          </button>
        </div>
      )}

      {/* Single thread: official Riad management (compact, dark identity) */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-amber-200/25 bg-[linear-gradient(180deg,#2E1065_0%,#1E0A4A_42%,#0F0B28_100%)] shadow-[0_18px_55px_rgba(3,7,38,0.45)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200/20 bg-white/[0.03] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <img loading="lazy" decoding="async"
              src={AVATAR_RIAD_PATH}
              alt="إدارة مرح الرسمية"
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-full border-2 border-amber-300/80 object-cover"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <span className="truncate text-sm font-display font-extrabold text-white">إدارة مرح الرسمية</span>
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-300" />
              </div>
              <div className="text-[11px] font-semibold text-amber-300">إشعارات النظام · ID:900</div>
            </div>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-slate-300">
            <CheckCheck className="h-4 w-4 text-amber-300" />
            {messages.length ? `${messages.length} رسالة` : 'بدون رسائل'}
          </span>
        </div>

        {/* Messages: bubbles fill the list, no big void */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3 sm:px-5">
          {loading ? (
            <div className="my-auto py-10 text-center text-xs text-slate-300">جارِ تحميل الرسائل…</div>
          ) : messages.length === 0 ? (
            <div className="my-auto flex min-h-[180px] items-center justify-center">
              <div className="max-w-xs rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-center">
                <MessageCircle className="mx-auto mb-2 h-6 w-6 text-slate-400" />
                <p className="text-xs leading-relaxed text-slate-300">
                  مرحباً بك! يمكنك التواصل مع الإدارة الرسمية في أي وقت للحصول على المساعدة.
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-auto space-y-2.5">
              {messages.map((m) => {
              const fromMe = String(m.senderId) === String(currentUser.id);
              return (
                <div key={m.id} className={`flex ${fromMe ? 'justify-start' : 'justify-end'}`}>
                  <div className={`max-w-[85%] break-words [overflow-wrap:anywhere] ${fromMe ? 'rounded-es-md bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white shadow-[0_8px_22px_rgba(16,185,129,0.22)]' : 'rounded-ee-md border border-white/12 bg-white/10 text-white'}`}>
                    <div className="px-3.5 py-2 text-xs leading-relaxed sm:text-sm">{m.text}</div>
                    {m.audioDataUrl && (
                      <div className="px-3.5 pb-2">
                        <audio controls preload="none" src={m.audioDataUrl} className="h-9 w-56 max-w-full" aria-label={`رسالة صوتية ${m.audioDurationSec || ''} ثانية`} />
                      </div>
                    )}
                    <div className={`px-3.5 pb-1.5 text-[10px] ${fromMe ? 'text-violet-100' : 'text-slate-400'}`}>{formatMsgTime(m.createdAt)}</div>
                  </div>
                </div>
              );
              })}
            </div>
          )}
        </div>

        {/* Composer: compact */}
        <form onSubmit={handleSendReply} className="flex shrink-0 items-center gap-2 border-t border-amber-200/20 bg-[#070D33]/60 px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <input
            type="text"
            value={replyInput}
            onChange={(e) => setReplyInput(e.target.value)}
            placeholder="اكتب رسالتك هنا..."
            aria-label="نص الرسالة إلى الإدارة"
            className="h-11 min-w-0 flex-1 rounded-full border border-white/15 bg-black/55 px-4 text-sm text-white placeholder:text-slate-400 focus:border-amber-300 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void toggleRecording()}
            disabled={sending}
            className={`flex h-11 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-white cursor-pointer disabled:opacity-50 ${recording ? 'bg-red-600' : 'bg-violet-700'}`}
            aria-label={recording ? 'إيقاف التسجيل وإرسال الرسالة الصوتية' : 'تسجيل رسالة صوتية'}
          >
            {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {recording && <span className="text-xs font-bold">{recordSec}ث</span>}
          </button>
          <button
            type="submit"
            disabled={sending}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white cursor-pointer shadow-[0_8px_22px_rgba(16,185,129,0.28)] disabled:opacity-50"
            aria-label="إرسال"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </section>
    </div>
  );

};
