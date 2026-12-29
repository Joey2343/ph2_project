# AGENTS.md — P2-SMART

คู่มือสำหรับ AI agent ที่ทำงานกับโปรเจกต์นี้ รวมวิธีรันเซิร์ฟเวอร์
และรายละเอียดการใช้งานของแต่ละประเภทผู้ใช้

---

## 0. ความปลอดภัย · สำรองข้อมูล · ย้อนกลับระบบ (21 ธ.ค. 2569)

คู่มือผู้ใช้ฉบับเต็ม: `docs/SECURITY_AND_BACKUP.md`

- **Middleware ความปลอดภัย** (`backend/lib/security.js` · ติดใน `server.js`)
  · Security headers + CSP เข้มงวด (`script-src 'self'`, `frame-ancestors 'none'`,
    `object-src 'none'`, `form-action 'self'`, `base-uri 'self'`)
    · อนุญาตเฉพาะ Google Fonts, OSM tiles (`*.tile.openstreetmap.org`), OSRM routing
      (`router.project-osrm.org`), `data:`/`blob:` สำหรับรูป/PDF/worker
    · `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`,
      `Permissions-Policy` (ปิดกล้อง/ไมค์ · เปิด geolocation ให้ตัวเอง), HSTS เมื่อ HTTPS,
      `Cross-Origin-Opener-Policy: same-origin`, ปิด `X-Powered-By`
  · **Same-Origin Guard**: `POST/PUT/PATCH/DELETE` ที่มี Origin/Referer ต่างเว็บ → 403
    (ไม่มี Origin/Referer เช่น curl/เทสต์ ผ่านได้)
  · **Login Rate Limit**: ผิดติดกัน 8 ครั้งต่อ IP+ชื่อผู้ใช้ใน 10 นาที → 429 + `Retry-After`
    (สำเร็จแล้วล้างจำนวน · ปรับ `P2_LOGIN_MAX_FAILS` / `P2_LOGIN_WINDOW_MS`)
  · **Register Rate Limit**: 30 ครั้ง / 15 นาที / IP (`P2_REGISTER_MAX`)
  · **Cookie `sid`**: `httpOnly`, `sameSite: 'lax'`, `secure` อัตโนมัติเมื่อไม่ได้อยู่ localhost
    (`P2_COOKIE_SECURE=1/0` บังคับได้) · เปลี่ยนรหัสผ่านล้าง session เครื่องอื่นทั้งหมด
  · **`/uploads`**: ไฟล์ `.html/.svg/.js/.php` ฯลฯ ถูกส่งเป็น `application/octet-stream` +
    `Content-Disposition: attachment` + `nosniff`; PDF/TXT เปิด inline ได้
  · `app.set('trust proxy', 'loopback')` เพื่อให้ rate limit อ่าน IP จาก Apache proxy ถูกต้อง
  · **CSP ฝั่ง HTML** (`frontend/index.html`, `frontend/sign-editor.html`): มี
    `<meta http-equiv="Content-Security-Policy">` + `<meta name="referrer">` ด้วย
    เพราะ production ให้ nginx เสิร์ฟไฟล์ static เอง (ไม่ผ่าน Apache `.htaccess`) — ถ้าไม่มี meta
    หน้าเว็บจะไม่ได้รับ CSP เลย · (API `/api/*` ผ่าน Apache จึงได้ header จาก `.htaccess` + Express)
  · ป๊อปอัปพิมพ์ (`DocumentsCertA4Modal.vue`, `documents-form.js`) เลิกใช้ inline `onclick/onload`
    (ถูก CSP บล็อก) → ใช้ `addEventListener` · `SchoolsPage.vue` เปลี่ยนรูปความเสียหายในป๊อปอัป
    เป็น `<a target="_blank" rel="noopener noreferrer">` แทน inline `onclick`
  · เทสต์: `backend/scripts/test-security-hardening.js` (ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [77]
- **สคริปต์สำรอง/ย้อนกลับ/ตรวจสอบ** (อยู่ที่ `scripts/` รากโปรเจกต์)
  · `scripts/backup.sh` — สำรอง `db.sql.gz` + `uploads.tar.gz` + `public_html.tar.gz` +
    `backend.env` (600) + `code-<sha>.tar.gz` + `meta.env` + `SHA256SUMS`; เก็บที่
    `$HOME/p2-backups` (700) · เก็บ 14 วัน (`P2_BACKUP_KEEP_DAYS`) · `--no-db` / `--no-prune`
    · offsite hook `P2_BACKUP_OFFSITE_CMD` (มี `$P2_BACKUP_DIR`)
  · `scripts/rollback.sh` — `--list` / `--snapshot <ชื่อ>` / `--latest` / `--all` (ค่าเริ่มต้น) /
    `--data-only` / `--code-only` / `--with-env` / `--skip-safety-backup` / `--yes`
    · สำรองสถานะปัจจุบันเป็น `pre-rollback` ก่อนย้อนกลับเสมอ
    · `--all` ใช้ `prev_commit` จาก `meta.env` เป็น commit เป้าหมาย
    · rollback โค้ดเป็นแค่บนเซิร์ฟเวอร์ — ถ้าต้องการถาวรให้ `git revert` แล้ว push `main`
  · `scripts/security-check.sh` — ตรวจ git สะอาด/HEAD=origin-main, `.env` สิทธิ์ 600,
    `public_html` ตรง manifest SHA256, ไฟล์แปลกปลอม/php/debug, `index.html` ไม่มี script นอก,
    `.htaccess` ไม่มี redirect นอก + มี CSP block, uploads ไม่มีไฟล์อันตราย, cron/authorized_keys
    (แจ้งเตือน), `--url <url>` ตรวจ headers จริง
    · ไฟล์อันตรายใน uploads และ `php_value/php_flag` ใน `.htaccess` เป็น **คำเตือน** (ไม่ทำให้ deploy ล้ม
      เพราะระบบบังคับดาวน์โหลดไฟล์ uploads อยู่แล้ว) — ส่วน `<script`/`auto_prepend_file` ยังเป็น fail
  · `scripts/incident-scan.sh` — **ตรวจเหตุฉุกเฉิน** แบบอ่านอย่างเดียว (exit 1 เมื่อพบผิดปกติ):
    git/.env (`NODE_OPTIONS`/`LD_PRELOAD`)/`public_html`/uploads/`scripts/`, pm2 (`ph2-api` ต้องชี้
    `backend/server.js`), process ต้องสงสัย (`/tmp`, `curl|sh`, `node -e` ฯลฯ), พอร์ต/connection ของ Node,
    `/proc/<pid>/environ`, crontab, startup shell, `~/.ssh/authorized_keys`, `~/.ssh/rc`, `~/.pm2/dump.pm2`,
    และฐานข้อมูลผ่าน `backend/scripts/incident-db-check.js` (admin + admin ที่สร้างใน 7 วัน, sessions,
    `SHOW TRIGGERS`, `SHOW EVENTS`) · `--skip-db` / `--skip-runtime` ได้
- **🚨 ตรวจเหตุฉุกเฉิน — รายละเอียดเพิ่มเติม (21 ธ.ค. 2569)**
  · **🚨 ตรวจเหตุฉุกเฉิน** (`#sec-incident-scan`) → `POST /maintenance/incident-scan` (admin เท่านั้น + lock)
    → รัน `scripts/incident-scan.sh` · บันทึกผลที่ `$BACKUP_ROOT/last-incident-scan.txt` (600)
    · ถ้าไม่ผ่าน (และไม่ใช่ dry-run/ไม่พบสคริปต์) → `telegram.notifyIncidentScan(result)`
    (`notifyAdmins` + `incidentScanAlertText` — เคารพ `TELEGRAM_DISABLED=1`) แจ้ง admin ทุกคนที่ตั้ง Telegram
    · `GET /maintenance/status` คืน `scripts.incidentScan` + `incidentReport` (ผลล่าสุด ไม่เกิน 30KB)
    · หน้าเว็บแสดง `<details>` ผลการตรวจเหตุฉุกเฉินล่าสุด
  · เทสต์: `backend/scripts/test-maintenance-api.js` (dry-run + telegram disabled)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [82] + `verify-vue-pages` ตรวจปุ่ม `sec-incident-scan`
- **ป้องกันการแก้สคริปต์โดยไม่ใช่ admin (21 ธ.ค. 2569)**
  · `.github/CODEOWNERS` — มีอยู่แล้ว (`* @Joey2343 @dan2k`) + ระบุเส้นทางสำคัญ (`scripts/`, `backend/`, `frontend/`, `.github/`, `docker/`, `docker-compose.yml`)
  · `.github/workflows/deploy.yml` job `cd-deploy` ใช้ `environment: production`
    → ต้องไปตั้ง Required reviewer = admin ที่ GitHub → Settings → Environments → production
    (ไฟล์ใน repo ตั้ง protection เองไม่ได้) · เปิด "Require review from Code Owners" ใน Rulesets ด้วย

- **`scripts/deploy-remote.sh`**
  · รายงาน deploy ย้ายไป `$BACKUP_ROOT/deploy-report.txt` (600) — ห้ามเขียนใน `public_html`
    · ลบไฟล์ `p2deploy-report.txt`/`p2*.txt` เก่าใน web root
  · **ลบการค้นหารหัสฐานข้อมูลจาก `wp-config.php`/`.my.cnf`/history/เว็บอื่น** — ถ้า `.env`
    หายจะคืนจาก `$BACKUP_ROOT/latest/backend.env` หรือใช้ GitHub Secret `PROD_DATABASE_URL`
    ไม่มี → หยุด deploy
  · **`chmod 600 backend/.env` ทุกครั้ง** (แม้ไฟล์เดิมจะถูกสร้างไว้สิทธิ์ 644 — เคยทำให้
    `security-check` หลัง deploy ล้มเหลวเพราะ `.env` สิทธิ์ 644)
  · เรียก `scripts/backup.sh --label pre-deploy` ก่อน `node db.js --init` (ล้มเหลว = หยุด deploy)
  · หลัง `npm run build` สร้าง `$BACKUP_ROOT/deploy-manifest.sha256`
  · ซิงค์ `frontend/dist` → `public_html` แบบ exact (rsync `--delete` หรือ Node prune;
    ยกเว้น `.htaccess`, `.well-known`)
  · `.htaccess` มีบล็อก `# >>> P2-SMART security headers >>>` (CSP/headers/HSTS) อยู่ในบล็อก
    cache markers เดิม (ลบ/ใส่ใหม่ได้ idempotent)
  · หลัง deploy รัน `security-check.sh --url http://127.0.0.1:3000` แล้วเก็บผลไว้ที่
    `$BACKUP_ROOT/last-security-check.txt` + ต่อท้ายใน `deploy-report.txt` (advisory)
    · ถ้าพบคำเตือน/ปัญหา **ไม่หยุด deploy** (ระบบใหม่ทำงานต่อ) — ให้ admin เปิดดูในแท็บ
      "🛡️ ความปลอดภัย & สำรองข้อมูล" หรือดูรายงาน deploy
- **`.github/workflows/deploy.yml`**: ก่อนอัปเดตโค้ด บันทึก `git rev-parse HEAD` เดิม
  ลง `$HOME/p2-backups/.prev-deploy-sha` (ให้ backup เก็บโค้ดเวอร์ชันก่อน deploy);
  ตอน clone ใหม่ลบไฟล์นี้ออก
  · ใช้ `git fetch origin main` → `git reset --hard FETCH_HEAD` → `git update-ref refs/remotes/origin/main FETCH_HEAD`
    (แทน `git pull origin main` เดิม) เพื่อให้ HEAD ตรงกับ origin/main เป๊ะ ๆ และกันโค้ด/
    commit ที่ถูกแก้ค้างบนเซิร์ฟเวอร์
- **ข้อห้าม**: ห้ามใส่รายงาน/ไฟล์ debug ลง `public_html` · ห้าม hardcode รหัสผ่านจริงใน repo
  (รหัส admin ในเอกสาร/เทสต์เดิมให้เปลี่ยนบน production) · หลังเปลี่ยนรหัสผ่านให้ล้าง
  `sessions` เก่าด้วย `DELETE FROM sessions;`

---

## 1. โปรเจกต์นี้คืออะไร

ระบบศูนย์กลางการบริหารจัดการ **สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 (สพป.แพร่ เขต 2)**

| | |
|---|---|
| Frontend | Vue 3 + Vite (JavaScript ไม่มี TypeScript) + Pinia |
| Backend | Node.js + Express + CommonJS |
| ฐานข้อมูล | MariaDB 11.4 ตัวเดียว (ตรงกับเซิร์ฟเวอร์จริง) |
| Router | `createWebHashHistory()` → เส้นทางเป็น `#/documents` |
| พอร์ต | backend 3000 · frontend dev 5173 · MariaDB 3308 |

**สถานะการย้าย:** ทุกหน้าเป็น Vue SFC แล้ว (14 เมนู, `vue 14 · legacy 0`)
เหลือโมดุลเดิมแค่ `frontend/src/views/DocumentsView.js` (684 บรรทัด) สำหรับ 2 ฟอร์มที่สร้าง PDF

---

## 2. กติกาที่ห้ามละเมิด

### 2.1 CSS และข้อความภาษาไทย

- `frontend/src/styles/theme.css` **ห้ามแก้** — `verify:build` เทียบ SHA256 กับ
  `docs/legacy/source-v1/css/style.css` ถ้าต่างกันเทสต์จะ fail
- ข้อความไทยใน UI ต้องตรงต้นฉบับทุกตัวอักษร ห้ามย่อ ห้ามเปลี่ยนคำ

### 2.2 กฎเฉพาะ Vue

- `<script setup>` **export ค่าคงที่ข้าม component ไม่ได้** → ต้องแยกไปไฟล์กลาง (`src/lib/`)
- `<template>` **เข้าถึง `window` ไม่ได้** → ต้องห่อเป็นฟังก์ชันใน `<script setup>` ก่อน
  ```js
  // ✗ ผิด — ReferenceError ตอนคลิก
  @click="window.__P2_GO__(m.key)"
  // ✓ ถูก
  function goTo(key) { window.__P2_GO__(key); }
  ```
- `<template>` **ไม่มีตัวแปร `e`** — ต้องใช้ `$event`
  ```js
  // ✗ ผิด — TypeError: Cannot read properties of undefined (reading 'target')
  @change="pickFile(e, r.key)"
  // ✓ ถูก
  @change="pickFile($event, r.key)"
  ```
  > ใช้ `(e) => …` ใน template ได้ (เป็น arrow function ใน expression)
  > แต่การเรียกฟังก์ชันที่ส่ง event ต้องเป็น `$event` — เคยพลาดตอนเพิ่มการตรวจขนาดไฟล์
  > แนบหนังสือราชการ (ไฟล์ไม่ถูกบันทึก และตัวปั้มตราเปิดไม่ได้) · `verify:pages` จับได้
- รูปจาก `frontend/public/` (`logo.png`, `/form/krut.png`, `/fonts/*`) ต้องเป็น **runtime URL**
  - ไฟล์พวกนี้อยู่ใน `publicDir` ของ Vite จึงถูก copy ไปที่ `dist/` **โดยไม่ตัดชื่อ**
    URL เดิมจึงใช้ได้ทั้งตอน dev และ production โดยไม่ต้อง import
  - ⚠️ **ห้ามเปลี่ยนเป็น `import`** เพราะจะกลายเป็น asset ที่มี hash ในชื่อ แล้ว
    `theme.css` (ซึ่งอ้าง `/fonts/...` และ**ห้ามแก้**) จะหาไฟล์ไม่เจอ
  ```vue
  ✗ <img src="logo.png" />        <!-- Vite จะหาไฟล์ตอน build แล้ว fail -->
  ✓ <img :src="'logo.png'" />    <!-- ผูกเป็น runtime -->
  ```
- `setInterval` ใน `onMounted` ต้อง `clearInterval` ใน `onBeforeUnmount`
- **นับ element ของ component ตัวเองตอน unmount ไม่ได้** เพราะ Vue เรียก
  `onBeforeUnmount()` **ก่อน** ถอด element ออกจาก DOM
  ```js
  // ✗ ผิด — ปิด modal แล้วเลื่อนหน้าไม่ได้ (เจอจริงบนหน้าแรก admin)
  // นับเจอตัวเอง 1 ตัวตอนปิด → คิดว่ายังมี modal ค้าง → overflow='hidden' ค้างตลอด
  onBeforeUnmount(() => {
    const stillOpen = document.querySelectorAll('[data-app-modal]').length > 0;
    document.body.style.overflow = stillOpen ? 'hidden' : '';
  });

  // ✓ ถูก — ตัดตัวเองออกจากการนับเสมอ
  const root = ref(null);
  onBeforeUnmount(() => {
    const others = [...document.querySelectorAll('[data-app-modal]')]
      .filter((el) => el !== root.value);
    document.body.style.overflow = others.length > 0 ? 'hidden' : '';
  });
  ```
  > อาการ: ผู้ใช้เปิด-ปิด dialog ใดๆ แล้วเลื่อนหน้าไม่ได้อีก จนกว่าจะรีเฟรช
  > กันไว้แล้วที่ `verify-vue-pages.mjs` → "เปิด-ปิด dialog แล้วยังเลื่อนหน้าได้"
  > ถ้าจะปิด modal ฝั่ง legacy ให้เรียก `UI.closeTopModal()` อย่างเดียว
  > (มันล้าง `#modal-root` และปลดล็อก body ให้พร้อมกัน — ล้าง `innerHTML` เองจะค้าง)
- `AppModal` ต้องมี **prop `footer`** ถึงจะแสดง slot `#footer` (ไม่งั้นปุ่มหายเงียบ ๆ)
- component ที่ import เป็น default ให้เขียน `import X from './X.vue'` — อย่าใช้ `{ X }`
  (ตรวจด้วย: ไฟล์นั้นมี `export` ใน SFC ไหม)

### 2.3 ต้องตรวจหลังแก้โค้ด

```bash
# 1) syntax ของไฟล์ JS (เร็ว)
node --check frontend/src/path/to/file.js

# ถ้าขึ้น "Unexpected end of input" → หาบรรทัดที่วงเล็บไม่ครบ
node frontend/scripts/check-braces.mjs frontend/src/path/to/file.js

# 2) syntax ของไฟล์ Vue — ใช้ compiler ตรง ๆ (เร็วกว่า build)
node -e "const {parse}=require('./frontend/node_modules/@vue/compiler-sfc');
const fs=require('fs');const f='frontend/src/.../X.vue';
const r=parse(fs.readFileSync(f,'utf8'),{filename:f});
(r.errors||[]).forEach(e=>console.log(e.message));
console.log('errors='+(r.errors||[]).length,
  r.descriptor.scriptSetup?'scriptSetup ok':'NO scriptSetup');"
```

> เคยเสียเวลาเพราะไฟล์ Vue ขาด `<script setup>` เปิด → build พังด้วย `Invalid end tag`
> เทสต์ข้อ 2 จับได้ใน 2 วินาที (`descriptor.scriptSetup` จะเป็น `undefined` ถ้าไม่มี `<script setup>`)

### 2.3.1 ห้าม `return` ออกจากลูป (บั๊กที่ทำให้หน้าเว็บค้าง)

`return` ในลูปจะออกจาก **ฟังก์ชันที่อยู่รอบลูปทั้งกลับ** ไม่ใช่ออกจากลูป
ถ้าฟังก์ชันนั้นคือ route handler ของ Express บรรทัด `res.json(...)` ที่อยู่ถัดไป
จะไม่เคยถูกเรียก → **เบราว์เซอร์รอจน timeout ผู้ใช้ไม่เห็นข้อความสำเร็จ**
แถวที่เหลือในลูป (เช่น insert คนที่ 2, 3) ก็ไม่ถูกทำด้วย

```js
// ✗ ผิด — บันทึกแค่คนเดียว แล้ว request ค้างถึงหมดอายุ
for (const s of clerks) { return await insertRecip.run(docId, s) };

// ✓ ถูก
for (const s of clerks) { await insertRecip.run(docId, s) };
```

> เคยมี 6 จุดใน `routes/admin.js` ที่พังพร้อมกัน อาการคือ
> "ส่งหนังสือแล้วไม่ปรากฏ" — ข้อมูลบันทึกสำเร็จ แต่หน้าเว็บค้าง ไม่มี toast

**ถ้าตั้งใจออกจากลูปจริง** (เช่น "ค้นหารายการแรกที่เจอแล้วเลิก") ให้เขียน
`// loop-exit` ไว้ท้ายบรรทัดนั้น แล้วเครื่องมือจะข้าม

```bash
cd backend && npm run check:returns   # ตรวจทั้ง backend และ frontend/src
```

รันอยู่ใน `npm run verify` อยู่แล้ว (ข้อ "ตรวจ return ที่หลุดออกจากลูป")

### 2.4 encoding

ไฟล์ทั้งหมดเป็น UTF-8 ห้ามมีอักขระ U+FFFD (`�`)
เขียนไฟล์ไทยยาว ๆ ผ่าน PowerShell `Out-File` แล้วอักขระจะเพี้ยน
**เช็กก่อนจบทุกครั้ง:**

```bash
node -e "const fs=require('fs');
fs.readdirSync('frontend/src',{recursive:true}).filter(f=>/\.(js|vue)\$/.test(f))
 .forEach(f=>{const n=(fs.readFileSync('frontend/src/'+f,'utf8').match(/�/g)||[]).length;
 if(n)console.log('BAD',f,n);});"
```

---

### 2.5 ห้ามให้ชุดทดสอบส่ง Telegram จริง

**อาการที่เคยเกิด (25 ต.ค. 2569)** — ผู้ใช้ได้รับข้อความ Telegram
"🟢✅ เรื่อง: การขออนุญาตลา / การขออนุญาตไปราชการ ได้รับการอนุมัติแล้ว
· ผู้พิจารณา: ผู้ดูแลระบบ" **อยู่ตลอด** ทั้งที่ในระบบไม่มีรายการนั้นแล้ว

**สาเหตุ** — `npm run verify` เดิมยิงคำขออนุมัติเข้าที่ **เซิร์ฟเวอร์ dev (พอร์ต 3000)**
ซึ่งต่อฐาน `admin_ph2` ที่มี `telegram_token` / `telegram_chat_id` **จริงของผู้ใช้**

- `test-leave-chain.js` / `test-travel-chain.js` เลือก "เจ้าหน้าที่ สพป. คนที่ 2"
  (ในฐาน dev คือบัญชีจริง) เป็นผู้ขอ → ยื่นคำขอในชื่อเขา → `admin` กดอนุมัติ
- ทุกครั้งที่อนุมัติ `telegram.notifyRequest()` ส่งข้อความจริงออกไป
- เทสต์ **ลบรายการที่สร้างทิ้งตอนจบ** → ผู้ใช้เห็นข้อความอนุมัติของ "รายการที่ไม่มีอยู่"

**กันไว้แล้ว 3 ชั้น — ห้ามถอดออก**

| ชั้น | ไฟล์ | ทำอะไร |
|---|---|---|
| 1 | `backend/lib/telegram.js` | `TELEGRAM_DISABLED=1` → `sendTelegram()` คืน `false` ทันที ไม่ยิง `fetch` เลย |
| 2 | `backend/scripts/verify.js` | เปิด **เซิร์ฟเวอร์ทดสอบของตัวเอง** (พอร์ตสุ่ม 3311–3499 — ไม่ทับ 3308 ของ MariaDB) ด้วย `TELEGRAM_DISABLED=1` แล้วชี้ `TEST_BASE_URL` มาที่นั่น (ไม่ใช้พอร์ต 3000 ของ dev) |
| 3 | `backend/scripts/test-telegram-guard.js` | เทสต์ว่ากลไกทั้ง 2 ชั้นยังอยู่ (อยู่ใน `npm run verify`) |

> `test-telegram-delegate.js` แทน `fetch` ด้วยตัวจับการเรียกเอง (ไม่ส่งจริง)
> จึง `delete process.env.TELEGRAM_DISABLED` ได้ — เป็นข้อยกเว้นเดียว

**กติกา**

- สคริปต์เทสต์ที่ **กดอนุมัติ** (`test-leave-chain` · `test-travel-chain` · `test-leave-flow`)
  ต้องรันผ่าน `npm run verify` เท่านั้น (จะได้เซิร์ฟเวอร์ที่ปิด Telegram)
  **ห้าม**รันตรง ๆ กับเซิร์ฟเวอร์ที่ต่อฐานซึ่งมีค่า Telegram จริง
- ถ้าเพิ่มเทสต์ใหม่ที่อนุมัติ/ไม่อนุมัติ ให้เลือกผู้ขอที่ **ไม่มี** `telegram_token`
  ก่อนเสมอ (ดู `ORDER BY (COALESCE(telegram_token,'')='' ...) DESC` ในเทสต์เดิม)
- ถ้าเจอข้อความแปลกจากระบบจริง ให้เช็ก `pm2 logs ph2-api` และดูว่ามีคำขอ
  `PUT /api/leaves/:id/approve` / `PUT /api/travel/:id/approve` จริงหรือไม่
  (ระบบ **ไม่มี** คิว/ตัวตั้งเวลา/retry — ส่งเฉพาะตอนมีคนกดอนุมัติเท่านั้น)

---

## 3. เริ่มเซิร์ฟเวอร์

### 3.1 ติดตั้งครั้งแรก

```bash
cd backend  && npm install
cd ../frontend && npm install
```

> `.npmrc` มีทั้งที่รากโปรเจกต์ **และ** ใน `backend/` + `frontend/`
> npm อ่าน `.npmrc` จากโฟลเดอร์ที่มี `package.json` เท่านั้น ไม่ได้ไล่ขึ้นไปข้างบน
> ไฟล์นี้บังคับ `registry.npmjs.org` เพราะ registry ภายในองค์กรแคช tarball ของ
> `mysql2` และ `leaflet.markercluster` ไม่ครบ (404)

### 3.2 ทางเลือก A — MariaDB ผ่าน Docker (แนะนำ)

```bash
# เทอร์มินัล 1
docker compose up -d             # MariaDB 11.4 ที่พอร์ต 3308
cp backend/.env.example backend/.env   # แก้ค่าให้ชี้ฐาน
cd backend && npm start          # http://localhost:3000
# เทอร์มินัล 2
cd frontend && npm run dev       # http://localhost:5173
```

> ระบบใช้ MariaDB อย่างเดียว ไม่มี SQLite หรือ MySQL แยกอีกแล้ว
> ไม่ตั้ง `DATABASE_URL` = ระบบจะไม่ยอมเริ่มทำงาน

### 3.3 จัดการ container

```bash
docker compose ps                         # ดูสถานะ
docker compose logs -f mariadb            # ดู log
docker compose down                       # หยุด (เก็บข้อมูลไว้)
docker compose down -v                    # หยุด + ลบข้อมูลทั้งหมด
```

**ทำไมต้องเป็น 3308** — กันชนกับ MySQL/MariaDB ที่อาจมีอยู่แล้วในเครื่อง
ถ้าจะใช้ 3306 ให้แก้ทั้ง `docker-compose.yml` (ports) และ `DATABASE_URL` ให้ตรงกัน

> ⚠️ **ชื่อฐานข้อมูลมาจาก 2 ที่** — `backend/db/config.js` อ่าน `DB_NAME` ก่อน
> path ใน `DATABASE_URL` ดังนั้น**ถ้าเคยแตะ `DB_NAME` ต้องแก้ให้ตรงกันด้วย**
> ถ้าไม่ได้ใช้แยกตัวแปร ให้ลบบรรทัด `DB_NAME` ทิ้ง จะได้ไม่ต้องคอยแก้สองที่ให้ตรงกัน

> ⚠️ **`MARIADB_DATABASE` มีผลตอน datadir ว่างเท่านั้น** (docker-entrypoint รันครั้งแรก)
> ถ้าเปลี่ยนชื่อฐานบน volume เดิม ระบบจะไม่สร้างฐานใหม่ และไม่ rename ฐานเดิม
> ต้อง `docker compose down -v` แล้ว `up -d` ใหม่ (หรือสร้างฐานด้วย SQL เอง)

### 3.3.1 phpMyAdmin (ดูฐานข้อมูลแบบเว็บ)

`docker compose up -d` จะเปิด phpMyAdmin พร้อม MariaDB โดยอัตโนมัติ

| | |
|---|---|
| URL | **http://localhost:8080** |
| ผู้ใช้ | `admin_ph2` |
| รหัสผ่าน | `admin_ph2pass` |
| เห็นฐาน | `admin_ph2` (จริง) และ `admin_ph2_test` (ทดสอบ) |

```bash
docker compose stop phpmyadmin     # ปิด phpMyAdmin (MariaDB ยังทำงาน)
docker compose start phpmyadmin    # เปิดอีกครั้ง
docker compose logs -f phpmyadmin  # ดู log
```

> 🔒 **ผูกพอร์ตไว้ที่ `127.0.0.1` เท่านั้น** จึงเข้าได้จากเครื่องนี้เครื่องเดียว
> คนอื่นใน LAN เข้าไม่ได้ ถ้าต้องการเข้าจากเครื่องอื่น (เช่นทดสอบบนมือถือ)
> ให้แก้ `docker-compose.yml` บรรทัด ports เป็น `'8080:80'` แล้ว `docker compose up -d`
> **อย่าทำบนเครื่องที่ใช้งานจริง** เพราะจะเปิดหน้า admin ฐานข้อมูลออกเครือข่าย

จุดที่ตั้งค่าไว้และต้องระวัง:

| ค่า | ทำไม |
|---|---|
| `PMA_HOST: mariadb` | ต้องเป็น **ชื่อ service** ไม่ใช่ `127.0.0.1` — ถ้าใส่ IP จะไปหาฐานที่ตัวเองแล้วไม่เจอ |
| `PMA_DATABASES` | จำกัดให้เห็นแค่ 2 ฐาน ไม่เห็น `mysql`, `information_schema` |
| `image: phpmyadmin:5.2.1-apache` | **ตรึงเวอร์ชัน** ไม่ใช้ `latest` — ถ้าดึงเวอร์ชันใหม่แล้วเข้ากับ MariaDB 11.4 ไม่ได้ ระบบ dev/test จะพัง |
| `condition: service_healthy` | รอ MariaDB ผ่าน healthcheck ก่อน ไม่งั้นขึ้น `connection refused` |
| `.phpmyadmin/` ใน `.gitignore` | phpMyAdmin เขียนไฟล์ config ตัวเองตอนรัน |

> 💡 ฐานนี้ใช้ `collation=utf8mb4_bin` ถ้า phpMyAdmin แสดงลำดับชื่อผิด
> ให้เช็คว่า `PMA_HOST` ชี้ถูก container (ดูรายการฐานด้านซ้าย)

### 3.4 ฐานทดสอบ

ตัวทดสอบ (`npm run verify`) เขียนและลบข้อมูลจริง เช่น POST /api/time/check
จึง**ต้องชี้ฐานที่ลงท้าย `_test` เสมอ** โค้ดจะปฏิเสธทำงานถ้าชื่อไม่ตรง

```bash
# docker/mariadb-init/ สร้างฐานนี้ให้อัตโนมัติตอน container เริ่ม
SMOKE_DATABASE_URL=mysql://admin_ph2:admin_ph2pass@127.0.0.1:3308/admin_ph2_test
```

> เคยมีบั๊กร้ายแรง: เดิม `test/smoke.js` ลบ record ลงเวลาของ "วันนี้" ทิ้ง
> โดยไม่ตรวจว่าเป็น record ที่ตัวทดสอบสร้างเอง → ข้อมูลจริงหาย
> ตอนนี้จับ `id` ที่ POST สร้างแล้วลบเฉพาะตัวนั้น

> เวอร์ชันใน `docker-compose.yml` คือ `mariadb:11.4` ซึ่งตรงกับเซิร์ฟเวอร์จริง (11.4 LTS)
> MariaDB **ไม่มี `RENAME DATABASE`** ถ้าเปลี่ยนชื่อฐานบนเซิร์ฟเวอร์ด้วยการย้ายตาราง
> grant ในตาราง `mysql.db` จะ**ไม่ย้ายตาม** ต้อง `GRANT` ใหม่เอง

### 3.5 โหลดข้อมูลโรงเรียนจริง

```bash
cd backend && npm run db:import-schools
```

`seed()` สร้างโรงเรียนตัวอย่างแค่ 9 แห่ง ข้อมูลจริงทั้งหมดอยู่ใน
`backend/pikud/Definition.csv` (อยู่ใน git แล้ว) สคริปต์นี้อ่านไฟล์นั้นเข้าฐาน

**ข้อมูลตัวอย่างสร้างเฉพาะเมื่อสั่ง `npm run seed` (`node db.js --seed`) เท่านั้น**

| คำสั่ง / เส้นทาง | สร้างข้อมูลตัวอย่างไหม |
|---|---|
| `npm run seed` (`node db.js --seed`) | **สร้าง** (หรือตั้ง `SEED_SAMPLE=1`) |
| `node db.js --init` (deploy รันทุกครั้ง) | ไม่สร้าง |
| บูตเซิร์ฟเวอร์ (`bootstrap()` ใน `server.js`) | ไม่สร้าง |

> ⚠️ **ทำไมต้องแยก** — เดิม seed() สร้างตัวอย่างเมื่อ "ตารางว่าง"
> ถ้าแอดมินลบรายการจองทิ้ง deploy รอบถัดไปจะสร้างกลับมาให้ **พร้อมวันที่ใหม่**
> ผู้ใช้เห็นเป็น "รายการจองที่ไม่มีใครสร้าง" โผล่ในหน้าจอง (เจอจริง 25 ต.ค. 2569)
> ข้อมูลที่จำเป็นจริง (settings · admin · office_sections) ยังสร้างทุกครั้งเหมือนเดิม

ฐานที่ `--init` + `--seed` สร้างมี **25 ตาราง · 39 แถว**
ชื่อฐานและ user: `admin_ph2` / `admin_ph2` / รหัส `admin_ph2pass`

> **สร้างเสมอ** (จำเป็นต่อการใช้งาน): settings 9 ค่า · admin 1 · office_sections 5 ข้อ (หน้าสาธารณะ)
>
> **เฉพาะ `--seed`**: โรงเรียนตัวอย่าง 9 · ยาน 3 · ห้องประชุม 3 · งบปี 4 · งานวิชาการ 3
> · รายการจองยานพาหนะ 1 · รายการจองห้องประชุม 1
>
> อีก 15 ตารางเป็นตาราง transaction จะว่างจนกว่าจะมีการใช้งาน
> หลังรัน `db:import-schools` จะมีโรงเรียนจริง **104 แห่ง** รวมเป็น **134 แถว**
> (ไม่นับ `sessions` / `time_records` ที่เป็นข้อมูลตอนใช้งานจริง)

> ⚠️ **วันที่ของรายการจองต้องเป็น ค.ศ. (YYYY-MM-DD) ไม่ใช่ พ.ศ.**
> `applyYearFilter()` แปลงปี พ.ศ. → ช่วง ค.ศ. ก่อนเทียบกับคอลัมน์วันที่
> ถ้าใส่ปี พ.ศ. รายการจะถูกกรองทิ้ง หน้าจองจะดูว่างเปล่า

> ⚠️ **เปลี่ยนรหัสผ่าน/ชื่อฐานใน compose แล้วต้องล้าง volume ด้วย**
> `MARIADB_PASSWORD` / `MARIADB_DATABASE` มีผลตอน datadir ว่างเท่านั้น
> ถ้าเปลี่ยนบน volume เดิม ระบบจะไม่สร้างฐานใหม่และไม่ rename ฐานเดิม
> ```bash
> docker compose down -v && docker compose up -d
> ```
> ไม่งั้นจะเจอ `ER_ACCESS_DENIED_ERROR` ทั้งที่ compose อ่านค่าใหม่แล้ว
>
> **สำรองก่อนล้างเสมอ**
> ```bash
> docker exec ph2-mariadb mariadb-dump -uadmin_ph2 -padmin_ph2pass admin_ph2 > backup.sql
> ```

### 3.6 โหมด dev ของ backend

```bash
cd backend && npm run dev     # node --watch เปิดใหม่เองเมื่อไฟล์เปลี่ยน
```

### 3.7 โหมด production

```bash
cd frontend && npm run build   # ผลลัพธ์ที่ frontend/dist
cd backend  && npm start       # Express เสิร์ฟเองที่ http://localhost:3000
```

ถ้ายังไม่ได้ build ระบบจะขึ้นข้อความแนะนำให้ใช้ dev server แทน

**บนเซิร์ฟเวอร์จริง ไฟล์ static ไม่ได้เสิร์ฟโดย Express แต่โดย Apache จาก `public_html`**
(ดู `.github/workflows/deploy.yml` ขั้น 8) ดังนั้น:

- `Cache-Control` ที่ `server.js` ตั้งไว้ (บรรทัด `setHeaders` / SPA fallback)
  **ไม่มีผลกับ production** — ต้องตั้งใน `.htaccess` ที่ `public_html`
- deploy จะจัดการบล็อก `# >>> P2-SMART cache headers >>>` ใน `.htaccess` ให้เอง
  (ลบของเก่าแล้วใส่ใหม่ → ไม่ซ้ำ และไม่ทับ directive อื่นของ DirectAdmin)
  - `index.html` → `no-cache` (ชื่อไฟล์คงที่แต่เนื้อหาเปลี่ยนทุก deploy)
  - ไฟล์ที่มี hash ในชื่อ (`*-AbCd1234.js`) → `max-age=31536000, immutable`
- ถ้า Apache ตั้ง `AllowOverride` ไม่ให้ใช้ `Header` ทั้งเว็บจะเป็น 500
  → ขั้น 8.2 ตรวจและ **คืน `.htaccess` เดิมให้อัตโนมัติ** พร้อมทำให้ deploy แดง
  (ถ้าเจอกรณีนี้ ต้องขอผู้ดูแลเซิร์ฟเวอร์เปิด `AllowOverride FileInfo`)

#### 3.7.1 Watchdog — ตรวจสุขภาพ production อัตโนมัติ

`.github/workflows/watchdog.yml` ทำงาน 2 ทาง: **ทุก 15 นาที** (`schedule`) และกดเองได้
(`workflow_dispatch` → แท็บ Actions → Run workflow)

```
ยิง GET https://p2-smart.phrae2.go.th/api/office
  ├─ 200 → จบ (ไม่มีอะไรเกิดขึ้น)
  └─ ไม่ใช่ 200 ติดกัน 4 ครั้ง (~45 วินาที)
        → SSH: pm2 reload ph2-api (หรือ pm2 start ถ้า pm2 ไม่รู้จัก)
        → ตรวจซ้ำจากภายนอก 6 ครั้ง ถ้ายังไม่กลับ = job แดง (GitHub ส่งอีเมล)
```

**ทำไมต้องมี** — หน้าเว็บ static เปิดได้แม้แอปตาย เพราะ Apache/nginx เสิร์ฟเอง
แต่ทุก `/api/*` ต้องผ่าน Node → process ตาย = ผู้ใช้เห็น
`เกิดข้อผิดพลาดในการประมวลผล [POST /api/auth/login · HTTP 503]` ตอนล็อกอิน
(เจอจริง 25 ต.ค. 2569 เพราะ pm2 ไม่มี process อยู่หลังรีบูต)

**ข้อจำกัดที่ต้องรู้**

- GitHub ปิด `schedule` เองถ้า repo ไม่มีความเคลื่อนไหว 60 วัน → เข้ามากด Run workflow
  หรือ push อะไรลง `main` เพื่อปลุกกลับมา
- watchdog เป็น **ตัวช่วย** ไม่ใช่ตัวแทน `pm2 startup` — ถ้าอยากให้แอปขึ้นเองตั้งแต่บูต
  ต้องให้ผู้ดูแลเซิร์ฟเวอร์รัน (ต้องสิทธิ์ root):
  `pm2 startup systemd -u admin --hp /home/admin` แล้ว `systemctl enable pm2-admin`
- deploy ทุกครั้งรัน `pm2 save` ไว้แล้ว → `~/.pm2/dump.pm2` มีรายการ `ph2-api`
  พร้อมให้ `pm2 resurrect` ใช้
- **เหตุ login 503 ซ้ำ 2 วัน (23–25 ธ.ค. 2569) + การแก้ถาวร**
  · สาเหตุ: เซิร์ฟเวอร์รีบูตแล้ว pm2 ไม่ได้ start `ph2-api` ให้เอง (ยังไม่ได้ตั้ง `pm2 startup`)
  · Watchdog ตรวจพบ 503 แต่ revive ล้มทุกครั้ง เพราะ `watchdog.yml` ไม่ได้ระบุ `port: ${{ secrets.SERVER_PORT }}`
    → appleboy ต่อพอร์ต 22 (default) ได้ `connection refused` ขณะเซิร์ฟเวอร์ใช้ SSH พอร์ต 2244 — **แก้แล้ว**
  · `GET /api/health` → 200 `{ ok:true, service:'p2-smart', time }` + `Cache-Control: no-store` (ไม่แตะ DB)
  · `scripts/self-heal.sh` — ตรวจ `/api/health` ถ้าไม่ 200 → `pm2 restart`/`pm2 start server.js --name ph2-api` + `pm2 save`
    · ใช้กับ cron ผู้ใช้ admin (`* * * * *` + `@reboot`) หรือ systemd timer · log ที่ `~/p2-backups/self-heal.log`
  · `scripts/backup.sh` — tar exit 1 (ไฟล์เปลี่ยนระหว่างสำรอง เช่น มีอัปโหลด) แต่ `gzip -t` ผ่าน → เตือนและใช้ชุดสำรองต่อ
    (เดิมทำให้ deploy ล้มเพราะ `tar: uploads/documents: file changed as we read it`)
  · `last reboot` พบเซิร์ฟเวอร์รีบูต 23 ธ.ค. 21:23 และ 24 ธ.ค. 23:34 (local) — ต้องตรวจกับโฮสติ้งว่ามี automatic reboot หรือไม่
    · บนโฮสต์นี้ `crontab` ถูกปิด ("You are not allowed to use this program") และ `admin` ไม่มี passwordless sudo
    · ต้องเพิ่ม self-heal cron ผ่าน **DirectAdmin → Cron Jobs**:
      `/bin/bash /home/admin/domains/p2-smart.phrae2.go.th/app/scripts/self-heal.sh` (ทุก 1 นาที)
    · และให้ผู้ดูแล/hosting รันด้วย root: `sudo pm2 startup systemd -u admin --hp /home/admin`
      → `sudo systemctl enable pm2-admin` → `pm2 save` (รวมทั้งตรวจว่าทำไมเซิร์ฟเวอร์รีบูตเองทุกคืน)
    · ตรวจ 25 ธ.ค. 2569 14:45: `/etc/cron.deny` มีชื่อ `admin` → DirectAdmin cron ไม่ทำงาน (heartbeat ไม่เกิด)
      ต้องให้ root ลบ `admin` ออกจาก `/etc/cron.deny` (หรือเพิ่ม `admin` ใน `/etc/cron.allow`)
    · `pm2-admin.service` เป็น `enabled` แต่ `failed (Result: protocol)` เพราะ PM2 7 ไม่สร้าง `~/.pm2/pm2.pid`
      → แก้ unit เป็น `Type=oneshot` + `RemainAfterExit=yes` และลบ `PIDFile=` แล้ว `daemon-reload`
      `sudo sed -i 's/^Type=forking/Type=oneshot\\nRemainAfterExit=yes/; /^PIDFile=/d' /etc/systemd/system/pm2-admin.service`
      `sudo systemctl daemon-reload && sudo systemctl restart pm2-admin`
    · ✅ แก้ครบแล้ว (ตรวจ 26 ธ.ค. 2569 09:09): `cron.deny` ไม่มี `admin` · `pm2-admin` = `Type=oneshot`, `RemainAfterExit=yes`,
      `enabled`, `active` (Result=success, ไม่มี `PIDFile=`) · DirectAdmin cron heartbeat เวลา 09:10:01 ผ่าน
    · ✅ พิสูจน์การทำงานจริง: เซิร์ฟเวอร์รีบูต 25 ธ.ค. 18:38 → `ph2-api` กลับมาออนไลน์เอง (uptime 14 ชม. restarts 0)
      และ `last reboot` แสดงการรีบูต 23 ธ.ค. 21:23 / 24 ธ.ค. 23:34 / 25 ธ.ค. 18:38 → ยังควรถามโฮสติ้งว่ามี automatic reboot หรือไม่

### 3.8 ตัวแปรแวดล้อม

ไฟล์ `backend/.env` รองรับ:

| ตัวแปร | ค่าเริ่มต้น | หมายเหตุ |
|---|---|---|
| `PORT` | `3000` | พอร์ต backend |
| `DATABASE_URL` | — | **บังคับ** `mysql://user:pass@host:port/db` — ไม่ตั้งจะไม่เริ่ม |
| `SMOKE_DATABASE_URL` | — | ฐานทดสอบ ต้องลงท้าย `_test` (ใช้ตอนรัน verify) |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | — | ใช้แทน `DATABASE_URL` ได้ |
| `DB_CONNECTION_LIMIT` | — | จำนวน connection สูงสุดของ pool |
| `DB_CHARSET` `DB_COLLATION` | — | ต้องเป็น `utf8mb4` เพื่อให้ไทย + emoji ใช้ได้ |
| `TELEGRAM_API_BASE` | — | Telegram bot (ถ้าใช้แจ้งเตือน) |

> `.env` อยู่ใน `.gitignore` — ห้าม commit

---

## 4. ผู้ใช้แต่ละประเภท

### 4.1 ผู้ที่ยังไม่ล็อกอิน (บุคคลทั่วไป)

เปิดเว็บที่ `http://localhost:5173` ได้เลย ไม่ต้องมีบัญชี

**สิ่งที่ทำได้:** ดูข้อมูลพื้นฐานสำนักงาน + ดูแผนที่โรงเรียนในสังกัด

| เมนู | ที่อยู่ | ทำอะไรได้ |
|---|---|---|
| ⊞ ข้อมูลพื้นฐาน สพป.แพร่ เขต 2 | `#/office` | ประวัติความเป็นมา · วิสัยทัศน์ · โครงสร้างองค์กร · การติดต่อ |
| ⊙ พิกัดโรงเรียนในสังกัด | `#/schools` | แผนที่ Leaflet + ค้นหา/ดูรายละเอียดโรงเรียน · **มีรายการ สพป.แพร่ เขต 2 แยกต่างหาก** (หมุด 🏢 + ใช้คำนวณระยะทางได้ · ไม่นับรวมในจำนวนโรงเรียน 103 แห่ง) |

**สิ่งที่ทำไม่ได้:** หน้าแรกจะแสดงการ์ดเมนูทั้งหมด แต่กดเมนูที่ต้องล็อกอินจะขึ้น "ไม่มีสิทธิ์"

### 4.2 เจ้าหน้าที่ สพป.แพร่ เขต 2 (สมาชิกทั่วไป)

สมัครที่หน้าเข้าสู่ระบบ → เลือก "เจ้าหน้าที่ สพป.แพร่ เขต 2" → รอ admin อนุมัติใน
แท็บ **รออนุมัติ** จึงจะล็อกอินได้ (`status` ต้องเป็น `active`)

**เมนูที่เข้าได้ทั้งหมด ยกเว้น** `เจ้าหน้าที่ในสำนักงาน` (admin เท่านั้น)
และ **ไม่เห็น** `travel-school` (หน้าสายสถานศึกษา)

| เมนู | ที่อยู่ | ทำอะไรได้ |
|---|---|---|
| ◷ ลงเวลาทำงาน | `#/clock` | ดูกะ/นาฬิกา ลงเวลาเข้า-ออกงาน ดูประวัติรายเดือน แก้ไขเวลาของคนอื่น (ต้องมีสิทธิ์ `can_approve`) |
| 🚐 จองยานพาหนะ | `#/vehicles` | จอง-ยกเลิก ดูสถานะรถ (ว่าง/มีผู้ใช้) จองซ้ำวันเดียวกันไม่ได้ แนบเอกสารประกอบ |
| ⌂ จองห้องประชุม | `#/rooms` | จองห้อง ดูปฏิทินรายวัน/สัปดาห์ ยกเลิกการจอง ผ่านระบบอนุมัติ 2 ขั้น |
| ✎ บันทึกข้อความ | `#/memos` | เขียนบันทึก (ตัวพิมพ์ + แนบไฟล์) ส่งผ่านการอนุมัติ ติดตามสถานะ แก้ไข/ถอนก่อนอนุมัติ |
| ✈ ขออนุญาตไปราชการ | `#/travel` | ยื่นคำขอเดินทาง (แนบหนังสือ) ติดตามสถานะแต่ละขั้น |
| ☀ ขออนุญาตลา | `#/leave` | ลาป่วย/กิจ/คลอด · ลาพักผ่อน · ดูยอดคงเหลือรายปีงบ ดูสถิติตามกลุ่มงาน |
| ฿ บริหารงบประมาณ | `#/budgets` | ดู/เพิ่ม/แก้ไขแผนงบประมาณรายโครงการ |
| 📖 บริหารงานวิชาการ | `#/academic` | โครงการและกิจกรรมทางวิชาการ |
| ✉ หนังสือราชการ | `#/documents` | ดูทะเบียนหนังสือรับ/ส่ง ส่งหนังสือไปหน่วยงานอื่น แนบไฟล์ ปั้มตราลง PDF |
| ⊞ / ⊙ ข้อมูลพื้นฐาน / พิกัดโรงเรียน | `#/office` `#/schools` | เหมือนบุคคลทั่วไป |

**สิทธิ์พิเศษที่ admin อาจตั้งให้**

| สิทธิ์ | ผล |
|---|---|
| `can_approve` | เห็นปุ่มอนุมัติในระบบที่ได้รับมอบหมาย (ต้องเป็นผู้อนุมัติของระบบนั้นด้วย) |
| ผู้ตรวจสอบไปราชการสายสถานศึกษา | เข้า `travel-school` ได้ |
| ผู้แก้ไขเวลาทำงาน | แก้เวลาเข้า-ออกของเจ้าหน้าที่คนอื่นในหน้า `#/clock` |

> สมัครใหม่มาเป็น `status = pending` เสมอ — backend ปฏิเสธการล็อกอิน (403) จนกว่า admin จะอนุมัติ

### 4.3 เจ้าหน้าที่สถานศึกษา

สมัครที่หน้าเข้าสู่ระบบ → เลือก **เจ้าหน้าที่สถานศึกษา**
กรอกข้อมูลให้ครบ (ชื่อ เลขบัตรประชาชน ตำแหน่ง **โรงเรียนที่ปฏิบัติงาน** ซึ่งเป็นตัวตั้ง `school_code`)

| เข้าได้ | เข้าไม่ได้ |
|---|---|
| ⊞ ข้อมูลพื้นฐาน | ◷ ลงเวลาทำงาน (สถานศึกษาไม่ใช้ระบบนี้) |
| ⊙ พิกัดโรงเรียน | 🚐 จองยานพาหนะ |
| ⚠ แจ้งเหตุ | ⌂ จองห้องประชุม |
| ✉ หนังสือราชการ | ✎ บันทึกข้อความ · ฿ งบประมาณ · 📖 วิชาการ · ☺ เจ้าหน้าที่ |
| | ✈ ไปราชการ (ฝั่ง สพป.) `#/travel` |

**ผู้อำนวยการสถานศึกษาเท่านั้น** ที่เห็นเมนู `travel-school` (ขออนุญาตไปราชการ (สถานศึกษา)) และ `leave` (ขออนุญาตลา)
(ผู้ใช้สั่ง 2 ธ.ค. 2569 — **ครู · รองผู้อำนวยการสถานศึกษา · เจ้าหน้าที่ธุรการ ต้องไม่เห็น 2 เมนูนี้**)

- ใช้ `isSchoolDirector(user)` ใน `frontend/src/router/menus.js` (ตรรกะเดียวกับ StaffPage/TravelApprovers/LeaveApprovers)
  · `role = school_director` → ใช่ · `role = school_deputy` → ไม่ใช่
  · ตำแหน่งมีคำว่า "ผู้อำนวยการสถานศึกษา" **และไม่ขึ้นต้นด้วย "รอง"**
- ⚠️ **ห้ามใช้ `pos.indexOf('ผู้อำนวยการสถานศึกษา') !== -1`** — "รองผู้อำนวยการสถานศึกษา"
  มีคำนั้นอยู่ข้างใน ทำให้รอง ผอ. เห็นเมนูไปด้วย (บั๊กที่ผู้ใช้แจ้ง 2 ธ.ค. 2569)
- เมนูที่เหลือของบัญชีสถานศึกษา (`SCHOOL_ALLOWED`) = `documents` · `incidents` + เมนู public

**หน้าหนังสือราชการของสถานศึกษาเห็น 4 แท็บ**

| แท็บ | ทำอะไรได้ |
|---|---|
| ▼ หนังสือรับ | ดูหนังสือที่ส่งเข้ามา |
| ▲ หนังสือส่ง | ดูหนังสือที่ตัวเองส่ง + ผู้รับ |
| ▭ ทะเบียนหนังสือรับ | เฉพาะผู้ที่ได้รับแต่งตั้งเป็น **สารบัญเขต** |
| ▭ ทะเบียนหนังสือส่ง | ลงทะเบียนหนังสือส่งของโรงเรียน |

**ปุ่มด้านบนของหน้าหนังสือราชการ (ฝั่งสถานศึกษา)**

- ▲ ส่งหนังสือไป สพป.แพร่ เขต 2 — สร้างหนังสือเป็น PDF แล้วเปิดหน้าต่างพิมพ์
- ▲ ส่งหนังสือไปสถานศึกษาในสังกัด — ส่งหนังสือของโรงเรียนไปโรงเรียนอื่น

**ปุ่มในแท็บทะเบียนหนังสือส่ง**

- ▭ ลงทะเบียนหนังสือส่ง — เลขที่หนังสือจะขึ้นต้นด้วย `ที่ ศธ 04110.` ตามที่ตั้งไว้
  · รูปแบบเลข = `ที่ ศธ 04110.<เลขหลักของโรงเรียน>/<เลขรัน>`
  · **ช่องเลขรันหลัง "/" พิมพ์แก้เองได้** (`#df-outgoing-no-school` · ผู้ใช้สั่ง 26 พ.ย. 2569
    — เดิมเป็นช่องอ่านอย่างเดียวที่ระบบรันให้) · เว้นว่าง = ใช้ 1
  · ช่องเลขหลักยังล็อกอ่านอย่างเดียวเมื่อโรงเรียนตั้งเลขไว้ (แก้ไม่ได้จากผู้ใช้ทั่วไป)
- 🔢 กำหนดเลขหนังสือสถานศึกษา — เฉพาะผู้ที่ได้รับแต่งตั้งเป็น **สารบัญสถานศึกษา**

**ฟิลด์ที่สถานศึกษาใช้เพิ่ม**

| ฟิลด์ | ความหมาย |
|---|---|
| `current_school` | สถานศึกษาที่เลือกตอนลงชื่อเข้า — ใช้แสดงช่อง "จาก" ในฟอร์มส่งหนังสือ |
| `workplace` | สถานศึกษาหลัก (8 หลักแรกคือ `school_code`) |
| `workplace_secondary` | JSON array ของสถานศึกษาที่ดูแลเป็นที่รอง |

### 4.4 ผู้ดูแลระบบ (admin)

บัญชีเริ่มต้น:

```
username: admin
password: Joey2343**
```

> **รหัสผ่านลงท้ายด้วย `**` สองตัว** — ถ้าพิมพ์แค่ `Joey2343` จะได้ 401
> (เปลี่ยนรหัสทันทีเมื่อใช้งานจริง)

ระบบใช้ **cookie session** (`credentials: 'same-origin'`) ไม่ใช้ Bearer token
ดังนั้นการเรียก `/api/...` ก่อน login จะได้ 401 เสมอ — เป็นพฤติกรรมที่ถูกต้อง ไม่ใช่บั๊ก

เข้าทุกเมนู รวมถึง `☺ เจ้าหน้าที่ในสำนักงาน` ซึ่งไม่มีบัญชีอื่นเข้าถึงได้
และผ่านทุกขั้นของระบบอนุมัติโดยไม่ต้องตั้งเป็นผู้อนุมัติ

**7 แท็บของหน้าเจ้าหน้าที่ (`#/staff`)**

| แท็บ | ทำอะไร |
|---|---|
| รออนุมัติ | อนุมัติ/ปฏิเสธสมาชิกใหม่ (แยกแท็บ สพป. / สถานศึกษา) ดูรูปและลายเซ็นก่อนตัดสิน |
| เจ้าหน้าที่ สพป.แพร่ เขต 2 | ค้นหา/กรองสถานะ · แก้ไขข้อมูลทั่วไป · เปลี่ยนบทบาท · รีเซ็ตรหัสผ่าน · อนุมัติเวลาทำงาน · ลบสมาชิก |
| เจ้าหน้าที่สถานศึกษา | เหมือนข้างบน แต่เป็นฝั่งสถานศึกษา — **ไม่แสดง ผอ.สถานศึกษา** (แยกไปแท็บของตัวเอง · ผู้ใช้สั่ง 19 พ.ย. 2569) |
| **ผู้อำนวยการสถานศึกษา** | **เฉพาะผู้ที่ถูกกำหนดเป็น ผอ.สถานศึกษา** (ผู้ใช้สั่ง 18 พ.ย. 2569) · `role = school_director` หรือ `position` มี "ผู้อำนวยการสถานศึกษา" (ยกเว้น "รอง…") · ไม่มีปุ่ม Excel (เป็นมุมมองย่อยของฝั่งสถานศึกษา) |
| ตั้งค่าการอนุมัติ | กำหนดผู้อนุมัติแต่ละระบบ และจำนวนขั้น (1–3) |
| โหมดจำลองวันที่ | ตั้งวันที่ปัจจุบันจำลอง — ใช้ทดสอบงานที่ผูกกับวันเกิด/วันหมดอายุ |
| **🛡️ ความปลอดภัย & สำรองข้อมูล** | ปุ่มสำรองข้อมูล, ตรวจความปลอดภัย/ไฟล์เว็บ, ย้อนกลับระบบ (rollback), ล้าง session เครื่องอื่น (ผู้ใช้สั่ง 21 ธ.ค. 2569 · ดูหัวข้อ 0) |

**หน้าหนังสือราชการ (`#/documents`) admin เห็น 7 แท็บ**

▼ หนังสือรับ · ▲ หนังสือส่ง · ▭ ทะเบียนหนังสือรับ · ▭ ทะเบียนหนังสือส่ง ·
▭ ทะเบียนคำสั่ง · ▭ ทะเบียนหนังสือรับรอง · ▭ ทะเบียนเกียรติบัตร

**ปุ่มเฉพาะ admin ในหน้าหนังสือราชการ**

| ปุ่ม | ทำอะไร |
|---|---|
| ⊗ กำหนดเจ้าหน้าที่สารบัญเขต | เจ้าหน้าที่ฝั่ง สพป. ที่เห็นหนังสือจากสถานศึกษา + แท็บทะเบียนหนังสือรับ |
| ⊗ กำหนดเจ้าหน้าที่สารบัญสถานศึกษา | เลือกสถานศึกษา → เลือกเจ้าหน้าที่ที่รับหนังสือจาก สพป. |
| ⊗ กำหนดเจ้าหน้าที่หนังสือรับรอง | ผู้ที่ลงทะเบียน/แก้ไข/ลบหนังสือรับรองได้ |

> เคยมีปุ่ม `⊛ ตั้งค่าเจ้าหน้าที่หนังสือราชการ` รวม 2 ส่วนไว้ใน dialog เดียว
> ถอดออกแล้วเพราะซ้ำกับปุ่ม `⊗` สองปุ่มข้าง ๆ (ทำงานกับ API เดียวกันทุกจุด)

**ขั้นตอนให้สิทธิ์อนุมัติแก่เจ้าหน้าที่ทั่วไป**

1. หน้า **เจ้าหน้าที่** → แท็บ **ตั้งค่าการอนุมัติ** → เลือกผู้อนุมัติของแต่ละระบบ (ขั้นที่ 1/2/3)
2. หน้า **เจ้าหน้าที่** → แท็บฝั่งที่เกี่ยวข้อง → กดแก้ไขสมาชิก → ติ๊ก **can_approve**
3. ลบผู้ใช้ออกจากรายชื่อผู้อนุมัติของระบบนั้น = สิทธิ์หมดอัตโนมัติ

> ห้องประชุม + ยานพาหนะ ใช้รายชื่อผู้อนุมัติชุดเดียวกัน (`approvers_booking`) ตั้งครั้งเดียวใช้ได้ทั้ง 2 ระบบ

### 4.5 บทบาทพิเศษอื่น ๆ (ตั้งโดย admin ไม่ใช่ role แยก)

| บทบาท | เกิดจาก | สิทธิ์พิเศษ |
|---|---|---|
| สารบัญเขต | ⊗ กำหนดเจ้าหน้าที่สารบัญเขต | เห็นหนังสือที่สถานศึกษาส่งมาให้ สพป. เข้าแท็บทะเบียนหนังสือรับ |
| สารบัญสถานศึกษา | ⊗ กำหนดเจ้าหน้าที่สารบัญสถานศึกษา | เข้าแท็บทะเบียนหนังสือรับ + กำหนดเลขหนังสือสถานศึกษา |
| เจ้าหน้าที่หนังสือรับรอง | ⊗ กำหนดเจ้าหน้าที่หนังสือรับรอง | ลงทะเบียนหนังสือรับรอง แก้ไข/ลบ/เปลี่ยนสถานะ ได้ |
| ผู้ตรวจสอบไปราชการสายสถานศึกษา | ตั้งในระบบอนุมัติ | เข้า `#/travel-school` ได้แม้เป็นเจ้าหน้าที่ สพป. |
| ผู้ลงนามเกียรติบัตร | `position` = ผู้อำนวยการ / รองผู้อำนวยการ | เลือกได้ใน dropdown ผู้ลงนามเกียรติบัตร |

> **เปลี่ยนตัวเจ้าหน้าที่สารบัญสถานศึกษาได้ตลอด โดยข้อมูลของโรงเรียนไม่หาย**
> หนังสือรับที่เข้ามาก่อนหน้าและเลขหนังสือสถานศึกษาที่ตั้งไว้ **ผูกกับโรงเรียน ไม่ใช่บัญชีผู้ใช้**
> → คนใหม่ที่ได้รับแต่งตั้งเห็นหนังสือย้อนหลังทั้งหมด และใช้เลขหนังสือเดิมต่อได้ทันที

---

## 5. ระบบอนุมัติหลายขั้น

ทุกระบบ (ยานพาหนะ · ห้องประชุม · ไปราชการ · ลา · บันทึกข้อความ)
ใช้โครงสร้างเดียวกัน ตั้งจำนวนขั้นได้ 1–3 ขั้น

| ขั้น | ชื่อ | หมายเหตุ |
|---|---|---|
| 1 | ผู้ตรวจสอบ | ตรวจความถูกต้องของเอกสาร |
| 2 | ผู้อนุมัติขั้นต้น | เห็นแผนงบ/รายละเอียดการใช้จ่าย |
| 3 | ผู้อนุมัติ | อนุมัติสุดท้าย |

- ห้องประชุม + ยานพาหนะ ใช้รายชื่อผู้อนุมัติชุดเดียวกัน (`approvers_booking`)
- ค่าเริ่มต้น: `approval_vehicle=2`, `approval_room=2`, `approval_travel=1`, `approval_leave=1`
- ผู้ขออนุมัติต้องมี `can_approve` ก่อน (ยกเว้น admin ที่ผ่านทุกขั้น)

---

## 6. โครงสร้างโปรเจกต์

```
ph2_project/
├── backend/
│   ├── server.js              entry point · เสิร์ฟ API + static
│   ├── db.js                  SCHEMA_SQL · COLUMN_MIGRATIONS · seed() (MariaDB)
│   ├── lib/
│   │   ├── db-adapter.js      async DB ที่ใช้ร่วมกันได้ทั้ง 2 dialect
│   │   ├── year-filter.js     ตัวช่วยกรองปี พ.ศ.
│   │   ├── approvals.js       ตรรกะอนุมัติหลายขั้น
│   │   ├── auth.js            hash / session
│   │   └── simdate.js         นาฬิกาจำลอง (ต้อง install ก่อนโค้ดที่ใช้ Date)
│   ├── routes/                auth · content · ops · requests · admin
│   ├── public/uploads/        ไฟล์ที่ผู้ใช้อัปโหลด (ไม่ได้อยู่ใน git)
│   ├── scripts/               verify.js · check-syntax.js · check-sql-schema.js · inspect-db.js
│   └── test/                  smoke.js (ต้องใช้ฐาน _test)
│   (โฟลเดอร์ logo/ เป็นของตกเหลือ ไม่มีโค้ดอ้างถึง)
├── frontend/
│   ├── public/                logo.png · form/ · fonts/ → copy ไป dist/ โดยไม่ตัดชื่อ
│   │                           (เดิมอยู่ที่ backend — ย้ายมาเพื่อให้ Apache เสิร์ฟเอง)
│   ├── src/
│   │   ├── main.js            bootstrap (Pinia · router · global เดิมบน window)
│   │   ├── App.vue
│   │   ├── pages/             14 หน้าเป็น Vue SFC
│   │   ├── components/
│   │   │   ├── ui/            AppModal · ThaiDateField · FilePicker · Memo*/Leave*/Travel*
│   │   │   └── documents/     11 component ของเมนูหนังสือราชการ
│   │   ├── lib/               documents · documents-form · cert-print-css · memo · pdfjs
│   │   ├── router/            registry.js (ตารางเส้นทาง) · menus.js · index.js
│   │   ├── stores/            auth (Pinia) · session
│   │   ├── ui/ui.js           UI kit เดิม — ห้ามลดรูป
│   │   └── views/             registry.js + DocumentsView.js (2 ฟอร์ม PDF)
│   └── scripts/               verify-*.mjs · check-registry.mjs · port-frontend.mjs
├── docs/legacy/
│   ├── source-v1/             ต้นฉบับระบบเดิม (อ้างอิง + เทียบ CSS)
│   └── ported-views/          ผลลัพธ์ npm run port (ไม่ได้ import)
└── docker-compose.yml         MariaDB 11.4 ที่พอร์ต 3308 (+ docker/mariadb-init/)
```

---

## 7. คำสั่งที่ใช้บ่อย

### backend

| คำสั่ง | ทำอะไร |
|---|---|
| `npm start` | เปิดเซิร์ฟเวอร์ |
| `npm run dev` | `node --watch` เปิดใหม่เองเมื่อไฟล์เปลี่ยน |
| `npm run verify` | ตรวจทั้งระบบ (ต้องมี DATABASE_URL + SMOKE_DATABASE_URL) |
| `npm run test:smoke` | ทดสอบ endpoint บนฐานทดสอบ |
| `npm run db:inspect` | ดูตาราง/คอลัมน์/จำนวนแถว |
| `npm run db:init` | สร้าง schema + migration + seed |
| `npm run db:import-schools` | โหลดข้อมูลโรงเรียนจริงจาก pikud/Definition.csv |
| `npm run uploads:find` | หาไฟล์ใน `public/uploads/` ที่ไม่มีอะไรอ้างถึง (รายงานอย่างเดียว) |
| `npm run uploads:check-backup` | ตรวจว่าไฟล์ใน `uploads/_backup_orphan/` มีฐานข้อมูลอ้างถึงไหม — **ต้องรันก่อนลบสำรอง** |

### frontend

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | Vite dev server (proxy `/api` → :3000) |
| `npm run build` | build เป็น `dist/` |
| `npm run verify:registry` | ตรวจ registry — key ซ้ำ · kind ตรงกัน · ไฟล์มีอยู่ |
| `npm run verify:build` | ตรวจ `dist/` + SHA256 ของ theme.css |
| `npm run verify:pages` | ตรวจทุกหน้า Vue แบบละเอียด (เปิด Chrome จริง) |
| `npm run verify:runtime` | ตรวจทุกเมนู + จับ runtime error |
| `npm run verify:auth` | ตรวจหน้าเข้าสู่ระบบ/ลงทะเบียน |
| `npm run verify:rowupdate` | ตรวจทุกหน้าอัปเดตสถานะเฉพาะแถว ไม่โหลดตารางใหม่ |
| `npm run verify:all` | ทุกชุด **รวม `npm run build` เป็นขั้นแรก** (ต้องรัน backend อยู่) |
| `npm run port` | แปลงซอร์สรุ่นเดิม → `docs/legacy/ported-views/` |
| `npm run probe` | ดู route resolution ของหน้าที่ระบุ |

### เครื่องมือช่วยตรวจใน `frontend/scripts/`

| สคริปต์ | ใช้ทำอะไร |
|---|---|
| `check-braces.mjs` | นับวงเล็บปีกกาโดยข้าม comment/string — ใช้ตอน `node --check` บอก "Unexpected end of input" แต่บอกไม่ได้ว่าบรรทัดไหน |
| `dump-page.mjs` | dump DOM ของหน้าเว็บ |
| `probe-route.mjs` | ตรวจว่า key หนึ่งถูก route ไปที่ Vue หรือ legacy |

> `verify:pages` / `verify:runtime` ต้องรัน backend ไว้ก่อน และต้องมี Chrome หรือ Edge
> ถ้า fail ให้เพิ่ม `--dump <keys>` เพื่อดู DOM/runtime จริง (ดูหัวข้อ 10)

---

## 8. ข้อควรรู้เรื่องข้อมูล

- **การลงเวลาตรวจตำแหน่งด้วย GPS เท่านั้น (ไม่ใช้ IP แล้ว)**
  ที่ทำงานมี **2 แห่ง** ตั้งชื่อตายตัวใน `backend/routes/ops.js` (`CLOCK_SITES`)

  | key | ชื่อที่แสดง | ตั้งได้ |
  |---|---|---|
  | `office` | สพป.แพร่ เขต 2 อ.ลอง | ละติจูด · ลองติจูด · รัศมี |
  | `center` | ศูนย์พัฒนาวิชาการ ร่องกาศ | ละติจูด · ลองติจูด · รัศมี |

  - เก็บเป็น JSON ใน `settings` คีย์ `clock_sites` = `[{key,lat,lng,radius}]`
    (เพิ่มสถานที่ที่ 3 ได้โดยไม่ต้องเพิ่มคอลัมน์) · รัศมีเริ่มต้น 200 เมตร
  - `clock_geo_enabled` = สวิตช์เปิด/ปิดการตรวจทั้งหมด
  - **ค่าเดิม `clock_lat` / `clock_lng` / `clock_radius` ยังอ่านเป็น fallback**
    ของสถานที่แรก เพื่อไม่ให้พิกัดที่แอดมินตั้งไว้แล้วหายตอนอัปเดตระบบ
  - ผ่านได้เมื่ออยู่ในรัศมีของสถานที่ **ใดสถานที่หนึ่ง**
    (ถ้าอยู่ในรัศมีหลายแห่ง ใช้แห่งที่ใกล้ที่สุดเป็นชื่อใน src)
    · `clock_in_src` / `clock_out_src` บันทึกเป็น `GPS (lat, lng) · <ชื่อสถานที่> (xx ม.)`
  - ⚠️ **ห้ามเอาการตรวจ IP กลับมา** (`clientIp` · `getMachineIps` · `ipAllowed` · `clock_ips`
    ถูกลบออกตามที่ผู้ใช้สั่ง) และ `GET /time/location-settings` ต้องไม่คืน `ips`
  - ถ้า **ยังไม่ได้ตั้งพิกัดเลย** → เตือนแต่ยอมให้ลงเวลา (ไม่บล็อก)
    เพราะ `backend/test/smoke.js` ยิง `/api/time/check` โดยไม่ส่ง lat/lng
    แต่ถ้าตั้งพิกัดแล้วไม่ส่ง lat/lng มา → **400**
  - หน้าเว็บขอ GPS **ทุกอุปกรณ์** (มือถือ/แท็บเล็ต/คอมพิวเตอร์) ด้วย `getPosition()`
    (timeout 15 วินาที) — ไม่มี `isMobileDevice()` อีกแล้ว
  - ⚠️ **ตรวจ GPS เฉพาะการลงเวลา "เข้างาน"** — การลงเวลา **ออกงานไม่ต้องอ้างอิงพิกัด**
    (`/time/check` type=out ไม่ตรวจตำแหน่ง · `clock_out_src` = "ไม่ตรวจตำแหน่ง (ลงเวลาออกงาน)")
  - **ลงเวลาออกงานอัตโนมัติ 17:00 น.** (`backend/lib/clock-autoout.js`)
    - ทุกวัน เมื่อเวลาผ่าน 17:00 น. → ปิดเวลาออกให้ทุกคนที่ "เข้าแล้วแต่ยังไม่ออก"
      `clock_out = '17:00:00'` · `clock_out_src = 'อัตโนมัติ (ครบกำหนดเวลา 17:00 น.)'`
    - จำวันล่าสุดใน settings `clock_auto_out_last` → รีสตาร์ทไม่ทำซ้ำ
    - ปิดในเซิร์ฟเวอร์ทดสอบ (`TELEGRAM_DISABLED=1`) เพื่อไม่ให้ปิดเวลาของเทสต์
    - เทสต์กันไว้ที่ `backend/scripts/test-clock-auto-out.js` (อยู่ใน `npm run verify`)
  - **รายการบันทึกเวลาทำงานของเจ้าหน้าที่ แสดงผู้ที่ "ไปราชการ" ด้วย**
    - ผู้ที่ถือว่า "ไปราชการ" ของวันนั้น = **ผู้ยื่นคำขอ + คณะผู้ร่วมเดินทางที่เลือกไว้**
      (`form_data.companion_ids` · สำรอง: จับคู่ชื่อจาก `companion_names`)
    - `/time/all?date=...` เพิ่มแถวของคนเหล่านั้น (คำขอ `approved` ครอบคลุมวันนั้น)
      `work_site = "ไปราชการ"` · `clock_in/clock_out = null` · `id = null` · `is_travel = 1`
    - หน้าเว็บแสดงป้าย "ไปราชการ" แทนเวลาเข้า/ออก และ **ไม่แสดงปุ่มแก้ไข/ลบ**
    - ข้ามคนที่มีบันทึกเวลาของวันนั้นอยู่แล้ว (กันแถวซ้ำ)
    - **การ์ด "ไปราชการ" บนหน้าแรก** (`/today-summary`) นับและแสดงรายชื่อ **ทั้งผู้ขอและคณะ**
      (ข้ามคนที่ซ้ำหลายคำขอ) — เดิมแสดงเฉพาะผู้ยื่นคำขอ
    - **เมื่ออนุมัติแล้ว Telegram แจ้งคณะผู้ร่วมเดินทางด้วย**
      (`notifyTravelCompanions` · อ่าน `companion_ids` / `companion_names` · ข้ามคนที่ไม่ได้ตั้ง Telegram)
    - **ปุ่มพิจารณาตามขั้น (สาย สพป.)** — `TravelDecide.vue`
      - **สายสถานศึกษา ขั้น "อนุมัติขั้นต้น": มีตัวเลือกตำแหน่ง "ต่อจาก" ส่วนเลือกการพิจารณา**
        (ผู้ใช้สั่ง 12 พ.ย. 2569)
        · `showPosition` = `mode==='final'` หรือ (`mode==='level1'` และ `scope==='school'`)
        · เลือกแล้วส่ง `position` → `TravelPage.onDecide()` ส่งไปกับ `PUT /travel/:id/approve`
          → บันทึกใน `approval_data[].position` → เอกสาร (`TravelDoc`) แสดงตำแหน่งที่เลือก
        · สาย สพป. ขั้นต้น ยังไม่มีตัวเลือกนี้ (คงเดิม) · ขั้นสุดท้ายมีอยู่แล้ว
      - ขั้น **ผู้บังคับบัญชาขั้นต้น** (`mode='level1'`): ปุ่ม "● ควรอนุญาต"
        → **ติ๊กได้หลายข้อ** (checkbox) 4 ตัวเลือก:
        **ควรอนุญาต · ไม่ควรอนุญาต · ควรอนุมัติ · ไม่ควรอนุมัติ**
        (ตัวเลือกที่ขึ้นต้นด้วย "ไม่" → แสดงช่องใส่เหตุผลของข้อนั้น)
      - ขั้น **ผู้อนุมัติ** (`mode='final'`): ปุ่ม "● อนุญาต"
        → **ติ๊กได้หลายข้อ** (checkbox) 4 ตัวเลือก:
        **อนุญาต · ไม่อนุญาต · อนุมัติ · ไม่อนุมัติ**
        (ตัวเลือกที่ขึ้นต้นด้วย "ไม่" → แสดงช่องใส่เหตุผล) + เลือกตำแหน่งลงนาม
      - **ขั้นสุดท้ายของสายจริงใช้ตัวเลือกของ "ผู้อนุมัติ"**
        → เช็ค `required_levels` จาก API: ถ้า `next >= required` (เช่นสายขั้นเดียว)
        ใช้ `mode='final'` และปุ่มขึ้น "● อนุญาต" — ไม่ใช่ "ควรอนุญาต"
      - **สายสถานศึกษาไม่เปลี่ยน**: ขั้น 1 ปุ่ม "⊙ ตรวจสอบ" (เสนอเรื่อง)
        · ขั้น 2 "● อนุมัติขั้นต้น" (radio ควรอนุญาต/ไม่ควรอนุญาต)
        · ขั้น 3 "● อนุญาต" (radio อนุญาต/ไม่อนุญาต)
      - เอกสาร (`TravelDoc`) แสดงตัวเลือกครบ 4 ข้อของสาย สพป. (ฝั่งสถานศึกษายัง 2 ข้อ)
        โดยดึงเครื่องหมายติ๊กจาก `note` JSON (`choices`)
    - **ช่อง "พร้อมด้วยคณะ จำนวน N คน" (สาย สพป.) เป็น combobox — เลือกได้ + พิมพ์ค้นได้**
      - ตัวเลือกเดิม (รายชื่อบุคลากร สพป. ที่ยังไม่ถูกเลือกในช่องอื่น) ยังอยู่ครบ
      - พิมพ์คำค้นแล้วกรองเหลือเฉพาะรายชื่อที่มีคำนั้น (`comboOptions()`)
      - เลือกจากรายการ → เติมชื่อลงช่อง · กด Enter = เลือกรายการแรก · Esc = ปิดรายการ
      - ตัวเลือกใช้ `@mousedown.prevent` + ปิดรายการด้วย `@blur` ตรง ๆ (ไม่ตั้ง setTimeout)
        — เคยใช้ตัวจับเวลา 120 ms แล้วมีปัญหา: blur+focus เร็ว ๆ ทำให้ตัวจับเวลาของรอบก่อน
        มาปิดรายการที่เพิ่งเปิด (รายการหายทันที)
      - พิมพ์ชื่อคนนอกที่ไม่ในรายการก็ได้ (เก็บเป็น `companion_names`, `companion_ids` ได้ null)
      - ⚠️ `.tf-companions` ใช้ `grid-auto-flow: column` + `overflow-x: auto`
        ซึ่งตัดแนวตั้งด้วย → ตอนเปิดรายการต้องสลับเป็น `overflow: visible`
        (คลาส `tf-combos-open`) ไม่งั้นรายการถูกตัดจนมองไม่เห็น
      - สายสถานศึกษา (`scope='school'`) ยังเป็นช่องพิมพ์ข้อความอิสระเหมือนเดิม
    - **ผู้ขอแก้ไขคำขอไปราชการของตัวเองได้** (ผู้ใช้สั่ง 5 พ.ย. 2569)
      - ปุ่ม **✎** ในตารางรายการ (ก่อนปุ่มลบ) → เปิด `TravelForm` โหมดแก้ไข
        (ชื่อหน้าต่าง "✎ แก้ไขคำขอไปราชการ" / "(สถานศึกษา)")
      - เติมค่าจาก record เดิม: เรื่อง · สถานที่ · วันเดินทาง · หนังสืออ้างอิง ·
        ค่าใช้จ่าย · คณะผู้ร่วมเดินทาง (`form_data`)
      - **แก้ได้เฉพาะตอนที่ยังไม่มีใครอนุมัติ** (`status = 'pending'` และ `approval_level = 0`)
        · อนุมัติขั้นต้นหรืออนุมัติครบแล้ว → ทั้งหน้าเว็บซ่อนปุ่ม และ `PUT /travel/:id` ตอบ 403
      - admin แก้ได้ตราบที่ยัง `pending` · คนอื่นแก้ไม่ได้ (403)
      - `PUT /travel/:id` รับ multipart ได้ — ถ้าอัปโหลดไฟล์ใหม่จะลบไฟล์เดิมหลัง UPDATE สำเร็จ
        ถ้าไม่ส่งไฟล์ใหม่ จะคง `form_data.attachment` เดิมไว้ (ไม่ให้ไฟล์หาย)
      - เทสต์กันไว้ที่ `backend/scripts/test-travel-owner-edit.js` (อยู่ใน `npm run verify`)
    - **ฟอร์มของสถานศึกษาแยกจาก สพป.**
      - หน้าต่างยื่นคำขอ (`TravelForm` · `scope='school'`): ชื่อ "แบบขออนุญาตเดินทางไปราชการในราชอาณาจักร"
        · **ช่อง "เรื่อง" ของสถานศึกษา = "ขออนุญาตเดินทางไปราชการในราชอาณาจักร"**
          (ผู้ใช้สั่ง 25 พ.ย. 2569 · สพป. ยังใช้ "ขออนุมัติ/อนุญาตเดินทางไปราชการ")
          · ชื่อเรื่องที่บันทึก (`title`) ใช้ข้อความเดียวกันเมื่อผู้ใช้ไม่ได้กรอกช่อง "เรื่อง" เอง
        · เขียนที่ = ชื่อสถานศึกษา (ตัดรหัส ใช้คำว่า "โรงเรียน") · หัวข้อ "สถานศึกษา" แทน "กลุ่ม/หน่วย"
        · ช่องคณะเป็นช่องพิมพ์ข้อความ
        · ช่อง "รวมไปราชการครั้งนี้" กว้าง 92px (`#tf-days`) — พอสำหรับเลข 3 หลัก
          (เดิม 50px เห็นแค่หลักเดียว เพราะลูกศรปรับเลขกินพื้นที่ — ผู้ใช้แจ้ง 5 พ.ย. 2569)
          · **ความสูงต้องเท่าช่องวันที่** (41px) — ใช้ `padding: 9px 6px` แนวตั้งเท่า input ของ theme
            (เดิม padding 2px ทำให้เตี้ยกว่าช่องอื่น — ผู้ใช้แจ้งต่อ)
        · **"ในวันที่" ใช้ปฏิทินติ๊กเลือกได้หลายวัน (ไม่ต้องต่อเนื่อง)** — ผู้ใช้สั่ง 5 พ.ย. 2569
          (เดิมเขียน "วันที่" แล้วผู้ใช้ขอเปลี่ยนเป็น "ในวันที่" — 5 พ.ย. 2569)
          · **ค่าเริ่มต้นไม่เลือกวันใดเลย** (ผู้ใช้สั่ง: ห้ามเลือกวันปัจจุบันอัตโนมัติ)
            → ช่อง "รวมไปราชการครั้งนี้" เริ่มที่ 0 · ต้องติ๊กอย่างน้อย 1 วันก่อนส่ง
          - แทนช่อง "ตั้งแต่วันที่/ถึงวันที่" เดิม (`#tf-date-picker`)
          - ติ๊ก/ยกเลิกทีละวัน · เลื่อนเดือน ‹ › · วันนี้มีกรอบสีฟ้า · วันที่เลือกเป็นสีเขียว
          - จำนวนวันที่เลือกไปลงช่อง "รวมไปราชการครั้งนี้" อัตโนมัติ (ช่องนั้นแก้ไม่ได้)
          - เก็บ `form_data.dates = [ISO, ...]` · `date_from` = วันแรก · `date_to` = วันสุดท้าย
            · `days` = จำนวนวันที่เลือก (backend คำนวณให้ใหม่ใน POST/PUT `/travel`)
          - ข้อมูลเก่าที่ไม่มี `dates` → ขยายช่วง `date_from..date_to` เป็นรายวันให้อัตโนมัติ
          - **รายงาน/แถวไปราชการ/การ์ดหน้าแรก อ่าน `form_data.dates` ก่อน** — ถ้ามี จะนับเฉพาะวันที่ติ๊ก
            (`travelUserIdsOn` · `addNonWorkingReportRows` · `/today-summary`)
            ไม่งั้นวันคั่นกลางที่ไม่ได้รับเลือกจะถูกนับเป็น "ไปราชการ" เกินจริง
        · **เอกสาร (`TravelDoc`) แสดง "ในวันที่ <ทุกวันที่ที่ติ๊ก>" แล้ว** — ตัดคำ "ถึงวันที่" ออก
          (ผู้ใช้ขอเปลี่ยนจาก "วันที่" เป็น "ในวันที่" — 5 พ.ย. 2569)
          · "รวมไปราชการครั้งนี้ N วัน" ยังอยู่เหมือนเดิม
          · ข้อมูลเก่าที่ไม่มี `dates` → แสดงวันที่เริ่มต้น (date_from) ตามที่เก็บไว้
      - หน้าดูรายละเอียด (`TravelDoc`): ถ้า `record.user_group === 'school'`
        หัวแบบฟอร์มเป็น "แบบขออนุญาตเดินทางไปราชการในราชอาณาจักร" และชื่อหน้าต่างต่อท้าย "(สถานศึกษา)"
        · "เขียนที่" เอารหัสโรงเรียนออก ใช้คำว่า "โรงเรียน" นำหน้า (`schoolDisplayName()` ใน `src/lib/school-name.js`)
        · "เรื่อง" เป็น "ขออนุญาตเดินทางไปราชการในราชอาณาจักร"
        · ความเห็น: คอลัมน์ผู้บังคับบัญชาขั้นต้น = ควรอนุญาต / ไม่ควรอนุญาต
          · คอลัมน์ "ความเห็นของผู้อนุญาต" = อนุญาต / ไม่อนุญาต
          (ดึงเครื่องหมายติ๊กจากหน้าต่างอนุมัติขั้นต้น/อนุมัติ · คำเก่าที่บันทึกไว้ยังแสดงได้)
    - **ผู้ที่ไปราชการลงเวลาทำงานได้ตามปกติ** (ผู้ใช้สั่ง 3 พ.ย. 2569)
      - `/time/check` ไม่บล็อกเพราะไปราชการแล้ว (เดิมตอบ 403 "คุณไปราชการในวันนี้")
      - `/time/today` ยังคืน `on_travel` → หน้า `#/clock` และการ์ดหน้าแรก
        **ยังแสดงป้าย "✈ ไปราชการวันนี้ — ไม่ต้องลงเวลาทำงาน"** แต่ปุ่มลงเวลาเปิดใช้งาน
        (ปิดเฉพาะเมื่อ `on_leave` — คนลาลงเวลาไม่ได้เหมือนเดิม)
    - **คนเดียวมีหลายสถานะในวันเดียว → แสดงแถวเดียว**
      (รายการบันทึกเวลาของเจ้าหน้าที่ · รายงาน · การ์ดหน้าแรก)
      ลำดับความสำคัญ **1) ลงเวลาทำงาน → 2) ลา (ทุกกรณี) → 3) ไปราชการ**
      - ทำที่ฝั่งเซิร์ฟเวอร์: `#/time/all` และ `addNonWorkingReportRows()` ใส่แถว "ลา" ก่อน
        "ไปราชการ" แล้วให้แต่ละก้อนข้ามคนที่มีแถวแล้ว (`pushRow` / `have` set)
      - `/today-summary` กรอง `leave` (ตัดคนที่ลงเวลาแล้ว) และ `travel`
        (ตัดคนที่ลงเวลาหรือลาแล้ว) — ตัวเลขบนการ์ดจึงไม่นับซ้ำ
      - ⚠️ query ของ `leave` ต้อง SELECT `l.user_id` ด้วย ไม่งั้นตัดรายชื่อซ้ำไม่ได้
      - เทสต์กันไว้ที่ `test-clock-travel-rows.js` ข้อ ⑤–⑥
    - ทำเฉพาะมุมมอง "วันเดียว" (ไม่ทำกับมุมมองรายเดือน)
    - เทสต์กันไว้ที่ `backend/scripts/test-clock-travel-rows.js` (อยู่ใน `npm run verify`)
  - **ตอนอนุมัติคำขอลา มีเลือก "ตำแหน่งที่จะอนุมัติ/อนุญาต"** (ผู้ใช้สั่ง 10 พ.ย. 2569)
    - หน้าต่าง `ยืนยันการดำเนินการ` (UI.confirm) ของปุ่ม **อนุมัติ** มี select
      "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต" — ตัวเลือกเดียวกับหน้าอนุมัติไปราชการ
      (ผอ.สพป. 2 ตัวเลือก · รอง ผอ.สพป. 3 ตัวเลือก · อื่น ๆ ใช้ตำแหน่งจริง)
    - เลือกแล้วส่ง `position` ไปกับ `PUT /leaves/:id/approve`
      → เซิร์ฟเวอร์ใช้แทน `position` ของบัญชีตอนบันทึก `approval_data`
    - **ใบลา (`LeaveDoc`) แสดงตำแหน่งที่เลือกไว้** (`signerPosition()`) — ผู้ใช้สั่ง 10 พ.ย. 2569
      ลำดับ: `approval_data.position` → ตำแหน่งจริงของผู้ใช้ (`staff-public`) → ข้อความสำรอง
      · ตำแหน่งยาวที่มี "รักษาราชการแทน/ปฏิบัติราชการแทน" แบ่งเป็น 2 บรรทัดด้วย `splitPosition()`
        (ผู้ใช้สั่ง 10 พ.ย. 2569 — เดิมล้นแบบฟอร์มใบลา)
    - ไม่ส่งมา = ใช้ตำแหน่งจริงของผู้ใช้ (เหมือนเดิม)
    - ปุ่ม "ไม่อนุมัติ" ไม่มี select นี้ · ปุ่ม "อนุมัติขั้นต้น" ยังใช้หน้าความเห็นเดิม
    - **แท็บลาของสถานศึกษา: ปุ่ม "อนุมัติขั้นต้น" มีตัวเลือกตำแหน่ง "ก่อน" ความเห็น**
      (ผู้ใช้สั่ง 12 พ.ย. 2569 · `LeaveApproveNote.vue`)
      · prop `scope` = `'school'` (ส่งจาก `LeavePage` ตามแท็บที่เปิด) → แสดง select
        `#lv-level1-position` เหนือช่อง "ความเห็นผู้บังคับบัญชา"
      · ตัวเลือก = ตำแหน่งจริงของผู้ลงนาม (สายสถานศึกษา) · สาย สพป. ไม่มี select นี้ (คงเดิม)
      · `sendApproveNote()` ส่ง `{ note, position }` ไปกับ `PUT /leaves/:id/approve`
    - เทสต์กันไว้ที่ `backend/scripts/test-leave-approve-position.js` (อยู่ใน `npm run verify`)
      และ `backend/scripts/test-school-approve-position.js` (ลา + ไปราชการ สายสถานศึกษา)
      + `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑦
    - **ตัวเลือกตำแหน่งใช้ตัวช่วยกลาง `src/lib/approve-position.js`** (ผู้ใช้สั่ง 12 พ.ย. 2569)
      · `approvePositionOptions(position)` — ใช้ร่วมกันทั้ง `LeavePage` · `TravelDecide` · `LeaveApproveNote`
      · รอง ผอ.สพป. → **3 ตัวเลือก**: ตำแหน่งจริง / รักษาราชการแทน ผอ.สพป.แพร่ เขต 2 /
        ปฏิบัติราชการแทน ผอ.สพป.แพร่ เขต 2
      · ผอ.สพป. → ตำแหน่งจริง + ปฏิบัติราชการแทน เลขาธิการคณะกรรมการการศึกษาขั้นพื้นฐาน
      · อื่น ๆ → ตำแหน่งจริง + 3 ตัวเลือกของรอง ผอ.สพป. (เผื่อลงนามแทน)
      · ⚠️ เพิ่ม/แก้ตัวเลือกต้องแก้ที่ไฟล์นี้ที่เดียว ไม่งั้น 2 หน้าจะไม่ตรงกัน
  - **ผู้ที่ "ลา" (อนุมัติแล้ว) ของวันนั้น**
    - ลงเวลาเข้า/ออกไม่ได้ → `/time/check` ตอบ 403 `คุณลา (<ประเภท>) ในวันนี้`
    - `/time/all?date=...` เพิ่มแถวโดย `work_site` = **ประเภทการลา** (ลาป่วย/ลากิจ/ลาคลอดบุตร/ลาพักผ่อน)
      · ไม่มีเวลาเข้า/ออก · `is_leave = 1` · `id = null` (แก้ไข/ลบไม่ได้)
    - `/time/today` คืน `on_leave` + `leave_type` → หน้า `#/clock` และการ์ดหน้าแรกปิดปุ่มลงเวลา
      พร้อมป้าย "❋ ลา (ประเภท) วันนี้ — ไม่ต้องลงเวลาทำงาน"
    - เฉพาะเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา) และเฉพาะคำขอ `approved`
    - ถ้ามีบันทึกเวลาหรือไปราชการของวันนั้นอยู่แล้ว → ไม่เพิ่มแถวซ้ำ
    - **ลาที่อนุมัติย้อนหลัง (อนุมัติหลังวันที่ลาจริง) → วันลาตัดบันทึกเวลาเดิมของวันนั้น**
      (ผู้ใช้สั่ง 4 พ.ย. 2569) เพราะตอนนั้นยังไม่อนุมัติ เจ้าหน้าที่จึงอาจลงเวลาไปแล้ว
      - `lateLeaveDates(start, end)` คืน `Map<userId, Set<date>>` ของวันที่อนุมัติ *หลัง* วันลา
        (อนุมัติวันเดียวกับวันลา **ไม่นับ** ย้อนหลัง → บันทึกเวลายังชนะ)
      - `/time/all?date=` และ `addNonWorkingReportRows()` จะ **เอาแถวบันทึกเวลาของวันนั้นออก**
        ก่อน แล้วจึงใส่แถว "ลา" → แสดงลาแทน (บันทึกเวลายังอยู่ใน DB ไม่ได้ลบทิ้ง)
      - `/today-summary` ย้ายคนนั้นจากการ์ด "มาทำงาน" ไปการ์ด "ลา"
        (เกิดได้ในโหมดจำลองวันที่ ซึ่งวันจำลองอยู่ก่อนวันอนุมัติจริง)
      - ⚠️ ต้องเทียบวันที่แบบ `< decided` (ไม่ใช่วันเดียวกัน) และลูปต้อง inclusive
        (`iso > stop` แล้ว break) — ถ้าลูป exclusive จะไม่เพิ่มวันแรกเลย
      - เทสต์กันไว้ที่ `backend/scripts/test-clock-leave-rows.js` ข้อ ④
    - เทสต์กันไว้ที่ `backend/scripts/test-clock-leave-rows.js` (อยู่ใน `npm run verify`)
  - **รายงานการลงเวลาทำงาน (`/time/report` + `.xlsx`) รวมไปราชการ/ลา/ไม่ได้ลงชื่อปฏิบัติงาน**
    - ใช้ `buildReportRows(range)` → เพิ่มแถวของทุกวันในช่วง (day/week/month/year)
      ที่มีคำขอไปราชการ (ผู้ขอ+คณะ) หรือลาอนุมัติแล้ว
      และวันที่จบแล้ว (อดีต หรือวันนี้หลัง 17:01) → เพิ่มผู้ที่ "ไม่ได้ลงชื่อปฏิบัติงาน" ด้วย
    - `work_site` = "ไปราชการ" / ประเภทการลา / "ไม่ได้ลงชื่อปฏิบัติงาน" · เวลาเข้า/ออกว่าง
    - **เรียงเหมือนหน้า "บันทึกเวลาทำงานของเจ้าหน้าที่"**: วันที่ใหม่→เก่า · แถว `is_absent` ขึ้นก่อนในแต่ละวัน
      · เวลาเข้าล่าสุดก่อน · แถวไม่มีเวลาไปท้าย
    - ข้ามคนที่มีบันทึกเวลาของวันนั้นอยู่แล้ว (กันซ้ำ) · เฉพาะลาฝั่ง สพป.
    - **ปุ่ม "ส่งออกข้อมูล" ในหน้า #/clock ใช้ endpoint นี้ (period=day)** → ไฟล์ Excel มีแถวขาดงานด้วย
    - **คอลัมน์ "ล่วงเวลา"** (ผู้ใช้สั่ง 1 ธ.ค. 2569) — มีทั้งรายงานบนจอและไฟล์ `.xlsx`
      · แสดง `<ot_in> - <ot_out>` (ไม่มี = "-" · ยังไม่ออก = "ยังไม่ลง")
      · แถวไปราชการ/ลา/ไม่ได้ลงชื่อ → เว้นว่าง
      · `buildReportRows()` ต้อง SELECT `t.ot_in, t.ot_out` ด้วย ไม่งั้นคอลัมน์ว่าง
    - **ตัวกรอง "ชื่อบุคลากร" เป็นตัวกรองแรกของหน้าต่างรายงาน** (ผู้ใช้สั่ง 20 พ.ย. 2569)
      · `#rp-person` (input + `<datalist id="rp-person-list">`) — เลือกจากรายชื่อหรือพิมพ์ค้นหา
      · ตัวเลือก = **เจ้าหน้าที่ สพป. เท่านั้น** (`/users/active` กรอง `user_group !== 'school'`)
      · พิมพ์บางส่วน → กรองด้วย id ทุกคนที่ชื่อมีคำนั้น (`matchedPersons` → `user_ids=1,2`)
      · เซิร์ฟเวอร์: `parseUserIdsParam()` → `records.filter(r => ids.includes(r.user_id))`
        ใช้ทั้ง `GET /time/report` และ `/time/report.xlsx`
      · ไม่ส่ง/ค่าผิด → แสดงทุกคน · หัวรายงานต่อท้าย "· เฉพาะ: <ชื่อ>"
      · เทสต์: `backend/scripts/test-time-report-user-filter.js` + `check-form-wiring.mjs` หัวข้อ ⑮
- **หัวเว็บ: โลโก้ สพป.แพร่ เขต 2 + ลิงก์เว็บไซต์หลัก** (ผู้ใช้สั่ง 24 พ.ย. 2569)
  - อยู่ในกลุ่ม `.brand` เดียวกับโลโก้ P2-SMART (ต่อจากข้อความ P2-SMART)
    · ไฟล์ `frontend/public/phrae2-logo.png` (runtime URL `/phrae2-logo.png` — ห้าม import)
    · ข้อความ "phrae2.go.th" + "เว็บไซต์หลัก สพป.แพร่ เขต 2"
    · เป็น `<a id="brand-main-site" href="https://www.phrae2.go.th/" target="_blank" rel="noopener noreferrer">`
      และ `@click.stop` เพื่อไม่ให้ไปทับการกด `.brand` (กลับหน้าแรก)
  - จอ < 860px ซ่อนบรรทัดรอง · จอ < 520px ซ่อนข้อความ เหลือโลโก้
  - **เว้นช่องว่างระหว่าง 2 บรรทัด** (`gap: 4px` ใน `.brand-ext-text`) และ
    **ไม่ขีดเส้นใต้เมื่อเอาเมาส์วาง** (ผู้ใช้สั่ง 24 พ.ย. 2569)
  - สไตล์อยู่ใน `<style>` ของ `App.vue` (ห้ามย้ายไป `theme.css`)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑰
- **ทำงานล่วงเวลา (OT)** (ผู้ใช้สั่ง 24 พ.ย. 2569)
  - หน้า `#/clock` มีปุ่ม **⏱ ทำงานล่วงเวลา** (สีฟ้า `#2563eb`) ต่อจากปุ่ม "ลงเวลาออกงาน"
  - **หน้าแรก (`#/home`)** ที่กล่อง "ยินดีต้อนรับ + ลงเวลา" มีปุ่มเดียวกัน (`#home-clock-ot`)
    · หน้าต่าง `#home-ot-in-btn` / `#home-ot-out-btn` (ใช้ `POST /time/overtime` เดียวกัน)
    · ใต้กล่องมีบรรทัด "⏱ ล่วงเวลาวันนี้: เข้า … • ออก …"
    · **การ์ด "⏱ ทำงานล่วงเวลา"** ในแถวการ์ดสถานะวันนี้ (อ่าน `overtime` จาก `GET /today-summary`)
      — คลิกดูรายชื่อ + เวลาเข้า/ออก (คอลัมน์ใน `TODAY_COLS.overtime`)
  - กดแล้วเปิดหน้าต่าง **"⏱ ลงเวลาทำงานล่วงเวลา"** มี 2 ปุ่ม
    · **⏱ ลงเวลาทำงานล่วงเวลา** (`#ot-in-btn`) → `POST /time/overtime {type:'in'}`
    · **🏁 ลงเวลาออกงานล่วงเวลา** (`#ot-out-btn`) → `{type:'out'}`
  - **กดได้ทุกวันยกเว้นเสาร์–อาทิตย์** (ตรวจทั้งหน้าเว็บ `isWeekend` และเซิร์ฟเวอร์ → 400)
    · กดเข้า/ออกได้ทุกเวลา · ไม่ผูกกับเวลาเข้างานปกติ
    · **ลงเวลาเข้างานแล้วแต่ยังไม่ออกงาน → ลงเวลาล่วงเวลาไม่ได้** (ผู้ใช้สั่ง 24 พ.ย. 2569)
      — เซิร์ฟเวอร์ตอบ 403 `กรุณาลงเวลาออกงานก่อน จึงจะลงเวลาทำงานล่วงเวลาได้`
      · หน้าเว็บ (`ClockPage` · `HomePage`) ปิดปุ่ม "ลงเวลาทำงานล่วงเวลา" (`otInBlocked`)
        และขึ้นบรรทัดเตือนในหน้าต่าง OT
      · **ยังไม่ได้ลงเวลาเข้างานเลย → ลงเวลาล่วงเวลาได้ตามปกติ**
    · ⚠️ ไม่ตรวจ GPS สำหรับ "ออกงานล่วงเวลา"
  - เก็บใน `time_records.ot_in` / `ot_out` ของวันนั้น (คอลัมน์ใหม่ + `COLUMN_MIGRATIONS`)
    · ไม่มีแถวของวันนั้นอยู่ → สร้างแถวใหม่ (มีแค่ ot_in)
    · ⚠️ **แถวที่มีแต่ `ot_in` (ยังไม่มี `clock_in`) ต้องเติม `clock_in` ลงแถวเดิม**
      ไม่ใช่ตอบ 400 "ลงเวลาเข้างานแล้ว" (เคยพังตอน `verify:pages` เพราะกดลงเวลาเข้าปกติ
      แล้วเจอแถว OT ของวันเดียวกัน)
  - **ลงเวลาเข้าล่วงเวลาใช้พิกัด GPS ชุดเดียวกับ "ลงเวลาเข้างาน"** (ผู้ใช้สั่ง 24 พ.ย. 2569)
    · ตรวจด้วย `validateClockGeo(lat, lng)` (ตัวช่วยเดียวกับ `/time/check` type=in)
      — ผ่านได้ถ้าอยู่ในรัศมีของสถานที่ใดสถานที่หนึ่งในหน้าตั้งค่าตำแหน่งที่ทำงาน
    · ไม่ส่ง lat/lng ตอนที่ตั้งพิกัดแล้ว → 400 · อยู่นอกรัศมี → 403
    · บันทึกที่มาตรวจในคอลัมน์ `ot_in_src` (เช่น `GPS (18.083460, 99.848050) · … (12 ม.)`)
    · **ลงเวลาออกล่วงเวลาไม่ต้องมีพิกัด** (เหมือนออกงานปกติ)
  - หน้าแรก: ปุ่ม OT + ปุ่มดูประวัติอยู่ใน `<span class="home-clock-extra">` เดียวกัน
    (`flex-wrap: nowrap`) → อยู่บรรทัดเดียวกันเสมอ (ผู้ใช้สั่ง 24 พ.ย. 2569)
    · **ปุ่มทั้ง 4 (เข้างาน · ออกงาน · ทำงานล่วงเวลา · ประวัติ) อยู่บรรทัดเดียวกัน**
      → override `.home-clock { max-width: 430px }` + `.home-clock-btns { flex-wrap: nowrap }`
      (theme.css ตั้ง 330px ซึ่งไม่พอ — ห้ามแก้ theme.css)
    · จอ < 560px ปล่อยให้ตัดบรรทัดได้ (กันปุ่มล้นออกนอกจอ)
  - **แสดงที่**
    · ใต้กล่องลงเวลา: "⏱ ทำงานล่วงเวลาวันนี้: เข้า … • ออก …"
    · คอลัมน์ "ล่วงเวลา" ในตาราง "บันทึกเวลาทำงานของเจ้าหน้าที่"
    · การ์ด **"⏱ ทำงานล่วงเวลา (N คน)"** บนหน้า `#/clock` (รายชื่อ + เวลาเข้า/ออก)
      และ stat card "ทำงานล่วงเวลา" ใน "ภาพรวมการลงเวลาวันนี้"
      · `/time/stats` คืน `overtime: [...]` + `overtimeCount` (เฉพาะฝั่ง สพป.)
  - เทสต์กันไว้ที่ `backend/scripts/test-overtime-clock.js` (ใช้ sim_today ตั้งวันทำการ/เสาร์)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑯
- **ภาพรวมการลงเวลาวันนี้ นับเฉพาะเจ้าหน้าที่ สพป.** (ผู้ใช้สั่ง 20 พ.ย. 2569)
  - `GET /time/stats` → `activeUsers` / `checkedIn` / `checkedOut`
    กรอง `COALESCE(user_group,'office') <> 'school'` ทั้ง 3 ค่า
  - โรงเรียนไม่ใช้ระบบลงเวลา → ไม่ควรถูกนับในการ์ด "เจ้าหน้าที่ทั้งหมด"
  - เทสต์กันไว้ที่ `backend/scripts/test-time-stats-scope.js` (ใน `npm run verify`)
- **"ไม่ได้ลงชื่อปฏิบัติงาน" หลังเวลา 17:01**
    - `/time/all?date=...` จะเพิ่มรายชื่อเจ้าหน้าที่ สพป. ที่ **ไม่มีบันทึกเวลา/ไปราชการ/ลา** ของวันนั้น
      เมื่อวันที่ดูเป็น **วันนี้และเวลาผ่าน 17:01** หรือเป็น **วันในอดีต** (วันนั้นจบแล้ว)
    - ยกเว้น `role = 'admin'` และเฉพาะผู้ที่สร้างบัญชีก่อน/ในวันนั้น (`LEFT(created_at,10) <= date`)
    - แถว: `work_site = "ไม่ได้ลงชื่อปฏิบัติงาน"` · `is_absent = 1` · ไม่มีเวลาเข้า/ออก · ไม่มีปุ่มแก้ไข/ลบ
    - หน้าเว็บแสดงป้ายสีแดงและ **จัดให้อยู่บนสุดของรายการ** (`sortNewestFirst` ยกแถว `is_absent` ขึ้นก่อน)
    - เทสต์กันไว้ที่ `backend/scripts/test-clock-absent-rows.js` (อยู่ใน `npm run verify`)
  - ⚠️ `verify:pages` ต้องจำลองตำแหน่ง GPS (`Browser.grantPermissions` +
    `Emulation.setGeolocationOverride`) ไม่งั้น headless Chrome ระบุตำแหน่งไม่ได้
    → เทสต์ "ลงเวลาเข้างานสำเร็จ" พังทั้งที่โค้ดถูก
  - เทสต์กันไว้ที่ `backend/scripts/test-clock-geo-sites.js` (อยู่ใน `npm run verify`)
- **เตือนลงเวลาทำงานผ่าน Telegram (อัตโนมัติ)**
  - วันจันทร์-ศุกร์ เวลา 08:20 น. → ส่งข้อความเตือนให้ลงเวลาเข้างาน
    ให้คนที่ยังไม่ลงเวลาเข้างานในวันนั้น (ส่วนตัว + สรุปให้ admin)
  - วันจันทร์-ศุกร์ เวลา 16:30 น. → ส่งข้อความเตือนให้ลงเวลาออกงาน
    ให้คนที่ลงเวลาเข้าแล้วแต่ยังไม่ออกงานในวันนั้น (ส่วนตัว + สรุปให้ admin)
  - ใช้ simulated clock (simdate) → ทดสอบด้วย sim_today ได้
  - ปิดได้ด้วย TELEGRAM_DISABLED=1 (เซิร์ฟเวอร์ทดสอบ) และเคารพค่านี้
  - จำวันที่ส่งล่าสุดใน settings (`clock_reminder_in_last` / `clock_reminder_out_last`)
    เพื่อกันส่งซ้ำเมื่อเซิร์ฟเวอร์รีสตาร์ท
  - เฉพาะเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา) ที่ยังใช้งานอยู่ และมี Telegram ตั้งค่าไว้
  - โค้ดอยู่ที่ `backend/lib/clock-reminder.js` · เริ่มทำงานจาก `server.js` (startClockReminders)
- **วันลา (leave_requests.days) รองรับครึ่งวัน**
  - คอลัมน์ `days` เป็น **DOUBLE** (เดิม int) → เก็บ 0.5 ได้
    (`migrate()` แปลงให้อัตโนมัติตอนบูต · เช็ค `DATA_TYPE` ก่อน ไม่ทำซ้ำ)
  - `last_leave_days` เป็น DOUBLE ด้วย เพื่อให้ "ลาครั้งสุดท้าย" แสดง 0.5 ได้
  - หน้าเว็บ `LeaveForm.vue` ช่อง "มีกำหนด" รับ `min=0.5 step=0.5` + datalist 0.5/1/1.5/…
  - ใช้ `Number()` ไม่ใช่ `parseInt()` (parseInt ทำให้ 0.5 → 0 แล้วตกไปเป็น 1)
  - ยอดคงเหลือคิดจาก `SUM(days)` ของรายการที่อนุมัติแล้ว → 0.5 หักถูกอัตโนมัติ
- **ใบลา: "วันลาพักผ่อนสะสม" ต้องเป็นยอดของผู้ขอลา + ปีของใบลา** (ผู้ใช้แจ้ง 16 พ.ย. 2569)
  - อาการ: ใบลาพักผ่อน 76/2570 แสดง "สะสม 5 วัน" แต่ยอดจริงของครูคือ 20 วัน (ปีงบประมาณ 2570)
  - สาเหตุ: `LeaveDoc.vue` เรียก `GET /my-leave-balance` **โดยไม่ส่ง userId/year**
    → เซิร์ฟเวอร์ใช้ `req.user.id` (ผู้เปิดดู) และปีงบประมาณปัจจุบัน
    → ผู้อนุมัติ/admin เปิดใบลาจึงเห็นยอดของตัวเอง
  - แก้: `GET /my-leave-balance?userId=&year=`
    · `targetId = Number(req.query.userId) || req.user.id`
    · ตรวจสิทธิ์ด้วย `canViewLeaveBalanceOfUser()` — ตัวเอง · admin · `can_approve`
      · ผู้อนุมัติในสายลาของคนนั้น (`leaveChainLevels` + `leaveApproverIdsFor`) · นอกนั้น 403
    · คืน `userId` ของเจ้าของยอดมาด้วย
  - หน้าเว็บ: `fiscalYearBE(date_from)` → ต.ค. = ปีถัดไป (ปีงบประมาณ) แล้วส่ง `userId` + `year`
  - เทสต์กันไว้ที่ `backend/scripts/test-leave-balance-user.js` (ยิง API · เทียบ 2570=20/2569=5)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑩
- **แท็บ "วันลาพักผ่อนสะสม" มี "เจ้าหน้าที่วันลาพักผ่อนสะสม"** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - ปุ่ม **👤 เจ้าหน้าที่วันลาพักผ่อนสะสม** อยู่บนหัวแท็บ (เห็นเฉพาะ admin)
    เปิดหน้าต่าง `LeaveBalanceStaff.vue` → มีตัวเลือกเจ้าหน้าที่ + ปุ่ม "＋ เพิ่ม"
    กดเพิ่มได้หลายคน · ลบออกได้ทีละคน (บันทึกทันที)
  - รายชื่อเก็บใน `settings` key **`leave_balance_staff`** (JSON array ของ user id)
    endpoint: `GET /leave-balance-staff` (ทุกคนเรียกได้ — คืน `canView/canEdit/isAdmin`
    + รายชื่อ/ผู้สมัครเฉพาะ admin) · `PUT /leave-balance-staff` (admin เท่านั้น)
  - **สิทธิ์แก้ไข (ปุ่ม ✎)** = admin หรือ "เจ้าหน้าที่วันลาพักผ่อนสะสม" เท่านั้น
    `canEditLeaveBalance()` — **ไม่ใช้ `can_approve`/ผู้ตรวจสอบแล้ว** (ตามคำสั่งผู้ใช้)
  - **สิทธิ์ดูตาราง** ยังเหมือนเดิม = admin · can_approve · ผู้ตรวจสอบขั้นที่ 1 (ทั้ง 2 กลุ่ม)
    · เจ้าหน้าที่วันลาพักผ่อนสะสม → `canViewLeaveBalance()`
  - ⚠️ GET ใช้ `canViewLeaveBalance` · PUT ใช้ `canEditLeaveBalance` — แยกกันชัดเจน
    (เคยเจอบั๊ก: เห็นปุ่มแต่กดบันทึกแล้ว 403 เพราะสองฝั่งใช้เงื่อนไขไม่ตรงกัน)
  - แท็บนี้แสดงเมื่อ `isAdmin || isLeaveStaff || canView` (เจ้าหน้าที่วันลาพักผ่อนสะสมเห็นแท็บได้)
  - เทสต์กันไว้ที่ `backend/scripts/test-leave-balance-perm.js` (ตรวจซอร์ส)
    และ `backend/scripts/test-leave-balance-staff.js` (ยิง API จริง · 17 ข้อ) — อยู่ใน `npm run verify`
- **ตาราง "วันลาพักผ่อนสะสม" แสดงเฉพาะเจ้าหน้าที่ สพป.** (ผู้ใช้สั่ง 15 ธ.ค. 2569)
  - `GET /leave-balances` เพิ่มเงื่อนไข `COALESCE(user_group,'office') <> 'school'`
    → ไม่มีแถวของเจ้าหน้าที่สถานศึกษาในตาราง (ทุกปีงบประมาณ)
  - โรงเรียนไม่ใช้ระบบวันลาพักผ่อนสะสม (บัญชีสถานศึกษาไม่เห็นแท็บนี้อยู่แล้ว)
  - `hasDataAny` คิดจากรายชื่อที่แสดง (เจ้าหน้าที่ สพป.) เท่านั้น
  - `LeaveStats` / `LeaveStatsExport` กรองฝั่งหน้าเว็บอยู่แล้ว → ผลตรงกัน
  - เทสต์เพิ่มใน `backend/scripts/test-leave-balance-staff.js` (สร้างบัญชีสถานศึกษาแล้วตรวจว่าไม่โผล่)
- **หน้า ✎ แก้ไขเวลาลงเวลา: เพิ่มส่วน "สถานที่ทำงาน" และ "หมายเหตุ"** (ผู้ใช้สั่ง 18 ธ.ค. 2569)
  - หน้า `#/clock` หน้าต่าง **"✎ แก้ไขเวลาลงเวลา"** (`ClockPage.vue`) เพิ่ม 2 ช่องต่อจากเวลาเข้า/ออก:
    · **สถานที่ทำงาน** (`#tt-site` input + `<datalist id="tt-site-list">`
      แนะนำชื่อสถานที่ 2 แห่งจาก `WORK_SITE_NAMES` ใน `src/lib/clock-geo.js` · พิมพ์เองได้)
      · เติมค่าเริ่มต้นจาก `workSiteLabel(r)` (ค่าที่แก้ไว้ หรือชื่อจากพิกัด GPS เดิม)
    · **หมายเหตุ** (`#tt-note` textarea `rows=3` `maxlength=500` · เติมจาก `r.note`)
  - `saveEdit()` ส่ง `work_site` + `note` ไปกับ `PUT /time/:id`
  - เซิร์ฟเวอร์ (`routes/ops.js`):
    · `PUT /time/:id` รับ `work_site`, `note` — **ไม่ส่งฟิลด์มา = คงค่าเดิม** (รองรับการเรียกแบบเดิม)
      · ส่งค่าว่าง/null = ล้างค่า · ตัดความยาวไม่เกิน 500 ตัวอักษร
    · ตาราง `time_records` มีคอลัมน์ **`work_site`** (`MEDIUMTEXT utf8mb4_bin` · `SCHEMA_SQL` + `COLUMN_MIGRATIONS`)
      · `withWorkSite(row)` ใช้ `work_site` ที่แก้ไว้ก่อน แล้วจึง fallback `siteNameFromSrc(clock_in_src)`
        → ล้าง `work_site` แล้วกลับไปแสดงชื่อสถานที่จาก GPS เดิม
    · `/time/report` (`buildReportRows`) ดึง `t.work_site, t.note` มาด้วย — หน้า/Excel รายงานแสดงสถานที่ที่แก้
  - เทสต์: `backend/scripts/test-clock-edit-site-note.js` (17 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [75]
- **หน้าผู้ดูแลระบบ "🛡️ ความปลอดภัย & สำรองข้อมูล" (ผู้ใช้สั่ง 21 ธ.ค. 2569)**
  · อยู่เป็นแท็บที่ 7 ในหน้าเมนู `☺ เจ้าหน้าที่ในสำนักงาน` (`StaffPage.vue` · admin เท่านั้น)
    (`tab = 'security'` · URL `#/staff?tab=security`) → component `SecurityAdminPanel.vue`
  · ปุ่ม/ฟังก์ชัน:
    - **💾 สำรองข้อมูลทันที** (`#sec-backup-btn`) → ก่อนเรียก API มี `UI.confirm` แจ้งเตือน
      แสดง **ชื่อชุดสำรอง** (`YYYYMMDD-HHMMSS-manual-ui`) + **รายชื่อไฟล์ที่จะสำรอง**
      (`db.sql.gz`, `uploads.tar.gz`, `public_html.tar.gz`, `backend.env`, `meta.env`, `SHA256SUMS`,
      `code-<commit>.tar.gz`) → ตกลงแล้วจึง `POST /maintenance/backup` → `scripts/backup.sh --label manual-ui`
    - **🔎 ตรวจไฟล์ในเซิร์ฟเวอร์** (`#sec-check-offline`) → `POST /maintenance/security-check {online:false}`
    - **🌐 ตรวจเว็บจริง (HTTPS + headers)** (`#sec-check-online`) → `{online:true}` → ใช้ `P2_SITE_URL`
      (ค่าเริ่มต้น `https://p2-smart.phrae2.go.th`)
    - **↩ ย้อนกลับระบบ** (`#sec-rollback-snapshot`, `#sec-rollback-mode`, `#sec-rollback-env`,
      `#sec-rollback-confirm`, `#sec-rollback-btn`) → `POST /maintenance/rollback`
      · body `{snapshot, mode:'all'|'data'|'code', withEnv, confirm:'ROLLBACK'}`
      · ต้องติ๊กยืนยันก่อน (ปุ่ม disabled ถ้ายังไม่ติ๊ก) + ต้องมี `confirm='ROLLBACK'` ที่เซิร์ฟเวอร์
      · เรียก `scripts/rollback.sh --snapshot ... --all/--data-only/--code-only --yes --no-restart`
      · หลังตอบ response ถ้าอยู่ใต้ pm2 (`pm_id`/`PM2_HOME`) → `schedulePm2Restart(2500)` สั่ง `pm2 restart ph2-api --update-env`
        (ปิดได้ด้วย `P2_ROLLBACK_RESTART=0`) · หน้าเว็บ reload เองใน ~5 วินาที
    - **🗑 ลบชุดสำรอง** (`button.sec-del-backup` ต่อแถว) → `DELETE /maintenance/backups/:name`
      · กดแล้วมี `UI.confirm` เตือนก่อนลบ (ระบุชื่อ/วันที่/ขนาด + แจ้งว่ากู้คืนไม่ได้)
      · ตกลงแล้วลบโฟลเดอร์ชุดสำรองจริงบนดิสก์ (`fs.rmSync recursive`) + อัปเดต `latest` ไปชุดใหม่สุดที่เหลือ
      · กัน `latest`/path traversal/symlink · admin เท่านั้น · ใช้ lock เดียวกับงาน maintenance อื่น
    - **🚨 ตรวจเหตุฉุกเฉิน** (`#sec-incident-scan`) → `POST /maintenance/incident-scan`
      · รัน `scripts/incident-scan.sh` (อ่านอย่างเดียว) ตรวจไฟล์/process/pm2/เครือข่าย/cron/startup/SSH/DB
      · ถ้าพบผิดปกติ (ไม่ใช่ dry-run) → `telegram.notifyIncidentScan(result)` แจ้ง admin ทุกคนที่ตั้ง Telegram
      · บันทึกผลล่าสุดที่ `~/p2-backups/last-incident-scan.txt` (600) · `status` คืน `scripts.incidentScan` + `incidentReport`
    - **🚪 ออกจากระบบทุกเครื่องอื่น** (`#sec-clear-sessions`) → `POST /maintenance/clear-sessions`
      · `DELETE FROM sessions WHERE token <> current` + ล้าง `document_unlocks` อื่น (คง session เครื่องนี้)
    - แสดงตาราง backup (`#sec-backups-table`), กล่องผลลัพธ์ (`#sec-output`), รายงาน deploy ล่าสุด,
      ผลการตรวจเหตุฉุกเฉินล่าสุด และคำบรรยายขั้นตอนใช้งานในหน้า
  · Backend: `backend/lib/maintenance.js`
    · `listBackups()` อ่าน `meta.env` จาก `~/p2-backups/YYYYMMDD-HHMMSS-*` **ไม่คืนเนื้อหา `.env`/รหัสผ่าน**
    · `runScript(scriptName, args, opts)` allowlist แค่ `backup.sh`, `rollback.sh`, `security-check.sh`, `incident-scan.sh`
      · ใช้ `spawn(bashBin(), [scriptPath, ...args])` **ไม่ผ่าน shell** → กัน command injection
      · ตั้ง env `P2_APP_DIR`, `P2_WEB_DIR`, `P2_BACKUP_ROOT` · รวม output จำกัด 200KB · timeout 180s (ปรับได้)
      · `P2_BASH_BIN` ใช้ระบุ bash (ค่าเริ่มต้น `/bin/bash` บน Linux)
    · `P2_MAINTENANCE_DRY_RUN=1` → คืนผลจำลองไม่รันสคริปต์จริง (เซิร์ฟเวอร์ทดสอบใน `verify.js` ตั้งค่านี้ไว้)
    · `isValidSnapshotName()` กัน `../`/อักขระอันตราย · `normalizeMode()` รับเฉพาะ `all|data|code`
  · API (`backend/routes/admin.js`, `auth.requireAdmin` ทุกตัว):
    - `GET /maintenance/status` → `{dryRun, siteUrl, backups, latestBackup, report, incidentReport, manifestExists, scripts, busy}`
    - `POST /maintenance/backup`
    - `POST /maintenance/security-check`
    - `POST /maintenance/rollback`
    - `POST /maintenance/incident-scan` (ตรวจเหตุฉุกเฉิน; บันทึกผล + แจ้ง Telegram เมื่อผิดปกติ)
    - `DELETE /maintenance/backups/:name` (ลบชุดสำรอง 1 ชุด; กัน `latest`, ตรวจรูปแบบชื่อ, อัปเดต symlink `latest`)
    - `POST /maintenance/clear-sessions`
    · มี lock `maintenanceBusy` กันรันซ้อน → ตอบ 409 "มีงาน ... กำลังทำงานอยู่"
  · `scripts/rollback.sh` เพิ่ม `--no-restart` (ข้าม pm2 restart + health check — ให้ route เป็นผู้ restart หลังตอบ response)
  · เทสต์: `backend/scripts/test-maintenance-api.js` (dry-run; helper + API + auth) อยู่ใน `npm run verify`
    · `verify-vue-pages.mjs`: StaffPage เป็น 7 แท็บ + ทดสอบคลิกแท็บ security เห็นปุ่มครบ
    · `frontend/scripts/check-form-wiring.mjs` หัวข้อ [78]
- **หน้าตรวจสอบคำขอลาพักผ่อน: ข้ามผู้อนุมัติขั้นต้น + เอาตัวเลือกตำแหน่งออกจากหน้าอนุมัติขั้นต้น** (ผู้ใช้สั่ง 18 ธ.ค. 2569)
  - **หน้าตรวจสอบคำขอลาพักผ่อน (`LeaveReview.vue` · `leave_type = 'ลาพักผ่อน'`)**
    · เพิ่มส่วน **ข้ามผู้อนุมัติขั้นต้น** (`#lv-skip-level2` checkbox · เดิมแสดงเฉพาะ `isVacation`)
      · **แก้ 28 ธ.ค. 2569**: แสดงทุกประเภทการลา รวมคำขอลาป่วย ลากิจ ลาคลอด (ทำงานเหมือนลาพักผ่อน)
    · ติ๊กแล้วส่วนเลือกจะเปลี่ยนหัวข้อจาก **เลือกผู้อนุมัติขั้นต้น** เป็น **เลือกผู้อนุมัติ**
      และดึงรายชื่อจากคอลัมน์ **❸ ผู้อนุมัติ** (level=3) แทนคอลัมน์ ❷ (level=2)
    · กด **● ตรวจสอบแล้ว** → ส่ง `skip_level2: true` + `chosen_level3_id` ไปกับ `PUT /leaves/:id/review`
      → ส่งคำขอไปยัง **ผู้อนุมัติ (ขั้น 3)** ที่เลือกทันที (ข้ามอนุมัติขั้นต้น)
    · ต้องเลือกผู้อนุมัติเสมอเมื่อติ๊กข้ามขั้นต้น · ถ้าเปลี่ยนติ๊กจะล้างค่าที่เลือกและโหลดรายชื่อใหม่
  - **ฐานข้อมูล/เซิร์ฟเวอร์**
    · `leave_requests.skip_level2` (`INT NOT NULL DEFAULT 0` · `SCHEMA_SQL` + `COLUMN_MIGRATIONS`)
    · `leaveLevelsForRequest()`: ถ้า `skip_level2 = 1` → ตัดขั้น 2 ออกจากสาย แล้วเติมขั้น 3 ตาม `chosen_level3_id`
      → สายเป็น `[1,3]` (แม้ค่าตั้งรายคนจะเป็น `[1,2,3]` หรือ `[1]`)
    · `leaveApproverIdsForRequest()`: ขั้น 2 ที่ถูกข้าม = ไม่มีผู้อนุมัติ · ขั้น 3 = เฉพาะคนที่เลือก
    · `PUT /leaves/:id/review`: รับ `skip_level2` + `chosen_level3_id`
      · **ใช้ได้ทุกประเภทการลา** (แก้ 28 ธ.ค. 2569 — เดิมจำกัดเฉพาะลาพักผ่อน) · ต้องเลือกและต้องอยู่ในคอลัมน์ ❸ (ไม่งั้น 400)
      · บันทึก `skip_level2 = 1, chosen_level2_id = NULL, chosen_level3_id = ...`
      · `row` ที่คืนมี `skip_level2`, `chosen_level3_id`, `chain = [1,3]`
    · `/my-pending`, Telegram (`notifyLeaveNextLevel`), การ์ด/ปุ่มในหน้า `#/leave` ใช้สาย `[1,3]` ตามเดิม
  - **หน้าอนุมัติขั้นต้น (`LeaveApproveNote.vue`)**
    · **เอาส่วน "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต" (`#lv-level1-position`) ออกแล้ว**
      · ไม่มี `approvePositionOptions` / `position` ในหน้าต่างนี้ · `emit('confirm')` ส่ง `{ note, chosen_level3_id }`
      · (การส่ง `position` ไปกับ `PUT /leaves/:id/approve` จากหน้าอื่นยังทำงานเหมือนเดิม)
  - เทสต์: `backend/scripts/test-leave-vacation-skip-level2.js` (เพิ่มข้อ ⑤ ทดสอบลาป่วย/ลากิจ/ลาคลอด · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [76] และ [91]
- **ส่งต่อคำขอลาไปยังผู้อนุมัติที่เลือกได้** (ผู้ใช้สั่ง 18 ธ.ค. 2569)
  - **หน้าตรวจสอบคำขอลา (`LeaveReview.vue`)** — ปุ่ม `▭ ตรวจสอบ` ของทั้งแท็บ
    `🤒 ขออนุญาตลาป่วย ลากิจ ลาคลอด` · `🏖️ ขออนุญาตลาพักผ่อน` (สพป.) และ
    `🏫 ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)`
    · เพิ่มส่วน **เลือกผู้อนุมัติขั้นต้น** (`#lv-level2-approver`)
    · รายชื่อจาก `GET /leave/approver-candidates?scope=office|school&level=2`
      = คอลัมน์ **❷ ผู้อนุมัติขั้นต้น** ของ `⊛ เจ้าหน้าที่การลาของ สพป.แพร่ เขต 2 (3 ลำดับ)`
      (`leave_approvers`) หรือ `⊛ เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ)` (`leave_approvers_school`)
    · เลือกแล้วส่ง `chosen_level2_id` ไปกับ `PUT /leaves/:id/review` → บันทึกที่
      `leave_requests.chosen_level2_id` → คนที่เลือกเป็น **ผู้อนุมัติขั้นต้น (ขั้น 2)** ของคำขอใบนั้น
    · ถ้าสายที่ตั้งไว้ไม่มีขั้น ❷ → `leaveLevelsForRequest()` เพิ่มขั้น 2 ให้อัตโนมัติ
      (เช่นตั้ง ❶ อย่างเดียว + เลือกผู้อนุมัติขั้นต้น → สายเป็น [1,2])
  - **หน้าอนุมัติขั้นต้น (`LeaveApproveNote.vue`)** — ปุ่ม `● อนุมัติขั้นต้น` (ขั้น 2)
    · เพิ่มส่วน **เลือกผู้อนุมัติ** (`#lv-final-approver`) รายชื่อจาก
      `GET /leave/approver-candidates?...&level=3` = คอลัมน์ **❸ ผู้อนุมัติ** ของหน้าเดียวกัน
      (ตามกลุ่มผู้ขอ)
    · ~~เพิ่มตัวเลือกตำแหน่ง (`#lv-level1-position`)~~ → **เอาออกแล้ว 18 ธ.ค. 2569** (ดูหัวข้อล่าสุด)
    · เลือกแล้วส่ง `chosen_level3_id` + `position` ไปกับ `PUT /leaves/:id/approve` →
      บันทึก `leave_requests.chosen_level3_id` → คนที่เลือกเป็น **ผู้อนุมัติขั้นสุดท้าย (ขั้น 3)**
      · ถ้าสายที่ตั้งไว้มีแค่ [1,2] → เลือกผู้อนุมัติแล้วเพิ่มขั้น 3 → สายเป็น [1,2,3]
      · ไม่เลือก = ใช้สายเดิมตามที่ตั้งไว้ (เหมือนเดิม)
    · ต้องเลือกก่อนยืนยันเมื่อมีรายชื่อให้เลือก (UI.toast เตือน) · ถ้าไม่มีรายชื่อให้เลือกแสดงคำแนะนำให้ไปตั้งค่า
  - **สิทธิ์/สายของคำขอใบนั้น** (`backend/lib/approvals.js`)
    · `leaveLevelsForRequest(row)` = สายตั้งไว้รายคน + ขั้นที่ถูกเลือก (`chosen_level2_id`/`chosen_level3_id`)
    · `leaveApproverIdsForRequest(row, level)` → ขั้นที่มีคนถูกเลือกคืนเฉพาะคนนั้น
      (คนเดิมในสายกดไม่ได้ → 403) · ไม่งั้นคืนค่าตั้งเดิม `leaveApproverIdsFor`
    · `leaveApproverCandidates(scope, level)` รวม id จากคอลัมน์ ❷/❸ (unique) เฉพาะผู้ใช้ active
      เรียงตามชื่อ · ใช้ทั้ง endpoint และตรวจสอบตอนบันทึก (เลือกคนนอก/ผิดกลุ่ม → 400)
    · ตรวจสิทธิ์ตอน `review` / `approve` / `reject` ใช้ helper เหล่านี้
    · `GET /leaves` คืน `chain` ตามคำขอใบนั้น + `chosen_level2_id` / `chosen_level3_id`
    · `/my-pending` (`routes/ops.js`) นับตามสายของคำขอ + ผู้อนุมัติที่ถูกเลือก
    · `telegram.notifyLeaveNextLevel()` ส่งถึงคนที่ถูกเลือก (ขั้น 2/3)
  - **หน้าเว็บ `LeavePage.vue`**
    · `myLevels()` / ตัวกรองรายการ: ถ้าคำขอมี `chosen_level2_id`/`chosen_level3_id`
      → ปุ่ม/การมองเห็นขั้นนั้นเป็นของคนที่ถูกเลือกเท่านั้น (admin ยังเห็นทั้งหมด)
    · ส่ง `:scope="current === 'general-school' ? 'school' : 'office'"` ให้ `LeaveReview`
      และ `LeaveApproveNote` · ส่ง `chosen_level3_id` ไปกับ `PUT /leaves/:id/approve`
  - เทสต์: `backend/scripts/test-leave-choose-approver.js` (29 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [74]
- **snapshot ตัวตนเจ้าหน้าที่ ณ เวลาที่ยื่น/อนุมัติ** (ผู้ใช้สั่ง 15 ธ.ค. 2569)
  - **เปลี่ยนลายเซ็น/ชื่อ/ตำแหน่งภายหลัง → เอกสารเก่าต้องไม่เปลี่ยน**
  - **ลบเจ้าหน้าที่ออกจากระบบ → คำขอ/เอกสารเก่าต้องอยู่ครบ** (ไม่ถูกลบตาม)
  - กลไก: `backend/lib/user-snapshot.js` → JSON ในคอลัมน์ `requester_snapshot`
    (schema + `COLUMN_MIGRATIONS` ของ `leave_requests` · `travel_requests` · `memos` ·
    `room_bookings` · `vehicle_bookings` · `time_records` · `disasters`)
    · เก็บ `title · full_name · first_name · last_name · position · workplace · signature · user_group · school_code`
      + `delegate` (ผู้รับมอบหมายงานในใบลา · เก็บตอน POST/PUT `/leaves`)
    · บันทึกตอน `POST /leaves` · `POST /travel` · `POST /memos` · `POST /vehicle-bookings` ·
      `POST /room-bookings` · `POST /incidents` · `POST /time/check` / `/time/overtime`
    · endpoint ที่อ่านรายการใช้ **`LEFT JOIN users`** + `applyRequesterSnapshot()` ทับค่า
      (แถวเก่าที่ยังไม่มี snapshot → ใช้ข้อมูลจาก `users` เหมือนเดิม)
  - ผู้อนุมัติ: `approveRequest()` เก็บ `title · first_name · last_name · position · workplace · signature`
    ใน `approval_data[]` อยู่แล้ว · เอกสาร (`LeaveDoc`/`TravelDoc`/`VehicleDoc`/`MemoDoc`) ใช้ snapshot ก่อน
    · `GET /vehicle-bookings/:id/document` ใช้ snapshot ของผู้ขอ + ผู้อนุมัติก่อน `users` ปัจจุบัน
  - **ลบเจ้าหน้าที่ (`cleanup.purgeUser`)**: ลบแค่ `sessions` · `vehicle_notices` ·
    `user_leave_balances` · `document_staff` · `document_reads` + เอาออกจาก settings
    — **ห้ามลบ** `leave_requests` · `travel_requests` · `memos` · `room_bookings` ·
    `vehicle_bookings` · `time_records` · `disasters` · **ห้ามลบไฟล์ลายเซ็น** (`admin.js`)
  - เทสต์: `backend/scripts/test-user-snapshot.js` (อยู่ใน `npm run verify`) +
    `frontend/scripts/check-form-wiring.mjs` หัวข้อ [64]
- **คืนลายเซ็นเก่าที่หายไปใน `public/uploads` (เช่น `staff/3501500061115_signature.jpg` ของนายวิริยะ วรายุ)**
  - อาการ: เอกสารเก่า (ใบลา/ไปราชการที่อนุมัติก่อนหน้า) ขึ้นรูปลายเซ็นแตก เพราะ `approval_data[].signature`
    ยังอ้าง path เดิมที่หายไปตอนโฟลเดอร์ `backend/public/uploads/` ถูกล้าง (21 ต.ค.)
  - แก้: เก็บไฟล์สำเนาไว้ใน git ที่ **`backend/assets/recovered-uploads/`** (mirror path ใต้ `public/uploads/`)
    → `scripts/deploy-remote.sh` ขั้น 3.5 คัดลอกเข้า `backend/public/uploads/` **เฉพาะเมื่อปลายทางยังไม่มีไฟล์**
    (ไม่ทับลายเซ็นปัจจุบัน เช่น `staff/<เลขบัตร>_signature.png` — `users.signature` ไม่ถูกแก้)
  - เคสจริง: `backend/assets/recovered-uploads/staff/3501500061115_signature.jpg`
    (ผู้ใช้ส่งไฟล์ลายเซ็นใหม่มาแทนที่ไฟล์เก่าที่หาย — ใช้กับ 23 รายการที่ `approval_data` อ้าง `.jpg` เดิม)
  - ⚠️ ห้ามใส่ไฟล์ลง `backend/public/uploads/` ตรง ๆ ใน git (`.gitignore` ห้ามไว้) — ใช้ `assets/recovered-uploads/` เท่านั้น
- **ฟอร์มยื่นคำลาของสถานศึกษาแยกจาก สพป.**
  - `LeavePage` ส่ง `:scope="current === 'general-school' ? 'school' : 'office'"` ให้ `LeaveForm`
  - หน้าต่างของสถานศึกษา: **"🤒 ยื่นคำลาป่วย ลากิจ ลาคลอด (สถานศึกษา)"**
    (ฟิลด์เหมือนของ สพป. ทุกอย่าง)
- **ประเภทการลา "ลาบวช" ในช่อง "เรื่อง"** (ผู้ใช้สั่ง 25 พ.ย. 2569)
  - **`LeaveForm` ช่อง "เรื่อง" เหลือ 3 ประเภทตามแบบฟอร์ม: ลาป่วย · ลากิจ · ลาคลอดบุตร**
    (ผู้ใช้สั่ง 27 พ.ย. 2569: เอา "ลาบวช" และ "การลาไปช่วยเหลือภริยาที่คลอดบุตร" ออก)
    · `BASE_TYPES` = 3 ประเภท · `TYPES` เป็น computed: ถ้าเปิดแก้ไขคำขอเก่าที่ใช้ประเภทเดิม
      จะแสดงประเภทนั้นให้ด้วย (ไม่ให้ระบบเปลี่ยนประเภทของคำขอเดิมโดยไม่ตั้งใจ)
    · ตารางสถิติในฟอร์มแสดงแถว "บวช"/"ช่วยเหลือภริยา" เฉพาะเมื่อมีข้อมูลหรือกำลังแก้ไขคำขอเก่า
  - **ข้อมูลย้อนหลังยังรองรับทั้ง 2 ประเภท** — `GET /leave-stats` / `GET /leave-last`,
    หน้าตรวจสอบคำขอลา (`LeaveReview`), ใบลา (`LeaveDoc`), สถิติ (`LeaveStats`) และ Excel
    ยังมีคอลัมน์/แถวของทั้งสองประเภท (ลบออกจะทำให้ใบลาเก่าแสดงตัวเลขผิด)
  - เลือกลาบวชแล้วมีช่อง **"เนื่องจาก"** (`showReason` รวม 'ลาบวช') และตารางสถิติในฟอร์มมีแถว **"บวช"**
  - `GET /leave-stats` นับ 'ลาบวช' ด้วย (`types` ใน `routes/requests.js`) → `usedOf('ลาบวช')` มีค่า
  - `GET /leave-last` รวม 'ลาบวช' ในรายการ "ลาครั้งสุดท้าย"
  - หน้าตรวจสอบคำขอลา (`LeaveReview`) มีคอลัมน์ "บวช" (`TYPES` + `HEAD.monk`)
  - ใบลา (`LeaveDoc`) แสดง "เนื่องจาก" ของลาบวช และมีแถว "บวช" ในตารางสถิติ
  - หน้าสถิติการลา (`LeaveStats`) + ไฟล์ Excel (`LeaveStatsExport`) มีคอลัมน์ **"ลาบวช (วัน)"**
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑱ (ตรวจครบทุกไฟล์)
- **ป้ายแจ้งเตือนบนการ์ด "ขออนุญาตลา" ต้องนับตามสายรายคน**
  - นับเฉพาะคำขอที่ **ฉันเป็นผู้อนุมัติของขั้นถัดไป "ของผู้ขอคนนั้น"**
    (`leaveChainLevels(requesterId)` + `leaveApproverIdsFor(requesterId, level)`)
  - ⚠️ **ห้ามใช้ `countAwaiting('leave_requests', getUserSystemLevels(...))`**
    เพราะ `getUserSystemLevels` flatten รายชื่อทุกคนทุกระดับ
    → ถ้าฉันเป็นผู้อนุมัติของ "บางคน" ระบบจะนับคำขอ pending ของทุกคนที่ขั้นตรงกัน
    → ป้ายขึ้นเกินจริง (เจอจริง: ป้ายขึ้น 2 แต่ในรายการมี 1)
  - admin ยังเห็นครบทุกคำขอ (bypass)
  - ใช้สูตรเดียวกับหน้า `#/leave` (`myLevels` + `nextLevelOf`) → ตัวเลขตรงกันเสมอ
  - เทสต์กันไว้ที่ `backend/scripts/test-leave-badge-count.js` (อยู่ใน `npm run verify`)
- **หน้าต่าง "เขียนบันทึกข้อความ": ช่อง "เรียน" พิมพ์แก้ได้** (ผู้ใช้สั่ง 17 พ.ย. 2569)
  - `MemoForm.vue` — `toText` ค่าเริ่มต้น `ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2`
  - **เลิกใช้ `readonly`** (เดิมล็อกค่าตายตัว) — พิมพ์/แก้ข้อความเองได้
  - ค่าที่กรอกถูกส่งเป็น `to_text` ไปกับฟอร์ม และแสดงใน `MemoDoc`
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑪
- **"เรียนเสนอ" ของบันทึกข้อความ — เลือกผู้อนุมัติขั้นที่ 2 แล้วส่งถึงคนนั้น** (ผู้ใช้สั่ง 27 พ.ย. 2569)
  - หน้าต่าง **"● อนุมัติบันทึกข้อความ"** ขั้นที่ 1 มีช่อง **"เรียนเสนอ"**
    · ตัวเลือก = ผู้อนุมัติขั้นที่ 2 ตามลำดับขั้นรายบุคคลของ "ผู้จัดทำ" (มาก่อน)
      + **ทุกคนที่ถูกกำหนดในคอลัมน์ขั้นที่ 2** ของหน้า "+ เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ)"
      + fallback ลำดับรวมเดิม (`GET /memo/approvers` → `perPerson` / `approvers`)
    · `MemoDecide.loadApproverOptions()` ตัดรายชื่อซ้ำ และใช้ chain snapshot ถ้ามี
  - เซิร์ฟเวอร์ (`PUT /memos/:id/approve`): `level2Ids` = สายผู้จัดทำ + `memoLevelCandidates(2)`
    (ทุกคนในคอลัมน์ขั้นนั้น) · เลือกคนนอก → 400
    · บันทึก `next_approver_id` + `next_approver_name` → **ส่งเรื่อง/แจ้งเตือน Telegram ไปที่คนนั้น**
      (`notifyMemoForwarded`) · ขั้นที่ 2 ที่เลือก "ผ่านเรื่อง" ใช้หลักเดียวกันกับขั้นที่ 3
  - **`MemosPage.canDecideRow()` ต้องตรงกับเซิร์ฟเวอร์** — เดิมดูแค่ `approvers` (ลำดับรวม)
    ทำให้ผู้อนุมัติที่ตั้งเป็นรายคนไม่เห็นปุ่มอนุมัติ ตอนนี้เช็ค `perPerson[ขั้น][ผู้จัดทำ]`
    และ `next_approver_id` ด้วย
  - เทสต์กันไว้ที่ `backend/scripts/test-memo-next-approver.js` (9 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉘
- **ผู้จัดทำที่มีชื่อในคอลัมน์ "ขั้นที่ 1" เขียนบันทึกเอง → เริ่มพิจารณาที่ขั้นที่ 2** (ผู้ใช้สั่ง 1 ธ.ค. 2569)
  - เงื่อนไข: ผู้ใช้ที่เขียนเป็น **ผู้อนุมัติขั้นที่ 1** ของหน้า
    "+ เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ)" (มีชื่อในคอลัมน์ขั้นที่ 1 ของใครก็ได้
    หรืออยู่ในลำดับรวมขั้นที่ 1) → อนุมัติเรื่องของตัวเองไม่ได้
  - **ช่อง "ส่งบันทึกข้อความถึง"** แสดงตัวเลือก **ขั้นที่ 2 เท่านั้น** + ข้อความ
    "คุณเป็นผู้อนุมัติขั้นที่ 1 → บันทึกนี้จะเริ่มพิจารณาที่ขั้นที่ 2 ทันที (ข้ามขั้นที่ 1)"
    (`#memo-skip-level1` · `MemoForm.startsAtLevel2`)
  - เซิร์ฟเวอร์ (`POST /memos` · `PUT /memos/:id`): `memoBuildChain()` สร้าง chain snapshot
    โดยขั้นที่ 1 เป็น `{ level: 1, ids: [], skipped: true }` → `memoStartLevel()` = 2
    · ผู้รับที่เลือกในช่อง "ส่งบันทึกข้อความถึง" ถูกบันทึกเป็น `next_approver_id`
      (ต้องอยู่ในรายชื่อขั้นที่ 2 เท่านั้น) → เรื่องไปถึงคนนั้นที่ขั้นที่ 2 เลย
    · ข้ามได้เฉพาะเมื่อมีผู้อนุมัติขั้นที่ 2 จริง (ไม่มี = ไม่ข้าม กันเรื่องค้าง)
  - **ขั้นถัดไปต้องมาจาก `memoNextLevel(row)`** (= ขั้นแรกของ chain เมื่อยังไม่มีใครอนุมัติ)
    ห้ามใช้ `approvals.length + 1` ตรง ๆ ใน `approve` / `reject` / `return` / `sign-draft`
    / `GET /memos` (ฟิลเตอร์ `myapprove`) / `/my-pending` (การ์ดหน้าแรก)
  - `GET /memos` คืน `start_level` + `next_level` มาด้วย →
    `MemoDecide` (`next`) และ `MemosPage.canDecideRow()` ใช้ `next_level`
  - `ApprovalSteps.vue` รับ `start_level` → ขั้นที่ถูกข้ามแสดง
    "— ข้าม (ผู้จัดทำเป็นผู้อนุมัติขั้นนี้) —" และนับเป็นขั้นที่ดำเนินการแล้ว
  - Telegram: `notifyMemoSubmitted()` ส่งถึง `next_approver_id` ถ้ามี ไม่งั้นส่งถึงผู้อนุมัติ
    ขั้นแรกของ chain (`chainStartLevel`) — ข้อความเปลี่ยนเป็น "รอการพิจารณาขั้นที่ 2"
  - เทสต์กันไว้ที่ `backend/scripts/test-memo-skip-level1.js` (16 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉟
- **หน้าต่างอนุมัติบันทึกข้อความ: แถวตัวเลือกต้องไม่ซ้อนกัน (เดสก์ท็อป + แท็บเล็ต)**
  (ผู้ใช้แจ้ง 12 พ.ย. 2569)
  - อาการ: ส่วน "ปฏิบัติราชการ/รักษาราชการแทน" บนแท็บเล็ต ตัวหนังสือกับช่องติ๊กซ้อนกัน อ่านไม่ออก
  - สาเหตุ: ใช้ `display: flex` + `whiteSpace: 'nowrap'` ใน label → ข้อความล้นออกมาทับตัวเลือกถัดไป
    เมื่อหน้าต่างแคบ (แท็บเล็ต/มือถือ)
  - แก้: `MemoDecide.vue` ใช้คลาส `.choice-row` (grid `repeat(auto-fit, minmax(190px, 1fr))`)
    + `.choice-label` (`white-space: normal`, `flex: 0 0 auto` ที่ช่องติ๊ก, `line-height: 1.45`)
    · จอ < 700px → คอลัมน์เดียว (`@media (max-width: 700px)`)
    · ใช้ครบทุกส่วน: อนุมัติขั้นต้น · ขั้นตอนการพิจารณา · ผ่านเรื่อง/เสนอต่อ ·
      ปฏิบัติราชการ/รักษาราชการแทน · บันทึกสั่งการ (ขั้นที่ 3)
  - ⚠️ **ห้ามใช้ `:style="radioStyle"` (nowrap) ในหน้าต่างนี้อีก** — เทสต์จะจับ
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑨ (ตรวจซอร์ส)
    + ตรวจด้วยเบราว์เซอร์จริง (วัดกล่อง label ไม่ให้ทับกันทั้งจอกว้างและจอแคบ)
- **อนุมัติบันทึกข้อความ: โหมด "ปฏิบัติราชการ/รักษาราชการแทน" มีเลือกตำแหน่งที่จะลงนาม**
  (ผู้ใช้สั่ง 10 พ.ย. 2569)
  - หน้าต่าง `MemoDecide.vue` → เมื่อเลือกโหมด `act` แสดง select **"กรุณาเลือกตำแหน่งที่จะลงนาม"**
    (`#memo-sign-position`) ต่อจากส่วนปฏิบัติราชการฯ — ตัวเลือกเดียวกับหน้าอนุมัติไปราชการ/ลา
  - ส่ง `position` ไปกับ `PUT /memos/:id/approve` → เขียนลง `approval_data[].position`
    (ถ้าไม่ส่ง ใช้ตำแหน่งจริงของผู้ใช้)
  - ฟอร์ม **ดูบันทึกข้อความ** (`MemoDoc`) อ่าน `a.position` อยู่แล้ว → แสดงตำแหน่งที่เลือกทันที
    · ตำแหน่งยาวที่มี "รักษาราชการแทน/ปฏิบัติราชการแทน" ถูกแบ่งเป็น 2 บรรทัด
      ด้วย `splitPosition()` (ผู้ใช้สั่ง 10 พ.ย. 2569 — เดิมล้นแบบฟอร์ม)
  - ⚠️ ต้องรีเฟรชรายการก่อนเปิดดูเอกสาร ไม่งั้นแถวในหน่วยความจำยังเป็นข้อมูลก่อนอนุมัติ
  - เทสต์กันไว้ที่ `backend/scripts/test-memo-approve-position.js` (อยู่ใน `npm run verify`)
- **ลงนามในร่างเอกสาร (`sign-editor.html`) — คลิกในเอกสารต้องเลือกก่อนวางลายเซ็น**
  (ผู้ใช้สั่ง 12 พ.ย. 2569)
  - เดิมคลิกที่หน้าเอกสาร = วางลายเซ็นทันที → เผลอคลิกก็ได้ลายเซ็นเกิน
  - ตอนนี้ `pointerdown` บนหน้าเอกสาร → `openPlaceMenu(pageIndex, x, y)` ขึ้นเมนูเล็ก ๆ ตรงจุดคลิก
    · **1. วางลายเซ็น** → วางที่ตำแหน่งนั้น (`placeStamp()`)
    · **2. ยกเลิก** → ปิดเมนู ไม่วาง · คลิกที่อื่นก็ปิด (capture `pointerdown`) · กด `Esc` ปิด
    · กัน `pointerdown` บนเมนูไม่ให้ไหลลงหน้าเอกสาร (จะเปิดเมนูซ้ำ)
    · จัดตำแหน่งเมนูไม่ให้ล้นขอบจอ
  - **การลากลายเซ็นจากแถบเครื่องมือลงเอกสารยังวางทันทีเหมือนเดิม**
  - ลากย้าย · ✕ ลบ · ⤡ ย่อ/ขยาย ยังทำงานเหมือนเดิมทั้งหมด
  - สไตล์ `.sig-place-menu` อยู่ใน `<style>` ของ `sign-editor.html`
    (ห้ามย้ายไป `theme.css` — ไฟล์นั้นห้ามแก้)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑧
- **"สิ่งที่ให้แก้ไข" ของบันทึกข้อความเก็บเป็น HTML ได้ (ไฮไลท์สี)**
  - หน้าคืนเรื่องเพื่อแก้ไข (`MemoReturnModal.vue`) มีเครื่องมือไฮไลท์ ส้ม · เหลือง · เขียว
    ใช้ `document.execCommand('hiliteColor')` → เก็บเป็น `<span style="background-color:...">`
  - `memos.revision_note` เป็น **MEDIUMTEXT** (`migrate()` ขยายให้ถ้าเดิม VARCHAR(2000))
  - ⚠️ ก่อนบันทึก/ก่อนแสดงต้องทำความสะอาดเสมอ
    - ฝั่งหน้าเว็บ: `src/lib/note-html.js` → `sanitizeNoteHtml()` + `notePlainText()`
    - ฝั่งเซิร์ฟเวอร์: `backend/lib/html-text.js` → `sanitizeNoteHtml()` + `htmlToText()`
    - ตัด `<script>/<style>/<iframe>` + event handler + `javascript:`
  - แสดงด้วย `v-html` ที่ `MemosPage` (แถบสิ่งที่ให้แก้ไข) และ `MemoForm` (กรอบส่งกลับ)
  - **Telegram ต้องส่งข้อความล้วน** — `memoReturnedText()` แปลงด้วย `htmlToText()` แล้ว
  - ตรวจค่าว่างด้วยข้อความล้วน (ไฮไลท์เปล่า ๆ โดยไม่พิมพ์อะไร = 400)
- **หน้าหนังสือราชการ (`#/documents`) เปิดมาที่แท็บ "หนังสือรับ" เสมอ · แต่กดรีเฟรชแล้วอยู่แท็บเดิม**
  - ผู้ใช้สั่ง 5 พ.ย. 2569 — `currentType` เริ่มต้น `'incoming'`
  - เลิกใช้ `localStorage.doc_tab` (เดิมจำแท็บที่เคยเปิด → เปิดครั้งถัดไปไม่ใช่หนังสือรับ)
  - **ผู้ใช้สั่ง 11 พ.ย. 2569 — "อยู่แท็บไหน กดรีเฟรชต้องอยู่แท็บนั้น"**
    - เก็บแท็บปัจจุบันไว้ใน URL: `#/documents?tab=outgoing_reg`
      (`tabFromRoute()` อ่านตอน mount · `syncTabUrl()` เรียก `router.replace` ตอนสลับแท็บ)
    - ไม่มี `?tab=` (เปิดจากเมนู) → ยังเริ่มที่ "หนังสือรับ"
    - มี `?tab=` ที่ไม่ใช่แท็บจริง/แท็บที่บัญชีนี้เข้าไม่ได้ → ตกกลับ "หนังสือรับ"
    - `watch(() => route.query.tab)` ทำให้ deep-link จากที่อื่นมีผลด้วย
      (router ไม่ remount component เดิม — เปลี่ยนแค่ query)
  - ยังจำ **เลขหน้า** ของแต่ละแท็บ (`doc_page_<tab>`) ตามเดิม
  - บัญชีสถานศึกษาเห็นแท็บชุดย่อย แต่แท็บแรกก็ยังเป็น "หนังสือรับ"
  - เทสต์กันไว้ที่ `check-tab-persist.mjs` และ `verify-vue-pages` (`#/documents`)
- **เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ) เห็นแท็บลาของสถานศึกษา** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - บัญชีฝั่ง สพป. ที่ถูกกำหนดใน `settings.leave_approvers_school` (ขั้นใดขั้นหนึ่ง)
    → เห็นแท็บ **"ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)"** ในหน้า `#/leave`
  - `GET /leave-approvers-public` คืนเพิ่ม `schoolApprovers: {1,2,3}` (เฉพาะสายสถานศึกษา)
    · `approvers` ยังเป็นชุดรวมทั้ง 2 สาย (ใช้ตัดสินสิทธิ์พิจารณาเหมือนเดิม)
    · `perPerson` ยังเป็นแผนที่ผู้ขอ → ผู้อนุมัติ (ครอบทั้ง 2 สายแล้ว)
  - หน้าเว็บ: `isSchoolLeaveStaff` → `groups` เพิ่มแท็บนั้นให้บัญชีฝั่ง สพป.
  - **ปุ่ม "ยื่นคำลา" ของแท็บสถานศึกษาถูกซ่อนเมื่อเป็นบัญชีฝั่ง สพป.**
    (ดูรายการได้ แต่ไม่ต้องยื่นคำลาแทนโรงเรียน · admin ยังเห็นไว้ตรวจฟอร์ม)
  - เทสต์: `backend/scripts/test-leave-approvers-public.js` (ยิง API)
    และ `check-tab-persist.mjs` หัวข้อ ③.๓ (ตรวจซอร์ส)
  - **แท็บตั้งค่า "⊛ เจ้าหน้าที่การลาสถานศึกษา (3 ลำดับ)" แสดงเฉพาะ ผอ.สถานศึกษา**
    (ผู้ใช้สั่ง 19 พ.ย. 2569 · `LeaveApprovers.vue`)
    · `rowStaff` ฝั่ง school กรองด้วย `isSchoolDirector(u)` — `role = school_director`
      หรือ `position` มี "ผู้อำนวยการสถานศึกษา" (ยกเว้น "รอง…")
    · ฝั่ง สพป. ไม่เปลี่ยน (แสดงเจ้าหน้าที่ สพป. ทั้งหมด)
    · ค่า mapping เดิมของคนอื่นยังถูกส่งกลับตอนบันทึก (วนจาก `perPerson` ไม่ใช่แค่แถวที่เห็น)
    · เทสต์กันไว้ที่ `check-form-wiring.mjs` หัวข้อ ⑬
- **หน้าตั้งค่า "⊛ กำหนดผู้อนุมัติไปราชการ" — แท็บเจ้าหน้าที่สถานศึกษาแสดงเฉพาะ ผอ.สถานศึกษา**
  (ผู้ใช้สั่ง 19 พ.ย. 2569 · `TravelApprovers.vue`)
  - `rows` ของแท็บ school = `schoolDirectors` (`schoolStaff.filter(isSchoolDirector)`)
    · นับ `role = school_director` หรือ `position` มี "ผู้อำนวยการสถานศึกษา" (ยกเว้น "รอง…")
  - **ชื่อแท็บ = "🎓 ผู้อำนวยการสถานศึกษา"** (ผู้ใช้สั่ง 19 พ.ย. 2569 · เดิม "เจ้าหน้าที่สถานศึกษา")
  - ตัวเลขบนแท็บแสดงจำนวน ผอ.สถานศึกษา · ข้อความตอนไม่มีข้อมูล = "ไม่พบผู้อำนวยการสถานศึกษา"
  - **ตอนบันทึกยังวน `schoolStaff` ทั้งหมด** → ค่า mapping เดิมของคนที่ไม่แสดงไม่หาย
  - เทสต์กันไว้ที่ `check-form-wiring.mjs` หัวข้อ ⑭
- **ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติเองได้ (สาย สพป.)** (ผู้ใช้สั่ง 26 พ.ย. 2569)
  - ในหน้าต่าง **"● พิจารณาคำขอไปราชการ"** ขั้นผู้บังคับบัญชาขั้นต้น (`mode='level1'`, สาย สพป.)
    มีส่วน **"กรุณาเลือกผู้อนุมัติ"** (`#travel-final-approver`)
    · รายชื่อดึงจาก `GET /travel/final-approvers` = **คอลัมน์ "ผู้อนุมัติ"** ของหน้า
      ⊛ กำหนดผู้อนุมัติไปราชการ (รวมทั้ง `travel_approvers` + `travel_approvers_school`)
      เฉพาะเจ้าหน้าที่ สพป. ที่ `status='active'` และ `can_approve=1`
    · ต้องเลือกก่อนกดยืนยัน (เมื่อมีรายชื่อให้เลือก) · ไม่มีรายชื่อ → แสดงข้อความแนะนำให้ไปตั้งค่า
  - คนที่เลือกกลายเป็น **ผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น** เก็บที่ `travel_requests.final_approver_id`
    · `approvals.travelLevelsForRequest(row)` เติมขั้นผู้อนุมัติให้สายของคำขอนั้น
      (แม้สายที่ตั้งไว้จะมีแค่ผู้บังคับบัญชาขั้นต้น)
    · `approvals.canTravelApprover()` → ขั้นผู้อนุมัติเป็นของ `final_approver_id` เท่านั้น
      (ผู้อนุมัติคนเดิมที่ตั้งไว้ในสายกดไม่ได้ → 403)
    · `GET /travel` คืน `chain` / `required_levels` ตามคำขอใบนั้น + `final_approver_id`
      → หน้าเว็บแสดงปุ่ม "● อนุญาต" ให้เฉพาะคนที่ถูกเลือก (`canApprove()`)
    · Telegram แจ้งเตือนขั้นถัดไปส่งถึงคนที่เลือก (`notifyTravelNextLevel`)
    · ป้ายแจ้งเตือนไปราชการ (`/my-pending`) นับตามสายของแต่ละคำขอ (รวมคนที่ถูกเลือก)
  - **เลือกได้เฉพาะตอนพิจารณาครั้งแรก** (ยังไม่มีใครอนุมัติ) · เลือกคนนอก/ซ้ำขั้นที่ 2 → 400
  - เทสต์กันไว้ที่ `backend/scripts/test-travel-final-approver.js` (15 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑳
- **ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้นเองได้ (สายสถานศึกษา ขั้นที่ 1)** (ผู้ใช้สั่ง 26 พ.ย. 2569)
  - หน้าต่าง **"⊙ เสนอเรื่องคำขออนุญาตเดินทางไปราชการ"** (`TravelDecide` · `mode='forward'`)
    มีส่วน **"เสนอเรื่องถึง"** (`#travel-supervisor`)
    · รายชื่อจาก `GET /travel/supervisor-candidates` = **คอลัมน์ "ผู้บังคับบัญชาขั้นต้น"**
      ของหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (`travel_approvers` + `travel_approvers_school`)
      เฉพาะเจ้าหน้าที่ สพป. ที่ `status='active'` และ `can_approve=1`
    · ต้องเลือกก่อนกดยืนยัน (เมื่อมีรายชื่อให้เลือก)
  - คนที่เลือกกลายเป็น **ผู้บังคับบัญชาขั้นต้น (ขั้นที่ 2) ของคำขอใบนั้น** เก็บที่
    `travel_requests.chosen_supervisor_id`
    · `approvals.canTravelApprover()` → ขั้นที่ 2 ของสายสถานศึกษาเป็นของคนที่เลือก
      (ผู้บังคับบัญชาคนเดิมในสายกดไม่ได้ → 403)
    · `travelLevelsForRequest()` เติมขั้น 2 ให้สายของคำขอนั้นถ้ายังไม่มี
    · Telegram แจ้งขั้นถัดไปส่งถึงคนที่เลือก · ป้ายแจ้งเตือนนับตามสายของแต่ละคำขอ
  - **ใช้กับสายสถานศึกษาเท่านั้น** (สาย สพป. ส่งมา → 400) · เลือกซ้ำ/เลือกคนนอก → 400
  - เทสต์กันไว้ที่ `backend/scripts/test-travel-supervisor-choose.js` (14 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉑
- **ผู้อนุมัติขั้นต้น (สายสถานศึกษา ขั้นที่ 2) เลือกผู้อนุมัติเองได้** (ผู้ใช้สั่ง 26 พ.ย. 2569)
  - หน้าต่าง **"● อนุมัติขั้นต้น"** (`TravelDecide` · `mode='level1'` · `scope='school'`)
    มีส่วน **"กรุณาเลือกผู้อนุมัติ"** (`#travel-final-approver`) — ใช้ตัวเดียวกับสาย สพป.
    · รายชื่อจาก `GET /travel/final-approvers` = **คอลัมน์ "ผู้อนุมัติ" (ขั้นที่ 3)**
      ของหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
  - คนที่เลือกกลายเป็น **ผู้อนุมัติ (ขั้นที่ 3) ของคำขอใบนั้น** (`travel_requests.final_approver_id`)
    · `canTravelApprover()` → ขั้นที่ 3 เป็นของคนที่เลือก (คนเดิมในสายกดไม่ได้ → 403)
    · `GET /travel` คืน `final_approver_id` → หน้าเว็บแสดงปุ่ม "● อนุญาต" ให้เฉพาะคนที่ถูกเลือก
    · Telegram แจ้งขั้นถัดไปถึงคนที่เลือก
  - **เงื่อนไขการบันทึก** (ใช้ร่วมกับสาย สพป.)
    · ต้องเป็นผู้มีสิทธิ์พิจารณา **ขั้นปัจจุบัน** จริง (`canTravelApprover`) ไม่งั้น 403 และไม่บันทึก
    · บันทึกได้เฉพาะตอนที่ขั้นปัจจุบัน **ยังไม่ใช่ขั้นผู้อนุมัติ** และคำขอยังไม่เคยเลือกไว้ → ไม่งั้น 400
  - **ลำดับในหน้าต่าง (ผู้ใช้สั่ง 26 พ.ย. 2569)**: "เลือกตำแหน่งของท่าน/อนุมัติขั้นต้น"
    (`#travel-position-label` + `#travel-position`) อยู่ **ก่อน** "กรุณาเลือกผู้อนุมัติ"
    · ขั้นสุดท้าย (`mode='final'`) ยังใช้ข้อความเดิม "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต"
  - เทสต์กันไว้ที่ `backend/scripts/test-travel-school-approver-choose.js` (13 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉒
- **ส่งกลับคำขอไปราชการเพื่อให้แก้ไข (ผู้ตรวจสอบ · สายสถานศึกษา)** (ผู้ใช้สั่ง 26 พ.ย. 2569)
  - ปุ่ม **"↩ ส่งกลับเพื่อแก้ไข"** (`#travel-return-btn`) ต่อจากปุ่ม "⊙ ตรวจสอบ" ในรายการของ
    ผู้ตรวจสอบ (ขั้นที่ 1 สายสถานศึกษา) — `canReturn(r)` = สิทธิ์พิจารณาขั้นนั้น + `nextLevel === 1`
  - กรอกเหตุผลในหน้าต่าง `TravelReturnModal.vue` → `PUT /travel/:id/return`
    · `status = 'returned'` · `revision_note` · `returned_at` / `returned_by`
    · ไม่กรอกเหตุผล → 400 · ไม่ใช่ผู้พิจารณาขั้นนั้น → 403 · อนุมัติขั้น 1 แล้ว → 400
    · แจ้งเตือน Telegram ถึงผู้ยื่นคำขอ (`notifyTravelReturned`)
  - ผู้ยื่นแก้ไขได้ทันที (`canEditTravel` อนุญาต `status='returned'`)
    · ฟอร์ม `TravelForm` แสดงแถบ "↩ ส่งกลับเพื่อแก้ไข: …" ด้านบน
    · บันทึกแล้ว `PUT /travel/:id` ตั้ง `status='pending'` + ล้าง `revision_note` ให้เอง
      (`resubmitted: true`) และแจ้งผู้ตรวจสอบอีกครั้ง (`notifyTravelSubmitted`)
  - รายการแสดงเหตุผลใต้ชื่อเรื่อง · ตัวกรองสถานะมี "ส่งกลับเพื่อแก้ไข" · ป้ายสถานะมาจาก UI kit เดิม
  - เทสต์กันไว้ที่ `backend/scripts/test-travel-return.js` (14 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉗
  - ⚠️ `travel_requests.revision_note` ต้องเป็น **MEDIUMTEXT COLLATE utf8mb4_bin** เสมอ
    (VARCHAR(2000) ทำให้ "Row size too large" ตอน migrate — เจอจริง 26 พ.ย. 2569)
    · ถ้าคอลัมน์ถูกสร้างโดยไม่มี COLLATE และตารางเดิมเป็น latin1 → ข้อความไทยที่ส่งกลับ
      ถูกแทนด้วย **"?" ทั้งหมด อ่านไม่ออก** (เจอจริงบน production 26 พ.ย. 2569)
    · `migrate()` มี `fixRevisionNoteCharset()` แก้ให้ทั้ง `documents` และ `travel_requests`
      (ALTER MODIFY … CHARACTER SET utf8mb4 COLLATE utf8mb4_bin) ทุกครั้งที่บูต
    · ข้อมูลที่ถูกบันทึกเป็น "?" ไปแล้วกู้คืนไม่ได้ — ผู้ใช้ต้องกดส่งกลับใหม่
- **ผู้ยื่นคำขอไปราชการ (สพป.) เลือกผู้บังคับบัญชาขั้นต้นเองได้** (ผู้ใช้สั่ง 30 พ.ย. 2569)
  - ฟอร์ม **"✈ ยื่นคำขอไปราชการ"** (เฉพาะ `scope='office'`) มีส่วน **"เลือกผู้บังคับบัญชาขั้นต้น"**
    (`#tf-supervisor`) **ต่อจาก "เอกสารต้นเรื่อง"**
    · ตัวเลือกจาก `GET /travel/supervisor-candidates` = คอลัมน์ "ผู้บังคับบัญชาขั้นต้น"
      ของหน้า ⊛ กำหนดผู้อนุมัติไปราชการ · ไม่เลือก = ใช้ผู้บังคับบัญชาตามสายเดิม
  - คนที่เลือกเป็น **ผู้ลงนามในขั้นผู้บังคับบัญชาขั้นต้นของคำขอใบนั้น** (`travel_requests.chosen_supervisor_id`)
    · `approvals.travelSupervisorLevel()` → สาย สพป. = ขั้น 1 · สายสถานศึกษา = ขั้น 2
      (ใช้คอลัมน์เดียวกันกับการที่ผู้ตรวจสอบสายสถานศึกษาเลือกขั้น 2)
    · `canTravelApprover()` → ขั้นนั้นเป็นของคนที่เลือก (คนเดิมในสายกดไม่ได้ → 403)
    · `travelLevelsForRequest()` เติมขั้นนั้นให้สายของคำขอถ้ายังไม่มี
    · Telegram แจ้งเตือนคำขอใหม่ถึงคนที่เลือก (`notifyTravelSubmitted`)
    · `TravelPage.canApprove()` แสดงปุ่ม "● ควรอนุญาต" ให้เฉพาะคนที่ถูกเลือก
  - เซิร์ฟเวอร์: `POST /travel` / `PUT /travel/:id` รับ `chosen_supervisor_id`
    · ต้องอยู่ในรายชื่อที่กำหนด (ไม่งั้น 400) · สายสถานศึกษาใช้ไม่ได้ (400) · แก้ได้ก่อนมีผู้อนุมัติ
  - เทสต์กันไว้ที่ `backend/scripts/test-travel-chosen-supervisor.js` (9 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉙
- **หน้าขออนุญาตลา (`#/leave`) เปิดมาที่แท็บ "ขออนุญาตลาพักผ่อน" + ตัวกรอง "ขออนุญาตลาทั้งหมด" เสมอ · แต่กดรีเฟรชแล้วอยู่แท็บเดิม**
  - ผู้ใช้สั่ง 5 พ.ย. 2569 — `pickInitialTab()` ใช้ `'vacation'` เป็นค่าเริ่มต้น
    **เลิกอ่าน `localStorage.leave_tab`** (เดิมจำแท็บที่เคยเปิด → เปิดครั้งถัดไปไม่ใช่พักผ่อน)
  - ยังเคารพ deep-link `#/leave?tab=...` ที่มาจากการ์ดแจ้งเตือนหน้าแรก
  - **ผู้ใช้สั่ง 11 พ.ย. 2569 — "อยู่แท็บไหน กดรีเฟรชต้องอยู่แท็บนั้น"**
    - เก็บแท็บปัจจุบันใน URL: `#/leave?tab=balance` (`syncTabUrl()` → `router.replace`)
    - ไม่มี `?tab=` (เปิดจากเมนู) → ยังเริ่มที่ "ลาพักผ่อน"
    - `?tab=` ที่ไม่มีจริง/เข้าไม่ได้ → ตกกลับ "ลาพักผ่อน" **และแก้ URL ให้ตรงกับแท็บจริง**
  - ถ้าแท็บ `vacation` เข้าไม่ได้ (บัญชีสถานศึกษาเหลือแต่ `general-school`) → ใช้แท็บลาแรกที่เข้าได้
    · ⚠️ **ห้ามตกกลับเป็น `'general'` ตายตัว** — บัญชีสถานศึกษาไม่มีแท็บนั้น
      → `current` ชี้แท็บที่ไม่มีปุ่ม = เปิดหน้ามาไม่เห็นรายการ ต้องกดแท็บเอง
      (ผู้ใช้แจ้ง 11 พ.ย. 2569 · user 3411200862016)
      ใช้ `groups.value[0].key` (แท็บแรกที่บัญชีนี้เข้าได้จริง) แทน
  - `applyListScope()` ถูกเรียกทั้งตอนเปิดหน้าและตอนสลับแท็บ:
    แท็บรายการลา (ป่วย/กิจ/คลอด · พักผ่อน · สถานศึกษา) → `myOnly = false` = "ขออนุญาตลาทั้งหมด"
    (ผู้ที่ไม่มีสิทธิ์เห็นทั้งหมด เช่น เจ้าหน้าที่ทั่วไป → ยังเป็น `true` = เห็นเฉพาะของตน)
  - เทสต์กันไว้ที่ `verify-vue-pages` (`#/leave`): "เปิดหน้าแล้วอยู่แท็บลาพักผ่อน"
    · "สลับแท็บ…แล้วอยู่ที่ขออนุญาตลาทั้งหมด" · "ออกแล้วกลับเข้ามา → กลับแท็บพักผ่อน"
    · "เปลี่ยนแท็บแล้ว URL มี ?tab=..." · "เปิดหน้าใหม่ที่ ?tab=leave-stats → อยู่แท็บนั้น"
    และ `check-tab-persist.mjs` (ตรวจ `syncTabUrl`/`router.replace`)
- **บัญชีสถานศึกษาไม่เห็นแท็บ "วันลาพักผ่อนสะสม"** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  · แท็บนี้แสดงเฉพาะ `!isSchool` และ (admin หรือ isLeaveStaff หรือ `balancePerm.canView`)
  · เหตุผล: โรงเรียนไม่ใช้ระบบวันลาพักผ่อนสะสม (ไม่มีข้อมูลของโรงเรียนในตารางนั้น)
  · deep-link `#/leave?tab=balance` ของบัญชีสถานศึกษา → ตกกลับแท็บลาแรกที่เข้าได้
  · เทสต์กันไว้ที่ `check-tab-persist.mjs` หัวข้อ ③.๕
- **ป้ายแจ้งเตือนบนแท็บของหน้า #/leave** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - ป้ายวงกลมแดง + ตัวเลข (แบบเดียวกับ `.menu-count` บนการ์ดเมนูหน้าแรก)
    แสดง **ต่อจากชื่อแท็บ** เฉพาะแท็บที่มีรายการรออนุมัติ (0 = ไม่แสดง) · เกิน 99 = `99+`
  - ตัวเลขมาจาก `GET /my-pending` → `approve.leave_tabs`
    = `{ general, vacation, 'general-school' }` (คำนวณใน `leavePending` ของ `routes/ops.js`)
    · `general` = ลาป่วย/กิจ/คลอด ของเจ้าหน้าที่ สพป. ที่รอฉันอนุมัติ
    · `vacation` = ลาพักผ่อน ของเจ้าหน้าที่ สพป.
    · `general-school` = ลาของสถานศึกษา (ไม่ใช่พักผ่อน)
    · ใช้กติกาเดียวกับตัวกรองของแท็บ (ugroup + group) → ตัวเลขตรงกับรายการในแท็บ
  - **ผลรวมทุกแท็บ = ผลรวม `approve.leave`** (ผลรวมขั้นอนุมัติ) → ตรงกับป้ายบนการ์ดเมนูหน้าแรก
  - อนุมัติ/ตรวจสอบแล้ว (`afterChange`) → เรียก `loadTabBadges()` ให้ตัวเลขลดทันที
  - CSS: `.tab-badge` (scoped) ลอกหน้าตา `.menu-count` แต่เป็น inline ไม่ลอยทับ
  - เทสต์: `backend/scripts/test-leave-tab-badges.js` (ยิง API · เทียบผลต่าง)
    และ `check-tab-persist.mjs` หัวข้อ ③.๔
- **หน้าพิกัดโรงเรียนมีรายการ "สพป.แพร่ เขต 2" แยกจากโรงเรียน**
  - `GET /api/schools` คืน `{ schools, office: { name, district, address, lat, lng } }`
  - **ห้ามเก็บ สพป. ลงตาราง `schools`** — จำนวน "โรงเรียนในสังกัด 103 แห่ง" ต้องไม่เปลี่ยน
  - หมุดของสำนักงานเป็นวงกลมน้ำเงิน 🏢 (divIcon) วางบนแผนที่ตรง ๆ ไม่เข้า cluster
    และไม่ขึ้นกับตัวกรองอำเภอ/ค้นหา/ภัยธรรมชาติ
  - มีตัวเลือก "สพป.แพร่ เขต 2 (สำนักงานเขตพื้นที่)" เป็นรายการแรกในคำนวณระยะทาง
    (ค่า option = `'office'` — `pickRoute()` แยกจาก id ของโรงเรียน)
  - พิกัดใช้ค่าเดียวกับหน้าลงเวลาทำงาน (`settings.clock_sites` คีย์ `office`
    → fallback `clock_lat`/`clock_lng` → ค่าคงที่ 18.08346, 99.84805)
  - **แก้ไขข้อมูลได้ (admin)** — ปุ่ม ✎ บนการ์ด เปิดฟอร์มชื่อ/อำเภอ/ที่อยู่/
    **เบอร์โทร · อีเมล · เว็บไซต์ · Facebook**/ละติจูด/ลองจิจูด
    - บันทึกที่ `PUT /api/schools/office` → เก็บใน `settings.office_location` (JSON)
    - ข้อมูลติดต่อแสดงบนการ์ดและในป้าย (popup) ของหมุด — ไม่บังคับกรอก
    - อีเมลถ้ากรอกต้องมีรูปแบบถูกต้อง (ไม่มี `@`/โดเมน → 400 "อีเมลไม่ถูกต้อง")
    - ค่าที่บันทึกไว้มีสิทธิ์เหนือกว่าพิกัดจากหน้าลงเวลา (แก้แล้วหมุดไม่กลับไปตาม clock_sites)
    - ⚠️ endpoint นี้รับ **JSON** (ไม่มี multer) — ถ้าส่ง `FormData` มา `req.body` จะว่าง → 400
    - ⚠️ ต้องประกาศ route ก่อน `PUT /schools/:id` ไม่งั้น Express จับ `office` เป็น `:id`
    - พิกัดของที่นี่ **ไม่กระทบจุดลงเวลาทำงาน** (จงใจแยก — กันคนลงเวลาไม่ได้ทั้งสำนักงาน)
- **เข้าหน้าจองยานพาหนะ/จองห้องประชุม → เริ่มที่ "มุมมองตาราง" เสมอ**
  - ผู้ใช้สั่ง 5 พ.ย. 2569 — `calView` เริ่มต้น `false` ทุกครั้งที่เข้าหน้า
  - **ไม่เก็บมุมมองใน localStorage อีก** (`vehicle_view` / `room_view` เลิกใช้)
    เดิมจำค่าไว้ → เข้าหน้าครั้งถัดไป/open ใหม่แล้วได้ปฏิทิน ซึ่งผู้ใช้ไม่ต้องการ
  - ปุ่มสลับมุมมองยังใช้ได้ตามปกติ (มีผลเฉพาะตอนอยู่ในหน้านั้น)
  - **หน้าจองยานพาหนะ เปิดมาแท็บ "ทั้งหมด" เสมอ**
    (`myFilter` เริ่มต้น `'all'` · เลิกใช้ `localStorage.vehicle_tab` แล้ว)
    — ยังสลับเป็น "ของฉัน" ได้ระหว่างใช้งาน
  - เทสต์กันไว้ที่ `verify-vue-pages` (rooms/vehicles) + `check-tab-persist.mjs`
- **หน้าจองห้องประชุมมีตัวกรอง "ห้องประชุม"** (ผู้ใช้สั่ง 30 พ.ย. 2569)
  - dropdown `#rb-room-filter` ในแถบเครื่องมือ ต่อจากตัวกรองปี
    · "ทุกห้องประชุม" (ค่าเริ่มต้น) + รายชื่อห้องจาก `GET /rooms`
  - กรองจากรายการที่โหลดมาแล้ว (`filteredBookings`) → ตาราง · เลขหน้า · มุมมองปฏิทิน
    ใช้ชุดข้อมูลเดียวกัน · เปลี่ยนห้องที่กรอง → ไปหน้าสุดท้ายของผลลัพธ์
  - ไม่มีรายการของห้องที่เลือก → ขึ้น "ไม่มีรายการจองของห้องประชุมที่เลือก"
  - ไฟล์ Excel (`⬇ ดาวน์โหลดข้อมูล`) กรองตามห้องที่เลือกอยู่ด้วย
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉚
- **จองห้องประชุม: แจ้ง "วันที่" ของรายการที่ชนเวลา + สรุปช่วงที่จอง** (ผู้ใช้สั่ง 30 พ.ย. 2569)
  - กล่อง ⚠️ ในฟอร์มจองแสดง **วันที่ของรายการที่ชน** ด้วย
    (`conflictDayText()` → "• วันที่ 30/11/2569 · ผู้ดูแล ระบบ — … (09:00 - 16:30)")
    · เดิมแสดงแค่ชื่อ/เรื่อง/เวลา → ผู้ใช้คิดว่าจอง 4 ธ.ค. แต่รายการที่ชนเป็นอีกวัน
  - ใต้ช่อง "ถึงวันที่" มีบรรทัด **"ช่วงที่จอง: … (N วัน)"** (`#rb-range-summary`)
    · แสดงช่วงวันที่จริงที่ระบบจะใช้ยื่นจอง (กันเข้าใจผิดว่าจองวันเดียว)
  - ข้อเท็จจริงที่ตรวจบน production (30 พ.ย. 2569): รายการที่ชนคือ id 35 วันที่ **30 พ.ย. 2569**
    09:00–16:30 สถานะ **approved** — ยังอยู่ในฐานข้อมูลจริง (จึงเป็นการเตือนที่ถูกต้อง)
    · การจอง 4 ธ.ค. 2569 ไม่มีรายการชน (`/room-bookings/conflicts` คืน `[]`)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉛
- **เมนู "แจ้งเหตุ"** (ผู้ใช้สั่ง 30 พ.ย. 2569) — `#/incidents`
  - เมนูอยู่ใน `MENUS` **ต่อจาก "พิกัดโรงเรียน"** · ไอคอน **⚠** · `member: true`
    · เจ้าหน้าที่สถานศึกษาเข้าได้ (`SCHOOL_ALLOWED` มี `incidents`)
  - หน้า `IncidentsPage.vue`
    · แท็บ **"รายการแจ้งเหตุ"** + ปุ่ม **"⚠ แจ้งเหตุ"** และ **"👤 กำหนดเจ้าหน้าที่"**
      · **ปุ่มทั้งสองอยู่นอกแท็บ** (เหนือแถบแท็บ แสดงตลอด) — ผู้ใช้สั่ง 30 พ.ย. 2569
      · ปุ่ม "แจ้งเหตุ" **สีแดงกระพริบ** (`.incident-blink` + `@keyframes` ใน `<style scoped>`
        ของหน้า — ห้ามแก้ theme.css · เคารพ `prefers-reduced-motion`)
    · ตัวกรองปี พ.ศ. + สถานะ · แบ่งหน้าละ 25 รายการ
    · **ประเภทการแจ้งเหตุ 6 ด้าน** (ผู้ใช้สั่ง 30 พ.ย. 2569) — อยู่ **ต่อจาก "วันที่เกิดเหตุ"**
      · การคุ้มครองสิทธิเสรีภาพ และศักดิ์ศรีความเป็นมนุษย์ทางการศึกษา
      · ความรุนแรง การคุกคาม การล่วงละเมิด การทอดทิ้ง และการแสวงประโยชน์
      · สุขภาวะ สุขภาพจิต และพฤติกรรมเสี่ยง
      · ภัยดิจิทัล เทคโนโลยี และความมั่นคงปลอดภัยสารสนเทศ
      · ภัยจากสังคม สิ่งแวดล้อม และปัจจัยแวดล้อมภายนอก
      · ภัยพิบัติอุบัติเหตุเหตุฉุกเฉิน และความไม่ปลอดภัยทางกายภาพ
      · ข้อมูลเก่าที่มีประเภทอื่น → ยังแสดงค่าของเดิมตอนแก้ไข (ไม่เปลี่ยนประเภทให้เอง)
      · **ช่องเลือกประเภทกินเต็มความกว้างฟอร์ม** และคำนวณ `min-width` จากตัวเลือกที่ยาวที่สุด
        (canvas `measureText`) — ผู้ใช้สั่ง 30 พ.ย. 2569
    · สถานะ: `reported` (แจ้งเหตุ) · `in_progress` (กำลังดำเนินการ) · `done` (เสร็จสิ้น)
  - เก็บในตาราง **`disasters`** เดิม (type/title/location/district/date/time/detail/damage/status/user_id)
    · ⚠️ `disasters.title` = เรื่องที่แจ้ง — ชื่อผู้แจ้งต้องมาจาก `u.title AS reporter_title`
      แล้วประกอบเป็น `reporter_name` (ห้าม alias ทับ `title` ไม่งั้นคอลัมน์ "เรื่อง" กลายเป็น "นาย")
  - API: `GET/POST /incidents` · `PUT/DELETE /incidents/:id` · `GET/PUT /incident-staff`
    · `PUT /incident-staff` = admin เท่านั้น · เก็บที่ `settings.incident_staff` (JSON array ของ user id)
    · **เจ้าหน้าที่ที่กำหนดต้องเป็นฝั่ง สพป. เท่านั้น** — เจ้าหน้าที่สถานศึกษาไม่อยู่ในรายชื่อ
      (`incidentStaffIds()` / `PUT` / `GET` กรอง `user_group <> 'school'` · หน้าต่างก็ซ่อน)
    · เปลี่ยนสถานะได้เฉพาะ admin + เจ้าหน้าที่ที่ได้รับมอบหมาย (`canManageIncidents()`)
    · ลบได้เฉพาะเจ้าของ/admin
  - **Telegram** (ผู้ใช้สั่ง 30 พ.ย. 2569)
    · แจ้งเหตุใหม่ → `notifyIncidentReported()` ส่งถึงเจ้าหน้าที่ที่ถูกกำหนดทุกคนที่ตั้ง Telegram
      (ไม่ส่งถึงเจ้าหน้าที่สถานศึกษา/คนไม่มี chat id) — เรียกหลัง `POST /incidents`
    · เจ้าหน้าที่เปลี่ยนสถานะ → `notifyIncidentStatus()` ส่งถึง **เจ้าของเรื่อง**
      · เฉพาะเมื่อสถานะ "เปลี่ยนจริง" (`status !== prevStatus`) ไม่ส่งตอนแก้ข้อความอย่างเดียว
    · `TELEGRAM_DISABLED=1` ยังบล็อกการส่งจริง (เซิร์ฟเวอร์ทดสอบ)
  - **ปุ่ม "ดำเนินการ" ในคอลัมน์จัดการ** (ผู้ใช้สั่ง 30 พ.ย. 2569)
    · แสดงเฉพาะ `canManage` (admin + เจ้าหน้าที่ที่ถูกเลือกใน "กำหนดเจ้าหน้าที่")
    · เปิดหน้าต่าง **"▭ บริหารจัดการรายการแจ้งเหตุ"** (`IncidentManageModal.vue`)
      แสดงข้อมูลที่แจ้งเข้ามา + เลือกสถานะ (แจ้งเหตุ / กำลังดำเนินการ / เสร็จสิ้น) แล้วบันทึก
      → `PUT /incidents/:id { status }` · ตารางอัปเดตทันที
    · ผู้ใช้ทั่วไป/เจ้าของที่ไม่ใช่เจ้าหน้าที่ เห็นแค่ 👁️ (และ ✎/✕ ตามสิทธิ์เดิม)
  - **สิทธิ์ที่เห็นในคอลัมน์จัดการ** (ผู้ใช้สั่ง 30 พ.ย. 2569)

    | ผู้ใช้ | 👁️ ดู | ดำเนินการ | ✎ แก้ไข | ✕ ลบ |
    |---|---|---|---|---|
    | admin | ✓ | ✓ | ✓ | ✓ |
    | เจ้าของเรื่อง (ไม่ใช่เจ้าหน้าที่) | ✓ | – | ✓ | ✓ |
    | เจ้าหน้าที่ที่ถูกกำหนด | ✓ | ✓ | ✓ | – |
    | ผู้ใช้ทั่วไป | – | – | – | – |

    · 👁️ ใช้ `canViewRow(r)` = `canManage || r.user_id === ฉัน`
    · **ปุ่ม "👤 กำหนดเจ้าหน้าที่" เห็นเฉพาะ admin** (`v-if="Auth.isAdmin()"`)
  - เทสต์กันไว้ที่ `backend/scripts/test-incidents.js` (18 ข้อ · อยู่ใน `npm run verify`),
    `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉜ และหน้าใน `verify-vue-pages` (`incidents`)
- **ติ๊ก "ขออนุญาตเป็นผู้ขับรถคันดังกล่าว..." ในฟอร์มจองยานพาหนะ → เลือก/พิมพ์ชื่อพนักงานขับรถได้**
  - ผู้ใช้สั่ง 9 พ.ย. 2569 — แสดงช่อง `#vb-booking-driver` **เฉพาะเมื่อติ๊ก**
  - เป็น **input + datalist** (ไม่ใช่ select) → **พิมพ์ชื่ออิสระได้** และพิมพ์คำค้นเพื่อกรองรายชื่อได้
    (ดัดแปลงตามคำสั่ง 9 พ.ย. 2569 รอบสอง — เดิมเป็น dropdown เลือกได้อย่างเดียว)
  - รายชื่อชุดเดียวกับหน้าอนุมัติขั้นต้น (`GET /users/active` ที่ไม่ใช่สถานศึกษา)
  - ส่ง `driver_name` ไปกับ `POST /vehicle-bookings` — บันทึกเฉพาะเมื่อ `self_drive = 1`
  - หน้าอนุมัติขั้นต้น (`openApproveLevel1`) เติม `l1Driver` จาก `r.driver_name`
    → ชื่อที่ผู้ขอเลือกไว้ขึ้นในช่อง "เลือกพนักงานขับรถ" อัตโนมัติ
  - เทสต์กันไว้ที่ `test-vehicle-owner-edit.js` ข้อ ⑥ + `verify-vue-pages` (`#/vehicles`)
- **จองห้องประชุม: มีช่อง "ถึงวันที่" (จองได้หลายวัน)** (ผู้ใช้สั่ง 18 พ.ย. 2569)
  - ฟอร์ม `RoomsPage.vue`: เรียง **วันที่ใช้ → ถึงวันที่ → เวลาเริ่ม → เวลาสิ้นสุด**
    (`#rb-date-to` อยู่ก่อน `#rb-end`) · ค่าเริ่มต้น = วันที่ใช้ (จองวันเดียว)
  - เปลี่ยน "วันที่ใช้" แล้วถ้า "ถึงวันที่" น้อยกว่า → ปรับให้เท่ากันอัตโนมัติ
  - `POST /room-bookings` รับ `date_to` (ไม่ส่ง = วันเดียว) · `date_to < date` → **400**
  - `room_bookings.date_to` เป็นคอลัมน์ใหม่ (เพิ่มใน `SCHEMA_SQL` + `COLUMN_MIGRATIONS`)
  - **การชนกันเทียบทั้งช่วงวันที่และเวลา** — `roomRowsInDateRange()`:
    `r.date <= dateTo AND COALESCE(NULLIF(r.date_to,''), r.date) >= date` แล้วจึงเทียบ `timeOverlap`
    · ใช้ทั้ง `POST /room-bookings` และ `GET /room-bookings/conflicts` (รับ `date_to`)
    · แถวเก่าที่ไม่มี `date_to` ถือว่าจองวันเดียว
  - รายการ/ใบรายละเอียด/ไฟล์ Excel แสดงช่วงวันที่ (`dateRangeText()` → "18/11/2569 – 19/11/2569")
  - **หน้าต่างยืนยันการอนุมัติ/ไม่อนุมัติ** ใช้ `dateRangeText(r)` ด้วย
    (ผู้ใช้สั่ง 18 พ.ย. 2569: `ต้องการอนุมัติการจองห้อง "ห้องสมุด" วันที่ 19/11/2569 – 29/11/2569 ใช่หรือไม่?`)
  - เทสต์กันไว้ที่ `backend/scripts/test-room-date-to.js` (ยิง API 8 ข้อ)
    และ `frontend/scripts/check-booking-columns.mjs` หัวข้อ ⑦
- **คอลัมน์ "ผู้จอง" ในรายการจองห้องประชุม แสดงแค่ชื่อ-นามสกุล** (ผู้ใช้สั่ง 12 พ.ย. 2569)
  - ใช้ `UI.personName(r)` (คำนำหน้า + ชื่อ + นามสกุล เช่น "นางสาวกัญญาณี มั่งมี")
  - **ห้ามแสดง `r.username`** (`@kanyanee.m`) ใต้ชื่ออีก
  - ไฟล์ส่งออก Excel ใช้ `full_name` อยู่แล้ว (ไม่มี username)
  - เทสต์กันไว้ที่ `frontend/scripts/check-booking-columns.mjs` หัวข้อ ⑥
- **ผู้จองแก้ไขรายการจองยานพาหนะของตัวเองได้ (แท็บ "ของฉัน") — เฉพาะที่ยังไม่มีใครอนุมัติ**
  - ผู้ใช้สั่ง 5 พ.ย. 2569 — ปุ่ม **✎ แก้ไข** ในการ์ด/แถวของตัวเอง
    **เฉพาะ `status = 'pending'` และ `approval_level = 0`** (ยังไม่มีผู้อนุมัติขั้นใดเลย)
    เปิดหน้าต่าง **"✎ แก้ไขรายการจองของฉัน"**
  - **อนุมัติขั้นต้นแล้ว (`approval_level >= 1`) ผู้จองแก้ไขไม่ได้** (ผู้ใช้สั่งเพิ่ม 5 พ.ย. 2569)
    และอนุมัติครบทุกขั้น (`approved`) ก็แก้ไม่ได้เช่นกัน
    — ทั้งหน้าเว็บ (ซ่อนปุ่ม) และเซิร์ฟเวอร์ (403 "รายการนี้ได้รับการอนุมัติขั้นต้นแล้ว แก้ไขไม่ได้")
  - แก้ได้เฉพาะ **ข้อมูลคำขอ**: วัน/เวลา · สถานที่ · วัตถุประสงค์ · จำนวนผู้โดยสาร
  - **ห้ามเปลี่ยนยานพาหนะ/พนักงานขับรถจากฝั่งผู้จอง** — `PUT /api/vehicle-bookings/:id/edit`
    ฝั่งเซิร์ฟเวอร์บังคับด้วย `ownerOnly` (ไม่สนใจ `vehicle_id`/`driver_name` ที่ส่งมา)
    เพราะการจัดรถเป็นหน้าที่เจ้าหน้าที่/ผู้อนุมัติ (หน้าต่าง "✎ แก้ไขการจองยานพาหนะ")
  - ผู้จองแก้รายการของคนอื่น → **403** · admin/ผู้อนุมัติขั้นต้นยังแก้ได้ทุกอย่างเหมือนเดิม
  - เช็ควัน/เวลาชนกับรถคันเดิม (ถ้ามีการจัดรถแล้ว) ก่อนบันทึก
  - เทสต์กันไว้ที่ `backend/scripts/test-vehicle-owner-edit.js` (อยู่ใน `npm run verify`)
- **เจ้าของรายการจองยานพาหนะ "ขอยกเลิก" → เจ้าหน้าที่อนุมัติยกเลิกแล้วลบรายการ** (ผู้ใช้สั่ง 11 ธ.ค. 2569)
  - ใน **▭ รายการจองทั้งหมด** คอลัมน์ "จัดการ" ของแถวที่ฉันเป็นเจ้าของ มีปุ่ม **"✕ ขอยกเลิก"**
    (`status` = pending หรือ approved · ถ้าส่งคำขอไปแล้วซ่อนปุ่ม + ขึ้นป้าย **"↻ ขอยกเลิก"**)
  - กดแล้ว → `PUT /vehicle-bookings/:id/cancel-request` → `vehicle_bookings.cancel_status = 'cancel_requested'`
    **ยังไม่ลบรายการ** (เจ้าของลบเองไม่ได้ถ้าอนุมัติแล้ว)
  - **เจ้าหน้าที่** = ผู้ที่ถูกกำหนดเป็นผู้อนุมัติการจองยานพาหนะ (ขั้นใดขั้นหนึ่ง) หรือ admin
    → เห็นปุ่ม **"✓ อนุมัติยกเลิก"** (`canConfirmCancel`) → `PUT /vehicle-bookings/:id/cancel-confirm`
    · **ลบรายการทันที ไม่ผ่านขั้นอนุมัติ** (ไม่เรียก `approvals.approveRequest`)
    · แจ้ง Telegram **เจ้าของรายการ + พนักงานขับรถ** (ผ่าน `telegram.notifyVehicleCancelled`)
  - **เจ้าของไม่ลบรายการเองแล้ว** — `canCancelRow()` เหลือ admin/ผู้อนุมัติขั้นต้น (ปุ่ม "✕ ยกเลิก")
  - คอลัมน์ `vehicle_bookings.cancel_status` อยู่ใน `SCHEMA_SQL` + `COLUMN_MIGRATIONS`
  - เทสต์กันไว้ที่ `backend/scripts/test-vehicle-cancel-request.js` (14 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [62]
- **เอกสาร ▭ บันทึกการขอใช้ยานพาหนะ แสดงเวลาเริ่ม/สิ้นสุดต่อท้ายวันที่** (ผู้ใช้สั่ง 11 ธ.ค. 2569)
  - แถว `ตั้งแต่วันที่` → `<วันที่>  ตั้งแต่เวลา <เวลาเริ่ม> น.`
  - แถว `ถึงวันที่` → `<วันที่>  ถึงเวลา <เวลาสิ้นสุด> น.`
  - ใช้ `docTime()` ใน `VehicleDoc.vue` (ไม่มีเวลา → `-`) · เอกสารที่พิมพ์ก็ได้เวลาไปด้วย
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [63]
- **ชิปในมุมมองปฏิทินของหน้าจองยานพาหนะแสดงชื่อรถเต็ม (ไม่แสดงทะเบียน)**
  - ข้อความ = `ชื่อรถ + เวลาเริ่ม` เช่น "รถตู้เทา 9506 08:30"
    (เดิมตัดเอาคำแรกของชื่อรถ ทำให้แยกไม่ออกว่าเป็นคันไหน)
  - **ห้ามต่อท้ายด้วยทะเบียน** (`vehicle_plate` / `plate`) — ชื่อรถมีเลขคันอยู่แล้ว
  - ถ้ายังไม่ได้จัดรถ (มอบเจ้าหน้าที่จัดให้) → "🤝 มอบเจ้าหน้าที่จัดให้ <เวลา>"
  - จองหลายวัน → วันต่อเนื่องขึ้นต้นด้วย `↳`
  - `theme.css` ตั้ง `.cal-chip` เป็น `nowrap + ellipsis` (ห้ามแก้) → override เฉพาะชิป
    ของยานพาหนะด้วยคลาส `.cal-chip.chip-vehicle` ใน `<style scoped>` ของ `BookingCalendar.vue`
    ให้ตัดขึ้นบรรทัดใหม่ได้ (เห็นชื่อเต็ม)
- **รายการยาวแบ่งหน้าละ 25 (มีเลขหน้า)**
  - ใช้ `frontend/src/components/ui/Pagination.vue` ร่วมกันทุกหน้า
    (`#/leave` · `#/vehicles` · `#/rooms` · `#/memos` · `#/travel` + `#/travel-school`)
  - ทุกรายการเรียง **เก่า → ใหม่** (รับ DESC จาก backend แล้ว `slice().reverse()`)
    → **หน้า 1 = รายการที่ 1 (รายการแรก)** · **หน้าสุดท้าย = รายการล่าสุด**
  - ในแต่ละหน้าแสดง **จากล่างขึ้นบน** (เลขรายการมาก/ใหม่กว่าอยู่บนสุด)
    → บนสุดของหน้าสุดท้าย = รายการปัจจุบัน (ล่าสุด)
  - เปิดหน้า/เปลี่ยนตัวกรอง/แท็บ/ปี → ไป **หน้าสุดท้าย** (ให้เห็นรายการล่าสุดเป็นหน้าปัจจุบัน)
  - **แสดงด้านบนขวา เหนือตาราง** พร้อมข้อความ "รายการที่ 1–25 จาก 60 · หน้า 1/3"
  - ถ้ามีหน้าเดียว ไม่แสดงแถบเลขหน้า
  - ⚠️ อย่า paginate ด้วยการตัดข้อมูลก่อนกรอง — ให้กรอง/เรียงให้เสร็จแล้วค่อย `slice`
- **ปี พ.ศ.** — ทุก endpoint ที่มีตัวกรองปีรับ `year` เป็น พ.ศ. และกรองด้วยช่วงวันที่จริง
  (เคยพบบั๊กที่ใช้ `doc_no LIKE '%/2569%'` ซึ่งผิด เพราะเลขที่หนังสือไม่ได้ผูกกับปีเสมอ)
  ใช้ `backend/lib/year-filter.js` เสมอ
- **หมายเหตุเรื่องปี พ.ศ.** — ทุก endpoint ที่มีตัวกรองปีรับ `year` เป็น พ.ศ.
  และกรองด้วยช่วงวันที่จริง (ใช้ `backend/lib/year-filter.js` เสมอ)
  - **ตัวกรองปี พ.ศ. ของทุกหน้าเริ่มต้นที่ "ทุกปี"** (ผู้ใช้สั่ง 9 ธ.ค. 2569 · ยกเลิกนโยบายเดิม
    "ตัวกรองปีเริ่มที่ปีปัจจุบันเสมอ")
    · `#/documents` · `#/rooms` · `#/vehicles` · `#/memos` · `#/travel` · `#/travel-school`
      · `#/incidents` → `year = ref('')` / `yearFilter = ref('')`
    · `#/leave` → `fy = ref('')` (ทุกปีงบประมาณ)
    · ตัวเลือก "ทุกปี"/"ทุกปีงบประมาณ" อยู่ **ตัวเลือกแรก** ของ select ทุกหน้า
    · เหตุผล: เปิดหน้ามาไม่เห็นรายการของปีก่อน และป้ายบนการ์ดเมนูไม่ตรงกับรายการที่เห็น
    · เทสต์กันไว้ที่ `check-form-wiring.mjs` หัวข้อ [60]
  - **ปั้มรับ (`DocumentsStampEditor`) = เขียนทับไฟล์เดิม และไม่ลดคุณภาพ** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
    · **ไฟล์ที่แนบใหม่ (ยังไม่บันทึก) แล้วปั้ม** → แทนที่ไฟล์ในแถวนั้นเลย (`stampRowKey` + `row.file = f`)
      **ห้ามต่อท้าย** ไม่งั้นเอกสารจะมี 2 ไฟล์ (เกินมา 1) — ผู้ใช้แจ้ง 3 ธ.ค. 2569
    · **ไฟล์เดิมของเอกสาร** → `stampReplacePath` + `stampedFile` → เซิร์ฟเวอร์เขียนทับในที่เดิม
    · **PDF**: ฝังเฉพาะรูปที่ปั้ม/ข้อความ (เป็นภาพเล็ก) ลงบนหน้าต้นฉบับด้วย pdf-lib
      **ห้าม rasterize หน้าทั้งหน้า** (เดิมวาดทุกหน้าเป็น PNG แล้วฝัง → ภาพแตก ไฟล์บวม)
    · **รูปภาพ**: วาดที่ `naturalWidth/naturalHeight` และบันทึกเป็น **รูปแบบเดิม** (PNG/JPEG/WebP · q=0.95)
    · ชื่อไฟล์ที่ส่งกลับ = ชื่อไฟล์เดิม → เซิร์ฟเวอร์ `PUT /documents/:id` เห็น `stamp_replace`
      แล้ว **`fs.copyFileSync` ทับไฟล์เดิมในที่เดิม** (ลบไฟล์ชั่วคราวของ multer)
      → path/ชื่อไฟล์ในฐานข้อมูลไม่เปลี่ยน และไม่มีไฟล์ใหม่บนดิสก์
    · **หน้า PDF ที่มี `/Rotate` ต้องปั้มแล้วไม่เอียง** (ผู้ใช้แจ้ง 15 ธ.ค. 2569)
      · อาการ: ทะเบียนหนังสือรับ เลขรับ 16146 ปั้มรับแล้วตรากลายเป็นแนวนอน (เอกสารตั้งปกติ)
      · สาเหตุ: PDF เก็บเนื้อหาในพิกัดก่อนหมุน · pdf.js หมุนหน้าตาม `/Rotate` ให้ตอนแสดง
        แต่ `page.getSize()` ของ pdf-lib คืนขนาด MediaBox ที่ยังไม่หมุน → วางภาพตรง ๆ
        แล้ว viewer หมุนทั้งหน้า ตราจึงถูกหมุนตามไปอีกชั้น
      · แก้: `pdfStampRect()` + `normRotation()` แปลงพิกัดจาก "หน้าที่มองเห็น" เป็นพิกัด PDF
        ตามมุม 0/90/180/270 แล้ว `page.drawImage(..., rotate: degrees(angle))`
        · ใช้ `page.getCropBox()` (พื้นที่ที่ pdf.js เรนเดอร์) + offset `box.x/box.y`
        · ขนาดที่มองเห็นสลับ W/H เมื่อมุมเป็น 90/270
      · เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊸
    · เทสต์: `test-doc-stamp-replace` (ปรับ) + `test-doc-stamp-inplace` (ใหม่ · ตรวจว่าไม่มีภาพขนาดเท่าหน้าอบ)
      และ `check-form-wiring` หัวข้อ ㊸
    · ⚠️ ในเบราว์เซอร์ที่แท็บไม่ถูกวาด (`requestAnimationFrame` ไม่ทำงาน) pdf.js จะเรนเดอร์ไม่จบ
      → ปุ่ม "ปั้มรับ" ถูก disable (ปัญหาสภาพแวดล้อม ไม่ใช่โค้ด)
- **โรงเรียนส่งหนังสือถึง "กลุ่มงาน" ใน สพป. ได้ (ไม่ผ่านสารบัญเขต · ไม่ลงทะเบียนรับ)** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - หน้าต่าง **"▲ ส่งหนังสือไป สพป.แพร่ เขต 2"** (ฝั่งสถานศึกษา) — ช่อง "ส่งถึง" เป็น **select**
    · ค่าเริ่มต้น = **"สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 (ส่งถึงเจ้าหน้าที่สารบัญเขต)"**
      → พฤติกรรมเดิม: ผู้รับ = เจ้าหน้าที่สารบัญเขต + ระบบรัน `reg_no` (ลงทะเบียนรับ)
    · ตัวเลือกอื่น = **สังกัด/กลุ่มงานใน สพป.** (จาก `GET /workplace-groups`) → `to_org = "กลุ่ม:<ชื่อกลุ่ม>"`
      → ผู้รับ = **บุคลากรทุกคนในกลุ่มงานนั้น** (`users.workplace = กลุ่ม`) · **ไม่ผ่านเจ้าหน้าที่สารบัญเขต**
      · **ไม่ลงทะเบียนรับ** (`reg_no` ว่าง · `is_registered = 0` → ไม่เข้าแท็บทะเบียนหนังสือรับ)
      · ขึ้นข้อความเตือนใต้ช่องเมื่อเลือกกลุ่ม
  - เซิร์ฟเวอร์ (`POST /documents`, `sender_type='school'`):
    · `toOfficeGroup = to_org ขึ้นต้นด้วย "กลุ่ม:"` → ข้ามการรัน `nextDocNo('documents','reg_no')`
    · ผู้รับ = `SELECT id FROM users WHERE COALESCE(user_group,'office') <> 'school' AND status='active' AND workplace IN (…)`
      · ⚠️ ต้อง `.run(docId, s.id)` ไม่ใช่ `s` (เคยพลาด: ส่ง object ทั้งแถว → INSERT IGNORE เงียบ → ไม่มีผู้รับเลย)
  - หนังสือยังเข้ารายการ "หนังสือรับ" ของสมาชิกกลุ่ม (สถานะใหม่) — ตรวจด้วย `/my-incoming?source=school`
  - ⚠️ ข้อความเตือนใต้ select ต้องใช้ **`<span>` ไม่ใช่ `<div>`** เพราะ `theme.css`
    บังคับ `#send-to-panel > div { display: block !important; border: none !important }` (ห้ามแก้ theme.css)
  - เทสต์: `backend/scripts/test-school-send-group.js` (11 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊾
- **ลงเวลาเข้างานหลัง 08:30 → ถามหมายเหตุ (ไม่บังคับ) + คอลัมน์ "หมายเหตุ"** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - กดปุ่ม **"⬡ ลงเวลาเข้างาน"** (หน้า `#/clock`) หรือ **"⬡ เข้างาน"** (การ์ดหน้าแรก) ตอน **08:31 เป็นต้นไป**
    → เปิดหน้าต่าง **"หมายเหตุ"** (`#clock-in-note` / `#home-clock-in-note`) มีช่องพิมพ์ (ไม่บังคับ) + ปุ่ม **"เข้างาน"**
    · กด "เข้างาน" ในหน้าต่าง → ลงเวลาจริงพร้อมหมายเหตุ (ยังตรวจ GPS ตามปกติ เพราะเป็นการเข้างาน)
    · ก่อน 08:31 → ลงเวลาทันทีเหมือนเดิม (ไม่ถาม)
    · ค่าเริ่มต้นของ threshold: `NOTE_FROM = '08:31'` (ทั้ง `ClockPage.vue` และ `HomePage.vue`)
  - เซิร์ฟเวอร์: `POST /time/check` รับ `note` (ไม่บังคับ) → เก็บใน **`time_records.note`** (คอลัมน์เดิมที่ว่างอยู่)
    · ตัดช่องว่างหัวท้าย · ยาวไม่เกิน **500 ตัวอักษร** (`slice(0, 500)`)
    · ใช้ทั้งตอน INSERT แถวใหม่ และ UPDATE แถวเดิม (กรณีมีแต่ `ot_in` ของวันนั้น)
  - ตาราง **"▭ บันทึกเวลาทำงานของเจ้าหน้าที่"** มีคอลัมน์ **"หมายเหตุ"** ต่อจาก **"เวลาเข้า"** (ก่อน "เวลาออก")
    · แถวไปราชการ/ลา/ไม่ได้ลงชื่อ → เว้นว่าง · ไม่มีหมายเหตุ → "-" สีเทา
    · คลาส `.note-td` ตัดขึ้นบรรทัดใหม่ได้ (theme.css ตั้ง td เป็น nowrap — ห้ามแก้ theme.css)
  - เทสต์: `backend/scripts/test-clock-note.js` (9 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊿
  - ⚠️ **`verify:pages` ต้องกดยืนยันในหน้าต่างหมายเหตุด้วย** — action ของหน้า `#/clock`
    ใช้ `async` IIFE (harness ใส่ `awaitPromise: true` ให้แล้ว) คลิกปุ่มเข้างาน →
    ถ้ามี `#clock-in-note-ok` ให้กรอก note แล้วกดยืนยัน ไม่งั้นการลงเวลาจะไม่เกิด
    แล้วเทสต์ 4 ข้อของหน้า clock จะแดง (เจอจริง 4 ธ.ค. 2569)
- **รายการหนังสือส่ง ไม่มีคอลัมน์ "สถานะ"** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - ใช้กับ **หนังสือส่งไปสถานศึกษา · หนังสือส่งภายในเขต (สพป.) และหนังสือส่งของสถานศึกษา**
  - หนังสือที่ถูกส่งกลับเพื่อแก้ไขยังเห็นสถานะได้ที่: หน้าต่างดูรายละเอียด + แถบเตือนใต้ตาราง
    (`returnedRows` → "สิ่งที่ให้แก้ไข") · คอลัมน์ "สถานะ" ของ **หนังสือรับ** ยังอยู่ (อ่านแล้ว/ใหม่)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊽
- **คอลัมน์ "วันที่" ของหนังสือรับ/หนังสือส่ง มีเวลาเป็นบรรทัดเล็กจาง ๆ ใต้** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - แสดง `HH:MM` ใต้ `DD/MM/BBBB` — ตัวอักษร **11px** (วันที่ 14.5px) สี `#94a3b8` (วันที่ `#1e293b`)
  - เวลามาจาก `documents.created_at` (`docTimeOf()` ใน `DocumentsPage.vue` — ตัดเฉพาะ `HH:MM`)
    เพราะคอลัมน์ `date` เก็บแค่วันที่
  - เฉพาะแท็บ `incoming` / `outgoing` · แท็บอื่น (`incoming_reg` ฯลฯ) ไม่มีบรรทัดนี้
  - เทมเพลต: `c.cell(r).sub` → `<span class="cell-sub">` (แสดงเมื่อมีค่าเท่านั้น)
  - ⚠️ **ห้ามลบ fallback ของคอลัมน์ที่ไม่มี `cell()`/`kind`** — `<template v-if="!c.cell && !c.kind">{{ r[c.key] }}</template>`
    ต้องมี `!c.kind` ด้วย ไม่งั้นคอลัมน์ `toOrg` (ถึง) จะแสดงข้อความซ้ำ 2 รอบ
    (เคยพลาด 4 ธ.ค. 2569: ลบ fallback ตอนเพิ่มบรรทัดเวลา → คอลัมน์ "เรื่อง" กับ "จาก" ว่างทั้งตาราง)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊽
- **คอลัมน์ "ไฟล์" = ไอค่อนเอกสาร → เปิดหน้าต่างดูไฟล์แนบทั้งหมด** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
  - ทุกแท็บของหน้าหนังสือราชการ: มีไฟล์แนบ → ปุ่ม **📄 + จำนวนไฟล์** (`DocumentsPage.openFiles`)
    · คลิก → `DocumentsFilesModal.vue` แสดง **ทุกไฟล์** ของเอกสารนั้น (ชื่อที่ผู้ใช้ตั้งไว้ · ถ้าไม่มีใช้ชื่อจริง ·
      ชื่อเก่าที่เป็น "?" ใช้ชื่อไฟล์จริง) พร้อมลิงก์ `/uploads/…` (`UI.encodePath`)
  - ไม่มีไฟล์แนบ → `-`
  - ⚠️ เดิมเป็นลิงก์ "✎ เปิดไฟล์" ที่เปิดไฟล์เดียวตามแท็บ (`displayFile`) — ลบออกแล้ว
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊷
- **หน้าหนังสือราชการ: แบ่งหน้าอย่างหน้าคำขอไปราชการ — เลขหน้า 10 หน้า** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
  - ทุกแท็บใช้ `<Pagination :max-numbers="10">` (เดิมเป็น `<select id="doc-page">` ที่แสดง ◀/▶ + เลขหน้า)
  - **หน้า 1 = รายการแรก (เก่าสุด) · หน้าสุดท้าย = รายการปัจจุบัน (ล่าสุด)**
    · backend ส่งมาใหม่ → เก่า (`ORDER BY id DESC`) → `orderedDocs = docs.slice().reverse()`
    · ในแต่ละหน้าแสดงใหม่ → เก่า (บนสุด = ใหม่สุดของหน้านั้น) — เหมือนหน้า `#/memos` / `#/travel`
    · หน้าละ 25 รายการ (`PAGE_SIZE`)
  - เปิดแท็บ/เปลี่ยนปี/กลุ่มงาน/ค้นหา → **ไปหน้าสุดท้ายเสมอ** (`currentPage.value = totalPages.value` ใน `load()`)
    · **ไม่จำหน้าค้างไว้แล้ว** (เดิม `localStorage['doc_page_<tab>']` ทำให้กลับไปหน้าของแท็บนั้น)
      — ผู้ใช้สั่ง 4 ธ.ค. 2569: ทุกแท็บเริ่มที่หน้าล่าสุด
  - `Pagination.vue` มี prop `maxNumbers` (ค่าเริ่มต้น 7 → หน้าอื่นไม่เปลี่ยน)
    · หน้าแรก (1) และหน้าสุดท้ายแสดงเสมอ · ตรงกลางไม่เกิน `maxNumbers - 2` · ที่เหลือใช้ `…`
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊵
- **"หนังสือส่ง" ของเจ้าหน้าที่ สพป. แยก 2 แท็บ** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - **🏫 หนังสือส่งไปสถานศึกษา** — มีปลายทางเป็นโรงเรียน
    (มีแถวใน `document_school_targets` **หรือ** `to_org` ขึ้นต้นด้วยรหัส 7–8 หลัก
     หรือขึ้นต้นด้วย `ส่งทุกโรงเรียน`/`ส่งกลุ่มโรงเรียน`/`กลุ่มโรงเรียน`)
  - **🏢 หนังสือส่งภายในเขต** — ที่เหลือ (ส่งถึงเจ้าหน้าที่ สพป./กลุ่มงาน)
  - เซิร์ฟเวอร์: `GET /documents?doc_type=outgoing&source=school|office` (เฉพาะฝั่งสำนักงาน)
  - หน้าเว็บ: `#doc-outgoing-source` (`OUTGOING_SOURCES` · `outgoingSource` ค่าเริ่มต้น `school`)
    · `activeSource` ใช้ร่วมกับแท็บหนังสือรับ (ส่ง `source=` + ใช้ในไฟล์ Excel)
  - เทสต์: `backend/scripts/test-outgoing-source-tabs.js` (อยู่ใน `npm run verify`)
- **แท็บ "▭ ทะเบียนหนังสือรับ" — เจ้าหน้าที่ สพป. ทุกคนเห็น (อ่านอย่างเดียว)** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - เดิมแท็บนี้เห็นเฉพาะ admin + เจ้าหน้าที่สารบัญเขต → ตอนนี้ `tabs` ใน `DocumentsPage.vue`
    push `TYPES[2]` ให้ทุกบัญชีที่ไม่ใช่สถานศึกษา (`if (!isSchoolUser.value) out.push(TYPES[2])`)
  - **ปุ่ม "▭ ลงทะเบียนหนังสือรับ"** ยังแสดงเฉพาะ admin/สารบัญเขต (`show: isAdmin || isOfficeDocStaff`)
  - **แก้ไข/ลบ** เฉพาะ admin/สารบัญเขต (+ สารบัญสถานศึกษาของโรงเรียนนั้น)
    · `prepareDocRows()`: `isIncomingRegistryRow` (`doc_type='incoming'` หรือ หนังสือโรงเรียนที่ `is_registered=1`)
      → `can_edit = isAdmin || officeClerk || schoolClerk…` (ไม่ให้สิทธิ์จาก `created_by` ของแถวทะเบียน)
    · `PUT /documents/:id` / `DELETE /documents/:id`: ถ้าเป็นแถวทะเบียนรับและไม่ใช่ admin/สารบัญเขต → **403**
      ("เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่แก้ไข/ลบหนังสือในทะเบียนหนังสือรับได้")
    · ปุ่ม "✕ นำออกจากทะเบียน" และ "✉️ ส่งไปรษณีย์ภายในเขต" แสดงเฉพาะ admin/สารบัญเขต
      (ผู้ใช้สั่ง 4 ธ.ค. 2569: คนอื่นเห็นแค่ 👁️)
  - เซิร์ฟเวอร์ `GET /my-incoming-registered` ฝั่งสำนักงาน: แสดงรายการเดียวกับที่สารบัญเขตเห็นทุกคน
  - เทสต์: `backend/scripts/test-incoming-registry-readonly.js` (10 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [53]
- **"หนังสือรับ" ของเจ้าหน้าที่ สพป. แยก 2 แท็บ** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
  - **🏫 หนังสือรับจากสถานศึกษา** — หนังสือที่ส่งมาจากบัญชีฝั่งสถานศึกษา
    (`sender_type IN ('school','school_to_school')` หรือผู้สร้าง `user_group='school'`)
  - **🏢 หนังสือรับภายในเขต** — **เฉพาะหนังสือที่เจ้าหน้าที่ สพป. ส่งผ่าน "✉ ส่งไปรณีย์ภายในเขต"**
    (`sender_type='office'` และ `is_dispatch = 1`) — ผู้ใช้สั่ง 4 ธ.ค. 2569
    · **ไม่เอาหนังสือใน "▭ ทะเบียนหนังสือรับ"** (เช่นหนังสือจากโรงเรียนที่ลงทะเบียนรับแล้ว) มาแสดง
      (กลับคำสั่งเดิมของ 4 ธ.ค. เช้า ที่เคยให้ลงทะเบียนแล้วโผล่ในแท็บนี้)
    · **รวมหนังสือที่ส่งถึงฉันโดยตรง** (มีแถว `document_recipients` เป็นฉัน) แม้ไม่ได้ตั้งธง `is_dispatch`
      — ผู้ใช้แจ้ง 9 ธ.ค. 2569: ข้อมูลเก่าบางใบ `sender_type` ว่าง/ส่งเฉพาะบุคคล → ป้ายขึ้นแต่ในแท็บไม่มีใบให้เปิด
    · ผู้รับเห็นเฉพาะใบที่ส่งถึงตัวเอง/กลุ่มของตัวเอง (มาจาก dr.id) ·
      **ผู้ส่งไม่เห็นใบที่ตัวเองส่งในกล่องรับ** (คำสั่ง 6 ธ.ค. 2569)
  - เซิร์ฟเวอร์: `GET /my-incoming?source=school|office` (ไม่ส่ง = ทั้งหมด · ใช้เฉพาะฝั่งสำนักงาน)
  - หน้าเว็บ: แถวปุ่ม `#doc-incoming-source` (`INCOMING_SOURCES` · `incomingSource` ค่าเริ่มต้น `school`)
    · แสดงเฉพาะแท็บ `incoming` ของเจ้าหน้าที่ สพป. (ไม่แสดงฝั่งสถานศึกษา)
    · เปลี่ยนแท็บ → ไปหน้าสุดท้าย + โหลดใหม่ (`source=` ใน query)
    · ไฟล์ Excel ส่งตัวกรองเดียวกัน (`DocumentsExportModal` prop `extraQuery`)
  - เทสต์: `backend/scripts/test-incoming-source-tabs.js` (อยู่ใน `npm run verify`) + `check-form-wiring` ㊹
- **แท็บ "▼ หนังสือรับ" ของเจ้าหน้าที่ สพป. เห็นหนังสือของทุกกลุ่มงาน** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
  - หนังสือที่ **ฝั่งสำนักงานส่ง** (`sender_type='office'`) และมีผู้รับเป็นเจ้าหน้าที่ฝั่งสำนักงาน
    (กลุ่มงานใดก็ได้) → เจ้าหน้าที่ สพป. ทุกคนเห็นใน "หนังสือรับ" (เดิมเห็นเฉพาะแถวผู้รับของตัวเอง)
  - `/my-incoming` (ฝั่งสำนักงาน) เปลี่ยนจาก `JOIN document_recipients` เป็น
    `LEFT JOIN … dr.user_id = ฉัน` + เงื่อนไข `dr.id IS NOT NULL OR (sender_type='office' AND EXISTS(ผู้รับฝั่ง office))`
    · สถานะ "อ่านแล้ว" ยังเป็นของแต่ละคน (`dr.is_read` ของแถวตัวเอง · ไม่มีแถว = "ใหม่")
    · `PUT /document-recipients/:id/read` สร้างแถวผู้รับของตัวเองให้เมื่อยังไม่มี (is_read=1)
  - **ไม่เห็น** หนังสือที่ส่งถึงสถานศึกษา และ **ไม่เห็น** จดหมายที่โรงเรียนส่งตรงถึงสารบัญเขตคนเดียว
    (นั่นไม่ใช่ "ส่งจากเจ้าหน้าที่สารบัญเขต")
  - **หนังสือภายในเขตที่ "ฉันเป็นคนส่ง" = อ่านแล้วอัตโนมัติ** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
    · `/my-incoming` ฝั่งสำนักงาน: `CASE WHEN dr.is_read=1 THEN 1 WHEN d.sender_type='office' AND d.created_by=ฉัน THEN 1 ELSE 0 END`
    · ผู้รับคนอื่น (ไม่ใช่คนส่ง) ยังเป็น "ใหม่" ตามปกติ
  - **ไม่เห็น "ใบส่งต่อภายใน"** (ผู้ใช้สั่ง 3 ธ.ค. 2569) — หนังสือที่สร้างจากหน้าต่าง
    "✉ ส่งไปรณีย์ภายในเขต" (ธง `documents.is_dispatch = 1`) เพราะเป็นสำเนาส่งต่อของหนังสือต้นฉบับ
    · **ตัดออกจากเส้นทาง "เห็นของทุกกลุ่มงาน" เท่านั้น** (คนที่ไม่ใช่ผู้รับไม่เห็นซ้ำ)
    · **ผู้รับจริงของใบส่งต่อยังเห็น** (เช่น สมาชิกกลุ่มที่ถูกส่งถึง) — ผู้ใช้แจ้ง 3 ธ.ค. 2569
      (หนังสือเลขรับ 15879 ส่งเข้ากลุ่มนิเทศฯ แล้วกลุ่มไม่เห็น เพราะเคยกรองทิ้งทั้งตาราง)
    · ตั้งธงตอนสร้าง (`fd.append('is_dispatch','1')` + `POST /documents` รับ `is_dispatch`)
    · `migrate()` มี `backfillDispatchFlag()` ตั้งธงให้ของเก่า (หนังสือส่งของสำนักงาน · ไม่มีเลขที่ ·
      ยังไม่ลงทะเบียน · ถึง "กลุ่ม:…"/"ทุกคน…")
  - เทสต์กันไว้ที่ `backend/scripts/test-incoming-office-all-groups.js` (อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊶
- **แท็บ "▼ หนังสือรับ" มีคอลัมน์ "เลขหนังสือรับ"** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
  - ค่า = `documents.reg_no` ของหนังสือฉบับเดียวกัน (เลขที่ลงทะเบียนใน "▭ ทะเบียนหนังสือรับ")
    → ไม่ต้องสลับแท็บไปดูก่อนว่าเลขอะไร
  - ยังไม่ลงทะเบียน (`reg_no` ว่าง) → แสดง "-" สีเทา · ลงทะเบียนแล้ว → ตัวหนาสีเขียวเข้ม
  - อยู่ต่อจากคอลัมน์ "เลขที่หนังสือ" (`DocumentsPage.columns` — `if (t === 'incoming')`)
  - ไฟล์ Excel ของแท็บนี้มีคอลัมน์นี้ด้วย (`EXPORT_COLS.incoming` ใน `src/lib/documents.js`)
  - ⚠️ การลงทะเบียนจากแท็บหนังสือรับ (ปุ่ม "▼ ลงทะเบียน" ของแถว) **แก้แถวเดิม** (`PUT /documents/:id`)
    → `reg_no` จึงอยู่แถวเดียวกับรายการหนังสือรับโดยตรง
    (ปุ่ม "▭ ลงทะเบียนหนังสือรับ" ที่ไม่มีแถวต้นทางจะสร้างแถวใหม่ — ไม่ผูกกับหนังสือรับฉบับใด)
  - เทสต์กันไว้ที่ `backend/scripts/test-incoming-reg-no.js` (อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊴
- **admin แก้ไขคำขอไปราชการได้ทุกสถานะ + แก้ผลการพิจารณา** (ผู้ใช้สั่ง 6 ธ.ค. 2569)
  - ปุ่ม **✎ แก้ไข** ในรายการ `#/travel` และ `#/travel-school` แสดงให้ admin **ทุกแถว**
    (`canEditTravel()` → `if (Auth.isAdmin()) return true;`)
  - ฟอร์มแก้ไขของ admin มีส่วน **"ผลการพิจารณา (แก้ไขโดยผู้ดูแลระบบ)"**
    (`#tf-ap-<level>-<ตัวเลือก>`) ต่อขั้น:
    · ติ๊ก/ยกเลิก ตัวเลือกได้ทั้งชุด (สพป.: ควรอนุญาต · ไม่ควรอนุญาต · ควรอนุมัติ · ไม่ควรอนุมัติ ·
      อนุญาต · ไม่อนุญาต · อนุมัติ · ไม่อนุมัติ · สถานศึกษา: 4 ตัวเลือกแรก/อนุญาต)
    · ช่องเหตุผลของตัวเลือกที่ขึ้นต้นด้วย "ไม่" (`#tf-ap-reason-<level>-<ตัวเลือก>`)
    · เลือกตำแหน่งลงนาม (`#tf-ap-pos-<level>` · `approvePositionOptions`)
    · **วันที่พิจารณา** (`#tf-ap-date-<level>` · `ThaiDateField` v-model `a.atDate` — ผู้ใช้สั่ง 22 ธ.ค. 2569)
      · ส่ง `at` = วันที่ใหม่ + เวลาเดิม (`YYYY-MM-DD HH:MM:SS`) ไปกับ `approval_data`
      · backend อัปเดตเฉพาะ `entry.at` (ตรวจรูปแบบ `YYYY-MM-DD` หรือ `YYYY-MM-DD HH:MM:SS`) — ไม่กระทบ
        ผู้พิจารณา/ชื่อ/ลายเซ็น/ตำแหน่ง/ข้อความ/ตัวเลือก/สถานะ/ขั้นอนุมัติ/วันที่เดินทาง/ฟิลด์อื่นของคำขอ
      · ใช้ได้ทั้ง `✎ แก้ไขคำขอไปราชการ` และ `✎ แก้ไขคำขอไปราชการ (สถานศึกษา)` (component เดียวกัน)
  - ส่งกลับเป็น `approval_data` = `[{ level, note, position }]` · เซิร์ฟเวอร์
    (`isAdmin && b.approval_data !== undefined`) รวมเข้ากับ `approval_data` เดิม **โดยคงผู้พิจารณา/เวลาเดิม**
    เปลี่ยนเฉพาะ `note` (JSON `{choices, reasonMap}`) กับ `position`
  - admin แก้ `chosen_supervisor_id` ได้แม้อนุมัติแล้ว (เดิมบล็อกทุกคน)
  - **ฟอร์มแก้ไขแสดงชื่อ/ตำแหน่ง/กลุ่มของ "เจ้าของรายการ" ไม่ใช่ของ admin** (ผู้ใช้สั่ง 6 ธ.ค. 2569)
    · `applicant` computed: โหมดแก้ไขใช้ `record.user_title` · `first_name/last_name` · `position` · `workplace`
      (API `/travel` SELECT ไว้แล้วด้วย `u.title AS user_title`)
    · ใช้กับ ชื่อ-สกุล · ตำแหน่ง · กลุ่ม/หน่วย · "เขียนที่" (โรงเรียนของเจ้าของ) · ค่าเริ่มต้น `writing_at`
  - **เอกสาร (👁️ รายละเอียดคำขอไปราชการ) แสดงจำนวนเงินมี `,`** (ผู้ใช้สั่ง 6 ธ.ค. 2569)
    · `money(v)` ใน `TravelDoc.vue` — `toLocaleString('en-US', { maximumFractionDigits: 2 })`
      (`1234567.89` → `1,234,567.89` · `1200.5` → `1,200.5`)
    · ใช้กับ ค่าเบี้ยเลี้ยง/ที่พัก/พาหนะ/อื่น ๆ และยอดงบประมาณ/โครงการ
    · ข้อมูลเก่าที่เก็บเป็นตัวเลขอยู่แล้วแสดงถูกต้องทันที (ไม่ต้อง migrate)
  - เจ้าของ (ไม่ใช่ admin) ยังแก้ได้เฉพาะ pending/returned และยังไม่ได้อนุมัติขั้นต้น
  - เทสต์: `backend/scripts/test-travel-admin-edit.js` (11 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [55]
- **admin แก้ไขคำขอลาได้ทุกขั้นตอนอนุมัติ (ทุกแท็บของหน้า ☀ ขออนุญาตลา)** (ผู้ใช้สั่ง 22 ธ.ค. 2569)
  - ปุ่ม **✎ แก้ไข** แสดงเฉพาะ admin อยู่แล้ว (`LeavePage.vue` · `v-if="Auth.isAdmin()"`) — ใช้ได้กับทุกแท็บรายการลา
    (`general` · `vacation` · `general-school`) ทุกระยะ (pending / approved / rejected) โดยไม่รีเซ็ตการอนุมัติเดิม
  - `LeaveForm.vue` (เฉพาะ `isEdit && isAdminUser` · เฉพาะ admin จริง ๆ ส่งข้อมูล):
    · **การกำหนดผู้อนุมัติ (แก้ไขโดยผู้ดูแลระบบ)** — ต่อขั้นใน `record.chain`
      · ขั้นที่ยังไม่อนุมัติ → `<select id="lf-admin-chosen-<lv>">` (`adminChosen[1|2|3]` → `chosen_level1_id/2/3`)
        รายชื่อจาก `GET /leave/approver-candidates?scope=&level=1|2|3` (endpoint รองรับ level 1 แล้ว)
      · ขั้นที่อนุมัติแล้ว → แสดงชื่อผู้พิจารณาเดิมแบบอ่านอย่างเดียว (เปลี่ยนไม่ได้ → backend ตอบ 400)
      · เปลี่ยนผู้อนุมัติได้เฉพาะ `record.status === 'pending'` (`canChangeApprovers`)
    · **ผลการพิจารณา (แก้ไขโดยผู้ดูแลระบบ)** — ต่อ `record.approvals` (ขั้นที่อนุมัติแล้ว) เท่านั้น
      · ปุ่มติ๊ก `LEAVE_ADMIN_CHOICES` — ขั้น 1 `ตรวจสอบแล้ว` · ขั้น 2 `เห็นควรอนุญาต`/`ไม่เห็นควรอนุญาต` ·
        ขั้น 3 `อนุญาต`/`ไม่อนุญาต` (`#lf-ap-<level>-<ตัวเลือก>`)
      · `Position` (`#lf-ap-pos-<level>` · `approvePositionOptions` ของตำแหน่งผู้อนุมัติ) + `#lf-ap-note-<level>`
        (ข้อความความเห็น)
      · ข้อมูลเก่าที่ไม่มี `choices` → ค่าเริ่มต้น: ขั้น 3 `['อนุญาต']` (เหมือนเอกสารเดิม) · ขั้น 2 เดาจาก note
    · save ส่ง `approval_data` = `[{ level, note, position, choices }]` + `chosen_level1_id/2/3`
      (ส่งเฉพาะ admin edit และ `adminLoaded` แล้ว)
  - `LeaveDoc.vue`: ปุ่มติ๊กในเอกสารอ่านจาก `approval_data[].choices` — ขั้น 3 ไม่มี choices → ติ๊ก `อนุญาต` เหมือนเดิม
    · ขั้น 2 แสดงแถวปุ่มติ๊กเมื่อมี `choices` (ขั้น 3 แสดงเสมอ)
  - Backend `PUT /leaves/:id` (`backend/routes/requests.js`):
    · admin ส่ง `chosen_level1_id/2/3` (0/ว่าง = ตามสายเดิม) → ตรวจว่าอยู่ใน `leaveApproverCandidates(scope, lv)`
      · ขั้นที่มีใน `approval_data` แล้วเปลี่ยนไม่ได้ → 400 `"ขั้นที่ N อนุมัติแล้ว..."` · ไม่ pending → 403
      · admin ส่ง `approval_data` → รวมเข้า `approval_data เดิม` เฉพาะ entry ที่มีอยู่แล้ว: แก้ `note` (≤2000),
        `position` (≤300), `choices` (กรองด้วย `LEAVE_ADMIN_CHOICES` ตามขั้น) — **คง `by/name/title/first_name/last_name/
        signature/workplace/role/at` เดิม และไม่แตะ `status`/`approval_level`/`decided_by`/`decided_at`**
      · เจ้าของ (ไม่ใช่ admin) ส่ง `approval_data`/`chosen_level*` → ถูกละเว้น (พฤติกรรมเดิม)
  - `backend/db.js`: เพิ่มคอลัมน์ `leave_requests.chosen_level1_id INT DEFAULT NULL` (ทั้ง `SCHEMA_SQL` และ `COLUMN_MIGRATIONS`)
  - `backend/lib/approvals.js`:
    · `leaveApproverIdsForRequest(row, 1)` → ถ้ามี `chosen_level1_id` ใช้คนนั้น
    · `leaveLevelsForRequest(row)` → ถ้ามี `chosen_level1_id` เพิ่มขั้น 1 ในสาย · **รวมขั้นที่มีใน `approval_data` เสมอ**
      (ขั้นที่อนุมัติแล้วไม่หายจากสายแม้ admin จะแก้ภายหลัง)
    · `backend/routes/ops.js` leavePending SELECT เพิ่ม `l.chosen_level1_id`
  - `LeavePage.vue`: `hasChosenApprover`/`isChosenApprover`/`myLevels`/ตัวกรองรายการของเจ้าหน้าที่การลา รองรับ `chosen_level1_id`
  - เทสต์: `backend/scripts/test-leave-admin-edit.js` (อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [84]
- **ฟอร์ม "✈ ยื่นคำขอไปราชการ" พิมพ์เครื่องหมาย "," ได้** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - ช่อง **จำนวนเงิน/ตัวเลข** เปลี่ยนจาก `type="number"` → **`type="text"` + `inputmode="decimal"`**
    (`#tf-expense-budget` · `#tf-expense-project` · `#tf-exp-<key>` · ช่อง "พร้อมด้วยคณะ จำนวน N คน")
    เพราะ `type="number"` ของเบราว์เซอร์ไม่รับ `,`
  - เพิ่ม `numVal(v)` — ตัด `,` และอักขระที่ไม่ใช่ตัวเลขก่อนแปลง (`"1,200.50"` → `1200.5`)
    ใช้ตอน `submit()` (`expense_budget_amount` · `expense_project_amount` · `expense_items` · `companions`)
    และใน `watch(companions)` (จำนวนช่องชื่อคณะ)
  - `numText(v)` — แสดงค่าในช่อง (0/ว่าง = ช่องว่าง) กันพิมพ์ต่อจาก "0" แล้วได้ "01200"
  - ค่าเริ่มต้นของช่องเหล่านี้เป็น `''` (ไม่ใช่ 0) · ติ๊กช่องค่าใช้จ่ายแล้วช่องว่างให้พิมพ์ได้ทันที
  - ช่องข้อความ (`type="text"`) ใส่ `,` ได้อยู่แล้ว
  - **จัดรูปแบบ `x,xxx,xxx.xx` อัตโนมัติขณะพิมพ์** (ผู้ใช้สั่ง 6 ธ.ค. 2569)
    · `formatNumInput()` — คั่นหลักพันด้วย `,` · รับ `.` 1 ตัว · ทศนิยมไม่เกิน 2 หลัก
      (`1234567` → `1,234,567` · `1234567.5` → `1,234,567.5` · `1234567.899` → `1,234,567.89`)
    · `formatIntInput()` — ช่องจำนวนเต็ม (จำนวนคณะ) คั่นหลักพัน ไม่รับทศนิยม
    · ผูกด้วย `:value` + `@input="onMoneyInput(...)"` / `onIntInput('companions', $event)`
      (ไม่ใช้ `v-model` แล้ว เพื่อเขียนค่าที่จัดรูปกลับลงช่องและคงตำแหน่งเคอร์เซอร์)
    · ตอนบันทึกยังใช้ `numVal()` ตัด `,` → เก็บเป็นตัวเลขจริง
    · ค่าที่โหลดมาแก้ไข (`fillFromRecord`) แสดงแบบมี `,` ด้วย (`numText()`)
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [54]
    + ทดสอบจริงในเบราว์เซอร์: `1,234,567.89` → บันทึกเป็น `1234567.89`
- **ฟอร์ม "▼ ลงทะเบียนรับหนังสือ": แนะนำคำที่เคยพิมพ์** (ผู้ใช้สั่ง 8 ธ.ค. 2569)
  - เซิร์ฟเวอร์: `GET /doc-suggest?kind=from|filename` → `{ items: [...] }` (ใหม่ → เก่า · ไม่ซ้ำ · ≤ 50)
    · `kind=from` = `documents.from_org` · `kind=filename` = `documents.file_names` (แยกด้วยจุลภาค)
  - ช่อง **"หนังสือจาก"** (dropdown เดิมของสถานศึกษา) — เพิ่มคำที่เคยพิมพ์และ **ไม่อยู่ในรายชื่อสถานศึกษา**
    ต่อท้ายรายการ (`fromHistory` → `schoolOptions`) · พิมพ์แล้วกรองตามคำค้นเหมือนเดิม
  - ช่อง **"ตั้งชื่อไฟล์"** (ทั้งไฟล์เดิมและไฟล์ใหม่) ผูก `list="if-filename-list"`
    → `<datalist>` แนะนำชื่อไฟล์ที่เคยตั้ง (`fileNameHistory`)
    · **ตัดอักขระ `[ ] " ' \` ออก** — `file_names` เก็บเป็น JSON array (`["ก.pdf","ข.pdf"]`)
      เดิมจึงแสดง `["ก.pdf"` ทั้งก้อน (ผู้ใช้แจ้ง 8 ธ.ค. 2569) · เหลือเฉพาะชื่อที่มีตัวอักษร/ตัวเลข
  - เทสต์: `backend/scripts/test-doc-suggest.js` (12 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [58]
- **ฟอร์ม "▲ ส่งหนังสือไปสถานศึกษา": มีช่อง "ตั้งชื่อไฟล์" ต่อแถวไฟล์แนบ** (ผู้ใช้สั่ง 15 ธ.ค. 2569)
  - ทุกแถวของไฟล์แนบ (สูงสุด 5 ไฟล์) มีช่องพิมพ์ชื่อไฟล์ (`#send-filename-list` datalist
    แนะนำชื่อที่เคยตั้งจาก `GET /doc-suggest?kind=filename` · ไม่บังคับ)
  - ตอนบันทึก: ส่ง `files` + `file_names` (JSON array) **เฉพาะแถวที่มีไฟล์จริง** → index ตรงกันเสมอ
    (เว้นแถวว่างไว้กลางทางก็ไม่ทำให้ชื่อเลื่อนไปจับไฟล์ผิด)
  - ชื่อที่ตั้งแสดงแทนชื่อไฟล์จริงในรายการ/หน้าต่าง "ไฟล์แนบทั้งหมด" (`fileDisplayName`)
  - ใช้ได้ทั้ง 3 ปุ่มที่เรียก `openSendForm()` (สพป.→สถานศึกษา · โรงเรียน→สพป. · โรงเรียน→โรงเรียน)
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [65]
- **เก็บคีย์เวิร์ด เรื่อง / หนังสือจาก / ถึง / หมายเหตุ ไว้แนะนำตลอด** (ผู้ใช้สั่ง 15 ธ.ค. 2569)
  - ปัญหาเดิม: คำแนะนำในช่องพวกนี้ดึงจากตาราง `documents` โดยตรง (จำกัด 30/50 รายการ)
    → คำที่เคยใช้หลุดจากรายการเมื่อมีหนังสือใหม่ และหายไปเลยถ้าลบหนังสือ
  - **ตารางใหม่ `doc_keywords`** (`backend/db.js` — สร้างใน `SCHEMA_SQL` ไม่ต้องเพิ่ม `COLUMN_MIGRATIONS`)
    · `field` = `title` · `from_org` · `to_org` · `note` · `value_hash` = sha256(field+NUL+value) กันซ้ำ
    · `scope` = `office` หรือ `school:<รหัสโรงเรียน>` (ใช้กรอง "เรื่อง" ของฝั่งโรงเรียน)
    · `use_count` / `last_used_at` ใช้เรียงคำแนะนำ (ใช้ล่าสุดก่อน)
  - `backend/lib/doc-keywords.js`: `record()` บันทึกตอนสร้าง/แก้หนังสือ (`POST /documents` · `PUT /documents/:id`)
    · **ไม่เก็บหนังสือลับ** (`is_secret = 1`) — กันเรื่อง/หมายเหตุลับรั่วผ่านรายการแนะนำ
    · `migrate()` มี `backfillDocKeywords()` ดูดค่าจากหนังสือเดิมให้ครั้งแรก (เมื่อตารางว่าง)
  - `GET /doc-suggest` รองรับ `kind=from | to | note | title | filename` (merge หนังสือเดิม + คีย์เวิร์ด)
    · `GET /doc-subjects` รวมคีย์เวิร์ด "เรื่อง" ด้วย (ไม่คืนค่าจากหนังสือลับ) · LIMIT 300
  - ฟอร์มที่ได้ช่องแนะนำ: `DocumentsOutgoingFormModal` (ถึง/หมายเหตุ) ·
    `DocumentsIncomingFormModal` (หมายเหตุ) · `DocumentsFormModal` (เรื่อง/หมายเหตุ) ·
    `DocumentsView.openSendForm` / `openPostalForm` (หมายเหตุ)
  - เทสต์: `backend/scripts/test-doc-keywords.js` (14 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [66]
- **กันพนักงานขับรถซ้ำ — ฟอร์มจองยานพาหนะ + หน้าอนุมัติขั้นต้น** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - เงื่อนไขครบ 3 อย่าง: ชื่อในช่อง "เลือกพนักงานขับรถ" ตรงกับคอลัมน์ `driver_name` ของรายการจองอื่น
    + ช่วงวันที่ทับ (`COALESCE(NULLIF(date_to,''), date)`) + เวลาทับ (`timeOverlap`)
    · นับเฉพาะรายการ `status IN ('pending','approved')` · รายการที่ถูกปฏิเสธ/ยกเลิกไม่นับ · ไม่นับรายการตัวเอง (`exclude`)
    · ใช้ชื่อเทียบแบบ trim ตรงตัว (ชื่อจาก datalist `UI.personName(u)`)
  - เซิร์ฟเวอร์ (`backend/routes/ops.js`): `findDriverClash()`
    · `GET /vehicle-bookings/conflicts?driver_name=&date=&date_to=&start_time=&end_time=&exclude=` → `driverConflict`
    · `POST /vehicle-bookings` (เมื่อ `self_drive` + `driver_name`) · `PUT /vehicle-bookings/:id/approve` ·
      `PUT /vehicle-bookings/:id/edit` → ตอบ **409** `พนักงานขับรถคนนี้มีรายการซ้ำ (...)`
  - หน้าเว็บ (`VehiclesPage.vue`): ตรวจแบบ debounce 300ms + ตรวจซ้ำทันทีตอนกดยืนยัน
    · ฟอร์ม `🚐 จองยานพาหนะ` (ติ๊กขออนุญาตเป็นผู้ขับรถ) → กล่อง `#vb-booking-driver-conflict` + ปิดปุ่ม `ส่งคำขอยืม`
    · หน้า `● อนุมัติขั้นต้น — การใช้ยานพาหนะ` → กล่อง `#vb-driver-conflict` + ปิดปุ่ม `อนุมัติขั้นต้น`
  - เทสต์: `backend/scripts/test-vehicle-driver-clash.js` (13 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [67]
- **เลขหนังสือรับของหนังสือจากโรงเรียน: ยังไม่ออกเลขจนกดลงทะเบียน + เลขถัดไปต่อจากทะเบียนหนังสือรับ** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - โรงเรียน `▲ ส่งหนังสือไป สพป.แพร่ เขต 2` → `POST /documents` **ไม่รัน `reg_no` อัตโนมัติแล้ว**
    (`reg_no` ว่าง · `is_registered = 0`) → รายการใน `▼ หนังสือรับ` ของเจ้าหน้าที่สารบัญเขตแสดงคอลัมน์เลขหนังสือรับเป็น `-`
    จนกว่าจะกด `▼ ลงทะเบียนรับหนังสือ` แล้วบันทึก (`is_registered = 1`)
  - หน้าเว็บ (`DocumentsPage.vue`): คอลัมน์เลขหนังสือรับของแท็บ `incoming` แสดงเฉพาะ `Number(is_registered) === 1 && reg_no`
  - `GET /next-doc-no?type=incoming` (ใช้ในฟอร์ม `▼ ลงทะเบียนรับหนังสือ`):
    นับ `reg_no` จากรายการใน `▭ ทะเบียนหนังสือรับ` (`is_registered = 1`) ทั้ง `doc_type = incoming`
    **และ** `doc_type = outgoing AND sender_type = school` → เอาเลขล่าสุด + 1 (โรงเรียนแยกตาม `school_code`)
  - `migrate()` มี `clearUnregisteredSchoolRegNo()` ล้าง `reg_no` ค้างของหนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน (ข้อมูลเก่า)
  - เทสต์: `test-incoming-reg-no.js` (14 ข้อ) · `test-school-send-group.js` (อัปเดตข้อ ②)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [68]
- **`▭ ทะเบียนหนังสือรับ` เรียงตามเลขหนังสือรับล่าสุดขึ้นบนสุด** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - `GET /my-incoming-registered` เปลี่ยน `ORDER BY` จาก `d.id DESC` เป็น:
    เลข `reg_no` ที่เป็นตัวเลขล้วนเรียงมาก→น้อย (`CAST(... AS UNSIGNED) DESC`) · ค่าที่ไม่ใช่ตัวเลขไว้ท้าย · แล้วค่อย `d.id DESC`
  - ผล: หน้าเว็บ (กลับลำดับก่อนแบ่งหน้า) → หน้าสุดท้าย/หน้าที่เปิดมาเริ่มต้น แสดงเลขล่าสุด (เช่น 16199) อยู่บนสุด
  - เทสต์: `backend/scripts/test-incoming-reg-no.js` (15 ข้อ) + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [69]
- **`▭ ทะเบียนหนังสือรับ`: ปุ่ม ✉️ ส่งไปรษณีย์ภายในเขต + ปุ่ม ✎ แก้ไขของหนังสือจากโรงเรียน** (ผู้ใช้แจ้ง 17 ธ.ค. 2569)
  - ปุ่ม ✉️ เรียก `DocumentsView.openPostalFromRegistry(r)` — เดิมไม่มีฟังก์ชันนี้ (กดแล้วเงียบ)
    · ตอนนี้เพิ่มใน `frontend/src/views/DocumentsView.js`: ดาวน์โหลดไฟล์แนบของหนังสือ (`file` + `file_names`) เป็น `File`
      แล้วเรียก `openPostalForm(files, { title, message: body_text, date, doc_no, reg_no })`
  - ปุ่ม ✎ (`openEditForm` ใน `DocumentsPage.vue`): แถวในแท็บ `incoming` / `incoming_reg` ที่ `doc_type=outgoing` และ
    `sender_type=school` → เปิด `openIncomingForm(row)` (`▼ ลงทะเบียนรับหนังสือ`) แทน `openOutgoingForm(row)`
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [70]
- **หนังสือรับของสถานศึกษา (`▼ หนังสือรับ`): ป้ายระดับความสำคัญก่อนเรื่อง + สถานะ 🔒 ลับ กระพริบช้า ๆ**
  (ผู้ใช้สั่ง 23 ธ.ค. 2569)
  - `frontend/src/lib/documents.js`: `DOC_PRIORITY_META` + `docPriorityMeta()` — ปกติ `#10b981` · ด่วน `#f59e0b` ·
    ด่วนมาก `#f97316` · ด่วนที่สุด `#ef4444` (ค่าเดียวกับปุ่มในฟอร์มส่งหนังสือ) · ค่าว่าง/ไม่รู้จัก → ปกติ
  - `DocumentsPage.vue` (เฉพาะ `currentType === 'incoming' && isSchoolUser`):
    · คอลัมน์ "เรื่อง" ใช้ `kind: 'subject'` → ป้าย `.priority-badge` แสดงก่อน `r.title` (ทุกแถว รวม ปกติ)
    · **แก้ 28 ธ.ค. 2569**: หนังสือลับ (`is_secret = 1`) → ในคอลัมน์ "เรื่อง" แสดงป้าย **`🔒 ลับ`** `.priority-badge.secret-subject-badge`
      (พื้นขาว ตัวหนังสือแดง `#b91c1c` กรอบแดง `1.5px solid #dc2626` + รูปกุญแจ) **แทนป้ายระดับความสำคัญ** (ไม่ขึ้น "ปกติ" อีก)
      กระพริบช้า `priorityBlinkSlow 2.4s ease-in-out infinite` · `prefers-reduced-motion` ปิด animation
    · **คอลัมน์ "สถานะ" ไม่มี "🔒 ลับ" แล้ว** (เอา `status-stack`/`secret-status`/`c.cell(r).secret` ออก) — แสดงเฉพาะอ่านแล้ว/ใหม่/ส่งกลับ
    · CSS: ป้ายระดับความสำคัญเล็กลง ~70% (`font-size: 8.5px`) · `.p-very_urgent`/`.p-most_urgent` กระพริบช้าเหมือนเดิม
  - ไม่แก้ฝั่ง backend (บันทึก `priority` อยู่แล้วใน `POST/PUT /documents`; `GET /my-incoming` ส่ง `d.*` รวม priority/is_secret)
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [86]
- **✎ แก้ไขการจองยานพาหนะ: เพิ่มช่อง "กรณีเปลี่ยนแปลงพนักงานขับรถ (ใส่ชื่อพนักงานขับรถ พร้อมเหตุผลที่เปลี่ยน)" ต่อจากส่วนพนักงานขับรถ**
  (ผู้ใช้สั่ง 23 ธ.ค. 2569)
  - `VehiclesPage.vue` (หน้าต่าง `✎ แก้ไขการจองยานพาหนะ`): `<textarea id="vb-edit-driver-change-note">` (`rows=2`, `maxlength=2000`) ต่อจากช่อง "พนักงานขับรถ"
    · `eb.driver_change_note` — เติมค่าเดิมจาก `r.driver_change_note` ตอนเปิด · ส่งไปกับ `PUT /vehicle-bookings/:id/edit`
  - `backend/db.js`: คอลัมน์ `vehicle_bookings.driver_change_note` (`MEDIUMTEXT COLLATE utf8mb4_bin` · `SCHEMA_SQL` + `COLUMN_MIGRATIONS`)
  - `backend/routes/ops.js`: `PUT /vehicle-bookings/:id/edit` รับ/บันทึก `driver_change_note` (trim · ≤ 2000 ตัวอักษร)
    · ผู้จอง (`ownerOnly`) แก้ไม่ได้ (คงค่าเดิม เหมือน `driver_name`)
  - `VehicleDoc.vue` (หน้า `▭ บันทึกการขอใช้ยานพาหนะ`): แสดง `กรณีเปลี่ยนแปลงพนักงานขับรถ: <ข้อความ>` ใน **ส่วนของเจ้าหน้าที่** เป็นบรรทัดต่อจาก `เห็นควรให้ ... เป็นพนักงานขับรถในราชการนี้` (เฉพาะเมื่อมีข้อความ · `.doc-driver-change-note` · `font-size: 14px; font-weight: 300` เล็กและบางกว่าข้อความอื่นเล็กน้อย)
  - เทสต์: `backend/scripts/test-vehicle-owner-edit.js` (เพิ่มตรวจ admin บันทึกได้ / ผู้จองแก้ไม่ได้)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [87]
- **`▭ ทะเบียนหนังสือส่ง`: ปุ่ม ✎ แก้ไข ใช้เลขที่หนังสือเดิมในรายการ (ไม่รันเลขใหม่)** (ผู้ใช้สั่ง 23 ธ.ค. 2569)
  - `DocumentsOutgoingFormModal.vue`: `isEdit = !!d.value.id` → `parseOutgoingDocNo(d.value.doc_no)` เติม `noMain`/`noSchool`/`noWor`
    · รองรับ `ที่ ศธ 04110.<เลขหลัก>/<เลขรัน>` (สถานศึกษา) และ `ที่ ศธ 04110/[ว]<เลขรัน>` (สำนักงาน)
    · **ไม่เรียก `fetchNextDocNo('outgoing')` ตอนแก้ไข** · ไม่ทับ `noMain` ด้วย `schoolPrefix` ตอนแก้ไข · เปลี่ยนวันที่ขณะแก้ไขก็ไม่ดึงเลขใหม่
  - `frontend/src/lib/documents-form.js`: `parseOutgoingDocNo(docNo)`
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [88]
- **`▭ ทะเบียนหนังสือส่ง`: ปุ่ม "▲ ส่งหนังสือไปสถานศึกษา" ในคอลัมน์จัดการ + ดึงข้อมูลรายการมาเติมอัตโนมัติ**
  (ผู้ใช้สั่ง 22 ธ.ค. 2569)
  - ปุ่ม `.doc-send-from-reg-btn` แสดงทุกแถวเมื่อ `currentType === 'outgoing_reg'` ใน `DocumentsPage.vue` → เรียก `sendFromRegistry(r)` → `DocumentsView.openSendFromRegistry(r)`
  - `openSendFromRegistry(row)` เลือก `senderType` ตามฝ่ายผู้ใช้ (`school` → `school_to_school`, อื่น ๆ → `office`)
    แล้วดาวน์โหลดไฟล์แนบของหนังสือ (`file` + `file_names`) ผ่าน `loadDocAttachmentEntries(row)` (รักษาชื่อไฟล์ที่ตั้งไว้ต่อไฟล์)
  - เรียก `openSendForm(senderType, prefill)` โดยส่ง `doc_no`, `date`, `title`, `body_text`, `note`, `priority`, `files`
    → ฟอร์ม "▲ ส่งหนังสือไปสถานศึกษา" เติม **เลขที่หนังสือ · วันที่ · เรื่อง · ข้อความ · หมายเหตุ · ระดับความสำคัญ · ไฟล์แนบ + ชื่อไฟล์** อัตโนมัติ
    (ผู้ใช้ยังต้องเลือก "ส่งถึง" เอง) · ระดับความสำคัญใช้คลาส `send-priority-active` (คลิกเปลี่ยนได้)
  - ไฟล์แนบในฟอร์มส่งหนังสือเพิ่มเพดานเป็น **7 ไฟล์** ให้ตรงกับ `POST /documents` (`uploadDocDynamic.array('files', 7)`) และจำนวนไฟล์ของหนังสือต้นทาง
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [83]
- **ลบหนังสือแยกฝั่งต้นทาง/ปลายทาง** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - ตาราง `document_hides` (`document_id`, `side`, `party`, `created_by`, FK `ON DELETE CASCADE`)
    · ต้นทางลบ → `side = 'sender'`, `party = ''` · ปลายทางลบ → `side = 'recipient'`, `party = 'office'` หรือ `'school:<รหัส>'`
  - `DELETE /documents/:id?side=sender|recipient` → `INSERT IGNORE` ลง `document_hides` **ไม่ลบแถว documents/ไฟล์/ผู้รับ**
    · ไม่ส่ง `side` = ลบจริงเหมือนเดิม (เอกสารคำสั่ง/รับรอง/เกียรติบัตร)
  - หน้าเว็บ `removeDoc()`: แท็บ `outgoing`/`outgoing_reg` → `?side=sender` · `incoming`/`incoming_reg` → `?side=recipient`
  - กรองรายการที่ซ่อนแล้ว: `/documents?doc_type=outgoing` · `/my-outgoing-registered` (sender)
    · `/my-incoming` · `/my-incoming-registered` (recipient ตาม `docRecipientParty(req.user)`)
    · `/doc-badges` (`incoming`, `incoming_reg`, `outgoing`) · `/my-pending` (`documentsUnread`, `docReturned`)
  - เทสต์: `backend/scripts/test-doc-delete-sides.js` (21 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [71]
- **แบบฟอร์มบันทึกข้อความ (`MemoDoc.vue`): วันที่กึ่งกลางหัวเรื่อง + เอาเส้นใต้ส่วน "เรียน" ออก** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - `วันที่` ในบรรทัด "ที่ / วันที่" ถูกวางด้วย `.memo-date-center` (`position:absolute; left:0; right:0; text-align:center; transform:translateX(20px)`)
    → กึ่งกลาง **ส่วนหัวเต็มความกว้างฟอร์ม** + ขยับไปขวาอีก 20px (10px + 10px) (ไม่ใช่กึ่งกลางตัวอักษร `บันทึกข้อความ` ที่เยื้องซ้าย 36px เพราะ `.memo-doc-head` มี `padding-right:72px`) · ไม่กระทบ `ที่` ด้านซ้าย
  - ลบ `<div class="memo-divider"></div>` (เส้นคั่น/เส้นใต้ใต้ "เรียน") ออก — คลาสใน theme.css ไม่ได้แก้
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [72]
- **✎ แก้ไขข้อมูลเจ้าหน้าที่: ปุ่ม "📣 ทดสอบส่งข้อความ" ต่อจากส่วน Telegram Chat ID** (ผู้ใช้สั่ง 17 ธ.ค. 2569)
  - หน้าเว็บ `StaffEditModal.vue`: ปุ่ม `#ed-test-telegram` (สไตล์เดียวกับ `ProfileModal`) อยู่ต่อจากช่อง Telegram Chat ID
    · กดแล้วส่ง `POST /api/staff/:id/test-telegram` พร้อม `telegram_token` / `telegram_chat_id` ที่กรอกอยู่ในฟอร์ม
    · ถ้าเว้นช่องว่างก่อนบันทึก → toast เตือนให้กรอกก่อนทดสอบ · ระหว่างส่งปิดปุ่ม (`⏳ กำลังส่ง...`)
  - เซิร์ฟเวอร์ `routes/admin.js`: `POST /staff/:id/test-telegram` (`auth.requireAdmin`)
    · ใช้ Token/Chat ID จาก body ก่อน ถ้าไม่ส่งมาใช้ค่าที่บันทึกใน `users` · ส่งข้อความทดสอบผ่าน `telegram.sendTelegram`
    · ข้อความชุดเดียวกับ `/auth/profile/test-telegram` · คืน 400 ถ้าไม่มีค่าหรือส่งไม่สำเร็จ · 404 ถ้าไม่พบเจ้าหน้าที่
  - เทสต์: `backend/scripts/test-staff-test-telegram.js` (6 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [73]
- **หน้าข้อมูลพื้นฐาน สพป. — เลื่อนหัวข้อขึ้น/ลงได้อิสระ** (ผู้ใช้สั่ง 8 ธ.ค. 2569)
  - โหมด "✎ แก้ไขข้อมูล" แต่ละหัวข้อมีปุ่ม **↑ ขึ้น / ↓ ลง** (`moveSection(i, ±1)`)
    · ปุ่ม "↑" ปิดที่หัวข้อแรก · "↓" ปิดที่หัวข้อสุดท้าย
  - ตอนบันทึก กำหนด `sort = ลำดับที่เห็น (1..n)` ก่อนส่ง `PUT /office`
    (เซิร์ฟเวอร์บันทึก `office_sections.sort` อยู่แล้ว และ `GET /office` เรียงตาม `sort, id`)
  - **แก้บั๊กหัวข้อซ้ำ** (ข้อมูลจริงบน production เคยมีถึง **61 แถว** ทั้งที่ควรมี 8):
    `PUT /office` เดิม upsert ด้วย `key` อย่างเดียว — แถวที่ `key` เป็น NULL จะ INSERT ใหม่ทุกครั้ง
    · ตอนนี้: มี `id` → UPDATE ตาม id · มี `key` → upsert ตาม key · ไม่มีทั้งคู่ → สร้าง key อัตโนมัติ (`sec_…`)
    · **แถวที่ไม่อยู่ในรายการที่ส่งมา = ถูกลบ** (ปุ่ม "ลบหัวข้อนี้" มีผลจริง — เดิมลบแล้วกลับมา)
    · **ปฏิเสธชื่อหัวข้อซ้ำ** (`400 'มีหัวข้อซ้ำกัน: …'`) → บันทึกซ้ำกี่ครั้งก็ไม่มีแถวใหม่
    · หน้าเว็บส่ง `id` ของทุกหัวข้อเดิมไปด้วย (`openEdit` · `addSection` ใส่ `id: null`)
    · หน้าเว็บ **ตรวจลำดับหลังบันทึก** — เทียบลำดับที่เซิร์ฟเวอร์คืนกับที่จัดไว้
      ถ้าไม่ตรง/มีชื่อซ้ำ → toast เตือน
    · ✅ ล้างข้อมูลซ้ำบน production แล้ว 8 ธ.ค. 2569: 61 → **8 หัวข้อ** (ไม่เหลือชื่อซ้ำ)
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [59]
    + `backend/scripts/test-office-sections-order.js` (12 ข้อ · คืนข้อมูลเดิมทุกครั้ง)
- **ตัวกรองปีของหน้าจองห้องประชุม/ยานพาหนะ มีปีถัดไป (curYear + 1)** (ผู้ใช้แจ้ง 9 ธ.ค. 2569)
  - อาการ: การ์ดเมนูขึ้น "จองห้องประชุม 4" แต่เปิดหน้าแล้วไม่เห็นรายการค้าง
  - สาเหตุ: รายการรออนุมัติทั้ง 4 ฉบับเป็นของ **ปีงบประมาณถัดไป (2570)** แต่ตัวกรองปีมีแค่ 2569/2568/ทุกปี
  - แก้: เพิ่ม `<option :value="String(curYear + 1)">` ใน `#rb-year` (ห้องประชุม) และ `#vb-year` (ยานพาหนะ)
  - ⚠️ ป้ายบนการ์ดนับจาก `/my-pending` (`approve.room`/`approve.vehicle` ตามขั้น) — **ไม่กรองปี** จึงถูกต้องแล้ว
- **ป้ายแจ้งเตือน (วงกลมแดง) แยกตามแท็บของเมนูหนังสือราชการ** (ผู้ใช้สั่ง 8 ธ.ค. 2569)
  - เซิร์ฟเวอร์: `GET /doc-badges` คืน `{ incoming, incoming_school, incoming_office, outgoing,
    incoming_reg, outgoing_reg, order, certificate, honor }`
    · `incoming_school` / `incoming_office` = แถวผู้รับ **ของฉันเอง** ที่ `is_read = 0`
      (แยกด้วย "เป็นหนังสือจากสถานศึกษาหรือไม่" เหมือนแท็บย่อย) · `incoming` = **จำนวนแถวที่ยังไม่อ่านทั้งหมด**
      → ตรงกับ `documentsUnread` ของการ์ดเมนูหน้าแรกเสมอ (ผู้ใช้แจ้ง 9 ธ.ค. 2569: หน้าแรกขึ้น 1 แต่แท็บขึ้น 0)
      · **ไม่นับหนังสือที่ฉันเป็นคนส่ง** (`sender_type='office' AND created_by=ฉัน`) เพราะ `/my-incoming`
        แสดงเป็น "อ่านแล้ว" อยู่แล้ว → เคยทำให้ป้ายขึ้น 2 แต่ในลิสต์เห็นใบใหม่ 1 (แก้ 9 ธ.ค. 2569)
    · `outgoing` = หนังสือที่ `created_by = ฉัน` และ `status = 'returned'` (ถูกส่งกลับมาแก้)
    · `incoming_reg` = หนังสือจากโรงเรียนที่ `is_registered = 0` **และอยู่ในกล่องรับของผู้ใช้เอง**
      (`EXISTS document_recipients ของฉัน`) — **เฉพาะสารบัญเขต/admin** · คนอื่น = 0
      (ผู้ใช้ถาม 9 ธ.ค. 2569: เดิมนับทุกฉบับในระบบ → ป้ายขึ้น 1 แต่ในกล่องไม่มีใบนั้นให้ลงทะเบียน)
    · `certificate` = ใบรับรองที่ `cert_status <> 'เสร็จแล้ว'` (admin/เจ้าหน้าที่หนังสือรับรอง)
    · `outgoing_reg` / `order` / `honor` = 0 (ไม่มีรายการค้าง)
  - หน้าเว็บ: `badges` + `loadBadges()` ใน `DocumentsPage.vue`
    · เรียกตอนเปิดหน้า · ทุกครั้งที่ `load()` (สลับแท็บ/ตัวกรอง) · และทันทีที่ `onDetailRead()`/`markRowRead()`
    · แสดง `.tab-badge` (แดง ตัวอักษรขาว · เกิน 99 = `99+`) ต่อจากชื่อแท็บ และบนแท็บย่อยของหนังสือรับ
  - เทสต์: `backend/scripts/test-doc-badges.js` (10 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [57]
- **ปุ่ม "↪ ส่งต่อ" ในรายการ "หนังสือรับภายในเขต"** (ผู้ใช้สั่ง 6 ธ.ค. 2569)
  - แสดงเฉพาะแท็บ `incoming` + แท็บย่อย `office` ของเจ้าหน้าที่ สพป. (`#doc-forward-btn`)
  - เปิด `DocumentsForwardModal.vue`:
    · แสดงรายละเอียดหนังสือ (เลขที่/เลขรับ/วันที่/จาก/เรื่อง/ข้อความ) + **ไฟล์แนบของต้นฉบับ** (ลิงก์ดู)
    · เลือกผู้รับได้หลายคนจาก `/office-staff` (ค้นหาได้ · ไม่แสดงตัวเอง)
    · กด "↪ ส่งต่อ" → `POST /documents` เป็น **ใบส่งต่อภายใน** (`sender_type='office'` · `is_dispatch=1`)
      · `to_org` = ชื่อผู้รับที่เลือกคั่นด้วย `, ` (เซิร์ฟเวอร์สร้าง `document_recipients` ให้)
      · คง `doc_no`/`reg_no`/`title`/`body_text` ของต้นฉบับ
      · **ดึงไฟล์แนบเดิมมาแนบด้วย** (`loadAttachmentsAsFiles()` → fetch `/uploads/...` เป็น File)
      · Telegram แจ้งผู้รับมาจาก `POST /documents` (`notifyIncomingDocument`) อยู่แล้ว
  - **ใบส่งต่อไปอยู่ที่ผู้รับที่เลือกเท่านั้น** — ผู้ส่ง **ไม่เห็น** ใบที่ตัวเองส่งต่อในกล่องรับ
    (ผู้ใช้แจ้ง 6 ธ.ค. 2569: "จินตนา" ส่งต่อให้ "ผู้ดูแลระบบ" แล้วยังเห็นในกล่องของตัวเอง)
    · ลบเงื่อนไข `OR (d.created_by = ฉัน AND is_dispatch = 1)` ออกจาก `/my-incoming` ฝั่งสำนักงาน
    · เดิมเพิ่มไว้เพื่อให้ "ผู้ส่งเห็นสถานะอ่านแล้ว" (คำสั่ง 4 ธ.ค.) — ยกเลิกตามคำสั่งใหม่
  - เทสต์: `backend/scripts/test-doc-forward.js` (8 ข้อ · อยู่ใน `npm run verify`)
    + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [56]
- **ผู้อนุมัติการจองห้องประชุม มีปุ่ม "ยกเลิก" ในคอลัมน์จัดการ** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - ผู้ที่ถูกเลือกในหน้า **+ เพิ่มเจ้าหน้าที่ (สิทธิ์อนุมัติการจองห้องประชุม/ยานพาหนะ)** = `approvers_booking`
    (ขั้นใดขั้นหนึ่ง) เห็นปุ่ม **"✕ ยกเลิก"** ทุกแถว → กดแล้วมีหน้าต่าง **"ยืนยันการดำเนินการ"**
    ("ยืนยันการยกเลิกการจองห้องประชุม … เมื่อยืนยันแล้วรายการนี้จะถูกลบออกจากระบบ") → ยืนยัน = **ลบออกจากระบบ**
  - สิทธิ์ (`canDeleteRow` ใน `RoomsPage.vue`): admin · ผู้อนุมัติการจองห้องประชุม (`canDecideRoom`) ·
    เจ้าของรายการ **เฉพาะที่ยังรออนุมัติ** (เดิม) · admin ยังแสดงปุ่มเป็น "✕"
  - เซิร์ฟเวอร์ `DELETE /room-bookings/:id` อนุญาตเพิ่ม: `(await approvals.getUserSystemLevels(req.user,'room')).length > 0`
    → ผู้ใช้ทั่วไปที่ไม่ใช่เจ้าของยังได้ **403**
  - ลบแล้วปิดหน้าต่างรายละเอียด (ถ้าเปิดอยู่) + เอาแถวออกทันที (`removeRow`)
  - เทสต์: `backend/scripts/test-room-approver-delete.js` (5 ข้อ · อยู่ใน `npm run verify`)
    · ⚠️ เทสต์สร้าง **ห้องประชุมชั่วคราวเองถ้าฐานยังไม่มีห้อง** (CI ใช้ `--init` ที่ไม่สร้างข้อมูลตัวอย่าง)
      แล้วลบออกตอนจบ — ไม่งั้น `SELECT id FROM rooms` ว่าง → เทสต์พังทั้งชุด (เจอจริง 4 ธ.ค. 2569)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [52]
- **หน้าต่างรายละเอียดการจอง (เปิดจากมุมมองปฏิทิน) มีปุ่มอนุมัติ/ไม่อนุมัติ** (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  - ใช้กับ **⌂ จองห้องประชุม** และ **🚐 จองยานพาหนะ** — คลิกชิปในปฏิทิน → หน้าต่าง "▭ รายละเอียดการจอง"
    มีปุ่มตามสิทธิ์เหมือนในตาราง (`buttonsFor(detail)`):
    **● อนุมัติขั้นต้น / ● อนุมัติ / ✕ ไม่อนุมัติ** (แสดงเฉพาะ `status='pending'` + เป็นผู้อนุมัติขั้นถัดไป)
  - ใช้ฟังก์ชันเดิมของหน้า (`onRoomButton` / `onButton`) → ขั้นสุดท้ายยังเปิดหน้าต่างยืนยันซ้ำเหมือนเดิม
  - **ต้อง sync `detail` หลังอนุมัติ** — `applyRow()` แทนที่แถวด้วยออบเจกต์ใหม่
    (`patchRow` ใช้ `Object.assign({}, …)` ไม่ได้แก้ตัวเดิม) → ถ้าไม่ชี้ `detail.value` ไปที่แถวใหม่
    สถานะ/ปุ่มในหน้าต่างจะค้าง (เจอจริงกับยานพาหนะขั้นต้น 4 ธ.ค. 2569)
    · ยานพาหนะมี 2 จุดที่ต้อง sync: `decideDirect()` และ `submitApproveLevel1()`
  - เทสต์กันไว้ที่ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [51]
- **ช่อง "เรื่อง" แนะนำเรื่องที่เคยพิมพ์** (ผู้ใช้สั่ง 3 ธ.ค. 2569 · เพิ่มฟอร์มลงทะเบียนรับหนังสือ 4 ธ.ค. 2569)
  - ใช้ `GET /doc-subjects?kind=memo|documents&scope=office|school|all` → `{ subjects: [...] }`
    · `kind=memo` = เรื่องจากตาราง `memos` · `kind=documents` = เรื่องจาก `documents`
      (`scope=school` = หนังสือของโรงเรียนนั้นผ่าน `schoolDocScope()` · `scope=office` = ฝั่งสำนักงานเขต
      · `scope=all` = หนังสือทั้งหมด — ใช้ในฟอร์มลงทะเบียนรับหนังสือ เพราะหนังสือที่นำมาลงทะเบียน
        ส่วนใหญ่เป็นของโรงเรียน ซึ่ง `scope=office` ตัดออก)
    · คืนไม่เกิน 30 รายการ · ตัดชื่อซ้ำ (`GROUP BY title`) · เรียงใหม่ → เก่า (`ORDER BY MAX(id) DESC`)
  - หน้าเว็บใช้ `<datalist>` (พิมพ์บางส่วนแล้วเลือกได้ · พิมพ์เรื่องใหม่เองก็ได้)
    | หน้าต่าง | ฟิลด์ | datalist |
    |---|---|---|
    | ✎ เขียนบันทึกข้อความ (`MemoForm.vue`) | `#mf-title` | `#mf-subject-list` |
    | ▲ ส่งหนังสือไปสถานศึกษา (`DocumentsView.openSendForm`) | `#send-title` | `#send-subject-list` |
    | ✉ ส่งไปรษณีย์ภายในเขต (`DocumentsView.openPostalForm`) | `#postal-title` | `#postal-subject-list` |
    | ▼ ลงทะเบียนรับหนังสือ (`DocumentsIncomingFormModal.vue`) | `#if-title` | `#if-subject-list` |
    | ▭ ลงทะเบียนเลขหนังสือส่ง (`DocumentsOutgoingFormModal.vue`) | `#of-title` | `#of-subject-list` |
  - ⚠️ ต้องมี `autocomplete="off"` ที่ input ไม่งั้นเบราว์เซอร์จะเดาจากประวัติของตัวเองทับรายการของระบบ
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-subjects.js` (อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㊳
- **ไฟล์อัปโหลด** — เก็บที่ `backend/public/uploads/` เสิร์ฟที่ `/uploads/...`
  - ⚠️ **คอลัมน์ไฟล์เก็บได้หลายรูปแบบ — อย่าส่งค่าดิบไปให้ฟังก์ชันที่รับชื่อไฟล์เดี่ยว**
    `documents.file` เก็บเป็น path ธรรมดาเมื่อมี 1 ไฟล์ แต่เป็น **JSON array** เมื่อมี 2 ขึ้นไป
    ```js
    1 ไฟล์  → "documents/a.png"
    2+ ไฟล์ → '["documents/a.png","documents/b.png"]'
    ```
    เคยเกิดบั๊ก: ส่ง array เข้า `deleteUploadedFile()` → มันเห็น `/` ข้างใน JSON
    → ประกอบเป็นพาที่ไม่มีจริง → **ไม่ลบอะไรเลย** (ไฟล์ค้างทุกครั้งที่ลบหนังสือ)
    ตอนนี้ `deleteUploadedFile()` เรียก `parseFileList()` แปลงให้ก่อนเสมอ
    **คอลัมน์อื่น** (`attachment`, `photo`, `signature`, `disaster_image`) ใช้ `.single()`
    เสมอ → เป็นไฟล์เดี่ยว แต่ถ้าวันหนึ่งเปลี่ยนไปใช้หลายไฟล์ ต้องผ่าน `deleteUploadedFile()` เหมือนกัน
  - **ขนาดไฟล์แนบ "ต่อไฟล์" ของหนังสือราชการ = 20 MB** (ผู้ใช้สั่ง 3 ธ.ค. 2569)
    · ⚠️ **ชื่อไฟล์ภาษาไทย (`documents.file_names`) เคยแสดงเป็น "?????????"** (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
      สาเหตุ: คอลัมน์ถูกเพิ่มตอนตารางยังเป็น latin1 (`COLUMN_MIGRATIONS` เดิมไม่ได้ระบุ `COLLATE`)
      → ข้อความไทยถูกแทนด้วย "?" ตั้งแต่ตอนบันทึก
      · แก้: `['documents','file_names',"file_names TEXT COLLATE utf8mb4_bin"]` +
        `fixFileNamesCharset()` ใน `migrate()` (ALTER ของเดิมบน production ถ้า collation ไม่ตรง)
      · ข้อมูลเก่าที่เป็น "?" กู้คืนไม่ได้ → ใช้ `fileDisplayName(name, path)` ใน `src/lib/documents.js`
        (ชื่อที่มี `?` และไม่มีตัวอักษรเลย → ใช้ชื่อไฟล์จริง) ทุกจุดที่แสดงชื่อไฟล์:
        `DocumentsFilesModal` · `DocumentsDetailModal` · และฟอร์มลงทะเบียนรับหนังสือจะเริ่มช่องชื่อเป็นค่าว่าง
        ให้ตั้งใหม่ (บันทึกทับได้)
      · เทสต์: `backend/scripts/test-doc-file-names-charset.js` (อยู่ใน `npm run verify`)
    · ⚠️ คอลัมน์ข้อความไทยที่เพิ่มใหม่ **ต้องระบุ `COLLATE utf8mb4_bin` เสมอ**
    · เซิร์ฟเวอร์: `createDynamicUpload('documents', { fileSize: 20 * 1024 * 1024 })` ใน `routes/admin.js`
      (ค่าเริ่มต้นของตัวสร้างคือ 10 MB — ต้องระบุให้ชัด)
    · หน้าเว็บ: `DOC_MAX_FILE_BYTES` + `docFileSizeError()` ใน `src/lib/documents.js`
      → ฟอร์มทั้ง 3 ตัว (`DocumentsFormModal` · `DocumentsIncomingFormModal` · `DocumentsOutgoingFormModal`)
      ใช้ `pickFile()` ตรวจก่อนรับไฟล์ + แจ้ง "แต่ละไฟล์ต้องไม่เกิน 20 MB (สูงสุด 7 ไฟล์)"
    · ⚠️ **`uploadErrorHandler` ต้องได้ `err.limit` จาก `withLimitNotice()`** — `MulterError`
      ของ multer ไม่มี `limit` มาด้วย เดิมข้อความจึงบอก "ไม่เกิน 5 MB" ตายตัวทุกเมนู
    · ⚠️ production มี proxy (nginx) — ถ้า `client_max_body_size` น้อยกว่า 20 MB จะได้ 413
      ก่อนถึง Node (ทดสอบอัปโหลดไฟล์ >10 MB บน production แล้วผ่าน)
  - **รูปโปรไฟล์/ลายเซ็น ชื่อไฟล์ใหม่ทุกครั้งที่อัปโหลด** (ผู้ใช้สั่ง 26 พ.ย. 2569)
    `renameAsCitizen()` ตั้งชื่อ `<citizen>_<kind>_<timestamp>.<ext>` (เดิมชื่อคงที่)
    → เบราว์เซอร์ไม่ค้างรูปเก่าจากแคชหลังเปลี่ยนรูป
  - **โปรไฟล์ของฉัน (`ProfileModal`) แก้ไขรูปโปรไฟล์ได้** — ปุ่ม "📷 เปลี่ยนรูปโปรไฟล์"
    (`#pf-photo` ที่ซ่อนอยู่) + ตัวอย่างรูปทันที (`#pf-photo-preview`) แล้วกด "💾 บันทึกข้อมูล"
    → `PUT /auth/profile` (multipart `photo`) · ลบไฟล์เดิมอัตโนมัติ
  - เทสต์กันไว้ที่ `backend/scripts/test-profile-photo.js` (อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉕
- **เลขที่เอกสารพิมพ์เองได้ + ครั้งถัดไปรันต่อจากเลขที่บันทึกไว้** (ผู้ใช้สั่ง 26 พ.ย. 2569)
  - **▼ ลงทะเบียนรับหนังสือ** → `เลขหนังสือรับ` (`#if-reg-no`) พิมพ์เองได้ (เดิม `disabled`)
    · ระบบเติมเลขถัดไปให้ตอนเปิดฟอร์ม · เลขถัดไป = ค่าสูงสุดของ `reg_no` ที่ลงทะเบียนแล้ว + 1
      (`/next-doc-no?type=incoming` · นับเฉพาะ `is_registered = 1` ของทะเบียนหนังสือรับทั้ง `incoming` และ `outgoing/sender_type=school` · โรงเรียนแยกตาม `school_code`)
  - **▭ ลงทะเบียนคำสั่ง** → ช่องเลขรัน (`#df-doc-no-main`) พิมพ์เองได้ แสดงเป็น `<เลข>/<ปี พ.ศ.>`
  - **▭ ลงทะเบียนเกียรติบัตร** → แสดงเป็น `เลขที่ <เลข>/<ปี พ.ศ.>` (คำว่า "เลขที่" ครั้งเดียว)
    · เลขถัดไป = มากที่สุดของปีนั้น + 1 (`nextOrderDocNo` / `nextHonorDocNo`)
    · แก้ไขเอกสารเก่า → คงปี พ.ศ. เดิมของเอกสาร (ไม่เปลี่ยนปีเพราะเปิดแก้)
  - เซิร์ฟเวอร์ (`POST /documents`) ใช้ `doc_no` ที่ส่งมาเมื่อเป็นคำสั่ง/เกียรติบัตร
    (`normalizeYearDocNo()` บังคับรูปแบบ `<เลข>/<ปี>` เสมอ) · ไม่ส่ง → รันอัตโนมัติเหมือนเดิม
    · **หนังสือรับรอง (`certificate`) ยังรันอัตโนมัติเท่านั้น**
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-no-editable.js` (11 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉖
- **ส่งหนังสือเป็น "กลุ่มโรงเรียน" → ส่งเฉพาะโรงเรียนในกลุ่ม** (ผู้ใช้แจ้ง 1 ธ.ค. 2569)
  - ฟอร์ม `DocumentsView.openSendForm()` เก็บกลุ่มที่ติ๊กใน `currentGroupsSelected` (Set)
    แล้วสร้าง `recipient_schools` จาก `schools.group_name` ของกลุ่มนั้น
  - **ห้ามอ่านชื่อกลุ่มจาก "ข้อความ" ในกล่องผลลัพธ์อีก** — เดิม parse ไม่สำเร็จ → `grpText = ''`
    → โค้ดเดิม `!grpText || …` เก็บ **ทุกโรงเรียน** (บั๊กที่ผู้ใช้เจอ) หรือไม่ส่งเลยเมื่อเลือกหลายกลุ่ม
  - ยังไม่เลือกกลุ่ม → เตือน "กรุณาเลือกกลุ่มโรงเรียนก่อนกดส่ง"
  - `to_org` ของกลุ่มโรงเรียนใช้ **"ส่งกลุ่มโรงเรียน: …"** (ไม่ขึ้นต้นด้วย `กลุ่ม:` ซึ่งเป็นของ
    "ส่งถึงเจ้าหน้าที่กลุ่มงาน" — กันการเพิ่มเจ้าหน้าที่สำนักงานเป็นผู้รับผิด ๆ)
  - เซิร์ฟเวอร์ (`POST /documents` · `sender_type='office'` + `recipient_schools`):
    สร้างผู้รับ = สารบัญสถานศึกษาของแต่ละรหัส + `document_school_targets` ตามรหัสที่ส่งมาเท่านั้น
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-school-group.js` (7 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ㉞
- **ข้อมูลของสถานศึกษาในระบบหนังสือราชการผูกกับ "โรงเรียน" ไม่ใช่ "บัญชีผู้ใช้"**

  | ข้อมูล | เก็บที่ | ทำไมต้องแยก |
  |---|---|---|
  | โรงเรียนปลายทางของหนังสือ | `document_school_targets` | `document_recipients` ผูกกับ `users` (`ON DELETE CASCADE`) → ลบเจ้าหน้าที่สารบัญออก แถวผู้รับหายหมด สารบัญคนใหม่จึงไม่เห็นหนังสือเก่า |
  | เลขหนังสือสถานศึกษา | `school_doc_prefix` | เดิมอยู่ใน `document_staff.doc_prefix` ซึ่งเป็นแถวของผู้ใช้ → ลบ/เปลี่ยนคน เลขที่ตั้งไว้หายไปด้วย |
  | ทะเบียนหนังสือส่ง + หนังสือส่ง | `documents.school_code` | เปลี่ยนเจ้าหน้าที่สารบัญแล้ว คนใหม่ต้องเห็นรายการที่คนก่อนลงทะเบียนไว้ทั้งหมด |

  - **รหัสโรงเรียนต้องมาจาก `schoolCodeOf(user)` ใน `lib/school-code.js` เสมอ**
    (ลำดับ: `school_code` → 8 หลักแรกของ `workplace` → `current_school`)
    ห้ามใช้ `req.user.school_code` ตรง ๆ — เดิม regex `/^d{8}/` (ขาด backslash)
    ทำให้บัญชีสถานศึกษาใหม่ได้ `school_code = ''` แล้วทะเบียนหนังสือของโรงเรียนหายทั้งกระดาน
    (เจอจริง 25 ต.ค. 2569 · โรงเรียน 54020071 เปลี่ยนเจ้าหน้าที่สารบัญ)
  - endpoint ของโรงเรียนที่ต้องเห็น "ของทั้งโรงเรียน" ใช้ `schoolDocScope()` ใน `routes/admin.js`
    (`/my-outgoing-registered` · `/documents?doc_type=outgoing`) — มี fallback
    สำหรับแถวเก่าที่ `school_code` ว่างโดยดูจากผู้สร้าง และ `migrate()` เติมรหัสให้ตอนบูต
  - **เลขหนังสือสถานศึกษา (`GET /document-staff/school-prefix`) ผู้ใช้ทุกคนของโรงเรียนอ่านได้**
    (ผู้ใช้สั่ง 26 พ.ย. 2569) — เดิมตอบค่าว่างให้คนที่ไม่ใช่เจ้าหน้าที่สารบัญ ทำให้แต่ละคน
    ลงทะเบียนหนังสือส่งแล้วได้เลขคนละชุด · **การกำหนด/แก้ไข (PUT) ยังเป็นสิทธิ์สารบัญเท่านั้น**
    · ค่าที่ใช้ = `school_doc_prefix` ของรหัสโรงเรียน (มี legacy fallback จาก `document_staff.doc_prefix`)
  - `POST /documents` ต้องบันทึก `document_school_targets` ทุกครั้งที่ส่งถึงโรงเรียน
    (ทั้ง สพป.→โรงเรียน และ โรงเรียน→โรงเรียน) — **ห้ามพึ่ง `to_org` อย่างเดียว**
    เพราะ "ส่งทุกโรงเรียน/กลุ่มโรงเรียน" ไม่มีรหัสโรงเรียนอยู่ในข้อความเลย
  - `POST /document-staff/school` sync ผู้รับย้อนหลังจากตารางนี้ → เปลี่ยนตัวสารบัญกี่ครั้งก็เห็นหนังสือครบ
  - ⚠️ `document_recipients` **ไม่มี `UNIQUE(document_id, user_id)`**
    → `INSERT IGNORE` กันแถวซ้ำไม่ได้ ต้องเช็ค `NOT EXISTS` เอง
    ไม่งั้นกดบันทึกเจ้าหน้าที่ซ้ำ = หนังสือโผล่ซ้ำในรายการรับ (เจอจริง 25 ต.ค. 2569)
- **สิทธิ์เห็นหนังสือของสถานศึกษา — แยก "เจ้าหน้าที่สารบัญ" กับผู้ใช้ทั่วไป** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - **เจ้าหน้าที่สารบัญสถานศึกษา** (`document_staff` staff_type='school' + รหัสโรงเรียน)
    เห็นรายการทั้งหมดที่ผ่านมาของโรงเรียน (หนังสือรับ · หนังสือส่ง · ทะเบียนหนังสือส่ง/รับ)
    แม้บัญชีคนก่อนจะถูกลบออกจากระบบแล้ว — หนังสือยังอยู่ในฐานและผูกกับโรงเรียน
  - **ผู้ใช้ใหม่ของโรงเรียนที่ไม่ใช่เจ้าหน้าที่สารบัญ** เห็นเฉพาะเอกสารที่
    `documents.created_at >= users.created_at` ของตัวเอง (ไม่เห็นรายการก่อนหน้า)
    · **ยกเว้น "หนังสือรับ" (`/my-incoming`)** — ผู้ใช้สั่ง 1 ธ.ค. 2569:
      หนังสือที่ส่งไปสถานศึกษา **ทุกคนในโรงเรียนเห็น** (รวมรายการก่อนหน้า)
      · สถานะ "อ่านแล้ว" ยังเปลี่ยนเฉพาะเมื่อ **เจ้าหน้าที่สารบัญ** เปิดดู
        → ผู้ส่งเห็น "อ่านแล้ว" เมื่อสารบัญเปิดเท่านั้น
  - ใช้ `isSchoolDocClerk(user, code)` + `joinedAtOf(user)` ใน
    `/documents?doc_type=outgoing` · `/my-incoming-registered` · `/my-outgoing-registered`
    (ยกเว้น `/my-incoming` ตามข้อ выше)
  - **คนเดียวเป็นเจ้าหน้าที่สารบัญได้หลายโรงเรียน** — `POST /document-staff/school` เก็บเป็นรายแถว
    (school_code + user_id) และลบ/แก้เฉพาะโรงเรียนที่กำลังบันทึก ไม่กระทบโรงเรียนอื่น
  - เทสต์กันไว้ที่ `backend/scripts/test-school-clerk-scope.js` (อยู่ใน `npm run verify`)
- **สถานะ "อ่านแล้ว" แยกตามโรงเรียน — สารบัญคนเดียวหลายโรงเรียน** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - เช่น user 3540300144598 เป็นสารบัญของ 54020001 + 54020002
    → อ่านที่ 54020001 ต้องเปลี่ยนเฉพาะ 54020001 · 54020002 ต้องยัง "ยังไม่อ่าน"
    จนกว่าจะเข้าไปเปิดดูใน 54020002
  - `/my-incoming` — subquery `is_read`/`read_at`/`as_school` ต้องกรอง
    `as_school = โรงเรียนที่กำลังใช้งาน` (หรือแถวเก่าที่ไม่มี as_school)
    และ prefer แถวของโรงเรียนนั้น (`CASE WHEN r.as_school = ? THEN 0 ELSE 1 END`)
    ⚠️ เดิม `ORDER BY r.id LIMIT 1` ไม่ดูโรงเรียน → อ่าน 54020001 แล้ว 54020002 ขึ้นอ่านแล้วด้วย
  - `EXISTS` ที่ใช้ตัดสิน "เห็นหนังสือ" ก็กรอง `as_school` เช่นกัน
    → หนังสือที่ส่งถึงอีกโรงเรียนไม่โผล่ในรายการของโรงเรียนนี้
  - `PUT /document-recipients/:docId/read`
    · อัปเดตเฉพาะแถว `as_school = activeCode` (ห้ามใช้เงื่อนไขกว้าง)
    · ไม่มีแถวนั้น แต่มีแถวเก่า `as_school IS NULL` → รับแถวนั้นมาเป็นของโรงเรียนนี้
      (ตั้ง `as_school` ไปด้วย ครั้งต่อไปจะแยกกันชัดเจน)
    · ไม่มีแถวเลยแต่ `document_school_targets` มีโรงเรียนนี้ → สร้างแถวใหม่ (อ่านแล้ว)
  - `POST /document-staff/school` sync ต้องเทียบ `as_school` ด้วย (เดิมเทียบแค่ document_id + user_id)
    → กำหนดสารบัญคนเดียว 2 โรงเรียน ได้แถวผู้รับแยกกัน โรงเรียนละ 1 แถว
    (ถ้าไม่แก้ โรงเรียนที่ 2 จะไม่ได้แถวของตัวเอง → สถานะปนกัน)
  - เทสต์กันไว้ที่ `backend/scripts/test-school-multi-school-read.js` (อยู่ใน `npm run verify`)
- **"หนังสือรับ" ของสถานศึกษาเป็นของโรงเรียน ไม่ใช่ของบัญชีผู้ใช้** (ผู้ใช้แจ้ง 11 พ.ย. 2569)
  - `/my-incoming` ของบัญชี `user_group='school'` เห็นหนังสือเมื่อ
    ① มีแถวใน `document_recipients` ของตัวเอง **หรือ**
    ② หนังสือถูกส่งถึงโรงเรียนนั้น (`document_school_targets.school_code` = รหัสโรงเรียนที่กำลังใช้งาน) **หรือ**
    ③ `to_org` ขึ้นต้นด้วยรหัสโรงเรียน (`'<code> โรงเรียน...'`) — หนังสือเก่าที่บันทึกก่อนมีตาราง targets
       (ผู้ใช้สั่ง 2 ธ.ค. 2569)
  - **รหัสโรงเรียนของ "บัญชีที่ยังไม่ได้เลือกโรงเรียน" ต้องมาจาก `schoolCodeOf(req.user)`** (ผู้ใช้แจ้ง 2 ธ.ค. 2569)
    · อาการ: รองผู้อำนวยการสถานศึกษา / ครู ที่ไม่ใช่สารบัญ **มองไม่เห็นหนังสือรับเลย**
    · สาเหตุ: `activeCode` อ่านจาก `current_school` อย่างเดียว — บัญชีส่วนใหญ่ (`current_school` ว่าง
      เพราะไม่ได้เลือกโรงเรียน) ตกไปเส้นทางที่เห็นเฉพาะแถวผู้รับของตัวเอง ซึ่งคนเหล่านี้ไม่มี
      (บน production: 122 บัญชีสถานศึกษา · 95 บัญชีไม่มี `current_school`)
    · แก้: `let activeCode = …current_school…; if (isSchool && !/^\d{7,8}$/.test(activeCode)) activeCode = schoolCodeOf(req.user);`
    · ⚠️ `/my-incoming-registered` · `/my-outgoing-registered` · `schoolDocScope()` ใช้ `schoolCodeOf` อยู่แล้ว
      — เหลือ `/my-incoming` ที่ลืม จึงต้องใช้ตัวเดียวกัน
  - เดิมเห็นเฉพาะแถวผู้รับของตัวเอง → โรงเรียนที่ผู้รับถูกบันทึกให้บัญชีเดียว
    (เจ้าหน้าที่สารบัญ/ผอ.) บัญชีอื่นของโรงเรียนเปิดมาไม่เห็นหนังสือที่ สพป. ส่งมา
  - โรงเรียนอื่นต้องไม่เห็น (เทสต์กันไว้ — รวมกรณีหนังสือเก่าที่มีแต่ `to_org`)
  - **การเปิดดูของเจ้าหน้าที่สารบัญสถานศึกษา = โรงเรียนอ่านแล้ว (ทุกคนในโรงเรียน)** (ผู้ใช้สั่ง 11 พ.ย. 2569)
    - **บัญชีอื่นของโรงเรียน (ไม่ใช่สารบัญ) เปิดดู → "อ่านแล้ว" เฉพาะของตัวเอง** (ผู้ใช้สั่ง 1 ธ.ค. 2569)
      · ทำเครื่องหมายแถวของตัวเอง (`as_school` = โรงเรียนที่กำลังใช้งาน) หรือสร้างแถวถ้ามี `document_school_targets`
      · **ไม่แตะแถวของคนอื่น** → คอลัมน์ผู้รับฝั่งผู้ส่ง (ซึ่งใช้แถวสารบัญ) ยังเป็น "ยังไม่อ่าน"
      · คนอื่นในโรงเรียนยังเห็น "ยังไม่อ่าน" จนกว่าสารบัญจะเปิด
    - เจ้าหน้าที่สารบัญเปิดดู → `PUT /document-recipients/:id/read` ทำ 2 อย่าง
      ① ทำเครื่องหมายแถวของตัวเอง (และสร้างแถวถ้ายังไม่มี แต่มี `document_school_targets`)
      ② `UPDATE document_recipients SET is_read=1 WHERE document_id=? AND as_school=?`
        → ทุกแถวผู้รับของโรงเรียนเดียวกันเป็นอ่านแล้ว (โรงเรียนอื่นไม่ถูกแตะ)
    - `/my-incoming` ของโรงเรียนคำนวณ `is_read` = แถวของตัวเองถูกอ่าน **หรือ**
      มีแถวของ **เจ้าหน้าที่สารบัญของโรงเรียนนั้น** ที่อ่านแล้ว (JOIN `document_staff`)
      → บุคลากรที่ยังไม่มีแถวผู้รับก็เห็น "อ่านแล้ว" หลังสารบัญเปิด
      · ⚠️ ห้ามใช้ `EXISTS (… as_school=? AND is_read=1)` ล้วน — แถวของคนทั่วไปที่เพิ่งอ่าน
        จะทำให้ทั้งโรงเรียนขึ้นอ่านแล้ว และผู้ส่งเห็น "อ่านแล้ว" ผิด
    - admin ยังทำได้ (bypass) · หน้าเว็บอัปเดตแถวเมื่อเซิร์ฟเวอร์คืน `is_read = 1`
    - ⚠️ ต้องแยกตาม `as_school` เสมอ (สารบัญคนเดียวหลายโรงเรียน — ดูข้อถัดไป)
  - เทสต์กันไว้ที่ `test-school-incoming-by-target.js` · `test-school-clerk-read-all.js`
    · `test-school-multi-school-read.js` · `test-school-incoming-all-users.js` (อยู่ใน `npm run verify`)
- **หน้าต่าง ▼ ลงทะเบียนรับหนังสือ: ลบไฟล์เดิมที่แนบไว้ได้** (ผู้ใช้สั่ง 9 ธ.ค. 2569)
  - เปิดจากแท็บ **▭ ทะเบียนหนังสือรับ** (admin / เจ้าหน้าที่สารบัญเขต กด ✎) → แต่ละแถวของ "ไฟล์เดิม"
    มีปุ่ม **✕** ลบไฟล์นั้นออกจากเอกสาร (มีผลเมื่อกด "▽ บันทึก")
  - หน้าเว็บเก็บ path ที่กดลบใน `removedOld` แล้วส่ง `remove_files` (JSON array) ไปกับ `PUT /documents/:id`
  - เซิร์ฟเวอร์ (`PUT /documents/:id`): ตัด path เหล่านั้นออกจาก `documents.file` (ลบได้แม้ไม่ได้แนบไฟล์ใหม่)
    และ **ลบไฟล์จริงบนดิสก์หลัง UPDATE สำเร็จ** (`removedOldFiles` → `deleteUploadedFile()`)
    · เหลือ 0 ไฟล์ → `file = ''` · ไฟล์เดียวเก็บเป็น path ธรรมดาเหมือนเดิม
  - ⚠️ `file_names` ผูกชื่อกับไฟล์ด้วย **index** → `oldFileRows` ต้อง map ชื่อจากรายการเดิมทั้งหมดก่อน
    แล้วจึง `.filter()` ไฟล์ที่ถูกลบ (ถ้าตัดก่อน ชื่อจะเลื่อนไปจับไฟล์ผิดตัว)
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-file-remove.js` (17 ข้อ · อยู่ใน `npm run verify`)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ [61]
- **ลงทะเบียนรับหนังสือ → บันทึก → เปิด "ส่งไปรษณีย์ภายในเขต" พร้อมไฟล์แนบทั้งหมด**
  (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - ฟอร์ม `DocumentsIncomingFormModal` (แท็บหนังสือรับ "▼ ลงทะเบียน" และแท็บ
    ทะเบียนหนังสือรับ "▭ ลงทะเบียนหนังสือรับ") — บันทึกเสร็จ emit `open-postal`
    → `DocumentsPage.onIncomingSavedForPostal()` เรียก `DocumentsView.openPostalForm(files, prefill)`
  - **ปั้มรับ = ทับไฟล์เดิม ไม่สร้างไฟล์ใหม่**
    · `openStamp()` จำ path ไฟล์เดิมที่ถูกปั้ม (`stampReplacePath`) แล้วส่ง `stamp_replace` ตอนบันทึก
    · `PUT /documents/:id` → เอาไฟล์ที่อัปโหลดไปแทน "ตำแหน่งเดิม" ใน `documents.file`
      (ไฟล์แนบไม่เพิ่มเป็น 2 ฉบับ) และลบไฟล์ต้นฉบับออกจากดิสก์หลัง UPDATE สำเร็จ
    · ปั้มจากไฟล์ที่เพิ่งเลือก (ยังไม่เคยบันทึก) → ไม่ส่ง `stamp_replace` (เป็นไฟล์ใหม่ปกติ)
  - **ดึงไฟล์แนบทั้งหมดไปแนบในหน้าส่งไปรษณีย์**
    · `PUT /documents/:id` และ `POST /documents` คืน `files` + `file_names` (ไฟล์จริงหลังบันทึก)
    · หน้าเว็บดาวน์โหลด `/uploads/<path>` เป็น `File` object (`loadAttachmentsAsFiles()`)
      เพราะหน้าส่งไปรษณีย์รับได้เฉพาะ File — ชื่อที่แสดงใช้ชื่อที่ผู้ใช้ตั้ง (เติมนามสกุลให้ถ้าไม่มี)
    · ⚠️ อย่าส่งแค่ไฟล์ที่เพิ่งอัปโหลด (เดิมเป็นแบบนั้น) — ไฟล์เดิมจะหายจากหนังสือที่ส่ง
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-stamp-replace.js` (ยิง API + ตรวจไฟล์บนดิสก์)
    และ `frontend/scripts/check-form-wiring.mjs` หัวข้อ ⑥
- **แจ้งเตือน Telegram เมื่อมีผู้ลงทะเบียนใหม่ (ถึง admin)** (ผู้ใช้สั่ง 19 พ.ย. 2569)
  - `POST /auth/register` เรียก `telegram.notifyNewRegistration(userInfo)` หลังบันทึกผู้ใช้
    · **ไม่ await** (`.catch(() => {})`) — การลงทะเบียนต้องไม่ค้างเพราะการส่งข้อความ
  - ส่งถึง **admin ทุกคนที่ตั้งค่า Telegram** (`role='admin'`, `status='active'`,
    `telegram_token` + `telegram_chat_id` ไม่ว่าง) — ไม่มีใครตั้งค่า = ไม่ส่ง
  - ข้อความ: ชื่อ-สกุล · ประเภทบัญชี (เจ้าหน้าที่ สพป./สถานศึกษา) · ตำแหน่ง · สังกัด/หน่วยงาน
    · โทร · ชื่อผู้ใช้ → ปิดท้าย "กรุณาตรวจสอบในเมนู \"เจ้าหน้าที่ในระบบ\" → แท็บ \"รออนุมัติ\""
  - `TELEGRAM_DISABLED=1` ยังบล็อกการส่งจริง (เซิร์ฟเวอร์ทดสอบ)
  - เทสต์กันไว้ที่ `backend/scripts/test-register-telegram.js`
    (เนื้อความ + ส่งจริงด้วย fetch ปลอม + ปิด Telegram) — อยู่ใน `npm run verify`
- **แจ้งเตือน Telegram เมื่อมีหนังสือเข้ามาในเมนู "หนังสือรับ"** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - ข้อความ: `📥 มีหนังสือส่งมาจาก <จาก>` · `เรื่อง: <เรื่อง>` · เลขที่หนังสือ · วันที่
    · ปิดท้าย `กรุณาตรวจสอบในเมนู "หนังสือรับ"`
  - ส่งถึง **ผู้รับทุกคน** ใน `document_recipients` ที่ตั้งค่า `telegram_token` +
    `telegram_chat_id` ไว้ และ **ไม่ส่งถึงผู้ส่งเอง**
  - เรียกจาก `POST /documents` หลังบันทึก + ใส่ผู้รับแล้ว (`telegram.notifyIncomingDocument(docId)`)
    · เฉพาะเมื่อมีผู้รับจริง (`recipCount > 0`) — ลงทะเบียนเลขหนังสือส่งไม่มีผู้รับ = ไม่ส่ง
    · **ไม่ await** (`.catch(() => {})`) — ส่งทุกโรงเรียนอาจ 100+ ข้อความ
      ต้องไม่ทำให้หน้าบันทึกค้าง (ฟังก์ชันจับ error เอง)
  - **หนังสือลับ (`is_secret`) → ไม่ส่งชื่อเรื่อง/เลขที่** ส่งแค่ "มีหนังสือลับส่งเข้ามาใหม่"
  - `TELEGRAM_DISABLED=1` (เซิร์ฟเวอร์ทดสอบ) ยังบล็อกการส่งจริงตามเดิม
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-incoming-telegram.js`
    (ตรวจเนื้อความ + จุดเชื่อมในซอร์ส) — อยู่ใน `npm run verify`
- **"สังกัด/กลุ่มงาน" ของหนังสือราชการ** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - ฟอร์ม **ส่งหนังสือไปสถานศึกษา** และ **ส่งไปรษณีย์ภายในเขต** มีช่อง "สังกัด/กลุ่มงาน"
    ต่อจาก "จาก" (แสดงอย่างเดียว) และส่ง `workgroup` ไปกับ `POST /documents`
    · สพป. → `users.workplace` (กลุ่ม/หน่วยของผู้ส่ง)
    · สถานศึกษา → ชื่อโรงเรียน (ตัดรหัส 7–8 หลักนำหน้าออก)
  - รายการ **หนังสือรับ** และ **หนังสือส่ง** มีคอลัมน์ "สังกัด/กลุ่มงาน"
  - เซิร์ฟเวอร์คำนวณฟิลด์ `sangkad` ใน `prepareDocRows()` ด้วย `docSangkad()`:
    `workgroup` ที่บันทึกไว้ → ถ้าเป็นหนังสือของสถานศึกษาใช้ `from_org` (ตัดรหัส) →
    ไม่งั้นใช้ `creator_workplace` ของผู้สร้าง
  - ⚠️ query ของ `/documents` · `/my-incoming` · `/my-incoming-registered` ·
    `/my-outgoing-registered` ต้อง SELECT `u.workplace AS creator_workplace` และ
    `COALESCE(u.user_group,'office') AS creator_group` มาด้วย ไม่งั้นข้อมูลเก่าจะว่าง
  - **ตัวกรอง "สังกัด/กลุ่มงาน" ใช้ได้ทั้ง 4 แท็บ** (หนังสือรับ · หนังสือส่ง · ทะเบียนรับ · ทะเบียนส่ง)
    — ผู้ใช้แจ้ง 11 พ.ย. 2569 ว่ากรองแล้วไม่เจอ เพราะเดิมเทียบแค่ `d.workgroup`
    - ใช้ `sangkadFilter(value)` → `(TRIM(d.workgroup) = ? OR sangkadSql() = ?)`
      (`sangkadSql()` ให้ผลตรงกับ `docSangkad()` ฝั่ง JS)
    - ตัวเลือกใน dropdown เติมจาก **`d.sangkad`** (ค่าที่แสดงจริง) ไม่ใช่แค่ `d.workgroup`
    - คอลัมน์ "กลุ่มปฏิบัติ" ของแท็บทะเบียนแสดง `workgroup || sangkad` เพื่อให้ตรงกับตัวเลือก
    - **ของสถานศึกษา: ซ่อนตัวกรองนี้ในแท็บ หนังสือส่ง + ทะเบียนหนังสือส่ง** (ผู้ใช้สั่ง 11 พ.ย. 2569)
      · `showWorkgroupFilter` = ไม่ใช่ (บัญชีสถานศึกษา และแท็บ `outgoing`/`outgoing_reg`)
      · ซ่อนแล้วล้างค่า `workgroup` ที่ค้างอยู่ด้วย (ไม่ให้กรองเงียบ ๆ)
      · แท็บหนังสือรับ/ทะเบียนหนังสือรับของโรงเรียน และฝั่ง สพป. ยังมีตัวกรองตามเดิม
      · เทสต์กันไว้ที่ `check-tab-persist.mjs` (หัวข้อ ③.๒)
- **คอลัมน์ "ผู้รับ" ในแท็บหนังสือส่งของ สพป. แสดง "สถานศึกษาละ 1 คน"** (ผู้ใช้สั่ง 11 พ.ย. 2569)
  - แสดงเฉพาะ **เจ้าหน้าที่สารบัญสถานศึกษา** ของแต่ละโรงเรียน
    (บุคลากรคนอื่นของโรงเรียนยังได้รับหนังสือจริง แต่ไม่แสดงในรายการนี้)
  - ส่งหนังสือไป **ทุกโรงเรียน** → รายการมีครบทุกโรงเรียนที่รับได้ (โรงเรียนละ 1 ชื่อ ≈ 103 คน)
  - โรงเรียนที่ยังไม่ได้กำหนดเจ้าหน้าที่สารบัญ → แสดงผู้รับ 1 คน พร้อมข้อความ
    "(ยังไม่กำหนดเจ้าหน้าที่สารบัญสถานศึกษา)" (`clerk_fallback = 1`)
  - โรงเรียนปลายทางที่ **ยังไม่มีบัญชีผู้ใช้เลย** → แสดงแถวแทน "ยังไม่มีผู้ใช้ในระบบ"
    (`no_user = 1`) เพื่อให้จำนวนแถวตรงกับจำนวนโรงเรียนที่ส่งไป (ส่งทุกโรงเรียน = ครบ 103)
  - ผู้รับที่ไม่ผูกกับโรงเรียน (เจ้าหน้าที่สำนักงาน) → แสดงครบทุกคนเหมือนเดิม
  - เปลี่ยนตัวเจ้าหน้าที่สารบัญ → รายชื่อที่แสดงเปลี่ยนตามคนใหม่ทันที
  - ทำที่ `GET /document-recipients/:docId` ด้วย `dedupeSchoolRecipients()`
    → คืน `{ recipients, total, hidden }` (`total` = แถวผู้รับจริงในฐาน)
    หน้าเว็บโชว์จำนวนที่ dedupe แล้ว (ทั้งตารางและไฟล์ส่งออกใช้ endpoint เดียวกัน)
  - ⚠️ อย่าลบแถวผู้รับจริงในฐาน — ต้องเก็บไว้ให้ทุกคนของโรงเรียนเห็นหนังสือ
    (ตัดเฉพาะตอน "แสดงผล" เท่านั้น)
  - เทสต์กันไว้ที่ `backend/scripts/test-doc-recipients-clerk.js` (อยู่ใน `npm run verify`)
- **สิทธิ์แก้ไขรายการ** — admin · สารบัญเขต · เจ้าของรายการ · **สารบัญสถานศึกษาของโรงเรียนเจ้าของหนังสือ**
  (หนังสือรับรอง: เจ้าหน้าที่หนังสือรับรองเท่านั้นที่แก้ได้)
  - **ใช้กับ "ลบ" ด้วย** (`DELETE /documents/:id`) — เดิมอนุญาตแค่ admin กับเจ้าของ
    แต่หน้าเว็บโชว์ปุ่ม ✕ ให้สารบัญเขตด้วย → กดลบหนังสือที่โรงเรียนส่งมาแล้วได้ 403
    "ไม่มีสิทธิ์ลบหนังสือนี้" รายการค้างในแท็บหนังสือรับลบไม่ได้ (เจอจริง 2 พ.ย. 2569
    · โรงเรียน 54020001, 54020002) ตอนนี้ใช้ `isOfficeDocStaff()` ตัวเดียวกับตอนแก้ไข
    → เทสต์กันไว้ที่ `test-office-doc-handover.js` ข้อ ⑧
  - **11 พ.ย. 2569 — โรงเรียนลบหนังสือของตัวเองไม่ได้** (ผู้ใช้แจ้ง: หนังสือส่ง 54020001
    เลขที่ ศธ 04110.0001/2 · 54020002 เลขที่ 04110.0002/2)
    - สาเหตุ: รายการลงทะเบียนโดย **บัญชีอื่น** (เจ้าหน้าที่คนก่อน/ผอ./บัญชีที่ถูกลบ)
      แต่สิทธิ์ลบ/แก้เช็คแค่ `created_by` → สารบัญสถานศึกษาที่ดูแลโรงเรียนอยู่จริงลบไม่ได้
    - แก้: `isSchoolDocClerk(user, รหัสโรงเรียนของหนังสือ)` มีสิทธิ์ลบ/แก้ด้วย
      · รหัสโรงเรียนของหนังสือมาจาก `docSchoolCode(row)`:
        `documents.school_code` → รหัสจาก workplace ผู้สร้าง → รหัสนำหน้า `from_org`
        (เฉพาะหนังสือฝั่งสถานศึกษา: `sender_type` school/school_to_school/registered)
    - **หน้าจอใช้ `row.can_edit` ที่เซิร์ฟเวอร์คำนวณให้** (`prepareDocRows()`)
      แทนการเทียบ `created_by` เอง → ปุ่ม ✎/✕ ตรงกับสิทธิ์จริงเสมอ
      (`canEditRows()` ใน `DocumentsPage.vue` มี fallback เงื่อนไขเดิมถ้าค่าไม่มา)
    - โรงเรียนอื่นยังลบไม่ได้ (ตรวจ `rowSchool === โรงเรียนที่กำลังใช้งาน`)
    - เทสต์กันไว้ที่ `backend/scripts/test-school-clerk-delete.js` (อยู่ใน `npm run verify`)
- **งานหนังสือราชการฝั่งสำนักงานเขต ก็ผูกกับ "สำนักงาน" ไม่ใช่บัญชีเจ้าหน้าที่สารบัญเขต**
  (เจอจริง 25 ต.ค. 2569 · สพป. 54020000 เปลี่ยนตัวสารบัญเขต แล้วงานเดิมหายจากสายตาคนใหม่)

  | แท็บ | endpoint | เงื่อนไขที่ถูกต้อง |
  |---|---|---|
  | ▼ หนังสือรับ | `/my-incoming` | ใช้ `document_recipients` (ผูกบัญชี) → `POST /document-staff/office` **ต้อง sync ผู้รับย้อนหลัง** ให้หนังสือ `sender_type='school'` ทุกฉบับ |
  | ▲ หนังสือส่ง | `/documents?doc_type=outgoing` | สารบัญเขตเห็นของทั้งสำนักงาน: `(d.school_code IS NULL OR d.school_code='') AND COALESCE(u.user_group,'office') != 'school'` — เจ้าหน้าที่ทั่วไปที่ไม่ได้เป็นสารบัญเขตยังเห็นเฉพาะของตัวเอง |
  | ▭ ทะเบียนหนังสือรับ | `/my-incoming-registered` | ไม่กรองผู้สร้าง (ทั้งสำนักงาน) |
  | ▭ ทะเบียนหนังสือส่ง | `/my-outgoing-registered` | ไม่กรองผู้สร้าง (ทั้งสำนักงาน) |
  | ▭ ทะเบียนคำสั่ง/รับรอง/เกียรติบัตร | `/my-orders` · `/my-certificates` · `/my-honors` | ไม่กรองผู้สร้าง (ทั้งสำนักงาน) |

  - ใช้ `isOfficeDocStaff(req.user)` ใน `routes/admin.js` ตัดสิน "เป็นสารบัญเขต (หรือ admin) ไหม"
    — **ห้ามเขียน `SELECT id FROM document_staff ...` ซ้ำใน handler ใหม่** เพราะจะตัดสินไม่ตรงกันในแต่ละจุด
  - ⚠️ `document_staff` **ไม่มี FK ไป `users`** → ลบผู้ใช้แล้วแถวเจ้าหน้าที่ค้างเป็นขยะ
    ต้องลบผ่าน `cleanup.purgeUser()` เท่านั้น (มี `DELETE FROM document_staff` อยู่แล้ว)
  - เทสต์กันไว้แล้วที่ `backend/scripts/test-office-doc-handover.js` (อยู่ใน `npm run verify`)
- **เปลี่ยนสถานะแล้วหน้าเว็บต้องเปลี่ยนทันที** — ห้ามรอผู้ใช้รีเฟรช
  | ทำแบบนี้ | ห้ามทำ |
  |---|---|
  | backend คืน `row` = สถานะจริงหลังบันทึก | คืนแค่ `{ ok: true, message }` แล้วให้หน้าเว็บเดาเอง |
  | หน้าเว็บเรียก `applyRow()` / `removeRow()` อัปเดตเฉพาะแถว | เรียก `load()` ใหม่ทั้งตาราง (ตารางหาย ขึ้น "กำลังโหลดข้อมูล...") |

  ```js
  // backend — คืนสถานะจริง ห้ามให้หน้าเว็บเดา
  res.json({ ok: true, message, row: { status, approval_level, approvals, required_levels } });

  // frontend — อัปเดตเฉพาะแถว (มี fallback โหลดใหม่เมื่อหาแถวไม่เจอ)
  applyRow(rows.value, r.id, res, load);
  // ลบ/นำออก → เอาแถวออกทันที
  if (!removeRow(rows.value, r.id)) load();
  ```

  ⚠️ **ต้องคืน `approvals` ด้วยเสมอ** ไม่ใช่แค่ `approval_level`
  เพราะ `UI.approvalDone()` เลือก `approvals.length` **ก่อน** `approval_level`
  ถ้าอัปเดตแค่ `approval_level` ป้าย "อนุมัติแล้ว x/y ขั้น" จะเพี้ยน

  ⚠️ **ถ้า endpoint แก้หลายคอลัมน์ ให้คืนมาให้ครบ** (เช่น อนุมัติยานพาหนะขั้นต้น
  ที่ยังจัดรถ+พนักงานขับรถด้วย — ถ้าไม่คืน `vehicle_id`/`vehicle_name`/`driver_name`
  คอลัมน์ "ยานพาหนะ" จะโชว์ "มอบเจ้าหน้าที่จัดให้" ทั้งที่เพิ่งจัดรถให้แล้ว)

  เก็บข้อมูลสถานะเปลี่ยนที่อาจหลุด: dialog ที่แก้สถานะเองต้อง `emit` บอกหน้าหลัก
  (เช่น `DocumentsDetailModal` ทำเครื่องหมายว่าอ่านแล้ว → ต้อง `emit('read', id)`)
  เคยไม่ emit เลย → หน้าเว็บไม่รู้จัก ผู้ใช้ต้องรีเฟรชเองถึงเห็น "อ่านแล้ว"

  กันไว้แล้วที่ `check-row-update.mjs` (`npm run verify:rowupdate`)
- **localStorage** — เก็บแท็บ/หน้าที่เคยค้างไว้ของหนังสือราชการ ล้างได้จาก DevTools

---

- **ธีมคริสต์มาส/ปีใหม่ 2570 ชั่วคราว — 26 ธ.ค. 2569 ถึง 4 ม.ค. 2570 (10 วัน · ปิดเองอัตโนมัติ)** (ผู้ใช้สั่ง 26 ธ.ค. 2569)
  - `frontend/src/lib/christmas-theme.js` — `isChristmasThemeActive()` ช่วง `2026-12-26 00:00 +07` ถึงก่อน `2027-01-05 00:00 +07`
    · ใช้เวลาจริง ไม่ผูกกับ sim-date · `frontend/src/lib/use-christmas-theme.js` ตรวจซ้ำทุก 30 วินาที → เลยกำหนดธีมหายเอง
  - หน้าเข้าสู่ระบบ (`LoginModal.vue` + `AppModal.vue` prop `backdropClass`):
    · `ChristmasLoginScene.vue` ฉากหลังเต็มจอ (z-index 190 · pointer-events none) — ต้นคริสต์มาส 3 ต้น กล่องของขวัญ ซานต้ายืน ไฟประดับ
    · `.modal-backdrop.xmas-login-backdrop` พื้นหลังโปร่งใส + การ์ด modal โทนครีม/ทอง (`App.vue` `<style>` global)
    · ข้อความ `สวัสดีปีใหม่ 2570` เอฟเฟกต์ไล่สีทองเรืองแสง (`.ny-greeting.ny-greeting-login`)
  - หลังเข้าสู่ระบบ (`ChristmasEffects.vue` ใน `App.vue`):
    · หิมะ canvas `pointer-events:none` — ตกต่อเนื่องตลอดทั้งช่วงธีม (login 0.85 · หลังล็อกอิน 0.5) **ไม่มีช่วงหยุด** (ผู้ใช้สั่ง 26 ธ.ค. 2569)
      · หลังล็อกอินเพิ่มพื้นหลังโทนฤดูหนาวเข้มขึ้นเล็กน้อย `body.xmas-app-bg` (ปิดในโหมดพิมพ์)
      · ฉาก login เข้มขึ้น: gradient เขียวเข้ม + `inset box-shadow` ขอบมืด
    · ซานต้าขี่รถกวางบินผ่านแถบบนเป็นครั้งคราว (Web Animations API · ไม่บังคลิก/พิมพ์)
    · ไฟกระพริบ `.xmas-topbar-lights` บนแถบหัวเว็บ (เฉพาะล็อกอิน) + กล่องของขวัญมุมล่างขวา
    · เคารพ `prefers-reduced-motion`
  - `HomePage.vue`: ข้อความ `สวัสดีปีใหม่ 2570` ในกล่องต้อนรับ (`.ny-greeting.ny-greeting-app`)
    · การ์ดทุกใบ (`.menu-card` + `.stat-card`) ได้คลาส `xmas-card` → `::before` เป็นหมวกซานต้า SVG มุมบนซ้าย (pointer-events none)
  - **ไม่แสดงป้าย/ชิป "ธีมคริสต์มาส" บนหน้าเว็บ** (ผู้ใช้สั่งซ่อน)
  - ไม่แก้ `theme.css` · เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [89]

- **เลขหนังสือรับ (`reg_no`) เริ่มนับ 1 ใหม่ทุกปี** (ผู้ใช้สั่ง 28 ธ.ค. 2569)
  - `GET /next-doc-no` (ไม่มี type / type=incoming) นับเฉพาะรายการ `is_registered = 1` ที่
    `SUBSTRING(COALESCE(NULLIF(date,''), created_at), 1, 4)` ตรงกับปี ค.ศ. ของ `req.query.date` หรือ `simdate.todayISO()`
    → วันที่ 1 ม.ค. 2570 เริ่มที่ 1 ใหม่ · รองรับ `?date=YYYY-MM-DD` สำหรับทดสอบ/ระบุปี
  - `GET /my-incoming-registered` เรียง `ปีของวันที่รับ DESC` ก่อน `CAST(reg_no AS UNSIGNED) DESC`
    (เลข 1/2 ของปี 2570 อยู่เหนือเลข 16199 ของปี 2569) — ค่าที่ไม่ใช่ตัวเลขยังไว้ท้ายสุด
  - เทสต์: `backend/scripts/test-incoming-reg-no.js` ข้อ ⑤
- **ระบบวันหยุดราชการ (admin)** (ผู้ใช้สั่ง 28 ธ.ค. 2569)
  - ตาราง `holidays` (`id`, `date` YYYY-MM-DD, `name`, `created_by`, `created_at`, UNIQUE `date`) · `backend/db.js`
  - `backend/lib/holidays.js`: `isValidIsoDate`, `isWeekendDate` (ส–อา), `isPublicHoliday`, `isHolidayOrWeekend`, `listByYearBE`
  - API (admin เท่านั้น · `routes/admin.js`): `GET /holidays?year=2570` · `POST /holidays {date,name}` ·
    `PUT /holidays/:id {name}` · `DELETE /holidays/:id`
    · ปฏิเสธวันเสาร์–อาทิตย์ (400) · วันที่ผิด/ชื่อว่าง (400) · วันที่ซ้ำ (409)
  - หน้า `HolidayAdminPanel.vue` ใน **`StaffPage` แท็บ "🎌 วันหยุดราชการ"** (admin):
    · ปฏิทิน 12 เดือนของปี พ.ศ. ที่เลือก (‹ ปีก่อนหน้า / ปีถัดไป ›) · เสาร์–อาทิตย์แสดงเป็นวันหยุดปกติ
    · คลิกวัน จ–ศ เพื่อเพิ่ม/แก้ไข/ลบวันหยุดพร้อมชื่อ · มีรายการวันหยุดด้านล่าง
    · **สรุปจำนวนวันของปีที่เลือก** (`#holiday-summary` · `yearStats` computed):
      วันทำการ = จ–ศ ที่ไม่ใช้วันหยุดราชการ · วันหยุดราชการ = วันที่ admin กำหนดเพิ่ม · เสาร์–อาทิตย์ = วันหยุดปกติ
      (อัปเดตทันทีเมื่อเพิ่ม/ลบวันหยุด · ผู้ใช้สั่ง 28 ธ.ค. 2569)
  - **เมื่อเป็นวันหยุดราชการ**:
    · `clock-reminder.tick()` → `if (await holidays.isPublicHoliday(today)) return;` ไม่ส่งข้อความเตือนลงเวลา
    · `ops.absentStaffOn(date, have)` → คืน `[]` ไม่แสดงแถว "ไม่ได้ลงชื่อปฏิบัติงาน"
  - เทสต์: `backend/scripts/test-holidays.js` (ใน `npm run verify`) + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [90]

- **หนังสือลับแบบ "ไม่ใส่รหัส" ในหน้า ▲ ส่งหนังสือไปสถานศึกษา** (ผู้ใช้สั่ง 28 ธ.ค. 2569)
  - `frontend/src/views/DocumentsView.js` (`openSendForm` · secretPanel):
    · เพิ่ม checkbox **`#send-secret-no-code` "ไม่ใส่รหัส"** ในกล่องหนังสือลับ (แสดงเมื่อกดปุ่ม 🔒 ลับ)
    · ติ๊ก → ซ่อนช่องรหัส/ยืนยันรหัส + เปลี่ยนข้อความหัวเป็น "ไม่ใส่รหัส (ผู้รับเปิดอ่านได้ทันที)"
      → ตอนบันทึกส่ง `is_secret=1` + `secret_no_code=1` (ไม่ต้องกรอกรหัส)
    · ไม่ติ๊ก → ต้องตั้งรหัส ≥ 4 ตัว ยืนยันตรงกัน แล้วส่ง `secret_code` (พฤติกรรมเดิม)
  - `backend/routes/admin.js`:
    · `POST /documents`: รับ `secret_no_code`; ถ้า `is_secret=1` + `secret_no_code=1` → `secret_code_hash = NULL`
    · `prepareDocRows`: `hasSecretHash` → `row.secret_no_code = !hasSecretHash`; ถ้าไม่มี hash → `locked=false` (เปิดได้ทันที)
      แต่ยังคง `is_secret=1` → หน้าเว็บยังแสดงสถานะ 🔒 ลับ · ถ้ามี hash → ล็อก/ปิดบัง/ปลดล็อกด้วยรหัสเหมือนเดิม
    · `POST /documents/:id/unlock` รองรับหนังสือที่ไม่มี hash อยู่แล้ว (คืน row ปกติ)
  - เทสต์: `backend/scripts/test-doc-secret-no-code.js` (ใน `npm run verify`) + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [92]

- **กันเลขที่หนังสือส่ง (ของ สพป. · ทะเบียนหนังสือส่ง) ซ้ำ** (ผู้ใช้สั่ง 28 ธ.ค. 2569)
  - สาเหตุที่พบใน production: ฟอร์มดึงเลขถัดไปครั้งเดียวตอนเปิดแล้วไม่จองเลข → เปิดฟอร์มค้างไว้
    แล้วมีคนอื่นบันทึกเลขเดียวกันไปก่อน (พบ 5 คู่ ต่างเวลากัน 2–27 นาที) · backend ไม่ตรวจซ้ำ
  - `frontend/src/lib/documents-form.js`: `fetchNextDocNo(type, date)` ส่ง `&date=` เป็น query param แยก
    (เดิมส่ง `'outgoing&date=...'` แล้วถูก encode ทั้งก้อน → server ตกไปคืนเลขหนังสือรับผิดชุด)
  - `DocumentsOutgoingFormModal.vue`: เปลี่ยนวันที่เรียก `fetchNextDocNo('outgoing', iso)` ·
    เจอ `409` + `next` → เปลี่ยนช่องเลขเป็นเลขถัดไป + แจ้งเตือนให้กดบันทึกอีกครั้ง
  - `frontend/src/api/client.js`: แนบ `err.data = data` มากับ Error (ให้ฟอร์มอ่าน `next` ได้)
  - `backend/routes/admin.js`:
    · `outgoingDocNoKey()` จับคู่เลข `ที่ ศธ 04110/[ว]<เลข>` (มี/ไม่มี ว = ชุดเลขเดียวกัน · เว้นวรรคต่างกันก็ถือซ้ำ)
    · `POST /documents` (outgoing + sender_type registered + school_code ว่าง): ซ้ำในปีเดียวกัน → **409**
      `{ code: 'OUTGOING_DOC_NO_DUPLICATE', next }` + ลบไฟล์แนบที่เพิ่งอัปโหลด
    · `PUT /documents/:id`: ตรวจเมื่อเปลี่ยนเลข/ปีเท่านั้น (แถวเก่าที่ซ้ำอยู่แล้วยังแก้หัวเรื่องได้) → 409 + `next`
    · `withOutgoingDocNoLock()` คิวล็อกตรวจ+บันทึกกันคำขอพร้อมกันสองคน
  - เทสต์: `backend/scripts/test-outgoing-doc-no-dup.js` (ใน `npm run verify`) + `check-form-wiring.mjs` หัวข้อ [93]
  - ยังไม่แก้ข้อมูลซ้ำ 5 คู่เดิมใน production (ต้องให้เจ้าหน้าที่ตรวจสอบ/ยืนยันก่อนเลือกเลขใหม่)

- **ซานตาคอส + กวาง + เลื่อนบิน ใช้รูปแทน emoji** (ผู้ใช้สั่ง 28 ธ.ค. 2569 · ปรับมาใช้ PNG ที่ผู้ใช้ให้มา + กลับด้าน)
  - `frontend/src/assets/xmas-santa-sleigh.png` (640×265 พื้นหลังโปร่งใส · ผู้ใช้ให้รูปมา แทน SVG ที่วาดเองรอบแรกซึ่งลบออกแล้ว)
  - `frontend/src/components/ChristmasEffects.vue`:
    · `import santaSleighUrl from '../assets/xmas-santa-sleigh.png'` → `<img class="xmas-santa-img" :src="santaSleighUrl">` แทน `✨🎅🛷🦌🦌✨`
    · CSS: `.xmas-santa-img { height: 84px; width: auto; transform: scaleX(-1) }` (กลับด้านรูปซ้าย-ขวา → กวางหันขวา) · `.xmas-santa-app .xmas-santa-img { height: 64px }` · มือถือ 52px
    · `scaleX(-1)` อยู่บน `<img>` ด้านใน ส่วน `transform: translate(...)` ของแอนิเมชันอยู่บน div ด้านนอก ⇒ ไม่ตีกัน
    · `launchSanta()` บิน -22vw→118vw · **แก้ 28 ธ.ค. 2569: รูปใหญ่ขึ้น (84/64px) + เลื่อนช้าลง = 10,000 ms (app) / 11,000 ms (login)** · scale 0.82
    · `scheduleSanta()` ครั้งแรกหลังเข้าโหมด 9/11 วิ (เหมือนเดิม) · **แก้ 28 ธ.ค. 2569: เมื่อบินจบรอบ → รอ 10 วินาที แล้วเริ่มรอบใหม่ทันที**
      (`const NEXT_ROUND_DELAY_MS = 10000` · ใช้ `anim.finished.then(...)` → `waitThenLaunch(10000, token)` แทน `setInterval` 23/38 วิ เดิม)
      · กัน callback เก่าด้วย `santaToken` · `stopSanta()` ยกเลิก timer + แอนิเมชันเมื่อเปลี่ยนโหมด/ปิดธีม/ออกจากหน้า · ถ้าแท็บซ่อนเลื่อนรอบออกไป 10 วิ
    · **ดาวระยิบระยับทางยาวด้านหลังรูป (ผู้ใช้สั่ง 28 ธ.ค. 2569)**: `trailStars` 18 ดวง (`✦ ✧ ★` สีทอง/ครีม/ขาว)
      วางใน `.xmas-star-trail` (`right: 100%` ต่อท้ายรูปทางซ้าย · กว้าง 320px login / 240px app)
      อยู่ภายใน `.xmas-santa-flight` เดียวกัน → เคลื่อนที่ตามรูป · กระพริบคนละจังหวะด้วย `@keyframes xmasStarTwinkle`
      (`opacity .12→1`, `scale .55→1.2`, หมุน 25° · 1.4–2.6 วิ · delay ต่างกัน)
  - เทสต์: `frontend/scripts/check-form-wiring.mjs` หัวข้อ [94] และ [95] · จบรอบแล้วเริ่มใหม่ใน 10 วินาที หัวข้อ [96]

- **✉ ส่งไปรษณีย์ภายในเขต: ตั้งชื่อไฟล์แนบได้ + อ่านชื่อไฟล์ไทย · ✎ แก้ไขหนังสือราชการ (outgoing): ดึงไฟล์เดิม+ชื่อ แล้วลบ/เพิ่ม/แก้ชื่อได้** (ผู้ใช้สั่ง 29 ธ.ค. 2569)
  - `frontend/src/views/DocumentsView.js` (`openPostalForm` · `openPostalFromRegistry`):
    · `fileRow` มี `<datalist id="postal-filename-list">` จาก `/doc-suggest?kind=filename` + ช่อง `ตั้งชื่อไฟล์ (ไม่บังคับ)` ต่อแถวไฟล์
    · เลือกไฟล์ → `inp.onchange` อ่าน `f.name` (รองรับภาษาไทย) มาเติมช่องชื่ออัตโนมัติถ้ายังว่าง/ยังไม่แก้เอง + ตรวจขนาด 20MB (`docFileSizeError`) + `accept` เพิ่ม .txt/.zip
    · บันทึกส่ง `files` + `file_names` (JSON array เฉพาะแถวที่มีไฟล์จริง เรียงตรงกัน)
    · `openPostalFromRegistry(row)` ใช้ `loadDocAttachmentEntries(row)` (File + `givenName`) → prefill ฟอร์มส่งไปรษณีย์พร้อมชื่อไฟล์เดิม; `prefilledFiles` รับได้ทั้ง File และ `{ file, givenName }`
  - `frontend/src/components/documents/DocumentsIncomingFormModal.vue`: `loadAttachmentEntries()` คืน `{ file, givenName }` → ส่ง `files` (มีชื่อเดิม) เข้า `open-postal` (ทั้งไฟล์เดิมและใหม่)
  - `frontend/src/components/documents/DocumentsOutgoingFormModal.vue` (modal "✎ แก้ไขหนังสือราชการ" ของแท็บ ▲ หนังสือส่ง):
    · ตอนแก้ไข (`isEdit`) อ่าน `d.file` (`parseFiles`) + `d.file_names` → `oldFileRows` (แสดงไฟล์เดิมเป็นลิงก์ + ช่องแก้ชื่อ + ปุ่ม ✕ ลบ) · ชื่อเก่าที่เป็น "????" เริ่มช่องว่าง
    · `keptOldFiles` (ไฟล์เดิมที่ยังไม่ลบ เรียงลำดับเดิม) · `removedOld` (path ที่ลบ → ส่ง `remove_files`)
    · แถวไฟล์ใหม่มีช่องเลือกไฟล์ + ช่อง `ตั้งชื่อไฟล์` (`list="of-filename-list"` จาก `/doc-suggest?kind=filename`) + ปุ่ม ✕ · เลือกไฟล์แล้วอ่าน `f.name` (ไทย) มาเติมช่อง setName อัตโนมัติ (`nameAuto`)
    · จำกัดรวมไฟล์เดิมที่เหลือ + ไฟล์ใหม่ ≤ 7 · บันทึกส่ง `file_names` = `[...keptOld names, ...new names]` + `remove_files` + `merge_files=1`
  - `backend/routes/admin.js` (`PUT /documents/:id`):
    · `mergeKeepOld = b.merge_files === '1' ...` → ใช้บล็อกเดียวกับ flow `is_registered=1` (คงไฟล์เดิมที่เหลือตามลำดับ ตัด `remove_files` แล้วต่อไฟล์ใหม่ท้ายสุด · ลบไฟล์ที่เอาออกเฉพาะหลัง UPDATE สำเร็จ)
  - เทสต์: `backend/scripts/test-outgoing-edit-files.js` (ใน `npm run verify` — เพิ่ม/ลบ/แก้ชื่อไฟล์, merge_files, ชื่อไทย, ชื่อไฟล์ตรง index, ไฟล์บนดิสก์) + `frontend/scripts/check-form-wiring.mjs` หัวข้อ [97]

## 9. งานที่ทำแล้ว — อย่าย้อนกลับไปแก้ซ้ำ

| เรื่อง | สถานะ |
|---|---|
| ย้ายทุกหน้าเป็น Vue SFC | เสร็จ (14 เมนู) |
| Dialog เมนูหนังสือราชการ | เสร็จ 11 component (รวมตัวปั้มตรา) |
| ลบ `src/views/*.View.js` ที่ไม่มีใคร import | เสร็จ (ลบ 12 ไฟล์) |
| ย้าย `DocumentsView.openForm` + `saveForm` | เสร็จ (3 component) |
| ลบ `stamp-editor-bridge.js` | เสร็จ (ไม่ต้องมีสะพานอีก) |
| ปรับ `npm run port` ไม่ให้สร้างไฟล์ตายใน `src/` | เสร็จ (เขียนไป `docs/legacy/ported-views/`) |
| ลงเวลาด้วย GPS เทียบพิกัด **2 สถานที่** + เอา IP ออก | เสร็จ (ดู §8) |
| ปุ่มลงเวลาใหญ่ขึ้น + กะพริบสีเขียว/ส้ม (หน้า clock + การ์ดหน้าแรก) | เสร็จ |
| `DocumentsView.openSendForm` / `openPostalForm` | **ยังไม่ย้าย** — เหตุผลด้านล่าง |

**ทำไม 2 ฟอร์มสุดท้ายยังไม่ย้าย**
ทั้งคู่สร้าง PDF ทั้งฉบับด้วย `pdf-lib` (ฝังรูปโลโก้ ลายเซ็น เขียนทับหน้า)
แล้ว `window.open` เขียนเอกสารลงหน้าต่างใหม่ — Vue SFC ไม่ได้ช่วยอะไรกับส่วนนี้
การแยกเป็น component จะได้แค่โค้ดเดิมที่ย้ายไปอยู่ไฟล์อื่น ถ้าจะทำต่อให้ทำเป็นรอบแยกโดยเฉพาะ

---

## 10. เช็กลิสต์ก่อนจบงาน

```bash
# 1) ไม่มี U+FFFD ในไฟล์ที่แก้
node -e "const fs=require('fs'),p=require('path');
(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){
 if(['node_modules','dist'].includes(e.name))continue;const f=p.join(d,e.name);
 e.isDirectory()?w(f):/\.(js|vue)\$/.test(e.name)&&((fs.readFileSync(f,'utf8').match(/�/g)||[]).length&&console.log('BAD',f));
}})('frontend/src');console.log('done')"

# 2) verify ครบ (ต้องเปิด backend ไว้ในเทอร์มินัลอีกตัว)
npm run verify:registry
npm run verify:build -- --server
npm run verify:pages
npm run verify:runtime
npm run verify:auth
# หรือทุกอย่างรวดเดียว (รวม npm run build ให้อัตโนมัติ):  npm run verify:all
#   ⚠️ verify:pages / verify:runtime / verify:build ทดสอบไฟล์ใน frontend/dist/
#      ไม่ใช่ src/ — ถ้า build ไม่ได้ run ก่อน มันจะไปทดสอบ dist/ เก่า
#      แล้วรายงานผ่านทั้งที่โค้ดที่แก้ยังพังอยู่ (เคยเจอกรณีนี้จริง)

# 3) backend (MariaDB ต้องรันอยู่ก่อน)
cd ../backend
npm run verify
```

**ผลที่ถือว่าผ่าน (ยืนยันล่าสุด)**

| ตรวจ | ผล |
|---|---|
| `check-registry` | ผ่าน 6 · ไม่ผ่าน 0 (`vue 14 · legacy 0`) |
| `npm run build` | ผ่าน |
| `verify-build --server` | ผ่าน 53/53 |
| `verify-vue-pages --all` | ผ่าน **238** · ไม่ผ่าน 0 |
| `verify-runtime --all` | ผ่าน 21/21 |
| `verify-runtime --auth` | ผ่าน 59/59 |
| `backend: npm run verify` | ผ่าน 67/67 (MariaDB 11.4) |
| `backend: npm run check:returns` | ผ่าน (113 ไฟล์) |

ถ้าแตะ `verify:pages` หรือ `verify:runtime` แล้วได้ exit ≠ 0
ให้เพิ่ม `--dump <keys>` เพื่อดู DOM/runtime จริง:

```bash
node scripts/verify-vue-pages.mjs --dump documents
node scripts/dump-page.mjs --url '#/leave'
```

> PowerShell กับ npm: ถ้าเห็น `FullyQualifiedErrorId : NativeCommandError` แต่ `exit=0`
> แปลว่าผ่าน — เป็นแค่ stderr ของ npm ที่ถูกหยิบมาแสดง
