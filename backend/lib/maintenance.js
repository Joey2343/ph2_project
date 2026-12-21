'use strict';
/**
 * ตัวช่วยสำหรับหน้าผู้ดูแลระบบ "ความปลอดภัย & สำรองข้อมูล"
 *   · อ่านรายการ backup จากโฟลเดอร์ (ไม่คืนเนื้อหา .env หรือรหัสผ่าน)
 *   · เรียก scripts/backup.sh · rollback.sh · security-check.sh · incident-scan.sh แบบไม่ผ่าน shell
 *   · มีโหมด dry-run สำหรับเทสต์ (P2_MAINTENANCE_DRY_RUN=1)
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const MAX_OUTPUT = 200000;
const DEFAULT_TIMEOUT_MS = 180000;

function appDir() {
  return process.env.P2_APP_DIR || path.resolve(__dirname, '..', '..');
}
function webDir(app) {
  return process.env.P2_WEB_DIR || path.resolve(app || appDir(), '..', 'public_html');
}
function backupRoot() {
  return process.env.P2_BACKUP_ROOT || path.join(os.homedir(), 'p2-backups');
}
function dryRun() {
  return String(process.env.P2_MAINTENANCE_DRY_RUN || '') === '1';
}
function siteUrl() {
  return String(process.env.P2_SITE_URL || 'https://p2-smart.phrae2.go.th').replace(/\/+$/, '');
}
function bashBin() {
  if (process.env.P2_BASH_BIN) return process.env.P2_BASH_BIN;
  if (process.platform === 'win32') return 'bash';
  return fs.existsSync('/bin/bash') ? '/bin/bash' : 'bash';
}
function scriptAvailable(name) {
  try { return fs.existsSync(path.join(appDir(), 'scripts', name)); } catch (e) { return false; }
}
function isValidSnapshotName(name) {
  const s = String(name || '').trim();
  return s === 'latest' || /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(s);
}
function normalizeMode(mode) {
  const s = String(mode || '').trim();
  return ['all', 'data', 'code'].includes(s) ? s : '';
}

/** กำลังรันอยู่ใต้ pm2 หรือไม่ (ใช้ตัดสินว่าจะสั่ง restart หลัง rollback หรือไม่) */
function underPm2() {
  return process.env.pm_id !== undefined || !!process.env.PM2_HOME;
}

/** สั่ง pm2 restart หลังตอบ response (กัน connection หลุดก่อนได้รับผลลัพธ์) */
function schedulePm2Restart(delayMs = 2500) {
  if (String(process.env.P2_ROLLBACK_RESTART || '') === '0') return false;
  if (!underPm2()) return false;
  const t = setTimeout(() => {
    try {
      const child = spawn('pm2', ['restart', 'ph2-api', '--update-env'], {
        detached: true,
        stdio: 'ignore',
        env: process.env,
        windowsHide: true,
      });
      child.on('error', () => {});
      child.unref();
    } catch (e) { /* ignore */ }
  }, delayMs);
  if (t.unref) t.unref();
  return true;
}

function parseMeta(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^([a-zA-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

/** รายการ backup (ใหม่สุดก่อน) — อ่านเฉพาะ meta และสถิติไฟล์ ไม่มีข้อมูลลับ */
function listBackups(root) {
  const base = root || backupRoot();
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (!/^\d{8}-\d{6}/.test(e.name)) continue;
    const dir = path.join(base, e.name);
    let meta = {};
    try { meta = parseMeta(fs.readFileSync(path.join(dir, 'meta.env'), 'utf8')); } catch (err) { meta = {}; }
    let sizeBytes = 0;
    let files = [];
    try {
      files = fs.readdirSync(dir);
      for (const f of files) {
        try { const st = fs.statSync(path.join(dir, f)); if (st.isFile()) sizeBytes += st.size; } catch (err) { /* ignore */ }
      }
    } catch (err) { /* ignore */ }
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(dir).mtimeMs; } catch (err) { /* ignore */ }
    const codeArchive = files.find((f) => /^code-[0-9a-f]{6,}\.tar\.gz$/i.test(f)) || '';
    out.push({
      name: e.name,
      createdAt: meta.created_at || '',
      label: meta.label || '',
      gitHead: meta.git_head || '',
      prevCommit: meta.prev_commit || '',
      dbName: meta.db_name || '',
      hasDb: files.includes('db.sql.gz'),
      hasUploads: files.includes('uploads.tar.gz'),
      hasHtml: files.includes('public_html.tar.gz'),
      hasEnv: files.includes('backend.env'),
      codeArchive,
      sizeBytes,
      mtimeMs,
    });
  }
  out.sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
  return out;
}

/**
 * ลบชุดสำรองข้อมูล 1 ชุด (โฟลเดอร์จริงใน backup root)
 *   · ปฏิเสธ 'latest' / ชื่อไม่ใช่รูปแบบ timestamp / path traversal / symlink
 *   · หลังลบจะอัปเดต symlink latest ไปยังชุดที่ใหม่ที่สุดที่ยังเหลือ (หรือลบถ้าไม่เหลือ)
 */
function deleteBackup(name, root) {
  const base = path.resolve(root || backupRoot());
  const n = String(name || '').trim();
  if (!isValidSnapshotName(n) || n === 'latest' || !/^\d{8}-\d{6}/.test(n)) {
    return { ok: false, code: 400, error: 'ชื่อชุดสำรองไม่ถูกต้อง' };
  }
  const target = path.resolve(base, n);
  if (path.dirname(target) !== base) {
    return { ok: false, code: 400, error: 'ชื่อชุดสำรองไม่ถูกต้อง' };
  }
  let st = null;
  try { st = fs.lstatSync(target); } catch (e) { return { ok: false, code: 404, error: 'ไม่พบชุดสำรองที่เลือก' }; }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    return { ok: false, code: 400, error: 'รายการนี้ไม่ใช่โฟลเดอร์ชุดสำรอง' };
  }
  try {
    fs.rmSync(target, { recursive: true, force: false });
  } catch (e) {
    return { ok: false, code: 500, error: 'ลบไฟล์ชุดสำรองไม่สำเร็จ: ' + e.message };
  }
  const remaining = listBackups(base);
  const latestPath = path.join(base, 'latest');
  try {
    let ls = null;
    try { ls = fs.lstatSync(latestPath); } catch (e) { ls = null; }
    if (ls && (ls.isSymbolicLink() || ls.isFile())) fs.unlinkSync(latestPath);
    if (remaining.length) {
      try { fs.symlinkSync(remaining[0].name, latestPath, 'dir'); } catch (e) { /* Windows ไม่มีสิทธิ์ symlink */ }
    }
  } catch (e) { /* ignore */ }
  return {
    ok: true,
    deleted: n,
    latestBackup: remaining.length ? remaining[0].name : '',
    remaining: remaining.length,
  };
}

function readDeployReport(root) {
  try {
    const file = path.join(root || backupRoot(), 'deploy-report.txt');
    const text = fs.readFileSync(file, 'utf8');
    return text.length > 30000 ? text.slice(-30000) : text;
  } catch (e) { return ''; }
}

/** ผลการตรวจเหตุฉุกเฉินล่าสุด (เก็บนอก public_html สิทธิ์ 600) */
function readIncidentReport(root) {
  try {
    const file = path.join(root || backupRoot(), 'last-incident-scan.txt');
    const text = fs.readFileSync(file, 'utf8');
    return text.length > 30000 ? text.slice(-30000) : text;
  } catch (e) { return ''; }
}

function writeIncidentReport(text, root) {
  const base = root || backupRoot();
  try {
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    const file = path.join(base, 'last-incident-scan.txt');
    fs.writeFileSync(file, String(text || '').slice(-180000), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch (e) { /* ignore on Windows */ }
    return true;
  } catch (e) {
    return false;
  }
}

function overview() {
  const root = backupRoot();
  const app = appDir();
  const backups = listBackups(root);
  return {
    dryRun: dryRun(),
    siteUrl: siteUrl(),
    backups,
    latestBackup: backups.length ? backups[0].name : '',
    report: readDeployReport(root),
    incidentReport: readIncidentReport(root),
    manifestExists: (() => { try { return fs.existsSync(path.join(root, 'deploy-manifest.sha256')); } catch (e) { return false; } })(),
    scripts: {
      backup: scriptAvailable('backup.sh'),
      rollback: scriptAvailable('rollback.sh'),
      securityCheck: scriptAvailable('security-check.sh'),
      incidentScan: scriptAvailable('incident-scan.sh'),
    },
    platform: process.platform,
    manifestPath: path.join(root, 'deploy-manifest.sha256'),
    appDir: app,
    webDir: webDir(app),
  };
}

/**
 * รันสคริปต์ใน scripts/ โดยตรง (ไม่ผ่าน shell — กัน command injection)
 * @returns {Promise<{ok:boolean, code:number, stdout:string, stderr:string, timedOut:boolean, durationMs:number, dryRun?:boolean}>}
 */
function runScript(scriptName, args = [], opts = {}) {
  const allowed = ['backup.sh', 'rollback.sh', 'security-check.sh', 'incident-scan.sh'];
  if (!allowed.includes(scriptName)) {
    return Promise.resolve({ ok: false, code: 400, stdout: '', stderr: 'สคริปต์นี้ไม่ได้รับอนุญาต', timedOut: false, durationMs: 0 });
  }
  const safeArgs = (Array.isArray(args) ? args : []).map((x) => String(x));
  if (dryRun()) {
    return Promise.resolve({
      ok: true,
      dryRun: true,
      code: 0,
      stdout: `[dry-run] ${scriptName} ${safeArgs.join(' ')}`.trim(),
      stderr: '',
      timedOut: false,
      durationMs: 0,
    });
  }
  const app = appDir();
  const scriptPath = path.join(app, 'scripts', scriptName);
  if (!fs.existsSync(scriptPath)) {
    return Promise.resolve({ ok: false, code: 127, stdout: '', stderr: `ไม่พบสคริปต์ scripts/${scriptName}`, timedOut: false, durationMs: 0 });
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let done = false;
    let timer = null;
    let child = null;
    const append = (which, chunk) => {
      const text = chunk.toString('utf8');
      if (which === 'out') {
        if (stdout.length < MAX_OUTPUT) stdout += text.slice(0, MAX_OUTPUT - stdout.length);
        else truncated = true;
      } else if (stderr.length < MAX_OUTPUT) stderr += text.slice(0, MAX_OUTPUT - stderr.length);
      else truncated = true;
    };
    const finish = (res) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({
        ok: !!res.ok,
        code: typeof res.code === 'number' ? res.code : -1,
        signal: res.signal || null,
        timedOut: !!res.timedOut,
        dryRun: false,
        stdout: stdout + (truncated ? '\n...[ข้อความยาวเกิน ตัดการแสดงผล]' : ''),
        stderr: stderr + (truncated ? '\n...[ข้อความยาวเกิน ตัดการแสดงผล]' : ''),
        durationMs: Date.now() - started,
      });
    };
    try {
      child = spawn(bashBin(), [scriptPath, ...safeArgs], {
        cwd: app,
        env: {
          ...process.env,
          P2_APP_DIR: app,
          P2_WEB_DIR: webDir(app),
          P2_BACKUP_ROOT: backupRoot(),
          ...(opts.env || {}),
        },
        windowsHide: true,
      });
    } catch (e) {
      resolve({ ok: false, code: -1, stdout: '', stderr: 'เรียกสคริปต์ไม่สำเร็จ: ' + e.message, timedOut: false, dryRun: false, durationMs: Date.now() - started });
      return;
    }
    child.stdout.on('data', (d) => append('out', d));
    child.stderr.on('data', (d) => append('err', d));
    child.on('error', (e) => finish({ ok: false, code: -1, stderr: e.message }));
    child.on('close', (code, signal) => finish({ ok: code === 0, code: code === null ? -1 : code, signal }));
    timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch (e) { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } }, 3000).unref?.();
      finish({ ok: false, code: -1, timedOut: true, stderr: 'หมดเวลารอสคริปต์ (timeout)' });
    }, timeoutMs);
    if (timer.unref) timer.unref();
  });
}

module.exports = {
  appDir,
  webDir,
  backupRoot,
  dryRun,
  siteUrl,
  bashBin,
  scriptAvailable,
  isValidSnapshotName,
  normalizeMode,
  underPm2,
  schedulePm2Restart,
  parseMeta,
  listBackups,
  deleteBackup,
  readDeployReport,
  readIncidentReport,
  writeIncidentReport,
  overview,
  runScript,
};
