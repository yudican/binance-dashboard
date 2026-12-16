import { NextRequest, NextResponse } from 'next/server'
import {
  ValidationError,
  deleteSignal,
  getNexetroSnapshot,
  listSignals,
  putNexetroSnapshot,
  updateProgress,
  upsertSignal,
} from '@/lib/signalStore'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Ingest protection: when SIGNAL_INGEST_TOKEN is set (Vercel env), every
 * POST must send `Authorization: Bearer <token>`. When unset, ingest stays
 * open and the UI shows an honest warning. No token is hardcoded here.
 */
function ingestAuthorized(req: NextRequest): boolean {
  const token = process.env.SIGNAL_INGEST_TOKEN
  if (!token) return true
  return req.headers.get('authorization') === `Bearer ${token}`
}

// GET /api/signals -> legacy manual signals + latest Nexetro cron snapshot
export async function GET() {
  const [signals, nexetro] = await Promise.all([listSignals(), getNexetroSnapshot()])
  return NextResponse.json({
    signals,
    nexetro,
    ingestProtected: Boolean(process.env.SIGNAL_INGEST_TOKEN),
  })
}

/**
 * POST /api/signals
 * - Batch Nexetro ingest (cron 2 jam): { signals: [...], scannedAt,
 *   universe, shortlisted, source } replaces the whole snapshot; setups
 *   absent from the new batch are removed (no longer valid).
 * - Legacy single manual signal upsert (pair+side) still supported.
 */
export async function POST(req: NextRequest) {
  if (!ingestAuthorized(req)) {
    return NextResponse.json({ error: 'Token ingest tidak valid' }, { status: 401 })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  try {
    if (body && typeof body === 'object' && Array.isArray((body as any).signals)) {
      const snapshot = await putNexetroSnapshot(body)
      return NextResponse.json(
        { ok: true, count: snapshot.signals.length, updatedAt: snapshot.updatedAt },
        { status: 201 }
      )
    }
    const signal = await upsertSignal(body)
    return NextResponse.json({ signal }, { status: 201 })
  } catch (e: any) {
    if (e instanceof ValidationError) {
      return NextResponse.json({ error: e.message }, { status: 400 })
    }
    return NextResponse.json({ error: e?.message || 'Failed to save signal' }, { status: 500 })
  }
}

// PATCH /api/signals -> persist live progress (TP reached / stop hit)
// Body: { id: string, targetsHit?: number, stopHit?: boolean }
export async function PATCH(req: NextRequest) {
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })

  const targetsHit =
    typeof body?.targetsHit === 'number' && isFinite(body.targetsHit) ? body.targetsHit : undefined
  const stopHit = body?.stopHit === true

  const signal = await updateProgress(id, { targetsHit, stopHit })
  if (!signal) return NextResponse.json({ error: 'Signal not found' }, { status: 404 })
  return NextResponse.json({ signal })
}

// DELETE /api/signals?id=<id> -> remove one signal
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Missing id query param' }, { status: 400 })
  const removed = await deleteSignal(id)
  if (!removed) return NextResponse.json({ error: 'Signal not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
