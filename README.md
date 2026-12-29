# XS-Pedia Mail (Free Domain Mail)

## Pasang
1. Di freedomainmail.com, tambahkan tiap domain, lalu di DNS isi:
   - TXT `_maildock-verify` = nilai dari dashboard (beda tiap domain)
   - MX `@` -> `mx.freedomainmail.com`, priority 10 (hapus MX lain; matikan Cloudflare Email Routing)
   Tunggu sampai status Verified.
2. Buat API key baru (Manage -> API).
3. Vercel -> Settings -> Environment Variables:
   - `FDM_API_KEY` = key tadi
   - `DOMAINS` (opsional) = domain dipisah koma
4. Upload / push, lalu Redeploy.

Mengganti daftar domain: ubah `DOMAINS` di env DAN di baris `DOMAINS` pada app.js (serta pilihan di index.html).

Pesan masuk dicek otomatis tiap 5 detik. Batas 60 request/menit dipakai bersama semua pengunjung.
