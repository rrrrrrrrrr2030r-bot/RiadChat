import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Gift,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { APP_ICON_PATH } from '../data/seedData';
import { isSupabaseConfigured } from '../lib/supabase';
import { useResolveInviteQuery } from '../hooks/useServerQueries';
import { resolveApiUrl } from '../utils/apiBase';
import { OwnerRecoveryView } from './OwnerRecoveryView';
import { LegalView, type LegalDocKind } from './LegalView';

type AuthMode = 'login' | 'register';
type AuthMethod = 'email' | 'emailCode' | 'phone';

export const AuthScreen: React.FC = () => {
  const {
    pendingReferralCode,
    loginWithEmail,
    registerWithEmail,
    sendEmailCode,
    verifyEmailCode,
    sendPhoneOtp,
    verifyPhoneOtp,
    loginWithGoogle,
    loginWithFacebook,
    claimOwnerPassword,
  } = useApp();

  const [mode, setMode] = useState<AuthMode>(() =>
    pendingReferralCode ? 'register' : 'login'
  );
  const [method, setMethod] = useState<AuthMethod>('email');

  // Email & Password fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [referralInput, setReferralInput] = useState(pendingReferralCode || '');

  const [previewOtpHint, setPreviewOtpHint] = useState<string | null>(null);

  // Email-code fields (passwordless login by email OTP)
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailCodeValue, setEmailCodeValue] = useState('');
  const [countryCode, setCountryCode] = useState('+967');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneCodeSent, setPhoneCodeSent] = useState(false);
  const [phoneCodeValue, setPhoneCodeValue] = useState('');


  // Screens: home (social buttons + email/email-code circles) -> email/emailCode form
  const [screen, setScreen] = useState<'home' | 'email' | 'emailCode' | 'phone'>('home');
  const [legalDoc, setLegalDoc] = useState<LegalDocKind | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [ownerClaimRequired, setOwnerClaimRequired] = useState(false);
  const [ownerClaimOpen, setOwnerClaimOpen] = useState(false);
  const [ownerClaimIdentifier, setOwnerClaimIdentifier] = useState('');
  const [ownerClaimPassword, setOwnerClaimPassword] = useState('');
  const [ownerRecoveryOpen, setOwnerRecoveryOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash === '#owner-recovery' ||
      window.location.pathname.toLowerCase().endsWith('/owner-recovery')
    );
  });
  const { data: invitePreview = null } = useResolveInviteQuery(pendingReferralCode);

  useEffect(() => {
    const syncRecoveryHash = () => {
      const open =
        window.location.hash === '#owner-recovery' ||
        window.location.pathname.toLowerCase().endsWith('/owner-recovery');
      setOwnerRecoveryOpen(open);
    };
    window.addEventListener('hashchange', syncRecoveryHash);
    return () => window.removeEventListener('hashchange', syncRecoveryHash);
  }, []);

  const closeOwnerRecovery = () => {
    setOwnerRecoveryOpen(false);
    try {
      if (window.location.hash === '#owner-recovery') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // Ignore history restriction
    }
  };

  useEffect(() => {
    let active = true;
    fetch(resolveApiUrl('/api/health'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ownerPasswordClaimRequired?: boolean } | null) => {
        if (active && data?.ownerPasswordClaimRequired) {
          setOwnerClaimRequired(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const code = (pendingReferralCode || '').trim();
    if (!code) return;
    setReferralInput(code);
    setMode('register');
  }, [pendingReferralCode]);

  const handleOwnerClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res = await claimOwnerPassword(ownerClaimIdentifier, ownerClaimPassword);
      if (!res.ok) {
        setErrorText(res.error || 'تعذر تفعيل كلمة مرور المالك');
      } else {
        setOwnerClaimOpen(false);
        setOwnerClaimRequired(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await registerWithEmail(name, email, password, referralInput)
          : await loginWithEmail(email, password);
      if (!res.ok) {
        if (String(res.error || '').includes('مسجل مسبقاً')) {
          setMode('login');
          setErrorText('هذا البريد مسجل مسبقاً — سجّل دخول بكلمة المرور.');
        } else {
          setErrorText(res.error || 'تعذر إكمال العملية، تحقق من البيانات');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res = await sendEmailCode(email, name || undefined);
      if (!res.ok) {
        setErrorText(res.error || 'تعذر إرسال رمز التحقق إلى البريد');
        return;
      }
      setEmailCodeSent(true);
      setPreviewOtpHint(res.previewOtp || null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res = await verifyEmailCode(email, emailCodeValue, name, referralInput);
      if (!res.ok) {
        setErrorText(res.error || 'رمز التحقق غير صحيح');
      }
    } finally {
      setSubmitting(false);
    }
  };


  const fullPhone = () => `${countryCode}${phoneNumber.replace(/\D/g, '').replace(/^0+/, '')}`;

  const handleSendPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res = await sendPhoneOtp(fullPhone());
      if (!res.ok) {
        setErrorText(
          (res.error || 'تعذر إرسال رمز الهاتف') +
            ' — يمكنك الدخول بكود البريد أو البريد وكلمة المرور بدلاً من ذلك.'
        );
        return;
      }
      setPhoneCodeSent(true);
      setPreviewOtpHint(res.previewOtp || null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      const res = await verifyPhoneOtp(fullPhone(), phoneCodeValue, name, referralInput);
      if (!res.ok) setErrorText(res.error || 'رمز التحقق غير صحيح');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setErrorText(null);
    // Verified social sign-in only via Supabase OAuth. Never fabricate an
    // account from a hand-typed email/name (no random/direct entry).
    if (!isSupabaseConfigured) {
      setErrorText('الدخول عبر جوجل غير مفعّل في الخادم حالياً — استخدم كود البريد أو البريد وكلمة المرور');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginWithGoogle({ referralCode: referralInput });
      if (!res.ok) {
        if (String(res.error || '').includes('مسجل مسبقاً')) {
          setMode('login');
          setScreen('email');
          setErrorText('هذا البريد مسجل بالبريد وكلمة المرور — سجّل دخول بكلمة المرور.');
        } else {
          setErrorText(res.error || 'تعذر تسجيل الدخول عبر جوجل');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleFacebookClick = async () => {
    setErrorText(null);
    if (!isSupabaseConfigured) {
      setErrorText('الدخول عبر فيسبوك غير مفعّل في الخادم حالياً — استخدم كود البريد أو البريد وكلمة المرور');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginWithFacebook({ referralCode: referralInput });
      if (!res.ok) {
        if (String(res.error || '').includes('مسجل مسبقاً')) {
          setMode('login');
          setScreen('email');
          setErrorText('هذا البريد مسجل بالبريد وكلمة المرور — سجّل دخول بكلمة المرور.');
        } else {
          setErrorText(res.error || 'تعذر الدخول عبر فيسبوك');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (ownerRecoveryOpen) {
    return <OwnerRecoveryView onBack={closeOwnerRecovery} />;
  }

  const goHome = () => setScreen('home');
  const goEmail = () => {
    setMethod('email');
    setScreen('email');
  };
  const goEmailCode = () => {
    setMethod('emailCode');
    setScreen('emailCode');
  };
  const goPhone = () => {
    setMethod('phone');
    setScreen('phone');
    setErrorText(null);
  };

  const googleIcon = (
    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );

  const facebookIcon = (
    <svg className="w-5 h-5 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.85c0-2.52 1.49-3.91 3.78-3.91 1.09 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.88h2.77l-.44 2.91h-2.33V22c4.78-.76 8.43-4.92 8.43-9.94z" />
    </svg>
  );

  const lightInput =
    'w-full min-h-[48px] rounded-xl bg-slate-50 border border-slate-300 focus:border-teal-500 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none px-4 py-2';
  const lightIconInput = lightInput + ' pr-11';
  const lightError =
    'rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-2.5 text-xs font-bold text-rose-700';

  return (
    <div
      dir="rtl"
      className="min-h-screen w-full flex flex-col items-center px-5 py-8 text-slate-800 bg-[linear-gradient(180deg,#d6fbe6_0%,#adf3d9_22%,#7fe7dc_48%,#45c9ea_100%)]"
    >
      <div className="w-full max-w-sm flex flex-col flex-1">
        {screen === 'home' && (
          <>
            {/* Brand — logo + name on top (Farah reference) */}
            <div className="flex flex-col items-center text-center pt-2 pb-4">
              <img
                src={APP_ICON_PATH}
                alt="رياض شات"
                className="w-24 h-24 rounded-3xl object-cover object-center shadow-[0_10px_30px_rgba(0,120,130,0.35)] bg-white"
              />
              <h1 className="mt-3 text-3xl font-display font-extrabold text-white drop-shadow-[0_2px_8px_rgba(0,90,110,0.45)]">
                رياض شات
              </h1>
            </div>

            {invitePreview && (
              <div className="mb-3 rounded-2xl bg-white/85 border border-amber-300/70 px-3.5 py-2.5 flex items-center gap-2.5 shadow">
                <span className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/60 text-amber-600 flex items-center justify-center shrink-0">
                  <Gift className="w-4 h-4" />
                </span>
                <div className="min-w-0 text-[11px] leading-relaxed text-slate-700">
                  <div className="font-display font-extrabold truncate">دعوة خاصة من {invitePreview.inviterName}</div>
                  <div>
                    سجّل الآن واحصل على{' '}
                    <strong className="font-mono-num text-amber-600">+{invitePreview.welcomeGold.toLocaleString('en-US')}</strong>{' '}
                    ذهبية ترحيبية
                  </div>
                </div>
              </div>
            )}

            {errorText && (
              <div className="mb-3 rounded-xl bg-rose-50/95 border border-rose-300 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                {errorText}
              </div>
            )}

            <div className="flex-1" />

            {/* Google (white) + Facebook (blue) — verified Supabase only */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => void handleGoogleClick()}
                disabled={submitting}
                className="w-full min-h-[52px] rounded-full bg-white hover:bg-slate-50 text-slate-800 text-[15px] font-medium flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,100,120,0.25)] cursor-pointer disabled:opacity-60 transition-colors"
              >
                <span className="flex-1 text-center">Google</span>
                {googleIcon}
              </button>
              <button
                type="button"
                onClick={handleFacebookClick}
                disabled={submitting}
                className="w-full min-h-[52px] rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-[15px] font-medium flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(24,119,242,0.35)] cursor-pointer disabled:opacity-60 transition-colors"
              >
                <span className="flex-1 text-center">Facebook</span>
                {facebookIcon}
              </button>
            </div>

            <button
              type="button"
              onClick={goPhone}
              className="mt-3 w-full min-h-[52px] rounded-full bg-teal-600 hover:bg-teal-700 text-white text-[15px] font-bold flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,120,110,0.35)] cursor-pointer transition-colors"
            >
              <span className="flex-1 text-center">الدخول برقم الهاتف</span>
              <Phone className="w-5 h-5 shrink-0" />
            </button>

            {/* Email + Email-code circular icon buttons */}
            <div className="mt-5 flex items-start justify-center gap-10">
              <button
                type="button"
                onClick={goEmail}
                aria-label="تسجيل الدخول بالبريد الإلكتروني"
                className="w-14 h-14 rounded-full bg-white/55 hover:bg-white/80 border border-white/70 shadow-[0_4px_14px_rgba(0,100,120,0.25)] flex items-center justify-center cursor-pointer transition-colors"
              >
                <Mail className="w-7 h-7 text-white drop-shadow" />
              </button>
              <button
                type="button"
                onClick={goEmailCode}
                aria-label="الدخول بكود البريد"
                className="w-14 h-14 rounded-full bg-white/55 hover:bg-white/80 border border-white/70 shadow-[0_4px_14px_rgba(0,100,120,0.25)] flex items-center justify-center cursor-pointer transition-colors"
              >
                <KeyRound className="w-7 h-7 text-white drop-shadow" />
              </button>
            </div>

            {/* Terms */}
            <p className="mt-6 text-center text-[12px] leading-relaxed text-slate-700/90">
              بالمتابعة فأنت توافق على{' '}
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="underline font-medium cursor-pointer hover:text-teal-800"
              >
                شروط الخدمة
              </button>{' '}
              و{' '}
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="underline font-medium cursor-pointer hover:text-teal-800"
              >
                سياسة الخصوصية
              </button>
            </p>
          </>
        )}

        {screen !== 'home' && (
          <div className="w-full rounded-3xl bg-white shadow-[0_18px_50px_rgba(0,100,120,0.3)] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={goHome}
                aria-label="عودة"
                className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5 text-slate-500" />
              </button>
              <h2 className="text-lg font-display font-extrabold text-slate-800">
                {screen === 'email' ? 'تسجيل إلكتروني' : screen === 'phone' ? 'الدخول برقم الهاتف' : 'الدخول بكود البريد'}
              </h2>
              <span className="w-9" />
            </div>

            {screen === 'email' && (
              <>
                <div className="rounded-xl bg-violet-100 border border-violet-200 px-3.5 py-2.5 text-[12px] font-bold text-violet-800 text-center">
                  بعد التسجيل، يمكنك تسجيل الدخول من خلال البريد الإلكتروني المربوط
                </div>

                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100">
                  <button
                    type="button"
                    onClick={() => { setMode('login'); setErrorText(null); }}
                    className={`min-h-[42px] rounded-xl text-sm font-display font-extrabold cursor-pointer ${mode === 'login' ? 'bg-teal-600 text-white' : 'text-slate-500'}`}
                  >
                    تسجيل الدخول
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMode('register'); setErrorText(null); }}
                    className={`min-h-[42px] rounded-xl text-sm font-display font-extrabold cursor-pointer ${mode === 'register' ? 'bg-teal-600 text-white' : 'text-slate-500'}`}
                  >
                    إنشاء حساب
                  </button>
                </div>

                {errorText && <div className={lightError}>{errorText}</div>}

                <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600 block">الاسم الظاهر</label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                        <input type="text" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: سلطان الرياض" className={lightIconInput} />
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-600 block">{mode === 'login' ? 'البريد الإلكتروني أو رقم ID' : 'البريد الإلكتروني'}</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                      <input type={mode === 'register' ? 'email' : 'text'} required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={lightIconInput + ' text-left'} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-600 block">كلمة السر</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                      <input type="password" required minLength={6} dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={lightIconInput + ' text-left'} />
                    </div>
                  </div>
                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600 block">كود الدعوة (اختياري — يمنحك +500,000 ذهبية)</label>
                      <div className="relative">
                        <Gift className="w-4 h-4 text-amber-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                        <input type="text" dir="ltr" value={referralInput} onChange={(e) => setReferralInput(e.target.value.toUpperCase())} placeholder="RIYADH900" className={lightIconInput + ' font-mono-num text-amber-700 text-left'} />
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={goEmailCode}
                    className="w-full text-right text-[13px] font-bold text-teal-700 hover:text-teal-800 cursor-pointer"
                  >
                    نسيت كلمة السر؟ استخدم كود البريد
                  </button>
                  <button type="submit" disabled={submitting} className="w-full min-h-[50px] rounded-full bg-[#2fca5e] hover:bg-[#27b652] text-white text-sm font-bold cursor-pointer disabled:opacity-60">
                    {submitting ? 'جارٍ المعالجة...' : mode === 'register' ? 'إنشاء الحساب وتوليد ID فريد' : 'تسجيل الدخول'}
                  </button>
                </form>
              </>
            )}

            {screen === 'emailCode' && (
              <>
                {errorText && <div className={lightError}>{errorText}</div>}
                <form onSubmit={emailCodeSent ? handleVerifyEmailCode : handleSendEmailCode} className="space-y-3.5">
                  {!emailCodeSent ? (
                    <>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-600 block">البريد الإلكتروني</label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                          <input type="email" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={lightIconInput + ' text-left'} />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-600 block">الاسم الظاهر (للحساب الجديد، اختياري)</label>
                        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: فهد العتيبي" className={lightInput} />
                      </div>
                      <p className="text-[11px] text-slate-500">سنرسل رمزاً من 6 أرقام إلى بريدك — أدخله هنا للدخول أو إنشاء حساب جديد دون كلمة مرور.</p>
                      <button type="submit" disabled={submitting} className="w-full min-h-[50px] rounded-full bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60">
                        <KeyRound className="w-4 h-4" />
                        <span>{submitting ? 'جارٍ الإرسال...' : 'إرسال كود البريد'}</span>
                      </button>
                      <button type="button" onClick={goEmail} className="w-full text-center text-[13px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer">
                        الدخول بكلمة المرور بدلًا من ذلك
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="rounded-xl bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 text-xs text-emerald-800 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>أرسلنا رمز التحقق إلى {email}</span>
                        </div>
                        {previewOtpHint && (
                          <div className="text-[11px] text-amber-700 font-mono-num">
                            رمز التحقق للتجربة الفورية: <strong className="text-slate-800 tracking-widest">{previewOtpHint}</strong>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-600 block">أدخل رمز التحقق (6 أرقام)</label>
                        <input type="text" required maxLength={6} dir="ltr" value={emailCodeValue} onChange={(e) => setEmailCodeValue(e.target.value.replace(/\D/g, ''))} placeholder="123456" className="w-full min-h-[50px] px-4 rounded-xl bg-slate-50 border border-emerald-400 text-center font-mono-num text-lg tracking-[0.4em] text-slate-800 focus:outline-none" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => { setEmailCodeSent(false); setEmailCodeValue(''); setPreviewOtpHint(null); }} className="min-h-[48px] rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer">تغيير البريد</button>
                        <button type="submit" disabled={submitting || emailCodeValue.length < 6} className="min-h-[48px] rounded-full bg-teal-600 hover:bg-teal-700 text-xs font-extrabold text-white cursor-pointer disabled:opacity-60">{submitting ? 'جارٍ التحقق...' : 'تأكيد والدخول'}</button>
                      </div>
                    </>
                  )}
                </form>
              </>
            )}


            {screen === 'phone' && (
              <>
                {errorText && <div className={lightError}>{errorText}</div>}
                <form onSubmit={phoneCodeSent ? handleVerifyPhoneCode : handleSendPhoneCode} className="space-y-3.5">
                  {!phoneCodeSent ? (
                    <>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-600 block">رقم الهاتف</label>
                        <div className="flex gap-2" dir="ltr">
                          <select
                            value={countryCode}
                            onChange={(e) => setCountryCode(e.target.value)}
                            className="min-h-[48px] rounded-xl bg-slate-50 border border-slate-300 text-sm px-2 focus:outline-none focus:border-teal-500"
                            aria-label="رمز الدولة"
                          >
                            <option value="+967">🇾🇪 +967 اليمن</option>
                            <option value="+966">🇸🇦 +966 السعودية</option>
                            <option value="+971">🇦🇪 +971 الإمارات</option>
                            <option value="+965">🇰🇼 +965 الكويت</option>
                            <option value="+974">🇶🇦 +974 قطر</option>
                            <option value="+968">🇴🇲 +968 عُمان</option>
                            <option value="+973">🇧🇭 +973 البحرين</option>
                          </select>
                          <input
                            type="tel"
                            required
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber(e.target.value.replace(/[^\d\s]/g, ''))}
                            placeholder="7xxxxxxxx"
                            className={lightInput + ' text-left flex-1'}
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-600 block">الاسم الظاهر (للحساب الجديد، اختياري)</label>
                        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: فهد العتيبي" className={lightInput} />
                      </div>
                      <p className="text-[11px] text-slate-500">سنرسل رمزاً من 6 أرقام برسالة SMS إلى رقمك للدخول أو إنشاء حساب جديد.</p>
                      <button type="submit" disabled={submitting} className="w-full min-h-[50px] rounded-full bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60">
                        <Phone className="w-4 h-4" />
                        <span>{submitting ? 'جارٍ الإرسال...' : 'إرسال رمز الهاتف'}</span>
                      </button>
                      <button type="button" onClick={goEmailCode} className="w-full text-center text-[13px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer">
                        نسيت كلمة السر؟ الدخول بكود البريد
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="rounded-xl bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 text-xs text-emerald-800">
                        أرسلنا رمز التحقق إلى <span dir="ltr" className="font-mono-num font-bold">{fullPhone()}</span>
                        {previewOtpHint && <div className="mt-1 text-amber-700">رمز التجربة: <strong className="tracking-widest">{previewOtpHint}</strong></div>}
                      </div>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        dir="ltr"
                        value={phoneCodeValue}
                        onChange={(e) => setPhoneCodeValue(e.target.value.replace(/\D/g, ''))}
                        placeholder="123456"
                        className="w-full min-h-[50px] px-4 rounded-xl bg-slate-50 border border-emerald-400 text-center font-mono-num text-lg tracking-[0.4em] text-slate-800 focus:outline-none"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => { setPhoneCodeSent(false); setPhoneCodeValue(''); }} className="min-h-[48px] rounded-full bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer">تغيير الرقم</button>
                        <button type="submit" disabled={submitting || phoneCodeValue.length < 6} className="min-h-[48px] rounded-full bg-teal-600 text-xs font-extrabold text-white cursor-pointer disabled:opacity-60">{submitting ? 'جارٍ التحقق...' : 'تأكيد والدخول'}</button>
                      </div>
                    </>
                  )}
                </form>
              </>
            )}

            <div className="pt-1 border-t border-slate-200 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>جلسة محمية بكوكي مشفّرة وتشفير كلمات المرور على السيرفر</span>
            </div>
          </div>
        )}
      </div>

      {legalDoc && <LegalView kind={legalDoc} onClose={() => setLegalDoc(null)} />}

      {/* One-Time First-Run Owner Password Claim Modal */}
      {ownerClaimOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <form
            onSubmit={handleOwnerClaimSubmit}
            className="w-full max-w-sm rounded-3xl bg-[#161038] border border-amber-400/45 p-5 space-y-4 text-white shadow-2xl"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-sm font-display font-extrabold">تعيين كلمة مرور المالك (مرة واحدة)</h2>
                <p className="text-[11px] text-slate-300">
                  أدخل بريد المالك أو رقم المعرف (900) وكلمة مرور قوية (8 أحرف فأكثر)
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                required
                dir="ltr"
                value={ownerClaimIdentifier}
                onChange={(e) => setOwnerClaimIdentifier(e.target.value)}
                placeholder="900 أو بريد المالك"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-black/35 border border-white/15 text-sm text-white text-left focus:outline-none focus:border-amber-400"
              />
              <input
                type="password"
                required
                minLength={8}
                dir="ltr"
                value={ownerClaimPassword}
                onChange={(e) => setOwnerClaimPassword(e.target.value)}
                placeholder="كلمة المرور الجديدة (8+ أحرف)"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-black/35 border border-white/15 text-sm text-white text-left focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOwnerClaimOpen(false)}
                className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-extrabold cursor-pointer"
              >
                {submitting ? 'جارٍ الحفظ...' : 'تفعيل ودخول'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
