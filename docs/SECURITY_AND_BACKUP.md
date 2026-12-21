# คู่มือความปลอดภัย · สำรองข้อมูล · ย้อนกลับระบบ (P2-SMART)

อัปเดต: 21 ธ.ค. 2569

ไฟล์ที่เพิ่ม/แก้ในชุดนี้

| ไฟล์ | หน้าที่ |
|---|---|
| `backend/lib/security.js` | CSP และ Security Headers, Same-Origin Guard, Login Rate Limit, Register Rate Limit, Cookie Secure, Upload Safety Headers |
| `backend/server.js` | ติด middleware ทั้งหมด + `trust proxy=loopback` + ปิด `X-Powered-By` |
| `backend/routes/auth.js` | ใช้ rate limit ล็อกอิน/สมัคร, ตั้ง `Secure` cookie, ล้างเซสชันเครื่องอื่นเมื่อเปลี่ยนรหัสผ่าน |
| `frontend/src/components/documents/DocumentsCertA4Modal.vue` | เอา inline `onclick` ออกจากป๊อปอัปพิมพ์ (กันถูก CSP บล็อก) |
| `frontend/src/lib/documents-form.js` | เอา inline `onload` ออกจากป๊อปอัปพิมพ์เกียรติบัตร |
| `frontend/src/pages/SchoolsPage.vue` | เปลี่ยนรูปความเสียหายในป๊อปอัปแผนที่เป็นลิงก์ `<a target="_blank">` (เอา inline `onclick` ออก) |
| `scripts/backup.sh` | สำรองฐานข้อมูล + uploads + public_html + .env + manifest |
| `scripts/rollback.sh` | คืนข้อมูล/โค้ดจาก backup (มี safety backup ก่อนย้อนกลับ) |
| `scripts/security-check.sh` | ตรวจไฟล์เว็บ/ manifest / .htaccess / uploads / headers |
| `scripts/incident-scan.sh` | ตรวจเหตุฉุกเฉินแบบอ่านอย่างเดียว: ไฟล์, process/pm2, เครือข่าย, cron/startup/SSH, pm2 dump, ฐานข้อมูล |
| `backend/scripts/incident-db-check.js` | ตรวจ admin/session/trigger/event ในฐานข้อมูลให้ `incident-scan.sh` |
| `scripts/deploy-remote.sh` | สำรองก่อน deploy, เก็บ report นอก web root, เพิ่ม CSP ใน `.htaccess`, สร้าง manifest, ตรวจหลัง deploy |
| `.github/workflows/deploy.yml` | บันทึก commit ก่อนหน้าไว้ให้ backup เก็บโค้ดเวอร์ชันเดิม; job deploy ใช้ `environment: production` (ตั้ง Required reviewer ที่ GitHub เพื่อหยุดรอ admin อนุมัติ) |
| `.github/CODEOWNERS` | กำหนด reviewer ของโค้ด/สคริปต์สำคัญ (`scripts/`, `backend/`, `frontend/`, `.github/`, `docker/`) เป็น `@Joey2343 @dan2k` (ตาม CODEOWNERS เดิม) |
| `backend/scripts/test-security-hardening.js` | เทสต์ HTTP headers / same-origin / rate limit / uploads |
| `backend/lib/maintenance.js` | อ่านรายการ backup + รันสคริปต์ใน `scripts/` แบบไม่ผ่าน shell + dry-run + restart pm2 + บันทึกผลตรวจเหตุฉุกเฉิน |
| `backend/lib/telegram.js` | เพิ่ม `notifyAdmins` / `notifyIncidentScan` แจ้ง admin เมื่อตรวจเหตุฉุกเฉินพบสิ่งผิดปกติ |
| `backend/routes/admin.js` | API `/maintenance/status`, `/backup`, `/security-check`, `/incident-scan`, `/rollback`, `/backups/:name`, `/clear-sessions` (admin เท่านั้น) |
| `frontend/src/components/ui/SecurityAdminPanel.vue` | หน้าจอปุ่มเมนูความปลอดภัย & สำรองข้อมูล (แท็บในหน้าเจ้าหน้าที่ admin) — มีปุ่มลบชุดสำรองพร้อมข้อความยืนยัน และปุ่มตรวจเหตุฉุกเฉิน |
| `frontend/src/pages/StaffPage.vue` | เพิ่มแท็บ "🛡️ ความปลอดภัย & สำรองข้อมูล" |
| `backend/scripts/test-maintenance-api.js` | เทสต์ API หน้าผู้ดูแลระบบ (dry-run) |

---

## 0. ใช้งานผ่านหน้าเว็บ admin (ไม่ต้องพิมพ์คำสั่ง)

1. เข้าระบบด้วยบัญชี **admin**
2. เปิดเมนู **☺ เจ้าหน้าที่ในสำนักงาน** (`#/staff`)
3. คลิกแท็บ **🛡️ ความปลอดภัย & สำรองข้อมูล** (แท็บที่ 7 ด้านขวาสุด)
4. หน้านี้มีปุ่มและคำบรรยายขั้นตอนในตัว แบ่งเป็น 5 ส่วน
   - **1) สำรองข้อมูลทันที** — ปุ่ม `💾 สำรองข้อมูลทันที` (`#sec-backup-btn`) รัน `scripts/backup.sh --label manual-ui`
     · เมื่อกดจะมีหน้าต่างยืนยันก่อน พร้อมชื่อชุดสำรองและรายชื่อไฟล์ที่จะสำรอง (`db.sql.gz`, `uploads.tar.gz`, `public_html.tar.gz`, `backend.env`, `meta.env`, `SHA256SUMS`, `code-<commit>.tar.gz`) → กดยืนยันจึงเริ่มสำรอง
     · รอข้อความ "สำรองข้อมูลเรียบร้อยแล้ว" · ดูประวัติชุดสำรองในตารางด้านล่าง
   - **2) ตรวจความปลอดภัย** — ปุ่ม `🔎 ตรวจไฟล์ในเซิร์ฟเวอร์` (ไม่ใช้เน็ต) และ `🌐 ตรวจเว็บจริง (HTTPS + headers)`
     · ผลลัพธ์จะแสดงในกล่องข้อความด้านล่าง (เขียว = ผ่าน, แดง = พบสิ่งที่ต้องแก้)
   - **3) ตรวจเหตุฉุกเฉิน** — ปุ่ม `🚨 ตรวจเหตุฉุกเฉิน (ไฟล์/โปรเซส/เครือข่าย/DB)` (`#sec-incident-scan`)
     · รัน `scripts/incident-scan.sh` แบบอ่านอย่างเดียว ตรวจ git/.env/public_html/uploads/scripts, pm2 และ process, พอร์ต/การเชื่อมต่อออก, crontab/startup/authorized_keys/pm2 dump และฐานข้อมูล (admin/session/trigger/event)
     · ถ้าพบสิ่งที่ผิดปกติ ระบบจะส่งแจ้งเตือน **Telegram** ถึง admin ทุกคนที่ตั้งค่าไว้ให้อัตโนมัติ และบันทึกผลล่าสุดไว้ที่ `~/p2-backups/last-incident-scan.txt` (แสดงในหน้า admin)
   - **4) ฉุกเฉิน: ออกจากระบบทุกเครื่องอื่น** — ปุ่ม `🚪 ออกจากระบบทุกเครื่องอื่น`
     · ล้าง session ผู้ใช้ทุกคนยกเว้นเครื่องที่กด (ใช้เมื่อสงสัยบัญชีถูกเข้าถึง)
   - **ลบชุดสำรองเพื่อคืนพื้นที่** — ในตารางชุดสำรอง แต่ละแถวมีปุ่ม `🗑 ลบ`
     · กดแล้วมีข้อความเตือนยืนยัน (ระบุชื่อ/วันที่/ขนาด) → ตกลงจึงลบโฟลเดอร์ชุดนั้นออกจาก `~/p2-backups`
     · ใช้เมื่อพื้นที่เซิร์ฟเวอร์ใกล้เต็ม และไม่ต้องใช้ชุดสำรองเก่าแล้ว
   - **5) ย้อนกลับระบบ (Rollback)** — เลือกชุดสำรอง → เลือกโหมด (ทั้งหมด / เฉพาะข้อมูล / เฉพาะโค้ด) →
     ติ๊กยืนยัน → กด `↩ ย้อนกลับระบบตามที่เลือก`
     · ระบบสำรองสถานะปัจจุบันเป็น `pre-rollback` ก่อนเสมอ · ถ้าอยู่บน pm2 จะรีสตาร์ท backend ให้เองใน ~2 วินาที
     · ⚠️ อย่าติ๊ก "คืนค่า backend/.env เดิม" ถ้าเพิ่งเปลี่ยนรหัสฐานข้อมูล
5. ด้านล่างสุดมีรายงาน **deploy ล่าสุด**, **ผลการตรวจเหตุฉุกเฉินล่าสุด** และผลลัพธ์การทำงานล่าสุด (`#sec-output`) ให้ดูได้เลย

> ปุ่มทั้งหมดเรียก API `/api/maintenance/*` ที่ตรวจสิทธิ์ `admin` ซ้ำที่เซิร์ฟเวอร์
> และรันสคริปต์แบบ `spawn` โดยไม่ผ่าน shell — ไม่มีช่องโหว่ command injection

---

## 1. Backup (สำรองข้อมูล)

### 1.1 รันด้วยมือทันที

```bash
cd ~/domains/p2-smart.phrae2.go.th/app
bash scripts/backup.sh --label manual
```

ได้โฟลเดอร์ใหม่ที่ `~/p2-backups/YYYYMMDD-HHMMSS-manual/` ประกอบด้วย

| ไฟล์ | รายละเอียด |
|---|---|
| `db.sql.gz` | dump ฐานข้อมูลทั้งฐาน (`--single-transaction --routines --triggers --events`) |
| `uploads.tar.gz` | ไฟล์ผู้ใช้อัปโหลดทั้งหมด (`backend/public/uploads`) |
| `public_html.tar.gz` | ไฟล์เว็บที่ให้บริการอยู่ |
| `backend.env` | สำเนา `backend/.env` (สิทธิ์ 600) |
| `code-<sha>.tar.gz` | โค้ด commit ก่อนหน้า (ถ้ามี `.prev-deploy-sha`) |
| `meta.env` | วันที่, label, commit ปัจจุบัน/ก่อนหน้า, ชื่อฐานข้อมูล (ไม่เก็บรหัสผ่าน) |
| `SHA256SUMS` | hash ของไฟล์สำรองทุกไฟล์ |

ค่าเริ่มต้นเก็บย้อนหลัง 14 วัน (ลบชุดเก่าอัตโนมัติ) ปรับได้ด้วย `--keep-days` หรือ `P2_BACKUP_KEEP_DAYS` และไม่ให้ลบด้วย `--no-prune`

### 1.2 สำรองอัตโนมัติทุกครั้งที่ deploy

-Deploy workflow จะเขียน commit ปัจจุบันลง `~/p2-backups/.prev-deploy-sha` ก่อน `git pull`
- `scripts/deploy-remote.sh` จะเรียก `scripts/backup.sh --label pre-deploy` ก่อน `node db.js --init` และก่อน build/sync เสมอ
- ถ้า backup ล้มเหลว **deploy จะหยุดทันที** ไม่มีการแก้ฐานข้อมูลหรือไฟล์เว็บ

### 1.3 สำรองออกนอกเซิร์ฟเวอร์ (แนะนำมาก)

ตั้งคำสั่ง offsite ผ่าน env `P2_BACKUP_OFFSITE_CMD` (ตัวแปร `$P2_BACKUP_DIR` คือโฟลเดอร์ backup ล่าสุด) เช่น

```bash
export P2_BACKUP_OFFSITE_CMD='rclone copy "$P2_BACKUP_DIR" remote:p2-smart-backups/'
bash scripts/backup.sh --label manual
```

หรือใช้ cron รายวัน (เวลา 02:00) กับบัญชีผู้ใช้ hosting:

```cron
0 2 * * * cd $HOME/domains/p2-smart.phrae2.go.th/app && P2_BACKUP_OFFSITE_CMD='rclone copy "$P2_BACKUP_DIR" remote:p2-smart-backups/' bash scripts/backup.sh --label daily >> $HOME/p2-backups/backup.log 2>&1
```

> ต้องตั้ง `rclone config` หรือคำสั่งคัดลอกอื่นไว้ก่อน และควรเข้ารหัสปลายทางถ้าเป็นไฟล์ข้อมูลสำคัญ

---

## 2. Rollback (ย้อนกลับ)

### 2.1 ดูรายการ backup

```bash
cd ~/domains/p2-smart.phrae2.go.th/app
bash scripts/rollback.sh --list
```

### 2.2 ย้อนกลับทั้งหมด (ข้อมูล + uploads + public_html + โค้ด/build)

```bash
bash scripts/rollback.sh --snapshot 20261221-020000-pre-deploy --all
# หรือชุดล่าสุด
bash scripts/rollback.sh --latest --all
```

สคริปต์จะถามยืนยัน (พิมพ์ `yes`) และ **สำรองสถานะปัจจุบันก่อน** เป็น `pre-rollback` เสมอ (ยกเว้นใช้ `--skip-safety-backup`)

### 2.3 ย้อนเฉพาะข้อมูล หรือเฉพาะโค้ด

```bash
# ฐานข้อมูล + uploads + public_html
bash scripts/rollback.sh --snapshot <ชื่อ> --data-only

# โค้ด: git checkout commit เดิม → npm ci/build → sync public_html
bash scripts/rollback.sh --snapshot <ชื่อ> --code-only

# คืน backend/.env เดิมด้วย (ระวัง!! ถ้าเพิ่งเปลี่ยนรหัสฐานข้อมูล ห้ามใช้)
bash scripts/rollback.sh --snapshot <ชื่อ> --all --with-env
```

### 2.4 ข้อควรรู้

- `--all` จะใช้ `prev_commit` ใน `meta.env` (commit ก่อนหน้า) เป็น commit เป้าหมายของโค้ด
- หลัง rollback โค้ดบนเซิร์ฟเวอร์จะอยู่ที่ commit เก่าในเครื่อง แต่ **ถ้าต้องการถาวร** ให้ทำ `git revert <commit>` แล้ว push ขึ้น `main` (เพื่อไม่ให้ deploy รอบถัดไปดึงโค้ดใหม่อีก)
- ห้าม rollback ข้าม schema ที่ไม่เข้ากันโดยไม่มี backup — `db.js --init` มี migration แบบทางเดียว แต่ backup ก่อน deploy ช่วยให้คืนทั้งชุดได้
- กรณีถูกเจาะ/implant: ให้ rotate รหัสทั้งหมดก่อน แล้วค่อย restore จาก backup **ก่อนเกิดเหตุ** และตรวจ `users`, `sessions`, `settings`, ไฟล์ใน uploads เพิ่มเติม

---

## 3. Security Check (ตรวจไฟล์และ headers)

### 3.1 รันบนเซิร์ฟเวอร์

```bash
cd ~/domains/p2-smart.phrae2.go.th/app
bash scripts/security-check.sh --url https://p2-smart.phrae2.go.th
```

จะตรวจ:
1. `git status` ต้องสะอาด และ `HEAD` ตรงกับ `origin/main`
2. `backend/.env` ต้องสิทธิ์ 600
3. `public_html` ตรงกับ manifest SHA256 (`~/p2-backups/deploy-manifest.sha256`) และไม่มีไฟล์แปลกปลอม/ไฟล์รายงาน/debug
4. `index.html` ไม่มี `<script src="http...">`, `<base>`, meta refresh
5. `.htaccess` มี CSP block ของระบบ และไม่มี redirect/rewrite ไปเว็บนอก
6. `uploads` ไม่มีไฟล์ `.php/.html/.svg/.js/.htaccess`
7. แจ้งเตือน `crontab` และ `~/.ssh/authorized_keys`
8. ถ้าใส่ `--url` จะตรวจ response headers จริง (CSP, nosniff, X-Frame-Options, Referrer-Policy)

- Deploy script รัน `security-check.sh --url http://127.0.0.1:3000` หลัง deploy ทุกครั้ง แล้วเก็บผลไว้ที่ `~/p2-backups/last-security-check.txt` และต่อท้ายใน `~/p2-backups/deploy-report.txt` (แสดงในหน้าผู้ดูแลระบบ) — ถ้าพบคำเตือนจะไม่หยุด deploy แต่ให้ admin เข้าไปตรวจในแท็บ "🛡️ ความปลอดภัย & สำรองข้อมูล"

---

## 4. Security Headers / CSP ที่ระบบใช้

- `Content-Security-Policy` เข้มงวด: `script-src 'self'` (ห้าม inline script / eval), `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`
- มีทั้ง **HTTP header** (Express + Apache `.htaccess`) และ **meta CSP** ใน `frontend/index.html` + `frontend/sign-editor.html`
  (เพราะ nginx เสิร์ฟไฟล์ static เองโดยไม่อ่าน `.htaccess` — ถ้าไม่มี meta หน้าเว็บจะไม่โดน CSP)
- หลัง deploy ระบบจะ `chmod 600 backend/.env` อัตโนมัติ และ workflow จะ `git reset --hard FETCH_HEAD` ให้ตรง `origin/main`
- อนุญาตเฉพาะที่ระบบใช้จริง: Google Fonts, แผนที่ OSM tiles (`*.tile.openstreetmap.org`), OSRM routing (`router.project-osrm.org`), `data:`/`blob:` สำหรับรูป/PDF/worker
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (ปิดกล้อง/ไมค์ แต่เปิด GPS ให้เว็บตัวเอง)
- `Strict-Transport-Security` เมื่อเข้าเว็บผ่าน HTTPS
- Same-Origin Guard: คำขอ `POST/PUT/PATCH/DELETE` ที่มี Origin/Referer ต่างเว็บ → 403
- Login Rate Limit: ผิดติดกัน 8 ครั้งต่อ IP+ชื่อผู้ใช้ ใน 10 นาที → 429 + `Retry-After` (ปรับได้ด้วย `P2_LOGIN_MAX_FAILS`, `P2_LOGIN_WINDOW_MS`)
- Register Rate Limit: 30 ครั้ง / 15 นาที ต่อ IP (ปรับด้วย `P2_REGISTER_MAX`)
- Login สำเร็จล้างจำนวนครั้งที่ผิด และ cookie `sid` ใช้ `HttpOnly`, `SameSite=Lax`, `Secure` บน HTTPS
- เปลี่ยนรหัสผ่าน → ล้าง session เครื่องอื่นทั้งหมด
- `/uploads`: ไฟล์ `.html/.htm/.svg/.js/.php` ถูกส่งเป็น `application/octet-stream` + `Content-Disposition: attachment` + `nosniff`; PDF/TXT เปิด inline ได้

> ถ้าแก้รหัสผ่าน admin ใหม่แล้ว ให้ล้าง session เก่าทั้งหมดด้วย:
> `DELETE FROM sessions;` ใน MariaDB (ผู้ใช้ทุกคนจะต้องล็อกอินใหม่)

---

## 5. ตรวจเหตุฉุกเฉิน (Incident Scan)

ใช้เมื่อสงสัยว่ามีสคริปต์แปลกปลอม/ผู้โจมตีฝังโค้ดไว้ — ตรวจแบบอ่านอย่างเดียว ไม่แก้ไฟล์

```bash
cd ~/domains/p2-smart.phrae2.go.th/app
bash scripts/incident-scan.sh
# ข้ามส่วนใดส่วนหนึ่งได้
bash scripts/incident-scan.sh --skip-db --skip-runtime
```

ตรวจ:
1. **โค้ด/ไฟล์** — `git status` สะอาดและ `HEAD = origin/main`, `backend/.env` ไม่มี `NODE_OPTIONS`/`LD_PRELOAD`,
   `public_html` ไม่มี php/cgi/sh/ไฟล์เกินรากเว็บ, `uploads` ไม่มี html/svg/js/php, `scripts/` มีเฉพาะสคริปต์ที่รู้จัก
2. **โปรเซส/เครือข่าย** — `pm2` ต้องมีเฉพาะ `ph2-api` และชี้ไป `backend/server.js`, process ต้องสงสัย (`/tmp`, `curl|sh`, `node -e`, ฯลฯ),
   พอร์ตที่ Node เปิด, การเชื่อมต่อออก, environment ของ process Node
3. **ความคงอยู่** — `crontab`, ไฟล์ startup ของ shell (`~/.bashrc`, `~/.profile`, ...), `~/.ssh/authorized_keys`, `~/.ssh/rc`, `~/.pm2/dump.pm2`
4. **ฐานข้อมูล** — บัญชี admin ทั้งหมด (แจ้งเตือนถ้ามี admin ที่สร้างภายใน 7 วัน), จำนวน session, trigger/event แปลกปลอม
5. ถ้าพบสิ่งที่ผิดปกติ → `exit 1` และหน้า admin จะส่ง **Telegram** แจ้ง admin อัตโนมัติ (ปิดได้ด้วย `TELEGRAM_DISABLED=1` เช่นเดียวกับระบบอื่น)

> ⚠️ ถ้าสงสัยว่าเครื่องถูกยึดระดับ root: `incident-scan.sh` เป็นเพียงการตรวจเบื้องต้น ให้ผู้ดูแลเซิร์ฟเวอร์สแกนเพิ่ม (`rkhunter`, `clamav`/`maldet`) และพิจารณาสร้างเซิร์ฟเวอร์ใหม่ + deploy จากโค้ดสะอาด
> ⚠️ อย่า rollback ไปชุดสำรองที่สร้างหลังถูกเจาะ เพราะ `public_html.tar.gz`/`code-*.tar.gz` อาจมีไฟล์แปลกปลอมติดมาด้วย

---

## 6. ป้องกันการแก้สคริปต์โดยไม่ใช่ admin (GitHub)

- `.github/CODEOWNERS` — `* @Joey2343 @dan2k` (ตามเดิม) และระบุเส้นทางสำคัญ `scripts/`, `backend/`, `frontend/`, `.github/`, `docker/`, `docker-compose.yml` เป็น `@Joey2343 @dan2k`
- ต้องไปเปิดใน GitHub (ทำครั้งเดียว — ไฟล์ใน repo อย่างเดียวไม่บังคับใช้):
  1. **Settings → Rules → Rulesets** (หรือ Branch protection ของ `main`) → เปิด **Require a pull request before merging** และ **Require review from Code Owners** → ห้ามคนที่ไม่ใช่ admin อยู่ใน bypass list
  2. **Settings → Environments → `production`** → เพิ่ม **Required reviewers = admin** (workflow ใช้ `environment: production` แล้ว) → ทุกครั้งที่ deploy จะหยุดรอ admin กด Approve ก่อน
  3. เปิด 2FA ของบัญชี GitHub และจำกัดสิทธิ์คนที่เข้าถึง repo/Secrets

---

## 7. กรณีฉุกเฉิน (ถูกแก้สคริปต์/ลิงก์เด้งออกเว็บ)

1. หยุด auto deploy ชั่วคราว (หรือจำกัดสิทธิ์ push `main`)
2. เก็บหลักฐาน: `bash scripts/backup.sh --label incident-forensics` (ก่อนลบอะไร)
3. ตรวจ `bash scripts/incident-scan.sh` และ `bash scripts/security-check.sh --url https://p2-smart.phrae2.go.th`
4. ตรวจ `git -C app status`, `git log -5`, `pm2 list`, `crontab -l`, `~/.ssh/authorized_keys`, `public_html/.htaccess`
5. หมุนรหัส: admin, DB, DirectAdmin, SSH key, GitHub Secrets, Telegram token แล้วล้าง session (`DELETE FROM sessions;`)
6. ลบไฟล์รายงาน/debug ใน `public_html` (`p2*.txt`) — เก็บสำเนาไว้เป็นหลักฐานนอกเว็บรากก่อน
7. กู้ระบบจากโค้ดสะอาด (deploy ใหม่จาก GitHub) หรือ backup **ก่อนเกิดเหตุ** (`bash scripts/rollback.sh --snapshot <ก่อนเกิดเหตุ> --all`) — อย่าใช้ backup หลังถูกเจาะ
8. ตรวจ `incident-scan.sh` + `security-check.sh` + ทดสอบ login/หน้าแรก/ไฟล์แนบ/พิมพ์เอกสาร
9. ตั้ง CODEOWNERS/Ruleset + Environment required reviewer + 2FA + จำกัดสิทธิ์ Actions Secret

---

## 8. ตัวแปรแวดล้อมที่ปรับได้ (ไม่ต้องแก้โค้ด)

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `P2_BACKUP_ROOT` | `$HOME/p2-backups` | ที่เก็บ backup |
| `P2_BACKUP_KEEP_DAYS` | `14` | จำนวนวันเก็บ backup |
| `P2_PREV_COMMIT` | จาก `.prev-deploy-sha` | commit เดิมสำหรับ `code-<sha>.tar.gz` |
| `P2_BACKUP_OFFSITE_CMD` | ว่าง | คำสั่งคัดลอก backup ออกนอกเซิร์ฟเวอร์ |
| `P2_COOKIE_SECURE` | auto | `1` บังคับ Secure, `0` ปิด |
| `P2_LOGIN_MAX_FAILS` | `8` | จำนวนครั้งที่ล็อกอินผิดก่อน 429 |
| `P2_LOGIN_WINDOW_MS` | `600000` | ช่วงเวลาล็อกอิน (มิลลิวินาที) |
| `P2_REGISTER_MAX` | `30` | จำนวนสมัครสูงสุดต่อ IP ใน 15 นาที |
| `P2_ALLOWED_ORIGINS` | `https://p2-smart.phrae2.go.th` (built-in) | รายการ origin เพิ่มเติม (คั่นด้วย `,`) |
| `P2_HSTS_DISABLED` | ว่าง | `1` = ไม่ส่ง HSTS |
