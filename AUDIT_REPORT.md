# Laporan Audit Menyeluruh & Perbaikan — EvPage

- **Tanggal Audit:** 2026-12-14
- **Branch Perbaikan:** `audit/fixes-2026-12-14` (dari `main` commit `496731c`)
- **Stack:** Next.js 16 (App Router, Cache Components, Turbopack), React 19, TypeScript, Tailwind CSS v4, Supabase (PostgreSQL + RLS + RPC + Storage), `node:test` + PGlite
- **Commit Perbaikan:**
  1. `d7d1ef1` — `fix(security): sanitize attachment URLs, stop persisting JWT, patch deps, harden rate limit & exports`
  2. `b31db20` — `fix(bugs): fix dialog focus trap, repeater validation, waitlist payment UI, slug auto-gen & edge cases`
  3. `0ec3520` — `fix(a11y,perf): avoid full registration download on dashboard, batch bulk updates, add mobile org switcher & ARIA labels`

---

## 1. Ringkasan Eksekutif

### Jumlah Temuan per Severity

| Severity | Total Temuan | Fixed | Perlu Keputusan / DB Migration | Tidak Diperbaiki (Low/Opsional) |
|---|---:|---:|---:|---:|
| **Critical** | 2 | 2 | 0 | 0 |
| **High** | 12 | 10 | 2 | 0 |
| **Medium** | 16 | 9 | 6 | 1 |
| **Low** | 7 | 3 | 1 | 3 |
| **Total** | **37** | **24** | **9** | **4** |

### Status Pemeriksaan Otomatis (Sebelum vs Sesudah)

| Pemeriksaan | Sebelum (`main` @ `496731c`) | Sesudah (`audit/fixes-2026-12-14`) |
|---|---|---|
| `pnpm exec tsc --noEmit` | Pass (0 error) | **Pass (0 error)** |
| `pnpm lint` | Pass (0 warning, 0 error) | **Pass (0 warning, 0 error)** |
| `pnpm test` | Pass (201/201) | **Pass (203/203, +2 test regresi XSS lampiran)** |
| `pnpm build` | Pass dengan peringatan kerentanan Next.js 16.4.2 | **Pass bersih (Next.js 16.4.5, 0 peringatan keamanan)** |
| `pnpm audit` | **12 kerentanan** (1 Critical, 2 High, 9 Moderate) | **0 kerentanan (`No known vulnerabilities found`)** |
| Riwayat Git `.env*` / secret | Bersih (hanya `.env.example` yang ter-commit) | **Bersih** |

---

## 2. Tabel Temuan

| ID | Kategori | Severity | File:Baris | Deskripsi | Status |
|---|---|---|---|---|---|
| **AUD-01** | Bug Kode | **Critical** | `src/components/ui/dialog.tsx:17-84,103,160` | `useFocusTrap` memasukkan callback inline `onEscape` ke dependency array sehingga setiap pengetikan di `<Input>` dalam `Dialog`/`Sheet` mereset fokus kembali ke tombol tutup (`X`). | **Fixed** |
| **AUD-02** | Keamanan | **Critical** | `package.json:28,46`, `pnpm-workspace.yaml` | 12 kerentanan dependency dari `pnpm audit`: `cross-spawn <7.1.1` (1 Critical, 2 High), `next 16.4.2` (7 Moderate CVEs), `minimatch <=11.0.7` (2 Moderate). | **Fixed** |
| **AUD-03** | Keamanan | **High** | `src/components/admin/registrations/registration-drawer.tsx:384-433`, `src/components/form/dynamic-form-field.tsx:491-499` | Stored XSS: URL lampiran dari JSONB `answers` dirender langsung ke `<a href>` dan `<img src>` tanpa validasi protokol (memungkinkan `javascript:` atau `data:image/svg+xml`). | **Fixed** |
| **AUD-04** | Keamanan | **High** | `src/lib/auth.ts:155,243` | Live Supabase JWT (`access_token`) disimpan ke `localStorage['evpage_admin_auth']` padahal sesi sudah dikelola `@supabase/ssr` via cookie dan `session.token` tidak pernah dibaca. | **Fixed** |
| **AUD-05** | Keamanan | **High** | `supabase/migrations/20261030000000_event_admin_stats_and_storage.sql:38-40,52-55` | Bucket `form-attachments` berstatus `public = true` dengan policy `SELECT` untuk `anon`, sehingga lampiran dokumen peserta (berpotensi PII/KTP) dapat dienumerasi publik. | **Perlu keputusan** |
| **AUD-06** | Keamanan | **High** | `supabase/migrations/20261031000000_allow_authenticated_storage_uploads.sql:21,30-32` | Bucket `form-attachments` mengizinkan `image/svg+xml` (risiko Stored XSS di origin storage) dan policy `INSERT` authenticated tidak membatasi kepemilikan organisasi/event. | **Perlu keputusan** |
| **AUD-07** | Bug Kode | **High** | `src/app/e/[slug]/registration-client.tsx:208,262,810`, `src/components/form/dynamic-form-field.tsx:283-318` | Error validasi sub-field repeater tidak pernah ditampilkan di UI maupun bisa di-scroll karena `DynamicFormField` tidak menerima peta error sub-field dan tidak memasang `id` yang cocok. | **Fixed** |
| **AUD-08** | Bug Kode | **High** | `src/app/e/[slug]/registration-client.tsx:409,524,824` | Pendaftar yang masuk Daftar Tunggu (Waitlist) pada event berbayar tetap ditampilkan nomor rekening dan label wajib (`*`) unggah bukti transfer, serta bukti PNG tetap melabeli "MENUNGGU VERIFIKASI". | **Fixed** |
| **AUD-09** | Bug Kode | **High** | `src/components/admin/event-builder.tsx:138-149` | Auto-generate `slug` dari judul berhenti setelah karakter pertama karena kondisi `!slug` langsung bernilai `false` pada ketikan kedua. | **Fixed** |
| **AUD-10** | Bug Kode | **High** | `src/components/admin/event-builder/settings-tab.tsx:270-278` | Dropdown `EventStatus` tidak memiliki opsi `'draft'`, sehingga event hasil duplikasi terlihat sebagai "Buka" saat diedit padahal state masih `'draft'`. | **Fixed** |
| **AUD-11** | Performa | **High** | `src/app/admin/page.tsx:36-39,62-68` | Dashboard Admin mengunduh seluruh tabel `registrations` (`SELECT *`) hanya untuk menjumlahkan 4 metrik yang sudah diagregasi server via RPC `get_event_admin_stats`. | **Fixed** |
| **AUD-12** | Performa | **High** | `src/app/admin/events/[id]/registrations/page.tsx:476-552` | Aksi masal (Verifikasi / Tandai Belum Bayar / Tolak) menjalankan N query `UPDATE` terpisah (N+1) alih-alih satu batch query `.in('id', ids)`. | **Fixed** |
| **AUD-13** | UI/UX | **High** | `src/app/admin/layout.tsx:116,154-172,250,266-301` | Pemilih organisasi (org switcher) hilang di menu mobile, `ThemeToggle` hilang di sidebar desktop, tombol menu mobile tanpa `aria-expanded`, dan `/admin/events/new` menyorot 2 menu aktif sekaligus. | **Fixed** |
| **AUD-14** | Bug Kode | **High** | `src/app/actions/public-cache.ts:24-29` | `refreshPublicEvent` gagal menginvalidasi cache saat event dihapus atau slug diubah karena query `events` tidak lagi menemukan slug lama. | **Perlu keputusan** |
| **AUD-15** | Keamanan | **Medium** | `src/lib/rate-limit.ts:48-65`, `src/proxy.ts:23` | `getClientIp()` belum memprioritaskan `x-vercel-forwarded-for` (header terverifikasi platform Vercel), dan `/admin/register` belum masuk aturan rate limit `auth`. | **Fixed** |
| **AUD-16** | Keamanan | **Medium** | `src/app/e/[slug]/registration-client.tsx:642`, `src/app/status/page.tsx:34` | Nomor HP peserta (PII & faktor autentikasi kedua) ikut dikirim di query string URL `/status?code=...&phone=...` sehingga terekam di browser history, log server, dan header `Referer`. | **Fixed** |
| **AUD-17** | Keamanan | **Medium** | `next.config.ts:63-73` | Header CSP masih `Report-Only`, mengizinkan `'unsafe-eval'` di produksi, dan belum memiliki `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. | **Fixed** *(direktif diperketat; flip ke enforcing perlu keputusan)* |
| **AUD-18** | Keamanan | **Medium** | `supabase/migrations/20261027030000..20261028000000` | Fungsi helper `SECURITY DEFINER` (`event_slots_used`, `org_member_count`, `is_event_finished`) tidak di-`REVOKE EXECUTE` dari `PUBLIC`/`anon`, memungkinkan pengungkapan metadata lintas tenant. | **Perlu keputusan** |
| **AUD-19** | Keamanan | **Medium** | `supabase/migrations/20261027010000_organizations_tenancy.sql:272-281` | Policy RLS organisasi mengizinkan `admin` menurunkan/mengeluarkan `owner` jika organisasi memiliki ≥ 2 owner. | **Perlu keputusan** |
| **AUD-20** | Keamanan | **Medium** | `supabase/migrations/20261027010000_organizations_tenancy.sql:251-253` | Policy `UPDATE` pada `profiles` mengizinkan user mengubah kolom `account_type` sendiri dari `'participant'` ke `'organizer'`. | **Perlu keputusan** |
| **AUD-21** | Keamanan | **Medium** | `supabase/migrations/20261104000000_rate_limit_hardening_and_dos_mitigation.sql:298-395` | `create_registration_atomic` belum memvalidasi prefix `p_payment_proof_path` terhadap `p_event_id` serta batas ukuran JSONB `p_answers` di sisi server. | **Perlu keputusan** |
| **AUD-22** | Keamanan | **Medium** | `src/lib/auth.ts:32-39`, `src/lib/supabase/client.ts:3-15` | Aplikasi otomatis jatuh ke Demo Mode (dengan kredensial hardcoded `admin@evpage.com` / `admin123`) bila env Supabase kosong di produksi. | **Perlu keputusan** |
| **AUD-23** | Bug Kode | **Medium** | `src/components/form/dynamic-form-field.tsx:244-247,269` | Repeater `removeRow` mengizinkan penghapusan baris di bawah batas `validation.min` selama `rows.length > 1`. | **Fixed** |
| **AUD-24** | Bug Kode | **Medium** | `src/components/admin/event-builder.tsx:110`, `src/lib/store.ts:342` | Template WhatsApp default menghasilkan awalan mata uang ganda (`*Rp Rp 750.000*`). | **Fixed** |
| **AUD-25** | Bug Kode | **Medium** | `src/app/admin/events/[id]/registrations/page.tsx:200-213` | Pagination keluar batas saat item terakhir di halaman terakhir dihapus, dan `selectedIds` tidak dibersihkan saat filter/pencarian berubah. | **Fixed** |
| **AUD-26** | Bug Kode | **Medium** | `src/app/admin/settings/page.tsx:54-56,322` | Tombol simpan bawah pada `/admin/settings` tidak dinonaktifkan untuk non-manager dan `handleSave` tidak memiliki guard `canEdit`/`isSaving`. | **Fixed** |
| **AUD-27** | Bug Kode | **Medium** | `src/app/admin/platform/page.tsx:45-53,97-99` | Gagal memuat data pada `/admin/platform` menyebabkan skeleton loading tak berujung tanpa tombol coba lagi. | **Fixed** |
| **AUD-28** | Bug Kode | **Medium** | `src/components/ui/event-banner-image.tsx:29-32`, `src/components/admin/registrations/registration-table.tsx:226-231`, `src/components/admin/random-team-modal.tsx:308-314` | `EventBannerImage` tidak mereset error saat `src` berubah; `RegistrationTable` dapat menampilkan `[object Object]`; `RandomTeamModal` tidak memanggil `URL.revokeObjectURL` pada ekspor CSV. | **Fixed** |
| **AUD-29** | UI/UX | **Medium** | `src/app/e/[slug]/registration-client.tsx:244,553`, `src/components/ui/toast-context.tsx:51`, `src/components/admin/registrations/registration-table.tsx` | CTA WhatsApp rusak jika `wa_number` kosong; `handleSubmit` tanpa guard double-submit; Toast tanpa `aria-live`; tombol ikon & kontrol tabel tanpa `aria-label`. | **Fixed** |
| **AUD-30** | UI/UX | **Medium** | `src/components/admin/random-team-modal.tsx:121-137`, `src/components/ui/image-upload-field.tsx:124` | `RandomTeamModal` belum memiliki focus trap Tab/Shift+Tab; dropzone upload belum memiliki keyboard handler (`Enter`/`Space`). | **Tidak diperbaiki** *(dampak kecil, dapat dibenahi pada sprint UI berikutnya)* |
| **AUD-31** | Keamanan | **Low** | `src/lib/export.ts:3-95`, `scripts/backup-data.mjs:49-62,200-203` | CSV formula injection belum disanitasi langsung di `generateCsv`/`downloadExcel` (termasuk header & leading whitespace) maupun di `backup-data.mjs`; penulisan file backup belum memvalidasi containment `path.resolve`. | **Fixed** |
| **AUD-32** | Keamanan | **Low** | `src/app/error.tsx:32`, `src/app/e/[slug]/error.tsx:32` | Error boundary publik menampilkan `error.message` mentah di produksi. | **Fixed** |
| **AUD-33** | Keamanan | **Low** | `supabase/migrations/20261104000000_rate_limit_hardening_and_dos_mitigation.sql:325-361` | Counter rate limit DB pada `create_registration_atomic` ikut ter-rollback saat terjadi `RAISE EXCEPTION`. | **Perlu keputusan** |
| **AUD-34** | Keamanan | **Low** | `supabase/migrations/20261027010000_organizations_tenancy.sql:260-261` | Tabel `organizations` mengekspos `created_by` UUID dan info rekening organisasi yang tidak punya event aktif. | **Tidak diperbaiki** *(butuh migrasi view/RPC publik)* |
| **AUD-35** | Bug Kode / Kebersihan | **Low** | `package.json`, `public/*.svg` | 7 dependency runtime (`@dnd-kit/*`, `react-hook-form`, `zod`, `@tanstack/react-table`, `@hookform/resolvers`) dan 5 SVG boilerplate Next.js di `public/` tidak dipakai di kode. | **Tidak diperbaiki** *(perlu konfirmasi sebelum hapus dependency/file)* |
| **AUD-36** | Dokumentasi | **Low** | `README.md:231-244`, `docs/BACKUP.md:72-77,110` | Daftar migrasi di `README.md` tertinggal 7 file migrasi terbaru; `docs/BACKUP.md` masih mencontohkan Node 20 / pnpm 9 dan path Windows lokal. | **Tidak diperbaiki** *(dokumentasi non-kritis)* |
| **AUD-37** | UI/UX | **Low** | `src/app/admin/events/page.tsx`, `src/app/admin/page.tsx` | Elemen interaktif bersarang (`<Link>` membungkus `<Button>`) di beberapa tombol navigasi. | **Tidak diperbaiki** *(low priority a11y refactor)* |

---

## 3. Detail Perbaikan yang Diterapkan

### Kelompok 1 — Keamanan & Dependency (`d7d1ef1`)
1. **Sanitasi URL Lampiran Anti-XSS (`AUD-03`)**
   - **Sebelum:** `RenderFileAnswer` (`registration-drawer.tsx`) dan `FileFieldRenderer` (`dynamic-form-field.tsx`) merender `fileObj.url` mentah ke `<a href>` / `<img src>` serta mengizinkan `data:image/svg+xml`.
   - **Sesudah:** Menambahkan helper `sanitizeAttachmentUrl()` dan `isSafeImageAttachmentUrl()` di `src/lib/links.ts` yang hanya mengizinkan `http://`, `https://`, dan `^data:(image\/(jpeg|png|webp)|application\/pdf);base64,`. Ditambahkan unit test regresi di `test/links.test.ts`.
   - **Alasan:** Mencegah Stored XSS dari jawaban JSONB peserta yang dieksekusi di browser admin.
2. **Hapus Penyimpanan Live JWT di `localStorage` (`AUD-04`)**
   - **Sebelum:** `registerAdmin` dan `loginAdmin` di `src/lib/auth.ts` menyimpan `data.session.access_token` ke `localStorage`.
   - **Sesudah:** Diset `token: ''` pada mode Supabase karena autentikasi dikelola penuh oleh cookie `@supabase/ssr`.
   - **Alasan:** Menghilangkan risiko pencurian token JWT dari `localStorage`.
3. **Patch Dependency Rentan (`AUD-02`)**
   - **Sebelum:** `next@16.4.2`, `eslint-config-next@16.4.2`, `cross-spawn <7.1.1`, `minimatch <=11.0.7` (12 kerentanan).
   - **Sesudah:** Upgrade patch ke `next@16.4.5` & `eslint-config-next@16.4.5`, serta menambahkan `overrides` pada `pnpm-workspace.yaml` (`cross-spawn: '>=7.1.1'`, `minimatch: '>=11.0.8'`). `pnpm audit` kini melaporkan **0 kerentanan**.
4. **Hardening Rate Limiter & Proteksi `/admin/register` (`AUD-15`)**
   - **Sebelum:** `getClientIp()` belum mengecek `x-vercel-forwarded-for`, dan `src/proxy.ts` hanya membatasi `/admin/login`.
   - **Sesudah:** `x-vercel-forwarded-for` diprioritaskan paling atas, dan `/admin/register` ikut dibatasi dengan rule `auth`.
5. **Hapus PII Nomor HP dari Query String URL (`AUD-16`)**
   - **Sebelum:** Tautan "Pantau Status" mengirim `/status?code=...&phone=...`.
   - **Sesudah:** URL hanya membawa `?code=...`, sedangkan nomor HP dioper sementara melalui `sessionStorage` lalu langsung dihapus setelah dibaca di `/status`.
6. **Hardening CSV Export, Backup Script, CSP & Error Boundary (`AUD-17`, `AUD-31`, `AUD-32`)**
   - `src/lib/export.ts` dan `scripts/backup-data.mjs` kini menetralkan pemicu formula (`=`, `+`, `-`, `@`, `\t`, `\r` termasuk spasi awal dan nama kolom).
   - `scripts/backup-data.mjs` memverifikasi `path.resolve(localDest).startsWith(resolvedRoot + sep)` sebelum menulis file storage.
   - `next.config.ts` menambahkan `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, dan menghapus `'unsafe-eval'` di produksi.
   - `src/app/error.tsx` dan `src/app/e/[slug]/error.tsx` menyembunyikan `error.message` mentah di produksi.

### Kelompok 2 — Perbaikan Bug Kode (`b31db20`)
1. **Focus Trap `Dialog` & `Sheet` (`AUD-01`)**
   - **Sebelum:** `useEffect(..., [open, onEscape])` mengulang trap dan memindahkan fokus ke tombol `X` tiap kali komponen parent re-render saat mengetik.
   - **Sesudah:** `onEscape` disimpan dalam `useRef` sehingga effect hanya berjalan saat `open` berubah.
2. **Validasi Sub-field Repeater & Batas `minRows` (`AUD-07`, `AUD-23`)**
   - **Sebelum:** Error sub-field repeater tidak pernah tampil/di-scroll, dan tombol Hapus mengizinkan penghapusan di bawah `minRows`.
   - **Sesudah:** `DynamicFormField` menerima `subFieldErrors`, memasang `id`/`htmlFor` yang sinkron dengan `validateForm()`, menampilkan pesan error per sub-field, serta membatasi penghapusan ke `rows.length > minRows`.
3. **Alur Waitlist Event Berbayar (`AUD-08`)**
   - **Sebelum:** Peserta waitlist tetap melihat rekening transfer + wajib upload bukti bayar (`*`), dan label bukti PNG tertulis "MENUNGGU VERIFIKASI".
   - **Sesudah:** Menampilkan panel informasi khusus **Mode Daftar Tunggu (Pembayaran Ditunda)** tanpa form rekening/upload, serta label bukti PNG menyesuaikan status `waitlisted`.
4. **Auto-Slug Event Builder, Opsi `draft`, Template WA & Edge Cases (`AUD-09`, `AUD-10`, `AUD-24`–`AUD-28`)**
   - Menambahkan state `slugTouched` agar pengetikan judul terus memperbarui slug hingga diubah manual.
   - Menambahkan `<option value="draft">` di `SettingsTab`.
   - Menghapus duplikasi `Rp ` di template WA default (`store.ts`, `event-builder.tsx`).
   - Melakukan clamp `safePage = Math.min(currentPage, totalPages)` dan mereset `selectedIds` saat filter berubah di halaman pendaftar.
   - Memperbaiki `EventBannerImage` (`failedSrc`), format `primaryAnswer` di `RegistrationTable`, `URL.revokeObjectURL` di `RandomTeamModal`, guard `canEdit`/`isSaving` di `/admin/settings`, serta error state + tombol Coba Lagi di `/admin/platform`.

### Kelompok 3 — Performa & Aksesibilitas (`0ec3520`)
1. **Dashboard Admin tanpa Download Full `registrations` (`AUD-11`)**
   - **Sebelum:** Memanggil `getAllRegistrations()` (mengunduh seluruh baris + JSONB jawaban) untuk menghitung KPI.
   - **Sesudah:** Menjumlahkan metrik langsung dari `events` yang sudah diagregasi server via `get_event_admin_stats`.
2. **Batch Bulk Update Status (`AUD-12`)**
   - **Sebelum:** `Promise.all(selectedIds.map(...))` mengeksekusi N query terpisah.
   - **Sesudah:** Menambahkan `bulkUpdateRegistrationStatus()` di `src/lib/store.ts` menggunakan satu query `.in('id', ids)`.
3. **Navigasi Admin & Aksesibilitas (`AUD-13`, `AUD-29`)**
   - Menambahkan pemilih organisasi di menu mobile, `ThemeToggle` di sidebar desktop, `aria-expanded` pada tombol menu mobile, dan memperbaiki highlight aktif pada `/admin/events/new`.
   - Menambahkan `aria-live="polite"` / `role="status"`/`role="alert"` pada Toast, `aria-label` pada seluruh tombol ikon & kontrol tabel pendaftar, guard double-submit pada `handleSubmit`, serta fallback saat nomor WhatsApp panitia kosong.

---

## 4. Temuan yang Belum Diperbaiki & Rekomendasi (Perlu Keputusan / Migrasi DB)

| ID | Ringkasan | Rekomendasi | Estimasi Usaha |
|---|---|---|---|
| **AUD-05 & AUD-06** | Bucket `form-attachments` publik, mengizinkan `image/svg+xml`, dan `INSERT` authenticated tidak ter-scope tenant. | Buat migrasi SQL baru: (1) pisahkan aset branding publik (`event-assets`) dari dokumen peserta (`form-attachments` privat + signed URL); (2) hapus `image/svg+xml` dari `allowed_mime_types`; (3) batasi `INSERT` authenticated ke anggota organisasi terkait. | Sedang (2–4 jam + migrasi Storage) |
| **AUD-18, AUD-19, AUD-20** | Hardening RLS & RPC DB (`REVOKE EXECUTE` pada `event_slots_used`/`org_member_count`/`is_event_finished`, larang `admin` ubah/hapus `owner`, kunci kolom `profiles.account_type`). | Buat 1 file migrasi SQL hardening baru, jalankan `pnpm db:schema`, uji dengan PGlite test, lalu jalankan di Supabase Production. | Kecil–Sedang (1–2 jam) |
| **AUD-21 & AUD-33** | Validasi server-side `p_payment_proof_path` & ukuran `p_answers` di `create_registration_atomic`; rollback counter rate limit saat `RAISE EXCEPTION`. | Tambahkan validasi panjang/prefix di migrasi SQL berikutnya; pertimbangkan return JSONB terstruktur untuk error bisnis agar counter rate limit tetap tercatat. | Sedang (2–3 jam) |
| **AUD-14** | `refreshPublicEvent` tidak menginvalidasi cache saat event dihapus / slug diubah. | Panggil `refreshPublicPages(slug)` sebelum penghapusan DB atau izinkan invalidasi bagi member org / super admin meskipun baris event sudah tidak ada. | Kecil (30 menit) |
| **AUD-17 (Enforcing)** | Mengubah `Content-Security-Policy-Report-Only` menjadi `Content-Security-Policy` (enforcing). | Pantau console browser / CSP report di staging selama beberapa hari untuk memastikan tidak ada aset legal yang terblokir, lalu ubah header menjadi enforcing. | Kecil (30 menit + uji staging) |
| **AUD-22** | Silent fallback ke Demo Mode di produksi jika env Supabase kosong. | Putuskan apakah deploy demo publik tetap dibutuhkan. Jika tidak, aktifkan guard `NEXT_PUBLIC_ENABLE_DEMO_MODE === 'true'` pada `NODE_ENV === 'production'`. | Kecil (30 menit) |
| **AUD-35 & AUD-36** | 7 dependency tak terpakai di `package.json`, 5 SVG boilerplate di `public/`, dan sinkronisasi `README.md`/`docs/BACKUP.md`. | Hapus dependency/file yang memang tidak direncanakan dipakai untuk memperkecil footprint `node_modules` & perbarui daftar migrasi di dokumentasi. | Kecil (30 menit) |

---

## 5. Saran Lanjutan
1. **Prioritas Migrasi Keamanan Berikutnya:** Jadwalkan migrasi SQL untuk **AUD-05, AUD-06, AUD-18, AUD-19, AUD-20** karena `form-attachments` saat ini bersifat publik dan mengizinkan `image/svg+xml`.
2. **Monitoring & Alerting:** Aktifkan pemantauan error (misalnya Sentry atau Vercel Log Drains) agar kegagalan pada `logger.error` terpantau tanpa perlu menampilkan pesan error internal ke pengguna.
3. **Audit Berkala Dependency:** Tambahkan langkah `pnpm audit --audit-level=high` pada GitHub Actions CI agar kerentanan baru pada dependency langsung terdeteksi sebelum rilis.
4. **Pengujian E2E:** Tambahkan test Playwright untuk alur kritis (daftar event berbayar + repeater + waitlist + verifikasi & kembalikan status Belum Bayar di admin) guna mendeteksi regresi UI seperti focus trap dialog lebih awal.
