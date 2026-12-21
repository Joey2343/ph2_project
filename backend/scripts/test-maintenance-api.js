'use strict';
/**
 * ทดสอบ API หน้าผู้ดูแลระบบ "ความปลอดภัย & สำรองข้อมูล"
 *   · helper: listBackups / isValidSnapshotName / dry-run runner
 *   · API: ต้องเป็น admin เท่านั้น, status, backup, security-check, rollback validation, clear-sessions
 * ⚠️ test server รันด้วย P2_MAINTENANCE_DRY_RUN=1 → ไม่สั่งสคริปต์จริง
 * ใช้: node scripts/test-maintenance-api.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const maintenance = require(path.join(__dirname, '..', 'lib', 'maintenance.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}
const jget = async (p, cookie) => {
  const res = await fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jpost = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}),
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jdel = async (p, cookie) => {
  const res = await fetch(BASE + p, { method: 'DELETE', headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  /* ── unit helper ───────────────────────────────────────────────── */
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'p2maint-'));
  try {
    const mkSnap = (name, meta, files = []) => {
      const d = path.join(tmpRoot, name);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'meta.env'), Object.entries(meta).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
      fs.writeFileSync(path.join(d, 'backend.env'), 'DATABASE_URL=mysql://secret\n');
      for (const f of files) fs.writeFileSync(path.join(d, f), 'x');
      return d;
    };
    mkSnap('20261220-020000-pre-deploy', { created_at: '2026-12-20T02:00:00+07:00', label: 'pre-deploy', git_head: 'aaaa1111', prev_commit: 'bbbb2222', db_name: 'admin_ph2' }, ['db.sql.gz']);
    mkSnap('20261221-030000-manual', { created_at: '2026-12-21T03:00:00+07:00', label: 'manual', git_head: 'cccc3333', prev_commit: '', db_name: 'admin_ph2' }, ['db.sql.gz', 'uploads.tar.gz', 'public_html.tar.gz', 'code-aaaa1111.tar.gz']);
    const list = maintenance.listBackups(tmpRoot);
    check(list.length === 2 && list[0].name === '20261221-030000-manual' && list[1].name === '20261220-020000-pre-deploy',
      'listBackups: เรียงใหม่สุดก่อน และอ่าน meta ได้', JSON.stringify(list.map((x) => x.name)));
    check(list[0] && list[0].hasDb && list[0].hasUploads && list[0].hasHtml && list[0].codeArchive === 'code-aaaa1111.tar.gz',
      'listBackups: บอกไฟล์ที่มีในชุดสำรองได้');
    check(!JSON.stringify(list).includes('DATABASE_URL') && !JSON.stringify(list).includes('secret'),
      'listBackups: ไม่คืนข้อมูลลับจาก backend.env');

    check(maintenance.isValidSnapshotName('20261221-030000-manual') && maintenance.isValidSnapshotName('latest') &&
      !maintenance.isValidSnapshotName('../evil') && !maintenance.isValidSnapshotName('a/b') &&
      !maintenance.isValidSnapshotName('x;rm -rf /'),
      'isValidSnapshotName: กัน path traversal/อักขระอันตราย');
    check(maintenance.normalizeMode('all') === 'all' && maintenance.normalizeMode('data') === 'data' &&
      maintenance.normalizeMode('code') === 'code' && maintenance.normalizeMode('drop') === '',
      'normalizeMode: รับเฉพาะ all/data/code');

    // ลบชุดสำรองข้อมูล (deleteBackup)
    const toDel = mkSnap('20261222-050000-to-delete', { created_at: '2026-12-22T05:00:00+07:00', label: 'old', git_head: 'dddd4444' }, ['db.sql.gz', 'uploads.tar.gz']);
    check(!maintenance.deleteBackup('latest', tmpRoot).ok &&
      !maintenance.deleteBackup('../20261222-050000-to-delete', tmpRoot).ok &&
      !maintenance.deleteBackup('not-a-snapshot', tmpRoot).ok,
      'deleteBackup: ปฏิเสธ latest/path traversal/ชื่อผิดรูปแบบ');
    const notFoundDel = maintenance.deleteBackup('20200101-000000-nope', tmpRoot);
    check(!notFoundDel.ok && notFoundDel.code === 404, 'deleteBackup: ชุดที่ไม่มีอยู่ → 404');
    const afterDel = maintenance.deleteBackup('20261222-050000-to-delete', tmpRoot);
    check(afterDel.ok && afterDel.deleted === '20261222-050000-to-delete' && afterDel.remaining === 2 &&
      !fs.existsSync(toDel) && !fs.existsSync(path.join(toDel, 'db.sql.gz')),
      'deleteBackup: ลบโฟลเดอร์ชุดสำรองออกจากดิสก์จริง และเหลือชุดอื่นครบ',
      JSON.stringify(afterDel));
    check(maintenance.listBackups(tmpRoot).every((x) => x.name !== '20261222-050000-to-delete'),
      'deleteBackup: รายการหลังลบไม่มีชุดที่ลบแล้ว');

    process.env.P2_MAINTENANCE_DRY_RUN = '1';
    const dry = await maintenance.runScript('backup.sh', ['--label', 'test']);
    check(dry.ok && dry.dryRun && dry.stdout.includes('backup.sh') && dry.stdout.includes('--label test'),
      'runScript dry-run: คืนผลลัพธ์จำลองโดยไม่รันสคริปต์จริง', JSON.stringify(dry));
    const dryScan = await maintenance.runScript('incident-scan.sh', []);
    check(dryScan.ok && dryScan.dryRun && dryScan.stdout.includes('incident-scan.sh'),
      'runScript dry-run: อนุญาต incident-scan.sh โดยไม่รันสคริปต์จริง', JSON.stringify(dryScan));
    delete process.env.P2_MAINTENANCE_DRY_RUN;
    const badScript = await maintenance.runScript('rm.sh', []);
    check(!badScript.ok && badScript.code === 400, 'runScript: ปฏิเสธสคริปต์ที่ไม่อยู่ใน allowlist');
    const repOk = maintenance.writeIncidentReport('hello incident', tmpRoot) &&
      maintenance.readIncidentReport(tmpRoot).includes('hello incident');
    check(repOk, 'writeIncidentReport/readIncidentReport: อ่าน-เขียนรายงานใน backup root');
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  /* ── Telegram แจ้งเตือนความปลอดภัย (ไม่ส่งจริง) ────────────────── */
  const telegram = require(path.join(__dirname, '..', 'lib', 'telegram.js'));
  const alertText = telegram.incidentScanAlertText({
    stdout: '  ✖ พบไฟล์ php แปลกปลอม\n  ⚠ authorized_keys มี 1 key\nสรุปผลตรวจเหตุฉุกเฉิน: ผ่าน 3 · แจ้งเตือน 1 · ผิดปกติ 1',
  });
  check(typeof telegram.notifyIncidentScan === 'function' &&
    alertText.includes('P2-SMART') && alertText.includes('✖ พบไฟล์ php แปลกปลอม') &&
    alertText.includes('สรุป: ผ่าน 3'),
    'telegram: incidentScanAlertText สร้างข้อความแจ้งเตือนพร้อมสรุป/รายการที่พบ');
  const prevTgDisabled = process.env.TELEGRAM_DISABLED;
  process.env.TELEGRAM_DISABLED = '1';
  const sentDisabled = await telegram.notifyAdmins('__test__');
  const sentIncidentDisabled = await telegram.notifyIncidentScan({ stdout: '✖ test\nสรุปผลตรวจเหตุฉุกเฉิน: ผ่าน 0 · แจ้งเตือน 0 · ผิดปกติ 1' });
  if (prevTgDisabled === undefined) delete process.env.TELEGRAM_DISABLED;
  else process.env.TELEGRAM_DISABLED = prevTgDisabled;
  check(sentDisabled === 0 && sentIncidentDisabled === 0,
    'telegram: TELEGRAM_DISABLED=1 ทำให้ notifyAdmins/notifyIncidentScan ไม่ส่งจริง');

  /* ── live API (dry-run) ────────────────────────────────────────── */
  const adminRow = await db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1").get();
  const normalRow = await db.prepare("SELECT id FROM users WHERE role != 'admin' AND status = 'active' ORDER BY id LIMIT 1").get();
  let adminCookie = '';
  let normalCookie = '';
  let tempTokens = [];
  try {
    adminCookie = 'sid=' + (await auth.newSession(adminRow.id));
    if (normalRow) normalCookie = 'sid=' + (await auth.newSession(normalRow.id));

    const noAuth = await jget('/api/maintenance/status', '');
    check(noAuth.status === 401, `GET /maintenance/status ไม่ล็อกอิน → 401 (ได้ ${noAuth.status})`);
    if (normalCookie) {
      const forbidden = await jget('/api/maintenance/status', normalCookie);
      check(forbidden.status === 403, `GET /maintenance/status ผู้ใช้ทั่วไป → 403 (ได้ ${forbidden.status})`);
      const forbBackup = await jpost('/api/maintenance/backup', normalCookie, {});
      check(forbBackup.status === 403, `POST /maintenance/backup ผู้ใช้ทั่วไป → 403 (ได้ ${forbBackup.status})`);
      const forbScan = await jpost('/api/maintenance/incident-scan', normalCookie, {});
      check(forbScan.status === 403, `POST /maintenance/incident-scan ผู้ใช้ทั่วไป → 403 (ได้ ${forbScan.status})`);
      const forbDel = await jdel('/api/maintenance/backups/20261221-030000-manual', normalCookie);
      check(forbDel.status === 403, `DELETE /maintenance/backups/:name ผู้ใช้ทั่วไป → 403 (ได้ ${forbDel.status})`);
    } else {
      console.log('  – ข้าม: ไม่มีผู้ใช้ทั่วไปในฐานข้อมูล');
    }

    const st = await jget('/api/maintenance/status', adminCookie);
    check(st.status === 200 && Array.isArray(st.body && st.body.backups) &&
      st.body.scripts && typeof st.body.scripts.backup === 'boolean' &&
      typeof st.body.scripts.incidentScan === 'boolean' &&
      st.body.dryRun === true,
      'GET /maintenance/status (admin) → 200 มี backups/scripts/dryRun', JSON.stringify(st.body).slice(0, 240));

    const bk = await jpost('/api/maintenance/backup', adminCookie, {});
    check(bk.status === 200 && bk.body && bk.body.ok === true && bk.body.result && bk.body.result.dryRun === true &&
      String(bk.body.result.stdout).includes('backup.sh'),
      'POST /maintenance/backup (dry-run) → 200 ok + log', JSON.stringify(bk.body).slice(0, 260));

    const sc = await jpost('/api/maintenance/security-check', adminCookie, { online: true });
    check(sc.status === 200 && sc.body && sc.body.ok === true && sc.body.online === true &&
      String(sc.body.result && sc.body.result.stdout).includes('security-check.sh') &&
      String(sc.body.result && sc.body.result.stdout).includes('--url'),
      'POST /maintenance/security-check online → ส่ง --url ให้สคริปต์', JSON.stringify(sc.body).slice(0, 260));

    const iscn = await jpost('/api/maintenance/incident-scan', adminCookie, {});
    check(iscn.status === 200 && iscn.body && iscn.body.ok === true && iscn.body.dryRun === true &&
      iscn.body.notified === 0 &&
      String(iscn.body.result && iscn.body.result.stdout).includes('incident-scan.sh'),
      'POST /maintenance/incident-scan (dry-run) → 200 ok + log (ไม่ส่ง Telegram/ไม่เขียนรายงานจริง)',
      JSON.stringify(iscn.body).slice(0, 260));

    const rbBad = await jpost('/api/maintenance/rollback', adminCookie, { snapshot: 'latest', mode: 'all', confirm: 'no' });
    check(rbBad.status === 400, `rollback ไม่ยืนยัน → 400 (ได้ ${rbBad.status})`, JSON.stringify(rbBad.body));
    const rbPath = await jpost('/api/maintenance/rollback', adminCookie, { snapshot: '../etc', mode: 'all', confirm: 'ROLLBACK' });
    check(rbPath.status === 400, `rollback snapshot ผิดรูปแบบ → 400 (ได้ ${rbPath.status})`, JSON.stringify(rbPath.body));
    const rbMode = await jpost('/api/maintenance/rollback', adminCookie, { snapshot: 'latest', mode: 'drop', confirm: 'ROLLBACK' });
    check(rbMode.status === 400, `rollback mode ผิด → 400 (ได้ ${rbMode.status})`, JSON.stringify(rbMode.body));
    const rbOk = await jpost('/api/maintenance/rollback', adminCookie, { snapshot: 'latest', mode: 'all', confirm: 'ROLLBACK' });
    check(rbOk.status === 200 && rbOk.body && rbOk.body.ok === true &&
      String(rbOk.body.result && rbOk.body.result.stdout).includes('rollback.sh') &&
      String(rbOk.body.result && rbOk.body.result.stdout).includes('--all') &&
      String(rbOk.body.result && rbOk.body.result.stdout).includes('--no-restart'),
      'rollback (dry-run) → ส่ง --all --yes --no-restart ให้สคริปต์', JSON.stringify(rbOk.body).slice(0, 260));

    const delLatest = await jdel('/api/maintenance/backups/latest', adminCookie);
    check(delLatest.status === 400, `DELETE backup latest → 400 (ได้ ${delLatest.status})`, JSON.stringify(delLatest.body));
    const delMissing = await jdel('/api/maintenance/backups/20200101-000000-nope', adminCookie);
    check(delMissing.status === 404, `DELETE backup ที่ไม่มีอยู่ → 404 (ได้ ${delMissing.status})`, JSON.stringify(delMissing.body));

    // clear-sessions: สร้าง session ของผู้ใช้ทั่วไปแล้วสั่งล้าง (ต้องไม่ลบ session ปัจจุบันของ admin)
    if (normalRow) {
      const dummyToken = await auth.newSession(normalRow.id);
      tempTokens.push(dummyToken);
      const cs = await jpost('/api/maintenance/clear-sessions', adminCookie, {});
      check(cs.status === 200 && cs.body && cs.body.ok === true && Number(cs.body.deleted) >= 1,
        'POST /maintenance/clear-sessions → ลบ session เครื่องอื่น', JSON.stringify(cs.body));
      const still = await auth.getSessionUser(dummyToken);
      check(!still, 'session เครื่องอื่นถูกล้างจริง');
      const adminSid = adminCookie.replace(/^sid=/, '');
      const stillAdmin = await auth.getSessionUser(adminSid);
      check(!!stillAdmin && Number(stillAdmin.id) === Number(adminRow.id), 'session ของ admin ปัจจุบันยังใช้ได้');
    }
  } finally {
    try {
      const adminSid = adminCookie.replace(/^sid=/, '');
      for (const t of tempTokens) {
        try { await db.prepare('DELETE FROM sessions WHERE token = ?').run(t); } catch (e) { /* ignore */ }
      }
      if (adminSid) { try { await db.prepare('DELETE FROM sessions WHERE token = ?').run(adminSid); } catch (e) { /* ignore */ } }
      if (normalCookie) {
        const ns = normalCookie.replace(/^sid=/, '');
        try { await db.prepare('DELETE FROM sessions WHERE token = ?').run(ns); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('ทดสอบไม่จบ:', e && e.stack ? e.stack : e);
  process.exit(1);
});
