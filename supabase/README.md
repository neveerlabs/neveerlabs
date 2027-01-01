# Panduan Projects Neverlabs

Dokumen ini menjelaskan cara menyiapkan Supabase, mengisi proyek melalui Table Editor, mengunggah media, dan menghubungkan API ke situs.

## 1. Siapkan database

Untuk **project Supabase baru**, jalankan `schema.sql`, lalu `commit_manager.sql` di SQL Editor. `schema.sql` menyiapkan tabel projects, changelogs, contributors, dan blog posts; policy blog hanya memberi akses baca untuk post berstatus `published`. File media bisa dibaca lewat URL publik, tetapi tidak ada policy yang mengizinkan client publik me-list isi bucket. File ini juga menyiapkan bucket `project-media`, pemicu penghapusan media, tabel privat `cache`, serta fungsi pencatatan aktivitas dan keepalive. Ekstensi `pg_net` dan schema `vault` disiapkan untuk penghapusan media. `commit_manager.sql` memasang fungsi commit atomik yang hanya dapat dipanggil dengan role `service_role`.

Untuk **database yang sudah digunakan**, jangan jalankan file setup ini secara otomatis. Terapkan hanya migrasi yang belum tercatat sebagai applied, sesuai urutan nama file: `migrations/20261202200900_projects_platform_array.sql`, `migrations/20261210120000_add_blog_posts.sql`, `migrations/20261210130000_blog_posts_public_read_policy.sql`, lalu `migrations/20261210195500_add_admin_login_rate_limit.sql`. Supabase CLI memakai folder `migrations/` untuk melacak perubahan database; jangan menghapus migrasi yang sudah diterapkan hanya karena definisinya juga ada di `schema.sql`. Setelah perubahan skema proyek, jalankan ulang `commit_manager.sql` bila fungsi atomik perlu disesuaikan.

Untuk Ephemeral File Share, terapkan `migrations/20270101221737_add_ephemeral_shares.sql` pada database Supabase A. Migrasi menambahkan tabel `public.share`; file binary tetap disimpan di bucket Supabase B pada path `share/{shareId}/{filename}`.

Migrasi rate limit admin menambahkan tabel `admin_login_rate_limits` dan fungsi `admin_login_rate_limit`. Fungsi ini hanya dapat dipanggil oleh `service_role`; database menyimpan HMAC IP client, bukan alamat IP mentah. Terapkan migrasi sebelum memakai endpoint login admin; jika fungsi belum tersedia, endpoint login gagal tertutup dengan `503`.

`schema.sql` adalah snapshot setup final untuk database baru, bukan pengganti riwayat migrasi untuk database yang sudah berjalan. File migration disimpan agar `supabase db push` dan setup database lain tetap dapat menerapkan perubahan yang belum ada.

Keepalive mencatat perubahan pada tabel project/contributor melalui trigger dan pembacaan melalui API server. Vercel Cron memeriksa status harian; setelah 5 hari tanpa aktivitas nyata, fungsi membuat lalu langsung menghapus baris pulse di `public.cache`, sambil menyimpan waktu keepalive terakhir. Atur `CRON_SECRET` di environment **Production** Vercel agar endpoint terjadwal dapat diautentikasi. Ini adalah mekanisme best-effort, bukan jaminan dari Supabase bahwa project tidak akan dipause.

## 2. Tambahkan proyek melalui Table Editor

1. Buka **Table Editor → `public.projects` → Add new row**.
2. Isi kolom seperti berikut. Kolom yang tidak diperlukan boleh dibiarkan kosong.

| Kolom | Cara mengisi |
| --- | --- |
| `id` | Biarkan nilai bawaan `gen_random_uuid()`. Jangan isi sendiri. |
| `name` | Nama proyek yang unik, misalnya `Neverlabs Website`. |
| `visibility` | Isi `public` atau `private`; keduanya tampil sebagai showcase di daftar proyek dan halaman detail. |
| `platform` | Isi array JSON berisi satu atau beberapa nilai: `["web","cli"]`. Pilihan: `web`, `mobile application`, `desktop application`, `cli`, atau `other`. |
| `description` | Isi JSON, misalnya `{"en":"Personal brand website.","zh":"个人品牌网站。"}`. Deskripsi mendukung Markdown/GFM dan HTML yang disanitasi, termasuk CSS inline yang diizinkan. |
| `tech_stack` | Jika digunakan, isi sebagai array JSON, misalnya `["React","TypeScript"]`. |
| `keyword` | Jika digunakan, isi sebagai array JSON, misalnya `["portfolio","website"]`. |
| `contributors` | Kosongkan jika tidak ada, atau isi JSON array seperti `[{"name":"Nama","url":"https://example.com"}]`. `url` opsional dan digunakan sebagai tautan kontak. |
| `primary_media` | Biarkan kosong jika belum mengunggah gambar/video utama. Jika sudah, isi URL publik medianya. |
| `media` | Biarkan nilai bawaan `[]`, atau isi array JSON berisi URL media tambahan. |
| `url` | Opsional: URL situs/demo proyek. |
| `password` | Untuk project private, isi hash scrypt yang dibuat oleh admin API/CLI; jangan menyimpan plaintext. Project public harus memakai `null`. |
| `license_name` | Opsional: nama tampilan license project. |
| `license_content` | Opsional: isi teks license yang disimpan langsung di database. Jangan dikembalikan melalui API publik. |
| `created_at` | Gunakan nilai bawaan waktu sekarang. Jika Table Editor meminta nilai, isi tanggal dan waktu saat ini. |
| `completed_at` | Opsional. Kosongkan jika proyek masih berjalan atau tanggal selesai tidak diketahui. |
| `sort_order` | Gunakan nilai bawaan `0`; angka lebih kecil tampil lebih dahulu. |
| `footer_pin_order` | Biarkan kosong untuk tidak menyematkan proyek. Pengaturan pin tersedia lewat tombol **Pin/Unpin** di editor admin dan dibatasi maksimal lima proyek dengan visibility `public` atau `private`. |

Di Table Editor, kolom `tech_stack` dan `keyword` bertipe `_text`; gunakan format array JSON seperti `["React","TypeScript"]`, bukan `React, TypeScript` atau `{React}`. Untuk kolom JSON, `NULL` huruf besar bukan JSON yang valid: biarkan kolom kosong atau gunakan `null` huruf kecil. Untuk `contributors` tanpa data, gunakan `[]`; setiap item hanya menyimpan `name` dan `url` opsional.

3. Klik **Queue changes**, lalu konfirmasikan **Save/Apply changes** jika diminta.

Proyek dengan `visibility` bernilai `public` maupun `private` dikirim API sebagai item portfolio. Tabel `project_changelogs` boleh dibiarkan kosong; halaman detail akan menampilkan keterangan bahwa belum ada catatan rilis.

### Tambahkan catatan rilis (opsional)

Di **Table Editor → `public.project_changelogs` → Add new row**, isi:

- `project_id`: salin nilai `id` project pemilik changelog. Relasi ini tetap dan tidak dapat diubah setelah changelog dibuat.
- `title`: judul rilis, misalnya `Initial release`.
- `version`: misalnya `v1.0.0`.
- `release`: salah satu `latest`, `pre-release`, atau `none`.
- `description`: JSON bilingual; isi mendukung Markdown/GFM dan HTML yang disanitasi. Markdown image muncul sesuai posisi di source, sedangkan HTML/CSS inline dapat mengatur posisi dan ukuran media.
- `contributors`: array JSON, misalnya `[{"name":"Nama","url":"https://example.com"}]`, atau `[]`. URL opsional.
- Media changelog terpisah tidak digunakan. Untuk menampilkan gambar/video, sisipkan URL media pada `description` dengan Markdown atau HTML; jangan mengisi kolom `media` legacy jika masih ada di database.
- `assets`: array JSON untuk file unduhan rilis, contoh `[{"name":"neverlabs-linux.zip","url":"https://.../neverlabs-linux.zip","size":1048576,"contentType":"application/zip"}]`. File dapat berupa ZIP, TAR.GZ, DEB, atau format lain.
- `released_at`: gunakan waktu bawaan.

Contoh media rata tengah dengan ukuran yang diatur dari deskripsi:

```html
<div style="text-align:center">
  <img src="https://.../preview.png" alt="Preview" style="width:70%; height:auto; object-fit:contain">
</div>
```

CSS yang didukung berupa inline `style` dengan properti aman seperti ukuran, margin/alignment, warna, tipografi, dan `object-fit`. Tag `<style>`, JavaScript, atribut event seperti `onerror`, iframe, dan URL berbahaya tidak dijalankan atau dibolehkan; properti CSS lain yang tidak masuk allowlist akan diabaikan.

## 3. Unggah gambar atau video

1. Buka **Storage → `project-media`**. Bucket ini dibuat oleh `schema.sql` dan disiapkan sebagai bucket publik.
2. Unggah file gambar atau video ke bucket. Buat folder di dalam bucket bila ingin mengelompokkan file.
3. Salin **public URL** file yang diunggah. Bentuk URL biasanya:

   ```text
   https://<project-ref>.supabase.co/storage/v1/object/public/project-media/<nama-file>
   ```

4. Kembali ke baris proyek di Table Editor:
   - Tempel URL gambar/video utama ke `primary_media`.
   - Tempel URL media tambahan ke `media` sebagai array JSON, misalnya `["https://.../preview.png","https://.../demo.mp4"]`.
   - Untuk media yang ingin ditampilkan inline di catatan rilis, sisipkan pada `description` dengan Markdown atau HTML. Kolom `media` tetap mencatat file Storage agar proses pembersihan dapat mengelolanya.

Gambar utama dipakai sebagai thumbnail dan ditampilkan di halaman detail. URL video dengan akhiran `.mp4`, `.webm`, `.mov`, atau `.m4v` ditampilkan sebagai video. Jangan masukkan URL file privat atau kredensial ke data proyek publik.

## 4. Hubungkan situs ke Supabase

Situs membaca data melalui endpoint server `/api/projects`; browser tidak menggunakan service-role key secara langsung.

### Lokal

1. Buat atau perbarui file `.env` di folder utama proyek dengan variabel berikut:

   ```dotenv
   SUPABASE_URL=https://<project-ref>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
   ```

2. Ambil URL proyek dan service-role key dari pengaturan API proyek Supabase.
3. Jangan menambahkan awalan `VITE_` pada key tersebut, jangan mengirimkannya ke siapa pun, dan jangan commit file `.env`.
4. Jalankan ulang server lokal setelah mengubah `.env`, lalu buka endpoint `/api/projects` pada alamat dan port yang ditampilkan Vite.

Respons `[]` berarti koneksi API berhasil, tetapi belum ada proyek publik. Respons `500` berarti periksa URL/key di `.env` dan log server.

### Vercel

1. Buka **Vercel → Project → Settings → Environment Variables**.
2. Tambahkan `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` dengan nilai yang sama seperti di lokal. Pilih lingkungan **Preview** dan **Production**.
3. Simpan, lalu deploy ulang agar fungsi API menggunakan variabel terbaru.
4. Buka `https://<domain-situs>/api/projects` untuk memeriksa respons. Setelah proyek publik tersedia, buka halaman `/en/projects` atau `/zh/projects`.
5. Untuk keepalive terjadwal, tambahkan `CRON_SECRET` sebagai environment variable **Production**. Gunakan nilai acak panjang, misalnya hasil `openssl rand -base64 32`. Vercel Cron memanggil `/api/database-keepalive` setiap hari pukul 00:00 UTC dan mengirim rahasia tersebut sebagai Bearer token.

Jangan pernah memakai service-role key pada kode frontend atau variabel `VITE_*`.

## 5. Kelola data lewat panel admin web

Panel desktop mengelola tabel `projects` dan `project_changelogs` melalui API server. File `.env` di folder utama harus berisi `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, dan password admin:

```dotenv
ADMIN_PASSWORD=<password-panjang-dan-unik>
ADMIN_SESSION_SECRET=<rahasia-acak-minimal-32-karakter-tanpa-spasi>
```

Jangan gunakan awalan `VITE_` dan jangan commit `.env`. `ADMIN_SESSION_SECRET` wajib diisi dengan rahasia acak minimal 32 karakter tanpa whitespace; jangan gunakan atau fallback ke `SUPABASE_SERVICE_ROLE_KEY`. Salin nama variabel dari [`.env.example`](../.env.example), isi password dan rahasia secara lokal, lalu restart server.

Jalankan Vite dari folder utama dan buka `http://127.0.0.1:5173/admin/`. Password diverifikasi di server dan tidak dimasukkan ke bundle browser. Sesi memakai cookie `HttpOnly`, `SameSite=Strict`, berumur 30 menit. Password diminta saat membuka atau memuat ulang panel, dan saat tab browser disembunyikan; berpindah tabel atau memilih data tidak mengunci sesi.

Untuk Vercel, tambahkan `ADMIN_PASSWORD` dan `ADMIN_SESSION_SECRET` di **Project → Settings → Environment Variables**, lalu deploy ulang. Jangan memasukkan kedua nilai tersebut ke variabel `VITE_*`.

Pilih tabel dari sidebar, cari atau pilih baris dari daftar, lalu lihat detail, edit, buat, atau antrekan penghapusan. Perubahan tetap lokal sampai tombol **Commit changes**; satu pemanggilan `apply_projects_commit` menerapkan semua perubahan baris dalam satu transaksi database.

Urutan proyek bisa diubah dengan menyeret baris proyek ke posisi baru di daftar **Projects** pada sidebar. Perubahan urutan ikut diantrekan dan baru diterapkan setelah **Commit changes**.

Di editor proyek, tombol **Pin** menyematkan proyek ke kolom Projects pada footer desktop/tablet; **Unpin** melepasnya. Maksimal lima proyek dapat disematkan, dan perubahan baru tampil setelah **Commit changes**. Kolom Projects dan Connect tidak ditampilkan pada footer mobile.

Pemilih media dapat memilih file yang sudah ada atau menyiapkan unggahan baru. URL file baru langsung tersedia untuk disalin ke deskripsi, tetapi file diunggah paralel (maksimal tiga sekaligus) hanya saat commit. File dikirim langsung ke Supabase menggunakan signed upload URL; service-role key tetap di server. Jika commit database gagal, file yang sudah diunggah akan dibersihkan. Jika hasil transaksi tidak dapat dipastikan karena koneksi terputus, periksa data Supabase sebelum mencoba commit ulang.

Format file yang didukung: JPG/JPEG, PNG, GIF, WebP, AVIF, MP4, MOV, M4V, dan WebM. Manajer terminal lama masih tersedia sebagai alternatif melalui `npm run projects:manage`.

### CLI remote untuk projects dan blog posts

CLI memakai `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` dari `.env`. Perintah `list` dan `get` bersifat read-only. `create` menambah baris, `update` memerlukan `--id`, dan `delete` memerlukan konfirmasi interaktif atau flag eksplisit `--yes`.

```sh
npm run admin:cli -- projects list --limit 20
npm run admin:cli -- projects get --id <uuid>
npm run admin:cli -- projects create --file ./project.json
npm run admin:cli -- projects update --id <uuid> --data '{"visibility":"private"}'
npm run admin:cli -- projects delete --id <uuid>

npm run admin:cli -- blog list
npm run admin:cli -- blog get --slug building-small-reliable-apis
npm run admin:cli -- blog create --file ./blog-post.json
npm run admin:cli -- blog update --id <uuid> --data '{"featured":true}'
npm run admin:cli -- blog delete --id <uuid>
```

Seed artikel contoh yang aman untuk dijalankan ulang:

```sh
npm run admin:cli -- blog seed-samples
```

Seed melakukan `insert` untuk slug contoh yang belum ada. Untuk slug contoh yang sudah ada, seed hanya mengubah kolom `cover_image` agar gambar lokal tampil; kolom lainnya dan semua post di luar tiga slug contoh tidak disentuh. Jalankan `npm run typecheck` untuk memeriksa TypeScript dan `npm run build` untuk membangun situs.

Menghapus pilihan media dari sebuah baris hanya melepas tautannya; file Storage tidak otomatis dihapus karena mungkin dipakai baris lain. Penghapusan proyek atau catatan rilis dapat menghapus file terkait setelah pengaturan Edge Function dan Vault di bagian berikut selesai.

## 6. Aktifkan penghapusan media otomatis (opsional)

API daftar/detail proyek tidak memerlukan Edge Function ini. Fungsi ini hanya diperlukan agar file di Storage ikut dihapus ketika proyek atau catatan rilis yang memiliki file dihapus. Sebelum menghapus data bermedia, selesaikan langkah berikut; jika belum, pemicu database akan menolak penghapusan agar file tidak tertinggal.

1. Jika Supabase CLI belum terpasang, jalankan dari folder utama proyek:

   ```sh
   npm install --save-dev supabase
   ```

   Perintah ini menambahkan CLI sebagai dependency pengembangan. Setelah itu, autentikasi dan deploy fungsi:

   ```sh
   npx supabase login
   npx supabase link --project-ref PROJECT_REF
   npx supabase functions deploy delete-project-media --project-ref PROJECT_REF
   ```

   Ganti `PROJECT_REF` dengan **Reference ID** proyek Supabase (bukan URL penuh). Nilainya ada di **Settings → General** atau di URL Dashboard setelah `/project/`. `login` akan meminta otorisasi lewat browser. `link` menghubungkan folder lokal dan mungkin meminta password database; password ini berbeda dari service-role key dan tidak boleh dikirim lewat chat.

2. Simpan dua rahasia berikut di **Database → Vault** jika menu tersebut tersedia:

   - Nama `project_media_cleanup_function_url`, nilai `https://PROJECT_REF.supabase.co/functions/v1/delete-project-media`.
   - Nama `project_media_cleanup_service_role_key`, nilai service-role key proyek.

   Alternatifnya, buka **SQL Editor** dan jalankan perintah berikut setelah mengganti `PROJECT_REF` dan `SERVICE_ROLE_KEY` dengan nilai sebenarnya:

   ```sql
   select vault.create_secret(
     'https://PROJECT_REF.supabase.co/functions/v1/delete-project-media',
     'project_media_cleanup_function_url'
   );
   select vault.create_secret(
     'SERVICE_ROLE_KEY',
     'project_media_cleanup_service_role_key'
   );
   ```

Jalankan `vault.create_secret` satu kali untuk setiap nama rahasia. Service-role key sangat rahasia: jangan commit, bagikan, atau tempelkan ke percakapan. Untuk memeriksa kegagalan, lihat log Edge Function dan respons `pg_net` di Supabase.
