import { NextResponse } from 'next/server'
import { getNexetroSnapshot } from '@/lib/nexetroSnapshot'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/signals -> snapshot setup dari file repo
 * (data/signals-snapshot.json, ter-bundle saat build). Board dan halaman
 * simulasi hanya membaca ini; refresh tidak pernah memicu scan.
 */
export async function GET() {
  return NextResponse.json({ signals: [], nexetro: getNexetroSnapshot() })
}

/**
 * Jalur tulis publik ditutup: update setup sekarang lewat commit file
 * snapshot ke repo oleh cron 2 jam (scripts/scan-and-push.mjs), bukan POST.
 * Tidak ada token ingest yang perlu di-set.
 */
function methodNotAllowed() {
  return NextResponse.json(
    { error: 'Update sinyal lewat commit snapshot repo, bukan POST' },
    { status: 405, headers: { Allow: 'GET' } }
  )
}

export const POST = methodNotAllowed
export const PATCH = methodNotAllowed
export const DELETE = methodNotAllowed
