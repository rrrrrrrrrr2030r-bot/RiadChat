// Weak-network voice slice (2026-12-25): cap recorder bitrate so a
// speaker on mobile data stays near 3 KB/s before base64, capture
// mono, and skip stale playback sooner instead of trailing seconds
// behind the room. Fallback keeps mic working where the bitrate
// option is rejected.
// Run: bun x tsx scripts/marah-voice-weak-network-test.ts
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const voice = fs.readFileSync(path.join(root, 'src/hooks/useVoiceMesh.ts'), 'utf8');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
}

check('recorder bitrate capped at 24 kbps', voice.includes('audioBitsPerSecond: 24_000'));
check('fallback recorder without bitrate option', (voice.match(/new MediaRecorder/g) || []).length >= 2);
check('mono capture requested', voice.includes('channelCount: 1'));
check('echo cancellation + noise suppression kept', voice.includes('echoCancellation: true') && voice.includes('noiseSuppression: true'));
check('stale playback guard tightened to 2s', voice.includes('startAt > now + 2'));
check('200ms chunks kept', voice.includes('recorder.start(200)'));
check('opus-first mime candidates kept', voice.includes("'audio/webm;codecs=opus'"));

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
