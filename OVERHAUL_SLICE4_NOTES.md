# Comprehensive Overhaul — Slice 4 Notes

Branch: `feat/overhaul-slice4`, based on `feat/overhaul-slice3` tip
(not `origin/main`) because slice 3 + the email-OTP fix are not merged
yet; branching from main would duplicate the OTP fix and conflict.
Local only; not pushed/deployed. Worktree: `repo-slice4`.

## 1. Email code delivery failure (muse.ai)
Root cause (fixed in slice-3 commit `b712eef`, verified here): Resend's
shared testing sender `onboarding@resend.dev` only delivers to the
Resend account owner's own address until a custom domain is verified —
the owner's Gmail succeeded, any other domain (muse.ai) got a 403
`validation_error`, previously surfaced as a generic error with no
SMTP fallback. Slice 4 adds:
- One retry on transient Resend failures (429/5xx/network) before
  fallback; permanent 403 is not retried.
- Injectable provider deps (`fetchFn`/`smtpSend`) for mock testing.
- Mock-provider tests: restricted classification + Arabic explanation,
  transient retry recovery, SMTP fallback with owned From address,
  both-fail surfaces `provider_restricted`.
- Still on Riad for production: verify a sending domain in Resend
  (or configure SMTP in Railway) — code cannot lift the provider
  restriction by itself.

## 2. Persistence across restarts
- Game tables, invites and weekly ranking now persist inside the
  existing encrypted app-state payload (file + Postgres `app_state`),
  no schema/API change. Restore is defensive (malformed entries
  dropped, expired invites pruned, stale-week scores cleared, playing
  tables get a fresh full turn deadline).
- Activity-reward grants/counters were already in persisted state;
  verified no double-grant after restart.
- Owner system-reset clears games durably; backup rollback restores
  games through the shared boot applier (migrations included).

## 3. Backup / restore
- Backups now include the games snapshot; restore drill counts tables
  and no longer fails a fresh install with zero rooms.
- `BACKUP_RESTORE.md`: contents, retention (daily 30d, 60 PITR),
  owner-only ops endpoints, offsite webhook (Railway disk is
  ephemeral), full disaster-recovery steps, deletion-revival caveat.

## 4. Weak-network improvements
- WebSocket `perMessageDeflate` (threshold 1 KiB) for large syncs.
- `state:sync` hash economy: identical frames skipped per socket,
  slow clients with >256 KiB queued drop coalesced frames and resync
  on next mutation/request instead of accumulating lag.
- Reconnect resume: client sends last state hash; unchanged state
  costs a tiny `state:unchanged` frame.
- Ping-probe failure no longer resets exponential backoff (only real
  online/visibility returns do).

## Verification (local)
- `bun run typecheck` ✅, `bun run build` ✅.
- `bun x tsx scripts/slice4-test.ts`: **27/27** — 7 mock-email checks;
  real server with 3 restart cycles: invite/table/hand/weekly/activity
  grant survive, no double grant, backup create + drill (tables
  counted) + non-owner 403 + rollback round-trip. Throwaway `data/`
  removed afterwards.

## Deferred
- Relational migration (state still one encrypted JSON payload;
  games snapshot is shaped to lift into tables later).
- Room password grants / kick cooldowns still in memory (Phase 2).
- Resend domain verification / SMTP credentials in Railway (Riad).
- Offsite backup destination choice (webhook URL) — Riad.
