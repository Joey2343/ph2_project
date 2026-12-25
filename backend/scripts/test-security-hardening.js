'use strict';
/**
 * ทดสอบมาตรการป้องกันความปลอดภัย (Security Hardening)
 *   ① Security headers / CSP ถูกส่งจาก Express ทุก response
 *   ② Same-Origin Guard บล็อก POST จาก Origin ภายนอก → 403
 *   ③ Login rate limit: ผิดติดกันครบกำหนด → 429 + Retry-After
 *   ④ Cookie Secure เปิดเมื่ออยู่บนโดเมน HTTPS จริง แต่ไม่บังคับบน localhost
 *   ⑤ ไฟล์อัปโหลดที่อาจเป็นหน้าเว็บ (html/svg/js) ถูกบังคับดาวน์โหลดแทนการเปิดเป็นหน้าเว็บ
 *
 * ใช้: node scripts/test-security-hardening.js
 */
const path = require('path');
const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const security = require(path.join(__dirname, '..', 'lib', 'security.js'));

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const postJson = async (p, body, headers = {}) => {
  const res = await fetch(BASE + p, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
};

(async () => {
  console.log('');

  /* ── unit: CSP / cookie / rate helper ─────────────────────────── */
  check(security.CSP.includes("script-src 'self'") &&
    security.CSP.includes("frame-ancestors 'none'") &&
    security.CSP.includes('tile.openstreetmap.org') &&
    security.CSP.includes('router.project-osrm.org'),
    'CSP: อนุญาตเฉพาะสคริปต์ตัวเอง + แผนที่/OSRM และห้ามฝัง iframe',
    security.CSP);

  const reqLocal = { headers: { host: '127.0.0.1:3333' }, socket: {}, secure: false };
  const reqProd = { headers: { host: 'p2-smart.phrae2.go.th' }, socket: {}, secure: false };
  const reqHttps = { headers: { host: 'localhost', 'x-forwarded-proto': 'https' }, socket: {}, secure: false };
  check(security.cookieSecure(reqLocal) === false, 'cookie Secure = false บน localhost (dev/เทสต์)');
  check(security.cookieSecure(reqProd) === true, 'cookie Secure = true บนโดเมน production');
  check(security.cookieSecure(reqHttps) === true, 'cookie Secure = true เมื่อ X-Forwarded-Proto = https');

  security.resetAll();
  const fakeReq = { ip: '203.0.113.9', headers: {}, socket: {} };
  for (let i = 0; i < 7; i += 1) security.recordLoginFailure(fakeReq, 'SomeUser');
  check(security.loginBlocked(fakeReq, 'someuser') === null, 'ยังไม่ครบกำหนด → ยังล็อกอินได้');
  security.recordLoginFailure(fakeReq, 'SomeUser');
  const blk = security.loginBlocked(fakeReq, 'SOMEUSER');
  check(!!blk && blk.retryAfterSec > 0, 'ครบ 8 ครั้ง → ถูกจำกัดพร้อมเวลา Retry-After', JSON.stringify(blk));
  security.clearLoginFailures(fakeReq, 'someuser');
  check(security.loginBlocked(fakeReq, 'someuser') === null, 'ล็อกอินสำเร็จแล้วล้างจำนวนครั้งที่ผิด');

  /* ── live HTTP ─────────────────────────────────────────────────── */
  console.log('');
  console.log('① Security headers จาก Express');

  const home = await fetch(BASE + '/api/office');
  const h = home.headers;
  check(home.status === 200, 'GET /api/office → 200', `ได้ ${home.status}`);
  check((h.get('content-security-policy') || '').includes("default-src 'self'"), 'มี Content-Security-Policy: default-src self');
  check(h.get('x-content-type-options') === 'nosniff', 'มี X-Content-Type-Options: nosniff',
    String(h.get('x-content-type-options')));
  check(h.get('x-frame-options') === 'DENY', 'มี X-Frame-Options: DENY', String(h.get('x-frame-options')));
  check(typeof h.get('referrer-policy') === 'string' && h.get('referrer-policy').length > 0,
    'มี Referrer-Policy', String(h.get('referrer-policy')));
  check((h.get('permissions-policy') || '').includes('geolocation=(self)') &&
    (h.get('permissions-policy') || '').includes('camera=()'),
    'Permissions-Policy เปิด GPS ให้เว็บตัวเองแต่ปิดกล้อง/ไมค์', String(h.get('permissions-policy')));
  check(h.get('x-powered-by') === null, 'ซ่อน X-Powered-By');

  // Health check เบา ๆ ไม่แตะฐานข้อมูล (ใช้กับ watchdog/self-heal — ผู้ใช้สั่ง 25 ธ.ค. 2569)
  const healthRes = await fetch(BASE + '/api/health');
  const healthJson = await healthRes.json().catch(() => ({}));
  check(healthRes.status === 200 && healthJson.ok === true && healthJson.service === 'p2-smart' &&
    String(healthRes.headers.get('cache-control') || '').includes('no-store'),
    'GET /api/health → 200 { ok:true, service:p2-smart } + Cache-Control: no-store',
    JSON.stringify(healthJson));

  console.log('');
  console.log('② Same-Origin Guard (กัน CSRF จากเว็บอื่น)');

  const evil = await postJson('/api/auth/login', { username: 'zz_origin_evil', password: 'x' }, {
    Origin: 'https://evil.example',
  });
  check(evil.status === 403, `POST login จาก Origin ภายนอก → 403 (ได้ ${evil.status})`, JSON.stringify(evil.body));
  check(evil.body && String(evil.body.error || '').includes('Origin'), 'ข้อความแจ้งว่า Origin ไม่ตรง');

  const originSame = new URL(BASE).origin;
  const rateUser = `zz_sec_rate_${Date.now()}`;
  let last = null;
  let firstWrong = null;
  for (let i = 0; i < 8; i += 1) {
    last = await postJson('/api/auth/login', { username: rateUser, password: 'wrong-password' }, { Origin: originSame });
    if (i === 0) firstWrong = last;
  }
  check(firstWrong && firstWrong.status === 401, `POST login จาก Origin เดียวกันไม่ถูกบล็อก → 401 (ได้ ${firstWrong && firstWrong.status})`,
    JSON.stringify(firstWrong && firstWrong.body));
  check(last && last.status === 401, `ผิด 8 ครั้งแรก → 401 (ได้ ${last && last.status})`, JSON.stringify(last && last.body));

  console.log('');
  console.log('③ Login rate limit');

  const blocked = await postJson('/api/auth/login', { username: rateUser, password: 'wrong-password' }, { Origin: originSame });
  check(blocked.status === 429, `ครั้งที่ 9 ภายในเวลาที่กำหนด → 429 (ได้ ${blocked.status})`, JSON.stringify(blocked.body));
  check(!!blocked.headers.get('retry-after'), 'มี Retry-After header', String(blocked.headers.get('retry-after')));
  check(blocked.body && String(blocked.body.error || '').includes('หลายครั้ง'), 'ข้อความแจ้งว่าลองผิดหลายครั้ง');

  console.log('');
  console.log('④ ไฟล์อัปโหลดอันตรายถูกบังคับดาวน์โหลด');

  const upHtml = await fetch(BASE + '/uploads/staff/zz-not-exist.html');
  check(upHtml.headers.get('x-content-type-options') === 'nosniff', 'uploads: มี X-Content-Type-Options: nosniff');
  check(String(upHtml.headers.get('content-disposition') || '').toLowerCase().includes('attachment'),
    'uploads .html → Content-Disposition: attachment', String(upHtml.headers.get('content-disposition')));
  const upSvg = await fetch(BASE + '/uploads/staff/zz-not-exist.svg');
  check(String(upSvg.headers.get('content-disposition') || '').toLowerCase().includes('attachment'),
    'uploads .svg → Content-Disposition: attachment', String(upSvg.headers.get('content-disposition')));

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('ทดสอบไม่จบ:', e && e.stack ? e.stack : e);
  process.exit(1);
});
