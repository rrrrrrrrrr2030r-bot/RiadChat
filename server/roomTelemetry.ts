// Slice 51: pure room-telemetry factory extracted from server.ts —
// the per-room point history (capped), the event-spike accumulator,
// the global sequence counter and the point formula, all derived
// from real room state only (no fabricated history, no magic base
// constants). The WebSocket server, the room lookup, the 3s
// heartbeat timer and the room broadcast stay in server.ts and are
// injected here (client count, findRoom, broadcastToRoom), exactly
// as the inline helpers closed over them. Deliberate hardening,
// finite inputs unchanged:
//  - non-finite listeners/heat/spikes/client-count (NaN/Infinity
//    from a corrupt persisted record) sanitize to 0 instead of
//    poisoning the point, and non-array seats/messages (or null
//    entries) count as empty instead of crashing the heartbeat;
//  - pruneRoomTelemetry drops history/accumulator entries for
//    rooms that no longer exist (the maps previously grew forever
//    across deleted rooms); server.ts calls it on the heartbeat.
import type { RoomTelemetryPoint } from '../src/types.ts';

export const MAX_TELEMETRY_POINTS = 16;

export interface TelemetrySpikes {
  interaction?: number;
  voice?: number;
  heatGames?: number;
}

/** The slice of a room these helpers read (structural, so server.ts
    keeps owning the full VoiceRoom shape). */
export interface TelemetryRoom {
  id: string;
  seats: ReadonlyArray<{ userId: string | null; isMuted: boolean; isSpeaking: boolean }>;
  messages: ReadonlyArray<{ type: string }>;
  listeners: number;
  heat: number;
}

export interface RoomTelemetryDeps {
  /** Connected WebSocket clients right now (wss.clients.size). */
  clientCount: () => number;
  findRoom: (roomId: string) => TelemetryRoom | undefined;
  broadcastToRoom: (roomId: string, payload: Record<string, unknown>) => void;
  now?: () => number;
}

const finiteOr0 = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export function formatTelemetryLabel(ts: number): string {
  const d = new Date(finiteOr0(ts));
  return `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function createRoomTelemetry(deps: RoomTelemetryDeps) {
  const now = deps.now ?? Date.now;
  let telemetrySeq = 1;
  const roomTelemetryMap = new Map<string, RoomTelemetryPoint[]>();
  const roomEventAccumulator = new Map<
    string,
    { interactionSpike: number; voiceSpike: number; heatGameSpike: number }
  >();

  const buildTelemetryPoint = (
    room: TelemetryRoom,
    ts: number,
    spikes?: TelemetrySpikes
  ): RoomTelemetryPoint => {
    const seats = Array.isArray(room.seats) ? room.seats : [];
    const messages = Array.isArray(room.messages) ? room.messages : [];
    const listeners = finiteOr0(room.listeners);
    const heat = finiteOr0(room.heat);
    const clients = finiteOr0(deps.clientCount());
    const activeMics = seats.filter((s) => Boolean(s?.userId)).length;
    const speakingMics = seats.filter((s) => Boolean(s?.userId) && !s.isMuted && s.isSpeaking).length;
    const giftsCount = messages.filter((m) => m?.type === 'gift').length;
    const achievementCount = messages.filter((m) => m?.type === 'achievement').length;
    const liveClientsBoost = Math.min(20, clients * 2);

    // All metrics derive from real room state only — no magic base constants.
    const interactionBase =
      Math.min(55, messages.length * 3) +
      giftsCount * 8 +
      speakingMics * 9 +
      finiteOr0(spikes?.interaction);

    const voiceOnlineBase =
      Math.min(48, Math.round(listeners * 0.45)) +
      activeMics * 7 +
      speakingMics * 11 +
      liveClientsBoost +
      finiteOr0(spikes?.voice);

    const heatLogScore = heat > 0 ? Math.min(60, Math.round(Math.log10(heat + 10) * 7.5)) : 0;
    const heatGamesBase =
      heatLogScore +
      giftsCount * 6 +
      achievementCount * 10 +
      finiteOr0(spikes?.heatGames);

    return {
      seq: telemetrySeq++,
      timestamp: ts,
      label: formatTelemetryLabel(ts),
      interaction: Math.min(220, Math.round(interactionBase)),
      voiceOnline: Math.min(220, Math.round(voiceOnlineBase)),
      heatGames: Math.min(220, Math.round(heatGamesBase)),
      activeMics,
      speakingMics,
      listeners: listeners + Math.max(0, clients - 1),
      messagesCount: messages.length,
      giftsCount,
      roomHeat: heat,
    };
  };

  const ensureRoomTelemetry = (room: TelemetryRoom): RoomTelemetryPoint[] => {
    const existing = roomTelemetryMap.get(room.id);
    if (existing && existing.length > 0) return existing;
    // Seed only the current real point — history is built from actual events,
    // never fabricated backwards.
    const seed: RoomTelemetryPoint[] = [buildTelemetryPoint(room, now())];
    roomTelemetryMap.set(room.id, seed);
    return seed;
  };

  const recordRoomTelemetry = (
    roomId: string,
    spikes?: TelemetrySpikes,
    immediateBroadcast = true
  ) => {
    const room = deps.findRoom(roomId);
    if (!room) return;
    const history = ensureRoomTelemetry(room);
    if (!immediateBroadcast) {
      const acc = roomEventAccumulator.get(roomId) || {
        interactionSpike: 0,
        voiceSpike: 0,
        heatGameSpike: 0,
      };
      acc.interactionSpike += finiteOr0(spikes?.interaction);
      acc.voiceSpike += finiteOr0(spikes?.voice);
      acc.heatGameSpike += finiteOr0(spikes?.heatGames);
      roomEventAccumulator.set(roomId, acc);
      return;
    }
    const acc = roomEventAccumulator.get(roomId);
    roomEventAccumulator.delete(roomId);
    const point = buildTelemetryPoint(room, now(), {
      interaction: finiteOr0(spikes?.interaction) + (acc?.interactionSpike || 0),
      voice: finiteOr0(spikes?.voice) + (acc?.voiceSpike || 0),
      heatGames: finiteOr0(spikes?.heatGames) + (acc?.heatGameSpike || 0),
    });
    const nextHistory = [...history.slice(-(MAX_TELEMETRY_POINTS - 1)), point];
    roomTelemetryMap.set(roomId, nextHistory);
    deps.broadcastToRoom(roomId, {
      type: 'room:telemetry:point',
      roomId,
      point,
    });
  };

  /** Drop history/accumulator entries for rooms that no longer
      exist; returns how many room ids were pruned. */
  const pruneRoomTelemetry = (validRoomIds: Iterable<string>): number => {
    const valid = new Set(validRoomIds);
    let pruned = 0;
    for (const roomId of roomTelemetryMap.keys()) {
      if (!valid.has(roomId)) {
        roomTelemetryMap.delete(roomId);
        pruned++;
      }
    }
    for (const roomId of roomEventAccumulator.keys()) {
      if (!valid.has(roomId)) roomEventAccumulator.delete(roomId);
    }
    return pruned;
  };

  return { ensureRoomTelemetry, recordRoomTelemetry, pruneRoomTelemetry };
}
