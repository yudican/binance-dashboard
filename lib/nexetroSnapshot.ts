import snapshotJson from '@/data/signals-snapshot.json'
import type { NexetroSignal } from './nexetro'

/**
 * Snapshot setup hasil update 2 jam, disimpan sebagai file di repo
 * (data/signals-snapshot.json) dan ter-bundle saat build. Semua instance
 * Vercel membaca snapshot yang sama — tidak ada lagi store /tmp ephemeral
 * yang membuat board kosong antar-instance. Cron menulis ulang file ini,
 * commit + push, Vercel auto-deploy.
 */
export interface NexetroSnapshot {
  updatedAt: number
  scannedAt: number
  universe: number
  shortlisted: number
  source: string
  signals: NexetroSignal[]
}

export function getNexetroSnapshot(): NexetroSnapshot | null {
  const data = snapshotJson as unknown as NexetroSnapshot
  if (!data || !Array.isArray(data.signals)) return null
  return data
}
