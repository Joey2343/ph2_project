'use strict';
/**
 * ทดสอบ "ขอยกเลิกการจองยานพาหนะ" (ผู้ใช้สั่ง 11 ธ.ค. 2569)
 *
 * กติกา
 *   ① เจ้าของรายการส่งคำขอยกเลิกได้ (pending / approved) → cancel_status = 'cancel_requested'
 *   ② คนอื่น (ไม่ใช่เจ้าของและไม่ใช่ admin) ขอยกเลิกไม่ได้ → 403
 *   ③ เจ้าหน้าที่ผู้ดูแลการจองยานพาหนะ (หรือ admin) อนุมัติยกเลิก → **ลบรายการทันที**
 *      ไม่ผ่านขั้นอนุมัติ (ไม่เรียก approvals.approveRequest)
 *   ④ ผู้ใช้ทั่วไปที่ไม่ได้เป็นผู้อนุมัติ กดอนุมัติยกเลิกไม่ได้ → 403
 *   ⑤ อนุมัติยกเลิกตอนที่ไม่มีคำขอ → 400 · ขอยกเลิกซ้ำ → 400
 *   ⑥ ขอยกเลิกไม่ได้กับรายการที่ถูกปฏิเสธแล้ว → 400
 *   ⑦ หลังอนุมัติยกเลิก รายการหายจาก GET /vehicle-bookings
 *
 * ใช้: node scripts/test-vehicle-cancel-request.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const simdate = require(path.join(__dirname, '..', 'lib', 'simdate.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const jput = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeBookings = [];
  const today = simdate.todayISO();

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzvccancel_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ขอยกเลิก ${tag}`,
      'เจ้าหน้าที่', 'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkBooking = async (userId, purpose, status = 'pending', approvalLevel = 0) => {
    const info = await db.prepare(`INSERT INTO vehicle_bookings
      (user_id, vehicle_id, date, date_to, start_time, end_time, total_days,
       purpose, destination, passenger_count, status, approval_level)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      userId, 0, today, today, '09:00', '12:00', 1, purpose, 'แพร่', 2, status, approvalLevel
    );
    const id = Number(info.insertRowid || info.insertId);
    madeBookings.push(id);
    return id;
  };

  try {
    const adminCookie = 'sid=' + (await auth.newSession(1));
    const owner = await mkUser('owner');
    const other = await mkUser('other');
    const ownerCookie = 'sid=' + (await auth.newSession(owner));
    const otherCookie = 'sid=' + (await auth.newSession(other));

    const b1 = await mkBooking(owner, 'ทดสอบขอยกเลิก (รออนุมัติ)', 'pending', 0);
    const b2 = await mkBooking(owner, 'ทดสอบขอยกเลิก (อนุมัติแล้ว)', 'approved', 1);
    const b3 = await mkBooking(other, 'ทดสอบอนุมัติยกเลิก', 'approved', 1);
    const b4 = await mkBooking(owner, 'ทดสอบขอยกเลิกซ้ำ', 'approved', 1);
    const b5 = await mkBooking(owner, 'ทดสอบรายการถูกปฏิเสธ', 'rejected', 0);

    console.log('');
    console.log('① เจ้าของรายการขอยกเลิกได้ (ทั้งรออนุมัติและอนุมัติแล้ว)');
    const r1 = await jput(`/api/vehicle-bookings/${b1}/cancel-request`, ownerCookie, {});
    check(r1.status === 200, `ขอยกเลิกรายการรออนุมัติ → 200 (ได้ ${r1.status})`, JSON.stringify(r1.body));
    check(r1.body && r1.body.row && r1.body.row.cancel_status === 'cancel_requested',
      'คืน cancel_status = cancel_requested ให้หน้าเว็บอัปเดตแถว', JSON.stringify(r1.body));
    const db1 = await db.prepare('SELECT cancel_status FROM vehicle_bookings WHERE id = ?').get(b1);
    check(String(db1.cancel_status) === 'cancel_requested', 'ฐานข้อมูลบันทึกคำขอแล้ว', JSON.stringify(db1));

    const r2 = await jput(`/api/vehicle-bookings/${b2}/cancel-request`, ownerCookie, {});
    check(r2.status === 200, `ขอยกเลิกรายการที่อนุมัติแล้ว → 200 (ได้ ${r2.status})`, JSON.stringify(r2.body));

    console.log('');
    console.log('② คนอื่น (ไม่ใช่เจ้าของ) ขอยกเลิกไม่ได้');
    const r3 = await jput(`/api/vehicle-bookings/${b3}/cancel-request`, ownerCookie, {});
    check(r3.status === 403, `ผู้ใช้อื่นขอยกเลิก → 403 (ได้ ${r3.status})`, JSON.stringify(r3.body));

    console.log('');
    console.log('③ เจ้าหน้าที่อนุมัติยกเลิก → ลบรายการทันที (ไม่ผ่านขั้นอนุมัติ)');
    const r4 = await jput(`/api/vehicle-bookings/${b2}/cancel-confirm`, adminCookie, {});
    check(r4.status === 200, `admin อนุมัติยกเลิก → 200 (ได้ ${r4.status})`, JSON.stringify(r4.body));
    check(r4.body && r4.body.deleted === true, 'คืน deleted = true', JSON.stringify(r4.body));
    const gone = await db.prepare('SELECT id FROM vehicle_bookings WHERE id = ?').get(b2);
    check(!gone, 'รายการถูกลบออกจากฐานข้อมูล');

    console.log('');
    console.log('④ ผู้ใช้ทั่วไปที่ไม่ได้เป็นผู้อนุมัติ อนุมัติยกเลิกไม่ได้');
    const r5 = await jput(`/api/vehicle-bookings/${b1}/cancel-confirm`, otherCookie, {});
    check(r5.status === 403, `ผู้ใช้ทั่วไปอนุมัติยกเลิก → 403 (ได้ ${r5.status})`, JSON.stringify(r5.body));

    console.log('');
    console.log('⑤ อนุมัติยกเลิกตอนไม่มีคำขอ → 400 · ขอยกเลิกซ้ำ → 400');
    const r6 = await jput(`/api/vehicle-bookings/${b3}/cancel-confirm`, adminCookie, {});
    check(r6.status === 400, `อนุมัติยกเลิกโดยไม่มีคำขอ → 400 (ได้ ${r6.status})`, JSON.stringify(r6.body));
    await jput(`/api/vehicle-bookings/${b4}/cancel-request`, ownerCookie, {});
    const r7 = await jput(`/api/vehicle-bookings/${b4}/cancel-request`, ownerCookie, {});
    check(r7.status === 400, `ขอยกเลิกซ้ำ → 400 (ได้ ${r7.status})`, JSON.stringify(r7.body));

    console.log('');
    console.log('⑥ ขอยกเลิกไม่ได้กับรายการที่ถูกปฏิเสธแล้ว');
    const r8 = await jput(`/api/vehicle-bookings/${b5}/cancel-request`, ownerCookie, {});
    check(r8.status === 400, `รายการที่ถูกปฏิเสธ → 400 (ได้ ${r8.status})`, JSON.stringify(r8.body));

    console.log('');
    console.log('⑦ หลังอนุมัติยกเลิก รายการหายจาก GET /vehicle-bookings');
    const listRes = await fetch(BASE + '/api/vehicle-bookings', { headers: { Cookie: adminCookie } });
    const list = await listRes.json();
    const ids = (list.bookings || []).map((x) => Number(x.id));
    check(listRes.status === 200 && !ids.includes(b2), 'รายการที่ยกเลิกแล้วไม่อยู่ในรายการ', JSON.stringify(ids.slice(0, 10)));
    const flagged = (list.bookings || []).find((x) => Number(x.id) === b1);
    check(flagged && String(flagged.cancel_status) === 'cancel_requested',
      'GET คืน cancel_status ของรายการที่ขอยกเลิกไว้', JSON.stringify(flagged && flagged.cancel_status));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeBookings) {
        try { await db.prepare('DELETE FROM vehicle_bookings WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM vehicle_notices WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
    } catch (e) {
      console.log('  – เก็บกวาดไม่สำเร็จ: ' + e.message);
    }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
