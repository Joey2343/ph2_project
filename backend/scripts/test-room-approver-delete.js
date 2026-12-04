'use strict';
/**
 * ผู้อนุมัติการจองห้องประชุม ลบ/ยกเลิกรายการจองได้ (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · ผู้อนุมัติขั้นต้น/ผู้อนุมัติ (approvers_booking) → DELETE /room-bookings/:id ได้
 *   · ผู้ใช้ทั่วไปที่ไม่ใช่เจ้าของ → 403
 *   · เจ้าของรายการที่ยังรออนุมัติ → ลบได้เหมือนเดิม
 *
 * ใช้: node scripts/test-room-approver-delete.js
 */
const path = require('path');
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

  const stamp = Date.now();
  const madeUsers = [];
  const madeBookings = [];
  let oldApprovers = null;
  let hadApprovers = false;
  let madeRoom = 0;
  let roomId = 0;

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzrmdel_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ ลบจองห้อง ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบลบจองห้อง', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkBooking = async (userId, tag) => {
    const info = await db.prepare(`INSERT INTO room_bookings
      (room_id, user_id, date, date_to, start_time, end_time, topic, attendees, status, approval_level, approval_data, created_at, booking_no)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      roomId, userId, '2026-12-05', '', '09:00', '10:00',
      `ทดสอบลบจองห้อง ${tag} ${stamp}`, 5, 'pending', 0, '[]', '2026-12-04 08:00:00', 'ทดสอบ/' + tag + '/' + stamp
    );
    const id = Number(info.insertId);
    madeBookings.push(id);
    return id;
  };

  const del = async (cookie, id) => {
    const r = await fetch(BASE + '/api/room-bookings/' + id, { method: 'DELETE', headers: { Cookie: cookie } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    // ฐาน CI ใหม่ยังไม่มีห้องประชุม (seed ตัวอย่างสร้างเฉพาะ `npm run seed`) → สร้างเองชั่วคราว
    const room = await db.prepare('SELECT id FROM rooms ORDER BY id LIMIT 1').get();
    if (room) {
      roomId = Number(room.id);
    } else {
      const ins = await db.prepare(`INSERT INTO rooms (name, capacity, location, status, equipment, notes)
        VALUES (?,?,?,?,?,?)`).run('ทดสอบห้องประชุม (ลบจอง)', 10, '', 'available', '', '');
      roomId = Number(ins.insertId);
      madeRoom = roomId;
    }

    // ตั้งผู้อนุมัติชั่วคราว (เก็บค่าเดิมไว้คืน)
    const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'approvers_booking'").get();
    hadApprovers = !!row;
    oldApprovers = row ? row.value : '{}';

    const requester = await mkUser('owner');
    const approver = await mkUser('approver');
    const other = await mkUser('other');

    const setVal = JSON.stringify({ 1: [approver], 2: [] });
    if (hadApprovers) {
      await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'approvers_booking'").run(setVal);
    } else {
      await db.prepare("INSERT INTO settings (`key`, value) VALUES ('approvers_booking', ?)").run(setVal);
    }

    const cApprover = 'sid=' + (await auth.newSession(approver));
    const cOther = 'sid=' + (await auth.newSession(other));
    const cOwner = 'sid=' + (await auth.newSession(requester));

    console.log('');
    console.log('① ผู้อนุมัติ (ขั้นต้น) ยกเลิกรายการของคนอื่นได้');
    const b1 = await mkBooking(requester, 'approver');
    const r1 = await del(cApprover, b1);
    check(r1.status === 200 && r1.body.ok, 'DELETE สำเร็จ', JSON.stringify(r1.body).slice(0, 160));
    const left1 = await db.prepare('SELECT id FROM room_bookings WHERE id = ?').get(b1);
    check(!left1, 'รายการถูกลบออกจากระบบแล้ว', JSON.stringify(left1));

    console.log('');
    console.log('② ผู้ใช้ทั่วไปที่ไม่ใช่เจ้าของ → 403');
    const b2 = await mkBooking(requester, 'other');
    const r2 = await del(cOther, b2);
    check(r2.status === 403, `DELETE ถูกปฏิเสธ (ได้ ${r2.status})`, JSON.stringify(r2.body).slice(0, 160));
    const left2 = await db.prepare('SELECT id FROM room_bookings WHERE id = ?').get(b2);
    check(!!left2, 'รายการยังอยู่ (ไม่ถูกลบ)');

    console.log('');
    console.log('③ เจ้าของรายการที่ยังรออนุมัติ ลบของตัวเองได้');
    const r3 = await del(cOwner, b2);
    check(r3.status === 200 && r3.body.ok, 'DELETE สำเร็จ', JSON.stringify(r3.body).slice(0, 160));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      // คืนค่า settings เดิม
      if (oldApprovers !== null) {
        if (hadApprovers) {
          await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'approvers_booking'").run(oldApprovers);
        } else {
          await db.prepare("DELETE FROM settings WHERE `key` = 'approvers_booking'").run();
        }
      }
      for (const id of madeBookings) {
        try { await db.prepare('DELETE FROM room_bookings WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      if (madeRoom) {
        try { await db.prepare('DELETE FROM rooms WHERE id = ?').run(madeRoom); } catch (e) { /* ignore */ }
      }
      for (const id of madeUsers) {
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
