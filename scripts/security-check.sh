#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# P2-SMART — ตรวจความถูกต้องของไฟล์บนเซิร์ฟเวอร์ (Integrity / Security Check)
#
# ตรวจ:
#   · git ต้องสะอาด และ HEAD ตรง origin/main (ถ้ามี ref)
#   · public_html ต้องตรงกับ manifest ของ build ล่าสุด
#   · ไม่มีไฟล์อันตราย (php/cgi/js นอก assets/ ฯลฯ) หรือไฟล์ debug ใน public_html
#   · index.html ไม่มี script ภายนอก / meta refresh / base tag แปลกปลอม
#   · .htaccess ไม่มี redirect/rewrite ไปเว็บนอก และมี security headers ของระบบ
#   · backend/.env สิทธิ์ต้องไม่เปิดให้คนอื่นอ่าน
#   · uploads ไม่มีไฟล์ที่เปิดเป็นหน้าเว็บได้ (php/html/svg/js)
#   · crontab / authorized_keys ที่น่าสงสัย (แจ้งเตือน)
#   · --url ... ตรวจ HTTP headers จริงจากเว็บ (CSP, nosniff ฯลฯ)
#
# ตัวอย่าง:
#   bash scripts/security-check.sh
#   bash scripts/security-check.sh --url https://p2-smart.phrae2.go.th
# ---------------------------------------------------------------------------
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${P2_APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
WEB_DIR="${P2_WEB_DIR:-$(dirname "$APP_DIR")/public_html}"
BACKUP_ROOT="${P2_BACKUP_ROOT:-$HOME/p2-backups}"
MANIFEST="${P2_DEPLOY_MANIFEST:-$BACKUP_ROOT/deploy-manifest.sha256}"
URL=""
SKIP_GIT=0
SKIP_WEB=0
PASS=0; FAIL=0; WARN=0

usage() {
  cat <<'EOF'
การใช้งาน: bash scripts/security-check.sh [ตัวเลือก]

  --app-dir <path>     โฟลเดอร์โปรเจกต์
  --web-dir <path>     โฟลเดอร์ public_html
  --manifest <path>    ไฟล์ manifest SHA256 ของ build (ค่าเริ่มต้น: $HOME/p2-backups/deploy-manifest.sha256)
  --url <url>          ตรวจ HTTP headers/HTML จากเว็บจริง (เช่น https://p2-smart.phrae2.go.th)
  --skip-git           ข้ามการตรวจ git (เช่นรันในเครื่อง dev)
  --skip-web           ข้ามการตรวจ public_html
  -h, --help           แสดงวิธีใช้
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --app-dir) APP_DIR="${2:?}"; shift 2 ;;
    --web-dir) WEB_DIR="${2:?}"; shift 2 ;;
    --manifest) MANIFEST="${2:?}"; shift 2 ;;
    --url) URL="${2:?}"; shift 2 ;;
    --skip-git) SKIP_GIT=1; shift ;;
    --skip-web) SKIP_WEB=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ ไม่รู้จักตัวเลือก: $1" >&2; usage >&2; exit 2 ;;
  esac
done

ok()   { PASS=$((PASS + 1)); echo "  ✔ $*"; }
bad()  { FAIL=$((FAIL + 1)); echo "  ✖ $*"; }
warn() { WARN=$((WARN + 1)); echo "  ⚠ $*"; }
section() { echo ""; echo "$*"; }

echo "=== P2-SMART security check $(date '+%Y-%m-%d %H:%M:%S') ==="
echo "  app: $APP_DIR"
echo "  web: $WEB_DIR"

# ---------- 1) Git ----------
if [ "$SKIP_GIT" = "0" ]; then
  section "1) Git repository"
  if ! command -v git >/dev/null 2>&1; then
    warn "ไม่พบคำสั่ง git — ข้ามการตรวจ git"
  elif ! git -C "$APP_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    bad "ไม่ใช่ git repository: $APP_DIR"
  else
    DIRTY="$(git -C "$APP_DIR" status --porcelain 2>/dev/null || true)"
    if [ -n "$DIRTY" ]; then
      bad "git working tree มีการแก้ไข/ไฟล์แปลกปลอม:"
      printf '%s\n' "$DIRTY" | head -15 | sed 's/^/      /'
    else
      ok "git working tree สะอาด"
    fi
    HEAD_SHA="$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || true)"
    if git -C "$APP_DIR" rev-parse --verify -q origin/main >/dev/null 2>&1; then
      ORIGIN_SHA="$(git -C "$APP_DIR" rev-parse origin/main)"
      if [ "$HEAD_SHA" = "$ORIGIN_SHA" ]; then
        ok "HEAD ตรงกับ origin/main (${HEAD_SHA:0:12})"
      else
        bad "HEAD (${HEAD_SHA:0:12}) ไม่ตรง origin/main (${ORIGIN_SHA:0:12}) — อาจถูกแก้โค้ดบนเซิร์ฟเวอร์"
      fi
    else
      warn "ไม่พบ ref origin/main — ตรวจ HEAD (${HEAD_SHA:0:12}) ด้วยตาเอง"
    fi
  fi
fi

# ---------- 2) .env permissions ----------
section "2) ไฟล์ config สำคัญ"
ENV_FILE="$APP_DIR/backend/.env"
if [ -f "$ENV_FILE" ]; then
  MODE="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || echo '???')"
  case "$MODE" in
    600|400) ok "backend/.env สิทธิ์ $MODE" ;;
    *) bad "backend/.env สิทธิ์ $MODE (ควรเป็น 600)" ;;
  esac
else
  warn "ไม่พบ backend/.env (อาจใช้ env จากระบบภายนอก)"
fi

# ---------- 3) Web root ----------
if [ "$SKIP_WEB" = "0" ]; then
  section "3) public_html และ manifest"
  if [ ! -d "$WEB_DIR" ]; then
    bad "ไม่พบโฟลเดอร์ public_html: $WEB_DIR"
  else
    [ -f "$WEB_DIR/index.html" ] && ok "มี index.html" || bad "ไม่พบ index.html"
    [ -f "$WEB_DIR/.htaccess" ] && ok "มี .htaccess" || warn "ไม่พบ .htaccess"

    if [ -f "$MANIFEST" ]; then
      P2_CHECK_WEB_DIR="$WEB_DIR" P2_CHECK_MANIFEST="$MANIFEST" node <<'NODE'
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webDir = process.env.P2_CHECK_WEB_DIR;
const manifestFile = process.env.P2_CHECK_MANIFEST;
const lines = fs.readFileSync(manifestFile, 'utf8').split(/\r?\n/).filter(Boolean);
const expected = new Map();
for (const line of lines) {
  const m = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
  if (!m) continue;
  let rel = m[2].trim().replace(/\\/g, '/');
  rel = rel.replace(/^dist\//, '').replace(/^\.\//, '');
  expected.set(rel, m[1].toLowerCase());
}
let pass = 0, fail = 0;
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
for (const [rel, want] of expected) {
  const full = path.join(webDir, rel);
  if (!fs.existsSync(full)) { console.log('  ✖ manifest: ขาดไฟล์ ' + rel); fail++; continue; }
  const got = sha(full);
  if (got !== want) { console.log('  ✖ manifest: ไฟล์ถูกแก้ ' + rel); fail++; }
  else pass++;
}
const allowExtra = new Set(['.htaccess']);
function walk(dir, base) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (!base && e.name === '.well-known') continue;
      walk(full, rel);
    } else if (!expected.has(rel) && !allowExtra.has(rel)) {
      console.log('  ✖ manifest: มีไฟล์เกินมา ' + rel);
      fail++;
    }
  }
}
walk(webDir, '');
if (pass) console.log('  ✔ manifest: ไฟล์ตรงกัน ' + pass + ' ไฟล์');
if (!fail) console.log('  ✔ manifest: ไม่มีไฟล์แปลกปลอม/ถูกแก้ไข');
process.exit(fail ? 1 : 0);
NODE
      if [ $? -eq 0 ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); fi
    else
      warn "ไม่พบ manifest ($MANIFEST) — ข้ามการตรวจ SHA256 (จะถูกสร้างตอน deploy)"
    fi

    # ไฟล์อันตราย/ไฟล์ debug ใน public_html
    SUSP="$(find "$WEB_DIR" -type f \( -iname '*.php' -o -iname '*.phtml' -o -iname '*.cgi' -o -iname '*.pl' -o -iname '*.py' -o -iname '*.sh' -o -iname '*.exe' -o -iname '*.bat' \) 2>/dev/null || true)"
    if [ -n "$SUSP" ]; then
      bad "พบไฟล์อันตรายใน public_html:"
      printf '%s\n' "$SUSP" | head -10 | sed 's/^/      /'
    else
      ok "ไม่มีไฟล์ php/cgi/sh/pl แปลกปลอมใน public_html"
    fi
    for f in p2deploy-report.txt p2diag.txt p2discover.txt p2deploy-log.txt p2backup-report.txt; do
      if [ -e "$WEB_DIR/$f" ]; then bad "พบไฟล์ debug ที่ไม่ควรอยู่ใน public_html: $f"; fi
    done
    [ -z "$(find "$WEB_DIR" -maxdepth 1 -type f -name 'p2*.txt' 2>/dev/null)" ] && ok "ไม่มีไฟล์รายงาน p2*.txt ใน public_html"

    # HTML: external script / meta refresh / base
    P2_CHECK_INDEX="$WEB_DIR/index.html" node <<'NODE'
const fs = require('fs');
const file = process.env.P2_CHECK_INDEX;
if (!fs.existsSync(file)) process.exit(0);
const html = fs.readFileSync(file, 'utf8');
const errors = [];
if (/<base\b/i.test(html)) errors.push('พบ <base> tag');
if (/http-equiv\s*=\s*["']?refresh/i.test(html)) errors.push('พบ meta refresh');
for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
  const tag = m[0];
  const src = (tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
  if (!/^\/assets\/[^"']+\.js/i.test(src)) errors.push('script ไม่อยู่ใน /assets/: ' + tag.slice(0, 100));
}
for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
  let host = '';
  try { host = new URL(m[1]).hostname.toLowerCase(); } catch (e) {}
  const allowed = ['fonts.googleapis.com', 'fonts.gstatic.com', 'www.phrae2.go.th'];
  if (!allowed.includes(host)) errors.push('external URL ไม่อยู่ใน allowlist: ' + m[1]);
}
if (errors.length) {
  for (const e of errors) console.log('  ✖ index.html: ' + e);
  process.exit(1);
}
console.log('  ✔ index.html: script/link ปลอดภัย ไม่มี redirect/base แปลกปลอม');
NODE
    if [ $? -eq 0 ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); fi

    # .htaccess
    HTC="$WEB_DIR/.htaccess"
    if [ -f "$HTC" ]; then
      if grep -Eiq '<script|auto_prepend_file|auto_append_file|AddHandler[[:space:]]+.*php|SetHandler[[:space:]]+.*php' "$HTC"; then
        bad ".htaccess มี directive ที่น่าสงสัย (script/php handler)"
      elif grep -Eiq 'php_value|php_flag' "$HTC"; then
        warn ".htaccess มี php_value/php_flag — ตรวจสอบว่าเป็นค่าที่ตั้งใจ (ไม่ใช่ของแทรก)"
      else
        ok ".htaccess ไม่มี directive อันตราย"
      fi
      BAD_REDIR="$(grep -Ein '(Redirect|RedirectMatch|ErrorDocument|RewriteRule).*(https?:)?//' "$HTC" | grep -Eiv 'p2-smart\.phrae2\.go\.th|www\.phrae2\.go\.th|%\{HTTP_HOST\}|%\{SERVER_NAME\}' || true)"
      if [ -n "$BAD_REDIR" ]; then
        bad ".htaccess มี redirect/rewrite ไปเว็บภายนอก:"
        printf '%s\n' "$BAD_REDIR" | head -10 | sed 's/^/      /'
      else
        ok ".htaccess ไม่มี redirect ไปเว็บภายนอก"
      fi
      if grep -q '# >>> P2-SMART security headers >>>' "$HTC" && grep -q 'Content-Security-Policy' "$HTC"; then
        ok ".htaccess มี security headers (CSP) ของระบบ"
      else
        bad ".htaccess ไม่มีบล็อก P2-SMART security headers — ยังไม่ได้ deploy รุ่นใหม่?"
      fi
    fi
  fi
fi

# ---------- 4) Uploads ----------
section "4) ไฟล์อัปโหลด (uploads)"
UPLOADS="$APP_DIR/backend/public/uploads"
if [ -d "$UPLOADS" ]; then
  BAD_UP="$(find "$UPLOADS" -type f \( -iname '*.php' -o -iname '*.phtml' -o -iname '*.html' -o -iname '*.htm' -o -iname '*.svg' -o -iname '*.js' -o -iname '*.mjs' -o -iname '*.cgi' -o -iname '*.sh' -o -iname '.htaccess' \) 2>/dev/null || true)"
  if [ -n "$BAD_UP" ]; then
    warn "พบไฟล์ที่อาจถูกเปิดเป็นหน้าเว็บได้ใน uploads (ระบบบังคับดาวน์โหลดอยู่แล้ว แต่ควรตรวจ/ลบ):"
    printf '%s\n' "$BAD_UP" | head -20 | sed 's/^/      /'
  else
    ok "uploads ไม่มีไฟล์ html/svg/js/php"
  fi
else
  warn "ไม่พบโฟลเดอร์ uploads"
fi

# ---------- 5) Cron / SSH (แจ้งเตือน) ----------
section "5) Cron / SSH (ตรวจด้วยตาเพิ่มเติม)"
if command -v crontab >/dev/null 2>&1; then
  CRON="$(crontab -l 2>/dev/null || true)"
  if printf '%s\n' "$CRON" | grep -Eiq 'curl|wget|base64|/dev/tcp|node[[:space:]]+-e|python|perl|eval'; then
    warn "crontab มีคำสั่งที่ควรตรวจสอบ:"
    printf '%s\n' "$CRON" | grep -Ei 'curl|wget|base64|/dev/tcp|node[[:space:]]+-e|python|perl|eval' | head -10 | sed 's/^/      /'
  else
    ok "crontab ไม่พบคำสั่งดาวน์โหลด/รันโค้ดที่น่าสงสัย"
  fi
else
  warn "ไม่พบคำสั่ง crontab — ตรวจด้วยมือ"
fi
if [ -f "$HOME/.ssh/authorized_keys" ]; then
  AK="$(grep -cvE '^\s*(#|$)' "$HOME/.ssh/authorized_keys" || true)"
  ok "authorized_keys มี $AK รายการ (กรุณาเปิดตรวจว่าเป็น key ของทีมงานทั้งหมด)"
else
  warn "ไม่พบ ~/.ssh/authorized_keys"
fi

# ---------- 6) HTTP headers (ถ้าระบุ --url) ----------
if [ -n "$URL" ]; then
  section "6) ตรวจเว็บจริง: $URL"
  if ! command -v curl >/dev/null 2>&1; then
    warn "ไม่พบ curl — ข้ามการตรวจ HTTP"
  else
    TMP_H="$(mktemp)"
    TMP_B="$(mktemp)"
    CODE="$(curl -sS -L --max-time 15 -D "$TMP_H" -o "$TMP_B" -w '%{http_code}' "$URL" 2>/dev/null || echo 000)"
    if [ "$CODE" = "200" ]; then ok "GET $URL → 200"; else bad "GET $URL → $CODE"; fi
    HEADERS="$(tr -d '\r' < "$TMP_H")"
    printf '%s\n' "$HEADERS" | grep -Eiq '^content-security-policy:.*default-src' && ok "มี Content-Security-Policy" || bad "ไม่มี Content-Security-Policy"
    printf '%s\n' "$HEADERS" | grep -Eiq '^x-content-type-options:[[:space:]]*nosniff' && ok "มี X-Content-Type-Options: nosniff" || bad "ไม่มี X-Content-Type-Options: nosniff"
    printf '%s\n' "$HEADERS" | grep -Eiq '^x-frame-options:' && ok "มี X-Frame-Options" || bad "ไม่มี X-Frame-Options"
    printf '%s\n' "$HEADERS" | grep -Eiq '^referrer-policy:' && ok "มี Referrer-Policy" || bad "ไม่มี Referrer-Policy"
    if grep -Eiq '<script[^>]+src=["'"'"']https?://|http-equiv=["'"'"']?refresh|<base\b' "$TMP_B"; then
      bad "HTML ที่เสิร์ฟมี script ภายนอก / meta refresh / base"
    else
      ok "HTML ที่เสิร์ฟไม่มี script ภายนอก/redirect แปลกปลอม"
    fi
    rm -f "$TMP_H" "$TMP_B"
  fi
fi

echo ""
echo "=================================================="
echo "ผ่าน $PASS · แจ้งเตือน $WARN · ไม่ผ่าน $FAIL"
echo "=================================================="
[ "$FAIL" -eq 0 ]
