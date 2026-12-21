#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# P2-SMART — ย้อนกลับระบบ (Rollback)
#
# รองรับ:
#   --list                 แสดงรายการ backup ที่มี
#   --snapshot <ชื่อ>      เลือกชุดสำรอง (ชื่อโฟลเดอร์ใน $HOME/p2-backups)
#   --latest               ใช้ชุดสำรองล่าสุด
#   --all (ค่าเริ่มต้น)    คืนทั้งฐานข้อมูล + uploads + public_html + build โค้ด
#   --data-only            คืนเฉพาะฐานข้อมูล + uploads + public_html
#   --code-only            คืนเฉพาะโค้ด แล้ว build + sync ขึ้น public_html
#   --with-env             คืน backend/.env จาก backup ด้วย (ระวัง: อาจทับรหัสผ่านใหม่)
#   --skip-safety-backup   ไม่สำรองสถานะปัจจุบันก่อน rollback
#   --no-restart           ไม่ restart pm2 / ไม่เช็ค health (ใช้เมื่อเรียกจากหน้าเว็บ admin)
#   --yes                  ไม่ถามยืนยัน
#
# ตัวอย่าง:
#   bash scripts/rollback.sh --list
#   bash scripts/rollback.sh --snapshot 20261221-020000-pre-deploy --all
#   bash scripts/rollback.sh --latest --all
#   bash scripts/rollback.sh --snapshot 20261221-020000-pre-deploy --code-only
# ---------------------------------------------------------------------------
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${P2_APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
WEB_DIR="${P2_WEB_DIR:-$(dirname "$APP_DIR")/public_html}"
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
MODE="all"
SNAPSHOT=""
ASSUME_YES=0
SKIP_SAFETY=0
WITH_ENV=0
NO_RESTART=0

usage() {
  cat <<'EOF'
การใช้งาน: bash scripts/rollback.sh [ตัวเลือก]

  --list                 แสดงรายการชุดสำรองทั้งหมด
  --snapshot <ชื่อ>      ใช้ชุดสำรองตามชื่อ (ดูจาก --list)
  --latest               ใช้ชุดสำรองล่าสุด
  --all                  คืนทุกอย่าง (ค่าเริ่มต้น)
  --data-only            คืนเฉพาะฐานข้อมูล + uploads + public_html
  --code-only            คืนเฉพาะโค้ด (checkout + npm ci + build + sync public_html)
  --with-env             คืน backend/.env จาก backup (ห้ามใช้ถ้าเพิ่งเปลี่ยนรหัสผ่าน DB)
  --skip-safety-backup   ไม่สำรองสถานะก่อน rollback
  --no-restart           ไม่ restart pm2 / ไม่เช็ค health (สำหรับเรียกจากหน้าเว็บ)
  --yes                  ไม่ต้องยืนยัน
  -h, --help             แสดงวิธีใช้

หมายเหตุ: หลัง rollback แบบโค้ด ระบบจะอยู่ที่ commit เก่าในเครื่อง —
ถ้าต้องการให้ถาวร ให้สร้าง commit revert แล้ว push ขึ้น main อีกครั้ง
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --list) MODE="list"; shift ;;
    --snapshot) SNAPSHOT="${2:?ต้องระบุชื่อ snapshot}"; shift 2 ;;
    --latest) SNAPSHOT="latest"; shift ;;
    --all) MODE="all"; shift ;;
    --data-only) MODE="data"; shift ;;
    --code-only) MODE="code"; shift ;;
    --with-env) WITH_ENV=1; shift ;;
    --skip-safety-backup) SKIP_SAFETY=1; shift ;;
    --no-restart) NO_RESTART=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ ไม่รู้จักตัวเลือก: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$MODE" = "list" ]; then
  echo "ชุดสำรองใน: $BACKUP_ROOT"
  if [ ! -d "$BACKUP_ROOT" ]; then echo "  (ยังไม่มีโฟลเดอร์ backup)"; exit 0; fi
  found=0
  for d in $(ls -1dt "$BACKUP_ROOT"/20* 2>/dev/null || true); do
    [ -d "$d" ] || continue
    found=1
    label="$(sed -n 's/^label=//p' "$d/meta.env" 2>/dev/null | head -1)"
    created="$(sed -n 's/^created_at=//p' "$d/meta.env" 2>/dev/null | head -1)"
    head="$(sed -n 's/^git_head=//p' "$d/meta.env" 2>/dev/null | head -1)"
    prev="$(sed -n 's/^prev_commit=//p' "$d/meta.env" 2>/dev/null | head -1)"
    printf '  %-38s %s\n' "$(basename "$d")" "${label:+[$label] }${created:-}"
    printf '      git_head=%s prev_commit=%s\n' "${head:0:12}" "${prev:0:12}"
    ls -1 "$d" | grep -E '^(db\.sql\.gz|uploads\.tar\.gz|public_html\.tar\.gz|backend\.env)$' | sed 's/^/      - /'
  done
  [ "$found" = "1" ] || echo "  (ไม่พบชุดสำรอง)"
  exit 0
fi

if [ -z "$SNAPSHOT" ]; then
  SNAPSHOT="latest"
fi
if [ "$SNAPSHOT" = "latest" ]; then
  SNAP="$BACKUP_ROOT/latest"
else
  case "$SNAPSHOT" in
    /*) SNAP="$SNAPSHOT" ;;
    *) SNAP="$BACKUP_ROOT/$SNAPSHOT" ;;
  esac
fi
if [ ! -d "$SNAP" ]; then
  echo "❌ ไม่พบชุดสำรอง: $SNAP" >&2
  exit 1
fi
SNAP="$(cd "$SNAP" && pwd -P)"
[ -f "$SNAP/meta.env" ] || { echo "❌ ชุดสำรองไม่มี meta.env: $SNAP" >&2; exit 1; }

meta_get() { sed -n "s/^$1=//p" "$SNAP/meta.env" 2>/dev/null | head -1; }
SNAP_LABEL="$(meta_get label)"
SNAP_CREATED="$(meta_get created_at)"
SNAP_HEAD="$(meta_get git_head)"
TARGET_COMMIT="${P2_ROLLBACK_COMMIT:-$(meta_get prev_commit)}"
if [ -z "$TARGET_COMMIT" ]; then TARGET_COMMIT="$SNAP_HEAD"; fi

echo "=== P2-SMART rollback ==="
echo "  snapshot: $SNAP"
echo "  created:  ${SNAP_CREATED:-?}  label: ${SNAP_LABEL:-?}"
echo "  mode:     $MODE"
echo "  target:   ${TARGET_COMMIT:-?}"
echo "  app_dir:  $APP_DIR"
echo "  web_dir:  $WEB_DIR"

if [ "$ASSUME_YES" != "1" ]; then
  printf 'ยืนยันการ rollback หรือไม่? พิมพ์ yes เพื่อดำเนินการ: '
  read -r ans
  if [ "$ans" != "yes" ]; then echo "ยกเลิก"; exit 1; fi
fi

# สำรองสถานะปัจจุบันก่อน rollback
if [ "$SKIP_SAFETY" != "1" ] && [ -f "$APP_DIR/scripts/backup.sh" ]; then
  echo ">>> สำรองสถานะปัจจุบันก่อน rollback"
  P2_APP_DIR="$APP_DIR" P2_WEB_DIR="$WEB_DIR" P2_BACKUP_ROOT="$BACKUP_ROOT" \
    bash "$APP_DIR/scripts/backup.sh" --label pre-rollback --no-prune || {
      echo "❌ สำรองสถานะปัจจุบันไม่สำเร็จ — ยกเลิก rollback" >&2
      exit 1
    }
fi

STOPPED_APP=0
stop_app() {
  if [ "$STOPPED_APP" = "1" ]; then return 0; fi
  if command -v pm2 >/dev/null 2>&1 && pm2 describe ph2-api >/dev/null 2>&1; then
    echo ">>> หยุดแอประหว่างคืนข้อมูล"
    pm2 stop ph2-api >/dev/null 2>&1 || true
    STOPPED_APP=1
  fi
}

write_mysql_defaults() {
  local env_file="$1" out_file="$2"
  [ -f "$env_file" ] || return 1
  node - "$env_file" "$out_file" <<'NODE'
const fs = require('fs');
const envFile = process.argv[2];
const outFile = process.argv[3];
const text = fs.readFileSync(envFile, 'utf8');
let dbUrl = process.env.DATABASE_URL || '';
for (const line of text.split(/\r?\n/)) {
  const m = line.match(/^\s*DATABASE_URL\s*=\s*(.*)\s*$/);
  if (m) {
    let v = m[1].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    dbUrl = v;
    break;
  }
}
if (!dbUrl) { console.error('ไม่พบ DATABASE_URL ใน .env'); process.exit(2); }
const u = new URL(dbUrl);
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
fs.writeFileSync(outFile, [
  '[client]',
  `host=${u.hostname || '127.0.0.1'}`,
  `port=${u.port || 3306}`,
  `user=${decodeURIComponent(u.username || '')}`,
  `password="${esc(decodeURIComponent(u.password || ''))}"`,
].join('\n') + '\n', { mode: 0o600 });
try { fs.chmodSync(outFile, 0o600); } catch (e) { /* ignore */ }
const db = decodeURIComponent((u.pathname || '/').replace(/^\//, ''));
if (!db) process.exit(3);
process.stdout.write(db);
NODE
}

restore_data() {
  stop_app

  # คืน .env เฉพาะเมื่อไม่มี หรือสั่ง --with-env
  if [ -f "$SNAP/backend.env" ]; then
    if [ "$WITH_ENV" = "1" ] || [ ! -f "$APP_DIR/backend/.env" ]; then
      echo ">>> คืน backend/.env จาก backup"
      cp "$SNAP/backend.env" "$APP_DIR/backend/.env"
      chmod 600 "$APP_DIR/backend/.env" 2>/dev/null || true
      if [ "$WITH_ENV" = "1" ]; then
        echo "  ⚠ คืนรหัสฐานข้อมูล/ค่า env เดิมจาก backup แล้ว — หากเพิ่งเปลี่ยนรหัสผ่าน ให้แก้ .env ใหม่"
      fi
    else
      echo ">>> คง backend/.env ปัจจุบัน (ใช้ --with-env ถ้าต้องการคืนค่าเดิม)"
    fi
  fi

  if [ -f "$SNAP/db.sql.gz" ]; then
    echo ">>> คืนฐานข้อมูลจาก db.sql.gz"
    CLIENT=""
    for c in mariadb mysql; do
      if command -v "$c" >/dev/null 2>&1; then CLIENT="$c"; break; fi
    done
    if [ -z "$CLIENT" ]; then
      echo "❌ ไม่พบคำสั่ง mariadb/mysql client" >&2
      exit 1
    fi
    CNF="$SNAP/.db.cnf.restore.tmp"
    if ! DB_NAME="$(write_mysql_defaults "$APP_DIR/backend/.env" "$CNF")"; then
      rm -f "$CNF"
      echo "❌ อ่าน DATABASE_URL จาก .env ไม่สำเร็จ" >&2
      exit 1
    fi
    if ! gzip -dc "$SNAP/db.sql.gz" | "$CLIENT" --defaults-extra-file="$CNF" --default-character-set=utf8mb4 "$DB_NAME"; then
      rm -f "$CNF"
      echo "❌ นำเข้าฐานข้อมูลไม่สำเร็จ" >&2
      exit 1
    fi
    rm -f "$CNF"
    echo "  ✓ คืนฐานข้อมูล '$DB_NAME' แล้ว"
  else
    echo "  ⚠ ไม่มี db.sql.gz ในชุดสำรอง (ข้ามฐานข้อมูล)"
  fi

  if [ -f "$SNAP/uploads.tar.gz" ]; then
    echo ">>> คืนไฟล์อัปโหลด"
    UP="$APP_DIR/backend/public/uploads"
    if [ -d "$UP" ]; then
      mv "$UP" "$APP_DIR/backend/public/uploads.before-rollback-$(date +%Y%m%d%H%M%S)"
    fi
    mkdir -p "$APP_DIR/backend/public"
    tar -xzf "$SNAP/uploads.tar.gz" -C "$APP_DIR/backend/public"
    echo "  ✓ คืน uploads แล้ว (ไฟล์เดิมถูกย้ายไป uploads.before-rollback-*)"
  else
    echo "  ⚠ ไม่มี uploads.tar.gz (ข้าม)"
  fi

  if [ "$MODE" = "all" ] && [ -f "$SNAP/public_html.tar.gz" ]; then
    echo ">>> คืน public_html จาก backup"
    mkdir -p "$WEB_DIR"
    find "$WEB_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null || true
    tar -xzf "$SNAP/public_html.tar.gz" -C "$WEB_DIR"
    echo "  ✓ คืน public_html แล้ว"
  fi
}

restore_code() {
  if [ -z "$TARGET_COMMIT" ]; then
    echo "❌ ไม่พบ commit เป้าหมายใน meta.env" >&2
    exit 1
  fi
  if ! git -C "$APP_DIR" cat-file -e "${TARGET_COMMIT}^{commit}" 2>/dev/null; then
    echo "❌ ไม่พบ commit $TARGET_COMMIT ใน git repository" >&2
    exit 1
  fi
  echo ">>> checkout โค้ด commit $TARGET_COMMIT"
  git -C "$APP_DIR" checkout -f -B main "$TARGET_COMMIT"

  echo ">>> ติดตั้ง/ build ใหม่ (backend + frontend)"
  (cd "$APP_DIR/backend" && npm ci --omit=dev)
  (cd "$APP_DIR/frontend" && npm ci && npm run build)

  if [ "$MODE" = "code" ] || [ ! -f "$SNAP/public_html.tar.gz" ] || [ ! -d "$WEB_DIR" ]; then
    mkdir -p "$WEB_DIR"
    cp -r "$APP_DIR/frontend/dist/." "$WEB_DIR/"
  else
    # มี public_html เดิมจาก snapshot (รวม .htaccess) → ทับด้วย build ของ commit เป้าหมาย
    cp -r "$APP_DIR/frontend/dist/." "$WEB_DIR/"
  fi
  # ล้างไฟล์ที่ไม่ตรงกับ build เป้าหมาย (ยกเว้น .htaccess / .well-known) เพื่อให้ตรง manifest
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete --exclude='.htaccess' --exclude='.well-known/' "$APP_DIR/frontend/dist/" "$WEB_DIR/"
  else
    find "$WEB_DIR" -mindepth 1 -maxdepth 1 ! -name '.htaccess' ! -name '.well-known' -exec rm -rf {} + 2>/dev/null || true
    cp -r "$APP_DIR/frontend/dist/." "$WEB_DIR/"
  fi
  echo "  ✓ build + sync public_html แล้ว"
}

if [ "$MODE" = "data" ] || [ "$MODE" = "all" ]; then
  restore_data
fi
if [ "$MODE" = "code" ] || [ "$MODE" = "all" ]; then
  restore_code
fi

if [ "$NO_RESTART" = "1" ]; then
  echo "✅ rollback ส่วนข้อมูล/ไฟล์สำเร็จ (โหมด --no-restart — ให้ผู้เรียกสคริปต์เป็นผู้ reload แอป)"
  exit 0
fi

if command -v pm2 >/dev/null 2>&1; then
  if pm2 describe ph2-api >/dev/null 2>&1; then
    echo ">>> เริ่ม/โหลดแอปใหม่"
    pm2 restart ph2-api --update-env || pm2 reload ph2-api --update-env || true
  else
    echo ">>> ไม่พบ pm2 process ph2-api — ข้ามการเริ่มแอป"
  fi
fi

if command -v curl >/dev/null 2>&1; then
  CODE=000
  for i in 1 2 3 4 5 6 7 8 9 10; do
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 http://127.0.0.1:3000/api/office || echo 000)"
    [ "$CODE" = "200" ] && break
    sleep 2
  done
  if [ "$CODE" = "200" ]; then
    echo "✅ rollback สำเร็จ — /api/office ตอบ 200"
  else
    echo "⚠ rollback เสร็จแต่ /api/office ตอบ HTTP $CODE — ตรวจ pm2 logs ph2-api" >&2
    exit 1
  fi
fi

echo "หมายเหตุ: rollback นี้แก้เฉพาะบนเซิร์ฟเวอร์ หากต้องการถาวรให้ทำ git revert แล้ว push ขึ้น main"
