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
