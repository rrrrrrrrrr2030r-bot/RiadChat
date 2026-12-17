# تطبيق رياض شات الأصلي (React Native 0.76.6)

نسخة أصلية (Native iOS & Android) مبنية بـ **React Native 0.76.6** (ليست
Capacitor) مع ربط برمجي مباشر بغرف الدردشة الصوتية وروابط الدعوة العميقة
(`riyadhchat://`). الخادم الافتراضي في الكود هو Railway:
`https://riadchat-production.up.railway.app`
(`src/services/api.ts` و`src/services/supabase.ts` و`.env.example`).

## الهوية
- الاسم الظاهر: **رياض شات** (`displayName` في `app.json`)، الاسم البرمجي `RiyadhChat`.
- الحزمة: `com.riadchat.app` (Android وiOS) — نفس حزمة Play Console.
- الإصدار: `2.4.0`، `versionCode` ‏24 (في `app.json` أعلى الملف وداخل `android`).
  ارفع `versionCode` مع كل AAB جديد يُرفع إلى Play.
- الأيقونة: `assets/app-icon.png` بمقاس **512×512** PNG (تم التحقق فعليًا)،
  وهي نفس ملف `public/pwa-512x512.png` في جذر المشروع.

## الحزم الأصلية المدمجة وإصداراتها المتوافقة
- `react@18.3.1` + `react-native@0.76.6`
- `react-native-webrtc@124.0.4` (البث الصوتي وإدارة الميكروفون)
- `react-native-gesture-handler@2.20.2` + `react-native-reanimated@3.16.6` + `react-native-screens@4.4.0`
- `@react-navigation/native@7.0.14` + `native-stack@7.2.0` + `bottom-tabs@7.2.0`
- `react-native-share@12.0.3` + `react-native-haptic-feedback@2.3.3` + `@react-native-async-storage/async-storage@2.1.0`
- `expo-local-authentication@~15.0.2` (الدخول بالبصمة/الوجه — انظر العوائق أدناه)

## الأذونات (Android في `app.json`) ومبرر كل إذن
| الإذن | لماذا |
|---|---|
| `INTERNET` | الاتصال بخادم Railway وWebSocket |
| `RECORD_AUDIO` | التحدث في الغرف الصوتية (`requestNativeMicrophonePermission` في `src/services/nativeBridge.ts`) |
| `MODIFY_AUDIO_SETTINGS` | توجيه الصوت (سماعة/مكبر) أثناء مكالمات WebRTC |
| `VIBRATE` | الاهتزاز اللمسي (`Vibration.vibrate` كبديل في `nativeBridge.ts`) |
| `USE_BIOMETRIC` + `USE_FINGERPRINT` | **مستخدَمة فعليًا**: الدخول السريع بالبصمة/الوجه للجلسة المحفوظة (`src/services/biometricAuth.ts` وشاشة الدخول ومفتاح التفعيل في الغرف). `USE_FINGERPRINT` هو الاسم القديم لما قبل Android 9 ويُبقى للتوافق. |

أُزيل `WAKE_LOCK` لأنه لا يوجد أي كود يطلبه أو يستخدمه حاليًا؛ أعده فقط مع
ميزة إبقاء الشاشة مضيئة فعليًا. لا توجد أذونات موقع أو جهات اتصال أو كاميرا
أو إشعارات — لا تضفها دون ميزة حقيقية، فكل إذن يظهر في مراجعة Play.

## عوائق قبل بناء AAB من هذا المجلد (مهم)
1. **لا توجد مجلدات `android/` أو `ios/`** ولا `eas.json`، وحزمة `expo`
   نفسها غير موجودة في `package.json` (فقط `expo-local-authentication`).
   أي أن `app.json` بصيغته الحالية (أذونات/أيقونة/intentFilters) لن يُترجم
   تلقائيًا إلى مشروع Android. قبل أي بناء يجب اختيار مسار واحد:
   - توليد المشاريع الأصلية (React Native CLI init / prebuild) ثم نقل
     الأذونات والروابط العميقة والأيقونة إلى `AndroidManifest.xml` يدويًا، أو
   - اعتماد Expo رسميًا (إضافة `expo` + `eas.json`) وبناء AAB عبر EAS.
2. `expo-local-authentication` يحتاج إعداد Expo Modules في مشروع Bare RN؛
   تحقق من ربطه فعليًا على جهاز قبل الاعتماد عليه، أو استبدله بمكتبة بصمة
   أصلية لـRN.
3. **لا توجد مكتبة شراء داخل التطبيق** هنا (لا IAP/Billing). الشراء الحالي
   مصمم لمسار PWA/TWA عبر `window.PlayBilling` في نسخة الويب؛ نسخة RN
   تحتاج مكتبة Play Billing وربطها بنقطة التحقق في الخادم قبل تفعيل الشحن.
4. مسار الإطلاق الأسرع حاليًا هو TWA من الـPWA الحي — انظر `PLAY_RELEASE.md`
   في جذر المشروع. لا ترفع نسختين مختلفتين بنفس الحزمة دون خطة ترقية واضحة.

## أوامر التثبيت والربط البرمجي (Autolinking)
```bash
cd mobile
npm run link:native
npm run doctor
npm run android   # لتشغيل نسخة Android (يتطلب مجلد android/)
npm run ios       # لتشغيل نسخة iOS (على macOS، يتطلب مجلد ios/)
```
