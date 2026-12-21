#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# P2-SMART — ตรวจเหตุฉุกเฉิน (Incident Scan)
#
# ใช้เมื่อสงสัยว่ามีสคริปต์แปลกปลอม/ผู้โจมตีฝังโค้ดไว้ในระบบ — อ่านอย่างเดียว ไม่แก้ไฟล์
# ตรวจ:
#   1) โค้ด/ไฟล์: git, backend/.env (NODE_OPTIONS/LD_PRELOAD), public_html, uploads, scripts/
#   2) โปรเซส/เครือข่าย: pm2 ว่าชี้ไฟล์ถูกต้องไหม, process ต้องสงสัย, พอร์ต, การเชื่อมต่อออก
#   3) กลไกให้กลับมารัน: crontab, ไฟล์ startup ของ shell, ~/.ssh/authorized_keys, pm2 dump
#   4) ฐานข้อมูล: บัญชี admin (รวม admin ที่เพิ่งสร้าง), session, trigger, event
#
# ตัวอย่าง:
#   bash scripts/incident-scan.sh
#   bash scripts/incident-scan.sh --skip-db
#   bash scripts/incident-scan.sh --skip-runtime
#
# exit 0 = ไม่พบสิ่งที่ผิดปกติ (อาจมีคำเตือนให้ตรวจ) · exit 1 = พบสิ่งที่ผิดปกติ
# ---------------------------------------------------------------------------
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${P2_APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
WEB_DIR="${P2_WEB_DIR:-$(dirname "$APP_DIR")/public_html}"
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
SKIP_DB=0
SKIP_RUNTIME=0
PASS=0
FAIL=0
WARN=0

usage() {
  cat <<'EOF'
การใช้งาน: bash scripts/incident-scan.sh [ตัวเลือก]

  --app-dir <path>     โฟลเดอร์โปรเจกต์ (ค่าเริ่มต้น: โฟลเดอร์เหนือ scripts/)
  --web-dir <path>     โฟลเดอร์ public_html
  --backup-root <path> โฟลเดอร์ backup (ค่าเริ่มต้น: $HOME/p2-backups)
  --skip-db            ข้ามการตรวจฐานข้อมูล
  --skip-runtime       ข้ามการตรวจ process / network / pm2
  -h, --help           แสดงวิธีใช้
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --app-dir) APP_DIR="${2:?}"; shift 2 ;;
    --web-dir) WEB_DIR="${2:?}"; shift 2 ;;
    --backup-root) BACKUP_ROOT="${2:?}"; shift 2 ;;
    --skip-db) SKIP_DB=1; shift ;;
    --skip-runtime) SKIP_RUNTIME=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ ไม่รู้จักตัวเลือก: $1" >&2; usage >&2; exit 2 ;;
  esac
done

ok()   { PASS=$((PASS + 1)); echo "  ✔ $*"; }
bad()  { FAIL=$((FAIL + 1)); echo "  ✖ $*"; }
warn() { WARN=$((WARN + 1)); echo "  ⚠ $*"; }
info() { echo "  ℹ $*"; }
section() { echo ""; echo "$*"; }

echo "=== P2-SMART incident scan $(date '+%Y-%m-%d %H:%M:%S') ==="
echo "  app: $APP_DIR"
echo "  web: $WEB_DIR"

# ---------- 1) โค้ดและไฟล์ ----------
section "1) โค้ดและไฟล์ในโปรเจกต์"
if command -v git >/dev/null 2>&1 && git -C "$APP_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  DIRTY="$(git -C "$APP_DIR" status --porcelain 2>/dev/null || true)"
  if [ -n "$DIRTY" ]; then
    bad "git working tree มีการแก้ไข/ไฟล์แปลกปลอม:"
    printf '%s\n' "$DIRTY" | head -n 15 | sed 's/^/      /'
  else
    ok "git working tree สะอาด"
  fi
  HEAD_SHA="$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || true)"
  if git -C "$APP_DIR" rev-parse --verify -q origin/main >/dev/null 2>&1; then
    ORIGIN_SHA="$(git -C "$APP_DIR" rev-parse origin/main)"
    if [ "$HEAD_SHA" = "$ORIGIN_SHA" ]; then
      ok "HEAD ตรงกับ origin/main (${HEAD_SHA:0:12})"
    else
      bad "HEAD (${HEAD_SHA:0:12}) ไม่ตรง origin/main (${ORIGIN_SHA:0:12}) — โค้ดบนเซิร์ฟเวอร์ถูกแก้"
    fi
  else
    warn "ไม่พบ ref origin/main — ตรวจ HEAD (${HEAD_SHA:0:12}) เทียบกับ GitHub"
  fi
  GIT_LOG="$(git -C "$APP_DIR" log -3 --format='%h %ad %s' --date=short 2>/dev/null || true)"
  if [ -n "$GIT_LOG" ]; then
    info "commit ล่าสุด:"
    printf '%s\n' "$GIT_LOG" | sed 's/^/      /'
  fi
else
  warn "ตรวจ git ไม่ได้ (ไม่พบ git หรือไม่ใช่ repository)"
fi

ENV_FILE="$APP_DIR/backend/.env"
if [ -f "$ENV_FILE" ]; then
  MODE="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || echo '???')"
  case "$MODE" in
    600|400) ok "backend/.env สิทธิ์ $MODE" ;;
    *) warn "backend/.env สิทธิ์ $MODE (ควรเป็น 600)" ;;
  esac
  INJ_ENV="$(grep -En '^[[:space:]]*(export[[:space:]]+)?(NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|BASH_ENV|ENV)[[:space:]]*=' "$ENV_FILE" 2>/dev/null | cut -c1-160 || true)"
  if [ -n "$INJ_ENV" ]; then
    bad "backend/.env มีตัวแปรที่ใช้ฝังโค้ดตอนเริ่มระบบ:"
    printf '%s\n' "$INJ_ENV" | sed 's/^/      /'
  else
    ok "backend/.env ไม่มี NODE_OPTIONS/LD_PRELOAD แปลกปลอม"
  fi
else
  warn "ไม่พบ backend/.env"
fi

if [ -d "$WEB_DIR" ]; then
  SUSP_WEB="$(find "$WEB_DIR" -type f \( -iname '*.php' -o -iname '*.phtml' -o -iname '*.cgi' -o -iname '*.pl' -o -iname '*.py' -o -iname '*.sh' -o -iname '*.exe' -o -iname '*.bat' -o -iname '*.jsp' -o -iname '*.asp' -o -iname '*.aspx' -o -iname '.user.ini' \) 2>/dev/null | head -n 20 || true)"
  if [ -n "$SUSP_WEB" ]; then
    bad "พบไฟล์อันตราย/ไฟล์แปลกปลอมใน public_html:"
    printf '%s\n' "$SUSP_WEB" | sed 's/^/      /'
  else
    ok "public_html ไม่มีไฟล์ php/cgi/sh/pl/exe/.user.ini"
  fi
  EXTRA_WEB="$(find "$WEB_DIR" -maxdepth 1 -type f ! -name 'index.html' ! -name 'sign-editor.html' ! -name '.htaccess' ! -name 'logo.png' ! -name 'phrae2-logo.png' ! -name 'favicon.ico' 2>/dev/null | head -n 20 || true)"
  if [ -n "$EXTRA_WEB" ]; then
    bad "พบไฟล์เกินคาดในราก public_html:"
    printf '%s\n' "$EXTRA_WEB" | sed 's/^/      /'
  else
    ok "ราก public_html ไม่มีไฟล์เกินคาด"
  fi
  for d in cgi-bin wp-admin wp-includes wp-content; do
    if [ -e "$WEB_DIR/$d" ]; then
      bad "พบโฟลเดอร์แปลกปลอมใน public_html: $d"
    fi
  done
  HTC="$WEB_DIR/.htaccess"
  if [ -f "$HTC" ]; then
    if grep -Eiq '<script|auto_prepend_file|auto_append_file|AddHandler[[:space:]]+.*php|SetHandler[[:space:]]+.*php|^[[:space:]]*php_value|^[[:space:]]*php_flag' "$HTC"; then
      warn ".htaccess มี directive ที่ควรตรวจสอบ (script/php handler):"
      grep -Ein '<script|auto_prepend_file|auto_append_file|AddHandler[[:space:]]+.*php|SetHandler[[:space:]]+.*php|^[[:space:]]*php_value|^[[:space:]]*php_flag' "$HTC" | head -n 5 | cut -c1-160 | sed 's/^/      /' || true
    else
      ok ".htaccess ไม่พบ directive อันตราย"
    fi
  else
    warn "ไม่พบ public_html/.htaccess"
  fi
else
  warn "ไม่พบโฟลเดอร์ public_html: $WEB_DIR"
fi

UPLOADS="$APP_DIR/backend/public/uploads"
if [ -d "$UPLOADS" ]; then
  BAD_UP="$(find "$UPLOADS" -type f \( -iname '*.php' -o -iname '*.phtml' -o -iname '*.html' -o -iname '*.htm' -o -iname '*.svg' -o -iname '*.js' -o -iname '*.mjs' -o -iname '*.cgi' -o -iname '*.pl' -o -iname '*.py' -o -iname '*.sh' -o -iname '*.exe' -o -iname '.htaccess' -o -iname '.user.ini' \) 2>/dev/null | head -n 20 || true)"
  if [ -n "$BAD_UP" ]; then
    bad "พบไฟล์ที่อาจถูกเปิดเป็นหน้าเว็บได้ใน uploads:"
    printf '%s\n' "$BAD_UP" | sed 's/^/      /'
  else
    ok "uploads ไม่มีไฟล์ html/svg/js/php/sh"
  fi
else
  warn "ไม่พบโฟลเดอร์ uploads"
fi

if [ -d "$APP_DIR/scripts" ]; then
  UNKNOWN_SCRIPTS="$(find "$APP_DIR/scripts" -maxdepth 1 -type f 2>/dev/null | while IFS= read -r f; do b="$(basename "$f")"; case "$b" in backup.sh|rollback.sh|security-check.sh|deploy-remote.sh|incident-scan.sh) ;; *) printf '%s\n' "$b" ;; esac; done | head -n 20 || true)"
  if [ -n "$UNKNOWN_SCRIPTS" ]; then
    warn "พบไฟล์สคริปต์ที่ไม่รู้จักใน scripts/ (ควรตรวจ):"
    printf '%s\n' "$UNKNOWN_SCRIPTS" | sed 's/^/      /'
  else
    ok "scripts/ มีเฉพาะสคริปต์ที่รู้จัก"
  fi
fi

# ---------- 2) โปรเซสและเครือข่าย ----------
section "2) โปรเซสและเครือข่าย"
if [ "$SKIP_RUNTIME" = "1" ]; then
  info "ข้ามการตรวจโปรเซส/เครือข่าย (--skip-runtime)"
else
  if command -v pm2 >/dev/null 2>&1; then
    PM2_JLIST="$(pm2 jlist 2>/dev/null || true)"
    PM2_ROWS=""
    if [ -n "$PM2_JLIST" ]; then
      PM2_ROWS="$(printf '%s' "$PM2_JLIST" | node -e '
        let s = "";
        process.stdin.on("data", (d) => (s += d));
        process.stdin.on("end", () => {
          try {
            const a = JSON.parse(s);
            for (const p of a) {
              const e = p.pm2_env || {};
              console.log([p.name || "", e.status || "", e.pm_exec_path || "", e.pm_cwd || ""].join("|"));
            }
          } catch (e) {}
        });
      ' 2>/dev/null || true)"
    fi
    if [ -n "$PM2_ROWS" ]; then
      WANT_EXEC="$(readlink -f "$APP_DIR/backend/server.js" 2>/dev/null || printf '%s' "$APP_DIR/backend/server.js")"
      while IFS='|' read -r pname pstatus pexec pcwd; do
        [ -z "$pname" ] && continue
        if [ "$pname" = "ph2-api" ]; then
          EXEC_REAL="$(readlink -f "$pexec" 2>/dev/null || printf '%s' "$pexec")"
          if [ -n "$pexec" ] && [ "$EXEC_REAL" != "$WANT_EXEC" ]; then
            bad "pm2 process ph2-api ชี้ไปไฟล์อื่น: $pexec (ควรเป็น $WANT_EXEC)"
          else
            ok "pm2 process ph2-api (สถานะ: ${pstatus:-?}) ชี้ไป server.js ที่ถูกต้อง"
          fi
        else
          warn "พบ pm2 process อื่นนอกเหนือจาก ph2-api: $pname (สถานะ: ${pstatus:-?})"
        fi
      done <<EOF
$PM2_ROWS
EOF
    else
      warn "อ่านรายการ pm2 ไม่ได้ (หรือ pm2 ไม่ได้ทำงาน)"
    fi
  else
    warn "ไม่พบคำสั่ง pm2"
  fi

  NODE_PID="$(pm2 pid ph2-api 2>/dev/null | tr -d '[:space:]' || true)"
  case "$NODE_PID" in
    ''|*[!0-9]*) NODE_PID="$(pgrep -f 'node.*server\.js' 2>/dev/null | head -n 1 || true)" ;;
  esac
  if [ -n "$NODE_PID" ] && [ -r "/proc/$NODE_PID/environ" ]; then
    BAD_PENV="$(tr '\0' '\n' < "/proc/$NODE_PID/environ" | grep -E '^(NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|BASH_ENV|ENV)=' | cut -c1-160 || true)"
    if [ -n "$BAD_PENV" ]; then
      bad "process Node ($NODE_PID) มีตัวแปรสภาพแวดล้อมที่ใช้ฝังโค้ด:"
      printf '%s\n' "$BAD_PENV" | sed 's/^/      /'
    else
      ok "process Node ($NODE_PID) ไม่มี NODE_OPTIONS/LD_PRELOAD แปลกปลอม"
    fi
  else
    warn "ตรวจ environment ของ process Node ไม่ได้ (ไม่พบ PID หรืออ่าน /proc ไม่ได้)"
  fi

  MYUSER="$(id -un 2>/dev/null || echo "${USER:-unknown}")"
  PSROWS="$(ps -u "$MYUSER" -o pid=,ppid=,lstart=,args= 2>/dev/null || true)"
  if [ -n "$PSROWS" ]; then
    SUSP_PS="$(printf '%s\n' "$PSROWS" | grep -E '(/tmp/|/dev/shm/|/var/tmp/|/dev/tcp/|base64[[:space:]]+(-d|--decode)|nc[[:space:]]+.*-e|bash[[:space:]]+-i|sh[[:space:]]+-i|curl[^|]*\|[[:space:]]*(ba)?sh|wget[^|]*\|[[:space:]]*(ba)?sh|node[[:space:]]+(-e|--eval)|python[0-9.]*[[:space:]]+-c|perl[[:space:]]+-e)' | head -n 15 || true)"
    if [ -n "$SUSP_PS" ]; then
      bad "พบ process ต้องสงสัยภายใต้บัญชี $MYUSER:"
      printf '%s\n' "$SUSP_PS" | cut -c1-220 | sed 's/^/      /'
    else
      ok "ไม่พบ process ต้องสงสัยภายใต้บัญชี $MYUSER"
    fi
    PS_CNT="$(printf '%s\n' "$PSROWS" | grep -c . || true)"
    NODE_CNT="$(printf '%s\n' "$PSROWS" | grep -cE '(^|[[:space:]])(node|nodejs)([[:space:]]|$)' || true)"
    info "process ทั้งหมดของ $MYUSER: ${PS_CNT} รายการ · เป็น node: ${NODE_CNT}"
  else
    warn "อ่านรายการ process ไม่ได้"
  fi

  if command -v ss >/dev/null 2>&1; then
    NODE_LISTEN="$(ss -ltnp 2>/dev/null | grep -i 'node' || true)"
    if [ -n "$NODE_LISTEN" ]; then
      OTHER_PORTS="$(printf '%s\n' "$NODE_LISTEN" | grep -v ':3000[[:space:]]' || true)"
      if [ -n "$OTHER_PORTS" ]; then
        warn "พบ process Node เปิดพอร์ตอื่นนอกจาก 3000:"
        printf '%s\n' "$OTHER_PORTS" | head -n 10 | sed 's/^/      /'
      else
        ok "Node เปิดพอร์ต 3000 ตามปกติ"
      fi
    else
      info "ss ไม่แสดง process Node ที่เปิดพอร์ต (อาจไม่มีสิทธิ์ดู pid)"
    fi
    OUT_CONN="$(ss -tunp 2>/dev/null | grep -Ei 'ESTAB|SYN-SENT' | grep -i 'node' | head -n 10 || true)"
    if [ -n "$OUT_CONN" ]; then
      warn "process Node มีการเชื่อมต่อออกอยู่ (ตรวจว่าเป็นปกติ เช่น Telegram):"
      printf '%s\n' "$OUT_CONN" | sed 's/^/      /'
    else
      ok "ไม่พบการเชื่อมต่อออก (ESTAB/SYN-SENT) จาก process Node"
    fi
  else
    warn "ไม่พบคำสั่ง ss — ข้ามการตรวจพอร์ต/การเชื่อมต่อ"
  fi
fi

# ---------- 3) กลไกให้กลับมารัน ----------
section "3) กลไกให้กลับมารัน (cron / startup / SSH / pm2)"
if command -v crontab >/dev/null 2>&1; then
  CRON="$(crontab -l 2>/dev/null | grep -vE '^[[:space:]]*(#|$)' || true)"
  if [ -z "$CRON" ]; then
    ok "ไม่มี crontab ของผู้ใช้นี้"
  else
    CRON_BAD="$(printf '%s\n' "$CRON" | grep -En 'curl|wget|base64|/dev/tcp|node[[:space:]]+-e|python|perl|eval|bash[[:space:]]+-i|sh[[:space:]]+-i|nc[[:space:]]+.*-e' || true)"
    if [ -n "$CRON_BAD" ]; then
      bad "crontab มีคำสั่งที่ควรตรวจสอบ:"
      printf '%s\n' "$CRON_BAD" | head -n 10 | cut -c1-200 | sed 's/^/      /'
    else
      CRON_CNT="$(printf '%s\n' "$CRON" | grep -c . || true)"
      ok "crontab (${CRON_CNT} รายการ) ไม่พบคำสั่งดาวน์โหลด/รันโค้ดที่น่าสงสัย"
    fi
  fi
else
  warn "ไม่พบคำสั่ง crontab — ตรวจด้วยมือ"
fi

START_BAD=""
START_CNT=0
for sf in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile" "$HOME/.bash_logout" "$HOME/.zshrc"; do
  [ -f "$sf" ] || continue
  START_CNT=$((START_CNT + 1))
  hit="$(grep -nE 'curl[^#]*\|[[:space:]]*(ba)?sh|wget[^#]*\|[[:space:]]*(ba)?sh|/dev/tcp/|base64[[:space:]]+(-d|--decode)|bash[[:space:]]+-i|sh[[:space:]]+-i|nc[[:space:]]+.*-e|python[[:space:]]+-c|perl[[:space:]]+-e|node[[:space:]]+-e|/tmp/[^[:space:]]+\.(sh|py|pl|js)' "$sf" 2>/dev/null | head -n 5 || true)"
  if [ -n "$hit" ]; then
    START_BAD="${START_BAD}${sf}:"$'\n'"${hit}"$'\n'
  fi
done
if [ -n "$START_BAD" ]; then
  bad "พบคำสั่งต้องสงสัยในไฟล์ startup ของ shell:"
  printf '%s' "$START_BAD" | head -n 15 | cut -c1-200 | sed 's/^/      /'
else
  ok "ไฟล์ startup ของ shell (${START_CNT} ไฟล์) ไม่พบคำสั่งที่น่าสงสัย"
fi

AK="$HOME/.ssh/authorized_keys"
if [ -f "$AK" ]; then
  AKN="$(grep -cvE '^[[:space:]]*(#|$)' "$AK" 2>/dev/null || true)"
  AKN="${AKN:-0}"
  if [ "$AKN" = "0" ]; then
    ok "authorized_keys ว่าง"
  else
    warn "authorized_keys มี ${AKN} key — ตรวจสอบว่าเป็นของทีมงานทั้งหมด:"
    if command -v ssh-keygen >/dev/null 2>&1; then
      ssh-keygen -lf "$AK" 2>/dev/null | head -n 10 | sed 's/^/      /' || true
    else
      awk '!/^[[:space:]]*(#|$)/ {print "      " $1 " " $NF}' "$AK" | head -n 10 || true
    fi
  fi
else
  info "ไม่มี ~/.ssh/authorized_keys"
fi
if [ -f "$HOME/.ssh/rc" ] && [ -s "$HOME/.ssh/rc" ]; then
  warn "พบ ~/.ssh/rc (จะถูกรันทุกครั้งที่ SSH เข้า) — ควรตรวจสอบ"
else
  ok "ไม่มี ~/.ssh/rc ที่น่าสงสัย"
fi

PM2_DUMP="$HOME/.pm2/dump.pm2"
if [ -f "$PM2_DUMP" ]; then
  DUMP_NAMES="$(node -e '
    const fs = require("fs");
    try {
      const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      for (const p of (Array.isArray(a) ? a : [])) console.log((p && p.name) || "");
    } catch (e) {}
  ' "$PM2_DUMP" 2>/dev/null || true)"
  if [ -n "$DUMP_NAMES" ]; then
    OTHER_DUMP="$(printf '%s\n' "$DUMP_NAMES" | grep -vx 'ph2-api' | grep -v '^$' || true)"
    if [ -n "$OTHER_DUMP" ]; then
      warn "pm2 dump (~/.pm2/dump.pm2) มี process อื่นที่จะถูกปลุกหลังรีบูต:"
      printf '%s\n' "$OTHER_DUMP" | head -n 10 | sed 's/^/      /'
    else
      ok "pm2 dump มีเฉพาะ ph2-api"
    fi
  fi
fi

# ---------- 4) ฐานข้อมูล ----------
section "4) ฐานข้อมูล (admin / session / trigger / event)"
if [ "$SKIP_DB" = "1" ]; then
  info "ข้ามการตรวจฐานข้อมูล (--skip-db)"
elif [ ! -f "$APP_DIR/backend/scripts/incident-db-check.js" ]; then
  warn "ไม่พบ backend/scripts/incident-db-check.js — ข้ามการตรวจฐานข้อมูล"
else
  DB_OUT="$(cd "$APP_DIR/backend" && P2_APP_DIR="$APP_DIR" node scripts/incident-db-check.js 2>&1 || true)"
  if printf '%s\n' "$DB_OUT" | grep -q '^DB_OK=1'; then
    ADMINS="$(printf '%s\n' "$DB_OUT" | grep '^ADMIN=' | sed 's/^ADMIN=//' || true)"
    ADM_CNT="$(printf '%s\n' "$ADMINS" | grep -c . || true)"
    info "บัญชีผู้ดูแลระบบ (admin) ทั้งหมด ${ADM_CNT} บัญชี:"
    while IFS='|' read -r auser astatus acreated arecent aid; do
      [ -z "$auser" ] && continue
      printf '      • %s (สถานะ: %s · สร้าง: %s)\n' "$auser" "${astatus:--}" "${acreated:--}"
      if [ "$arecent" = "1" ]; then
        warn "บัญชี admin ถูกสร้างภายใน 7 วัน: $auser — ตรวจสอบว่าเป็นผู้ที่คุณสร้างเอง"
      fi
    done <<EOF
$ADMINS
EOF
    SESS_CNT="$(printf '%s\n' "$DB_OUT" | grep '^SESSIONS=' | head -n 1 | cut -d= -f2 || true)"
    if [ -n "$SESS_CNT" ] && [ "$SESS_CNT" != "-1" ]; then
      info "session ที่ใช้งานอยู่: ${SESS_CNT} รายการ"
    fi
    TRG_CNT="$(printf '%s\n' "$DB_OUT" | grep '^TRIGGERS=' | head -n 1 | cut -d= -f2 || true)"
    case "$TRG_CNT" in
      ''|-1) info "ตรวจ trigger ไม่ได้ (ไม่มีสิทธิ์หรือไม่รองรับ)" ;;
      0) ok "ไม่พบ trigger ในฐานข้อมูล" ;;
      *) bad "พบ trigger แปลกปลอมในฐานข้อมูล (${TRG_CNT} รายการ):"
         printf '%s\n' "$DB_OUT" | grep '^TRIGGER=' | sed 's/^TRIGGER=/      /' | head -n 10 ;;
    esac
    EVT_CNT="$(printf '%s\n' "$DB_OUT" | grep '^EVENTS=' | head -n 1 | cut -d= -f2 || true)"
    case "$EVT_CNT" in
      ''|-1) info "ตรวจ event ไม่ได้ (ไม่มีสิทธิ์หรือไม่รองรับ)" ;;
      0) ok "ไม่พบ event ในฐานข้อมูล" ;;
      *) bad "พบ event แปลกปลอมในฐานข้อมูล (${EVT_CNT} รายการ):"
         printf '%s\n' "$DB_OUT" | grep '^EVENT=' | sed 's/^EVENT=/      /' | head -n 10 ;;
    esac
  else
    DB_ERR="$(printf '%s\n' "$DB_OUT" | grep -m1 '^DB_ERR=' | cut -c1-200 || true)"
    warn "ตรวจฐานข้อมูลไม่ได้ — ข้าม (${DB_ERR:-ไม่ทราบสาเหตุ})"
  fi
fi

echo ""
echo "=================================================="
echo "สรุปผลตรวจเหตุฉุกเฉิน: ผ่าน $PASS · แจ้งเตือน $WARN · ผิดปกติ $FAIL"
echo "=================================================="
[ "$FAIL" -eq 0 ]
