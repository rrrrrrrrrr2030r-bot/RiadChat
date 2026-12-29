// Run: npx tsx scripts/marah-voice-messages-test.ts
import fs from 'fs';
import { validateVoiceMessage } from '../server/directMessages.ts';
let passed=0, failed=0;
const check=(name:string,cond:boolean)=>{ if(cond){passed++;console.log('ok',name)}else{failed++;console.log('FAIL',name)} };
const server=fs.readFileSync('server.ts','utf8');
const view=fs.readFileSync('src/components/MessagesView.tsx','utf8');
const tiny='data:audio/webm;codecs=opus;base64,'+Buffer.from('fake-audio').toString('base64');
check('valid voice accepted', validateVoiceMessage(tiny,5).ok===true);
check('non-audio rejected', validateVoiceMessage('data:text/html;base64,PHNjcmlwdD4=',5).ok===false);
check('oversize rejected', validateVoiceMessage('data:audio/webm;base64,'+'A'.repeat(700_001),5).ok===false);
check('duration bounds', validateVoiceMessage(tiny,0).ok===false && validateVoiceMessage(tiny,61).ok===false && validateVoiceMessage(tiny,60).ok===true);
check('server validates + stores voice', server.includes('validateVoiceMessage(req.body.audioDataUrl') && server.includes('createMessage(me, resolved.recipient, text, voice)'));
check('audio stripped from state sync', server.includes('audioDataUrl: undefined'));
check('client records capped 60s low bitrate', view.includes('MediaRecorder') && view.includes('audioBitsPerSecond: 24000') && view.includes('sec >= 60'));
check('client plays voice + mic button', view.includes('<audio controls') && view.includes('تسجيل رسالة صوتية'));
check('no free/host promises added', !view.includes('عملات مجانية') && !view.includes('وكالة'));
console.log(`\nmarah-voice-messages: ${passed} passed, ${failed} failed`);
if(failed) process.exit(1);
