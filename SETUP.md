# POW! Mail — Setup (Cloudflare + Vercel)

Yang HARUS kamu tambahkan hanya ini:

1. Domain (xs-pedia.cyou, xs-pedia.cv & xs-pedia.web.id) aktif di Cloudflare
2. Worker (isi: worker/worker.js) + database D1 dengan variabel `DB`
3. Email Routing catch-all -> kirim ke Worker
4. Isi `const API` di index.html dengan URL Worker, lalu deploy ke Vercel

## 1. Domain di Cloudflare
- Cloudflare Dashboard > Add a domain > masukkan domain.
- Ganti nameserver di tempat beli domain ke nameserver Cloudflare. Tunggu status Active.
- Ulangi untuk domain kedua.

## 2. Worker + D1
- Workers & Pages > Create > Worker > nama `powmail` > Deploy.
- Edit code > hapus isinya > tempel seluruh isi `worker/worker.js` > Deploy.
- Storage & Databases > D1 > Create database > nama `powmail`.
- Buka Worker `powmail` > Settings > Bindings > Add > D1 database
  - Variable name: `DB` (huruf besar, harus persis)
  - Pilih database `powmail` > Deploy.
- Tabel dibuat otomatis, tidak perlu menjalankan SQL.
- Salin URL Worker, contoh: https://powmail.namakamu.workers.dev
  (buka URL itu, harus muncul {"ok":true,...})

## 3. Email Routing (lakukan untuk KEDUA domain)
- Pilih domain > Email > Email Routing > Enable
  (Cloudflare menambah record MX/TXT otomatis; setujui).
- Routing rules > Catch-all address > Action: Send to a Worker > pilih `powmail` > Save, pastikan status Active.

## 4. Web (Vercel)
- Buka index.html, ubah baris:
  const API = "https://GANTI-DENGAN-URL-WORKER-KAMU.workers.dev";
  jadi URL Worker kamu.
- Deploy folder ini ke Vercel (vercel.json sudah mengatur link /nama@domain).

## Tes
- Kirim email dari Gmail ke testing@xs-pedia.cyou
- Buka https://temmaill.vercel.app/testing@xs-pedia.cyou
- Pesan muncul otomatis; kode OTP terdeteksi dan bisa disalin sekali tap.

## Catatan
- Pesan otomatis terhapus setelah 6 jam (ubah TTL_MS di worker.js).
- Menambah domain: tambahkan di DOMAINS pada worker.js DAN index.html.
- Cek otomatis berhenti saat tab disembunyikan, hemat kuota gratis Cloudflare (100 ribu request/hari).
- Siapa pun yang tahu alamatnya bisa membaca inboxnya (sifat email sementara). Jangan dipakai untuk akun penting.
