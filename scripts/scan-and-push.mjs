#!/usr/bin/env node
/**
 * Update setup tiap 2 jam: scan -> snapshot file repo -> commit + push.
 *
 * Kenapa file repo, bukan POST ke dashboard: store /tmp di Vercel ephemeral
 * antar-instance, snapshot hasil POST bisa hilang semenit kemudian dan board
 * tampil kosong. Snapshot disimpan di data/signals-snapshot.json, ter-bundle
 * saat build, jadi semua instance Vercel membaca data yang sama. Push memicu
 * Vercel auto-deploy (±1 menit), board terisi setup terbaru sesudahnya.
 *
 * Cara kerja (satu modul logika, tidak ada duplikasi):
 *   1. GET {DASHBOARD_URL}/api/scan?force=1 -> mesin sinyal yang sama
 *      (lib/nexetro.ts + lib/scan.ts) berjalan server-side di dashboard
 *      ter-deploy (VM cron kena geo-block Binance, server Vercel tidak).
 *   2. Tulis snapshot ke data/signals-snapshot.json.
 *   3. git add file itu saja + commit + push. Gagal push = exit non-zero,
 *      dilaporkan jujur, tidak ada klaim sukses.
 *
 * Env:
 *   DASHBOARD_URL  default https://binance-dashboard-chi.vercel.app
 *
 * Pakai:
 *   node scripts/scan-and-push.mjs              # scan + tulis + commit + push
 *   node scripts/scan-and-push.mjs --write-only # scan + tulis file saja
 *   node scripts/scan-and-push.mjs --dry-run    # scan + cetak, tanpa tulis
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const writeOnly = args.includes('--write-only')
const urlArg = args.find((a) => a.startsWith('--url='))?.slice('--url='.length)
const base = (urlArg || process.env.DASHBOARD_URL || 'https://binance-dashboard-chi.vercel.app')
  .replace(/\/$/, '')

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const snapshotRel = 'data/signals-snapshot.json'
const snapshotPath = path.join(repoRoot, snapshotRel)

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { cwd: repoRoot, encoding: 'utf8' }).trim()
}

async function main() {
  if (!dryRun && !writeOnly) {
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
    git('pull', '--rebase', 'origin', branch)
  }

  const scanRes = await fetch(`${base}/api/scan?force=1`, {
    headers: { 'User-Agent': 'nexetro-cron/scan-and-push' },
  })
  const scan = await scanRes.json().catch(() => null)
  if (!scanRes.ok || !scan || !Array.isArray(scan.signals)) {
    throw new Error(`Scan gagal (${scanRes.status}): ${scan?.error || 'respons tidak valid'}`)
  }

  const snapshot = {
    updatedAt: Date.now(),
    scannedAt: typeof scan.scannedAt === 'number' ? scan.scannedAt : Date.now(),
    universe: scan.universe,
    shortlisted: scan.shortlisted,
    source: scan.source,
    signals: scan.signals,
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
    console.log('--dry-run: snapshot tidak ditulis.')
    console.log(JSON.stringify(snapshot, null, 2))
    return
  }

  mkdirSync(path.dirname(snapshotPath), { recursive: true })
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')
  console.log(`Snapshot ditulis: ${snapshotRel} (${snapshot.signals.length} sinyal)`)

  if (writeOnly) {
    console.log('--write-only: tanpa commit/push.')
    return
  }

  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  git('add', '--', snapshotRel)
  git('commit', '-m', 'chore(signals): update snapshot setup 2 jam', '--', snapshotRel)
  git('push', 'origin', branch)
  console.log(
    `Push OK: snapshot ${snapshot.signals.length} sinyal ter-commit ke ${branch}, ` +
      `Vercel auto-deploy ±1 menit. updatedAt ${new Date(snapshot.updatedAt).toISOString()}`
  )
}

main().catch((e) => {
  console.error(e.stderr?.toString() || e.message || e)
  process.exit(1)
})
