import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, MessageCircle, Send, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { AVATAR_RIAD_PATH } from '../data/seedData';

interface ServerDirectMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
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
  const { state, currentUser, isApprovedAgent, setActiveTab, openWallet, showToast } = useApp();
  const [messages, setMessages] = useState<ServerDirectMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [replyInput, setReplyInput] = useState('');
  const [sending, setSending] = useState(false);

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
  const lastMsg = messages[messages.length - 1];

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = replyInput.trim().slice(0, 500);
    if (!clean || sending) return;
    setSending(true);
    try {
      const data = await messagesFetch<{ ok: boolean; message: ServerDirectMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ text: clean }),
      });
      if (data.message) setMessages((prev) => [...prev, data.message]);
      setReplyInput('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إرسال الرسالة', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Live System Banner (only when the owner set an announcement) */}
      {state.globalAnnouncement.trim() && (
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-full p-[1.5px] bg-gradient-to-tr from-violet-600 via-white to-purple-500 shadow-[0_2px_10px_rgba(124,58,237,0.2)] flex items-center justify-center shrink-0">
            <span className="w-full h-full rounded-full bg-white text-violet-600 flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </span>
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900">إعلان النظام المباشر</div>
            <div className="text-xs text-slate-500 truncate">{state.globalAnnouncement}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => (isApprovedAgent ? setActiveTab('agencies') : openWallet('gold'))}
          className="px-3.5 py-2 rounded-full bg-[#15D16B] hover:bg-[#12B95E] text-white text-xs font-bold cursor-pointer shrink-0"
        >
          شحن الآن
        </button>
      </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Threads List */}
        <section className="lg:col-span-5 rounded-2xl bg-white border border-slate-200/80 p-3 space-y-2 shadow-xs">
          <div className="px-2 py-1.5 flex items-center justify-between border-b border-slate-100">
            <h1 className="text-sm font-display font-extrabold text-slate-900 flex items-center gap-1.5">
              <MessageCircle className="w-4 h-4 text-emerald-500" />
              <span>الرسائل والمحادثات</span>
            </h1>
            <span className="text-[11px] text-slate-400 font-mono-num">1 محادثات</span>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              className="w-full rounded-xl p-2.5 flex items-center justify-between gap-3 text-right transition-colors cursor-pointer bg-emerald-50 border border-emerald-200"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={AVATAR_RIAD_PATH}
                  alt="إدارة رياض الرسمية"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover shrink-0 border-2 border-white ring-2 ring-violet-600"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                      إدارة رياض الرسمية
                    </span>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {lastMsg?.text || 'مرحباً بك! يمكنك التواصل مع الإدارة الرسمية في أي وقت للحصول على المساعدة.'}
                  </div>
                </div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className="text-[10px] text-slate-400">{lastMsg ? formatMsgTime(lastMsg.createdAt) : 'الآن'}</span>
              </div>
            </button>
          </div>
        </section>

        {/* Active Conversation */}
        <section className="lg:col-span-7 rounded-2xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between min-h-[340px] shadow-xs">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <img
                  src={AVATAR_RIAD_PATH}
                  alt="إدارة رياض الرسمية"
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-cover border border-slate-200"
                />
                <div>
                  <div className="font-display font-bold text-sm text-slate-900">
                    إدارة رياض الرسمية
                  </div>
                  <div className="text-[11px] text-emerald-600 font-semibold">
                    إشعارات النظام · ID:900
                  </div>
                </div>
              </div>
              <CheckCheck className="w-4 h-4 text-emerald-500" />
            </div>

            <div className="py-4 space-y-3 max-h-[240px] overflow-y-auto">
              {loading ? (
                <div className="text-center text-xs text-slate-400 py-8">جارِ تحميل الرسائل…</div>
              ) : messages.length === 0 ? (
                <div className="text-center text-xs text-slate-400 py-8">
                  مرحباً بك! يمكنك التواصل مع الإدارة الرسمية في أي وقت للحصول على المساعدة.
                </div>
              ) : (
                messages.map((m) => {
                  const fromMe = String(m.senderId) === String(currentUser.id);
                  return (
                    <div key={m.id} className={`flex flex-col ${fromMe ? 'items-start' : 'items-end'}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-relaxed ${
                          fromMe ? 'bg-[#15D16B] text-white' : 'bg-slate-100 text-slate-800'
                        }`}
                      >
                        {m.text}
                      </div>
                      <span className="text-[10px] text-slate-400 mt-1 px-1">{formatMsgTime(m.createdAt)}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <form onSubmit={handleSendReply} className="pt-3 border-t border-slate-100 flex items-center gap-2">
            <input
              type="text"
              value={replyInput}
              onChange={(e) => setReplyInput(e.target.value)}
              placeholder="اكتب رسالتك هنا..."
              className="flex-1 h-11 px-4 rounded-full bg-slate-100 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            <button
              type="submit"
              disabled={sending}
              className="w-11 h-11 rounded-full bg-[#15D16B] hover:bg-[#12B95E] text-white flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
              aria-label="إرسال"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
