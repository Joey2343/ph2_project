'use strict';
/**
 * ทดสอบ "ผู้ยื่นคำขอไปราชการ (สพป.) เลือกผู้บังคับบัญชาขั้นต้นเอง" (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① ยื่นคำขอพร้อม chosen_supervisor_id (จากคอลัมน์ผู้บังคับบัญชาขั้นต้น) → บันทึกได้
 *   ② ผู้บังคับบัญชาคนเดิมที่ตั้งไว้ในสาย กดขั้นที่ 1 ไม่ได้ (403)
 *   ③ คนที่เลือกกดอนุมัติขั้นที่ 1 ได้ → ไปต่อขั้นผู้อนุมัติ
 *   ④ เลือกคนที่ไม่ได้อยู่ในรายชื่อ → 400
 *   ⑤ สายสถานศึกษาใช้ช่องนี้ไม่ได้ → 400
 *
 * ใช้: node scripts/test-travel-chosen-supervisor.js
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

const post = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body || {}),
  });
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
  const madeTravels = [];
  const today = simdate.todayISO();
  let backupOffice = null;

  const setSetting = (key, value) => db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(key, value);

  const mkUser = async (tag, role, canApprove, group = 'office') => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, can_approve, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzchosensup_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ผู้บังคับบัญชา ${tag}`, 'ทดสอบ', `ผู้บังคับบัญชา ${tag}`,
      'เจ้าหน้าที่', group === 'school' ? 'โรงเรียนทดสอบ' : 'สพป.แพร่ เขต 2', role, 'active',
      group, group === 'school' ? '54020001' : '', canApprove ? 1 : 0,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const payload = (over) => ({
    travel_subject: 'ทดสอบเลือกผู้บังคับบัญชา',
    destination: 'แพร่',
    date_from: today,
    date_to: today,
    form_data: { travel_subject: 'ทดสอบเลือกผู้บังคับบัญชา', destination: 'แพร่', companions: 0, companion_names: [], companion_ids: [] },
    ...over,
  });

  try {
    const requester = await mkUser('requester', 'staff', false);
    const configured = await mkUser('configured', 'group_head', true); // ผู้บังคับบัญชาที่ตั้งไว้ในสาย
    const chosen = await mkUser('chosen', 'group_head', true);         // คนที่ผู้ยื่นเลือก
    const approver = await mkUser('approver', 'deputy', true);

    const oldRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'travel_approvers'").get();
    backupOffice = oldRow ? oldRow.value : null;
    const mapping = {};
    mapping[String(requester)] = { supervisor: configured, approver };
    mapping['999999'] = { supervisor: chosen, approver: 0 };
    await setSetting('travel_approvers', JSON.stringify(mapping));

    const reqCookie = 'sid=' + (await auth.newSession(requester));
    const confCookie = 'sid=' + (await auth.newSession(configured));
    const chosenCookie = 'sid=' + (await auth.newSession(chosen));
    const apprCookie = 'sid=' + (await auth.newSession(approver));

    console.log('');
    console.log('① ยื่นคำขอพร้อมเลือกผู้บังคับบัญชาขั้นต้น');
    const r1 = await post('/api/travel', reqCookie, payload({ chosen_supervisor_id: chosen }));
    check(r1.status === 200, `POST /travel + chosen_supervisor_id → 200 (ได้ ${r1.status})`, JSON.stringify(r1.body));
    const travelId = Number(r1.body && r1.body.id);
    if (travelId) madeTravels.push(travelId);
    const row1 = await db.prepare('SELECT chosen_supervisor_id, status, approval_level FROM travel_requests WHERE id = ?').get(travelId);
    check(Number(row1 && row1.chosen_supervisor_id) === chosen, 'บันทึก chosen_supervisor_id = คนที่เลือก',
      JSON.stringify(row1));
    check(row1 && row1.status === 'pending' && Number(row1.approval_level) === 0,
      'สถานะ pending · ยังไม่มีใครอนุมัติ', JSON.stringify(row1));

    console.log('');
    console.log('② ผู้บังคับบัญชาคนเดิมที่ตั้งไว้ในสาย กดขั้นที่ 1 ไม่ได้');
    const r2 = await jput('/api/travel/' + travelId + '/approve', confCookie, {});
    check(r2.status === 403, `คนที่ไม่ได้ถูกเลือก → 403 (ได้ ${r2.status})`, JSON.stringify(r2.body));

    console.log('');
    console.log('③ คนที่เลือกอนุมัติขั้นที่ 1 ได้ → ไปต่อขั้นผู้อนุมัติ');
    const r3 = await jput('/api/travel/' + travelId + '/approve', chosenCookie, {
      note: JSON.stringify({ choices: ['ควรอนุญาต'], reasonMap: {} }),
    });
    check(r3.status === 200, `PUT approve (คนที่เลือก) → 200 (ได้ ${r3.status})`, JSON.stringify(r3.body));
    const row3 = await db.prepare('SELECT approval_level, status FROM travel_requests WHERE id = ?').get(travelId);
    check(row3 && row3.status === 'pending' && Number(row3.approval_level) === 1,
      'ผ่านขั้นที่ 1 แล้ว รอผู้อนุมัติ', JSON.stringify(row3));
    const r3b = await jput('/api/travel/' + travelId + '/approve', apprCookie, {
      note: JSON.stringify({ choices: ['อนุญาต'], reasonMap: {} }),
    });
    check(r3b.status === 200 && r3b.body && r3b.body.approved === true, 'ผู้อนุมัติขั้นที่ 2 อนุมัติจบ',
      JSON.stringify(r3b.body));

    console.log('');
    console.log('④ เลือกคนที่ไม่ได้อยู่ในรายชื่อ → 400');
    const r4 = await post('/api/travel', reqCookie, payload({ chosen_supervisor_id: requester }));
    check(r4.status === 400, `เลือกคนนอก → 400 (ได้ ${r4.status})`, JSON.stringify(r4.body));
    if (r4.body && r4.body.id) madeTravels.push(Number(r4.body.id));

    console.log('');
    console.log('⑤ สายสถานศึกษาใช้ช่องนี้ไม่ได้');
    const schoolUser = await mkUser('schooluser', 'teacher', false, 'school');
    const schoolCookie = 'sid=' + (await auth.newSession(schoolUser));
    const r5 = await post('/api/travel', schoolCookie, payload({ chosen_supervisor_id: chosen }));
    check(r5.status === 400, `บัญชีสถานศึกษาส่ง chosen_supervisor_id → 400 (ได้ ${r5.status})`, JSON.stringify(r5.body));
    if (r5.body && r5.body.id) madeTravels.push(Number(r5.body.id));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (backupOffice === null) {
        await db.prepare("DELETE FROM settings WHERE `key` = 'travel_approvers'").run();
      } else {
        await setSetting('travel_approvers', backupOffice);
      }
      for (const id of madeTravels) {
        try { await db.prepare('DELETE FROM travel_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
