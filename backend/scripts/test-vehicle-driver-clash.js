'use strict';
/**
 * ทดสอบ "พนักงานขับรถซ้ำ" (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   เงื่อนไขครบ: ชื่อตรงกับคอลัมน์พนักงานขับรถ + วันที่ทับ + เวลาทับ (pending/approved)
 *
 * ① POST /vehicle-bookings (ขออนุญาตเป็นผู้ขับรถ + เลือกพนักงานขับรถ) ซ้ำ → 409 "พนักงานขับรถคนนี้มีรายการซ้ำ"
 * ② คนเดิม/ทับเวลาเดิม แต่คนละวัน → 200
 * ③ GET /vehicle-bookings/conflicts?driver_name=... → คืน driverConflict (และ exclude ตัวเอง = null)
 * ④ PUT /vehicle-bookings/:id/approve (หน้าอนุมัติขั้นต้นเลือกพนักงานขับรถซ้ำ) → 409
 * ⑤ PUT /vehicle-bookings/:id/edit เปลี่ยนพนักงานขับรถเป็นคนซ้ำ → 409
 * ⑥ รายการที่ถูกปฏิเสธ (rejected) ไม่นับเป็นการจองซ้ำ
 *
 * ใช้: node scripts/test-vehicle-driver-clash.js
 */
const path = require('path');
const fs = require('fs');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();
  const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  check(!!admin, 'พบบัญชีผู้ดูแลระบบ');
  const cookie = 'sid=' + (await auth.newSession(admin.id));
  const stamp = Date.now();
  const DRIVER = `ทดสอบ พนักงานขับรถ ${stamp}`;
  const DRIVER2 = `ทดสอบ พนักงานขับรถสอง ${stamp}`;
  const madeIds = [];
  const savedReq = await db.prepare("SELECT value FROM settings WHERE `key` = 'approval_vehicle'").get();
  const savedReqRaw = savedReq ? savedReq.value : null;

  const post = async (body) => {
    const r = await fetch(BASE + '/api/vehicle-bookings', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (j.id) madeIds.push(Number(j.id));
    return { status: r.status, body: j };
  };
  const put = async (url, body) => {
    const r = await fetch(BASE + url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body || {}), signal: AbortSignal.timeout(20000),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const get = async (url) => {
    const r = await fetch(BASE + url, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000) });
    return r.json().catch(() => ({}));
  };

  try {
    console.log('');
    console.log('① จองครั้งแรก + จองซ้ำ (ชื่อเดิม วันที่เดิม เวลาทับ)');
    const base = { date: '2026-12-20', date_to: '2026-12-20', start_time: '09:00', end_time: '12:00', purpose: 'ทดสอบคนขับซ้ำ', self_drive: 1, driver_name: DRIVER };
    const b1 = await post(base);
    check(b1.status === 200 && b1.body.id, `สร้างรายการแรกสำเร็จ (ได้ ${b1.status})`, JSON.stringify(b1.body));
    const id1 = Number(b1.body.id);

    const b2 = await post({ ...base, start_time: '11:00', end_time: '13:00', purpose: 'ทดสอบซ้ำ' });
    check(b2.status === 409 && String(b2.body.error || '').includes('พนักงานขับรถคนนี้มีรายการซ้ำ'),
      `จองซ้ำ → 409 "พนักงานขับรถคนนี้มีรายการซ้ำ" (ได้ ${b2.status})`, JSON.stringify(b2.body));

    console.log('');
    console.log('② คนเดิมแต่คนละวัน → ไม่ซ้ำ');
    const b3 = await post({ ...base, date: '2026-12-21', date_to: '2026-12-21' });
    check(b3.status === 200 && b3.body.id, `คนละวัน → 200 (ได้ ${b3.status})`, JSON.stringify(b3.body));

    console.log('');
    console.log('③ /vehicle-bookings/conflicts?driver_name=...');
    const q = new URLSearchParams({ driver_name: DRIVER, date: '2026-12-20', date_to: '2026-12-20', start_time: '10:00', end_time: '10:30' });
    const c1 = await get('/api/vehicle-bookings/conflicts?' + q.toString());
    check(!!c1.driverConflict && Number(c1.driverConflict.id) === id1, 'ช่วงเวลาทับ → คืน driverConflict', JSON.stringify(c1.driverConflict));
    q.set('exclude', String(id1));
    const c2 = await get('/api/vehicle-bookings/conflicts?' + q.toString());
    check(!c2.driverConflict, 'exclude รายการตัวเอง → ไม่ซ้ำ');
    q.delete('exclude');
    q.set('start_time', '13:00'); q.set('end_time', '14:00');
    const c3 = await get('/api/vehicle-bookings/conflicts?' + q.toString());
    check(!c3.driverConflict, 'เวลาไม่ทับ → ไม่ซ้ำ');

    console.log('');
    console.log('④ หน้าอนุมัติขั้นต้นเลือกพนักงานขับรถซ้ำ → 409');
    // ต้องมีขั้นอนุมัติ 1 ขั้นเพื่อให้ admin อนุมัติขั้นต้นได้ในครั้งเดียว
    await db.prepare("INSERT INTO settings (`key`, value) VALUES ('approval_vehicle', '1') ON DUPLICATE KEY UPDATE value = VALUES(value)").run();
    const b4 = await post({ date: '2026-12-20', date_to: '2026-12-20', start_time: '10:00', end_time: '11:00', purpose: 'ทดสอบอนุมัติขั้นต้น', self_drive: 0 });
    check(b4.status === 200 && b4.body.id, `สร้างรายการรออนุมัติ (ได้ ${b4.status})`, JSON.stringify(b4.body));
    const id4 = Number(b4.body.id);
    const ap1 = await put(`/api/vehicle-bookings/${id4}/approve`, { driver_name: DRIVER });
    check(ap1.status === 409 && String(ap1.body.error || '').includes('พนักงานขับรถคนนี้มีรายการซ้ำ'),
      `อนุมัติขั้นต้นพร้อมพนักงานขับรถซ้ำ → 409 (ได้ ${ap1.status})`, JSON.stringify(ap1.body));
    const row4 = await db.prepare('SELECT driver_name, approval_level FROM vehicle_bookings WHERE id = ?').get(id4);
    check(!row4.driver_name && Number(row4.approval_level) === 0, 'ไม่บันทึกพนักงานขับรถ/ไม่อนุมัติเมื่อซ้ำ',
      JSON.stringify(row4));
    const ap2 = await put(`/api/vehicle-bookings/${id4}/approve`, { driver_name: DRIVER2 });
    check(ap2.status === 200 && !ap2.body.error, `อนุมัติขั้นต้นด้วยพนักงานขับรถที่ไม่ซ้ำ → 200 (ได้ ${ap2.status})`, JSON.stringify(ap2.body));

    console.log('');
    console.log('⑤ แก้ไขรายการให้เป็นพนักงานขับรถซ้ำ → 409');
    const b5 = await post({ date: '2026-12-20', date_to: '2026-12-20', start_time: '08:00', end_time: '09:30', purpose: 'ทดสอบแก้ไข', self_drive: 0 });
    const id5 = Number(b5.body.id);
    const ed = await put(`/api/vehicle-bookings/${id5}/edit`, { driver_name: DRIVER });
    check(ed.status === 409 && String(ed.body.error || '').includes('พนักงานขับรถคนนี้มีรายการซ้ำ'),
      `แก้ไขเป็นพนักงานขับรถซ้ำ → 409 (ได้ ${ed.status})`, JSON.stringify(ed.body));

    console.log('');
    console.log('⑥ รายการที่ถูกปฏิเสธไม่นับว่าซ้ำ');
    const b6 = await post({ date: '2026-12-22', date_to: '2026-12-22', start_time: '09:00', end_time: '12:00', purpose: 'ทดสอบปฏิเสธ', self_drive: 1, driver_name: `ทดสอบ คนขับถูกปฏิเสธ ${stamp}` });
    const id6 = Number(b6.body.id);
    await put(`/api/vehicle-bookings/${id6}/reject`, {});
    const b7 = await post({ date: '2026-12-22', date_to: '2026-12-22', start_time: '09:00', end_time: '12:00', purpose: 'ทดสอบหลังปฏิเสธ', self_drive: 1, driver_name: `ทดสอบ คนขับถูกปฏิเสธ ${stamp}` });
    check(b7.status === 200 && b7.body.id, `หลังรายการเดิมถูกปฏิเสธ จองชื่อเดิมได้ (ได้ ${b7.status})`, JSON.stringify(b7.body));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeIds) {
        try { await db.prepare('DELETE FROM vehicle_notices WHERE booking_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM vehicle_bookings WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      if (savedReqRaw === null) await db.prepare("DELETE FROM settings WHERE `key` = 'approval_vehicle'").run();
      else await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'approval_vehicle'").run(savedReqRaw);
    } catch (e) { console.log('  – เก็บกวาดไม่สำเร็จ: ' + e.message); }
    await db.close();
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
