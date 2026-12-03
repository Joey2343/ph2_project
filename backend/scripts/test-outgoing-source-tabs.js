'use strict';
/**
 * ทดสอบ "หนังสือส่ง" ของเจ้าหน้าที่ สพป. แยก 2 แท็บ (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   source=school → หนังสือที่ส่งไปสถานศึกษา
 *   source=office → หนังสือที่ส่งภายในเขต (ถึงเจ้าหน้าที่ สพป./กลุ่มงาน)
 *
 * ใช้: node scripts/test-outgoing-source-tabs.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_A = '99000801';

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
  const madeDocs = [];

  const mkUser = async (tag, group, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzosrc_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ส่ง ${tag}`, 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'สพป.แพร่ เขต 2', 'staff', 'active', group, code || '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (fields, recipients, targets) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,NOW())`).run(
      'outgoing', fields.doc_no, fields.title, fields.from_org, fields.to_org,
      '2026-12-03', fields.created_by, 'office', 'เนื้อหา'
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    for (const uid of recipients || []) {
      await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(id, uid);
    }
    for (const code of targets || []) {
      await db.prepare('INSERT INTO document_school_targets (document_id, school_code) VALUES (?,?)').run(id, code);
    }
    return id;
  };

  const idsOf = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    return (body.documents || []).map((d) => Number(d.id));
  };

  try {
    const office = await mkUser('office', 'office', '');
    const school = await mkUser('school', 'school', SCHOOL_A);

    const toSchool = await mkDoc({
      doc_no: 'ทดสอบ/ส่งไปโรงเรียน/1', title: 'ทดสอบหนังสือส่งไปสถานศึกษา',
      from_org: 'สพป.แพร่ เขต 2', to_org: `${SCHOOL_A} โรงเรียนทดสอบ`,
      created_by: office,
    }, [school], [SCHOOL_A]);

    const internal = await mkDoc({
      doc_no: 'ทดสอบ/ส่งภายใน/1', title: 'ทดสอบหนังสือส่งภายในเขต',
      from_org: 'สพป.แพร่ เขต 2', to_org: 'กลุ่ม:กลุ่มอำนวยการ',
      created_by: office,
    }, [office]);

    const cookie = 'sid=' + (await auth.newSession(office));

    console.log('');
    console.log('① source=school → เฉพาะหนังสือส่งไปสถานศึกษา');
    const sIds = await idsOf('/api/documents?doc_type=outgoing&source=school', cookie);
    check(sIds.includes(toSchool), 'มีหนังสือส่งไปสถานศึกษา', JSON.stringify(sIds.slice(0, 5)));
    check(!sIds.includes(internal), 'ไม่มีหนังสือส่งภายในเขต', JSON.stringify(sIds.slice(0, 5)));

    console.log('');
    console.log('② source=office → เฉพาะหนังสือส่งภายในเขต');
    const oIds = await idsOf('/api/documents?doc_type=outgoing&source=office', cookie);
    check(oIds.includes(internal), 'มีหนังสือส่งภายในเขต', JSON.stringify(oIds.slice(0, 5)));
    check(!oIds.includes(toSchool), 'ไม่มีหนังสือส่งไปสถานศึกษา', JSON.stringify(oIds.slice(0, 5)));

    console.log('');
    console.log('③ ไม่ส่ง source → เห็นทั้งสองแบบ');
    const allIds = await idsOf('/api/documents?doc_type=outgoing', cookie);
    check(allIds.includes(toSchool) && allIds.includes(internal), 'เห็นทั้ง 2 ฉบับ', JSON.stringify({ n: allIds.length }));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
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
