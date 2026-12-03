'use strict';
/**
 * ทดสอบ "เจ้าหน้าที่ สพป. เห็นหนังสือรับของทุกกลุ่มงาน" (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *
 * กติกาที่ผ่าน
 *   ① หนังสือที่ฝั่งสำนักงานส่งให้ "กลุ่มงานหนึ่ง" → เจ้าหน้าที่กลุ่มอื่นเห็นใน ▼ หนังสือรับ ด้วย
 *   ② เปิดดูแล้วเป็น "อ่านแล้ว" ของตัวเอง (สร้างแถวผู้รับของตัวเอง) และไม่เปลี่ยนสถานะของคนอื่น
 *   ③ หนังสือที่ส่งถึงสถานศึกษา → เจ้าหน้าที่สำนักงานไม่เห็น
 *   ④ จดหมายที่โรงเรียนส่งตรงถึงสารบัญเขตคนเดียว → คนอื่นไม่เห็น (ไม่ใช่ "ส่งจากสารบัญเขต")
 *
 * ใช้: node scripts/test-incoming-office-all-groups.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_A = '99000601';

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
const jput = async (p, cookie) => {
  const res = await fetch(BASE + p, { method: 'PUT', headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json().catch(() => null) };
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeDocs = [];
  const madeStaff = [];

  const mkUser = async (tag, group, code, workplace) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, current_school, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzorg_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ กลุ่มงาน ${tag}`, 'เจ้าหน้าที่',
      workplace || (code ? `${code} โรงเรียนทดสอบ` : 'กลุ่มทดสอบ'), 'staff', 'active',
      group, code || '', code ? `${code} โรงเรียนทดสอบ` : '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (fields, recipients, targets, extra) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, is_dispatch, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fields.doc_type || 'outgoing', fields.doc_no, fields.title, fields.from_org, fields.to_org,
      '2026-12-03', fields.created_by, fields.sender_type || 'office', fields.school_code || '',
      'เนื้อหา', Number(extra && extra.is_dispatch) ? 1 : 0, '2026-12-03 09:00:00'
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

  const findRow = (body, id) => (body && body.documents ? body.documents : []).find((d) => Number(d.id) === id) || null;

  try {
    const clerk = await mkUser('clerk', 'office', '', 'กลุ่มอำนวยการ');
    const staffX = await mkUser('staffx', 'office', '', 'กลุ่มทดสอบ X');
    const staffY = await mkUser('staffy', 'office', '', 'กลุ่มทดสอบ Y');
    const school = await mkUser('school', 'school', SCHOOL_A, '');
    const st = await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')").run(clerk);
    madeStaff.push(Number(st.insertId));

    const cY = 'sid=' + (await auth.newSession(staffY));
    const cX = 'sid=' + (await auth.newSession(staffX));

    console.log('');
    console.log('① หนังสือที่ส่งให้กลุ่มหนึ่ง → เจ้าหน้าที่กลุ่มอื่นเห็นด้วย');
    const toGroupX = await mkDoc(
      { doc_no: 'ทดสอบ/กลุ่ม/1', title: 'ทดสอบหนังสือถึงกลุ่ม X', from_org: 'สพป.แพร่ เขต 2', to_org: 'กลุ่ม: กลุ่มทดสอบ X', created_by: clerk },
      [staffX]
    );
    const listY = await jget('/api/my-incoming', cY);
    check(!!findRow(listY.body, toGroupX), 'เจ้าหน้าที่กลุ่ม Y เห็นหนังสือของกลุ่ม X', JSON.stringify(listY.status));
    const rowY = findRow(listY.body, toGroupX);
    check(rowY && !rowY.is_read, 'สถานะเริ่มต้นของ Y = ยังไม่อ่าน', JSON.stringify(rowY && rowY.is_read));
    const listX = await jget('/api/my-incoming', cX);
    check(!!findRow(listX.body, toGroupX), 'เจ้าหน้าที่กลุ่ม X ยังเห็นของตัวเอง');

    console.log('');
    console.log('② เปิดดูแล้วเป็น "อ่านแล้ว" ของตัวเอง (ไม่กระทบคนอื่น)');
    const read = await jput('/api/document-recipients/' + toGroupX + '/read', cY);
    check(read.status === 200, `PUT read (Y) → 200 (ได้ ${read.status})`, JSON.stringify(read.body));
    const afterY = await jget('/api/my-incoming', cY);
    const rowY2 = findRow(afterY.body, toGroupX);
    check(rowY2 && Number(rowY2.is_read) === 1, 'Y เห็นเป็น "อ่านแล้ว"', JSON.stringify(rowY2 && rowY2.is_read));
    const rowX = await db.prepare('SELECT is_read FROM document_recipients WHERE document_id = ? AND user_id = ?').get(toGroupX, staffX);
    check(rowX && Number(rowX.is_read) === 0, 'แถวของ X ยังไม่อ่าน (ไม่ถูกเปลี่ยน)', JSON.stringify(rowX));
    const ownRow = await db.prepare('SELECT is_read FROM document_recipients WHERE document_id = ? AND user_id = ?').get(toGroupX, staffY);
    check(ownRow && Number(ownRow.is_read) === 1, 'มีแถวผู้รับของ Y (อ่านแล้ว) ในฐานข้อมูล', JSON.stringify(ownRow));

    console.log('');
    console.log('③ หนังสือที่ส่งถึงสถานศึกษา → เจ้าหน้าที่สำนักงานไม่เห็น');
    const toSchool = await mkDoc(
      { doc_no: 'ทดสอบ/โรงเรียน/1', title: 'ทดสอบหนังสือถึงโรงเรียน', from_org: 'สพป.แพร่ เขต 2', to_org: `${SCHOOL_A} โรงเรียนทดสอบ`, created_by: clerk },
      [school],
      [SCHOOL_A]
    );
    const listY2 = await jget('/api/my-incoming', cY);
    check(!findRow(listY2.body, toSchool), 'ไม่เห็นหนังสือที่ส่งถึงโรงเรียน');

    console.log('');
    console.log('④ จดหมายที่โรงเรียนส่งถึงสารบัญเขตคนเดียว → คนอื่นไม่เห็น');
    const fromSchool = await mkDoc(
      { doc_no: 'ทดสอบ/จากโรงเรียน/1', title: 'ทดสอบหนังสือจากโรงเรียนถึงสารบัญ', from_org: `${SCHOOL_A} โรงเรียนทดสอบ`, to_org: 'สพป.แพร่ เขต 2', created_by: school, sender_type: 'school', school_code: SCHOOL_A },
      [clerk]
    );
    const listY3 = await jget('/api/my-incoming', cY);
    check(!findRow(listY3.body, fromSchool), 'กลุ่มอื่นไม่เห็นจดหมายที่ถึงสารบัญเขตคนเดียว');
    const listClerk = await jget('/api/my-incoming', 'sid=' + (await auth.newSession(clerk)));
    check(!!findRow(listClerk.body, fromSchool), 'สารบัญเขตยังเห็นจดหมายของตัวเอง');

    console.log('');
    console.log('⑤ ใบส่งต่อภายใน (is_dispatch = 1) → ผู้รับจริงเห็น · กลุ่มอื่นไม่เห็น');
    const dispatch = await mkDoc(
      { doc_no: '', title: 'ทดสอบใบส่งต่อภายใน', from_org: 'กลุ่มอำนวยการ', to_org: 'กลุ่ม: กลุ่มทดสอบ X', created_by: clerk },
      [staffX],
      [],
      { is_dispatch: 1 }
    );
    const listY4 = await jget('/api/my-incoming', cY);
    check(!findRow(listY4.body, dispatch), 'กลุ่มอื่น (ไม่ใช่ผู้รับ) ไม่เห็นใบส่งต่อภายใน');
    const listX2 = await jget('/api/my-incoming', cX);
    check(!!findRow(listX2.body, dispatch),
      'ผู้รับจริง (กลุ่ม X) เห็นใบส่งต่อภายใน (หนังสือที่ส่งเข้ากลุ่ม)');

    console.log('');
    console.log('⑥ เซิร์ฟเวอร์รับธง is_dispatch จากหน้าส่งไปรณีย์ภายในเขต');
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'office');
    fd.append('is_dispatch', '1');
    fd.append('doc_no', '');
    fd.append('title', 'ทดสอบใบส่งต่อจาก API ' + Date.now());
    fd.append('from_org', 'กลุ่มอำนวยการ');
    fd.append('to_org', 'กลุ่ม: กลุ่มทดสอบ X');
    fd.append('date', '2026-12-03');
    const cClerk = 'sid=' + (await auth.newSession(clerk));
    const post = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cClerk }, body: fd });
    const postBody = await post.json().catch(() => null);
    check(post.status === 200, `POST /documents (is_dispatch=1) → 200 (ได้ ${post.status})`, JSON.stringify(postBody));
    const newId = Number(postBody && postBody.id) || 0;
    if (newId) madeDocs.push(newId);
    const saved = newId ? await db.prepare('SELECT is_dispatch, doc_no FROM documents WHERE id = ?').get(newId) : null;
    check(saved && Number(saved.is_dispatch) === 1, 'ฐานข้อมูลบันทึก is_dispatch = 1', JSON.stringify(saved));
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
