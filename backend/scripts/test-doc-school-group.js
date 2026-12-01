'use strict';
/**
 * ทดสอบ "ส่งหนังสือเป็นกลุ่มโรงเรียน" — ต้องส่งเฉพาะโรงเรียนในกลุ่มที่เลือก
 * (ผู้ใช้แจ้ง 1 ธ.ค. 2569: เดิมเลือกกลุ่มแล้วส่งไปทุกโรงเรียน)
 *
 * กติกาที่ต้องผ่าน
 *   ① recipient_schools = รหัสโรงเรียนของกลุ่มที่เลือก → ผู้รับคือสารบัญของโรงเรียนนั้นเท่านั้น
 *   ② โรงเรียนนอกกลุ่มต้องไม่ได้รับ
 *   ③ document_school_targets บันทึกเฉพาะโรงเรียนในกลุ่ม
 *
 * ใช้: node scripts/test-doc-school-group.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const simdate = require(path.join(__dirname, '..', 'lib/simdate.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const A = '99000101';
const B = '99000102';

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

  const mkClerk = async (tag, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzdocgrp_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ สารบัญ ${tag}`, 'ทดสอบ', `สารบัญ ${tag}`,
      'เจ้าหน้าที่ธุรการ', `${code} โรงเรียนทดสอบ ${tag}`, 'school_clerk', 'active', 'school', code,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    const st = await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('school', ?, ?)")
      .run(id, code);
    madeStaff.push(Number(st.insertId));
    return id;
  };

  const sendDoc = async (cookie, codes) => {
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'office');
    fd.append('title', 'ทดสอบส่งกลุ่มโรงเรียน');
    fd.append('date', simdate.todayISO());
    fd.append('to_org', 'ส่งกลุ่มโรงเรียน: กลุ่มทดสอบ');
    fd.append('recipient_schools', JSON.stringify(codes));
    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  const recipientsOf = async (docId) => {
    const rows = await db.prepare(`SELECT u.school_code, r.as_school, r.user_id
      FROM document_recipients r JOIN users u ON u.id = r.user_id WHERE r.document_id = ?`).all(docId);
    return rows;
  };

  try {
    const clerkA = await mkClerk('a', A);
    const clerkB = await mkClerk('b', B);
    const adminCookie = 'sid=' + (await auth.newSession(1));

    console.log('');
    console.log('① เลือกกลุ่มที่มีโรงเรียน A → ส่งถึงเฉพาะ A');
    const r1 = await sendDoc(adminCookie, [A]);
    check(r1.status === 200, `POST /documents → 200 (ได้ ${r1.status})`, JSON.stringify(r1.body));
    const doc1 = Number(r1.body && r1.body.id);
    if (doc1) madeDocs.push(doc1);
    const rec1 = await recipientsOf(doc1);
    check(rec1.some((r) => Number(r.user_id) === clerkA), 'สารบัญโรงเรียน A ได้รับหนังสือ', JSON.stringify(rec1));
    check(!rec1.some((r) => Number(r.user_id) === clerkB), 'โรงเรียน B (นอกกลุ่ม) ไม่ได้รับ');
    const t1 = await db.prepare('SELECT school_code FROM document_school_targets WHERE document_id = ?').all(doc1);
    check(t1.length === 1 && String(t1[0].school_code) === A, 'บันทึกโรงเรียนปลายทางเฉพาะ A',
      JSON.stringify(t1));

    console.log('');
    console.log('② เลือก 2 กลุ่ม (A + B) → ส่งถึงทั้งสองโรงเรียน');
    const r2 = await sendDoc(adminCookie, [A, B]);
    check(r2.status === 200, `POST /documents (2 โรงเรียน) → 200 (ได้ ${r2.status})`, JSON.stringify(r2.body));
    const doc2 = Number(r2.body && r2.body.id);
    if (doc2) madeDocs.push(doc2);
    const rec2 = await recipientsOf(doc2);
    check(rec2.some((r) => Number(r.user_id) === clerkA) && rec2.some((r) => Number(r.user_id) === clerkB),
      'ทั้ง 2 โรงเรียนได้รับ', JSON.stringify(rec2));
    const t2 = await db.prepare('SELECT school_code FROM document_school_targets WHERE document_id = ?').all(doc2);
    check(t2.length === 2, 'บันทึกโรงเรียนปลายทาง 2 แห่ง', JSON.stringify(t2));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      await db.prepare("DELETE FROM documents WHERE title = 'ทดสอบส่งกลุ่มโรงเรียน'").run();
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
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
