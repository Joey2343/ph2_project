'use strict';
/**
 * admin แก้ไขคำขอลาได้ทุกขั้นตอนอนุมัติ (ผู้ใช้สั่ง 22 ธ.ค. 2569)
 *   · PUT /leaves/:id โดย admin บนรายการที่อนุมัติแล้ว → 200
 *   · แก้ approval_data ของขั้นที่อนุมัติแล้ว: note, position, choices (อนุญาต/ไม่อนุญาต)
 *     โดยยังคงผู้พิจารณา/ชื่อ/ลายเซ็น/เวลาเดิม และไม่รีเซ็ต status/approval_level
 *   · เปลี่ยนผู้อนุมัติของขั้นที่ยังไม่อนุมัติ (chosen_level1_id/2/3)
 *     แต่เปลี่ยนผู้อนุมัติของขั้นที่อนุมัติแล้วไม่ได้ → 400
 *   · เจ้าของ (ไม่ใช่ admin) แก้ approval_data/chosen ไม่ได้ (ถูกละเว้น)
 *   · GET /leave/approver-candidates?level=1 คืนรายชื่อขั้นผู้ตรวจสอบ
 *
 * ใช้: node scripts/test-leave-admin-edit.js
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
  const res = await fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
};

/** PUT /api/leaves/:id เป็น multipart/form-data (เหมือนฟอร์ม LeaveForm) */
const putLeaveForm = async (cookie, id, fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null) continue;
    fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const res = await fetch(BASE + '/api/leaves/' + id, {
    method: 'PUT',
    headers: { Cookie: cookie },
    body: fd,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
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
      `zzleaveadminedit_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ แก้ไขคำขอลา ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, position,
      'สพป.แพร่ เขต 2', 'staff', 'active', group, group === 'school' ? '54020001' : '', 1,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };
  const cookieOf = async (userId) => 'sid=' + (await auth.newSession(userId));
  const setSetting = (key, value) => db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(key, value);

  const mkLeave = async (userId, { status = 'pending', approvalLevel = 0, approvals = [], extra = {} } = {}) => {
    const info = await db.prepare(`INSERT INTO leave_requests
      (leave_no, user_id, leave_type, date_from, date_to, days, reason, writing_at, status, approval_level,
       approval_data, reviewed, chosen_level1_id, chosen_level2_id, chosen_level3_id, decided_by, decided_at, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/' + Date.now() + '/' + Math.floor(Math.random() * 10000), userId, 'ลาป่วย',
      '2026-12-20', '2026-12-20', 1, 'ทดสอบแก้ไขคำขอลา', 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2',
      status, approvalLevel, JSON.stringify(approvals), approvals.length ? 1 : 0,
      extra.chosen_level1_id || null, extra.chosen_level2_id || null, extra.chosen_level3_id || null,
      extra.decided_by || null, extra.decided_at || null, '2026-12-18 09:00:00'
    );
    const id = Number(info.insertId);
    madeLeaves.push(id);
    return id;
  };
  const rowOf = async (id) => db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  const parse = (text) => { try { const a = JSON.parse(text || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

  try {
    for (const key of ['leave_approvers', 'leave_approvers_school']) {
      const r = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
      backup[key] = r ? r.value : null;
    }

    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1").get();
    if (!admin) throw new Error('ไม่พบผู้ดูแลระบบในฐานข้อมูล');
    const cAdmin = await cookieOf(admin.id);

    const owner = await mkUser('owner');
    const approver1 = await mkUser('approver1');
    const alt1 = await mkUser('alt1', 'นักวิชาการศึกษา');
    const approver2 = await mkUser('approver2');
    const alt2 = await mkUser('alt2', 'ศึกษานิเทศก์');
    const approver3 = await mkUser('approver3');
    const alt3 = await mkUser('alt3', 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');

    await setSetting('leave_approvers', JSON.stringify({
      1: { [String(owner)]: approver1, '999991': alt1 },
      2: { [String(owner)]: approver2, '999992': alt2 },
      3: { [String(owner)]: approver3, '999993': alt3 },
    }));

    const cOwner = await cookieOf(owner);

    console.log('');
    console.log('① GET /leave/approver-candidates?level=1 คืนรายชื่อผู้ตรวจสอบ');

    const cand1 = await jget('/api/leave/approver-candidates?scope=office&level=1', cAdmin);
    const cand1Ids = ((cand1.body && cand1.body.approvers) || []).map((a) => Number(a.id));
    check(cand1.status === 200 && cand1Ids.includes(approver1) && cand1Ids.includes(alt1),
      'candidates level=1 คืนรายชื่อขั้นผู้ตรวจสอบ (เดิมรองรับแค่ 2/3)',
      JSON.stringify({ status: cand1.status, ids: cand1Ids }));

    console.log('');
    console.log('② admin แก้ไขรายละเอียด + ผลการพิจารณาของขั้นที่อนุมัติแล้ว');

    const initialApprovals = [
      {
        level: 1, by: approver1, name: 'ทดสอบ approver1', title: 'นาย', first_name: 'ทดสอบ', last_name: 'หนึ่ง',
        position: 'ตำแหน่งเดิม 1', workplace: 'สพป.', signature: 'staff/sig1.png', role: 'staff',
        at: '2026-12-18 09:00:00', note: 'ตรวจสอบแล้ว', choices: ['ตรวจสอบแล้ว'],
      },
      {
        level: 2, by: approver2, name: 'ทดสอบ approver2', title: 'นาย', first_name: 'ทดสอบ', last_name: 'สอง',
        position: 'ตำแหน่งเดิม 2', workplace: 'สพป.', signature: 'staff/sig2.png', role: 'staff',
        at: '2026-12-18 10:00:00', note: 'เห็นควรอนุญาต', choices: ['เห็นควรอนุญาต'],
      },
      {
        level: 3, by: approver3, name: 'ทดสอบ approver3', title: 'นาย', first_name: 'ทดสอบ', last_name: 'สาม',
        position: 'ตำแหน่งเดิม 3', workplace: 'สพป.', signature: 'staff/sig3.png', role: 'staff',
        at: '2026-12-18 11:00:00', note: '', choices: ['อนุญาต'],
      },
    ];
    const leaveApproved = await mkLeave(owner, {
      status: 'approved', approvalLevel: 3, approvals: initialApprovals,
      extra: { decided_by: approver3, decided_at: '2026-12-18 11:00:00' },
    });

    const patch = [
      { level: 1, note: 'ตรวจสอบแก้ไข', position: 'ตำแหน่งแก้ไข 1', choices: ['ตรวจสอบแล้ว'] },
      { level: 2, note: 'ไม่เห็นควรอนุญาต', position: 'ตำแหน่งแก้ไข 2', choices: ['ไม่เห็นควรอนุญาต'] },
      { level: 3, note: 'คำสั่งแก้ไข', position: 'ตำแหน่งแก้ไข 3', choices: ['ไม่อนุญาต'] },
    ];
    const r1 = await putLeaveForm(cAdmin, leaveApproved, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-21', days: '2',
      reason: 'แก้ไขโดยแอดมิน', writing_at: 'สนง.ทดสอบ',
      approval_data: patch,
      chosen_level1_id: '', chosen_level2_id: '', chosen_level3_id: '',
    });
    check(r1.status === 200 && r1.body.ok, 'PUT /leaves/:id (admin, approved) → 200', JSON.stringify(r1.body).slice(0, 200));
    const row1 = await rowOf(leaveApproved);
    const arr1 = parse(row1.approval_data);
    check(row1.reason === 'แก้ไขโดยแอดมิน' && row1.date_from === '2026-12-20' && Number(row1.days) === 2,
      'แก้รายละเอียดคำขอ (เหตุผล/วันที่/จำนวนวัน) ได้', JSON.stringify({ reason: row1.reason, from: row1.date_from, days: row1.days }));
    check(row1.status === 'approved' && Number(row1.approval_level) === 3 &&
      Number(row1.decided_by) === Number(approver3) && row1.decided_at === '2026-12-18 11:00:00',
      'สถานะ/approval_level/decided_by/decided_at เดิมไม่เปลี่ยน',
      JSON.stringify({ status: row1.status, lv: row1.approval_level, by: row1.decided_by, at: row1.decided_at }));
    check(arr1.length === 3, 'จำนวนขั้นใน approval_data ยังเป็น 3', JSON.stringify(arr1.map((a) => a.level)));
    const lv3 = arr1.find((a) => Number(a.level) === 3) || {};
    const lv2 = arr1.find((a) => Number(a.level) === 2) || {};
    check(Array.isArray(lv3.choices) && lv3.choices.length === 1 && lv3.choices[0] === 'ไม่อนุญาต',
      'ปุ่มติ๊กขั้นที่ 3 เปลี่ยนเป็น "ไม่อนุญาต"', JSON.stringify(lv3.choices));
    check(lv3.position === 'ตำแหน่งแก้ไข 3' && lv3.note === 'คำสั่งแก้ไข',
      'ตำแหน่ง/ข้อความขั้นที่ 3 ถูกแก้', JSON.stringify({ position: lv3.position, note: lv3.note }));
    check(Array.isArray(lv2.choices) && lv2.choices.includes('ไม่เห็นควรอนุญาต') && lv2.position === 'ตำแหน่งแก้ไข 2',
      'ปุ่มติ๊ก/ตำแหน่งขั้นที่ 2 ถูกแก้', JSON.stringify({ choices: lv2.choices, position: lv2.position }));
    const preserved = [1, 2, 3].every((n) => {
      const a = arr1.find((x) => Number(x.level) === n) || {};
      const old = initialApprovals.find((x) => x.level === n);
      return Number(a.by) === old.by && a.name === old.name && a.signature === old.signature &&
        a.at === old.at && a.title === old.title && a.first_name === old.first_name && a.last_name === old.last_name;
    });
    check(preserved, 'ผู้พิจารณา/ชื่อ/ลายเซ็น/เวลาเดิมของทุกขั้นยังอยู่ครบ (ไม่ถูกเขียนทับ)',
      JSON.stringify(arr1.map((a) => ({ lv: a.level, by: a.by, at: a.at, sig: a.signature }))));

    console.log('');
    console.log('③ เปลี่ยนผู้อนุมัติของขั้นที่ยังไม่อนุมัติได้ + เปลี่ยนขั้นที่อนุมัติแล้วไม่ได้');

    const leavePending = await mkLeave(owner, {
      status: 'pending', approvalLevel: 1,
      approvals: [initialApprovals[0]],
      extra: { chosen_level1_id: null, chosen_level2_id: null, chosen_level3_id: null },
    });
    const r2 = await putLeaveForm(cAdmin, leavePending, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-20', days: '1',
      reason: 'ทดสอบเปลี่ยนผู้อนุมัติ', writing_at: 'สนง.ทดสอบ',
      chosen_level1_id: '',
      chosen_level2_id: String(alt2),
      chosen_level3_id: String(alt3),
    });
    check(r2.status === 200 && r2.body.ok, 'admin เปลี่ยนผู้อนุมัติขั้น 2/3 ที่ยังไม่อนุมัติ → 200', JSON.stringify(r2.body).slice(0, 200));
    const row2 = await rowOf(leavePending);
    check(Number(row2.chosen_level2_id) === alt2 && Number(row2.chosen_level3_id) === alt3,
      'บันทึก chosen_level2_id/chosen_level3_id ตามที่เลือก',
      JSON.stringify({ c2: row2.chosen_level2_id, c3: row2.chosen_level3_id }));
    check(row2.status === 'pending' && Number(row2.approval_level) === 1 && parse(row2.approval_data).length === 1,
      'การอนุมัติขั้นที่ 1 เดิมยังอยู่ (ไม่ถูกรีเซ็ต)', JSON.stringify({ status: row2.status, lv: row2.approval_level, n: parse(row2.approval_data).length }));

    const list2 = await jget('/api/leaves', cAdmin);
    const mine2 = ((list2.body && list2.body.requests) || []).find((x) => Number(x.id) === leavePending);
    check(mine2 && Number(mine2.chosen_level2_id) === alt2 && Number(mine2.chosen_level3_id) === alt3 &&
      JSON.stringify(mine2.chain) === JSON.stringify([1, 2, 3]),
      'GET /leaves คืน chosen_level2/3 + chain [1,2,3]', JSON.stringify(mine2 && { c2: mine2.chosen_level2_id, c3: mine2.chosen_level3_id, chain: mine2.chain }));

    const r2bad = await putLeaveForm(cAdmin, leavePending, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-20', days: '1', reason: 'ทดสอบ',
      chosen_level2_id: String(owner),
    });
    check(r2bad.status === 400, 'เลือกผู้อนุมัติที่ไม่อยู่ในรายชื่อ → 400', JSON.stringify(r2bad.body).slice(0, 160));

    const r3 = await putLeaveForm(cAdmin, leavePending, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-20', days: '1', reason: 'ทดสอบ',
      chosen_level1_id: String(alt1),
    });
    check(r3.status === 400, 'เปลี่ยนผู้อนุมัติของขั้นที่อนุมัติแล้ว (ขั้น 1) → 400', JSON.stringify(r3.body).slice(0, 160));
    const row3 = await rowOf(leavePending);
    check(Number(row3.chosen_level1_id || 0) === 0 && parse(row3.approval_data).length === 1,
      'ไม่บันทึกการเปลี่ยนผู้อนุมัติขั้นที่อนุมัติแล้ว');
    check(Boolean(r3.body && r3.body.error && String(r3.body.error).includes('อนุมัติแล้ว')),
      'ข้อความแจ้งว่าขั้นนี้อนุมัติแล้ว', JSON.stringify(r3.body));

    const r3b = await putLeaveForm(cAdmin, leaveApproved, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-21', days: '2', reason: 'แก้ไขโดยแอดมิน',
      chosen_level2_id: String(alt2),
    });
    check(r3b.status === 400, 'เปลี่ยนผู้อนุมัติของขั้นที่อนุมัติแล้วในคำขอ approved → 400', JSON.stringify(r3b.body).slice(0, 160));

    console.log('');
    console.log('④ เจ้าของ (ไม่ใช่ admin) แก้ข้อมูลอนุมัติไม่ได้');

    const ownerPatch = [{ level: 3, note: 'เจ้าของแก้', position: 'ตำแหน่งปลอม', choices: ['อนุญาต'] }];
    const r4 = await putLeaveForm(cOwner, leaveApproved, {
      leave_type: 'ลาป่วย', date_from: '2026-12-20', date_to: '2026-12-21', days: '2', reason: 'เจ้าของแก้รายละเอียด',
      approval_data: ownerPatch,
      chosen_level2_id: String(alt2),
      chosen_level3_id: String(alt3),
    });
    check(r4.status === 200 && r4.body.ok, 'เจ้าของแก้รายละเอียดคำขอของตัวเองได้ (พฤติกรรมเดิม)', JSON.stringify(r4.body).slice(0, 160));
    const row4 = await rowOf(leaveApproved);
    const arr4 = parse(row4.approval_data);
    const lv3b = arr4.find((a) => Number(a.level) === 3) || {};
    check(lv3b.position === 'ตำแหน่งแก้ไข 3' && lv3b.choices.includes('ไม่อนุญาต') && !lv3b.choices.includes('อนุญาต'),
      'approval_data ที่เจ้าของส่งมาถูกเพิกเฉย (ผลการพิจารณาเดิมยังอยู่)', JSON.stringify({ pos: lv3b.position, choices: lv3b.choices }));
    check(!row4.chosen_level2_id && !row4.chosen_level3_id,
      'chosen_level2/3 ที่เจ้าของส่งมาถูกเพิกเฉย', JSON.stringify({ c2: row4.chosen_level2_id, c3: row4.chosen_level3_id }));
    check(row4.status === 'approved' && Number(row4.approval_level) === 3,
      'สถานะ approved/approval_level ยังเดิมหลังเจ้าของแก้', JSON.stringify({ status: row4.status, lv: row4.approval_level }));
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
