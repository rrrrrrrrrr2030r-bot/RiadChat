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

## الحفظ الدائم (Postgres + جلسات 30 يوم)

التطبيق يدعم `DATABASE_URL` (Railway Postgres / Supabase / أي Postgres):
- عند ضبطها، تُحفظ الحالة كاملة (مستخدمون، غرف، منشورات، بيانات اعتماد، `tokenVersion`) في جدول `app_state` بما يحترم تشفير `DB_ENCRYPTION_KEY`، وتبقى بعد كل redeploy.
- عند عدم ضبطها، يعمل الوضع المحلي (ملف `data/riyadh-chat-db.json`) كـ fallback.
- الجلسات: رموز HMAC بلا حالة خادمية، صلاحيتها 30 يومًا (`Max-Age=2592000`). إذا لم تُضبط `SESSION_SECRET`، يولّد التطبيق مفتاحًا ويحفظه في Postgres (وملف `data/session-secret.txt`) حتى تبقى الجلسات عبر إعادات التشغيل. الـ logout وowner-recovery (رفع `tokenVersion`) ما زالا يلغيان الجلسات فورًا.

في Railway: أضف خدمة Postgres إلى مشروعك، ثم في خدمة RiadChat أضف متغير `DATABASE_URL` بمرجع `${{Postgres.DATABASE_URL}}` (أو الصقه يدويًا)، ثم أعد النشر. تحقق بـ `GET /api/health` — يجب أن ترى `"dbMode":"postgres"`.
