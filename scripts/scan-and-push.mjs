#!/usr/bin/env node
/**
 * Cron 2 jam: siapkan setup Nexetro dan kirim ke dashboard ter-deploy.
 *
 * Cara kerja (satu modul logika, tidak ada duplikasi):
 *   1. GET  {DASHBOARD_URL}/api/scan?force=1  -> mesin sinyal yang sama
 *      (lib/nexetro.ts + lib/scan.ts) berjalan server-side di dashboard:
 *      scan semua pair USDT-M perpetual Binance, fallback OKX bila Binance
 *      geo-block di lokasi server.
 *   2. POST {DASHBOARD_URL}/api/signals       -> snapshot batch menggantikan
 *      sinyal sebelumnya; setup yang tidak lagi layak hilang dari board.
 *
 * Env:
 *   DASHBOARD_URL        default https://binance-dashboard-chi.vercel.app
 *   SIGNAL_INGEST_TOKEN  bila ter-set di Vercel, wajib sama di sini
 *
 * Pakai:
 *   node scripts/scan-and-push.mjs            # scan + push
 *   node scripts/scan-and-push.mjs --dry-run  # scan + cetak payload, tanpa POST
 */
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const urlArg = args.find((a) => a.startsWith('--url='))?.slice('--url='.length)
const base = (urlArg || process.env.DASHBOARD_URL || 'https://binance-dashboard-chi.vercel.app')
  .replace(/\/$/, '')
const token = process.env.SIGNAL_INGEST_TOKEN || ''

async function main() {
  const scanRes = await fetch(`${base}/api/scan?force=1`, {
    headers: { 'User-Agent': 'nexetro-cron/scan-and-push' },
  })
  const scan = await scanRes.json().catch(() => null)
  if (!scanRes.ok || !scan) {
    throw new Error(`Scan gagal (${scanRes.status}): ${scan?.error || 'respons tidak valid'}`)
  }

  const payload = {
    signals: scan.signals,
    scannedAt: scan.scannedAt,
    universe: scan.universe,
    shortlisted: scan.shortlisted,
    source: scan.source,
  }

  const ready = scan.signals.filter((s) => s.status === 'ready').length
  console.log(
    `[${new Date().toISOString()}] scan ${scan.source}: ${scan.universe} pair, ` +
      `shortlist ${scan.shortlisted}, ${scan.signals.length} sinyal (${ready} siap, ` +
      `${scan.signals.length - ready} menunggu pullback)`
  )
  for (const s of scan.signals.slice(0, 10)) {
    console.log(
      `  ${s.grade} ${s.symbol} ${s.side} ${s.status} entry ${s.entry} SL ${s.stopLoss} ` +
        `TP ${s.takeProfit} RR ${s.rr.toFixed(2)} skor ${s.score}`
    )
  }
  if (scan.error) console.log(`  catatan sumber: ${scan.error}`)

  if (dryRun) {
    console.log('--dry-run: payload tidak dikirim.')
    console.log(JSON.stringify(payload, null, 2))
    return
  }

  const res = await fetch(`${base}/api/signals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(`Ingest gagal (${res.status}): ${data?.error || 'respons tidak valid'}`)
  }
  console.log(`Push OK: ${data.count} sinyal tersimpan, updatedAt ${new Date(data.updatedAt).toISOString()}`)
}

main().catch((e) => {
  console.error(e.message || e)
  process.exit(1)
})
