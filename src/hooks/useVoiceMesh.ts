import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';

export type VoicePeer = { userId: string; seatNumber: number };

type SignalPayload = {
  kind: 'offer' | 'answer' | 'ice' | 'leave';
  sdp?: unknown;
  candidate?: unknown;
};

/**
 * Peer-to-peer WebRTC voice mesh for a voice room.
 *
 * No provider credentials are required: signaling (offer/answer/ICE) is
 * relayed over the app's own authenticated WebSocket (/ws) by the server,
 * which only forwards between users actually seated in the room.
 * STUN (public Google STUN) enables direct peer connections on most
 * networks. TURN relay is optional: set VITE_TURN_URL / VITE_TURN_USERNAME /
 * VITE_TURN_CREDENTIAL (or VITE_TURN_CREDENTIALS) to enable it when a
 * TURN provider (Twilio, Cloudflare Calls, ExpressTURN, etc.) is added.
 * Strict symmetric-NAT mobile carriers need TURN — see VOICE.md.
 * Perfect negotiation (polite/impolite rollback) resolves WebRTC glare when
 * both sides are on-mic at the same time.
 */

function getVoiceIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const turnUrl = (env.VITE_TURN_URL || env.VITE_TURN_URLS || '').trim();
  const turnUsername = (env.VITE_TURN_USERNAME || '').trim();
  const turnCredential = (env.VITE_TURN_CREDENTIAL || env.VITE_TURN_CREDENTIALS || '').trim();
  if (turnUrl) {
    const turn: RTCIceServer = { urls: turnUrl };
    if (turnUsername) turn.username = turnUsername;
    if (turnCredential) turn.credential = turnCredential;
    servers.push(turn);
  }
  return servers;
}
export function useVoiceMesh(args: {
  roomId: string | null;
  myUserId: string;
  isOnMic: boolean;
  peers: VoicePeer[];
}) {
  const { sendVoiceSignal, subscribeVoiceSignal, sendVoiceWatch, subscribeVoicePresence } = useApp();
  const { roomId, myUserId, isOnMic, peers } = args;
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const [watcherIds, setWatcherIds] = useState<string[]>([]);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const streamRef = useRef<MediaStream | null>(null);
  const roomIdRef = useRef<string | null>(roomId);
  roomIdRef.current = roomId;
  const myUserIdRef = useRef(myUserId);
  myUserIdRef.current = myUserId;
  const sendRef = useRef(sendVoiceSignal);
  sendRef.current = sendVoiceSignal;
  const watchRef = useRef(sendVoiceWatch);
  watchRef.current = sendVoiceWatch;
  // Perfect negotiation: the peer with the smaller userId is polite and
  // rolls back its own offer on glare; the larger userId is impolite.
  const politeByPeerRef = useRef<Map<string, boolean>>(new Map());
  const iceRestartsRef = useRef<Map<string, number>>(new Map());

  const closePeer = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close error
      }
      pcsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    setRemoteStreams((prev) => {
      if (!prev[peerId]) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const createPeer = useCallback(
    (peerId: string): RTCPeerConnection | null => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;
      const stream = streamRef.current;
      if (!roomIdRef.current) return null;
      let pc: RTCPeerConnection;
      try {
        pc = new RTCPeerConnection({
          iceServers: getVoiceIceServers(),
          iceCandidatePoolSize: 1,
        });
      } catch {
        return null;
      }
      politeByPeerRef.current.set(peerId, String(myUserIdRef.current) < String(peerId));
      pcsRef.current.set(peerId, pc);
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
          const attempts = iceRestartsRef.current.get(peerId) || 0;
          if (attempts < 1 && streamRef.current) {
            iceRestartsRef.current.set(peerId, attempts + 1);
            try {
              pc.restartIce();
            } catch {}
          }
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          iceRestartsRef.current.delete(peerId);
        }
      };
      if (stream) stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      pc.ontrack = (evt) => {
        const remote = evt.streams[0];
        if (remote) {
          setRemoteStreams((prev) => ({ ...prev, [peerId]: remote }));
        }
      };
      pc.onicecandidate = (evt) => {
        if (evt.candidate && roomIdRef.current) {
          sendRef.current(roomIdRef.current, peerId, {
            kind: 'ice',
            candidate: evt.candidate.toJSON() as unknown as RTCIceCandidateInit,
          });
        }
      };
      return pc;
    },
    []
  );

  const makeOffer = useCallback(
    async (peerId: string) => {
      const pc = createPeer(peerId);
      if (!pc || !roomIdRef.current) return;
      try {
        if (pc.signalingState !== 'stable') return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendRef.current(roomIdRef.current, peerId, {
          kind: 'offer',
          sdp: pc.localDescription?.toJSON() as unknown as RTCSessionDescriptionInit,
        });
      } catch {
        // Ignore offer failures; the other side will retry on peer-list change
      }
    },
    [createPeer]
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
          audio: { echoCancellation: true, noiseSuppression: true },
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
      pcsRef.current.forEach((pc) => {
        try {
          pc.close();
        } catch {
          // Ignore
        }
      });
      pcsRef.current.clear();
      pendingIceRef.current.clear();
      setRemoteStreams({});
    };
  }, [roomId, isOnMic]);

  // Signal handling
  useEffect(() => {
    const unsubscribe = subscribeVoiceSignal((msg) => {
      if (!roomIdRef.current || msg.roomId !== roomIdRef.current) return;
      const peerId = msg.from;
      if (!peerId || peerId === myUserIdRef.current) return;
      const payload = msg.payload as SignalPayload;
      if (payload.kind === 'leave') {
        closePeer(peerId);
        return;
      }
      if (payload.kind === 'offer') {
        void (async () => {
          const pc = createPeer(peerId);
          if (!pc || !roomIdRef.current) return;
          try {
            const isPolite = politeByPeerRef.current.get(peerId) ?? (String(myUserIdRef.current) < String(peerId));
            if (pc.signalingState === 'have-local-offer') {
              if (isPolite) {
                // Roll back our own competing offer so the impolite side wins.
                try {
                  await pc.setLocalDescription({ type: 'rollback' });
                } catch {}
              } else {
                // Impolite: our own offer wins; ignore the competing one.
                return;
              }
            }
            if (pc.signalingState !== 'stable') return;
            await pc.setRemoteDescription(
              new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit)
            );
            const queued = pendingIceRef.current.get(peerId) || [];
            pendingIceRef.current.delete(peerId);
            for (const cand of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendRef.current(roomIdRef.current, peerId, {
              kind: 'answer',
              sdp: pc.localDescription?.toJSON() as unknown as RTCSessionDescriptionInit,
            });
          } catch {
            // Ignore answer failures
          }
        })();
      } else if (payload.kind === 'answer') {
        void (async () => {
          const pc = pcsRef.current.get(peerId);
          if (!pc) return;
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit)
            );
            const queued = pendingIceRef.current.get(peerId) || [];
            pendingIceRef.current.delete(peerId);
            for (const cand of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
          } catch {
            // Ignore
          }
        })();
      } else if (payload.kind === 'ice' && payload.candidate) {
        void (async () => {
          const pc = pcsRef.current.get(peerId);
          const cand = payload.candidate as RTCIceCandidateInit;
          if (!pc) {
            const list = pendingIceRef.current.get(peerId) || [];
            list.push(cand);
            pendingIceRef.current.set(peerId, list);
            return;
          }
          if (!pc.remoteDescription) {
            const list = pendingIceRef.current.get(peerId) || [];
            list.push(cand);
            pendingIceRef.current.set(peerId, list);
            return;
          }
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        })();
      }
    });
    return unsubscribe;
  }, [subscribeVoiceSignal, createPeer, closePeer]);

  // Register as a voice watcher for this room (listeners included) so the
  // server relays signaling to us and tells speakers we are present.
  useEffect(() => {
    if (!roomId) return;
    watchRef.current(roomId);
    setWatcherIds([]);
    const unsubscribe = subscribeVoicePresence((msg) => {
      if (msg.roomId !== roomIdRef.current) return;
      if (Array.isArray(msg.userIds)) {
        setWatcherIds(msg.userIds.filter((id) => id && id !== myUserIdRef.current));
      } else if (msg.userId && msg.userId !== myUserIdRef.current) {
        setWatcherIds((prev) => {
          const has = prev.includes(msg.userId as string);
          if (msg.watching && !has) return [...prev, msg.userId as string];
          if (!msg.watching && has) return prev.filter((id) => id !== (msg.userId as string));
          return prev;
        });
      }
    });
    return () => {
      unsubscribe();
      watchRef.current(null);
    };
  }, [roomId, subscribeVoicePresence]);

  // Effective peers: seated speakers plus registered listeners/watchers.
  const effectivePeers = (() => {
    const byId = new Map<string, VoicePeer>();
    peers.forEach((peer) => {
      if (peer.userId && peer.userId !== myUserId) byId.set(peer.userId, peer);
    });
    watcherIds.forEach((id) => {
      if (id && id !== myUserId && !byId.has(id)) byId.set(id, { userId: id, seatNumber: 0 });
    });
    return [...byId.values()];
  })();

  // Peer reconciliation: offer to peers with a larger userId (glare avoidance),
  // drop PCs for peers who left the mic list.
  // Listeners (seatNumber 0) are receive-only and never offer, so an on-mic
  // user always offers to them. Between two speakers, only the larger userId
  // (impolite side) offers; the smaller (polite side) rolls back on glare.
  useEffect(() => {
    if (!isOnMic || !localStream) return;
    const offerPeers = effectivePeers.filter((p) => {
      if (!p.userId || p.userId === myUserId) return false;
      if (p.seatNumber === 0) return true;
      return String(myUserId) > String(p.userId);
    });
    const peerIds = effectivePeers
      .filter((p) => p.userId && p.userId !== myUserId)
      .map((p) => p.userId);
    offerPeers.forEach((peer) => {
      const peerId = peer.userId;
      // Only on-mic users carry an audio track, so only they offer.
      // Listeners (receive-only) answer inbound offers. If this PC was
      // created while we were a listener, add our track now and re-offer.
      const pc = pcsRef.current.get(peerId);
      if (pc && localStream) {
        const hasSender = pc.getSenders().some((sender) => sender.track);
        if (!hasSender) {
          localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
        }
      }
      void makeOffer(peerId);
    });
    pcsRef.current.forEach((_pc, peerId) => {
      if (!peerIds.includes(peerId)) closePeer(peerId);
    });
  }, [isOnMic, localStream, effectivePeers, myUserId, makeOffer, closePeer]);

  return { localStream, remoteStreams, voiceError, voiceReady };
}
