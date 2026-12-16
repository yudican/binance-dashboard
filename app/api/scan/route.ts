import { NextRequest, NextResponse } from 'next/server'
import { getScan } from '@/lib/scan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/scan -> Nexetro-style signals across all USDT-M perpetuals.
// Public market data, no login needed. ?force=1 bypasses the 5-minute cache.
export async function GET(req: NextRequest) {
  const force = req.nextUrl.searchParams.get('force') === '1'
  try {
    const result = await getScan(force)
    return NextResponse.json(result)
  } catch (e: any) {
    return NextResponse.json(
      {
        scannedAt: Date.now(),
        universe: 0,
        shortlisted: 0,
        signals: [],
        error: e?.message || 'Scan Binance gagal',
      },
      { status: 502 }
    )
  }
}
