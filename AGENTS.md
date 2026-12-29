# Aturan mengubah kode nug-harness

- Perbarui `README.md` saat perilaku berubah. Catatan rancangan tidak disimpan di repo ini; jangan membuat folder `docs/`.
- Repo ini publik. Jangan memasukkan nama proyek, path, email, atau data pribadi pengguna, termasuk di tes dan contoh.
- Python 3.12, hanya pustaka bawaan. Nama kode dan komentar berbahasa Inggris; teks untuk pengguna berbahasa Indonesia.
- Inti (`nug_harness/`) tidak boleh menyebut nama agent. Semua yang khusus satu agent berada di `adapters/<nama>/`.
- Hanya `nug_harness/store.py` yang menentukan skema data, dan hanya `nug_harness/terminal.py` yang memanggil `hc` atau `herdr-app`.
- Teks yang dikirim ke terminal wajib melewati `terminal.one_line` dan `terminal.send`, supaya tidak pernah diketik ke shell. Laporan disimpan sebagai markdown lewat `terminal.markdown`, dan panel menampilkannya lewat `report.js`, tanpa HTML dan gambar.
- Worktree hanya boleh dihapus lewat `git.remove_if_saved`, tanpa `--force`. Jika ragu, pertahankan. Jangan pernah menghapus branch atau folder proyek pengguna. Jangan menjawab dialog izin agent.
- `history.py` hanya membaca repo. Layar Commit tidak boleh menjalankan commit, push, merge, checkout, atau hapus.
- Setiap adapter wajib menetapkan tingkat izin dan siapa yang menyetujui secara tertulis. Jangan mengandalkan bawaan agent: `agy` bisa memakai mode Auto dan Codex bisa memakai peninjau otomatis.
- Perubahan pada `guard.py` atau pengaturan izin di adapter wajib disertai tes.
- Jalankan `python3 -m unittest` sebelum menyatakan selesai. Untuk mencoba tanpa menyentuh data asli, isi `NUG_HOME` dengan folder sementara.
- Panel (`herdr/mods/nug/`) hanya menampilkan dan memanggil `nug`; logika tetap di Python. Panel ditulis dengan GPUI, bukan HTML. Periksa dengan `herdr-app check herdr/mods/nug`.
- Di panel, warna `accent` hanya berarti giliran pengguna. Daftar giliran hanya disusun di `turns.js`, dan warna tema hanya ditulis di `herdr/layouts/nug.json`.
- Jangan berbagi promise antarsalinan panel: jika salinan pembuatnya dimuat ulang, yang lain menunggu selamanya.
- Jangan memulai tugas panel dari `render`; tugasnya tidak pernah berjalan. Pakai timer atau penangan klik.
- Untuk menguji dengan terminal terpisah dari milik pengguna, isi juga `HC_SESSION`.
- Jangan commit atau push tanpa persetujuan pengguna.
