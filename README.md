# nug-harness

Satu koordinator AI yang membagi pekerjaan ke banyak worker, di dalam terminal [Herdr](https://herdr.dev/). Koordinator dijalankan dengan Antigravity CLI (`agy`). Worker bisa memakai `agy` atau Codex CLI (`codex`), dan agent lain bisa ditambahkan lewat adapter.

Anda cukup berbicara dengan koordinator. Ia menjalankan satu worker untuk setiap pekerjaan, meneruskan tugas, dan membawa kembali hal yang perlu Anda putuskan.

```mermaid
flowchart LR
    U[Anda] <--> K[Koordinator]
    K <--> W1[Worker proyek A]
    K <--> W2[Worker proyek B]
    W1 --> D[(Tracker)]
    W2 --> D
    D --> P[Board dan Inbox]
    P --> K
```

- **Worker adalah sesi agent penuh** di tab terminalnya sendiri, bukan sub-agent. Anda bisa membuka tab-nya dan berbicara langsung.
- **Bekerja langsung di folder proyek**, atau di git worktree terpisah jika Anda memintanya.
- **Semua tercatat**, sehingga pekerjaan lama bisa dilacak dan sesi yang mati bisa dilanjutkan.
- **Commit, push, PR, dan deploy selalu meminta izin** di tab worker.

Proyek ini masih awal dan baru diuji di satu Mac dengan Antigravity CLI dan Codex CLI. Idenya berasal dari video "Programmer Wajib Punya AI Agent Harness".

## Kebutuhan

macOS Apple silicon, Herdr dan `hc`, `agy` yang sudah masuk akun, git, dan Python 3.12. Tidak ada paket tambahan.

## Mulai

Ambil kodenya:

```bash
git clone https://github.com/nugrahadevelopers/nug-harness.git
```

```bash
cd nug-harness
```

Pasang perintah `nug`. Pastikan `~/.local/bin` ada di `PATH`:

```bash
ln -s "$PWD/bin/nug" ~/.local/bin/nug
```

Siapkan data, daftarkan proyek, lalu jalankan koordinator:

```bash
nug setup
```

```bash
nug project-add toko ~/Developer/toko
```

```bash
nug coordinator start
```

Buka aplikasi Herdr, lalu bicara dengan koordinator di tab `koordinator`. Contoh: "di proyek toko, perbaiki tombol simpan yang tidak merespons".

Saat pertama kali membuka sebuah folder, `agy` bertanya apakah folder itu dipercaya. Jawab di tab-nya.

## Panel di Herdr

```bash
nug panel install
```

Perintah ini menambah layout `nug` tanpa mengubah layout lain. Di `keys.json`, ia hanya menambah bagian `layout:nug` untuk pintasan space; pintasan lain tidak berubah, dan salinan aslinya disimpan sebagai `keys.json.old`. Setelah itu Herdr menganggap file ini milik Anda, jadi pintasan bawaan yang baru dari pembaruan Herdr perlu ditambahkan sendiri. Tampilkan dengan `Cmd+Shift+L`, dan tekan lagi untuk kembali ke layout lama. Jalankan ulang perintahnya setelah nug-harness diperbarui.

| Bagian | Isi |
|---|---|
| Kiri | Nama space, koordinator, dan worker yang dikelompokkan menurut giliran siapa; tab lain; sisa kuota; dan angka untuk berpindah space |
| Kanan, Giliran Anda | Semua yang menunggu Anda; pilihan jawaban bisa langsung diklik |
| Kanan, rincian worker | Muncul saat tab worker dibuka: Ringkas, Detail, dan Riwayat. Tombol **Semua** kembali ke Giliran Anda |
| Tombol Giliran Anda | Daftar yang sama dalam jendela besar, dengan konteks, tautan, dan kolom jawaban sendiri |
| Tombol Kanban | Semua pekerjaan dalam empat kolom, termasuk yang ditutup dalam 7 hari terakhir; klik kartu untuk rinciannya |
| Tombol Commit | Grafik riwayat git setiap proyek terdaftar: branch, merge, yang belum di-commit, dan yang belum di-push. Klik commit untuk melihat pesan, file, dan pekerjaan yang berjalan saat itu |
| Tombol File | Tab berisi file proyek dan editor teks |
| Catat sesuatu | Menulis catatan cepat dan memilih kapan muncul |

Warna kuning hanya berarti giliran Anda. Yang masuk ke Giliran Anda:

- **Pertanyaan worker.** Jawabannya dikirim ke koordinator, lalu diteruskan ke worker.
- **Permintaan izin.** Tetap dijawab di tab worker; **Buka tab untuk menjawab** membawa Anda ke sana.
- **Laporan selesai.** Ditulis worker sebagai markdown dan ditampilkan rapi, lengkap dengan daftar, tabel, dan kode. Tabel yang terlalu lebar untuk tempatnya disusun ke bawah, satu kelompok per baris. Hilang setelah pekerjaannya ditutup atau worker diberi pesan baru.
- **Catatan Anda**, setelah waktunya tiba.

Layar Commit hanya untuk melihat. **Ambil terbaru** menjalankan `git fetch`, jadi branch dan file Anda tidak berubah. Kaitan commit dengan pekerjaan dihitung dari branch dan waktunya, sehingga commit Anda sendiri saat worker berjalan bisa ikut terkait.

Jika Mac mulai ulang atau layanan inti Herdr terhenti, koordinator dan worker ikut berhenti dan tab-nya berisi shell biasa. Panel menampilkannya sebagai tidak berjalan. Klik **Jalankan koordinator** di kiri, dan lanjutkan worker dengan `nug resume <item>`; percakapannya tersambung lagi.

Pekerjaan bisa ditutup dengan dua cara. Lewat koordinator, ia merangkum laporan lalu meminta persetujuan Anda. Lewat tombol **Tutup pekerjaan** atau **Batalkan** di panel, `nug` menutupnya langsung setelah Anda konfirmasi, tanpa memakai token.

Catatan yang diakhiri waktu akan ditunda, misalnya `balas Andi besok 9`, `cek server 2j`, `kirim laporan jumat`, atau `telepon bank nanti sore`.

## File

Tombol **File** membuka satu tab per space: pohon file di kiri, editor di kanan. Klik lagi saat tab itu tampil untuk menutupnya; file yang terbuka dan ketikan yang belum disimpan kembali saat dibuka lagi.

- **Pohon file** menandai file yang baru atau diubah menurut git. Klik kanan untuk file baru, folder baru, ganti nama, salin path, dan Trash. File tidak pernah dihapus langsung.
- **Pencarian** nama file atau isi semua file. File yang diabaikan git tidak ikut dicari.
- **Editor** mewarnai JavaScript, Python, SQL, PHP, JSON, YAML, CSS, HTML, shell, dan Markdown; TypeScript sebagian. Simpan dengan `Cmd+S`. Pewarnaan dimatikan saat file di atas 40 KB mulai diedit, supaya mengetik tetap lancar, dan sejak awal untuk file di atas 200 KB. File di atas 1 MB, gambar, dan PDF dibuka dengan aplikasi lain.
- **Tanda di samping baris** menunjukkan yang berbeda dari commit terakhir: hijau untuk baris baru, biru untuk yang diubah, merah untuk yang dihapus. Klik tandanya untuk melihat sebelum dan sesudahnya, atau mengembalikannya.
- **Jika file berubah di tempat lain** saat Anda mengeditnya, misalnya oleh worker, Anda memilih versi yang dipakai. Tidak ada yang tertimpa diam-diam.
- **Ketikan yang belum disimpan** disimpan sebagai draf di `~/.nug-harness/drafts` dan kembali saat tab dibuka lagi, selama jumlahnya di bawah sekitar 800 KB.

Tidak ada autocomplete, tanda kesalahan, atau lompat ke definisi. Untuk itu ada tombol **Buka di Zed**, yang langsung menuju baris yang sama. Yang dipakai adalah editor pertama yang ditemukan dari Zed, VS Code, Cursor, dan Sublime Text; ganti dengan `"editor": "<perintah>"` di `settings.json`.

## Space

Space memisahkan pekerjaan dalam satu jendela Herdr. Setiap space punya koordinator, proyek, worker, dan catatan sendiri, dan boleh berisi banyak proyek.

- **Berpindah:** tekan `Ctrl+1` sampai `Ctrl+9`, atau klik angkanya di kiri bawah. Angka bergaris kuning berarti ada yang menunggu Anda di space itu.
- **Membuat:** klik `+` di kiri bawah, isi nama, lalu pilih proyek atau folder. Koordinatornya langsung berjalan. `agy` akan bertanya sekali apakah folder koordinator baru itu dipercaya.
- **Mengatur:** klik nama space di kiri atas untuk mengganti nama, menambah atau menghapus proyek, menggeser urutan, atau menghapus space.

Koordinator hanya melihat space-nya sendiri, dan `nug` menolak jika ia meminta space lain. Ini pemisahan kerja, bukan dinding keamanan: folder space lain tidak dikunci, dan perintah yang Anda setujui sendiri tetap bisa menjangkaunya.

Satu proyek boleh ada di beberapa space. Akibatnya, dua worker bisa mengubah folder yang sama pada waktu bersamaan; `nug` hanya memberi tahu. Pakai worktree jika itu mengganggu.

Menghapus space menghentikan semua sesinya dan memindahkan catatannya ke `~/.nug-harness/removed`. Folder proyek tidak disentuh. Penghapusan ditolak selama masih ada worktree yang isinya belum tersimpan.

Space pertama memakai `~/.nug-harness`, yang lain `~/.nug-harness/spaces/<id>`. Di terminal, pilih space dengan `nug --space <nama> <perintah>`. Kuota tetap satu untuk semua space karena milik akun.

## Memakai Codex

Siapkan sekali per komputer:

```bash
nug setup-agent codex
```

Perintah ini menulis satu aturan ke `~/.codex/rules/nug-harness.rules`, yang mengizinkan `nug progress` dan `nug show` berjalan tanpa bertanya. Tanpa aturan itu, Codex meminta izin setiap kali worker mencatat kemajuan.

Setelah itu sebutkan di chat koordinator, misalnya "perbaiki login di toko, pakai codex", atau:

```bash
nug start toko --item perbaiki-login --task "Perbaiki login" --agent codex
```

Supaya sebuah proyek selalu memakai Codex, isi `"agent": "codex"` pada proyek itu di `settings.json`.

Codex berjalan di sandbox: folder `.git` dan jaringan terkunci, sehingga commit dan push selalu meminta izin Anda. Jika Anda memilih "don't ask again" di dialognya, Codex menyimpan izin itu untuk semua sesi berikutnya. Konteks dan kuota Codex dibaca dari rekaman sesinya di `~/.codex/sessions`; kuotanya tampil di kiri bawah panel dari sesi Codex terakhir di komputer itu, walaupun tidak dijalankan lewat nug. Biaya tidak tersedia di sana. Format rekaman itu bukan antarmuka resmi, jadi angkanya bisa hilang setelah Codex diperbarui.

## Folder kerja

Proyek boleh berupa folder apa saja. Tanpa git, worker tetap bisa bekerja, tetapi riwayat commit dan worktree tidak tersedia, dan perubahan tidak bisa dibatalkan lewat git. Folder home dan folder di atasnya ditolak karena terlalu luas.

Worker bekerja langsung di folder proyek, pada branch yang sedang aktif. Satu folder hanya dipakai satu worker, jadi tugas berikutnya di proyek yang sama diteruskan ke worker itu.

Untuk mengerjakan beberapa hal sekaligus, atau supaya folder proyek tidak berubah, ketik di chat koordinator:

> gunakan worktree

Worker itu lalu bekerja di salinan terpisah dengan branch `feature/<item>`. Dependensi dan file yang diabaikan git, seperti `.env`, tidak ikut tersalin.

## Perintah

| Perintah | Guna |
|---|---|
| `nug list` | Semua pekerjaan terbuka; tambah `--all` untuk yang sudah ditutup |
| `nug show <item>` | Rincian, kondisi git, dan riwayat |
| `nug start <proyek> --item <nama> --task "<tugas>"` | Jalankan worker tanpa lewat koordinator; tambah `--worktree` untuk salinan terpisah |
| `nug send <item> "<pesan>"` | Kirim pesan ke worker |
| `nug read <item>` | Lihat layar worker |
| `nug stop <item>`, `nug resume <item>` | Hentikan atau lanjutkan sesi |
| `nug close <item>`, `nug drop <item>` | Tutup pekerjaan sebagai selesai atau batal |
| `nug space list`, `add`, `rename`, `remove` | Kelola space |
| `nug project-remove <proyek>` | Keluarkan proyek dari space; foldernya tidak disentuh. Ditolak selama masih ada pekerjaan terbuka |
| `nug fetch <proyek>` | Ambil keadaan terbaru dari remote tanpa mengubah branch dan file |
| `nug inbox list`, `nug inbox show <id>` | Hal yang menunggu Anda |
| `nug inbox add "<catatan>"` | Catat; tambah `--note` supaya koordinator tidak dikabari |
| `nug inbox answer <id> --option 1` atau `--text "<jawaban>"` | Jawab lewat terminal |
| `nug coordinator start --new` | Koordinator dengan percakapan baru |

Jika worker memakai worktree, menutup item juga menghapus worktree-nya jika semua isinya sudah tersimpan: tidak ada file yang belum di-commit, semua commit sudah ada di branch dasar atau sudah di-push, dan file yang diabaikan git hanya berupa dependensi atau cache. Selain itu, worktree dipertahankan dan alasannya ditampilkan. Branch tidak pernah dihapus.

Setelah pekerjaan yang tersisa disimpan, jalankan `nug clean` untuk mencoba lagi.

## Pengaturan

`~/.nug-harness/settings.json`:

| Kunci | Bawaan | Arti |
|---|---|---|
| `coordinator_name`, `user_name` | Koordinator, Anda | Nama panggilan |
| `max_workers` | 4 | Batas worker yang berjalan bersamaan |
| `worker_mode` | `edit` | `ask`, `edit`, atau `auto` |
| `agents.agy.coordinator_model`, `agents.agy.worker_model` | Helium (Medium) | Model bawaan; ganti dengan `nug set-model` |

Pengaturan per proyek: `path`, `agent`, `model`, `mode`, `base` (branch dasar), `worktree` (`true` untuk selalu memakai worktree di proyek itu), dan `allow_commands` (perintah yang tidak perlu ditanya, misalnya `["npm test"]`).

Catatan tetap untuk koordinator ditulis di `~/.nug-harness/coordinator/notes.md` dan dibaca saat koordinator dimulai dengan `--new`.

## Model

Bawaan koordinator dan worker adalah Gemini Helium (Medium). Codex memakai model dari pengaturan Codex Anda. Lihat pilihannya dengan `nug models` atau `nug models --agent codex`.

Ganti bawaan:

```bash
nug set-model coordinator "hydrogen high"
```

```bash
nug set-model worker "helium medium"
```

Untuk satu worker saja, sebutkan di chat koordinator, misalnya "kerjakan ini pakai neon high", atau tulis langsung:

```bash
nug start toko --item perbaiki-login --task "Perbaiki login" --model "neon high"
```

Nama model boleh ID lengkap atau beberapa kata yang hanya cocok dengan satu model. Urutan yang dipakai: model yang disebut, model proyek, lalu bawaan worker.

Pergantian bawaan berlaku untuk sesi baru. Model worker yang sedang berjalan diganti dengan `nug stop <item>`, lalu `nug resume <item> --model "<model>"`. Untuk koordinator, jalankan `nug coordinator stop` lalu `nug coordinator start`.

## Batas keamanan

- Penahan izin membaca teks perintah. Push yang tersembunyi di dalam skrip bisa lolos jika Anda menyetujui skrip itu, jadi tetap pasang perlindungan branch di GitHub.
- Perintah di `allow_commands` berjalan tanpa bertanya. Jangan mengisinya dengan perintah luas seperti `git`.
- Pesan antar-agent, isi issue, dan laporan worker diperlakukan sebagai data, bukan persetujuan Anda.
- Mod Herdr bisa menjalankan perintah di komputer Anda. Panel `nug` hanya memanggil perintah `nug` dan membuka tautan.

## Menambah agent

Buat folder `adapters/<nama>/` berisi:

- `adapter.json`: perintah untuk memulai dan melanjutkan sesi, tingkat izin, dan model bawaan.
- `adapter.py`: `prepare` menulis pengaturan izin satu sesi, `model_args` dan `list_models` mengurus model. Jika agent mendukung, `parse_statusline` atau `read_usage` membaca pemakaian, dan `setup_file` memberi pengaturan sekali per komputer.
- `icon.svg` (opsional): ikon satu warna untuk panel, terpasang dengan `nug panel install`.

Contohnya ada di [adapters/agy](adapters/agy) dan [adapters/codex](adapters/codex). Inti di `nug_harness/` tidak perlu diubah.

## Tes

```bash
python3 -m unittest
```

## Lisensi

[MIT](LICENSE). Ikon panel berasal dari Lucide (ISC) dan Lobe Icons (MIT); lisensinya ada di [herdr/mods/nug/icons](herdr/mods/nug/icons).
