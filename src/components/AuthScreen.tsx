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
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { APP_ICON_PATH } from '../data/seedData';
import { isSupabaseConfigured } from '../lib/supabase';
import { useResolveInviteQuery } from '../hooks/useServerQueries';
import { OwnerRecoveryView } from './OwnerRecoveryView';
import { resolveApiUrl } from '../utils/apiBase';
import { LegalView, type LegalDocKind } from './LegalView';

type AuthMode = 'login' | 'register';

export const AuthScreen: React.FC = () => {
  // Slice 39: section selector — no state sections read; auth actions only.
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
  } = useAppSelector(
    (app) => ({
      pendingReferralCode: app.pendingReferralCode,
      loginWithEmail: app.loginWithEmail,
      registerWithEmail: app.registerWithEmail,
      sendEmailCode: app.sendEmailCode,
      verifyEmailCode: app.verifyEmailCode,
      sendPhoneOtp: app.sendPhoneOtp,
      verifyPhoneOtp: app.verifyPhoneOtp,
      loginWithGoogle: app.loginWithGoogle,
      loginWithFacebook: app.loginWithFacebook,
    }),
    shallowEqual
  );

  const [mode, setMode] = useState<AuthMode>(() =>
    pendingReferralCode ? 'register' : 'login'
  );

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
  const [screen, setScreen] = useState<'home' | 'email' | 'emailCode' | 'phone' | 'forgot'>('home');
  // Slice 8: public email-code login is off until the server says otherwise
  // (EMAIL_OTP_PUBLIC). Fail closed: hide the button until health confirms.
  const [emailOtpPublic, setEmailOtpPublic] = useState(false);
  // Slice 9: only show sign-in paths that actually work. Google/Facebook
  // need Supabase OAuth configured on both server and client; phone needs
  // an SMS provider. Unconfigured buttons are hidden, not error traps.
  const [providers, setProviders] = useState({ google: false, facebook: false, phone: false });
  useEffect(() => {
    let alive = true;
    fetch(resolveApiUrl('/api/health'))
      .then((r) => r.json())
      .then((h) => {
        if (!alive) return;
        setEmailOtpPublic(h?.emailOtpPublic === true);
        const ap = h?.authProviders || {};
        setProviders({
          google: ap.google === true && isSupabaseConfigured,
          facebook: ap.facebook === true && isSupabaseConfigured,
          phone: ap.phone === true,
        });
      })
      .catch(() => {
        if (alive) setEmailOtpPublic(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  const [legalDoc, setLegalDoc] = useState<LegalDocKind | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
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
    const code = (pendingReferralCode || '').trim();
    if (!code) return;
    setReferralInput(code);
    setMode('register');
  }, [pendingReferralCode]);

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
            ' — يمكنك الدخول برمز البريد أو البريد وكلمة المرور بدلاً من ذلك.'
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
      setErrorText('تعذر الدخول عبر Google الآن — استخدم البريد وكلمة المرور أو رمز البريد');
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
      setErrorText('تعذر الدخول عبر Facebook الآن — استخدم البريد وكلمة المرور أو رمز البريد');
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
    setScreen('email');
  };
  const goEmailCode = () => {
    setScreen('emailCode');
  };
  const goForgot = () => {
    setErrorText(null);
    // With public email codes on, recovery is the code flow; while off, show
    // the honest owner-support recovery path instead of a dead end.
    setScreen(emailOtpPublic ? 'emailCode' : 'forgot');
  };
  const goPhone = () => {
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
    'w-full min-h-[48px] rounded-xl bg-slate-50 border border-slate-300 focus:border-teal-500 text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none px-4 py-2';
  const lightIconInput = lightInput + ' pr-11';
  const lightError =
    'rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-2.5 text-xs font-bold text-rose-700';

  return (
    <div
      dir="rtl"
      className="min-h-screen w-full flex flex-col items-center px-5 py-8 text-slate-800 bg-[linear-gradient(180deg,#2e1065_0%,#4c1d95_34%,#86198f_72%,#b45309_130%)]"
    >
      <div className="w-full max-w-sm flex flex-col flex-1">
        {screen === 'home' && (
          <>
            {/* Brand — logo + name on top (Farah reference) */}
            <div className="flex flex-col items-center text-center pt-2 pb-4">
              <img decoding="async"
                src={APP_ICON_PATH}
                alt="مرح"
                className="w-24 h-24 rounded-3xl object-cover object-center shadow-[0_10px_30px_rgba(0,120,130,0.35)] bg-white"
              />
              <h1 className="mt-3 text-3xl font-display font-extrabold text-white drop-shadow-[0_2px_8px_rgba(0,90,110,0.45)]">
                مرح
              </h1>
            </div>

            {invitePreview && (
              <div className="mb-3 rounded-2xl bg-white/85 border border-amber-300/70 px-3.5 py-2.5 flex items-center gap-2.5 shadow">
                <span className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/60 text-amber-600 flex items-center justify-center shrink-0">
                  <Gift className="w-4 h-4" />
                </span>
                <div className="min-w-0 text-[11px] leading-relaxed text-slate-700">
                  <div className="font-display font-extrabold truncate">دعوة خاصة من {invitePreview.inviterName}</div>
                  {invitePreview.welcomeGold > 0 ? (
                    <div>
                      سجّل الآن واحصل على{' '}
                      <strong className="font-mono-num text-amber-600">+{invitePreview.welcomeGold.toLocaleString('en-US')}</strong>{' '}
                      ذهبية ترحيبية
                    </div>
                  ) : (
                    <div>سجّل الآن وانضم إلى الغرف الصوتية والألعاب</div>
                  )}
                </div>
              </div>
            )}

            {errorText && (
              <div className="mb-3 rounded-xl bg-rose-50/95 border border-rose-300 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                {errorText}
              </div>
            )}

            <div className="flex-1" />

            {/* Working paths first, big and clear (slice 9): email+password,
                email code, create account. Social/phone appear only when
                the server says they are configured. */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => { setMode('login'); goEmail(); }}
                className="w-full min-h-[56px] rounded-full bg-teal-600 hover:bg-teal-700 text-white text-base font-bold flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,120,110,0.35)] cursor-pointer transition-colors"
              >
                <span className="flex-1 text-center">الدخول بالبريد وكلمة المرور</span>
                <Mail className="w-5 h-5 shrink-0" />
              </button>
              {emailOtpPublic && (
              <button
                type="button"
                onClick={goEmailCode}
                className="w-full min-h-[56px] rounded-full bg-white hover:bg-slate-50 text-teal-700 text-base font-bold flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,100,120,0.25)] cursor-pointer transition-colors"
              >
                <span className="flex-1 text-center">الدخول برمز البريد</span>
                <KeyRound className="w-5 h-5 shrink-0" />
              </button>
              )}
              <button
                type="button"
                onClick={() => { setMode('register'); goEmail(); }}
                className="w-full min-h-[56px] rounded-full bg-[#C026D3] hover:bg-[#A21CAF] text-white text-base font-bold flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(30,160,80,0.35)] cursor-pointer transition-colors"
              >
                <span className="flex-1 text-center">إنشاء حساب جديد</span>
                <User className="w-5 h-5 shrink-0" />
              </button>
              {providers.google && (
                <button
                  type="button"
                  onClick={() => void handleGoogleClick()}
                  disabled={submitting}
                  className="w-full min-h-[52px] rounded-full bg-white hover:bg-slate-50 text-slate-800 text-[15px] font-medium flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,100,120,0.25)] cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <span className="flex-1 text-center">Google</span>
                  {googleIcon}
                </button>
              )}
              {providers.facebook && (
                <button
                  type="button"
                  onClick={handleFacebookClick}
                  disabled={submitting}
                  className="w-full min-h-[52px] rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-[15px] font-medium flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(24,119,242,0.35)] cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <span className="flex-1 text-center">Facebook</span>
                  {facebookIcon}
                </button>
              )}
              {providers.phone && (
                <button
                  type="button"
                  onClick={goPhone}
                  className="w-full min-h-[52px] rounded-full bg-teal-700 hover:bg-teal-800 text-white text-[15px] font-bold flex items-center justify-between px-6 shadow-[0_6px_18px_rgba(0,120,110,0.35)] cursor-pointer transition-colors"
                >
                  <span className="flex-1 text-center">الدخول برقم الهاتف</span>
                  <Phone className="w-5 h-5 shrink-0" />
                </button>
              )}
            </div>

            {/* Terms */}
            <p className="mt-6 text-center text-[12px] leading-relaxed text-violet-100/90">
              بالمتابعة فأنت توافق على{' '}
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="underline font-medium cursor-pointer hover:text-amber-200"
              >
                شروط الخدمة
              </button>{' '}
              و{' '}
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="underline font-medium cursor-pointer hover:text-amber-200"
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
                className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 rounded-full hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5 text-slate-500" />
              </button>
              <h2 className="text-lg font-display font-extrabold text-slate-800">
                {screen === 'email' ? 'تسجيل إلكتروني' : screen === 'phone' ? 'الدخول برقم الهاتف' : screen === 'forgot' ? 'نسيت كلمة السر؟' : 'الدخول بكود البريد'}
              </h2>
              <span className="w-11 shrink-0" />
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
                        <User className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                        <input type="text" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: سلطان الرياض" className={lightIconInput} />
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-600 block">{mode === 'login' ? 'البريد الإلكتروني أو رقم ID' : 'البريد الإلكتروني'}</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                      <input type={mode === 'register' ? 'email' : 'text'} required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={lightIconInput + ' text-left'} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-600 block">كلمة السر</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                      <input type="password" required minLength={6} dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={lightIconInput + ' text-left'} />
                    </div>
                  </div>
                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600 block">كود الدعوة (اختياري)</label>
                      <div className="relative">
                        <Gift className="w-4 h-4 text-amber-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                        <input type="text" dir="ltr" value={referralInput} onChange={(e) => setReferralInput(e.target.value.toUpperCase())} placeholder="RIYADH900" className={lightIconInput + ' font-mono-num text-amber-700 text-left'} />
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={goForgot}
                    className="w-full min-h-[44px] flex items-center text-right text-[13px] font-bold text-teal-700 hover:text-amber-200 cursor-pointer"
                  >
                    {emailOtpPublic ? 'نسيت كلمة السر؟ استخدم كود البريد' : 'نسيت كلمة السر؟'}
                  </button>
                  <button type="submit" disabled={submitting} className="w-full min-h-[50px] rounded-full bg-[#C026D3] hover:bg-[#A21CAF] text-white text-sm font-bold cursor-pointer disabled:opacity-60">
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
                          <Mail className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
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
                      <button type="button" onClick={goEmail} className="w-full min-h-[44px] flex items-center justify-center text-center text-[13px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer">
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


            {screen === 'forgot' && (
              <div className="space-y-3.5">
                <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-3 text-[13px] leading-relaxed text-amber-900">
                  استعادة كلمة المرور بالبريد غير مفعّلة حالياً، وتتم عبر دعم
                  مالك التطبيق: تواصل مع إدارة مرح واذكر بريدك المسجل أو
                  رقم حسابك (ID)، وبعد التحقق من هويتك ستُعاد إعادة تعيين كلمة
                  مرورك من لوحة تحكم المالك وتُلغى جلساتك القديمة فوراً.
                </div>
                <p className="text-[12px] leading-relaxed text-slate-500">
                  لا تشارك كلمة مرورك الحالية أو أي رمز تحقق مع أي شخص — الإدارة
                  لا تطلبها أبداً. بعد الدخول بكلمة المرور الجديدة غيّرها من
                  إعدادات حسابك.
                </p>
                <button
                  type="button"
                  onClick={goEmail}
                  className="w-full min-h-[50px] rounded-full bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold cursor-pointer"
                >
                  العودة للدخول بكلمة المرور
                </button>
                {emailOtpPublic && (
                <button
                  type="button"
                  onClick={goEmailCode}
                  className="w-full min-h-[50px] rounded-full bg-white border-2 border-teal-600 text-teal-700 text-sm font-bold cursor-pointer"
                >
                  الدخول برمز البريد
                </button>
                )}
              </div>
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
                      <button type="button" onClick={goForgot} className="w-full text-center text-[13px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer">
                        {emailOtpPublic ? 'نسيت كلمة السر؟ الدخول بكود البريد' : 'نسيت كلمة السر؟'}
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

            <div className="pt-1 border-t border-slate-200 flex items-center justify-center gap-1.5 text-[11px] text-slate-600">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>حسابك محمي وكلمة مرورك مشفّرة</span>
            </div>
          </div>
        )}
      </div>

      {legalDoc && <LegalView kind={legalDoc} onClose={() => setLegalDoc(null)} />}

    </div>
  );
};
