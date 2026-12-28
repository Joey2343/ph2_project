'use strict';
/**
 * ทดสอบ "วันหยุดราชการ" (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 *   ① admin เพิ่ม/แก้ไข/ลบวันหยุดราชการได้ · non-admin ถูกปฏิเสธ 403
 *   ② วันเสาร์–อาทิตย์เป็นวันหยุดปกติ (เพิ่มไม่ได้ 400) · วันที่ผิดรูปแบบ/ชื่อว่าง 400 · ซ้ำ 409
 *   ③ GET /holidays?year=2573 คืนรายการของปี พ.ศ. นั้น
 *   ④ เมื่อกำหนดวันหยุด → clock-reminder ไม่ส่งข้อความเตือน (ตรวจ source + helper)
 *      และ absentStaffOn ไม่แสดง "ไม่ได้ลงชื่อปฏิบัติงาน" ในวันหยุด
 *
 * ใช้: node scripts/test-holidays.js
 */
const path = require('path');
const fs = require('fs');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const holidaysLib = require(path.join(__dirname, '..', 'lib', 'holidays.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const D1 = '2030-01-02'; // พุธ
const D2 = '2030-01-03'; // พฤหัสบดี
const SAT = '2030-01-05'; // เสาร์
const YEAR_BE = 2573; // 2030

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const jreq = async (method, p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jget = (p, c) => jreq('GET', p, c);
const jpost = (p, c, b) => jreq('POST', p, c, b);
const jput = (p, c, b) => jreq('PUT', p, c, b);
const jdel = (p, c) => jreq('DELETE', p, c);

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  let madeUser = 0;
  let madeHoliday = 0;

  try {
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const adminCookie = 'sid=' + (await auth.newSession(Number(admin.id)));

    const hash = await auth.hashPassword('Test1234**');
    const uInfo = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status, user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzholiday_${Date.now()}`, hash, 'นาย', 'ทดสอบ วันหยุด', 'เจ้าหน้าที่', 'สพป.แพร่ เขต 2', 'staff', 'active', 'office',
      '2026-12-01 09:00:00', '2026-12-01 09:00:00');
    madeUser = Number(uInfo.insertId);
    const userCookie = 'sid=' + (await auth.newSession(madeUser));

    await db.prepare('DELETE FROM holidays WHERE date IN (?,?,?,?)').run(D1, D2, SAT, '2030-01-06');

    console.log('');
    console.log('① helper วันที่ / วันหยุดสุดสัปดาห์');
    check(holidaysLib.isWeekendDate(SAT) === true && holidaysLib.isWeekendDate(D1) === false,
      'isWeekendDate: เสาร์–อาทิตย์ = true · วันธรรมดา = false');
    check(holidaysLib.isValidIsoDate('2030-02-30') === false && holidaysLib.isValidIsoDate(D1) === true,
      'isValidIsoDate: ปฏิเสธวันที่ไม่มีอยู่จริง (30 ก.พ.)');
    check((await holidaysLib.isPublicHoliday(D1)) === false, 'ยังไม่กำหนดวันหยุด → isPublicHoliday = false');

    console.log('');
    console.log('② สิทธิ์: เฉพาะ admin');
    check((await jget('/api/holidays?year=' + YEAR_BE, userCookie)).status === 403,
      'non-admin GET /holidays → 403');
    check((await jpost('/api/holidays', userCookie, { date: D1, name: 'x' })).status === 403,
      'non-admin POST /holidays → 403');
    check((await jget('/api/holidays?year=' + YEAR_BE, adminCookie)).status === 200,
      'admin GET /holidays → 200');

    console.log('');
    console.log('③ validation');
    check((await jpost('/api/holidays', adminCookie, { date: '2030-02-30', name: 'x' })).status === 400,
      'วันที่ไม่มีอยู่จริง → 400');
    check((await jpost('/api/holidays', adminCookie, { date: SAT, name: 'วันหยุด' })).status === 400,
      'วันเสาร์–อาทิตย์เป็นวันหยุดปกติ → 400');
    check((await jpost('/api/holidays', adminCookie, { date: D1, name: '   ' })).status === 400,
      'ชื่อวันหยุดว่าง → 400');

    console.log('');
    console.log('④ เพิ่ม / แก้ไข / ลบ');
    const add = await jpost('/api/holidays', adminCookie, { date: D1, name: 'วันทดสอบวันหยุด' });
    check(add.status === 200 && add.body && add.body.holiday && Number(add.body.holiday.id) > 0,
      'admin เพิ่มวันหยุด → 200', JSON.stringify(add.body));
    madeHoliday = add.body && add.body.holiday ? Number(add.body.holiday.id) : 0;

    const dup = await jpost('/api/holidays', adminCookie, { date: D1, name: 'ซ้ำ' });
    check(dup.status === 409, 'เพิ่มวันหยุดวันที่ซ้ำ → 409', JSON.stringify(dup.body));

    const list1 = await jget('/api/holidays?year=' + YEAR_BE, adminCookie);
    const h1 = ((list1.body && list1.body.holidays) || []).find((h) => h.date === D1);
    check(!!h1 && h1.name === 'วันทดสอบวันหยุด', 'GET ?year=2573 คืนวันหยุดที่เพิ่ม', JSON.stringify(list1.body));
    check((await holidaysLib.isPublicHoliday(D1)) === true, 'isPublicHoliday = true หลังเพิ่ม');
    check((await holidaysLib.isHolidayOrWeekend(SAT)) === true && (await holidaysLib.isHolidayOrWeekend(D1)) === true,
      'isHolidayOrWeekend: เสาร์/อาทิตย์ และวันหยุดราชการ = true');

    const rename = await jput('/api/holidays/' + madeHoliday, adminCookie, { name: 'วันทดสอบแก้ไขชื่อ' });
    check(rename.status === 200 && rename.body && rename.body.holiday && rename.body.holiday.name === 'วันทดสอบแก้ไขชื่อ',
      'admin แก้ไขชื่อวันหยุด → 200', JSON.stringify(rename.body));
    check((await jput('/api/holidays/' + madeHoliday, adminCookie, { name: '' })).status === 400,
      'แก้ไขชื่อเป็นค่าว่าง → 400');

    const otherYear = await jget('/api/holidays?year=' + (YEAR_BE + 1), adminCookie);
    check(!((otherYear.body && otherYear.body.holidays) || []).some((h) => h.date === D1),
      'GET ปีอื่นไม่ปนรายการของปีนี้');

    const del = await jdel('/api/holidays/' + madeHoliday, adminCookie);
    check(del.status === 200, 'admin ลบวันหยุด → 200', JSON.stringify(del.body));
    madeHoliday = 0;
    check((await holidaysLib.isPublicHoliday(D1)) === false, 'isPublicHoliday = false หลังลบ');

    console.log('');
    console.log('⑤ งดเตือนลงเวลา + งดแถวไม่ได้ลงชื่อปฏิบัติงานในวันหยุด');
    const reminderSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'clock-reminder.js'), 'utf8');
    const opsSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ops.js'), 'utf8');
    check(/if \(await holidays\.isPublicHoliday\(today\)\) return;/.test(reminderSrc),
      'clock-reminder: ข้ามการส่งข้อความเตือนเมื่อวันนี้เป็นวันหยุดราชการ');
    check(/async function absentStaffOn\(date, have\) \{[\s\S]{0,220}?if \(await holidays\.isPublicHoliday\(date\)\) return \[\];/.test(opsSrc),
      'absentStaffOn: ไม่แสดง "ไม่ได้ลงชื่อปฏิบัติงาน" ในวันหยุดราชการ');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (madeHoliday) await db.prepare('DELETE FROM holidays WHERE id = ?').run(madeHoliday);
      await db.prepare('DELETE FROM holidays WHERE date IN (?,?,?,?)').run(D1, D2, SAT, '2030-01-06');
    } catch (e) { /* ignore */ }
    try {
      if (madeUser) {
        await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(madeUser);
        await db.prepare('DELETE FROM users WHERE id = ?').run(madeUser);
      }
    } catch (e) { /* ignore */ }
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})();
