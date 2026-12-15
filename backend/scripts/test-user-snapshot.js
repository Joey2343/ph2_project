'use strict';
/**
 * ทดสอบ "snapshot ตัวตนเจ้าหน้าที่" (ผู้ใช้สั่ง 15 ธ.ค. 2569)
 * ─────────────────────────────────────────────────────────
 * เอกสาร/คำขอที่ออกไปแล้วต้องไม่เปลี่ยนตามข้อมูลปัจจุบันของผู้ใช้
 *   · เปลี่ยนชื่อ/ตำแหน่ง/ลายเซ็นภายหลัง → เอกสารเก่ายังใช้ค่าเดิม
 *   · ลบเจ้าหน้าที่ออกจากระบบ → เอกสารเก่ายังอยู่ครบ (ไม่ถูกลบตาม)
 *
 * สิ่งที่ต้องผ่าน
 *   ① POST /leaves เก็บ requester_snapshot (ชื่อ/ตำแหน่ง/ลายเซ็น)
 *   ② เปลี่ยนข้อมูลผู้ใช้แล้ว GET /leaves ยังคืนค่าจาก snapshot
 *   ③ อนุมัติแล้ว approval_data เก็บ ชื่อ/ตำแหน่ง/ลายเซ็น ของผู้อนุมัติ
 *   ④ purgeUser + DELETE users → ใบลายังอยู่ และ GET /leaves ยังได้ข้อมูลเดิม
 *   ⑤ ไปราชการ: POST /travel → เปลี่ยนข้อมูล → GET /travel ใช้ snapshot
 *   ⑥ บันทึกข้อความ: POST /memos → เปลี่ยนข้อมูล → GET /memos ใช้ snapshot
 *   ⑦ ยานพาหนะ: POST /vehicle-bookings → เปลี่ยนข้อมูล → รายการ + เอกสารใช้ snapshot
 *   ⑧ ห้องประชุม: POST /room-bookings → เปลี่ยนข้อมูล → GET /room-bookings ใช้ snapshot
 *   ⑨ แจ้งเหตุ: POST /incidents → ลบผู้ใช้ → GET /incidents ยังแสดงชื่อผู้แจ้ง
 *   ⑩ ลงเวลา: ประวัติใน time_records ยังแสดงชื่อจาก snapshot หลังลบผู้ใช้
 *   ⑪ purgeUser ไม่ลบคำขอ/เอกสารที่ออกไปแล้ว
 *
 * ใช้: node scripts/test-user-snapshot.js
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

const OLD = {
  title: 'นางสาว',
  first_name: 'ทดสอบ',
  last_name: 'ก่อนแก้ไข',
  position: 'เจ้าหน้าที่ทดสอบ (ตำแหน่งเดิม)',
  workplace: 'กลุ่มทดสอบ snapshot',
  signature: 'signatures/snapshot-old.png',
};
const NEW = {
  first_name: 'ทดสอบ',
  last_name: 'หลังแก้ไข',
  position: 'ตำแหน่งใหม่ที่เปลี่ยนภายหลัง',
  signature: 'signatures/snapshot-new.png',
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  const cleanup = require(path.join(__dirname, '..', 'lib', 'cleanup.js'));
  await db.init();

  const madeUsers = [];
  const madeLeaves = [];
  const madeTravels = [];
  const madeMemos = [];
  const madeBookings = [];
  const madeRooms = [];
  const madeTime = [];
  const madeIncidents = [];
  const savedLeaveApprovers = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
  const savedLeaveApproversRaw = savedLeaveApprovers ? savedLeaveApprovers.value : null;

  const admin = await db.prepare("SELECT id, signature FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  const savedAdminSignature = admin ? (admin.signature || '') : '';
  const ADMIN_TEST_SIG = 'signatures/snapshot-approver-' + Date.now() + '.png';

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace,
       signature, role, status, user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsnapshot_${tag}_${Date.now()}`, hash, OLD.title, `${OLD.first_name} ${OLD.last_name}`,
      OLD.first_name, OLD.last_name, OLD.position, OLD.workplace, OLD.signature,
      'staff', 'active', 'office', '', '2026-10-01 09:00:00', '2026-10-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const json = async (res) => {
    try { return await res.json(); } catch (e) { return {}; }
  };

  try {
    check(!!admin, 'พบบัญชีผู้ดูแลระบบสำหรับทดสอบ');
    const adminCookie = 'sid=' + (await auth.newSession(admin.id));

    const owner = await mkUser('owner');
    const ownerCookie = 'sid=' + (await auth.newSession(owner));
    const delegateUser = await mkUser('deleg');

    // สายอนุมัติใบลา 1 ขั้น: owner → admin
    await db.prepare("INSERT INTO settings (`key`, value) VALUES ('leave_approvers', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
      .run(JSON.stringify({ 1: { [owner]: admin.id } }));

    /* ---------- ① ใบลา: เก็บ snapshot ตอนยื่น ---------- */
    console.log('');
    console.log('① ใบลา: POST /leaves เก็บ snapshot');
    const lr = await fetch(BASE + '/api/leaves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        leave_type: 'ลากิจ', date_from: '2026-12-20', date_to: '2026-12-20', days: 1, reason: 'ทดสอบ snapshot',
        delegate_to: delegateUser,
      }),
    });
    const lrBody = await json(lr);
    check(lr.status === 200 && lrBody.id, `POST /leaves → 200 (ได้ ${lr.status})`, JSON.stringify(lrBody));
    const leaveId = Number(lrBody.id);
    if (leaveId) madeLeaves.push(leaveId);
    const leaveRow = leaveId ? await db.prepare('SELECT requester_snapshot FROM leave_requests WHERE id = ?').get(leaveId) : null;
    let leaveSnap = {};
    try { leaveSnap = JSON.parse((leaveRow && leaveRow.requester_snapshot) || '{}'); } catch (e) { leaveSnap = {}; }
    check(leaveSnap.last_name === OLD.last_name, 'snapshot เก็บนามสกุลเดิม', JSON.stringify(leaveSnap));
    check(leaveSnap.position === OLD.position, 'snapshot เก็บตำแหน่งเดิม', JSON.stringify(leaveSnap.position));
    check(leaveSnap.signature === OLD.signature, 'snapshot เก็บลายเซ็นเดิม', JSON.stringify(leaveSnap.signature));

    /* ---------- ③ อนุมัติ: approval_data เก็บผู้อนุมัติ ---------- */
    console.log('');
    console.log('③ อนุมัติใบลา: approval_data เก็บชื่อ/ตำแหน่ง/ลายเซ็น');
    await db.prepare('UPDATE users SET signature = ? WHERE id = ?').run(ADMIN_TEST_SIG, admin.id);
    const ap = await fetch(BASE + '/api/leaves/' + leaveId + '/approve', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ note: 'ทดสอบ snapshot ผู้อนุมัติ' }),
    });
    check(ap.status === 200, `PUT /leaves/:id/approve → 200 (ได้ ${ap.status})`);
    const apRow = await db.prepare('SELECT approval_data FROM leave_requests WHERE id = ?').get(leaveId);
    let apData = [];
    try { apData = JSON.parse((apRow && apRow.approval_data) || '[]'); } catch (e) { apData = []; }
    const apSigner = apData.find((a) => Number(a.level) === 1) || {};
    check(apSigner.signature === ADMIN_TEST_SIG, 'approval_data เก็บลายเซ็นผู้อนุมัติ ณ ตอนอนุมัติ', JSON.stringify(apSigner.signature));
    check(apSigner.title !== undefined && apSigner.last_name !== undefined && apSigner.first_name !== undefined,
      'approval_data มีคำนำหน้า/ชื่อ/นามสกุลผู้อนุมัติ', JSON.stringify({ title: apSigner.title, first_name: apSigner.first_name, last_name: apSigner.last_name }));
    // เปลี่ยนลายเซ็นผู้อนุมัติภายหลัง → approval_data ในใบลาเดิมต้องไม่เปลี่ยน
    await db.prepare('UPDATE users SET signature = ? WHERE id = ?').run('signatures/admin-changed-later.png', admin.id);
    const apRowAfter = await db.prepare('SELECT approval_data FROM leave_requests WHERE id = ?').get(leaveId);
    check(String(apRowAfter.approval_data || '').includes(ADMIN_TEST_SIG) &&
      !String(apRowAfter.approval_data || '').includes('admin-changed-later.png'),
      'เปลี่ยนลายเซ็นผู้อนุมัติภายหลัง → approval_data เดิมยังเป็นลายเซ็นเดิม');

    /* ---------- ⑤–⑧ สร้างคำขออื่น ๆ ก่อนเปลี่ยนข้อมูล ---------- */
    console.log('');
    console.log('⑤ ไปราชการ: POST /travel');
    const tr = await fetch(BASE + '/api/travel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        travel_subject: 'ทดสอบ snapshot ไปราชการ', destination: 'แพร่',
        date_from: '2026-12-21', date_to: '2026-12-21',
      }),
    });
    const trBody = await json(tr);
    check(tr.status === 200 && trBody.id, `POST /travel → 200 (ได้ ${tr.status})`, JSON.stringify(trBody));
    const travelId = Number(trBody.id);
    if (travelId) madeTravels.push(travelId);

    console.log('');
    console.log('⑥ บันทึกข้อความ: POST /memos');
    const mr = await fetch(BASE + '/api/memos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ title: 'ทดสอบ snapshot บันทึกข้อความ', content: 'เนื้อหา', date: '2026-12-21', status: 'draft' }),
    });
    const mrBody = await json(mr);
    check(mr.status === 200 && mrBody.id, `POST /memos → 200 (ได้ ${mr.status})`, JSON.stringify(mrBody));
    const memoId = Number(mrBody.id);
    if (memoId) madeMemos.push(memoId);

    console.log('');
    console.log('⑦ ยานพาหนะ: POST /vehicle-bookings');
    const vr = await fetch(BASE + '/api/vehicle-bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ date: '2026-12-22', purpose: 'ทดสอบ snapshot ยานพาหนะ', destination: 'แพร่', passenger_count: 2 }),
    });
    const vrBody = await json(vr);
    check(vr.status === 200 && vrBody.id, `POST /vehicle-bookings → 200 (ได้ ${vr.status})`, JSON.stringify(vrBody));
    const vehicleId = Number(vrBody.id);
    if (vehicleId) madeBookings.push({ table: 'vehicle_bookings', id: vehicleId });

    console.log('');
    console.log('⑧ ห้องประชุม: POST /room-bookings');
    const roomInfo = await db.prepare('INSERT INTO rooms (name, capacity, status) VALUES (?,?,?)')
      .run('ห้องทดสอบ snapshot ' + Date.now(), 10, 'available');
    const roomId = Number(roomInfo.insertId);
    madeRooms.push(roomId);
    const rr = await fetch(BASE + '/api/room-bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        room_id: roomId, date: '2026-12-23', date_to: '2026-12-23',
        start_time: '09:00', end_time: '10:00', topic: 'ทดสอบ snapshot ห้องประชุม', attendees: 5,
      }),
    });
    const rrBody = await json(rr);
    check(rr.status === 200 && rrBody.id, `POST /room-bookings → 200 (ได้ ${rr.status})`, JSON.stringify(rrBody));
    const roomBookingId = Number(rrBody.id);
    if (roomBookingId) madeBookings.push({ table: 'room_bookings', id: roomBookingId });

    console.log('');
    console.log('⑨ แจ้งเหตุ: POST /incidents');
    const ir = await fetch(BASE + '/api/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ type: 'ภัยดิจิทัล เทคโนโลยี และความมั่นคงปลอดภัยสารสนเทศ', title: 'ทดสอบ snapshot แจ้งเหตุ', date: '2026-12-21' }),
    });
    const irBody = await json(ir);
    check(ir.status === 200 && irBody.id, `POST /incidents → 200 (ได้ ${ir.status})`, JSON.stringify(irBody));
    const incidentId = Number(irBody.id);
    if (incidentId) madeIncidents.push(incidentId);

    console.log('');
    console.log('⑩ ลงเวลา: บันทึกแถวของวันนี้พร้อม snapshot');
    const today = new Date().toISOString().slice(0, 10);
    const timeInfo = await db.prepare(`INSERT INTO time_records (user_id, date, clock_in, clock_in_src, requester_snapshot)
      VALUES (?,?,?,?,?)`).run(owner, today, '08:15:00', 'ทดสอบ snapshot', JSON.stringify({
      title: OLD.title, full_name: `${OLD.first_name} ${OLD.last_name}`, first_name: OLD.first_name,
      last_name: OLD.last_name, position: OLD.position, workplace: OLD.workplace,
      signature: OLD.signature, user_group: 'office', school_code: '',
    }));
    const timeId = Number(timeInfo.insertId);
    madeTime.push(timeId);

    /* ---------- ② เปลี่ยนข้อมูลผู้ใช้ → เอกสารต้องไม่เปลี่ยน ---------- */
    console.log('');
    console.log('② เปลี่ยนชื่อ/ตำแหน่ง/ลายเซ็น แล้วอ่านรายการใหม่');
    await db.prepare('UPDATE users SET first_name = ?, last_name = ?, full_name = ?, position = ?, signature = ? WHERE id = ?')
      .run(NEW.first_name, NEW.last_name, `${NEW.first_name} ${NEW.last_name}`, NEW.position, NEW.signature, owner);

    const leaves = await json(await fetch(BASE + '/api/leaves', { headers: { Cookie: adminCookie } }));
    const leaveOut = (leaves.requests || []).find((r) => Number(r.id) === leaveId) || {};
    check(leaveOut.last_name === OLD.last_name, 'GET /leaves: นามสกุลจาก snapshot (ไม่ใช่ค่าใหม่)', JSON.stringify(leaveOut.last_name));
    check(leaveOut.position === OLD.position, 'GET /leaves: ตำแหน่งจาก snapshot', JSON.stringify(leaveOut.position));
    check(leaveOut.user_signature === OLD.signature, 'GET /leaves: ลายเซ็นจาก snapshot', JSON.stringify(leaveOut.user_signature));

    const travels = await json(await fetch(BASE + '/api/travel', { headers: { Cookie: adminCookie } }));
    const travelOut = (travels.requests || []).find((r) => Number(r.id) === travelId) || {};
    check(travelOut.last_name === OLD.last_name, 'GET /travel: นามสกุลจาก snapshot', JSON.stringify(travelOut.last_name));
    check(travelOut.position === OLD.position, 'GET /travel: ตำแหน่งจาก snapshot', JSON.stringify(travelOut.position));
    check(travelOut.user_signature === OLD.signature, 'GET /travel: ลายเซ็นจาก snapshot', JSON.stringify(travelOut.user_signature));

    const memos = await json(await fetch(BASE + '/api/memos', { headers: { Cookie: adminCookie } }));
    const memoOut = (memos.memos || []).find((r) => Number(r.id) === memoId) || {};
    check(memoOut.last_name === OLD.last_name, 'GET /memos: นามสกุลผู้จัดทำจาก snapshot', JSON.stringify(memoOut.last_name));
    check(memoOut.maker_position === OLD.position, 'GET /memos: ตำแหน่งผู้จัดทำจาก snapshot', JSON.stringify(memoOut.maker_position));
    check(memoOut.maker_signature === OLD.signature, 'GET /memos: ลายเซ็นผู้จัดทำจาก snapshot', JSON.stringify(memoOut.maker_signature));

    const vehicles = await json(await fetch(BASE + '/api/vehicle-bookings', { headers: { Cookie: adminCookie } }));
    const vehOut = (vehicles.bookings || []).find((r) => Number(r.id) === vehicleId) || {};
    check(vehOut.last_name === OLD.last_name, 'GET /vehicle-bookings: นามสกุลจาก snapshot', JSON.stringify(vehOut.last_name));
    check(vehOut.user_signature === OLD.signature, 'GET /vehicle-bookings: ลายเซ็นจาก snapshot', JSON.stringify(vehOut.user_signature));

    const vehDoc = await json(await fetch(BASE + '/api/vehicle-bookings/' + vehicleId + '/document', { headers: { Cookie: adminCookie } }));
    const vehDocRow = vehDoc.row || {};
    check(vehDocRow.req_last_name === OLD.last_name, 'เอกสารยานพาหนะ: นามสกุลจาก snapshot', JSON.stringify(vehDocRow.req_last_name));
    check(vehDocRow.req_signature === OLD.signature, 'เอกสารยานพาหนะ: ลายเซ็นจาก snapshot', JSON.stringify(vehDocRow.req_signature));

    const rooms = await json(await fetch(BASE + '/api/room-bookings', { headers: { Cookie: adminCookie } }));
    const roomOut = (rooms.bookings || []).find((r) => Number(r.id) === roomBookingId) || {};
    check(roomOut.last_name === OLD.last_name, 'GET /room-bookings: นามสกุลจาก snapshot', JSON.stringify(roomOut.last_name));

    /* ---------- ④ ⑨ ⑩ ⑪ ลบเจ้าหน้าที่ → ประวัติต้องอยู่ครบ ---------- */
    console.log('');
    console.log('④ ลบเจ้าหน้าที่ (purgeUser + DELETE users) → คำขอ/เอกสารยังอยู่');
    await cleanup.purgeUser(owner);
    await db.prepare('DELETE FROM users WHERE id = ?').run(owner);
    madeUsers.splice(madeUsers.indexOf(owner), 1); // ลบไปแล้ว
    await cleanup.purgeUser(delegateUser);
    await db.prepare('DELETE FROM users WHERE id = ?').run(delegateUser);
    madeUsers.splice(madeUsers.indexOf(delegateUser), 1);

    const stillLeave = await db.prepare('SELECT id FROM leave_requests WHERE id = ?').get(leaveId);
    const stillTravel = travelId ? await db.prepare('SELECT id FROM travel_requests WHERE id = ?').get(travelId) : null;
    const stillMemo = memoId ? await db.prepare('SELECT id FROM memos WHERE id = ?').get(memoId) : null;
    const stillVehicle = vehicleId ? await db.prepare('SELECT id FROM vehicle_bookings WHERE id = ?').get(vehicleId) : null;
    const stillRoom = roomBookingId ? await db.prepare('SELECT id FROM room_bookings WHERE id = ?').get(roomBookingId) : null;
    const stillTime = await db.prepare('SELECT id FROM time_records WHERE id = ?').get(timeId);
    const stillIncident = incidentId ? await db.prepare('SELECT id FROM disasters WHERE id = ?').get(incidentId) : null;
    check(!!stillLeave, 'ใบลายังอยู่ในระบบ');
    check(!!stillTravel, 'คำขอไปราชการยังอยู่');
    check(!!stillMemo, 'บันทึกข้อความยังอยู่');
    check(!!stillVehicle, 'รายการจองยานพาหนะยังอยู่');
    check(!!stillRoom, 'รายการจองห้องประชุมยังอยู่');
    check(!!stillTime, 'ประวัติลงเวลายังอยู่');
    check(!!stillIncident, 'รายการแจ้งเหตุยังอยู่');

    const leaves2 = await json(await fetch(BASE + '/api/leaves', { headers: { Cookie: adminCookie } }));
    const leaveOut2 = (leaves2.requests || []).find((r) => Number(r.id) === leaveId) || {};
    check(leaveOut2.last_name === OLD.last_name && leaveOut2.user_signature === OLD.signature,
      'หลังลบเจ้าหน้าที่: GET /leaves ยังได้ชื่อ/ลายเซ็นเดิม',
      JSON.stringify({ last_name: leaveOut2.last_name, signature: leaveOut2.user_signature }));

    check(leaveOut2.delegate_name === `${OLD.first_name} ${OLD.last_name}`,
      'หลังลบเจ้าหน้าที่: GET /leaves ยังได้ชื่อผู้รับมอบหมายงานเดิม', JSON.stringify(leaveOut2.delegate_name));

    const travels2 = await json(await fetch(BASE + '/api/travel', { headers: { Cookie: adminCookie } }));
    const travelOut2 = (travels2.requests || []).find((r) => Number(r.id) === travelId) || {};
    check(travelOut2.last_name === OLD.last_name, 'หลังลบเจ้าหน้าที่: GET /travel ยังได้ชื่อเดิม', JSON.stringify(travelOut2.last_name));

    const memos2 = await json(await fetch(BASE + '/api/memos', { headers: { Cookie: adminCookie } }));
    const memoOut2 = (memos2.memos || []).find((r) => Number(r.id) === memoId) || {};
    check(memoOut2.last_name === OLD.last_name, 'หลังลบเจ้าหน้าที่: GET /memos ยังได้ชื่อผู้จัดทำเดิม', JSON.stringify(memoOut2.last_name));

    const vehDoc2 = await json(await fetch(BASE + '/api/vehicle-bookings/' + vehicleId + '/document', { headers: { Cookie: adminCookie } }));
    check((vehDoc2.row || {}).req_last_name === OLD.last_name, 'หลังลบเจ้าหน้าที่: เอกสารยานพาหนะยังได้ชื่อเดิม',
      JSON.stringify((vehDoc2.row || {}).req_last_name));

    const incidents = await json(await fetch(BASE + '/api/incidents', { headers: { Cookie: adminCookie } }));
    const incOut = (incidents.incidents || []).find((r) => Number(r.id) === incidentId) || {};
    check(String(incOut.reporter_name || '').includes(OLD.last_name),
      'หลังลบเจ้าหน้าที่: GET /incidents ยังแสดงชื่อผู้แจ้ง', JSON.stringify(incOut.reporter_name));

    const timeAll = await json(await fetch(BASE + '/api/time/all?date=' + today, { headers: { Cookie: adminCookie } }));
    const timeOut = (timeAll.records || []).find((r) => Number(r.user_id) === owner && Number(r.id) === timeId) || {};
    check(timeOut.last_name === OLD.last_name, 'หลังลบเจ้าหน้าที่: ประวัติลงเวลายังแสดงชื่อเดิม', JSON.stringify(timeOut.last_name));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeLeaves) {
        try { await db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeTravels) {
        try { await db.prepare('DELETE FROM travel_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeMemos) {
        try { await db.prepare('DELETE FROM memos WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const b of madeBookings) {
        try { await db.prepare(`DELETE FROM ${b.table} WHERE id = ?`).run(b.id); } catch (e) { /* ignore */ }
      }
      for (const id of madeTime) {
        try { await db.prepare('DELETE FROM time_records WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeIncidents) {
        try { await db.prepare('DELETE FROM disasters WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeRooms) {
        try { await db.prepare('DELETE FROM rooms WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        // เคลียร์คำขอ/เอกสารที่ทดสอบสร้าง (ผู้ใช้ถูกลบไปแล้วในข้อ ④)
        try { await db.prepare('DELETE FROM leave_requests WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM travel_requests WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM memos WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM vehicle_bookings WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM room_bookings WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM time_records WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM disasters WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      if (savedLeaveApproversRaw === null) await db.prepare("DELETE FROM settings WHERE `key` = 'leave_approvers'").run();
      else await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'leave_approvers'").run(savedLeaveApproversRaw);
      if (admin) await db.prepare('UPDATE users SET signature = ? WHERE id = ?').run(savedAdminSignature, admin.id);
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
