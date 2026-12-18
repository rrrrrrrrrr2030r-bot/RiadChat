import React, { useCallback, useEffect, useState } from 'react';
import {
  Compass,
  Crown,
  Diamond,
  Flame,
  Heart,
  MessageCircle,
  Send,
  ShoppingBag,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { formatCompactNumber } from '../utils/format';

interface SquarePost {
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
  likedBy?: string[];
  comments?: { id: string; authorId: string; authorName: string; authorAvatar: string; text: string; createdAt: string }[];
  liked?: boolean;
  createdAt?: string;
  time?: string;
}

function formatPostTime(createdAt?: string, fallback?: string): string {
  if (!createdAt) return fallback || 'الآن';
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return fallback || 'الآن';
  const diff = Date.now() - t;
  if (diff < 60_000) return 'الآن';
  if (diff < 3_600_000) return `قبل ${Math.max(1, Math.floor(diff / 60_000))} دقيقة`;
  if (diff < 86_400_000) return `قبل ${Math.max(1, Math.floor(diff / 3_600_000))} ساعة`;
  return new Date(createdAt).toLocaleDateString('ar-YE', {
    day: 'numeric',
    month: 'short',
  });
}

function postLiked(post: SquarePost, currentUserId: string): boolean {
  if (typeof post.liked === 'boolean') return post.liked;
  return Array.isArray(post.likedBy) && post.likedBy.includes(currentUserId);
}

async function postsFetch(path: string, init?: RequestInit): Promise<{ ok?: boolean; posts?: SquarePost[]; post?: SquarePost; error?: string }> {
  const res = await fetch(resolveApiUrl(path), {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    posts?: SquarePost[];
    post?: SquarePost;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'تعذر الاتصال بالخادم');
  return data;
}

export const SquareView: React.FC = () => {
  const { currentUser, isApprovedAgent, setActiveTab, setActiveRoomId, openWallet, showToast } = useAppSelector(
    ({ currentUser, isApprovedAgent, setActiveTab, setActiveRoomId, openWallet, showToast }) => ({ currentUser, isApprovedAgent, setActiveTab, setActiveRoomId, openWallet, showToast }),
    shallowEqual
  );
  const [posts, setPosts] = useState<SquarePost[]>([]);
  const [newPostText, setNewPostText] = useState('');
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);

  const loadPosts = useCallback(async () => {
    try {
      const data = await postsFetch('/api/posts', { method: 'GET', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      if (Array.isArray(data.posts)) setPosts(data.posts);
    } catch {
      showToast('تعذر تحميل المنشورات', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  const handleToggleLike = async (id: string) => {
    const prev = posts.find((p) => p.id === id);
    if (!prev) return;
    const wasLiked = postLiked(prev, currentUser.id);
    setPosts((old) =>
      old.map((p) =>
        p.id === id
          ? { ...p, likes: wasLiked ? Math.max(0, p.likes - 1) : p.likes + 1, liked: !wasLiked, likedBy: Array.isArray(p.likedBy) ? (wasLiked ? p.likedBy.filter((x) => x !== currentUser.id) : [...p.likedBy, currentUser.id]) : undefined }
          : p
      )
    );
    try {
      const data = await postsFetch(`/api/posts/${encodeURIComponent(id)}/like`, { method: 'POST', body: '{}' });
      if (data.post) setPosts((old) => old.map((p) => (p.id === id ? data.post! : p)));
    } catch {
      showToast('تعذر تحديث الإعجاب', 'error');
      setPosts((old) => old.map((p) => (p.id === id ? prev : p)));
    }
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPostText.trim().slice(0, 500);
    if (!clean || publishing) return;
    setPublishing(true);
    try {
      const data = await postsFetch('/api/posts', { method: 'POST', body: JSON.stringify({ content: clean }) });
      if (Array.isArray(data.posts)) {
        setPosts(data.posts);
      } else if (data.post) {
        setPosts((old) => [data.post!, ...old]);
      }
      setNewPostText('');
      showToast('تم نشر مشاركتك في الساحة بنجاح!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر نشر المنشور', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleDeletePost = async (id: string) => {
    const prevList = posts;
    setPosts((old) => old.filter((p) => p.id !== id));
    try {
      const data = await postsFetch(`/api/posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (Array.isArray(data.posts)) setPosts(data.posts);
      showToast('تم حذف المنشور', 'success');
    } catch (err) {
      setPosts(prevList);
      showToast(err instanceof Error ? err.message : 'تعذر حذف المنشور', 'error');
    }
  };

  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const handleAddComment = async (id: string) => {
    const text = (commentDrafts[id] || '').trim().slice(0, 200);
    if (!text) return;
    try {
      const data = await postsFetch(`/api/posts/${encodeURIComponent(id)}/comment`, { method: 'POST', body: JSON.stringify({ text }) });
      if (data.post) setPosts((old) => old.map((p) => (p.id === id ? data.post! : p)));
      setCommentDrafts((d) => ({ ...d, [id]: '' }));
    } catch { showToast('تعذر إرسال التعليق', 'error'); }
  };

  const isOwner = currentUser.id === '900' || currentUser.role === 'OWNER' || Boolean(currentUser.isAdmin);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Header & Quick Shortcuts */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-emerald-500" />
            <h1 className="text-lg font-display font-extrabold text-slate-900">ساحة اللحظات والتفاعل</h1>
          </div>
          <span className="text-xs font-semibold text-emerald-600">مباشر</span>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => openWallet('gold')}
            className="rounded-xl bg-amber-50 hover:bg-amber-100/80 border border-amber-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-amber-800 cursor-pointer"
          >
            <Diamond className="w-4 h-4 text-amber-500" />
            <span>المحفظة والشحن</span>
          </button>
          {isApprovedAgent ? (
            <button
              type="button"
              onClick={() => setActiveTab('agencies')}
              className="rounded-xl bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-800 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>تحويل الأموال</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className="rounded-xl bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-800 cursor-pointer"
            >
              <Flame className="w-4 h-4 text-emerald-600" />
              <span>الغرف المباشرة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('store')}
            className="rounded-xl bg-violet-50 hover:bg-violet-100/80 border border-violet-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-violet-800 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4 text-violet-600" />
            <span>المتجر الملكي</span>
          </button>
        </div>

        {/* Compose Post */}
        <form onSubmit={handlePublishPost} className="flex items-center gap-2 pt-2 border-t border-slate-100">
          <img loading="lazy" decoding="async"
            src={currentUser.avatar}
            alt={currentUser.name}
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200"
          />
          <input
            type="text"
            value={newPostText}
            onChange={(e) => setNewPostText(e.target.value)}
            maxLength={500}
            placeholder="شارك لحظتك أو أعلن عن غرفتك في الساحة..."
            aria-label="نص المنشور الجديد"
            className="flex-1 h-11 px-3.5 rounded-full bg-slate-100 text-xs sm:text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
          <button
            type="submit"
            disabled={publishing}
            className="h-11 px-4 rounded-full bg-[#A21CAF] hover:bg-[#12B95E] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{publishing ? 'جارٍ النشر' : 'نشر'}</span>
          </button>
        </form>
      </div>

      {/* Moments Feed */}
      <div className="space-y-3.5">
        {loading ? (
          <p role="status" className="text-center text-xs text-slate-600 py-8">جارٍ تحميل المنشورات…</p>
        ) : (
          <>
            {posts.map((post) => {
              const liked = postLiked(post, currentUser.id);
              const canDelete = post.authorId === currentUser.id || isOwner;
              return (
                <article
                  key={post.id}
                  className="rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img loading="lazy" decoding="async"
                        src={post.authorAvatar}
                        alt={post.authorName}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-display font-bold text-sm text-slate-900 truncate">
                            {post.authorName}
                          </span>
                          <span>{post.authorFlag}</span>
                          <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 font-mono-num text-[10px] font-bold">
                            Lv.{post.authorLevel}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          ID:{post.authorId} · {formatPostTime(post.createdAt, post.time)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {post.roomId && (
                        <button
                          type="button"
                          onClick={() => setActiveRoomId(post.roomId!)}
                          className="flex min-h-[44px] items-center px-3 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Flame className="w-3.5 h-3.5 text-emerald-500" />
                          <span>دخول الغرفة</span>
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          aria-label="حذف المنشور"
                          className="flex h-11 w-11 items-center justify-center rounded-full text-slate-600 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="break-words [overflow-wrap:anywhere] text-sm text-slate-700 leading-relaxed">{post.content}</p>

                  {post.image && (
                    <img loading="lazy" decoding="async"
                      src={post.image}
                      alt={post.authorName}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-64 object-cover rounded-2xl border border-slate-100"
                    />
                  )}

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(post.id)}
                        aria-pressed={liked}
                        aria-label={liked ? 'إلغاء الإعجاب بالمنشور' : 'الإعجاب بالمنشور'}
                        className={`flex min-h-[44px] items-center gap-1.5 font-semibold cursor-pointer ${
                          liked ? 'text-rose-500' : 'hover:text-rose-500'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${liked ? 'fill-rose-500' : ''}`} />
                        <span className="font-mono-num">{formatCompactNumber(post.likes)}</span>
                      </button>
                      <span className="flex items-center gap-1 text-slate-600">
                        <MessageCircle className="w-4 h-4" />
                        <span>{(post.comments || []).length} تعليق</span>
                      </span>
                    </div>
                    <span className="flex items-center gap-1 text-amber-500 font-semibold">
                      <Crown className="w-3.5 h-3.5" />
                      <span>ساحة رياض</span>
                    </span>
                  </div>
                  <div className="space-y-2">
                    {(post.comments || []).map((c) => (
                      <div key={c.id} className="flex gap-2 text-xs"><img loading="lazy" decoding="async" src={c.authorAvatar} alt={c.authorName} referrerPolicy="no-referrer" className="w-6 h-6 rounded-full object-cover shrink-0" /><span className="min-w-0 break-words [overflow-wrap:anywhere]"><b>{c.authorName}:</b> {c.text}</span></div>
                    ))}
                    <form onSubmit={(e) => { e.preventDefault(); void handleAddComment(post.id); }} className="flex gap-2">
                      <input value={commentDrafts[post.id] || ''} onChange={(e) => setCommentDrafts((d) => ({ ...d, [post.id]: e.target.value }))} maxLength={200} placeholder="علّق..." aria-label="اكتب تعليقاً على المنشور" className="min-w-0 flex-1 h-11 px-3 rounded-full bg-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                      <button type="submit" className="h-11 px-3 rounded-full bg-emerald-700 text-white text-xs font-bold">إرسال</button>
                    </form>
                  </div>
                </article>
              );
            })}
            {posts.length === 0 && (
              <p role="status" className="text-center text-xs text-slate-600 py-8">
                لا توجد منشورات بعد — كن أول من ينشر في الساحة.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
};
