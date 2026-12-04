'use strict';
/**
 * แท็บ "ทะเบียนหนังสือรับ" — เจ้าหน้าที่ สพป. ทุกคนเห็น แต่แก้/ลบไม่ได้ (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · GET /my-incoming-registered ของเจ้าหน้าที่ทั่วไป → เห็นรายการ + can_edit = false
 *   · เจ้าหน้าที่สารบัญเขต → can_edit = true
 *   · PUT/DELETE /documents/:id โดยเจ้าหน้าที่ทั่วไป → 403
 *
 * ใช้: node scripts/test-incoming-registry-readonly.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_CODE = '99000901';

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
  const madeDocs = [];
  let clerkId = 0;

  const mkUser = async (tag, group, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzregro_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ ทะเบียนอ่านอย่างเดียว ${tag}`, 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'กลุ่มทดสอบทะเบียน', 'staff', 'active', group, code || '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const getRow = async (cookie, id) => {
    const res = await fetch(BASE + '/api/my-incoming-registered', { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, row: (body.documents || []).find((d) => Number(d.id) === Number(id)) || null };
  };

  const put = async (cookie, id, payload) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(payload)) fd.append(k, v);
    const res = await fetch(BASE + '/api/documents/' + id, { method: 'PUT', headers: { Cookie: cookie }, body: fd });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const del = async (cookie, id) => {
    const res = await fetch(BASE + '/api/documents/' + id, { method: 'DELETE', headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const staff = await mkUser('staff', 'office', '');
    const clerk = await mkUser('clerk', 'office', '');
    const school = await mkUser('school', 'school', SCHOOL_CODE);
    clerkId = clerk;

    // ให้ user 'clerk' เป็นเจ้าหน้าที่สารบัญเขตชั่วคราว
    await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')").run(clerk);

    // หนังสือที่โรงเรียนส่งมา + ลงทะเบียนรับแล้ว
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, reg_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at, is_registered)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/ทะเบียนอ่าน/', 'ทดสอบ-รับ-' + stamp,
      `ทดสอบทะเบียนอ่านอย่างเดียว ${stamp}`,
      `${SCHOOL_CODE} โรงเรียนทดสอบ`, 'สพป.แพร่ เขต 2', '2026-12-04',
      school, 'school', SCHOOL_CODE, 'เนื้อหา', '2026-12-04 09:00:00', 1
    );
    const docId = Number(info.insertId);
    madeDocs.push(docId);
    await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(docId, clerk);

    const cStaff = 'sid=' + (await auth.newSession(staff));
    const cClerk = 'sid=' + (await auth.newSession(clerk));

    console.log('');
    console.log('① เจ้าหน้าที่ สพป. ทั่วไปเห็นรายการในทะเบียนหนังสือรับ');
    const r1 = await getRow(cStaff, docId);
    check(r1.status === 200, '/my-incoming-registered ตอบ 200', String(r1.status));
    check(!!r1.row, 'เห็นหนังสือที่ลงทะเบียนรับแล้ว', JSON.stringify({ n: r1.row ? 1 : 0 }));
    check(r1.row && r1.row.can_edit === false, 'can_edit = false (แก้ไขไม่ได้)', JSON.stringify(r1.row && r1.row.can_edit));

    console.log('');
    console.log('② เจ้าหน้าที่สารบัญเขตเห็นและแก้ไขได้');
    const r2 = await getRow(cClerk, docId);
    check(!!r2.row, 'สารบัญเขตเห็นรายการเดียวกัน');
    check(r2.row && r2.row.can_edit === true, 'can_edit = true', JSON.stringify(r2.row && r2.row.can_edit));

    console.log('');
    console.log('③ เจ้าหน้าที่ทั่วไปแก้ไข/ลบไม่ได้ (403)');
    const p1 = await put(cStaff, docId, { title: 'ทดสอบแก้ไขโดยไม่ใช่สารบัญ' });
    check(p1.status === 403, `PUT ถูกปฏิเสธ (ได้ ${p1.status})`, JSON.stringify(p1.body).slice(0, 160));
    const d1 = await del(cStaff, docId);
    check(d1.status === 403, `DELETE ถูกปฏิเสธ (ได้ ${d1.status})`, JSON.stringify(d1.body).slice(0, 160));
    const still = await db.prepare('SELECT id, title FROM documents WHERE id = ?').get(docId);
    check(!!still && still.title.includes('ทดสอบทะเบียนอ่านอย่างเดียว'), 'ข้อมูลยังอยู่ ไม่ถูกแก้/ลบ',
      JSON.stringify(still && still.title));

    console.log('');
    console.log('④ เจ้าหน้าที่สารบัญเขตแก้ไขได้');
    const p2 = await put(cClerk, docId, { title: `ทดสอบทะเบียนอ่านอย่างเดียว ${stamp} (แก้โดยสารบัญ)` });
    check(p2.status === 200, 'PUT สำเร็จ', JSON.stringify(p2.body).slice(0, 160));
    const updated = await db.prepare('SELECT title FROM documents WHERE id = ?').get(docId);
    check(updated && updated.title.includes('แก้โดยสารบัญ'), 'ชื่อเรื่องถูกแก้จริง', JSON.stringify(updated && updated.title));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (clerkId) {
        try { await db.prepare("DELETE FROM document_staff WHERE staff_type = 'office' AND user_id = ?").run(clerkId); } catch (e) { /* ignore */ }
      }
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
