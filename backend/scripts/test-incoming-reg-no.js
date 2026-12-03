'use strict';
/**
 * ทดสอบ "เลขหนังสือรับ ในแท็บหนังสือรับ" (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *
 * รายการ "▼ หนังสือรับ" ต้องมีเลขที่ลงทะเบียนรับ (documents.reg_no) จาก
 * "▭ ทะเบียนหนังสือรับ" ของหนังสือฉบับเดียวกัน — ไม่ต้องสลับแท็บไปดู
 *
 * กติกาที่ผ่าน
 *   ① ยังไม่ลงทะเบียน → reg_no ว่าง (หน้าเว็บแสดง "-")
 *   ② เจ้าหน้าที่สารบัญเขตลงทะเบียนรับ (is_registered=1 + reg_no) ด้วยปุ่ม "▼ ลงทะเบียน"
 *      → /my-incoming คืน reg_no เดียวกับ /my-incoming-registered
 *   ③ โรงเรียนอื่นไม่เห็นหนังสือ/เลขของสำนักงาน
 *
 * ใช้: node scripts/test-incoming-reg-no.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_A = '99000401';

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
  const madeDocs = [];
  const madeStaff = [];
  const REG_NO = 'ทดสอบรับ 12/2569';

  const mkUser = async (tag, group, code, position) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, current_school, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzregno_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ เลขรับ ${tag}`, position || 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'สพป.แพร่ เขต 2', 'staff', 'active', group, code || '',
      code ? `${code} โรงเรียนทดสอบ` : '', '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const findRow = (body, id) => (body && body.documents ? body.documents : []).find((d) => Number(d.id) === id) || null;

  try {
    const school = await mkUser('school', 'school', SCHOOL_A, 'เจ้าหน้าที่ธุรการ');
    const clerkOffice = await mkUser('office', 'office', '', 'เจ้าหน้าที่ธุรการ');
    const st = await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')")
      .run(clerkOffice);
    madeStaff.push(Number(st.insertId));

    // โรงเรียนส่งหนังสือถึง สพป. → อยู่ในรายการ "หนังสือรับ" ของเจ้าหน้าที่สารบัญเขต
    const ins = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/เลขรับ/1', 'ทดสอบหนังสือจากโรงเรียนรอลงทะเบียนรับ', `${SCHOOL_A} โรงเรียนทดสอบ`,
      'สพป.แพร่ เขต 2', '2026-12-03', school, 'school', SCHOOL_A, 'เนื้อหา', '2026-12-03 09:00:00'
    );
    const docId = Number(ins.insertId);
    madeDocs.push(docId);
    await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(docId, clerkOffice);

    const cOffice = 'sid=' + (await auth.newSession(clerkOffice));

    console.log('');
    console.log('① ยังไม่ลงทะเบียน → ไม่มีเลขหนังสือรับ');
    const before = await jget('/api/my-incoming', cOffice);
    const rowBefore = findRow(before.body, docId);
    check(!!rowBefore, 'หนังสืออยู่ในรายการ "หนังสือรับ"', JSON.stringify(before.status));
    check(rowBefore && !String(rowBefore.reg_no || '').trim(), 'reg_no ว่าง (หน้าเว็บจะแสดง "-")',
      JSON.stringify(rowBefore && rowBefore.reg_no));

    console.log('');
    console.log('② ลงทะเบียนรับ → หนังสือรับแสดงเลขเดียวกับทะเบียนหนังสือรับ');
    const upd = await jput('/api/documents/' + docId, cOffice, {
      doc_type: 'outgoing',
      doc_no: 'ทดสอบ/เลขรับ/1',
      title: 'ทดสอบหนังสือจากโรงเรียนรอลงทะเบียนรับ',
      from_org: `${SCHOOL_A} โรงเรียนทดสอบ`,
      to_org: 'สพป.แพร่ เขต 2',
      date: '2026-12-03',
      letter_date: '2026-12-02',
      is_registered: 1,
      reg_no: REG_NO,
    });
    check(upd.status === 200, `PUT /documents/:id (ลงทะเบียนรับ) → 200 (ได้ ${upd.status})`, JSON.stringify(upd.body));

    const after = await jget('/api/my-incoming', cOffice);
    const rowAfter = findRow(after.body, docId);
    check(rowAfter && String(rowAfter.reg_no || '') === REG_NO,
      '"หนังสือรับ" คืน reg_no ของทะเบียนหนังสือรับ', JSON.stringify(rowAfter && rowAfter.reg_no));

    const regList = await jget('/api/my-incoming-registered', cOffice);
    const regRow = findRow(regList.body, docId);
    check(regRow && String(regRow.reg_no || '') === REG_NO,
      'ทะเบียนหนังสือรับมีเลขเดียวกัน (ต้นทางของคอลัมน์)', JSON.stringify(regRow && regRow.reg_no));

    console.log('');
    console.log('③ โรงเรียนอื่นไม่เห็นหนังสือ/เลขนี้');
    const outsider = await mkUser('outsider', 'school', '99000499');
    const cOut = 'sid=' + (await auth.newSession(outsider));
    const other = await jget('/api/my-incoming', cOut);
    check(!findRow(other.body, docId), 'โรงเรียนอื่นไม่เห็นหนังสือฉบับนี้');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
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
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
