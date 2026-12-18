# الشريحة 16 — فصل وصول الغرف وقرار مزود الصوت وتهيئة Web Push

التاريخ: 2026-12-18. الفرع: `feat/overhaul-slice16` (من الشريحة 15
‏`84b749f`). محلياً فقط؛ لا دفع ولا نشر ولا Railway في هذه الشريحة.

## 1) فصل وحدة وصول الغرف (`server/roomAccess.ts`)
- نُقل منطق وصول الغرف من `server.ts` (~8.76 ألف سطر إلى ~8.72 ألف)
  إلى وحدة factory بنمط `session.ts` دون تغيير سلوك أو رسائل عربية:
  منح كلمة المرور (12 ساعة) ومهلة الطرد (10 دقائق) في الذاكرة كما
  كانت، `isRoomManagerUser` (المالك الأساسي 900/OWNER/SUPERVISOR/صاحب
  الغرفة)، `grant/revokeRoomAccess`، `checkRoomAccess` بنفس الترتيب
  والأكواد (401 مجهول، حظر، طرد، أعضاء فقط، كلمة مرور)،
  و`sanitizeRoomForClient` (إخفاء `password` ورسائل المقفلة عن
  الخارج).
- التبعيات دوال رد نداء إلى حالة الخادم الحية: `primaryAdminId`،
  `hasRoomPassword(roomId)` من `roomPasswordHashes`، و`findUser(id)`
  من `serverState.users`. الأنواع `VoiceRoom/UserAccount` من
  `src/types.ts`.
- دالتان للاستعمالات الخارجية السابقة: `markRoomKick(roomId,userId)`
  بدل `roomKickUntil.set` في نهاية الطرد، و
  `clearUserRoomAccess(userId)` بدل حلقتي حذف المنح/الطرد عند حذف
  الحساب. لا بقايا للخرائط أو الثوابت في `server.ts`.

## 2) تجريد مزود الصوت (`server/voiceProvider.ts`) — علم مغلق افتراضياً
- `resolveVoiceProvider(env)` قرار تهيئة فقط: افتراضياً
  `{kind:'relay', sfuEnabled:false}`. ‏LiveKit يُختار فقط إذا
  `VOICE_SFU_ENABLED=true` و`LIVEKIT_URL` صالح (wss/https) و
  `LIVEKIT_API_KEY` و`LIVEKIT_API_SECRET` موجودة كلها؛ أي نقص أو
  رابط فاسد يرجع للمرحّل بسبب عربي وكود ثابت
  (`SFU_DISABLED`/`LIVEKIT_INCOMPLETE`/`LIVEKIT_URL_INVALID`/
  `LIVEKIT_READY`) دون كسر الصوت ودون تسريب قيم الأسرار.
- لا اتصال فعلي بـLiveKit ولا توكنات ولا مكتبة جديدة — تجهيز موثق
  لشريحة SFU اللاحقة عند عتبات `ARCHITECTURE.md` §5.
- `/api/health`: ‏`stack.voice` يبقى `websocket-relay` كما هو تماماً
  (الصوت الحي لم يتغير)، وأُضيف `stack.voiceProvider`
  ‏`{kind, sfuEnabled, livekitConfigured}` دون أسرار، و
  `livekitConfigured` الحالي متوافق (وجود مفتاح+سر).
- وُثّقت المتغيرات في `.env.example` و`.env.production.example`.

## 3) Web Push (`server/webPush.ts`) — تهيئة فقط، بلا إرسال
- لا مكتبة `web-push` ولا اعتماديات جديدة. `resolveWebPushConfig(env)`
  مفعّل فقط عند `VAPID_PUBLIC_KEY` (P-256 غير مضغوط 65 بايت) و
  `VAPID_PRIVATE_KEY` (32 بايت) بصيغة base64url و`VAPID_SUBJECT`
  ‏(mailto:بريد أو https:) صالحة الشكل؛ غير ذلك معطّل بسبب عربي وكود
  (`VAPID_NOT_CONFIGURED`/`VAPID_INCOMPLETE`/`VAPID_KEYS_INVALID`/
  `VAPID_SUBJECT_INVALID`).
- نهاية `GET /api/push/config` ترجع `{enabled, publicKey}` فقط —
  الخاص لا يغادر الخادم أبداً ولا يظهر في أي ناتج.
- بصدق: لا اشتراكات مخزنة ولا إرسال فعلي ولا وهمي. الإرسال يحتاج
  توقيع VAPID ‏(ES256) وتشفير حمولة RFC 8291 — شريحة لاحقة بمكتبة
  موثوقة. وُثّقت المتغيرات في ملفي البيئة.

## 4) التوثيق
- `ARCHITECTURE.md`: الوحدات الثلاث في خريطة الخادم، وقرارا SFU
  وWeb Push وحدودهما في §5.

## التجربة (كل بند مجرّب)
- `scripts/slice16-test.ts`: **47/47** — وحدة roomAccess (مديرون
  الأربعة، مجهول 401، محظور حساب/غرفة، طرد وCooldown وانتهاؤه،
  أعضاء فقط، كلمة مرور ومنح وانتهاء 12 ساعة، إلغاء فردي/جماعي،
  `clearUserRoomAccess` عبر الغرف، sanitize يخفي password ورسائل
  المقفلة عن الخارج/المجهول ويظهرها للداخل/المدير، غرفة مفتوحة)،
  voiceProvider (افتراضي relay، علم مغلق مع مفاتيح كاملة=relay،
  مفعّل كامل wss/https=livekit، ناقص=relay مع تسمية الناقص، 5
  روابط فاسدة=relay، لا أسرار في الناتج)، webPush (معطّل افتراضياً،
  مفاتيح P-256 حقيقية مولّدة=مفعّل، subject https مقبول و4 فاسدة
  مرفوضة، جزئي/أشكال فاسدة=معطّل، الخاص غائب من الناتج)، وحي
  محلياً: health ‏voice=websocket-relay وvoiceProvider relay معطّل،
  push config معطّل بلا publicKey وبشكل دقيق، وغرفة مقفلة فعلياً
  (إنشاء، قفل بكلمة مرور، رفض بلا/بخاطئة 403، دخول بالصحيحة ومنح
  إعادة دخول، صاحب الغرفة بلا كلمة، حالة الخارج بلا رسائل/كلمة
  والداخل يراها)، لا أخطاء خادم، `data/` مستعادة ببصمة مطابقة.
- انحدار كامل: slice5 ‏21/21، slice6 ‏19/19، slice8 ‏32/32،
  slice9 ‏50/50، slice10 ‏48/48، slice11 ‏25/25، slice12 ‏29/29،
  slice13 ‏32/32، slice14 ‏30/30، slice15 ‏42/42،
  release:check ‏38/38، typecheck وبناء ناجحان.

## حدود بصدق
- SFU لم يُربط: حتى مع تهيئة LiveKit كاملة وعلم مفعّل، الصوت الحي
  يبقى على المرحّل؛ القرار يختار المزود فقط. الربط الفعلي (عميل
  WebRTC، توكنات JWT، TURN، قياس قبل/بعد) شريحة العتبة اللاحقة.
- Web Push لا يرسل شيئاً بعد؛ `enabled:true` تعني تهيئة صالحة فقط،
  والواجهة لا تدّعي إشعارات دفع.
- منح الغرف ومهل الطرد ما زالت في الذاكرة (إعادة التشغيل تطلب كلمة
  المرور مجدداً) — سلوك مقصود موروث، لم يتغير في الفصل.
- `server.ts` ما زال كبيراً (~8.72 ألف سطر)؛ الفصل تدريجي وحدة وحدة.
- لا نشر في هذه الشريحة؛ الفحص الحي بعد بطاقة موافقة النظام.
