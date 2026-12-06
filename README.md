# TempMail Catchmail (Web Generator Email Sementara)

Web generator email sementara berbasis statis (`HTML`, `CSS`, `JavaScript`) yang terhubung langsung ke **Catchmail REST API v1** (`https://api.catchmail.io/api/v1`).

## Fitur
- Buat alamat acak atau pakai username + domain kustom (`@catchmail.io` atau domain sendiri yang MX-nya mengarah ke `smtp.catchmail.io`).
- Daftar pesan masuk via `GET /api/v1/mailbox?address=...`.
- Baca detail pesan (HTML / Plain Text + lampiran) via `GET /api/v1/message/{id}?mailbox=...`.
- Hapus pesan via `DELETE /api/v1/message/{id}?mailbox=...`.
- Auto-refresh opsional (default tiap 8 detik).

## Cara Menjalankan
Cukup jalankan static server (misal VS Code Live Server atau `python3 -m http.server 8080`) di dalam folder proyek, lalu buka di browser.
