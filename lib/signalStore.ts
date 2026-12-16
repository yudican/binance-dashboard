import { promises as fs } from 'fs'
import path from 'path'
import { timeAgo, type Signal, type SignalSide, type SignalStatus } from './signals'

const FILE = '/tmp/signals.json'
const TTL_MS = 24 * 60 * 60 * 1000

/** On-disk shape: a Signal minus the derived `createdAgo`, plus timestamps. */
export interface StoredSignal extends Omit<Signal, 'createdAgo'> {
  createdAt: number
  updatedAt: number
}

/**
 * Payload accepted by POST /api/signals. Server manages id/createdAt/createdAgo.
 */
export interface SignalInput {
  pair: string
  side: SignalSide
  status: SignalStatus
  leverage: number
  confidence: number
  entry: number
  targets: number[]
  stopLoss: number
  thesis: string
  reasons: string[]
  invalidation: string
  timeframe: string
}

export class ValidationError extends Error {}

/** Stable id from pair + side, also used as the detail-page route param. */
export function deriveId(pair: string, side: string): string {
  return `${pair}-${side}`.toLowerCase().replace(/[^a-z0-9-]/g, '')
}

async function writeRaw(rows: StoredSignal[]): Promise<void> {
  await fs.mkdir(path.dirname(FILE), { recursive: true })
  await fs.writeFile(FILE, JSON.stringify(rows, null, 2), 'utf8')
}

async function readRaw(): Promise<StoredSignal[]> {
  try {
    const txt = await fs.readFile(FILE, 'utf8')
    const arr = JSON.parse(txt)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function prune(rows: StoredSignal[]): StoredSignal[] {
  const cutoff = Date.now() - TTL_MS
  return rows.filter((r) => r.createdAt >= cutoff)
}

function toSignal(r: StoredSignal): Signal {
  const { createdAt, updatedAt, ...rest } = r
  return { ...rest, createdAgo: timeAgo(updatedAt || createdAt) }
}

export async function listSignals(): Promise<Signal[]> {
  const rows = await readRaw()
  const pruned = prune(rows)
  if (pruned.length !== rows.length) await writeRaw(pruned)
  return pruned
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    .map(toSignal)
}

export async function getSignalById(id: string): Promise<Signal | undefined> {
  const found = prune(await readRaw()).find((r) => r.id === id)
  return found ? toSignal(found) : undefined
}

export async function upsertSignal(input: unknown): Promise<Signal> {
  const clean = validate(input)
  const rows = prune(await readRaw())
  const id = deriveId(clean.pair, clean.side)
  const now = Date.now()
  const idx = rows.findIndex((r) => r.id === id)

  const row: StoredSignal = {
    id,
    pair: clean.pair.toUpperCase(),
    side: clean.side,
    status: clean.status,
    leverage: clean.leverage,
    confidence: clean.confidence,
    entry: clean.entry,
    targets: clean.targets,
    stopLoss: clean.stopLoss,
    targetsHit: 0,
    thesis: clean.thesis,
    reasons: clean.reasons,
    invalidation: clean.invalidation,
    timeframe: clean.timeframe,
    createdAt: idx >= 0 ? rows[idx].createdAt : now,
    updatedAt: now,
  }

  if (idx >= 0) rows[idx] = row
  else rows.push(row)
  await writeRaw(rows)
  return toSignal(row)
}

/**
 * Persist live progress for a signal. Server is the source of truth:
 * - `targetsHit` only ever increases (clamped to the target count)
 * - status flips to `closed` when the stop is hit or all targets are reached
 * Does NOT bump `updatedAt`, so list ordering stays stable.
 */
export async function updateProgress(
  id: string,
  patch: { targetsHit?: number; stopHit?: boolean }
): Promise<Signal | null> {
  const rows = prune(await readRaw())
  const idx = rows.findIndex((r) => r.id === id)
  if (idx < 0) return null

  const row = rows[idx]
  let changed = false

  if (typeof patch.targetsHit === 'number' && patch.targetsHit > row.targetsHit) {
    row.targetsHit = Math.min(Math.floor(patch.targetsHit), row.targets.length)
    changed = true
  }

  const allHit = row.targetsHit >= row.targets.length
  if ((patch.stopHit === true || allHit) && row.status !== 'closed') {
    row.status = 'closed'
    changed = true
  }

  if (changed) {
    rows[idx] = row
    await writeRaw(rows)
  }
  return toSignal(row)
}

export async function deleteSignal(id: string): Promise<boolean> {
  const rows = await readRaw()
  const next = rows.filter((r) => r.id !== id)
  const changed = next.length !== rows.length
  if (changed) await writeRaw(next)
  return changed
}

function validate(b: any): SignalInput {
  if (!b || typeof b !== 'object') throw new ValidationError('Body must be a JSON object')

  const str = (k: string): string => {
    const v = b[k]
    if (typeof v !== 'string' || !v.trim()) throw new ValidationError(`"${k}" must be a non-empty string`)
    return v.trim()
  }
  const numb = (k: string): number => {
    const v = typeof b[k] === 'string' ? parseFloat(b[k]) : b[k]
    if (typeof v !== 'number' || !isFinite(v)) throw new ValidationError(`"${k}" must be a number`)
    return v
  }
  const side = String(b.side).toUpperCase()
  if (!['LONG', 'SHORT', 'WATCH'].includes(side))
    throw new ValidationError('"side" must be LONG, SHORT or WATCH')

  const status = String(b.status).toLowerCase()
  if (!['active', 'pending', 'closed'].includes(status))
    throw new ValidationError('"status" must be active, pending or closed')

  if (!Array.isArray(b.targets) || b.targets.length === 0)
    throw new ValidationError('"targets" must be a non-empty array of numbers')
  const targets = b.targets.map((t: any) => {
    const n = typeof t === 'string' ? parseFloat(t) : t
    if (typeof n !== 'number' || !isFinite(n)) throw new ValidationError('"targets" must contain only numbers')
    return n
  })

  if (!Array.isArray(b.reasons) || b.reasons.some((r: any) => typeof r !== 'string'))
    throw new ValidationError('"reasons" must be an array of strings')

  return {
    pair: str('pair').toUpperCase(),
    side: side as SignalSide,
    status: status as SignalStatus,
    leverage: numb('leverage'),
    confidence: numb('confidence'),
    entry: numb('entry'),
    targets,
    stopLoss: numb('stopLoss'),
    thesis: str('thesis'),
    reasons: b.reasons as string[],
    invalidation: str('invalidation'),
    timeframe: str('timeframe'),
  }
}

/* ------------------------------------------------------------------ */
/* Nexetro batch ingest (cron pushes a fresh scan snapshot)            */
/* ------------------------------------------------------------------ */

import type { NexetroSignal } from './nexetro'

const NEXETRO_FILE = '/tmp/nexetro-signals.json'

export interface NexetroSnapshot {
  updatedAt: number
  scannedAt: number
  universe: number
  shortlisted: number
  source: string
  signals: NexetroSignal[]
}

export async function getNexetroSnapshot(): Promise<NexetroSnapshot | null> {
  try {
    const txt = await fs.readFile(NEXETRO_FILE, 'utf8')
    const data = JSON.parse(txt)
    if (!data || !Array.isArray(data.signals)) return null
    return data as NexetroSnapshot
  } catch {
    return null
  }
}

/**
 * Replace the whole Nexetro snapshot with a fresh scan batch. Signals from
 * the previous batch that are absent now are gone (no longer valid setups),
 * which is the intended "batal/dihapus" behaviour for the 30-minute cron.
 */
export async function putNexetroSnapshot(input: unknown): Promise<NexetroSnapshot> {
  const b: any = input
  if (!b || typeof b !== 'object' || !Array.isArray(b.signals))
    throw new ValidationError('Body must be { signals: [...] }')
  const signals = b.signals.map((s: any, i: number) => validateNexetroSignal(s, i))
  const snapshot: NexetroSnapshot = {
    updatedAt: Date.now(),
    scannedAt: typeof b.scannedAt === 'number' ? b.scannedAt : Date.now(),
    universe: typeof b.universe === 'number' ? b.universe : 0,
    shortlisted: typeof b.shortlisted === 'number' ? b.shortlisted : signals.length,
    source: typeof b.source === 'string' ? b.source : 'cron',
    signals,
  }
  await fs.mkdir(path.dirname(NEXETRO_FILE), { recursive: true })
  await fs.writeFile(NEXETRO_FILE, JSON.stringify(snapshot), 'utf8')
  return snapshot
}

function validateNexetroSignal(s: any, i: number): NexetroSignal {
  const bad = (k: string) => new ValidationError(`signals[${i}].${k} tidak valid`)
  if (!s || typeof s !== 'object') throw bad('(objek)')
  if (typeof s.symbol !== 'string' || !/^[A-Z0-9]+USDT$/.test(s.symbol)) throw bad('symbol')
  if (!['LONG', 'SHORT'].includes(s.side)) throw bad('side')
  for (const k of ['entry', 'stopLoss', 'takeProfit', 'rr', 'price', 'score']) {
    if (typeof s[k] !== 'number' || !isFinite(s[k])) throw bad(k)
  }
  if (!Array.isArray(s.entryZone) || s.entryZone.length !== 2) throw bad('entryZone')
  if (s.rr < 2) throw new ValidationError(`signals[${i}].rr di bawah 2, bukan sinyal Nexetro`)
  return s as NexetroSignal
}
