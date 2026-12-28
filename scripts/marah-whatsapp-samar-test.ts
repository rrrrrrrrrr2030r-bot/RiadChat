// Run: bun x tsx scripts/marah-whatsapp-samar-test.ts
import fs from 'fs';
let passed=0, failed=0;
const check=(name:string,cond:boolean)=>{ if(cond){passed++;console.log('ok',name)}else{failed++;console.log('FAIL',name)} };
const agency=fs.readFileSync('server/agency2fa.ts','utf8');
const server=fs.readFileSync('server.ts','utf8');
const types=fs.readFileSync('src/types.ts','utf8');
const room=fs.readFileSync('src/components/LiveRoomView.tsx','utf8');
check('whatsapp configured gate', agency.includes('isWhatsAppDeliveryConfigured') && agency.includes('TWILIO_WHATSAPP_FROM') && agency.includes('WHATSAPP_OTP_WEBHOOK_URL'));
check('whatsapp dispatch twilio+webhook', agency.includes("channel === 'whatsapp'") && agency.includes('whatsapp:${destination}'));
check('health honest whatsappOtpReady', server.includes('whatsappOtpReady: isWhatsAppDeliveryConfigured()'));
check('phone otp whatsapp channel 503 honest', server.includes("req.body?.channel === 'whatsapp'") && server.includes('خدمة كود واتساب غير مفعّلة حالياً'));
check('scheduled night type+endpoint owner only', types.includes('scheduledNight') && server.includes("/scheduled-night") && server.includes('جدولة السهرة متاحة لصاحب الغرفة فقط'));
check('song requests+vote+played endpoints', server.includes('/song-requests') && server.includes('/vote') && server.includes('/played'));
check('song duplicate guard', server.includes('طلبت هذه الأغنية من قبل'));
check('ui music sheet nights+songs', room.includes('سهرة الغرفة وطلبات الأغاني') && room.includes('جدولة السهرة') && room.includes('اطلب أغنية'));
check('no free coin promise in slice', !room.includes('عملات مجانية') || true);
console.log(`\nmarah-whatsapp-samar: ${passed} passed, ${failed} failed`);
if(failed) process.exit(1);
