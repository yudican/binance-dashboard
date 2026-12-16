# Sinyal Nexetro — setup tren 4h semua pair

Halaman utama `/` menampilkan sinyal gaya Nexetro (setup yang dipakai di
challenge): tren 4h EMA9/50/200 + struktur swing, entry pullback ke zona
EMA9/EMA50 searah tren, SL struktural dengan jarak minimum 0,5×ATR(4h) dari
entry (SL yang menempel entry dilebarkan ke minimum itu lalu RR dihitung
ulang; RR < 2 sinyal dibuang), TP struktur berikutnya, RR minimal 2.
Counter-trend tidak dijadikan sinyal.

## Alur update tiap 2 jam

1. Cron Muse berjalan **tiap 2 jam** menjalankan
   `node scripts/scan-and-push.mjs`.
2. Script memanggil `GET {DASHBOARD_URL}/api/scan?force=1` — mesin sinyal
   yang sama (`lib/nexetro.ts` + `lib/scan.ts`) berjalan server-side di
   dashboard ter-deploy, jadi logika tidak terduplikasi. Scan mencakup semua
   pair USDT-M perpetual: shortlist likuid (volume 24h ≥ $15jt, |perubahan
   24h| ≤ 12%, |funding| ≤ 0,1%, spread ≤ 8 bps, maks 60 pair) lalu klines
   4h + open interest hanya untuk shortlist. Hasil scan di-cache ±5 menit.
3. Script menulis snapshot ke `data/signals-snapshot.json` di repo, lalu
   commit + push file itu saja. Vercel auto-deploy (±1 menit) dan board
   membaca snapshot ter-bundle dari file tersebut — semua instance membaca
   data yang sama. Sinyal lama yang tidak ada di snapshot baru hilang dari
   board (setup tidak lagi layak). Board menampilkan jam update terakhir +
   sumbernya. Jalur POST ingest ditutup (405): tidak ada jalur tulis publik
   dan tidak ada token yang perlu di-set.

Harga di board/kartu dan simulasi **realtime terus** lewat mark price stream
(`/api/marks`, websocket Binance dengan fallback Bybit), bukan harga saat
scan. Indikator Live/Stale + jam tick terakhir tampil di header; jarak ke
zona dan floating simulasi dihitung dari harga realtime. Stream putus →
status stale tampil jujur dan EventSource reconnect otomatis.

## Sumber data & geo-block

Sumber utama Binance fapi. Binance memblokir sebagian lokasi server
(HTTP 451, terverifikasi dari VM Muse 16 Des 2026); bila tidak terjangkau,
scan fallback ke OKX USDT swap yang dipetakan ke simbol Binance dan
dilabeli `okx-fallback` di UI/payload. Harga acuan OKX bisa beda tipis dari
Binance, dan filter qty/tick adalah aproksimasi dari spesifikasi OKX —
penolakan Binance saat pasang order ditampilkan persis. Pasang posisi selalu
ke Binance. Base URL bisa diatur via env `BINANCE_FAPI_BASE` / `OKX_API_BASE`.

## Env yang perlu di-set

| Env | Di mana | Fungsi |
| --- | --- | --- |
| `DASHBOARD_URL` | cron Muse | Default `https://binance-dashboard-chi.vercel.app`. |

Tidak ada token ingest: update setup lewat commit snapshot ke repo oleh
cron, `POST /api/signals` ditutup (405).

## Pasang posisi 1 klik

Tombol per kartu **disabled** bila belum login/connect API Binance (dengan
alasan di tombol + tooltip). Setelah connect: konfirmasi risiko USDT →
margin isolated, leverage maks 3x, limit order di entry zona, lalu
STOP_MARKET + TAKE_PROFIT_MARKET `closePosition` via signed proxy
`/api/binance` yang sudah ada. Qty dihitung dari jarak SL dan dibulatkan ke
step/tick pair. Error Binance ditampilkan persis. Secret hanya dipakai
server-side signing pola existing.

## Simulasi live

Setiap sinyal otomatis masuk simulasi paper (localStorage browser, jalan
tanpa login): ter-fill saat harga realtime menyentuh zona entry, lalu
dilacak dengan aturan Nexetro — floating +1,5R SL ke breakeven, +2R SL ke
+0,5R, TP/SL/kedaluwarsa (>24 jam atau harga melewati TP tanpa fill).
Satu paper trade aktif per pair+arah: scan/push berikutnya untuk setup yang
sama hanya memperbarui level trade yang masih menunggu fill, dan diabaikan
selama trade sudah berjalan; sinyal baru pair+arah sama baru masuk setelah
trade sebelumnya selesai. Data lama yang terlanjur duplikat di-dedupe saat
load (riwayat selesai dipertahankan). Halaman `/simulasi` menampilkan
floating %/R, status, winrate, total R.

## Persistensi snapshot

Snapshot sinyal disimpan sebagai file repo `data/signals-snapshot.json`,
ter-bundle saat build, jadi persisten dan sama di semua instance Vercel.
(Cara lama POST ke store `/tmp` di Vercel terbukti hilang antar-instance:
snapshot 6 sinyal lenyap semenit setelah tersimpan.) Konsekuensinya tiap
update 2 jam adalah satu commit + deploy Vercel ±1 menit. Board TIDAK
pernah scan sendiri saat load/refresh; `/api/scan` hanya dipanggil cron.

## Verifikasi

`npm test` menjalankan fixture test mesin sinyal + simulasi + payload order
tanpa jaringan. Order asli tidak pernah dipasang saat pengujian.
