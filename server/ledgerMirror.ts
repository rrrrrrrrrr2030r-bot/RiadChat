// ─── Slice 14: first safe relational step for the coin ledger ──────────
// Dual-write mirror: when LEDGER_RELATIONAL_MIRROR=true AND a Postgres pool
// exists, every coin-ledger entry is also inserted into a real
// `coin_ledger` table (created IF NOT EXISTS, insert ON CONFLICT DO
// NOTHING so retries/replays are idempotent). The encrypted app-state
// payload stays the source of truth; the mirror is write-only, never read
// back, and any failure is logged and swallowed — enabling it cannot
// change balances, responses, or boot behaviour. Default: OFF.
export interface LedgerEntryLike {
  id: string;
  userId: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  ref?: string;
  createdAt: number;
}

export type LedgerQuery = (sql: string, params?: unknown[]) => Promise<unknown>;

export const LEDGER_TABLE_SQL = `CREATE TABLE IF NOT EXISTS coin_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  delta BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;
export const LEDGER_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS coin_ledger_user_idx ON coin_ledger (user_id, created_at DESC)';
export const LEDGER_INSERT_SQL =
  'INSERT INTO coin_ledger (id, user_id, delta, balance_after, reason, ref, created_at) ' +
  'VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0)) ON CONFLICT (id) DO NOTHING';

export function ledgerMirrorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LEDGER_RELATIONAL_MIRROR === 'true';
}

let tableReady: Promise<void> | null = null;

/** Mirror one entry. Returns true when a row was attempted, false when off. */
export async function mirrorLedgerEntry(
  entry: LedgerEntryLike,
  query: LedgerQuery | null,
  enabled: boolean = ledgerMirrorEnabled(),
): Promise<boolean> {
  if (!enabled || !query) return false;
  try {
    if (!tableReady) {
      tableReady = (async () => {
        await query(LEDGER_TABLE_SQL);
        await query(LEDGER_INDEX_SQL);
      })();
    }
    await tableReady;
    await query(LEDGER_INSERT_SQL, [
      entry.id, entry.userId, entry.delta, entry.balanceAfter,
      entry.reason, entry.ref ?? null, entry.createdAt,
    ]);
    return true;
  } catch (e) {
    tableReady = null; // retry table creation on the next entry
    console.error('[LedgerMirror] dual-write failed (state payload unaffected):', e);
    return false;
  }
}

/** Test hook: forget the cached table-creation promise. */
export function resetLedgerMirrorForTest() {
  tableReady = null;
}

// ─── Slice 15: read-only reconciliation between state and mirror ──────
// The state payload keeps only the newest 5000 ledger entries, so the
// mirror may legitimately hold MORE rows (older entries). Reconciliation
// therefore checks the state window: every state entry should exist in
// the mirror with the same delta; extra mirror rows are reported as
// informational, never as an error. SELECT-only; behind the same flag.
export interface LedgerReconciliation {
  enabled: boolean;
  ok: boolean;
  error?: string;
  stateEntries: number;
  stateDeltaSum: number;
  mirrorRows: number;
  mirrorDeltaSum: number;
  matched: number;
  /** State entry ids absent from the mirror (dual-write gaps). */
  missingInMirror: string[];
  /** State entries whose mirror delta differs. */
  deltaMismatches: Array<{ id: string; stateDelta: number; mirrorDelta: number }>;
  /** Mirror rows beyond the state window (expected once state trims). */
  extraMirrorRows: number;
  checkedAt: number;
}

export const LEDGER_TOTALS_SQL =
  'SELECT COUNT(*)::bigint AS rows, COALESCE(SUM(delta), 0)::bigint AS delta_sum FROM coin_ledger';
export const LEDGER_ROWS_BY_IDS_SQL =
  'SELECT id, delta FROM coin_ledger WHERE id = ANY($1::text[])';
export const LEDGER_TABLE_EXISTS_SQL =
  "SELECT to_regclass('public.coin_ledger') IS NOT NULL AS exists";

/** Pure comparison, exported so tests can simulate mirror rows. */
export function compareLedgerEntries(
  entries: LedgerEntryLike[],
  mirrorRows: Array<{ id: string; delta: number }>,
  mirrorTotals: { rows: number; deltaSum: number },
): LedgerReconciliation {
  const mirrorById = new Map(mirrorRows.map((r) => [r.id, Number(r.delta)]));
  const missingInMirror: string[] = [];
  const deltaMismatches: LedgerReconciliation['deltaMismatches'] = [];
  let matched = 0;
  for (const entry of entries) {
    const mirrorDelta = mirrorById.get(entry.id);
    if (mirrorDelta === undefined) missingInMirror.push(entry.id);
    else if (mirrorDelta !== entry.delta) {
      deltaMismatches.push({ id: entry.id, stateDelta: entry.delta, mirrorDelta });
    } else matched += 1;
  }
  return {
    enabled: true,
    ok: missingInMirror.length === 0 && deltaMismatches.length === 0,
    stateEntries: entries.length,
    stateDeltaSum: entries.reduce((sum, e) => sum + e.delta, 0),
    mirrorRows: mirrorTotals.rows,
    mirrorDeltaSum: mirrorTotals.deltaSum,
    matched,
    missingInMirror: missingInMirror.slice(0, 50),
    deltaMismatches: deltaMismatches.slice(0, 50),
    extraMirrorRows: Math.max(0, mirrorTotals.rows - matched - deltaMismatches.length),
    checkedAt: Date.now(),
  };
}

type QueryRows = { rows?: Array<Record<string, unknown>> };

/**
 * Reconcile on demand. Returns a disabled report when the flag is off or
 * no Postgres pool exists; never writes. A missing table (flag on, no
 * entry mirrored yet) reconciles as an empty mirror.
 */
export async function reconcileLedgerMirror(
  entries: LedgerEntryLike[],
  query: LedgerQuery | null,
  enabled: boolean = ledgerMirrorEnabled(),
): Promise<LedgerReconciliation> {
  const base: LedgerReconciliation = {
    enabled, ok: true, stateEntries: entries.length,
    stateDeltaSum: entries.reduce((sum, e) => sum + e.delta, 0),
    mirrorRows: 0, mirrorDeltaSum: 0, matched: 0,
    missingInMirror: [], deltaMismatches: [], extraMirrorRows: 0,
    checkedAt: Date.now(),
  };
  if (!enabled || !query) return { ...base, enabled: false };
  try {
    const exists = (await query(LEDGER_TABLE_EXISTS_SQL)) as QueryRows;
    if (!exists?.rows?.[0]?.exists) {
      return compareLedgerEntries(entries, [], { rows: 0, deltaSum: 0 });
    }
    const totals = (await query(LEDGER_TOTALS_SQL)) as QueryRows;
    const rows = entries.length
      ? ((await query(LEDGER_ROWS_BY_IDS_SQL, [entries.map((e) => e.id)])) as QueryRows).rows ?? []
      : [];
    return compareLedgerEntries(
      entries,
      rows.map((r) => ({ id: String(r.id), delta: Number(r.delta) })),
      {
        rows: Number(totals?.rows?.[0]?.rows ?? 0),
        deltaSum: Number(totals?.rows?.[0]?.delta_sum ?? 0),
      },
    );
  } catch (e) {
    console.error('[LedgerMirror] reconciliation failed (read-only):', e);
    return { ...base, ok: false, error: 'تعذرت مصالحة مرآة السجل حالياً' };
  }
}
