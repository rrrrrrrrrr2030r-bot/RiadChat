import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Compass,
  Crown,
  Diamond,
  Flame,
  Heart,
  MessageCircle,
  ImagePlus,
  Send,
  X,
  ShoppingBag,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { formatCompactNumber } from '../utils/format';
import { publicDisplayName } from '../utils/publicDisplay';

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
  const [momentImage, setMomentImage] = useState('');
  const momentFileRef = useRef<HTMLInputElement | null>(null);
  const pickMomentImage = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 900 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      setMomentImage(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); showToast('تعذر قراءة الصورة', 'error'); };
    img.src = url;
  };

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
    if ((!clean && !momentImage) || publishing) return;
    setPublishing(true);
    try {
      const data = await postsFetch('/api/posts', { method: 'POST', body: JSON.stringify({ content: clean, image: momentImage || undefined }) });
      if (Array.isArray(data.posts)) {
        setPosts(data.posts);
      } else if (data.post) {
        setPosts((old) => [data.post!, ...old]);
      }
      setNewPostText('');
      setMomentImage('');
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
    <div className="max-w-4xl mx-auto space-y-5 rounded-3xl bg-[#120B33] p-3 sm:p-4 min-h-[70vh]">
      {/* Header & Quick Shortcuts */}
      <div className="rounded-3xl bg-gradient-to-b from-[#2A1454] via-[#1B0F2E] to-[#120826] border border-amber-300/30 p-4 sm:p-5 shadow-[0_18px_40px_rgba(76,29,149,0.35)] space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-amber-500" />
            <h1 className="text-lg font-display font-extrabold text-amber-100">ساحة اللحظات والتفاعل</h1>
          </div>
          <span className="text-xs font-semibold text-amber-300">مباشر</span>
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
              className="rounded-xl bg-violet-50 hover:bg-violet-100/80 border border-violet-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-violet-800 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-violet-700" />
              <span>تحويل الأموال</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className="rounded-xl bg-violet-50 hover:bg-violet-100/80 border border-violet-200 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold text-violet-800 cursor-pointer"
            >
              <Flame className="w-4 h-4 text-violet-700" />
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
        <form onSubmit={handlePublishPost} className="flex items-center gap-2 pt-2 border-t border-white/10">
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
            placeholder="شارك لحظتك..."
            aria-label="نص المنشور الجديد"
            className="min-w-0 flex-1 h-11 px-3.5 rounded-full bg-white/10 border border-violet-300/25 text-xs sm:text-sm text-white placeholder:text-violet-200/60 focus:outline-none focus:ring-2 focus:ring-violet-400"
          />
          <input ref={momentFileRef} type="file" accept="image/*" className="hidden" aria-label="اختر صورة اللحظة" onChange={(e) => pickMomentImage(e.target.files?.[0])} />
          <button type="button" onClick={() => momentFileRef.current?.click()} aria-label="إضافة صورة للحظة" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-300 border border-amber-300/40 cursor-pointer">
            <ImagePlus className="w-5 h-5" />
          </button>
          <button
            type="submit"
            disabled={publishing}
            className="h-11 px-4 rounded-full bg-[#A21CAF] hover:bg-[#7C3AED] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{publishing ? 'جارٍ النشر' : 'نشر'}</span>
          </button>
        </form>
        {momentImage && (
          <div className="relative w-28">
            <img src={momentImage} alt="صورة اللحظة المختارة" className="h-20 w-28 rounded-2xl object-cover border border-amber-300/50" />
            <button type="button" onClick={() => setMomentImage('')} aria-label="إزالة صورة اللحظة" className="absolute -top-2 -left-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
        )}
      </div>

      {/* Moments Feed */}
      <div className="space-y-3.5">
        {loading ? (
          <p role="status" className="text-center text-xs text-violet-200 py-8">جارٍ تحميل المنشورات…</p>
        ) : (
          <>
            {posts.map((post) => {
              const liked = postLiked(post, currentUser.id);
              const canDelete = post.authorId === currentUser.id || isOwner;
              return (
                <article
                  key={post.id}
                  className="rounded-2xl bg-[#1B1344] border border-violet-400/25 p-4 sm:p-5 shadow-[0_10px_30px_rgba(20,8,60,0.35)] space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img loading="lazy" decoding="async"
                        src={post.authorAvatar}
                        alt={publicDisplayName(post.authorName)}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-display font-bold text-sm text-white break-words [overflow-wrap:anywhere]">
                            {publicDisplayName(post.authorName)}
                          </span>
                          <span>{post.authorFlag}</span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 font-mono-num text-[10px] font-bold">
                            Lv.{post.authorLevel}
                          </span>
                        </div>
                        <div className="text-[11px] text-violet-200/80">
                          ID:{post.authorId} · {formatPostTime(post.createdAt, post.time)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {post.roomId && (
                        <button
                          type="button"
                          onClick={() => setActiveRoomId(post.roomId!)}
                          className="flex min-h-[44px] items-center px-3 rounded-full bg-violet-500/20 hover:bg-violet-500/35 text-amber-200 border border-violet-300/30 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Flame className="w-3.5 h-3.5 text-amber-500" />
                          <span>دخول الغرفة</span>
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          aria-label="حذف المنشور"
                          className="flex h-11 w-11 items-center justify-center rounded-full text-violet-200 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="break-words [overflow-wrap:anywhere] text-sm text-violet-50 leading-relaxed">{post.content}</p>

                  {post.image && (
                    <img loading="lazy" decoding="async"
                      src={post.image}
                      alt={publicDisplayName(post.authorName)}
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
                      <span>ساحة مرح</span>
                    </span>
                  </div>
                  <div className="space-y-2">
                    {(post.comments || []).map((c) => (
                      <div key={c.id} className="flex gap-2 text-xs"><img loading="lazy" decoding="async" src={c.authorAvatar} alt={c.authorName} referrerPolicy="no-referrer" className="w-6 h-6 rounded-full object-cover shrink-0" /><span className="min-w-0 break-words [overflow-wrap:anywhere]"><b>{publicDisplayName(c.authorName)}:</b> {c.text}</span></div>
                    ))}
                    <form onSubmit={(e) => { e.preventDefault(); void handleAddComment(post.id); }} className="flex gap-2">
                      <input value={commentDrafts[post.id] || ''} onChange={(e) => setCommentDrafts((d) => ({ ...d, [post.id]: e.target.value }))} maxLength={200} placeholder="علّق..." aria-label="اكتب تعليقاً على المنشور" className="min-w-0 flex-1 h-11 px-3 rounded-full bg-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-violet-400" />
                      <button type="submit" className="h-11 px-3 rounded-full bg-violet-700 text-white text-xs font-bold">إرسال</button>
                    </form>
                  </div>
                </article>
              );
            })}
            {posts.length === 0 && (
              <p role="status" className="text-center text-xs text-violet-200 py-8">
                لا توجد منشورات بعد — كن أول من ينشر في الساحة.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
};
