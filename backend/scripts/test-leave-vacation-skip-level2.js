'use strict';
/**
 * ทดสอบ "ตรวจสอบคำขอลาพักผ่อน: ข้ามผู้อนุมัติขั้นต้น" (ผู้ใช้สั่ง 18 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① คำขอลาพักผ่อน + skip_level2 = true + chosen_level3_id (คอลัมน์ ❸)
 *        → บันทึก skip_level2 = 1, chosen_level3_id = คนที่เลือก, chosen_level2_id = NULL
 *        → chain กลายเป็น [1,3] (ส่งถึงผู้อนุมัติทันที ไม่ผ่านขั้นอนุมัติขั้นต้น)
 *   ② ผู้อนุมัติขั้นต้น (ขั้น 2) กดไม่ได้ (403) · ผู้อนุมัติคนเดิมในสายก็กดไม่ได้ถ้ามีคนถูกเลือก (403)
 *   ③ ผู้อนุมัติที่เลือก (ขั้น 3) อนุมัติปิดเรื่องได้ → approved · approval_data = [1,3]
 *   ④ ไม่เลือกผู้อนุมัติ / เลือกคนนอกคอลัมน์ ❸ → 400
 *   ⑤ สายที่ตั้งไว้มีแค่ ❶ แต่ข้ามขั้นต้น + เลือกผู้อนุมัติ → chain เป็น [1,3]
 *   ⑥ ป้าย /my-pending ของคนที่ถูกเลือกเพิ่มขึ้น (ขั้น 3)
 *   ⑦ คำขอลาป่วย/ลากิจ/ลาคลอด ข้ามผู้อนุมัติขั้นต้นได้เหมือนลาพักผ่อน (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 * ใช้: node scripts/test-leave-vacation-skip-level2.js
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
  let backupLeaveApprovers = null;

  const setSetting = (key, value) => db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(key, value);

  const mkUser = async (tag, position = 'เจ้าหน้าที่') => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, can_approve, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzleaveskip_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ ข้ามขั้นต้น ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, position,
      'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '', 1,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const cookieOf = async (userId) => 'sid=' + (await auth.newSession(userId));

  const mkLeave = async (userId, type) => {
    const info = await db.prepare(`INSERT INTO leave_requests
      (leave_no, user_id, leave_type, date_from, date_to, days, reason, status, approval_level, approval_data, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/' + Date.now() + '/' + Math.floor(Math.random() * 10000), userId, type,
      '2026-12-22', '2026-12-22', 1, 'ทดสอบข้ามผู้อนุมัติขั้นต้น', 'pending', 0, '[]', '2026-12-18 09:00:00'
    );
    const id = Number(info.insertId);
    madeLeaves.push(id);
    return id;
  };

  const rowOf = async (id) => db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  const levelsOf = (row) => {
    try { return JSON.parse((row && row.approval_data) || '[]').map((a) => Number(a.level)); }
    catch (e) { return []; }
  };
  const pendingTotal = async (cookie) => {
    const d = await jget('/api/my-pending', cookie);
    const lv = (d.body && d.body.approve && d.body.approve.leave) || {};
    return Object.keys(lv).filter((k) => k !== 'group').reduce((n, k) => n + Number(lv[k] || 0), 0);
  };

  try {
    const saved = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
    backupLeaveApprovers = saved ? saved.value : null;

    const requester = await mkUser('requester');
    const requester2 = await mkUser('requester2');
    const reviewer = await mkUser('reviewer', 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const configured2 = await mkUser('configured2', 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const configured3 = await mkUser('configured3', 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    const chosen3 = await mkUser('chosen3', 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');

    // สาย สพป.: requester → ❶ reviewer · ❷ configured2 · ❸ configured3
    // (chosen3 อยู่ในคอลัมน์ ❸ ของแถวอื่น → อยู่ในรายชื่อตัวเลือกคอลัมน์ ❸)
    // requester2 ตั้งไว้แค่ ❶ (เพื่อทดสอบว่าข้ามขั้นต้นแล้วเพิ่มขั้น 3 ให้)
    await setSetting('leave_approvers', JSON.stringify({
      1: { [String(requester)]: reviewer, [String(requester2)]: reviewer },
      2: { [String(requester)]: configured2, '999997': configured2 },
      3: { [String(requester)]: configured3, '999998': chosen3 },
    }));

    const cReviewer = await cookieOf(reviewer);
    const cConfigured2 = await cookieOf(configured2);
    const cConfigured3 = await cookieOf(configured3);
    const cChosen3 = await cookieOf(chosen3);
    const cRequester = await cookieOf(requester);
    const cRequester2 = await cookieOf(requester2);

    /* ── ① validation ─────────────────────────────────────────────── */
    console.log('');
    console.log('① ตรวจสอบเงื่อนไขก่อนบันทึก (ต้องเลือกผู้อนุมัติจากคอลัมน์ ❸)');

    const sickLeave = await mkLeave(requester, 'ลาป่วย');
    const sickNoPick = await jput('/api/leaves/' + sickLeave + '/review', cReviewer, { skip_level2: true });
    check(sickNoPick.status === 400, `ลาป่วย + ข้ามขั้นต้นแต่ไม่เลือกผู้อนุมัติ → 400 (ได้ ${sickNoPick.status})`,
      JSON.stringify(sickNoPick.body));
    const sickBadPick = await jput('/api/leaves/' + sickLeave + '/review', cReviewer, {
      skip_level2: true, chosen_level3_id: configured2, // อยู่คอลัมน์ ❷ ไม่ใช่ ❸
    });
    check(sickBadPick.status === 400, `ลาป่วย + เลือกผู้อนุมัติที่ไม่อยู่ในคอลัมน์ ❸ → 400 (ได้ ${sickBadPick.status})`,
      JSON.stringify(sickBadPick.body));
    const rowSick = await rowOf(sickLeave);
    check(!Number(rowSick.skip_level2) && !rowSick.chosen_level3_id && !Number(rowSick.reviewed),
      'ไม่บันทึกอะไรกับคำขอลาป่วยเมื่อเลือกผิด', JSON.stringify({ skip: rowSick.skip_level2, c3: rowSick.chosen_level3_id }));

    const vac1 = await mkLeave(requester, 'ลาพักผ่อน');
    const noPick = await jput('/api/leaves/' + vac1 + '/review', cReviewer, { skip_level2: true });
    check(noPick.status === 400, `ข้ามขั้นต้นแต่ไม่เลือกผู้อนุมัติ → 400 (ได้ ${noPick.status})`,
      JSON.stringify(noPick.body));

    const badPick = await jput('/api/leaves/' + vac1 + '/review', cReviewer, {
      skip_level2: true, chosen_level3_id: configured2, // อยู่คอลัมน์ ❷ ไม่ใช่ ❸
    });
    check(badPick.status === 400, `เลือกผู้อนุมัติที่ไม่อยู่ในคอลัมน์ ❸ → 400 (ได้ ${badPick.status})`,
      JSON.stringify(badPick.body));
    const rowVac1a = await rowOf(vac1);
    check(!Number(rowVac1a.skip_level2) && !rowVac1a.chosen_level3_id && !Number(rowVac1a.reviewed),
      'ไม่บันทึกค่า/ไม่เปลี่ยนสถานะเมื่อเลือกผิด', JSON.stringify(rowVac1a));

    /* ── ② ข้ามขั้นต้นสำเร็จ → chain [1,3] ────────────────────────── */
    console.log('');
    console.log('② ข้ามผู้อนุมัติขั้นต้น + เลือกผู้อนุมัติ → ส่งถึงขั้น 3 ทันที');

    const beforeChosen3 = await pendingTotal(cChosen3);
    const beforeConfigured2 = await pendingTotal(cConfigured2);
    const rev = await jput('/api/leaves/' + vac1 + '/review', cReviewer, {
      reviewed_stats: { 'ลาพักผ่อน': { used: 1 } },
      skip_level2: true,
      chosen_level3_id: chosen3,
    });
    check(rev.status === 200, `PUT review + skip_level2 + chosen_level3_id → 200 (ได้ ${rev.status})`,
      JSON.stringify(rev.body));
    check(rev.body && JSON.stringify(rev.body.chain) === JSON.stringify([1, 3]),
      'chain = [1,3] (ข้ามขั้น 2)', JSON.stringify(rev.body && rev.body.chain));
    check(rev.body && rev.body.row && Number(rev.body.row.skip_level2) === 1 &&
      Number(rev.body.row.chosen_level3_id) === chosen3 &&
      JSON.stringify(rev.body.row.chain) === JSON.stringify([1, 3]),
      'response row มี skip_level2 + chosen_level3_id + chain [1,3]',
      JSON.stringify(rev.body && rev.body.row));
    const rowVac1 = await rowOf(vac1);
    check(Number(rowVac1.skip_level2) === 1 && Number(rowVac1.chosen_level3_id) === chosen3 &&
      !rowVac1.chosen_level2_id,
      'ฐานข้อมูล: skip_level2=1 · chosen_level3_id=คนที่เลือก · chosen_level2_id=NULL',
      JSON.stringify({ skip: rowVac1.skip_level2, c2: rowVac1.chosen_level2_id, c3: rowVac1.chosen_level3_id }));
    check(rowVac1.status === 'pending' && Number(rowVac1.approval_level) === 1 &&
      JSON.stringify(levelsOf(rowVac1)) === JSON.stringify([1]),
      'สถานะ pending รอขั้น 3 · approval_data=[1]',
      JSON.stringify({ status: rowVac1.status, level: rowVac1.approval_level, data: levelsOf(rowVac1) }));

    const afterChosen3 = await pendingTotal(cChosen3);
    const afterConfigured2 = await pendingTotal(cConfigured2);
    check(afterChosen3 === beforeChosen3 + 1,
      'ป้าย /my-pending ของผู้อนุมัติที่เลือกเพิ่มขึ้น 1', `${beforeChosen3} → ${afterChosen3}`);
    check(afterConfigured2 === beforeConfigured2,
      'ป้าย /my-pending ของผู้อนุมัติขั้นต้นไม่เพิ่ม', `${beforeConfigured2} → ${afterConfigured2}`);

    const list = await jget('/api/leaves', cRequester);
    const mine = ((list.body && list.body.requests) || []).find((x) => Number(x.id) === vac1);
    check(mine && JSON.stringify(mine.chain) === JSON.stringify([1, 3]) &&
      Number(mine.skip_level2) === 1 && Number(mine.chosen_level3_id) === chosen3,
      'GET /leaves คืน chain [1,3] + skip_level2 + chosen_level3_id',
      JSON.stringify(mine && { chain: mine.chain, skip: mine.skip_level2, c3: mine.chosen_level3_id }));

    /* ── ③ สิทธิ์อนุมัติ: ขั้น 2 กดไม่ได้ · คนเดิมขั้น 3 กดไม่ได้ · คนที่เลือกกดได้ ── */
    console.log('');
    console.log('③ สิทธิ์: ข้ามขั้น 2 และผู้อนุมัติเป็นของคนที่เลือกเท่านั้น');

    const a2 = await jput('/api/leaves/' + vac1 + '/approve', cConfigured2, { note: 'ขั้นต้น' });
    check(a2.status === 403, `ผู้อนุมัติขั้นต้น (ขั้น 2) → 403 (ได้ ${a2.status})`, JSON.stringify(a2.body));

    const old3 = await jput('/api/leaves/' + vac1 + '/approve', cConfigured3, { note: 'อนุมัติ' });
    check(old3.status === 403, `ผู้อนุมัติคนเดิมในสาย (ขั้น 3) → 403 (ได้ ${old3.status})`, JSON.stringify(old3.body));

    const a3 = await jput('/api/leaves/' + vac1 + '/approve', cChosen3, { note: 'อนุมัติ' });
    check(a3.status === 200 && a3.body && a3.body.approved === true,
      `ผู้อนุมัติที่เลือกอนุมัติปิดเรื่องได้ → approved (ได้ ${a3.status})`, JSON.stringify(a3.body));
    const rowVac1c = await rowOf(vac1);
    check(rowVac1c.status === 'approved' && JSON.stringify(levelsOf(rowVac1c)) === JSON.stringify([1, 3]),
      'สถานะ approved · approval_data=[1,3]',
      JSON.stringify({ status: rowVac1c.status, data: levelsOf(rowVac1c) }));

    /* ── ④ สายตั้งไว้แค่ ❶ แต่ข้ามขั้นต้น + เลือกผู้อนุมัติ → [1,3] ── */
    console.log('');
    console.log('④ สายตั้งไว้แค่ ❶ แต่ข้ามขั้นต้น + เลือกผู้อนุมัติ → chain [1,3]');

    const vac2 = await mkLeave(requester2, 'ลาพักผ่อน');
    const rev2 = await jput('/api/leaves/' + vac2 + '/review', cReviewer, {
      skip_level2: true, chosen_level3_id: chosen3,
    });
    check(rev2.status === 200 && JSON.stringify(rev2.body && rev2.body.chain) === JSON.stringify([1, 3]),
      'ข้ามขั้นต้นแล้วเพิ่มขั้น 3 ให้อัตโนมัติ → chain [1,3]',
      JSON.stringify(rev2.body && rev2.body.chain));
    const a3b = await jput('/api/leaves/' + vac2 + '/approve', cChosen3, { note: 'อนุมัติ' });
    check(a3b.status === 200 && a3b.body && a3b.body.approved === true,
      'ผู้อนุมัติที่เลือกอนุมัติปิดเรื่องได้ (คำขอที่ 2)', JSON.stringify(a3b.body));

    /* ── ⑤ ลาป่วย/ลากิจ/ลาคลอด ข้ามผู้อนุมัติขั้นต้นได้เหมือนลาพักผ่อน ── */
    console.log('');
    console.log('⑤ คำขอลาป่วย ลากิจ ลาคลอด ข้ามผู้อนุมัติขั้นต้นได้เหมือนลาพักผ่อน (ผู้ใช้สั่ง 28 ธ.ค. 2569)');

    let lastGeneralId = 0;
    for (const lt of ['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร']) {
      const gid = await mkLeave(requester2, lt);
      lastGeneralId = gid;
      const revG = await jput('/api/leaves/' + gid + '/review', cReviewer, {
        skip_level2: true, chosen_level3_id: chosen3,
      });
      check(revG.status === 200 && JSON.stringify(revG.body && revG.body.chain) === JSON.stringify([1, 3]),
        `${lt} + skip_level2 + chosen_level3_id → 200 chain [1,3] (ได้ ${revG.status})`,
        JSON.stringify(revG.body && { chain: revG.body.chain, error: revG.body.error }));
      const rowG = await rowOf(gid);
      check(Number(rowG.skip_level2) === 1 && Number(rowG.chosen_level3_id) === chosen3 && !rowG.chosen_level2_id,
        `${lt}: บันทึก skip_level2=1 · chosen_level3_id=คนที่เลือก · chosen_level2_id=NULL`,
        JSON.stringify({ skip: rowG.skip_level2, c2: rowG.chosen_level2_id, c3: rowG.chosen_level3_id }));
    }
    const aGen = await jput('/api/leaves/' + lastGeneralId + '/approve', cChosen3, { note: 'อนุมัติ' });
    check(aGen.status === 200 && aGen.body && aGen.body.approved === true,
      'ผู้อนุมัติที่เลือกอนุมัติใบลาทั่วไปที่ข้ามขั้นต้นได้ → approved', JSON.stringify(aGen.body));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeLeaves) {
        try { await db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      if (backupLeaveApprovers === null) {
        await db.prepare("DELETE FROM settings WHERE `key` = 'leave_approvers'").run();
      } else {
        await setSetting('leave_approvers', backupLeaveApprovers);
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
