set -e
APP_DIR="${1:?ต้องส่ง APP_DIR เป็นพารามิเตอร์ตัวแรก}"
WEB_DIR="${2:?ต้องส่ง WEB_DIR เป็นพารามิเตอร์ตัวที่สอง}"
cd "$APP_DIR"
# รายงาน deploy เก็บนอก public_html (เดิมเขียนในเว็บรากทำให้เปิดอ่านได้จากอินเทอร์เน็ต)
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT" 2>/dev/null || true
REPORT="${P2_DEPLOY_REPORT:-$BACKUP_ROOT/deploy-report.txt}"
: > "$REPORT" 2>/dev/null || true
say() { echo "$*"; echo "$*" >> "$REPORT" 2>/dev/null || true; }

echo "===== deploy start $(date) ====="

echo ">>> 2. ติดตั้ง Backend"
cd backend
npm ci --omit=dev

echo ">>> 2.5 ตรวจ backend/.env (ไม่อยู่ใน git — หายไปพร้อมโฟลเดอร์)"
ENV_FILE="$PWD/.env"
if [ ! -f "$ENV_FILE" ] && [ -n "$DB_URL_B64" ]; then
  DB_URL_DEC=$(printf '%s' "$DB_URL_B64" | base64 -d)
  printf 'PORT=3000\nDATABASE_URL=%s\nDB_CONNECTION_LIMIT=10\n' "$DB_URL_DEC" > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  unset DB_URL_DEC
  echo "    ✅ สร้าง .env จาก GitHub Secret PROD_DATABASE_URL"
  echo "backend/.env: สร้างจาก GitHub Secret PROD_DATABASE_URL" >> "$REPORT"
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "    ไม่พบ .env — ลองคืนจาก backup ล่าสุดก่อน (ไม่ค้นรหัสผ่านจากเว็บอื่นในโฮสต์)"
  if [ -f "$BACKUP_ROOT/latest/backend.env" ]; then
    cp "$BACKUP_ROOT/latest/backend.env" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    echo "    ✅ คืน backend/.env จาก backup ล่าสุด"
    echo "backend/.env: คืนจาก backup ล่าสุด" >> "$REPORT"
  else
    echo "    ❌ ไม่พบ .env และไม่มี backup — ตั้ง GitHub Secret PROD_DATABASE_URL หรือวาง backend/.env (สิทธิ์ 600) ก่อน deploy" >&2
    echo "backend/.env: หาย และไม่มี backup/secret → ยกเลิก deploy" >> "$REPORT"
    exit 1
  fi
else
  echo "    พบ .env อยู่แล้ว"
fi
# บังคับสิทธิ์ .env ให้คนอื่นอ่านไม่ได้เสมอ (แม้ไฟล์เดิมจะถูกสร้างไว้ด้วยสิทธิ์ 644)
if [ -f "$ENV_FILE" ]; then
  chmod 600 "$ENV_FILE" 2>/dev/null || true
fi

echo ">>> 2.8 สำรองข้อมูลก่อน deploy (ฐานข้อมูล + uploads + public_html + .env)"
if [ ! -f "$APP_DIR/scripts/backup.sh" ]; then
  echo "    ❌ ไม่พบ scripts/backup.sh — ยกเลิก deploy เพื่อความปลอดภัย" >&2
  exit 1
fi
PREV_COMMIT=""
if [ -f "$BACKUP_ROOT/.prev-deploy-sha" ]; then
  PREV_COMMIT="$(tr -d '\r\n' < "$BACKUP_ROOT/.prev-deploy-sha")"
fi
if ! P2_APP_DIR="$APP_DIR" P2_WEB_DIR="$WEB_DIR" P2_BACKUP_ROOT="$BACKUP_ROOT" \
     P2_PREV_COMMIT="$PREV_COMMIT" bash "$APP_DIR/scripts/backup.sh" --label pre-deploy; then
  echo "    ❌ สำรองข้อมูลก่อน deploy ไม่สำเร็จ — ยกเลิก deploy" >&2
  echo "backup: FAILED" >> "$REPORT"
  exit 1
fi
say "backup: OK (pre-deploy)"

echo ">>> 3. สร้าง/ปรับ schema + seed ข้อมูลตั้งต้น"
# server.js ก็เรียก bootstrap() ตอนบูต แต่เรียกตรง ๆ ตรงนี้
# เพื่อให้เห็น error ก่อน reload และไม่เสี่ยงทำให้ process ตายวน
node db.js --init

echo ">>> 3.5 คืนไฟล์ใน public/uploads ที่หายไป (ไฟล์เก่าที่ยังถูกอ้างถึงในฐานข้อมูล)"
# ⚠️ backend/public/uploads/ ไม่อยู่ใน git — ตอนกู้ระบบ 21 ต.ค. โฟลเดอร์ถูกล้างจนไฟล์เก่าหาย
#    แต่ approval_data ของเอกสารเก่ายังอ้าง path เดิม (เช่น staff/<เลขบัตร>_signature.jpg)
#    → เก็บสำเนาไฟล์ที่ต้องคืนไว้ใน git ที่ backend/assets/recovered-uploads/
#    ⚠️ คัดลอกเฉพาะเมื่อปลายทาง "ยังไม่มีไฟล์" เท่านั้น — ห้ามทับลายเซ็น/ไฟล์ปัจจุบันของผู้ใช้
RECOVERED="$APP_DIR/backend/assets/recovered-uploads"
if [ -d "$RECOVERED" ]; then
  find "$RECOVERED" -type f | while IFS= read -r f; do
    rel="${f#$RECOVERED/}"
    target="$APP_DIR/backend/public/uploads/$rel"
    if [ ! -f "$target" ]; then
      mkdir -p "$(dirname "$target")"
      cp "$f" "$target"
      echo "    คืนไฟล์: $rel"
    fi
  done
fi

echo ">>> 4. นำเข้าข้อมูลโรงเรียนจริงจาก Definition.csv"
# ใส่ --if-seed ไว้เพื่อกันไว้
#   ขั้นตอนนี้ "ล้างตาราง schools ทั้งตาราง" แล้วนำเข้าใหม่
#   ถ้ามีข้อมูลจริงอยู่แล้ว (คนละ seed) จะข้ามให้ ไม่ทับข้อมูลที่แอดมินแก้ไว้
#   เช่น รูปภาพโรงเรียน ข้อมูลภัยพิบัติ หมายเหตุ และกลุ่มงาน
node scripts/import_schools.js --if-seed

echo ">>> 5. ตั้งรหัสโรงเรียนตามทะเบียนจริง (8 หลัก 5402xxxx)"
# รหัสไม่ได้เรียงเอง แต่อ่านจาก pikud/school_codes.csv ทะเบียนที่ได้รับมา
# ตัวเลขจึงเว้นตรงที่ทะเบียนไม่มี (ไม่มี 54020004 / 54020009 / 54020016)
# ถ้าทะเบียนเปลี่ยน ให้แก้ CSV แล้วรันสคริปต์นี้ซ้ำ ห้ามแก้ฐานตรง ๆ
#
# ปลอดภัยเมื่อรันซ้ำ
#   - ถ้ารหัสตรงทะเบียนแล้ว จะข้ามไปเงียบ ๆ
#   - จับคู่โรงเรียนด้วยชื่อ (ไม่ใช่รหัสเดิม) จับไม่ครบจะหยุดทันที ไม่เดา
#   - เป็น UPDATE เฉพาะคอลัมน์ code ไม่ลบตาราง
node scripts/migrate_school_codes.js --apply

echo ">>> 5.4 Build Frontend"
# ⚠️ ต้อง build "ก่อน" reload process (ขั้น 6)
#    ตอน clone โปรเจกต์ใหม่ frontend/dist ยังไม่มี → server.js ตั้งค่า
#    FRONTEND_EXISTS = false ตั้งแต่ตอนบูต และไม่รู้จัก dist ที่เพิ่งสร้างทีหลัง
#    → คำขอที่ไม่ใช่ /api/ (เช่น /uploads/none.jpg) จะได้ 503 "ยังไม่ได้ build หน้าเว็บ"
#    แทนที่จะเป็น SPA fallback ปกติ (เจอจริงรอบกู้ระบบ 22 ต.ค.)
cd ../frontend
npm ci
npm run build
# สร้าง manifest SHA256 ของ build ไว้ตรวจไฟล์จริงบนเว็บ (security-check.sh)
( find dist -type f -print0 | sort -z | xargs -0 sha256sum ) > "$BACKUP_ROOT/deploy-manifest.sha256.tmp"
mv "$BACKUP_ROOT/deploy-manifest.sha256.tmp" "$BACKUP_ROOT/deploy-manifest.sha256"
chmod 600 "$BACKUP_ROOT/deploy-manifest.sha256" 2>/dev/null || true
# กลับมาที่ backend เพื่อให้ขั้น 5.5 รัน `node server.js` ในโฟลเดอร์ที่ถูก
# (dotenv อ่าน backend/.env จาก cwd)
cd ../backend

echo ">>> 5.5 ทดสอบให้แอปใหม่บูตบนพอร์ตสำรองก่อนสลับ"
# ⚠️ ถ้า process เดิมยังทำงานอยู่แล้วเราสั่ง reload ทันที
#    แต่แอปใหม่บูตไม่ขึ้น (เช่น .env ผิด/ต่อฐานข้อมูลไม่ได้)
#    เว็บจะล่มทั้งระบบ — จึงทดสอบบนพอร์ต 3100 ก่อนเสมอ
BOOT_LOG="$APP_DIR/backend/.boot-test.log"
PORT=3100 node server.js > "$BOOT_LOG" 2>&1 &
BOOT_PID=$!
CODE=000
for i in $(seq 1 20); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://127.0.0.1:3100/api/office || echo 000)
  if [ "$CODE" = "200" ]; then break; fi
  sleep 1
done
kill $BOOT_PID 2>/dev/null || true
wait $BOOT_PID 2>/dev/null || true
if [ "$CODE" != "200" ]; then
  echo "    ❌ แอปใหม่บูตไม่ขึ้น (HTTP $CODE) — หยุดก่อน ไม่แตะ process เดิม"
  tail -n 40 "$BOOT_LOG" || true
  echo "boot_test: FAILED (HTTP $CODE)" >> "$REPORT"
  rm -f "$BOOT_LOG"
  exit 1
fi
echo "    ✅ บูตผ่าน (HTTP 200)"
rm -f "$BOOT_LOG"

echo ">>> 6. โหลดโค้ดใหม่เข้า process"
# ⚠️ ถ้า pm2 ไม่รู้จัก process นี้อยู่แล้ว `pm2 reload` จะล้มเหลว
#    (เช่น เซิร์ฟเวอร์รีบูตแล้วยังไม่มีการ resurrect — ไม่เคย pm2 save ไว้)
#    อาการที่เห็นจากภายนอก: หน้า static ยังเปิดได้ (Apache/nginx เสิร์ฟเอง)
#    แต่ทุกคำขอ /api/* ได้ 503 → "ล็อกอินขึ้น เกิดข้อผิดพลาดในการประมวลผล [HTTP 503]"
#    (เจอจริง 25 ต.ค. 2569) จึงต้องมีทางเริ่มใหม่ให้เสมอ
if pm2 describe ph2-api > /dev/null 2>&1; then
  pm2 reload ph2-api --update-env
else
  echo "    ⚠️ ไม่พบ process ph2-api ใน pm2 — เริ่มใหม่จาก backend/server.js"
  echo "    --- pm2 list ---"
  pm2 list || true
  echo "    --- error log 20 บรรทัดสุดท้าย (ถ้ามี) ---"
  tail -n 20 "$HOME/.pm2/logs/ph2-api-error.log" 2>/dev/null || echo "    (ไม่มีไฟล์ log)"
  pm2 start server.js --name ph2-api --update-env
fi
# จำรายการ process ไว้ เพราะถ้าไม่ save ไว้ หลังรีบูต pm2 จะไม่รู้จักแอปนี้
# (ไม่ใส่ `pm2 startup` เองเพราะต้องใช้สิทธิ์ root — ผู้ให้บริการโฮสต์มักตั้ง hook ไว้แล้ว)
pm2 save || true

echo ">>> 8. ซิงค์ไฟล์ Build ไปที่ Web Root (public_html)"
# ซิงค์ให้ตรงกับ build ปัจจุบันแบบเป๊ะ ๆ (ลบไฟล์เก่า/ไฟล์แปลกปลอมออก)
# ยกเว้น .htaccess และ .well-known (SSL/ACME ของ DirectAdmin)
cd "$APP_DIR/frontend"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude='.htaccess' --exclude='.well-known/' dist/ "$WEB_DIR/"
  echo "    ซิงค์ด้วย rsync แล้ว"
else
  mkdir -p "$WEB_DIR"
  cp -r dist/. "$WEB_DIR/"
  P2_DIST_DIR="$APP_DIR/frontend/dist" P2_WEB_DIR="$WEB_DIR" node <<'NODE'
const fs = require('fs');
const path = require('path');
const dist = process.env.P2_DIST_DIR;
const web = process.env.P2_WEB_DIR;
const keepTop = new Set(['.htaccess', '.well-known']);
function prune(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    const full = path.join(dir, e.name);
    const target = path.join(dist, r);
    if (!rel && keepTop.has(e.name)) continue;
    if (e.isDirectory()) {
      prune(full, r);
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        try { fs.rmdirSync(full); } catch (err) { /* not empty */ }
      }
    } else if (!fs.existsSync(target)) {
      fs.unlinkSync(full);
    }
  }
}
prune(web, '');
NODE
  echo "    ซิงค์ด้วย node prune แล้ว"
fi

echo ">>> 8.1 ตั้งค่า Cache-Control ที่ web root (.htaccess)"
# ⚠️ production เสิร์ฟไฟล์ด้วย Apache (public_html) ไม่ใช่ Express
#    ค่าที่ server.js ตั้งไว้จึงไม่มีผลกับไฟล์ที่ Apache ส่งเอง
#
#    ปัญหาที่เคยเจอ: index.html ไม่มี Cache-Control → เบราว์เซอร์เดาเอง
#    (heuristic caching) แล้วใช้ index เก่าหลัง deploy ผู้ใช้เห็นหน้าเดิม
#    จนกว่าจะกด Ctrl+F5
#
#    วิธีแก้: จัดการบล็อกของเราเองใน .htaccess แบบ "ลบของเก่าแล้วใส่ใหม่"
#      - ไม่แตะ directive อื่นของ DirectAdmin (ลบเฉพาะระหว่าง marker)
#      - ทำซ้ำได้ (idempotent) ไม่ต่อซ้ำทุกครั้งที่ deploy
#      - ถ้าจะเลิกใช้ ให้ลบบล็อกในไฟล์นี้ แล้ว deploy อีกครั้ง = ถูกถอดออก
#
#    ห่อด้วย IfModule mod_headers.c — ถ้าเซิร์ฟเวอร์ไม่ได้เปิดโมดูลนี้
#    Apache จะข้ามไป ไม่ทำให้ทั้งเว็บเป็น 500
HTC="$WEB_DIR/.htaccess"
HTC_TMP="$WEB_DIR/.htaccess.p2tmp"
HTC_BAK="$WEB_DIR/.htaccess.p2bak"
# เก็บของเดิมไว้ เผื่อ directive ที่เพิ่มไปทำให้ Apache ตอบ 500
if [ -f "$HTC" ]; then
  cp -p "$HTC" "$HTC_BAK" || cp "$HTC" "$HTC_BAK" || true
fi
if [ -f "$HTC" ] \
   && grep -q '^# >>> P2-SMART cache headers >>>$' "$HTC" \
   && grep -q '^# <<< P2-SMART cache headers <<<$' "$HTC"; then
  # มีบล็อกเดิมครบทั้งหัวและท้าย → ตัดออกก่อน แล้วค่อยใส่ใหม่
  awk '/^# >>> P2-SMART cache headers >>>$/{skip=1}
       !skip{print}
       /^# <<< P2-SMART cache headers <<<$/{skip=0}' "$HTC" > "$HTC_TMP"
elif [ -f "$HTC" ]; then
  # ไม่มีบล็อกของเรา (หรือ marker ไม่ครบ) → คัดลอกไว้ทั้งไฟล์ ห้ามตัดทิ้ง
  cat "$HTC" > "$HTC_TMP"
else
  : > "$HTC_TMP"
fi
cat >> "$HTC_TMP" <<'HTACCESS'

# >>> P2-SMART cache headers >>>
# >>> P2-SMART security headers >>>
# ความปลอดภัย: จำกัดสคริปต์/สไตล์/การเชื่อมต่อ และกันถูกฝังใน iframe
# (ต้องตรงกับ backend/lib/security.js — ค่า geolocation เปิดไว้เพราะระบบลงเวลาต้องใช้ GPS)
<IfModule mod_headers.c>
  Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org; connect-src 'self' https://router.project-osrm.org https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self' blob:; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  Header always set X-Content-Type-Options "nosniff"
  Header always set X-Frame-Options "DENY"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  Header always set Permissions-Policy "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)"
  Header always set Cross-Origin-Opener-Policy "same-origin"
  Header always set Strict-Transport-Security "max-age=31536000"
</IfModule>
# <<< P2-SMART security headers <<<
# index.html ต้องตรวจสอบกับเซิร์ฟเวอร์ทุกครั้ง (ชื่อไฟล์คงที่ แต่เนื้อหาเปลี่ยนทุก deploy)
# ไฟล์ใน /assets/ มี hash ในชื่อแล้ว จึงแคชได้ยาวและไม่ต้องตรวจซ้ำ
<IfModule mod_headers.c>
  <FilesMatch "^index\.html$">
    Header set Cache-Control "no-cache, no-store, must-revalidate"
  </FilesMatch>
  <FilesMatch "-[A-Za-z0-9_-]{8}\.(js|css|woff2?|png|jpe?g|gif|svg|webp|ico)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </FilesMatch>
</IfModule>
# <<< P2-SMART cache headers <<<
HTACCESS
# เขียนทับเนื้อหาเดิมในไฟล์เดิม (คงเจ้าของ/สิทธิ์ของ .htaccess ไว้)
cat "$HTC_TMP" > "$HTC"
rm -f "$HTC_TMP"
echo "    อัปเดต Cache-Control ใน .htaccess แล้ว"

echo ">>> 8.2 ตรวจว่าเว็บยังเปิดได้หลังแก้ .htaccess"
# ⚠️ ถ้า Apache ตั้ง AllowOverride ไม่ให้ใช้ Header ใน .htaccess
#    ทั้งเว็บจะกลายเป็น 500 — ต้องคืนไฟล์เดิมทันที ไม่ปล่อยให้เว็บล่ม
SITE_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
  -H "Host: p2-smart.phrae2.go.th" http://127.0.0.1/ || echo 000)
if [ "$SITE_CODE" = "500" ]; then
  echo "!! Apache ตอบ 500 หลังแก้ .htaccess → คืนไฟล์เดิม"
  if [ -f "$HTC_BAK" ]; then
    cp -p "$HTC_BAK" "$HTC" || cp "$HTC_BAK" "$HTC"
  else
    rm -f "$HTC"
  fi
  echo "   คืน .htaccess เดิมแล้ว (เว็บใช้งานได้ตามเดิม แต่ยังไม่มี Cache-Control)"
  exit 1
fi
echo "    Apache ตอบ HTTP $SITE_CODE"
rm -f "$HTC_BAK"

echo ">>> 9. ตรวจว่าเซิร์ฟเวอร์ตอบกลับ"
# ⚠️ เดิมเช็คแค่ /api/office ซึ่งเป็น endpoint สาธารณะ ไม่แตะตาราง sessions
#    ถ้า deploy ทำให้ "ล็อกอิน" พัง แต่ /api/office ยังตอบได้
#    → ขั้นนี้ผ่าน → รายงานว่าสำเร็จ ทั้งที่ผู้ใช้ล็อกอินไม่ได้
#
#    ① /api/office          = 200 → route + ฐานข้อมูล + schema พร้อม
#    ② POST /api/auth/login = 401 → เส้นทางล็อกอินยังไม่พัง
#       (ยิงด้วยชื่อผู้ใช้ปลอมโดยตั้งใจ → ได้ 401 ตามปกติ
#        คือ route ทำงาน ไม่ใช่ 500 และไม่ได้สร้าง session เก็บไว้)
for i in $(seq 1 10); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 http://127.0.0.1:3000/api/office || echo 000)
  if [ "$CODE" = "200" ]; then
    echo "    ตอบกลับแล้ว (รอบที่ $i)"
    break
  fi
  echo "    รอให้บูต... ($i/10 · HTTP $CODE)"
  sleep 3
  if [ "$i" = "10" ]; then
    echo "!! เซิร์ฟเวอร์ไม่ตอบกลับหลัง 30 วินาที"
    pm2 logs ph2-api --lines 40 --nostream
    exit 1
  fi
done

echo ">>> 9.1 ตรวจเส้นทางล็อกอินด้วย"
LOGIN_CODE=$(curl -s -o /tmp/login-check.out -w "%{http_code}" --max-time 15 -X POST http://127.0.0.1:3000/api/auth/login -H "Content-Type: application/json" -d '{"username":"__healthcheck__","password":"__healthcheck__"}' || echo 000)
if [ "$LOGIN_CODE" = "401" ]; then
  echo "    เส้นทางล็อกอินปกติ (401 ตามที่ควรเป็น)"
else
  echo "!! เส้นทางล็อกอินตอบ HTTP $LOGIN_CODE (ควรเป็น 401)"
  echo "   เนื้อหาที่ได้:"
  head -c 500 /tmp/login-check.out || true
  echo ""
  pm2 logs ph2-api --lines 40 --nostream
  exit 1
fi

echo ">>> 9.2 ลบไฟล์วินิจฉัยชั่วคราวที่หลงเหลือใน web root"
# ไฟล์เหล่านี้ถูกสร้างตอนกู้ระบบ (21–22 ต.ค.) เพื่ออ่านสถานะเซิร์ฟเวอร์ทางเว็บ
# ⚠️ เปิดอ่านได้จากอินเทอร์เน็ต — p2discover.txt มีรายการไฟล์/สิทธิ์ในโฮม,
#    p2deploy-log.txt มีพาธและชื่อฐานข้อมูล จึงต้องลบทิ้งเมื่อกู้เสร็จ
for f in p2diag.txt p2discover.txt p2deploy-log.txt p2deploy-report.txt p2backup-report.txt; do
  if [ -f "$WEB_DIR/$f" ]; then
    rm -f "$WEB_DIR/$f" && echo "    ลบ $f แล้ว"
  fi
done
echo ">>> 9.4 ตรวจความปลอดภัย/ความถูกต้องของไฟล์หลัง deploy"
# ตรวจและ 기록ผลไว้ในรายงาน (และ last-security-check.txt) แต่ไม่หยุด deploy
# เพื่อไม่ให้ระบบใหม่ที่ deploy สำเร็จแล้วถูกทิ้งค้างเพราะคำเตือนของ script ตรวจสอบ
if [ -f "$APP_DIR/scripts/security-check.sh" ]; then
  CHECK_LOG="$BACKUP_ROOT/last-security-check.txt"
  if P2_APP_DIR="$APP_DIR" P2_WEB_DIR="$WEB_DIR" P2_BACKUP_ROOT="$BACKUP_ROOT" \
       bash "$APP_DIR/scripts/security-check.sh" --url http://127.0.0.1:3000 > "$CHECK_LOG" 2>&1; then
    echo "security_check: OK" >> "$REPORT"
    echo "    ✅ security-check ผ่าน"
  else
    echo "    ⚠ security-check พบสิ่งที่ควรตรวจสอบ — deploy ยังทำงานต่อ (ดูรายละเอียดในรายงาน)"
    echo "security_check: WARNINGS (ตรวจดูในหน้า admin → ความปลอดภัย & สำรองข้อมูล)" >> "$REPORT"
    tail -n 25 "$CHECK_LOG" | sed 's/^/    /' || true
  fi
  chmod 600 "$CHECK_LOG" 2>/dev/null || true
else
  echo "    ⚠ ไม่พบ scripts/security-check.sh — ข้ามการตรวจ"
fi

echo ">>> 9.5 สรุปสถานะหลัง deploy"
{
  echo "date: $(date)"
  echo "app_dir: $APP_DIR"
  echo "env_exists: $([ -f "$APP_DIR/backend/.env" ] && echo yes || echo no)"
  echo "uploads_files: $(find "$APP_DIR/backend/public/uploads" -type f 2>/dev/null | wc -l)"
  echo "frontend_dist: $([ -f "$APP_DIR/frontend/dist/index.html" ] && echo yes || echo no)"
  echo "manifest: $([ -f "$BACKUP_ROOT/deploy-manifest.sha256" ] && echo yes || echo no)"
  echo "== uploads probe (ผ่าน Node) =="
  for u in /api/office /uploads/staff/none.jpg; do
    echo -n "$u => "
    curl -s -o /dev/null -w '%{http_code} %{content_type}\n' --max-time 10 "http://127.0.0.1:3000$u" 2>&1 || echo "(curl failed)"
  done
  echo "== นับไฟล์ใน public_html =="
  ls "$WEB_DIR" | head -20
} > "$REPORT" 2>&1 || true
if [ -f "$BACKUP_ROOT/last-security-check.txt" ]; then
  {
    echo ""
    echo "== security-check (ท้ายสุด) =="
    tail -n 60 "$BACKUP_ROOT/last-security-check.txt"
  } >> "$REPORT" 2>/dev/null || true
fi
chmod 600 "$REPORT" 2>/dev/null || true
echo "    เขียนสรุปที่ $REPORT"

echo ">>> Deploy สำเร็จ!"