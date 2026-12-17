# رياض شات — دليل النشر على الخوادم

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
عند التشغيل على الخادم (production) لن يظهر الكود داخل الشاشة — يجب توصيل خدمة بريد. الطريقة المجانية الموصى بها:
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
بعدها تصل أكواد 2FA للوكالات واسترداد المالك مباشرة على البريد. (بديل مدفوع: Resend أو Twilio للرسائل النصية، الحقول موجودة في قالب `.env.production.example`)

### مفتاح الدخول برمز البريد للعامة `EMAIL_OTP_PUBLIC` (الشريحة الثامنة)
- افتراضياً **مغلق** (`false` أو غير مضبوط): شاشة الدخول تُظهر كلمة المرور وGoogle وFacebook والهاتف فقط، والخادم يرفض طلبات رمز البريد للعامة برسالة عربية واضحة، ويبقى بريد المالك (`PRIMARY_ADMIN_EMAIL`) وحده قادراً على طلب رمز. استعادة كلمة المرور للمستخدمين تتم عبر دعم المالك من لوحة التحكم (إعادة تعيين + إلغاء الجلسات).
- لا تفعّله إلا بعد تجهيز مزود بريد يسلّم فعلاً لأي عنوان: إما Gmail SMTP بكلمة مرور تطبيق صحيحة في `SMTP_PASS`، أو نطاق مرسِل موثّق في Resend مع `OTP_EMAIL_FROM` على ذلك النطاق (مرسِل Resend التجريبي يسلّم لبريد صاحب الحساب فقط).
- خطوات التفعيل: 1) اضبط SMTP أو نطاق Resend في Railway وأعد النشر، واختبر رمزاً إلى بريد المالك (يثبت أن المزود يعمل جزئياً فقط). 2) اضبط `EMAIL_OTP_PUBLIC=true` في Railway وأعد النشر. 3) فوراً تحقق أن `GET /api/health` يُظهر `emailOtpPublic: true`، وأن زر «كود البريد» ظهر، وجرّب دخولاً كاملاً برمز إلى بريد **غير بريد المالك** وتأكد من وصوله فعلياً. 4) إن فشل الاختبار، أعد `EMAIL_OTP_PUBLIC=false` وأعد النشر مباشرة حتى يُصلح المزود.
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
