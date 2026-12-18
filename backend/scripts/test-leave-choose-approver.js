'use strict';
/**
 * ทดสอบ "ส่งต่อคำขอลาไปยังผู้อนุมัติที่เลือกได้" (ผู้ใช้สั่ง 18 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① GET /leave/approver-candidates?scope=&level=
 *        · office → คอลัมน์ ❷/❸ ของ settings.leave_approvers
 *        · school → คอลัมน์ ❷/❸ ของ settings.leave_approvers_school
 *   ② ผู้ตรวจสอบ (ขั้น 1) เลือกผู้อนุมัติขั้นต้น (chosen_level2_id)
 *        · คนที่เลือกเป็นผู้อนุมัติขั้นต้นของคำขอใบนั้น
 *        · คนเดิมที่ตั้งไว้ในสายกดอนุมัติไม่ได้ (403)
 *        · เลือกคนนอก/ผิดกลุ่ม → 400 และไม่บันทึก
 *   ③ ผู้อนุมัติขั้นต้น (ขั้น 2) เลือกผู้อนุมัติ (chosen_level3_id) + ตำแหน่ง
 *        · คนที่เลือกเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น
 *        · คนเดิมในสายกดไม่ได้ (403) · เลือกซ้ำ/คนนอก → 400
 *   ④ สายที่ตั้งไว้มีแค่ ❶ แต่เลือกผู้อนุมัติขั้นต้น → เพิ่มขั้น 2 ให้อัตโนมัติ
 *   ⑤ สายสถานศึกษาใช้ชุดรายชื่อของสถานศึกษาแยกจาก สพป.
 *   ⑥ ป้ายแจ้งเตือน /my-pending นับให้คนที่ถูกเลือก
 *
 * ใช้: node scripts/test-leave-choose-approver.js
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

const jget = async (p, cookie) => {
  const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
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
  const madeLeaves = [];
  const backup = {};

  const mkUser = async (tag, position = 'เจ้าหน้าที่', group = 'office') => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, can_approve, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzleavechoose_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ เลือกผู้อนุมัติ ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, position,
      group === 'school' ? '54020001 โรงเรียนทดสอบ' : 'สพป.แพร่ เขต 2', 'staff', 'active',
      group, group === 'school' ? '54020001' : '', 1,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const cookieOf = async (userId) => 'sid=' + (await auth.newSession(userId));

  const mkLeave = async (userId, type = 'ลาป่วย') => {
    const info = await db.prepare(`INSERT INTO leave_requests
      (leave_no, user_id, leave_type, date_from, date_to, days, reason, status, approval_level, approval_data, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/' + Date.now() + '/' + Math.floor(Math.random() * 10000), userId, type,
      '2026-12-20', '2026-12-20', 1, 'ทดสอบเลือกผู้อนุมัติ', 'pending', 0, '[]', '2026-12-18 09:00:00'
    );
    const id = Number(info.insertId);
    madeLeaves.push(id);
    return id;
  };

  const rowOf = async (id) => db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  const approvalLevelsOf = (row) => {
    try { return JSON.parse((row && row.approval_data) || '[]').map((a) => Number(a.level)); }
    catch (e) { return []; }
  };
  const pendingTotal = async (cookie) => {
    const d = await jget('/api/my-pending', cookie);
    const lv = (d.body && d.body.approve && d.body.approve.leave) || {};
    return Object.keys(lv).filter((k) => k !== 'group').reduce((n, k) => n + Number(lv[k] || 0), 0);
  };
  const setSetting = (key, value) => db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(key, value);

  try {
    for (const key of ['leave_approvers', 'leave_approvers_school']) {
      const r = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
      backup[key] = r ? r.value : null;
    }

    const requester = await mkUser('requester');
    const reviewer = await mkUser('reviewer', 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const configured2 = await mkUser('configured2', 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const chosen2 = await mkUser('chosen2', 'ศึกษานิเทศก์');
    const configured3 = await mkUser('configured3', 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const chosen3 = await mkUser('chosen3', 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');

    const schoolRequester = await mkUser('schoolreq', 'เจ้าหน้าที่', 'school');
    const schoolReviewer = await mkUser('schoolreviewer');
    const schoolChosen2 = await mkUser('schoolchosen2');
    const schoolChosen3 = await mkUser('schoolchosen3');
    const schoolConfigured2 = await mkUser('schoolconfigured2');
    const schoolConfigured3 = await mkUser('schoolconfigured3');

    // สาย สพป.: ผู้ขอ → ❶ reviewer · ❷ configured2 · ❸ configured3
    // และมีแถวอื่นที่ตั้ง chosen2/chosen3 ไว้ในคอลัมน์ ❷/❸ เพื่อให้อยู่ในรายชื่อตัวเลือก
    await setSetting('leave_approvers', JSON.stringify({
      1: { [String(requester)]: reviewer },
      2: { [String(requester)]: configured2, '999999': chosen2 },
      3: { [String(requester)]: configured3, '999998': chosen3 },
    }));
    // สายสถานศึกษา: คนละชุดกับ สพป.
    await setSetting('leave_approvers_school', JSON.stringify({
      1: { [String(schoolRequester)]: schoolReviewer },
      2: { [String(schoolRequester)]: schoolConfigured2, '999997': schoolChosen2 },
      3: { [String(schoolRequester)]: schoolConfigured3, '999996': schoolChosen3 },
    }));

    const cRequester = await cookieOf(requester);
    const cReviewer = await cookieOf(reviewer);
    const cConfigured2 = await cookieOf(configured2);
    const cChosen2 = await cookieOf(chosen2);
    const cConfigured3 = await cookieOf(configured3);
    const cChosen3 = await cookieOf(chosen3);
    const cSchoolRequester = await cookieOf(schoolRequester);
    const cSchoolReviewer = await cookieOf(schoolReviewer);
    const cSchoolChosen2 = await cookieOf(schoolChosen2);
    const cSchoolChosen3 = await cookieOf(schoolChosen3);

    /* ── ① รายชื่อตัวเลือก แยกตามหน้า/คอลัมน์ ─────────────────────────── */
    console.log('');
    console.log('① รายชื่อตัวเลือกผู้อนุมัติ (คอลัมน์ ❷/❸ แยก สพป. / สถานศึกษา)');

    const off2 = await jget('/api/leave/approver-candidates?scope=office&level=2', cRequester);
    const off2Ids = ((off2.body && off2.body.approvers) || []).map((a) => Number(a.id));
    check(off2.status === 200, `GET candidates office level 2 → 200 (ได้ ${off2.status})`);
    check(off2Ids.includes(configured2) && off2Ids.includes(chosen2),
      'office ❷ มีทั้งคนที่ตั้งไว้และคนที่จะเลือก', JSON.stringify(off2Ids));
    check(!off2Ids.includes(schoolChosen2) && !off2Ids.includes(chosen3),
      'office ❷ ไม่มีคนของสายสถานศึกษา/คอลัมน์ ❸', JSON.stringify(off2Ids));
    const off2Row = (off2.body && off2.body.approvers || []).find((a) => Number(a.id) === chosen2);
    check(off2Row && off2Row.name && String(off2Row.name).includes('chosen2'),
      'คืนชื่อ-สกุลของผู้อนุมัติให้หน้าเว็บแสดง', JSON.stringify(off2Row));

    const off3 = await jget('/api/leave/approver-candidates?scope=office&level=3', cRequester);
    const off3Ids = ((off3.body && off3.body.approvers) || []).map((a) => Number(a.id));
    check(off3Ids.includes(configured3) && off3Ids.includes(chosen3) && !off3Ids.includes(chosen2),
      'office ❸ มีเฉพาะรายชื่อคอลัมน์ ❸', JSON.stringify(off3Ids));

    const sch2 = await jget('/api/leave/approver-candidates?scope=school&level=2', cRequester);
    const sch2Ids = ((sch2.body && sch2.body.approvers) || []).map((a) => Number(a.id));
    check(sch2Ids.includes(schoolConfigured2) && sch2Ids.includes(schoolChosen2) &&
      !sch2Ids.includes(chosen2),
      'school ❷ ใช้รายชื่อจาก leave_approvers_school แยกจาก สพป.', JSON.stringify(sch2Ids));

    const sch3 = await jget('/api/leave/approver-candidates?scope=school&level=3', cRequester);
    const sch3Ids = ((sch3.body && sch3.body.approvers) || []).map((a) => Number(a.id));
    check(sch3Ids.includes(schoolConfigured3) && sch3Ids.includes(schoolChosen3) &&
      !sch3Ids.includes(chosen3),
      'school ❸ ใช้รายชื่อจาก leave_approvers_school แยกจาก สพป.', JSON.stringify(sch3Ids));

    /* ── ② + ③ flow สพป.: ตรวจสอบเลือกขั้นต้น → อนุมัติขั้นต้นเลือกผู้อนุมัติ ── */
    console.log('');
    console.log('② สาย สพป.: ตรวจสอบเลือกผู้อนุมัติขั้นต้น → อนุมัติขั้นต้นเลือกผู้อนุมัติ + ตำแหน่ง');

    const leave1 = await mkLeave(requester, 'ลาป่วย');
    const beforeChosen2 = await pendingTotal(cChosen2);
    const beforeConfigured2 = await pendingTotal(cConfigured2);

    const rev1 = await jput('/api/leaves/' + leave1 + '/review', cReviewer, {
      reviewed_stats: { 'ลาป่วย': { used: 1 } },
      chosen_level2_id: chosen2,
    });
    check(rev1.status === 200, `PUT review + chosen_level2_id → 200 (ได้ ${rev1.status})`,
      JSON.stringify(rev1.body));
    const row1a = await rowOf(leave1);
    check(Number(row1a.chosen_level2_id) === chosen2, 'บันทึก chosen_level2_id = คนที่เลือก',
      JSON.stringify(row1a.chosen_level2_id));
    check(JSON.stringify(rev1.body && rev1.body.row && rev1.body.row.chain) === JSON.stringify([1, 2, 3]),
      'response row.chain = [1,2,3]', JSON.stringify(rev1.body && rev1.body.row && rev1.body.row.chain));
    check(Number(rev1.body && rev1.body.row && rev1.body.row.chosen_level2_id) === chosen2,
      'response row.chosen_level2_id = คนที่เลือก');

    const afterChosen2 = await pendingTotal(cChosen2);
    const afterConfigured2 = await pendingTotal(cConfigured2);
    check(afterChosen2 === beforeChosen2 + 1,
      'ป้าย /my-pending ของคนที่ถูกเลือกเพิ่มขึ้น 1', `${beforeChosen2} → ${afterChosen2}`);
    check(afterConfigured2 === beforeConfigured2,
      'ป้าย /my-pending ของคนเดิมในสายไม่เพิ่ม', `${beforeConfigured2} → ${afterConfigured2}`);

    const list1 = await jget('/api/leaves', cRequester);
    const mine1 = ((list1.body && list1.body.requests) || []).find((x) => Number(x.id) === leave1);
    check(mine1 && Number(mine1.chosen_level2_id) === chosen2 &&
      JSON.stringify(mine1.chain) === JSON.stringify([1, 2, 3]),
      'GET /leaves คืน chosen_level2_id + chain ให้หน้าเว็บวาดปุ่มถูกคน',
      JSON.stringify(mine1 && { chosen_level2_id: mine1.chosen_level2_id, chain: mine1.chain }));

    // คนเดิมที่ตั้งไว้ในคอลัมน์ ❷ ต้องกดไม่ได้แล้ว
    const old2 = await jput('/api/leaves/' + leave1 + '/approve', cConfigured2, { note: 'ขั้นต้น' });
    check(old2.status === 403, `คนเดิมในสาย (ขั้นต้น) → 403 (ได้ ${old2.status})`,
      JSON.stringify(old2.body));

    // คนที่เลือกกดอนุมัติขั้นต้น + เลือกผู้อนุมัติขั้นสุดท้าย + ตำแหน่ง
    const a2 = await jput('/api/leaves/' + leave1 + '/approve', cChosen2, {
      note: 'เห็นควรอนุญาต',
      position: 'ตำแหน่งขั้นต้นที่เลือก',
      chosen_level3_id: chosen3,
    });
    check(a2.status === 200 && a2.body && a2.body.approved === false,
      `PUT approve (ขั้นต้น) + chosen_level3_id → 200 ยังไม่จบ (ได้ ${a2.status})`,
      JSON.stringify(a2.body));
    const row1b = await rowOf(leave1);
    check(Number(row1b.chosen_level3_id) === chosen3, 'บันทึก chosen_level3_id = คนที่เลือก',
      JSON.stringify(row1b.chosen_level3_id));
    check(row1b.status === 'pending' && Number(row1b.approval_level) === 2,
      'สถานะ pending · approval_level = 2', JSON.stringify({ status: row1b.status, level: row1b.approval_level }));
    const ap1 = JSON.parse(row1b.approval_data || '[]');
    check(ap1.length === 2 && ap1[1].by === chosen2 && ap1[1].position === 'ตำแหน่งขั้นต้นที่เลือก',
      'approval_data ของขั้นต้นเป็นคนที่เลือก + บันทึกตำแหน่ง',
      JSON.stringify(ap1[1]));
    check(JSON.stringify(a2.body && a2.body.row && a2.body.row.chain) === JSON.stringify([1, 2, 3]) &&
      Number(a2.body.row.chosen_level3_id) === chosen3,
      'response row มี chain + chosen_level3_id');

    // คนเดิมในคอลัมน์ ❸ ต้องกดไม่ได้แล้ว
    const old3 = await jput('/api/leaves/' + leave1 + '/approve', cConfigured3, { note: 'อนุมัติ' });
    check(old3.status === 403, `คนเดิมในสาย (ขั้นสุดท้าย) → 403 (ได้ ${old3.status})`,
      JSON.stringify(old3.body));

    // คนที่เลือก (ขั้น 3) อนุมัติปิดเรื่อง
    const a3 = await jput('/api/leaves/' + leave1 + '/approve', cChosen3, {
      note: 'อนุมัติ',
      position: 'ตำแหน่งผู้อนุมัติที่เลือก',
    });
    check(a3.status === 200 && a3.body && a3.body.approved === true,
      `PUT approve (ขั้นสุดท้าย) โดยคนที่เลือก → approved (ได้ ${a3.status})`,
      JSON.stringify(a3.body));
    const row1c = await rowOf(leave1);
    check(row1c.status === 'approved' && JSON.stringify(approvalLevelsOf(row1c)) === JSON.stringify([1, 2, 3]),
      'สถานะ approved · approval_data = [1,2,3]', JSON.stringify(approvalLevelsOf(row1c)));
    const ap1c = JSON.parse(row1c.approval_data || '[]');
    check(ap1c[2] && ap1c[2].by === chosen3 && ap1c[2].position === 'ตำแหน่งผู้อนุมัติที่เลือก',
      'approval_data ขั้นสุดท้ายเป็นคนที่เลือก + ตำแหน่ง', JSON.stringify(ap1c[2]));

    /* ── ④ ตรวจสอบข้อผิดพลาด: เลือกคนผิดกลุ่ม/คนนอก/ซ้ำ ────────────────── */
    console.log('');
    console.log('③ ตรวจสอบการเลือกคนผิดกลุ่ม/คนนอก/ซ้ำ');

    const leave2 = await mkLeave(requester, 'ลากิจ');
    const bad2 = await jput('/api/leaves/' + leave2 + '/review', cReviewer, {
      chosen_level2_id: schoolChosen2,
    });
    check(bad2.status === 400, `เลือกผู้อนุมัติขั้นต้นนอกชุด (ผิดกลุ่ม) → 400 (ได้ ${bad2.status})`,
      JSON.stringify(bad2.body));
    const row2a = await rowOf(leave2);
    check(!row2a.chosen_level2_id && Number(row2a.reviewed) === 0 && row2a.status === 'pending',
      'ไม่บันทึกค่า/ไม่เปลี่ยนสถานะเมื่อเลือกผิด', JSON.stringify(row2a));

    const rev2 = await jput('/api/leaves/' + leave2 + '/review', cReviewer, { chosen_level2_id: chosen2 });
    check(rev2.status === 200, `ตรวจสอบด้วยคนที่ถูกต้อง → 200 (ได้ ${rev2.status})`);

    const bad3 = await jput('/api/leaves/' + leave2 + '/approve', cChosen2, {
      note: 'เห็นควรอนุญาต', chosen_level3_id: schoolChosen3,
    });
    check(bad3.status === 400, `เลือกผู้อนุมัติ (ขั้น 3) นอกชุด → 400 (ได้ ${bad3.status})`,
      JSON.stringify(bad3.body));
    const row2b = await rowOf(leave2);
    check(!row2b.chosen_level3_id && Number(row2b.approval_level) === 1 &&
      approvalLevelsOf(row2b).length === 1,
      'ไม่บันทึก/ไม่เลื่อนขั้นเมื่อเลือกผู้อนุมัติผิด', JSON.stringify({ c3: row2b.chosen_level3_id, lv: row2b.approval_level }));

    const bad3b = await jput('/api/leaves/' + leave2 + '/approve', cChosen2, {
      note: 'เห็นควรอนุญาต', chosen_level3_id: requester,
    });
    check(bad3b.status === 400, `เลือกคนที่ไม่ได้อยู่ในรายชื่อ → 400 (ได้ ${bad3b.status})`,
      JSON.stringify(bad3b.body));

    // เลือกซ้ำ (จำลองว่ามีการบันทึก chosen_level3_id ไว้แล้ว)
    const leave2b = await mkLeave(requester, 'ลาป่วย');
    await db.prepare('UPDATE leave_requests SET chosen_level2_id = ?, chosen_level3_id = ?, approval_level = 1, approval_data = ?, reviewed = 1 WHERE id = ?')
      .run(chosen2, chosen3, JSON.stringify([{ level: 1, by: reviewer, name: 'ผู้ตรวจสอบ', at: '2026-12-18 09:00:00' }]), leave2b);
    const dup3 = await jput('/api/leaves/' + leave2b + '/approve', cChosen2, {
      note: 'เห็นควรอนุญาต', chosen_level3_id: chosen3,
    });
    check(dup3.status === 400, `เลือกผู้อนุมัติซ้ำ → 400 (ได้ ${dup3.status})`, JSON.stringify(dup3.body));

    // ไม่อนุมัติโดยคนที่ถูกเลือก (ต้องไม่โดน 403)
    const leave2c = await mkLeave(requester, 'ลาป่วย');
    await jput('/api/leaves/' + leave2c + '/review', cReviewer, { chosen_level2_id: chosen2 });
    const rej = await jput('/api/leaves/' + leave2c + '/reject', cChosen2, { note: 'ไม่ควรอนุญาต' });
    check(rej.status === 200, `คนที่ถูกเลือกกดไม่อนุมัติได้ → 200 (ได้ ${rej.status})`,
      JSON.stringify(rej.body));

    /* ── ⑤ สายที่ตั้งไว้มีแค่ ❶ แต่เลือกผู้อนุมัติขั้นต้น → เพิ่มขั้น 2 ───── */
    console.log('');
    console.log('④ สายตั้งไว้แค่ ❶ แต่เลือกผู้อนุมัติขั้นต้น → เพิ่มขั้น 2 ให้อัตโนมัติ');

    const requester2 = await mkUser('requester2');
    // แถว requester2 มีแค่ ❶ (❷/❸ ยังมีคนของแถวอื่นไว้ให้เลือก)
    await setSetting('leave_approvers', JSON.stringify({
      1: { [String(requester)]: reviewer, [String(requester2)]: reviewer },
      2: { [String(requester)]: configured2, '999999': chosen2 },
      3: { [String(requester)]: configured3, '999998': chosen3 },
    }));
    const leave3 = await mkLeave(requester2, 'ลาป่วย');
    const rev3 = await jput('/api/leaves/' + leave3 + '/review', cReviewer, { chosen_level2_id: chosen2 });
    check(rev3.status === 200 && JSON.stringify(rev3.body.row.chain) === JSON.stringify([1, 2]),
      'เลือกผู้อนุมัติขั้นต้นแล้ว chain กลายเป็น [1,2] (ไม่จบที่ตรวจสอบ)',
      JSON.stringify(rev3.body && rev3.body.row && rev3.body.row.chain));
    const a3b = await jput('/api/leaves/' + leave3 + '/approve', cChosen2, {
      note: 'เห็นควรอนุญาต', position: 'ตำแหน่งขั้นต้น', chosen_level3_id: chosen3,
    });
    check(a3b.status === 200 && a3b.body.approved === false &&
      JSON.stringify(a3b.body.row.chain) === JSON.stringify([1, 2, 3]),
      'เลือกผู้อนุมัติขั้นสุดท้าย → chain กลายเป็น [1,2,3]', JSON.stringify(a3b.body));
    const a3c = await jput('/api/leaves/' + leave3 + '/approve', cChosen3, { note: 'อนุมัติ' });
    check(a3c.status === 200 && a3c.body.approved === true,
      'ผู้อนุมัติที่เลือกอนุมัติปิดเรื่องได้ → approved', JSON.stringify(a3c.body));

    /* ── ⑥ สายสถานศึกษา ───────────────────────────────────────────────── */
    console.log('');
    console.log('⑤ สายสถานศึกษา: ใช้รายชื่อฝั่งสถานศึกษา + เลือกผู้อนุมัติขั้นต้น/ผู้อนุมัติ');

    const leave4 = await mkLeave(schoolRequester, 'ลาป่วย');
    const badSchool = await jput('/api/leaves/' + leave4 + '/review', cSchoolReviewer, {
      chosen_level2_id: chosen2, // อยู่คนละชุด (office)
    });
    check(badSchool.status === 400, `สถานศึกษาเลือกคนจากชุด สพป. → 400 (ได้ ${badSchool.status})`,
      JSON.stringify(badSchool.body));
    const rev4 = await jput('/api/leaves/' + leave4 + '/review', cSchoolReviewer, {
      chosen_level2_id: schoolChosen2,
    });
    check(rev4.status === 200 && Number(rev4.body.row.chosen_level2_id) === schoolChosen2,
      'สถานศึกษา: ตรวจสอบเลือกผู้อนุมัติขั้นต้นได้', JSON.stringify(rev4.body));
    const a4b = await jput('/api/leaves/' + leave4 + '/approve', cSchoolChosen2, {
      note: 'เห็นควรอนุญาต',
      position: 'ผู้อำนวยการโรงเรียนทดสอบ',
      chosen_level3_id: schoolChosen3,
    });
    check(a4b.status === 200 && a4b.body.approved === false &&
      Number(a4b.body.row.chosen_level3_id) === schoolChosen3,
      'สถานศึกษา: อนุมัติขั้นต้นเลือกผู้อนุมัติขั้นสุดท้าย + ตำแหน่ง ได้',
      JSON.stringify(a4b.body));
    const row4b = await rowOf(leave4);
    const ap4 = JSON.parse(row4b.approval_data || '[]');
    check(ap4.length === 2 && ap4[1] && ap4[1].position === 'ผู้อำนวยการโรงเรียนทดสอบ',
      'สถานศึกษา: บันทึกตำแหน่งที่เลือกใน approval_data', JSON.stringify(ap4[1]));
    const a4c = await jput('/api/leaves/' + leave4 + '/approve', cSchoolChosen3, {
      note: 'อนุญาต', position: 'ผู้อำนวยการโรงเรียนทดสอบ',
    });
    check(a4c.status === 200 && a4c.body.approved === true,
      'สถานศึกษา: ผู้อนุมัติที่เลือกอนุมัติปิดเรื่องได้', JSON.stringify(a4c.body));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeLeaves) {
        try { await db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const key of ['leave_approvers', 'leave_approvers_school']) {
        if (backup[key] === null) await db.prepare('DELETE FROM settings WHERE `key` = ?').run(key);
        else await setSetting(key, backup[key]);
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
