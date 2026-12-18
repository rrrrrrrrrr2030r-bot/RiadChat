import React, { useEffect, useRef, useState } from 'react';
import { X, Dices, Layers, Sparkles, Flag } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { useFocusTrap } from '../hooks/useFocusTrap';

export type CardGameKind = 'uno' | 'domino' | 'baloot' | 'okey' | 'jackaroo';
export const CARD_PRIZES: Record<CardGameKind, number> = { uno: 100000, domino: 150000, baloot: 200000, okey: 120000, jackaroo: 300000 };
export const CARD_NAMES: Record<CardGameKind, string> = { uno: 'أونو الألوان', domino: 'دومينو الحجر', baloot: 'بلوت النقاط', okey: 'أوكي الأزواج', jackaroo: 'سباق الجاكارو' };

const COLORS = ['🔴', '🔵', '🟢', '🟡'];
const shuffle = <T,>(a: T[]): T[] => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const dice = () => 1 + Math.floor(Math.random() * 6);

export const CardGamesModal: React.FC<{ kind: CardGameKind; onClose: () => void }> = ({ kind, onClose }) => {
  const { showToast } = useAppSelector(
    ({ showToast }) => ({ showToast }),
    shallowEqual
  );
  // Slice 23: focus trap; Escape closes (close buttons already do).
  const trapRef = useFocusTrap(true, onClose);
  const [message, setMessage] = useState('ابدأ اللعب — ضد الكمبيوتر، دورك أولًا');
  const [busy, setBusy] = useState(false);
  const [won, setWon] = useState(false);
  const timer = useRef<number | null>(null);
  const sessionRef = useRef<string>('');

  // UNO-like
  const [unoHand, setUnoHand] = useState<{ c: number; n: number }[]>([]);
  const [unoCpu, setUnoCpu] = useState(5);
  const [unoTop, setUnoTop] = useState<{ c: number; n: number } | null>(null);
  const [unoDeck, setUnoDeck] = useState<{ c: number; n: number }[]>([]);

  // Domino
  const [domHand, setDomHand] = useState<[number, number][]>([]);
  const [domCpu, setDomCpu] = useState<[number, number][]>([]);
  const [domBoard, setDomBoard] = useState<[number, number][]>([]);

  // Baloot simplified
  const [balHand, setBalHand] = useState<{ s: number; r: number }[]>([]);
  const [balCpu, setBalCpu] = useState<{ s: number; r: number }[]>([]);
  const [balScore, setBalScore] = useState(0);
  const [balCpuScore, setBalCpuScore] = useState(0);
  const [balRound, setBalRound] = useState(1);

  // Okey
  const [okeyHand, setOkeyHand] = useState<number[]>([]);
  const [okeyScore, setOkeyScore] = useState(0);
  const [okeyCpu, setOkeyCpu] = useState(0);

  // Jackaroo
  const [jackPos, setJackPos] = useState<number[]>([0, 0]);
  const [jackCpu, setJackCpu] = useState<number[]>([0, 0]);
  const [jackDice, setJackDice] = useState(0);

  const claimPrize = async () => {
    if (won) return;
    setWon(true);
    try {
      const res = await fetch(resolveApiUrl('/api/games/card-prize'), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game: kind, sessionId: sessionRef.current }) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; won?: boolean; prizeGold?: number; error?: string };
      if (data.ok && data.won) showToast(`فوز! +${(data.prizeGold || CARD_PRIZES[kind]).toLocaleString('en-US')} ذهبية أُضيفت لحسابك من السيرفر 🎉`, 'success');
      else if (data.ok) showToast('لم يحالفك الحظ هذه المرة — جرّب جولة جديدة', 'info');
      else showToast(data.error || 'تعذر صرف الجائزة', 'error');
    } catch { showToast('تعذر الاتصال بالسيرفر لصرف الجائزة', 'error'); }
  };

  const start = () => {
    setWon(false); setBusy(false);
    sessionRef.current = '';
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/games/card-prize/start'), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game: kind }) });
        const data = (await res.json().catch(() => ({}))) as { sessionId?: string };
        if (data.sessionId) sessionRef.current = data.sessionId;
      } catch { /* claim will report a missing session */ }
    })();
    if (kind === 'uno') {
      const deck = shuffle(COLORS.flatMap((_, c) => Array.from({ length: 10 }, (_, n) => ({ c, n }))));
      setUnoHand(deck.slice(0, 5)); setUnoDeck(deck.slice(5)); setUnoTop(deck[deck.length - 1]); setUnoCpu(5);
      setMessage('العب ورقة تطابق اللون أو الرقم، أو اسحب من الرزمة');
    } else if (kind === 'domino') {
      const all: [number, number][] = [];
      for (let i = 0; i <= 6; i++) for (let j = i; j <= 6; j++) all.push([i, j]);
      const d = shuffle(all);
      setDomHand(d.slice(0, 7)); setDomCpu(d.slice(7, 14)); setDomBoard([d[14]]);
      setMessage('العب حجرًا يطابق أحد الطرفين');
    } else if (kind === 'baloot') {
      const deck = shuffle(Array.from({ length: 4 }, (_, s) => Array.from({ length: 8 }, (_, i) => ({ s, r: 7 + i }))).flat());
      setBalHand(deck.slice(0, 3)); setBalCpu(deck.slice(3, 6)); setBalScore(0); setBalCpuScore(0); setBalRound(1);
      setMessage('الجولة 1: اختر ورقتك الأعلى — الأعلى يفوز بالجولة');
    } else if (kind === 'okey') {
      setOkeyHand(shuffle(Array.from({ length: 39 }, (_, i) => (i % 13) + 1)).slice(0, 7));
      setOkeyScore(0); setOkeyCpu(0);
      setMessage('اختر حجرًا يطابق حجرًا في يدك لتكوين زوج — أول من يكوّن 3 أزواج يفوز');
    } else {
      setJackPos([0, 0]); setJackCpu([0, 0]); setJackDice(0);
      setMessage('ارمِ النرد: 6 للخروج من البيت، والوصول لـ20 للفوز (حجران)');
    }
  };

  useEffect(() => { start(); return () => { if (timer.current) window.clearTimeout(timer.current); }; }, [kind]);

  const playUno = (idx: number) => {
    if (busy || !unoTop) return;
    const card = unoHand[idx];
    if (card.c !== unoTop.c && card.n !== unoTop.n) { setMessage('لا تطابق — اسحب من الرزمة'); return; }
    const nh = unoHand.filter((_, i) => i !== idx);
    setUnoHand(nh); setUnoTop(card);
    if (nh.length === 0) { setMessage('فزت! أفرغت يدك أولًا 🎉'); void claimPrize(); return; }
    setBusy(true);
    timer.current = window.setTimeout(() => {
      setUnoCpu((c) => Math.max(0, c - 1));
      setUnoDeck((d) => d.length ? d.slice(1) : d);
      setMessage('دورك مجددًا'); setBusy(false);
      if (unoCpu <= 1) setMessage('الكمبيوتر أفرغ يده — حاول جولة جديدة');
    }, 800);
  };
  const drawUno = () => {
    if (busy || unoDeck.length === 0) return;
    setUnoHand((h) => [...h, unoDeck[0]]); setUnoDeck((d) => d.slice(1));
    setMessage('سحبت ورقة — العبها إن طابقت أو انتظر دور الكمبيوتر');
  };

  const playDomino = (idx: number) => {
    if (busy || domBoard.length === 0) return;
    const tile = domHand[idx];
    const left = domBoard[0][0], right = domBoard[domBoard.length - 1][1];
    let nb: [number, number][] | null = null;
    if (tile[0] === right || tile[1] === right) nb = [...domBoard, tile[0] === right ? tile : [tile[1], tile[0]]];
    else if (tile[0] === left || tile[1] === left) nb = [tile[1] === left ? tile : [tile[1], tile[0]], ...domBoard];
    if (!nb) { setMessage('هذا الحجر لا يطابق الطرفين'); return; }
    const nh = domHand.filter((_, i) => i !== idx);
    setDomHand(nh); setDomBoard(nb);
    if (nh.length === 0) { setMessage('فزت! وضعت كل أحجارك 🎉'); void claimPrize(); return; }
    setBusy(true);
    timer.current = window.setTimeout(() => {
      setDomCpu((c) => c.slice(1));
      setMessage('دورك'); setBusy(false);
      if (domCpu.length <= 1) setMessage('الكمبيوتر أفرغ أحجاره — جولة جديدة');
    }, 800);
  };

  const playBaloot = (idx: number) => {
    if (balHand.length === 0) return;
    const mine = balHand[idx];
    const cpu = balCpu[0] || { s: 0, r: 7 };
    const win = mine.r > cpu.r || (mine.r === cpu.r && mine.s >= cpu.s);
    const ns = win ? balScore + 1 : balScore;
    const nc = win ? balCpuScore : balCpuScore + 1;
    setBalScore(ns); setBalCpuScore(nc);
    const deck = shuffle(Array.from({ length: 4 }, (_, s) => Array.from({ length: 8 }, (_, i) => ({ s, r: 7 + i }))).flat());
    setBalHand(deck.slice(0, 3)); setBalCpu(deck.slice(3, 6));
    if (balRound >= 5) {
      if (ns > nc) { setMessage(`فزت ${ns}–${nc} 🎉`); void claimPrize(); }
      else setMessage(`خسرت ${ns}–${nc} — جولة جديدة`);
      setBalRound(1);
    } else { setBalRound(balRound + 1); setMessage(`الجولة ${balRound + 1}: أنت ${ns} · الكمبيوتر ${nc}`); }
  };

  const playOkey = (idx: number) => {
    const v = okeyHand[idx];
    const pair = okeyHand.some((x, i) => i !== idx && x === v);
    if (!pair) { setMessage('هذا الحجر بلا زوج في يدك'); return; }
    const ns = okeyScore + 1;
    setOkeyScore(ns);
    setOkeyHand((h) => [...h.filter((_, i) => i !== idx), 1 + Math.floor(Math.random() * 13)]);
    if (ns >= 3) { setMessage('فزت! 3 أزواج أولًا 🎉'); void claimPrize(); return; }
    setOkeyCpu((c) => c + (Math.random() > 0.5 ? 1 : 0));
    setMessage(`زوج! أنت ${ns} · الكمبيوتر ${okeyCpu}`);
  };

  const rollJackaroo = () => {
    const d = dice();
    setJackDice(d);
    const np = jackPos.map((pos) => {
      if (pos === 0 && d !== 6) return 0;
      const next = pos === 0 ? 1 : pos + d;
      return next > 20 ? pos : next;
    });
    setJackPos(np);
    if (np.every((p) => p >= 20)) { setMessage('فزت! وصلت الحجران للنهاية 🎉'); void claimPrize(); return; }
    timer.current = window.setTimeout(() => {
      const cd = dice();
      setJackCpu((c) => c.map((pos) => (pos === 0 && cd !== 6 ? 0 : Math.min(20, pos === 0 ? 1 : pos + cd))));
      setMessage(`رميت ${d} · الكمبيوتر رمى ${cd} — دورك`);
    }, 700);
  };

  return (
    <div ref={trapRef} className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label={CARD_NAMES[kind]}>
      <div className="w-full max-w-lg rounded-3xl bg-white p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-display font-extrabold text-slate-900 flex items-center gap-2"><Dices className="w-5 h-5 text-violet-600" /> {CARD_NAMES[kind]} <span className="text-xs text-slate-400">· الجائزة {CARD_PRIZES[kind].toLocaleString('en-US')} ذهبية من السيرفر</span></h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-slate-100"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-slate-600 bg-violet-50 border border-violet-200 rounded-xl px-3 py-2">{message}</p>

        {kind === 'uno' && (
          <div className="space-y-3">
            <div className="text-sm">الورقة العليا: <span className="text-2xl">{unoTop ? COLORS[unoTop.c] : ''} {unoTop?.n}</span> · الكمبيوتر: {unoCpu} ورقة</div>
            <div className="flex flex-wrap gap-2">{unoHand.map((c, i) => <button key={i} onClick={() => playUno(i)} className="px-3 py-4 rounded-xl bg-slate-900 text-white font-bold">{COLORS[c.c]} {c.n}</button>)}</div>
            <button onClick={drawUno} className="px-4 py-2 rounded-xl bg-slate-100 font-bold text-sm">سحب ورقة ({unoDeck.length})</button>
          </div>
        )}
        {kind === 'domino' && (
          <div className="space-y-3">
            <div className="text-sm">اللوح: {domBoard.map((t, i) => <span key={i} className="inline-block px-2 py-1 m-0.5 rounded bg-amber-100 text-xs font-bold">[{t[0]}|{t[1]}]</span>)}</div>
            <div className="flex flex-wrap gap-2">{domHand.map((t, i) => <button key={i} onClick={() => playDomino(i)} className="px-3 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold">[{t[0]}|{t[1]}]</button>)}</div>
            <div className="text-xs text-slate-500">الكمبيوتر: {domCpu.length} حجرًا</div>
          </div>
        )}
        {kind === 'baloot' && (
          <div className="space-y-3">
            <div className="text-sm">الجولة {balRound}/5 · أنت {balScore} · الكمبيوتر {balCpuScore}</div>
            <div className="flex gap-2">{balHand.map((c, i) => <button key={i} onClick={() => playBaloot(i)} className="px-4 py-3 rounded-xl bg-emerald-700 text-white font-bold text-sm">{['♠','♥','♦','♣'][c.s]} {c.r}</button>)}</div>
          </div>
        )}
        {kind === 'okey' && (
          <div className="space-y-3">
            <div className="text-sm flex items-center gap-2"><Sparkles className="w-4 h-4 text-amber-500" /> أزواجك: {okeyScore}/3 · الكمبيوتر: {okeyCpu}/3</div>
            <div className="flex flex-wrap gap-2">{okeyHand.map((v, i) => <button key={i} onClick={() => playOkey(i)} className="w-12 h-14 rounded-xl bg-violet-700 text-white font-black">{v}</button>)}</div>
          </div>
        )}
        {kind === 'jackaroo' && (
          <div className="space-y-3">
            <div className="text-sm">حجرانك: {jackPos.join(' · ')} /20 · الكمبيوتر: {jackCpu.join(' · ')}</div>
            <button onClick={rollJackaroo} className="px-5 py-3 rounded-2xl bg-rose-600 text-white font-extrabold flex items-center gap-2"><Flag className="w-4 h-4" /> رمي النرد {jackDice ? `(${jackDice})` : ''}</button>
            <div className="h-3 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-rose-500 transition-all" style={{ width: `${(jackPos[0] / 20) * 100}%` }} /></div>
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button onClick={start} className="flex-1 h-11 rounded-2xl bg-violet-600 text-white font-bold">جولة جديدة</button>
          <button onClick={onClose} className="h-11 px-5 rounded-2xl bg-slate-100 font-bold">إغلاق</button>
        </div>
        <p className="text-[11px] text-slate-400 flex items-center gap-1"><Layers className="w-3 h-3" /> لعب أصلي بحقوق رياض شات ضد الكمبيوتر داخل الغرفة — الجائزة تُصرف من السيرفر وتُحفظ في Postgres.</p>
      </div>
    </div>
  );
};
