# صوت غرف رياض شات (ترحيل WebSocket)

- الوضع الحالي المنشور: الميكروفون يُلتقط بـ `getUserMedia` ويُرحَّل عبر WebSocket `/ws` نفسه (مقاطع Opus من MediaRecorder)، والخادم يوزّعه على كل من في الغرفة، وكل جهاز يفكّ الترميز ويشغّل محليًا (`src/hooks/useVoiceMesh.ts`).
- هذا يعني أن الصوت يعمل بدون مفاتيح مدفوعة وبدون TURN على شبكات الجوال (لأنه مجرد حركة WSS عادية إلى خادمنا)، وهو سبب اختيار هذا التصميم بدل WebRTC المباشر.
- TURN اختياري مستقبلي فقط: `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` — يصلح عند إضافة مسار WebRTC مباشر لاحقًا لشبكات الجوال الصارمة symmetric-NAT. يوجد ملف coturn اختياري في docker-compose تحت profile باسم `turn`.
- LiveKit اختياري مستقبلي أيضًا: حقول `LIVEKIT_*` موجودة في قالب البيئة للتوثيق، لكن البناء الحالي لا يعتمد عليه.
- مصادقة الصوت: `auth` عند فتح WebSocket، والخادم لا يرحّل إلا لمستخدمين موثّقين داخل الغرفة (`wsAuthUserIds` + `voice:presence`).
