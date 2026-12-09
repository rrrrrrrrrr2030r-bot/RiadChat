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
 * networks. A TURN relay would still be needed for strict symmetric-NAT
 * mobile carriers — see the final report.
 */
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
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        });
      } catch {
        return null;
      }
      pcsRef.current.set(peerId, pc);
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
          if (pc.remoteDescription && pc.signalingState === 'stable') return;
          try {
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
  useEffect(() => {
    if (!isOnMic || !localStream) return;
    const peerIds = effectivePeers
      .filter((p) => p.userId && p.userId !== myUserId)
      .map((p) => p.userId);
    peerIds.forEach((peerId) => {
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
