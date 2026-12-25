import { useCallback, useEffect, useRef, useState } from 'react';
import { shallowEqual, useAppSelector } from '../context/AppContext';

export type VoicePeer = { userId: string; seatNumber: number };

/**
 * Voice-room audio transport.
 *
 * Audio is relayed through the app's own authenticated WebSocket (/ws)
 * by the server to everyone seated in or watching the room. This is a
 * deliberate reliability choice: STUN-only peer-to-peer WebRTC cannot
 * establish media on mobile carriers that use symmetric NAT/CGNAT
 * (the norm on cellular networks), which is why "nobody hears me"
 * happened even though signaling worked. Instead, a seated speaker's
 * microphone is sent as short compressed chunks (MediaRecorder Opus)
 * over the socket and decoded + played on each listener's device, so
 * voice works on any network because it is ordinary HTTPS/WSS traffic
 * to our server.
 *
 * Each decoded chunk is fed into a per-peer MediaStreamDestination, so
 * the exposed remoteStreams API (uid -> MediaStream) is unchanged and
 * the room view can keep rendering hidden <audio> elements per peer.
 */

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  for (const mimeType of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mimeType)) return mimeType;
    } catch {
      // Ignore probing errors
    }
  }
  return undefined;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function useVoiceMesh(args: {
  roomId: string | null;
  myUserId: string;
  isOnMic: boolean;
  peers: VoicePeer[];
}) {
  // Slice 39: section selector — actions only; voice mesh never re-renders on broadcasts.
  const { sendVoiceAudio, subscribeVoiceAudio, sendVoiceWatch } = useAppSelector(
    (app) => ({ sendVoiceAudio: app.sendVoiceAudio, subscribeVoiceAudio: app.subscribeVoiceAudio, sendVoiceWatch: app.sendVoiceWatch }),
    shallowEqual
  );
  const { roomId, myUserId, isOnMic } = args;
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const roomIdRef = useRef<string | null>(roomId);
  roomIdRef.current = roomId;
  const myUserIdRef = useRef(myUserId);
  myUserIdRef.current = myUserId;
  const sendAudioRef = useRef(sendVoiceAudio);
  sendAudioRef.current = sendVoiceAudio;
  const watchRef = useRef(sendVoiceWatch);
  watchRef.current = sendVoiceWatch;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const destByPeerRef = useRef<Map<string, MediaStreamAudioDestinationNode>>(new Map());
  const decodeChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const nextPlayTimeRef = useRef<Map<string, number>>(new Map());

  const getAudioContext = useCallback((): AudioContext | null => {
    const existing = audioCtxRef.current;
    if (existing) return existing;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const playChunk = useCallback(
    async (peerId: string, base64: string) => {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      let buffer: AudioBuffer;
      try {
        buffer = await ctx.decodeAudioData(base64ToArrayBuffer(base64));
      } catch {
        // Drop undecodable chunk; the next chunk re-syncs the stream
        return;
      }
      let destination = destByPeerRef.current.get(peerId);
      if (!destination) {
        destination = ctx.createMediaStreamDestination();
        destByPeerRef.current.set(peerId, destination);
        const stream = destination.stream;
        setRemoteStreams((prev) => (prev[peerId] ? prev : { ...prev, [peerId]: stream }));
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      const now = ctx.currentTime;
      const scheduled = nextPlayTimeRef.current.get(peerId) || 0;
      let startAt = Math.max(now + 0.02, scheduled);
      // Latency guard: if the queue is far behind, skip ahead instead of
      // playing minutes of stale audio.
      if (startAt > now + 2) {
        startAt = now + 0.02;
      }
      source.start(startAt);
      nextPlayTimeRef.current.set(peerId, startAt + buffer.duration);
    },
    [getAudioContext]
  );

  // Local microphone stream while on-mic
  useEffect(() => {
    if (!roomId || !isOnMic) {
      setVoiceReady(false);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          if (!cancelled) setVoiceError('المتصفح لا يدعم الميكروفون');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setLocalStream(stream);
        setVoiceError(null);
        setVoiceReady(true);
      } catch {
        if (!cancelled) {
          setVoiceError('تعذر تفعيل الميكروفون — تحقق من إذن المتصفح');
          setVoiceReady(false);
        }
      }
    };
    void start();
    return () => {
      cancelled = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setLocalStream(null);
    };
  }, [roomId, isOnMic]);

  // Capture the mic (speech-level meter source) and stream compressed
  // chunks to the room through the server relay.
  useEffect(() => {
    if (!roomId || !isOnMic || !localStream) return;
    if (typeof MediaRecorder === 'undefined') {
      setVoiceError('المتصفح لا يدعم الميكروفون');
      return;
    }
    const mimeType = pickRecorderMimeType();
    let recorder: MediaRecorder | null = null;
    try {
      // Weak-network cap: 24 kbps Opus speech is clear and keeps a
      // speaker near 3 KB/s before base64, instead of the browser
      // default which can be several times larger on mobile data.
      recorder = new MediaRecorder(localStream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 24_000,
      });
    } catch {
      try {
        recorder = new MediaRecorder(localStream, mimeType ? { mimeType } : undefined);
      } catch {
        setVoiceError('تعذر تفعيل الميكروفون — تحقق من إذن المتصفح');
        return;
      }
    }
    let seq = 0;
    recorder.ondataavailable = (evt) => {
      if (!evt.data || evt.data.size === 0) return;
      void evt.data
        .arrayBuffer()
        .then((buf) => {
          const activeRoomId = roomIdRef.current;
          if (!activeRoomId) return;
          sendAudioRef.current(activeRoomId, arrayBufferToBase64(buf), seq++);
        })
        .catch(() => {
          // Ignore chunk encoding failures
        });
    };
    try {
      recorder.start(200);
    } catch {
      setVoiceError('تعذر تفعيل الميكروفون — تحقق من إذن المتصفح');
      return;
    }
    return () => {
      try {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore
      }
    };
  }, [roomId, isOnMic, localStream]);

  // Receive relayed audio chunks, decode and play them per peer.
  useEffect(() => {
    const unsubscribe = subscribeVoiceAudio((msg) => {
      if (!roomIdRef.current || msg.roomId !== roomIdRef.current) return;
      const peerId = msg.from;
      if (!peerId || peerId === myUserIdRef.current) return;
      const prev = decodeChainRef.current.get(peerId) || Promise.resolve();
      const next = prev
        .then(() => playChunk(peerId, msg.data))
        .catch(() => {
          // Drop chunk on decode/playback failure
        });
      decodeChainRef.current.set(peerId, next);
    });
    return unsubscribe;
  }, [subscribeVoiceAudio, playChunk]);

  // Register as a room watcher so the server relays audio + presence to us
  useEffect(() => {
    if (!roomId) return;
    watchRef.current(roomId);
    return () => {
      watchRef.current(null);
    };
  }, [roomId]);

  // Reset playback state when switching rooms
  useEffect(() => {
    setRemoteStreams({});
    destByPeerRef.current.clear();
    decodeChainRef.current.clear();
    nextPlayTimeRef.current.clear();
  }, [roomId]);

  // Close the shared playback context on unmount
  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  return { localStream, remoteStreams, voiceError, voiceReady };
}
