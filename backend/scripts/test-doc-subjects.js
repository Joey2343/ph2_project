'use strict';
/**
 * ทดสอบ "เรื่องที่เคยพิมพ์" (GET /doc-subjects) — ผู้ใช้สั่ง 3 ธ.ค. 2569
 *
 * ใช้ในหน้าต่าง ✎ เขียนบันทึกข้อความ · ▲ ส่งหนังสือไปสถานศึกษา · ✉ ส่งไปรษณีย์ภายในเขต
 * เมื่อพิมพ์ในช่อง "เรื่อง" จะมีรายการเก่าให้เลือก
 *
 * กติกาที่ต้องผ่าน
 *   ① kind=memo → คืนเรื่องของบันทึกข้อความ (ใหม่ → เก่า, ไม่ซ้ำ)
 *   ② kind=documents&scope=office → คืนเรื่องของหนังสือฝั่งสำนักงานเขต
 *   ③ kind=documents&scope=school (บัญชีสถานศึกษา) → คืนเรื่องของโรงเรียนนั้น
 *      และต้องไม่เห็นเรื่องของสำนักงานเขต
 *   ④ ไม่ล็อกอิน → 401
 *
 * ใช้: node scripts/test-doc-subjects.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_A = '99000301';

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
const subjectsOf = async (p, cookie) => {
  const r = await jget(p, cookie);
  return { status: r.status, list: (r.body && r.body.subjects) || [] };
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeMemos = [];
  const madeDocs = [];

  const mkUser = async (tag, group, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsubj_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ เรื่อง ${tag}`, 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'สพป.แพร่ เขต 2', 'staff', 'active',
      group, code || '', '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  try {
    const office = await mkUser('office', 'office', '');
    const teacher = await mkUser('teacher', 'school', SCHOOL_A);
    const cOffice = 'sid=' + (await auth.newSession(office));
    const cTeacher = 'sid=' + (await auth.newSession(teacher));

    const stamp = String(Date.now());
    const memoA = `ทดสอบเรื่องบันทึก A ${stamp}`;
    const memoB = `ทดสอบเรื่องบันทึก B ${stamp}`;
    for (const t of [memoA, memoB]) {
      const info = await db.prepare(`INSERT INTO memos
        (doc_no, user_id, title, content, date, status, approval_level, approval_data, approval_chain, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
        'ทดสอบ/' + Date.now() + Math.random(), office, t, 'เนื้อหา', '2026-12-03', 'draft', 0, '[]', '[]', '2026-12-03 09:00:00'
      );
      madeMemos.push(Number(info.insertId));
    }
    // ซ้ำชื่อ → ต้องแสดงครั้งเดียว
    await db.prepare(`INSERT INTO memos
      (doc_no, user_id, title, content, date, status, approval_level, approval_data, approval_chain, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/' + Date.now() + Math.random(), office, memoA, 'เนื้อหา', '2026-12-03', 'draft', 0, '[]', '[]', '2026-12-03 10:00:00'
    );
    madeMemos.push(Number((await db.prepare('SELECT MAX(id) AS id FROM memos').get()).id));

    console.log('');
    console.log('① kind=memo → เรื่องของบันทึกข้อความ');
    const memoSubs = await subjectsOf('/api/doc-subjects?kind=memo', cOffice);
    check(memoSubs.status === 200, `GET /doc-subjects?kind=memo → 200 (ได้ ${memoSubs.status})`);
    check(memoSubs.list.includes(memoA) && memoSubs.list.includes(memoB), 'มีเรื่องที่เพิ่งสร้างทั้ง 2 รายการ',
      JSON.stringify(memoSubs.list.slice(0, 5)));
    check(memoSubs.list.filter((s) => s === memoA).length === 1, 'ชื่อซ้ำแสดงครั้งเดียว');
    check(memoSubs.list.length <= 30, 'คืนไม่เกิน 30 รายการ', String(memoSubs.list.length));

    console.log('');
    console.log('② kind=documents&scope=office → เรื่องของหนังสือฝั่งสำนักงานเขต');
    const docOfficeTitle = `ทดสอบเรื่องหนังสือ สพป ${stamp}`;
    const insOffice = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/เรื่อง/office/' + stamp, docOfficeTitle, 'สพป.แพร่ เขต 2', 'ส่งทุกโรงเรียน', '2026-12-03',
      office, 'office', '', 'เนื้อหา', '2026-12-03 09:00:00'
    );
    madeDocs.push(Number(insOffice.insertId));
    const offSubs = await subjectsOf('/api/doc-subjects?kind=documents&scope=office', cOffice);
    check(offSubs.status === 200 && offSubs.list.includes(docOfficeTitle), 'มีเรื่องของหนังสือฝั่งสำนักงานเขต',
      JSON.stringify(offSubs.list.slice(0, 5)));
    check(!offSubs.list.includes(memoA), 'ไม่ปนเรื่องของบันทึกข้อความ', JSON.stringify(offSubs.list.slice(0, 5)));

    console.log('');
    console.log('③ บัญชีสถานศึกษาเห็นเฉพาะเรื่องของโรงเรียนตัวเอง');
    const docSchoolTitle = `ทดสอบเรื่องหนังสือ โรงเรียน ${stamp}`;
    const insSchool = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/เรื่อง/school/' + stamp, docSchoolTitle, `${SCHOOL_A} โรงเรียนทดสอบ`,
      'สพป.แพร่ เขต 2', '2026-12-03', teacher, 'school', SCHOOL_A, 'เนื้อหา', '2026-12-03 09:00:00'
    );
    madeDocs.push(Number(insSchool.insertId));
    const schSubs = await subjectsOf('/api/doc-subjects?kind=documents&scope=school', cTeacher);
    check(schSubs.status === 200 && schSubs.list.includes(docSchoolTitle), 'มีเรื่องของหนังสือโรงเรียนตัวเอง',
      JSON.stringify(schSubs.list.slice(0, 5)));
    check(!schSubs.list.includes(docOfficeTitle), 'ไม่เห็นเรื่องของสำนักงานเขต',
      JSON.stringify(schSubs.list.slice(0, 5)));

    console.log('');
    console.log('④ scope=all → เรื่องของหนังสือทั้งหมด (ใช้ในฟอร์มลงทะเบียนรับหนังสือ)');
    const allSubs = await subjectsOf('/api/doc-subjects?kind=documents&scope=all', cOffice);
    check(allSubs.status === 200 && allSubs.list.includes(docOfficeTitle) && allSubs.list.includes(docSchoolTitle),
      'มีทั้งเรื่องของสำนักงานเขตและของโรงเรียน', JSON.stringify(allSubs.list.slice(0, 5)));

    console.log('');
    console.log('⑤ ไม่ล็อกอิน → 401');
    const anon = await jget('/api/doc-subjects?kind=memo', null);
    check(anon.status === 401, `GET /doc-subjects (ไม่ล็อกอิน) → 401 (ได้ ${anon.status})`);
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeMemos) {
        try { await db.prepare('DELETE FROM memos WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
