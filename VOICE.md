# صوت غرف رياض شات (WebRTC)

- الإشارة عبر WebSocket `/ws` (offer/answer/ICE)، والمايك عبر `getUserMedia`.
- STUN عام مضمّن (Google) للشبكات العادية.
- TURN اختياري: `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` — أضف مزود TURN (Twilio / Cloudflare / ExpressTURN) لاحقاً لشبكات الجوال الصارمة symmetric-NAT. بدون TURN قد لا يصل الصوت بين جهازين على شبكات جوال معيّنة.
- حلّ التعارض (glare) عند كون الطرفين على المايك: perfect negotiation + فلتر `myUserId > peerId`، مع rollback للطرف الأصغر.
- إعادة إرسال `auth` عند فتح WebSocket للتأكد من هوية السيرفر (`wsAuthUserIds`) قبل أي إشارة صوتية.
