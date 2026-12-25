#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# P2-SMART — สำรองข้อมูลก่อน deploy / ตามเวลา
#
# สำรอง:
#   1) ฐานข้อมูล MariaDB  → db.sql.gz
#   2) ไฟล์อัปโหลด       → uploads.tar.gz
#   3) public_html       → public_html.tar.gz
#   4) backend/.env      → backend.env (สิทธิ์ 600)
#   5) โค้ด commit ก่อนหน้า (ถ้ามี P2_PREV_COMMIT) → code-<sha>.tar.gz
#   6) meta.env + SHA256SUMS
#
# ตัวอย่าง:
#   bash scripts/backup.sh
#   bash scripts/backup.sh --label pre-deploy
#   P2_BACKUP_OFFSITE_CMD='rclone copy "$P2_BACKUP_DIR" remote:p2-smart-backups/' bash scripts/backup.sh
# ---------------------------------------------------------------------------
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${P2_APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
WEB_DIR="${P2_WEB_DIR:-$(dirname "$APP_DIR")/public_html}"
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
KEEP_DAYS="${P2_BACKUP_KEEP_DAYS:-14}"
PREV_COMMIT="${P2_PREV_COMMIT:-}"
LABEL=""
SKIP_DB=0
SKIP_PRUNE=0

usage() {
  cat <<'EOF'
การใช้งาน: bash scripts/backup.sh [ตัวเลือก]

  --label <ชื่อ>       ตั้งชื่อกำกับชุดสำรอง (เช่น pre-deploy, manual)
  --app-dir <path>     โฟลเดอร์โปรเจกต์ (ค่าเริ่มต้น: โฟลเดอร์เหนือ scripts/)
  --web-dir <path>     โฟลเดอร์ public_html (ค่าเริ่มต้น: พี่น้องของ app)
  --backup-root <path> โฟลเดอร์เก็บ backup (ค่าเริ่มต้น: $HOME/p2-backups)
  --keep-days <n>      เก็บชุดสำรองย้อนหลังกี่วัน (ค่าเริ่มต้น: 14)
  --no-db              ไม่ dump ฐานข้อมูล
  --no-prune           ไม่ลบชุดสำรองเก่า
  -h, --help           แสดงวิธีใช้

ตัวแปรแวดล้อมที่รองรับ:
  P2_APP_DIR, P2_WEB_DIR, P2_BACKUP_ROOT, P2_BACKUP_KEEP_DAYS, P2_PREV_COMMIT,
  P2_BACKUP_OFFSITE_CMD (คำสั่งคัดลอกออกนอกเซิร์ฟเวอร์ โดยมี $P2_BACKUP_DIR เป็น path ของชุดสำรอง)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL="${2:-}"; shift 2 ;;
    --label=*) LABEL="${1#*=}"; shift ;;
    --app-dir) APP_DIR="${2:?ต้องระบุโฟลเดอร์}"; shift 2 ;;
    --web-dir) WEB_DIR="${2:?ต้องระบุโฟลเดอร์}"; shift 2 ;;
    --backup-root) BACKUP_ROOT="${2:?ต้องระบุโฟลเดอร์}"; shift 2 ;;
    --keep-days) KEEP_DAYS="${2:?ต้องระบุจำนวนวัน}"; shift 2 ;;
    --no-db) SKIP_DB=1; shift ;;
    --no-prune) SKIP_PRUNE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ ไม่รู้จักตัวเลือก: $1" >&2; usage >&2; exit 2 ;;
  esac
done

LABEL="$(printf '%s' "$LABEL" | tr -cd 'A-Za-z0-9._-')"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$BACKUP_ROOT/${STAMP}${LABEL:+-$LABEL}"
if [ -e "$DEST" ]; then DEST="${DEST}-$$"; fi
mkdir -p "$BACKUP_ROOT" "$DEST"
chmod 700 "$BACKUP_ROOT" "$DEST" 2>/dev/null || true

echo "=== P2-SMART backup $(date '+%Y-%m-%d %H:%M:%S') ==="
echo "  app:    $APP_DIR"
echo "  web:    $WEB_DIR"
echo "  dest:   $DEST"

write_mysql_defaults() {
  local env_file="$1" out_file="$2"
  if [ ! -f "$env_file" ]; then return 1; fi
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
const lines = [
  '[client]',
  `host=${u.hostname || '127.0.0.1'}`,
  `port=${u.port || 3306}`,
  `user=${decodeURIComponent(u.username || '')}`,
  `password="${esc(decodeURIComponent(u.password || ''))}"`,
];
fs.writeFileSync(outFile, lines.join('\n') + '\n', { mode: 0o600 });
try { fs.chmodSync(outFile, 0o600); } catch (e) { /* ignore */ }
const db = decodeURIComponent((u.pathname || '/').replace(/^\//, ''));
if (!db) process.exit(3);
process.stdout.write(db);
NODE
}

DB_NAME=""
if [ "$SKIP_DB" = "0" ]; then
  DUMP=""
  for c in mariadb-dump mysqldump; do
    if command -v "$c" >/dev/null 2>&1; then DUMP="$c"; break; fi
  done
  if [ -z "$DUMP" ]; then
    echo "❌ ไม่พบ mariadb-dump/mysqldump — ไม่สามารถสำรองฐานข้อมูลได้" >&2
    exit 1
  fi
  CNF="$DEST/.db.cnf.tmp"
  if ! DB_NAME="$(write_mysql_defaults "$APP_DIR/backend/.env" "$CNF")"; then
    rm -f "$CNF"
    echo "❌ อ่านค่า DATABASE_URL จาก $APP_DIR/backend/.env ไม่สำเร็จ" >&2
    exit 1
  fi
  echo "  กำลัง dump ฐานข้อมูล '$DB_NAME' ..."
  if ! "$DUMP" --defaults-extra-file="$CNF" --single-transaction --quick --routines --triggers --events --default-character-set=utf8mb4 "$DB_NAME" | gzip -9 > "$DEST/db.sql.gz"; then
    rm -f "$CNF" "$DEST/db.sql.gz"
    echo "❌ dump ฐานข้อมูลไม่สำเร็จ" >&2
    exit 1
  fi
  rm -f "$CNF"
  if ! gzip -t "$DEST/db.sql.gz"; then
    rm -f "$DEST/db.sql.gz"
    echo "❌ ไฟล์ db.sql.gz เสียหาย" >&2
    exit 1
  fi
  echo "  ✓ ฐานข้อมูล: $(du -h "$DEST/db.sql.gz" | awk '{print $1}')"
fi

if [ -f "$APP_DIR/backend/.env" ]; then
  cp "$APP_DIR/backend/.env" "$DEST/backend.env"
  chmod 600 "$DEST/backend.env" 2>/dev/null || true
  echo "  ✓ เก็บ backend/.env (สิทธิ์ 600)"
else
  echo "  ⚠ ไม่พบ $APP_DIR/backend/.env (ข้าม)"
fi

if [ -d "$APP_DIR/backend/public/uploads" ]; then
  # tar exit 1 = มีไฟล์เปลี่ยน/หายระหว่างอ่าน (เช่น มีผู้อัปโหลดระหว่างสำรอง) —
  # ไฟล์ .tar.gz ยังใช้งานได้ถ้า gzip -t ผ่าน จึงไม่ควรทำให้ deploy ล้มทั้งที่สำรองได้
  TAR_RC=0
  tar -czf "$DEST/uploads.tar.gz" -C "$APP_DIR/backend/public" uploads || TAR_RC=$?
  if [ "$TAR_RC" -eq 0 ]; then
    echo "  ✓ ไฟล์อัปโหลด: $(du -h "$DEST/uploads.tar.gz" | awk '{print $1}')"
  elif [ "$TAR_RC" -eq 1 ] && [ -s "$DEST/uploads.tar.gz" ] && gzip -t "$DEST/uploads.tar.gz" 2>/dev/null; then
    echo "  ⚠ ไฟล์อัปโหลดมีการเปลี่ยนแปลงระหว่างสำรอง (tar exit 1) — ใช้ชุดสำรองต่อ: $(du -h "$DEST/uploads.tar.gz" | awk '{print $1}')"
  else
    echo "  ❌ สำรอง uploads ไม่สำเร็จ (tar exit $TAR_RC)" >&2
    exit 1
  fi
else
  echo "  ⚠ ไม่พบโฟลเดอร์ uploads (ข้าม)"
fi

if [ -d "$WEB_DIR" ]; then
  TAR_RC=0
  tar -czf "$DEST/public_html.tar.gz" -C "$WEB_DIR" . || TAR_RC=$?
  if [ "$TAR_RC" -eq 0 ]; then
    echo "  ✓ public_html: $(du -h "$DEST/public_html.tar.gz" | awk '{print $1}')"
  elif [ "$TAR_RC" -eq 1 ] && [ -s "$DEST/public_html.tar.gz" ] && gzip -t "$DEST/public_html.tar.gz" 2>/dev/null; then
    echo "  ⚠ public_html มีการเปลี่ยนแปลงระหว่างสำรอง (tar exit 1) — ใช้ชุดสำรองต่อ: $(du -h "$DEST/public_html.tar.gz" | awk '{print $1}')"
  else
    echo "  ❌ สำรอง public_html ไม่สำเร็จ (tar exit $TAR_RC)" >&2
    exit 1
  fi
else
  echo "  ⚠ ไม่พบ $WEB_DIR (ข้าม)"
fi

GIT_HEAD=""
if command -v git >/dev/null 2>&1 && git -C "$APP_DIR" rev-parse HEAD >/dev/null 2>&1; then
  GIT_HEAD="$(git -C "$APP_DIR" rev-parse HEAD)"
fi
if [ -n "$PREV_COMMIT" ] && command -v git >/dev/null 2>&1 \
   && git -C "$APP_DIR" cat-file -e "${PREV_COMMIT}^{commit}" 2>/dev/null; then
  git -C "$APP_DIR" archive --format=tar.gz -o "$DEST/code-${PREV_COMMIT}.tar.gz" "$PREV_COMMIT"
  echo "  ✓ โค้ด commit ก่อนหน้า: code-${PREV_COMMIT}.tar.gz"
fi

{
  echo "created_at=$(date -Iseconds 2>/dev/null || date)"
  echo "label=$LABEL"
  echo "app_dir=$APP_DIR"
  echo "web_dir=$WEB_DIR"
  echo "git_head=$GIT_HEAD"
  echo "prev_commit=$PREV_COMMIT"
  echo "db_name=$DB_NAME"
} > "$DEST/meta.env"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$DEST" && find . -maxdepth 1 -type f ! -name 'SHA256SUMS' -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
fi

ln -sfn "$(basename "$DEST")" "$BACKUP_ROOT/latest"

if [ "$SKIP_PRUNE" = "0" ] && [ "${KEEP_DAYS:-0}" -gt 0 ] 2>/dev/null; then
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' \
    ! -path "$DEST" -mtime +"$KEEP_DAYS" -exec rm -rf {} + 2>/dev/null || true
fi

echo "✅ สำรองข้อมูลเสร็จ: $DEST"

if [ -n "${P2_BACKUP_OFFSITE_CMD:-}" ]; then
  echo "  กำลังคัดลอกออกนอกเซิร์ฟเวอร์..."
  P2_BACKUP_DIR="$DEST" bash -c "$P2_BACKUP_OFFSITE_CMD"
  echo "  ✓ คัดลอกออกนอกเซิร์ฟเวอร์แล้ว"
fi
