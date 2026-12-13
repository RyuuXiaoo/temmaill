# TempMail Catchmail v2

Versi perbaikan untuk mengatasi error `Gagal memuat kotak masuk: Failed to fetch` saat di-host di Vercel / browser.

## Apa yang diperbaiki?
1. **Fallback Proxy (`/api/catchmail.js` + `vercel.json`)**: Jika panggilan langsung (`https://api.catchmail.io/api/v1`) dari browser gagal karena CORS, pemblokiran jaringan/ISP/DNS, atau kendala koneksi langsung, aplikasi otomatis mencoba lewat endpoint serverless `/api/catchmail` di Vercel.
2. **Pilihan Mode Request**: Bisa dipilih antara **Otomatis**, **Langsung ke Catchmail API**, atau **Lewat /api/catchmail**.
3. **Pesan error lebih jelas**: Menampilkan penyebab umum (`Failed to fetch`) agar mudah dicek.

## Catatan Domain Kustom (`xs-pedia.cyou`)
Agar email masuk ke `testing@xs-pedia.cyou` dapat diterima Catchmail, record **MX** domain `xs-pedia.cyou` harus diarahkan ke server MX Catchmail (`smtp.catchmail.io`) sesuai konfigurasi domain Catchmail.

## Pembaruan v3
- **API sama dengan CatchMail**: endpoint `/api/v1/mailbox`, `/api/v1/message/{id}`, `/api/v1/attachment/{id}/{index}` di domain kamu meneruskan ke CatchMail dengan format respons, `id`, kode status, dan error (`{"detail": ...}`) yang sama. `download_url` lampiran juga langsung valid. Alias lama `/api/catchmail/*` tetap jalan. Semua logika ada di satu file `api/catchmail.js`, routing lewat `rewrites` di `vercel.json`.
- **ID pesan** tampil di setiap pesan (daftar & detail, ketuk untuk menyalin) dan di halaman Dokumentasi API.
- **Cek otomatis tiap 20 detik** (sesuai batas CatchMail 1 permintaan/20 detik).
- **Tombol REFRESH tidak dikunci**: boleh diklik berkali-kali, klik terlalu cepat memunculkan peringatan.
