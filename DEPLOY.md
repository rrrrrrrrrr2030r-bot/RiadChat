# مرح — دليل النشر على الخوادم

## تشغيل التطبيق على خادم (VPS)

### المتطلبات
- خادم VPS (أي شركة: Contabo / Hostinger / Oracle Cloud مجاناً) بنظام Ubuntu 22.04 أو أحدث
- تثبيت Docker: `curl -fsSL https://get.docker.com | sh`

### خطوات النشر
1. ارفع ملفات المشروع إلى الخادم:
   ```bash
   git clone https://github.com/rrrrrrrrrr2030r-bot/RiadChat.git
   cd RiadChat
   ```

2. أنشئ ملف الإعدادات:
   ```bash
   cp .env.production.example .env
   nano .env   # املأ القيم الحقيقية
   ```

3. شغّل الحاوية:
   ```bash
   docker compose up -d --build
   ```

4. تحقق أن الخادم يعمل:
   ```bash
   curl http://localhost:3000/api/health
   ```
   يجب أن يرجع: `{"ok":true,...}`

5. (اختياري) اربط دومين عبر Nginx أو Cloudflare Tunnel ليعمل التطبيق على رابط HTTPS.

### ملاحظات مهمة
- قاعدة البيانات تُحفظ داخل مجلد `data/` وهي محمية بـ volume دائم، فلا تضيع البيانات عند إعادة التشغيل.
- لا تنشر ملف `.env` على GitHub أبداً — هو في `.gitignore` أصلاً.
- أول دخول: سجّل دخولك بحساب المالك `rrrrrrrrrr2030r@gmail.com` وفعّل كلمة المرور من شاشة "مطالبة المالك".

## التشغيل المحلي (للتطوير)
```bash
bun install     # أو npm install
bun run dev     # الخادم + الواجهة على http://localhost:3000
```

## تفعيل أكواد التحقق على البريد (OTP)
عند التشغيل على الخادم (production) لن يظهر الكود داخل الشاشة — يجب توصيل خدمة بريد.
**طريق Railway الأسرع (HTTPS): Brevo** — خطط Railway دون Pro تعطّل SMTP الصادر (`Pro` فأعلى فقط)، لذا استخدم واجهة HTTPS: أنشئ حساب Brevo مجانياً بنفسك (300 رسالة/يوم، بلا بطاقة)، وثّق بريد Gmail كمرسِل مفرد في Brevo (بلا نطاق مخصص للبدء؛ توثيق النطاق لاحقاً اختياري لتحسين الوصول)، ثم أنشئ مفتاح API والصقه بنفسك في Railway كـ `BREVO_API_KEY` مع `BREVO_FROM=<بريدك الموثّق>` (أو `OTP_EMAIL_FROM`). لا تشارك المفتاح في المحادثة. عند ضبط `BREVO_API_KEY` يُجرَّب Brevo أولاً ثم Resend ثم SMTP.
الطريقة المجانية البديلة (تحتاج Railway Pro+ لأن SMTP معطّل دونها):
1. افتح https://myaccount.google.com/apppasswords وسجّل دخول بحسابك
2. فعّل التحقق بخطوتين 2-Step Verification ثم أنشئ App Password (16 حرفاً)
3. في ملف `.env` على الخادم املأ:
   ```
   SMTP_HOST="smtp.gmail.com"
   SMTP_PORT="587"
   SMTP_SECURE="false"
   SMTP_USER="rrrrrrrrrr2030r@gmail.com"
   SMTP_PASS="<كلمة المرور الجاهزة المكوّنة من 16 حرفاً>"
   SMTP_FROM="rrrrrrrrrr2030r@gmail.com"
   ```
4. أعد تشغيل الحاوية: `docker compose restart`
بعدها تصل أكواد 2FA للوكالات واسترداد المالك مباشرة على البريد. (بدائل: Brevo HTTPS أعلاه، أو Resend، أو Twilio للرسائل النصية، الحقول موجودة في قالب `.env.production.example`)

### مفتاح الدخول برمز البريد للعامة `EMAIL_OTP_PUBLIC` (الشريحة الثامنة)
- افتراضياً **مغلق** (`false` أو غير مضبوط): شاشة الدخول تُظهر كلمة المرور وGoogle وFacebook والهاتف فقط، والخادم يرفض طلبات رمز البريد للعامة برسالة عربية واضحة، ويبقى بريد المالك (`PRIMARY_ADMIN_EMAIL`) وحده قادراً على طلب رمز. استعادة كلمة المرور للمستخدمين تتم عبر دعم المالك من لوحة التحكم (إعادة تعيين + إلغاء الجلسات).
- لا تفعّله إلا بعد تجهيز مزود بريد يسلّم فعلاً لأي عنوان: مرسِل موثّق في Brevo مع `BREVO_FROM` (HTTPS، يعمل على خطط Railway دون Pro)، أو Gmail SMTP بكلمة مرور تطبيق صحيحة في `SMTP_PASS` (يحتاج Railway Pro+ لتعطّل SMTP دونها)، أو نطاق مرسِل موثّق في Resend مع `OTP_EMAIL_FROM` على ذلك النطاق (مرسِل Resend التجريبي يسلّم لبريد صاحب الحساب فقط).
- خطوات التفعيل: 1) اضبط Brevo أو SMTP أو نطاق Resend في Railway وأعد النشر، واختبر رمزاً إلى بريد المالك (يثبت أن المزود يعمل جزئياً فقط). 2) اضبط `EMAIL_OTP_PUBLIC=true` في Railway وأعد النشر. 3) فوراً تحقق أن `GET /api/health` يُظهر `emailOtpPublic: true`، وأن زر «كود البريد» ظهر، وجرّب دخولاً كاملاً برمز إلى بريد **غير بريد المالك** وتأكد من وصوله فعلياً. 4) إن فشل الاختبار، أعد `EMAIL_OTP_PUBLIC=false` وأعد النشر مباشرة حتى يُصلح المزود.
- لإغلاقه مجدداً عند أي مشكلة إرسال: احذف المتغير أو اجعله `false` وأعد النشر؛ يختفي الزر ويُرفض المسار للعامة فوراً دون حذف أي كود.

### تشفير الحالة `DB_ENCRYPTION_KEY`
- ضبط المفتاح على حالة قائمة غير مشفرة آمن: الخادم يقرأ النص الصريح القديم (ملف أو Postgres)، ثم يعيد كتابته مشفراً AES-256-GCM فور اكتمال الإقلاع، ويتحقق `GET /api/health` عندها بـ `dbEncryptedAtRest: true`.
- ولّد قيمة عشوائية طويلة داخل Railway فقط (لا تُكتب في الكود ولا تُرسل في المحادثات)، واحتفظ بنسخة آمنة خارج Railway: فقدان المفتاح أو تغييره بعد التشفير يجعل الحالة والنسخ الاحتياطية المشفرة غير قابلة للقراءة.

## الحفظ الدائم (Postgres + جلسات 30 يوم)

التطبيق يدعم `DATABASE_URL` (Railway Postgres / Supabase / أي Postgres):
- عند ضبطها، تُحفظ الحالة كاملة (مستخدمون، غرف، منشورات، بيانات اعتماد، `tokenVersion`) في جدول `app_state` بما يحترم تشفير `DB_ENCRYPTION_KEY`، وتبقى بعد كل redeploy.
- عند عدم ضبطها، يعمل الوضع المحلي (ملف `data/riyadh-chat-db.json`) كـ fallback.
- الجلسات: رموز HMAC بلا حالة خادمية، صلاحيتها 30 يومًا (`Max-Age=2592000`). في الإنتاج (`NODE_ENV=production`) يجب ضبط `SESSION_SECRET` و`DATABASE_URL` وإلا يرفض الخادم الإقلاع؛ لا توليد أو حفظ تلقائي للسر ولا بديل ملفي. الـ logout وowner-recovery والحظر (رفع `tokenVersion`) يلغون الجلسات فورًا. `ALLOW_OTP_PREVIEW` للتطوير المحلي فقط ويجب أن يبقى `false` في أي نشر مستضاف، و`ALLOWED_ORIGINS` قائمة أصول CORS الدقيقة المسموحة.

في Railway: أضف خدمة Postgres إلى مشروعك، ثم في خدمة RiadChat أضف متغير `DATABASE_URL` بمرجع `${{Postgres.DATABASE_URL}}` (أو الصقه يدويًا)، ثم أعد النشر. تحقق بـ `GET /api/health` — يجب أن ترى `"dbMode":"postgres"`.

## التشغيل الكامل على خادم واحد (Docker Compose)

هذا هو أسرع مسار لتشغيل كل شيء على خادم VPS واحد بأوامر قليلة، بدون أي خدمة مدفوعة:

- خادم التطبيق (الواجهة + API + WebSocket للدردشة والصوت والألعاب) — حاوية `riadchat`
- قاعدة بيانات Postgres دائمة — حاوية `postgres` مع volume دائم
- الصوت: ترحيل WebSocket مدمج (بدون مفاتيح) — لا حاجة لخدمة خارجية
- الألعاب: منطق وحساب فوز خادمي داخل نفس الخادم — لا حاجة لخدمة خارجية
- اختياري: coturn لاحقًا (profile `turn`)، وCaddy لشهادة HTTPS على دومينك (profile `https`)

```bash
git clone https://github.com/rrrrrrrrrr2030r-bot/RiadChat.git
cd RiadChat
cp .env.production.example .env
nano .env   # املأ POSTGRES_PASSWORD وPRIMARY_ADMIN_PASSWORD وSESSION_SECRET وبريد SMTP
docker compose up -d --build
curl http://localhost:3000/api/health
```

يجب أن يرجع `"ok":true` وأن ترى `"dbMode":"postgres"` و`"stack":{"voice":"websocket-relay","games":"server-authoritative"}`.

اختياريًا:
```bash
# Caddy HTTPS على دومينك: انسخ Caddyfile.example إلى Caddyfile وضع دومينك، ثم:
docker compose --profile https up -d --build

# خادم TURN مستقبلي (غير مطلوب للصوت الحالي):
docker compose --profile turn up -d coturn
```

ملاحظة: في `docker-compose.yml` يُضبط `DATABASE_URL` داخليًا على حاوية Postgres. إن أردت قاعدة خارجية (Railway Postgres مثلًا) احذف سطر `DATABASE_URL` من قسم `environment` واترك قيم `.env`.

## النشر على Railway (المسار الحالي الحي)

الرابط الحي الحالي مبني من فرع `main` في GitHub تلقائيًا — أي رفع (push) إلى `main` يعيد بناء Railway ونشره. للتحقق بعد أي نشر:

```bash
curl https://riadchat-production.up.railway.app/api/health
```

قارن حقل `version` مع بصمة ملف `dist/index.html` المحلية (`python3 -c "import hashlib,pathlib;print(hashlib.sha1(pathlib.Path('dist/index.html').read_bytes()).hexdigest()[:10])"`) — التطابق يعني أن الحي يعمل على آخر كود في `main`.

## نشر الشرائح المتراكمة 10–60 (2026-12-18)

الحالة عند كتابة هذا القسم: الشرائح 10–59 حية على الإنتاج
(PR #19 دُمج ونُشر على Railway)؛ الشريحة 60 (توثيق وتدقيق
نهائي للمدى 10–60) مكتملة ومختبرة محلياً على
`feat/overhaul-slice60` ولم تُنشر بعد، وتنتظر النشر بعد
انحدار كامل وفحوص حية.

### قبل النشر
1. نسخة احتياطية يدوية من لوحة المالك (`/api/ops/backups/create`)
   وتنزيلها خارج Railway، والتأكد أن `DB_ENCRYPTION_KEY` محفوظ
   خارج Railway (فقدانه يجعل الحالة غير قابلة للقراءة).
2. انحدار محلي كامل على رأس الشريحة 60: اختبارات الشرائح
   5/6/8–60 + `release:check` + typecheck + بناء، و`data/`
   مستعادة ببصمة مطابقة. (مجموع فحوص 10–59 وحدها 1,584؛
   استثناء بيئة معروف: p95 صوت حمل الشريحة 31 الموسع قد
   يتجاوز عتبته على معالج مشترك مع فقد 0% — يفشل على أساس
   الشريحة 31 نفسه أيضاً، فلا يُعد انحداراً من الشرائح اللاحقة.)
3. متغيرات بيئة جديدة كلها اختيارية/معطّلة افتراضياً فلا تغيير
   مطلوب قبل النشر: `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/
   `VAPID_SUBJECT` (Web Push)، `BACKUP_WEBHOOK_URL` +
   `BACKUP_WEBHOOK_SECRET` (دفع نسخ موقّع)، `OPS_ALERT_*` (عتبات
   تنبيه)، `LEDGER_RELATIONAL_MIRROR` (مرآة علائقية، مغلق)،
   `VOICE_SFU_ENABLED` + `LIVEKIT_*` (قرار SFU، مغلق والمرحّل
   يبقى)، `CSP_FRAME_ANCESTORS` (تضمين خارجي صريح فقط)،
   `GAME_TURN_TIMEOUT_MS`، `EMAIL_FROM`، `PGSSLMODE`، `PORT`،
   `CORS_ALLOWED_ORIGINS` (اسم قديم بديل لـ`ALLOWED_ORIGINS`)،
   `VITE_TURN_URL`. كلها موثقة في `.env.example` و
   `.env.production.example`.

### ترتيب النشر
- المسار المفضل: دفع رأس الشريحة 60 وحده فرعاً واحداً (يحوي
  10–60 كلها لأن الفروع مكدّسة) ثم PR واحد إلى `main` ودمج
  ونشر Railway واحد، بدل 50 نشراً متتالياً. ملاحظات كل شريحة
  (`OVERHAUL_SLICE*_NOTES.md`) توثق محتواها وأرقامها للمراجعة.
- دفع snapshot نصي فقط: ملفات PNG/ICO (أيقونات/رسوم متجر
  الشريحة 13) والحذوفات الثنائية (58 ملفاً ميتاً من الشريحة 7
  وصورة 708KB من الشريحة 11) لا تصل للبعيد بهذه الطريقة وتبقى
  محلية حتى مسار Git كامل؛ التطبيق لا يعتمد عليها (SVG نصي هو
  الهوية الحية).
- لا هجرة بيانات مدمرة في 10–60: الحقول الجديدة اختيارية وتُكمل
  عند التحميل، والأعلام الجديدة مغلقة افتراضياً.

### فحوص حية بعد النشر (كلها، لا صحة فقط)
1. `GET /api/health`: ‏ok، `dbMode: postgres`،
   `dbEncryptedAtRest: true`، `emailOtpPublic: false`، وإصدار
   جديد؛ الجذر 200 وترويسات CSP حاضرة.
2. `/coin.svg` و`/icon.svg` ‏200، ودخول مالك برمز بريد ولوحة
   تحكم ظاهرة له وحده (غير مالك 403 على عينة admin/ops).
3. حسابان اختباريان: غرفة ورسالة لحظية، بلاغ مصنف وكلمة
   مرشحة، عائلة مقفلة بطلب/قبول وإشعار، طاولة برسوم وتسوية،
   بحث عربي مطبّع — ثم حذف الحسابين وغرفهما.
4. بطاقة مقاييس المالك وشريط تنبيهاتها، ورفع خلفية غرفة
   ~1.2MB، وإطار WebSocket ضخم لا يُسقط الخادم.
5. بث الحالة الجديد على جهازين: دخول وإعادة اتصال (دلتا أو
   كامل بلا فجوة)، رسائل غرفة متتالية عند السقف، غرفة مقفلة
   لا تتسرب رسائلها لخارجي، وسلاسة الشاشات أثناء البثوث؛
   وp95 صوت على شبكة/جهاز حقيقيين (قياس الحمل المحلي على
   معالج مشترك لا يغني عنه).
6. تفعيلات لاحقة منفصلة بقرار المالك وحده، كلٌّ بفحصه: VAPID
   في Railway + اشتراك جهاز فعلي، TOTP من بطاقة اللوحة مع حفظ
   رموز الاسترداد، رابط+سر دفع النسخ مع مستقبِل يتحقق من
   التوقيع، `EMAIL_OTP_PUBLIC` فقط بعد مزود بريد يسلّم للعامة.

### التراجع
- كود: إعادة نشر نشر Railway السابق (الشريحة 59) — الحالة
  متوافقة رجعياً لأن حقول 10–60 اختيارية، لكن أي بيانات أُنشئت
  بميزات جديدة (طلبات عائلة/اشتراكات دفع/رهان تلقائي) تبقى في
  الحالة وتعود عند إعادة النشر للأمام.
- أعلام: إغلاق أي علم مفعّل (`EMAIL_OTP_PUBLIC`، مرآة ledger،
  SFU، VAPID، دفع النسخ) يعيد السلوك السابق فوراً دون حذف كود.
- لا تراجع عن `DB_ENCRYPTION_KEY`: تغييره أو حذفه بعد التشفير
  يجعل الحالة غير قابلة للقراءة والخادم يرفض الإقلاع بدل
  تدميرها؛ الاستعادة من نسخة احتياطية بنفس المفتاح فقط.
