# مرح — Android TWA / Google Play

المسار المعتمد للإطلاق الأول هو Trusted Web Activity من PWA الحي على Railway،
بالحزمة النهائية `com.riadchat.app` والإصدار `2.5.0` (`versionCode 25`).
إعداد Bubblewrap الجاهز في `twa-manifest.json`، وPlay Billing مفعّل فيه،
والويب يستخدم Digital Goods API + Payment Request داخل نسخة Play.

> لا يوجد مفتاح توقيع في هذا المستودع ولا يجب أن يوجد. المسار المتوقع
> `../riadchat-upload.keystore` خارج Git، وكلمات مروره عند المالك فقط.

## المتطلبات على جهاز البناء

- Node.js 18 أو أحدث.
- JDK 17 بالضبط (Bubblewrap يستطيع تنزيله عند أول تشغيل).
- Android SDK / command-line tools (Bubblewrap يستطيع تنزيلها أيضاً).
- نشر أحدث نسخة ويب أولاً، لأن TWA يقرأ manifest والأيقونات من النطاق الحي:
  `https://riadchat-production.up.railway.app/manifest.webmanifest`

في بيئة الشريحة السابعة لم يكن JDK/Android SDK مثبتين، وفشل تنزيل Bubblewrap
التلقائي لـJDK بخطأ SSL، لذلك لم يُبنَ AAB محلياً. الإعداد والفحص المحلي جاهزان،
والبناء يتم بالخطوات التالية على جهاز تتوفر فيه الأدوات أو ينجح التنزيل.

## توليد مشروع Android وبناء AAB

من جذر المستودع:

```bash
bun run release:check
bun run twa:validate
bun run twa:doctor
bun run twa:update
bun run twa:build
```

- `twa:update` يولّد مشروع Android داخل `twa/` من `twa-manifest.json`.
  لا تحرر الملفات المولدة يدوياً؛ عدّل `twa-manifest.json` ثم أعد `update`.
- عند أول `build` قد يطلب Bubblewrap قبول تراخيص Android SDK وإنشاء مفتاح
  الرفع إن لم يوجد. أنشئه خارج المستودع في المسار أعلاه واحفظ نسختين آمنتين.
- النواتج: `twa/app-release-bundle.aab` للرفع إلى Play،
  و`twa/app-release-signed.apk` للاختبار المباشر على جهاز.
- قبل الرفع تحقق في المشروع المولد/Console أن `targetSdkVersion` هو 36 أو
  أعلى؛ منذ 31 أغسطس 2026 تطلب Play API 36 للتطبيقات والتحديثات الجديدة.
  إن ولّد إصدار Bubblewrap أقدم قيمة أقل، حدّث Bubblewrap وأعد التوليد والبناء.
- لكل رفع لاحق زد `appVersionCode` في `twa-manifest.json` (وحدّث
  `appVersion` عند الحاجة) ثم أعد `twa:update` و`twa:build`.

لبناء تجريبي بلا توقيع فقط (لا يصلح للرفع):

```bash
npx --yes @bubblewrap/cli@1.28.1 build \
  --manifest=twa/twa-manifest.json --skipSigning
```

## Digital Asset Links

1. ارفع أول AAB إلى Internal testing وفعّل Play App Signing.
2. من Play Console ← Release ← Setup ← App integrity انسخ بصمة SHA-256
   الخاصة بـ**App signing key** (ليست بصمة مفتاح الرفع وحده).
3. ضعها مكان placeholder في `public/.well-known/assetlinks.json`.
4. انشر الويب على Railway وتحقق أن الرابط التالي يرجع 200 وJSON بالحزمة
   والبصمة نفسها:
   `https://riadchat-production.up.railway.app/.well-known/assetlinks.json`
5. ثبّت نسخة الاختبار من Play وافتحها؛ يجب أن تفتح بلا شريط متصفح.
   للاختبار المحلي قبل Play App Signing يمكن إضافة بصمة مفتاح الرفع مؤقتاً
   عنصراً ثانياً ثم إزالتها قبل الإنتاج.

البصمة ليست سراً، لكن لا يملكها إلا حساب Play بعد أول رفع، لذلك يبقى
placeholder محجوباً بـ404 حتى تُستبدل.

## Play Billing

- أنشئ المنتجات العشرة الحالية في `store-listing/PRODUCTS.md` بنفس المعرّفات وفعّلها.
- أكمل Payments profile والضرائب والحساب البنكي في Play Console.
- ضع مفاتيح حساب الخدمة في Railway فقط كما في `DEPLOY_PLAY_BILLING.md`.
- أضف حسابك License tester، وثبّت من Internal testing، واشترِ `gold_6m`،
  ثم تحقق أن الرصيد أُضيف مرة واحدة وأن الشراء استُهلك، واختبر الاسترداد.
- داخل TWA لا تعرض روابط دفع خارجية للعملات الرقمية؛ الشراء يتم عبر
  Google Play Billing فقط.

## لقطات المتجر الحقيقية

لا تستخدم اللقطات القديمة المحذوفة ولا لقطات تطبيقات أخرى. بعد نشر أحدث ويب
وتثبيت نسخة الاختبار على هاتف حقيقي، التقط من التطبيق نفسه بلا شريط متصفح
ولا بيانات شخصية:

1. قائمة الغرف الترفيهية.
2. غرفة صوتية بالمقاعد والهدايا.
3. صالة الألعاب أو طاولة لعب جماعية.
4. المحفظة وباقات الشحن المدفوعة.
5. الملف الشخصي/SVIP أو العائلة.

استخدم مقاس الهاتف الأصلي، ويفضل 1080×1920 أو نسبة 9:16، وراجع كل لقطة
قبل رفعها. الصورة المميزة 1024×500 والأيقونة 512×512 منفصلتان عن اللقطات.
