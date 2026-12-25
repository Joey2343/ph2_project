#!/usr/bin/env bash
# self-heal.sh — ตรวจว่า ph2-api ตอบอยู่ไหม ถ้าไม่ตอบให้ปลุกผ่าน pm2 ทันที
#
# ใช้เป็นระบบป้องกันชั้นที่ 2 บนเซิร์ฟเวอร์ (ชั้นแรกคือ pm2 startup systemd):
#   · cron ผู้ใช้ admin:
#       @reboot     /bin/bash $APP/scripts/self-heal.sh
#       * * * * *   /bin/bash $APP/scripts/self-heal.sh
#   · หรือ systemd timer (ถ้ามีสิทธิ์ root)
#
# อ่านอย่างเดียว/แก้เฉพาะ process ที่ล่ม — ไม่แตะฐานข้อมูลหรือไฟล์ผู้ใช้
# สคริปต์นี้ถูกเพิ่มหลังเหตุ backend ล่มหลังเซิร์ฟเวอร์รีบูต (25 ธ.ค. 2569)
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${P2_APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
BACKEND_DIR="$APP_DIR/backend"
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
LOG_FILE="${P2_SELF_HEAL_LOG:-$BACKUP_ROOT/self-heal.log}"
HEALTH_URL="${P2_HEALTH_URL:-http://127.0.0.1:3000/api/health}"
LOCK_DIR="${TMPDIR:-/tmp}/p2-self-heal.lock"

export PATH="/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin:$PATH"
# nvm / node ที่อาจไม่ได้อยู่ใน PATH ของ cron
for d in "$HOME"/.nvm/versions/node/*/bin; do
  [ -d "$d" ] && PATH="$d:$PATH"
done
export PATH

mkdir -p "$BACKUP_ROOT" 2>/dev/null || true

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$*" >> "$LOG_FILE" 2>/dev/null || true
}

# heartbeat สำหรับทดสอบว่า cron เรียกสคริปต์จริง (สร้างไฟล์ $BACKUP_ROOT/.self-heal-heartbeat เพื่อเปิดใช้ชั่วคราว)
if [ -f "$BACKUP_ROOT/.self-heal-heartbeat" ]; then
  printf '%s heartbeat\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" >> "$BACKUP_ROOT/self-heal-heartbeat.log" 2>/dev/null || true
fi

http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || echo 000
}

CODE="$(http_code)"
if [ "$CODE" = "200" ]; then
  exit 0
fi

# กันรันซ้อน (cron ยิงทุกนาที)
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  exit 0
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

PM2_BIN="$(command -v pm2 2>/dev/null || true)"
if [ -z "$PM2_BIN" ]; then
  for c in /usr/local/bin/pm2 /usr/bin/pm2 "$HOME/.local/bin/pm2" "$HOME/.npm-global/bin/pm2"; do
    [ -x "$c" ] && PM2_BIN="$c" && break
  done
fi

log "API ไม่ตอบ (HTTP $CODE) — เริ่มปลุก ph2-api"
if [ -z "$PM2_BIN" ]; then
  log "ERROR: ไม่พบคำสั่ง pm2 (PATH=$PATH)"
  exit 1
fi

if "$PM2_BIN" describe ph2-api >/dev/null 2>&1; then
  "$PM2_BIN" restart ph2-api --update-env >> "$LOG_FILE" 2>&1 || true
else
  ( cd "$BACKEND_DIR" && "$PM2_BIN" start server.js --name ph2-api --update-env >> "$LOG_FILE" 2>&1 ) || true
fi
"$PM2_BIN" save >> "$LOG_FILE" 2>&1 || true

for i in 1 2 3 4 5 6 7 8 9 10; do
  CODE="$(http_code)"
  if [ "$CODE" = "200" ]; then
    log "สำเร็จ: ph2-api กลับมา HTTP 200 (รอบที่ $i)"
    exit 0
  fi
  sleep 2
done

log "ERROR: ปลุกแล้ว API ยังไม่ตอบ (HTTP $(http_code))"
exit 1
