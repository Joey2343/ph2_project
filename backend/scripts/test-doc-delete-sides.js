'use strict';
/**
 * ทดสอบ "ลบหนังสือแยกฝั่งต้นทาง/ปลายทาง" (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *
 * กติกา
 *   ① ต้นทางลบ (side=sender) → รายการหายจากฝั่งต้นทาง (หนังสือส่ง) แต่ปลายทางยังเห็นในหนังสือรับ
 *   ② ปลายทางลบ (side=recipient) → รายการหายจากฝั่งปลายทาง (หนังสือรับ/ทะเบียนหนังสือรับ)
 *      แต่ต้นทางยังเห็นในหนังสือส่งเหมือนเดิม
 *   ③ เอกสาร/ไฟล์ถูกลบจริงเฉพาะเมื่อไม่ส่ง side (เอกสารทั่วไป เช่น คำสั่ง/รับรอง/เกียรติบัตร)
 *   ④ badge ของฝั่งที่ลบแล้วลดลงตาม ไม่ค้าง
 *
 * ใช้: node scripts/test-doc-delete-sides.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL = '99000501';
const TAG = 'zzdelside_' + Date.now();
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

  const madeUsers = [];
  const madeStaff = [];
  const madeDocs = [];

  const mkUser = async (tag, group, code, workplace) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, current_school, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `${TAG}_${tag}`, hash, 'นาย', `ทดสอบ ลบแยกฝ่าย ${tag}`, 'เจ้าหน้าที่',
      workplace || 'กลุ่มทดสอบลบแยกฝ่าย', 'staff', 'active', group, code || '',
      code ? `${code} โรงเรียนทดสอบลบแยกฝ่าย` : '', '2026-10-01 09:00:00', '2026-10-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const jget = async (p, cookie) => {
    const r = await fetch(BASE + p, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const findDoc = (body, id) => ((body && body.documents) || []).find((d) => Number(d.id) === Number(id)) || null;
  const docExists = async (id) => !!(await db.prepare('SELECT id FROM documents WHERE id = ?').get(id));
  const hasHide = async (id, side, party) => !!(await db.prepare(
    'SELECT id FROM document_hides WHERE document_id = ? AND side = ? AND party = ?').get(id, side, party));

  const postDoc = async (cookie, title) => {
    const fd = new FormData();
    const fields = {
      doc_type: 'outgoing', sender_type: 'school', doc_no: `ทดสอบ/ลบแยก/${Date.now()}`,
      title, from_org: `${SCHOOL} โรงเรียนทดสอบลบแยกฝ่าย`,
      to_org: 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2', date: '2026-12-17', body_text: 'เนื้อหาทดสอบ',
    };
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
    const r = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (j.id) madeDocs.push(Number(j.id));
    return { status: r.status, body: j };
  };
  const delDoc = async (id, cookie, side) => {
    const r = await fetch(BASE + '/api/documents/' + id + (side ? '?side=' + side : ''), {
      method: 'DELETE', headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    const schoolUser = await mkUser('school', 'school', SCHOOL);
    const clerk = await mkUser('clerk', 'office', '', 'กลุ่มทดสอบลบแยกฝ่าย');
    const st = await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')").run(clerk);
    madeStaff.push(Number(st.insertId));
    const cSchool = 'sid=' + (await auth.newSession(schoolUser));
    const cClerk = 'sid=' + (await auth.newSession(clerk));

    console.log('');
    console.log('① ต้นทางลบ (side=sender) → ต้นทางไม่เห็น · ปลายทางยังเห็น');
    const c1 = await postDoc(cSchool, `${TAG} ต้นทางลบ`);
    const id1 = Number(c1.body.id);
    check(c1.status === 200 && id1 > 0, `สร้างหนังสือจากโรงเรียน (ได้ ${c1.status})`, JSON.stringify(c1.body));
    const sBefore = await jget('/api/documents?doc_type=outgoing', cSchool);
    const oBefore = await jget('/api/my-incoming?source=school', cClerk);
    check(!!findDoc(sBefore.body, id1) && !!findDoc(oBefore.body, id1),
      'ก่อนลบ: ทั้งต้นทางและปลายทางเห็นหนังสือ');

    const d1 = await delDoc(id1, cSchool, 'sender');
    check(d1.status === 200, `ต้นทาง DELETE ?side=sender → 200 (ได้ ${d1.status})`, JSON.stringify(d1.body));
    const sAfter = await jget('/api/documents?doc_type=outgoing', cSchool);
    const oAfter = await jget('/api/my-incoming?source=school', cClerk);
    check(!findDoc(sAfter.body, id1), 'ต้นทางไม่เห็นหนังสือในรายการหนังสือส่งแล้ว');
    check(!!findDoc(oAfter.body, id1), 'ปลายทางยังเห็นหนังสือในรายการหนังสือรับเหมือนเดิม');
    check(await docExists(id1), 'แถวหนังสือยังอยู่ในฐานข้อมูล (ไม่ถูกลบจริง)');
    check(await hasHide(id1, 'sender', ''), 'บันทึก document_hides side=sender');

    console.log('');
    console.log('② ปลายทางลบ (side=recipient) → ปลายทางไม่เห็น · ต้นทางยังเห็นเหมือนเดิม');
    const c2 = await postDoc(cSchool, `${TAG} ปลายทางลบ`);
    const id2 = Number(c2.body.id);
    check(c2.status === 200 && id2 > 0, `สร้างหนังสือฉบับที่ 2 (ได้ ${c2.status})`, JSON.stringify(c2.body));
    const d2 = await delDoc(id2, cClerk, 'recipient');
    check(d2.status === 200, `ปลายทาง DELETE ?side=recipient → 200 (ได้ ${d2.status})`, JSON.stringify(d2.body));
    const oAfter2 = await jget('/api/my-incoming?source=school', cClerk);
    const sAfter2 = await jget('/api/documents?doc_type=outgoing', cSchool);
    check(!findDoc(oAfter2.body, id2), 'ปลายทางไม่เห็นหนังสือในรายการหนังสือรับแล้ว');
    check(!!findDoc(sAfter2.body, id2), 'ต้นทางยังเห็นหนังสือในรายการหนังสือส่งเหมือนเดิม');
    check(await docExists(id2), 'แถวหนังสือยังอยู่ในฐานข้อมูล');
    check(await hasHide(id2, 'recipient', 'office'), 'บันทึก document_hides side=recipient party=office');

    console.log('');
    console.log('③ ทะเบียนหนังสือรับ + badge: ลบฝั่งปลายทางแล้วหายทั้งคู่ · ต้นทางยังเห็น');
    const c3 = await postDoc(cSchool, `${TAG} ทะเบียนรับ`);
    const id3 = Number(c3.body.id);
    const regNo = '99' + String(Date.now()).slice(-6);
    const fd3 = new FormData();
    fd3.append('is_registered', '1');
    fd3.append('reg_no', regNo);
    const reg = await fetch(BASE + '/api/documents/' + id3, { method: 'PUT', headers: { Cookie: cClerk }, body: fd3 });
    check(reg.status === 200, `ลงทะเบียนรับด้วยเลข ${regNo} (ได้ ${reg.status})`);
    const regBefore = await jget('/api/my-incoming-registered', cClerk);
    check(!!findDoc(regBefore.body, id3), 'ทะเบียนหนังสือรับมีรายการก่อนลบ');
    const d3 = await delDoc(id3, cClerk, 'recipient');
    check(d3.status === 200, `ปลายทางลบจากทะเบียน → 200 (ได้ ${d3.status})`);
    const regAfter = await jget('/api/my-incoming-registered', cClerk);
    const sAfter3 = await jget('/api/documents?doc_type=outgoing', cSchool);
    check(!findDoc(regAfter.body, id3), 'ทะเบียนหนังสือรับไม่แสดงรายการที่ปลายทางลบแล้ว');
    check(!!findDoc(sAfter3.body, id3), 'หนังสือส่งของต้นทางยังอยู่เหมือนเดิม');
    const badges = await jget('/api/doc-badges', cClerk);
    const regIds = ((regAfter.body && regAfter.body.documents) || []).map((d) => Number(d.id));
    // ป้าย incoming_reg ต้องเท่ากับจำนวนหนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน+ยังไม่ถูกลบฝั่งผู้รับ ของกล่องนี้
    const expReg = await db.prepare(`SELECT COUNT(*) c FROM documents d
      WHERE d.sender_type = 'school' AND d.doc_type = 'outgoing' AND COALESCE(d.is_registered, 0) = 0
        AND EXISTS (SELECT 1 FROM document_recipients r WHERE r.document_id = d.id AND r.user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = 'office')`).get(clerk);
    check(!regIds.includes(id3) && Number((badges.body && badges.body.incoming_reg) || 0) === Number(expReg.c) && !(await hasHide(id3, 'recipient', 'office') === false),
      'รายการที่ลบแล้วไม่นับในป้าย incoming_reg (ป้ายตรงกับรายการที่ยังเห็น)', JSON.stringify({ badge: badges.body, expected: expReg.c }));

    console.log('');
    console.log('④ ลบจริง (ไม่ส่ง side) ยังใช้ได้กับเอกสารทั่วไป');
    const c4 = await postDoc(cSchool, `${TAG} ลบจริง`);
    const id4 = Number(c4.body.id);
    const d4 = await delDoc(id4, cSchool, '');
    check(d4.status === 200, `DELETE /documents/:id (ไม่ส่ง side) → 200 (ได้ ${d4.status})`);
    check(!(await docExists(id4)), 'แถวถูกลบออกจากฐานข้อมูลจริง');
    madeDocs.splice(madeDocs.indexOf(id4), 1);
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_hides WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeStaff) {
        try { await db.prepare('DELETE FROM document_staff WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
})().catch((e) => { console.error(e); process.exit(1); });
