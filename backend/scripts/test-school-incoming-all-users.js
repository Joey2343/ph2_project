'use strict';
/**
 * ทดสอบ "หนังสือส่งไปสถานศึกษา → ทุกคนในโรงเรียนเห็น · เฉพาะสารบัญที่เปิดดูแล้วจึงเป็นอ่านแล้ว"
 * (ผู้ใช้สั่ง 1 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① ผู้ใช้ทุกคนของโรงเรียนเห็นหนังสือใน "หนังสือรับ" (แม้สมัครหลังหนังสือมาถึง)
 *   ② ผู้ใช้ที่ไม่ใช่เจ้าหน้าที่สารบัญเปิดดู → สถานะ "อ่านแล้ว" ไม่เปลี่ยน (ทั้งของตัวเองและของโรงเรียน)
 *   ③ เจ้าหน้าที่สารบัญเปิดดู → โรงเรียนอ่านแล้ว → ผู้ส่งเห็น "อ่านแล้ว"
 *
 * ใช้: node scripts/test-school-incoming-all-users.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const A = '99000201';
const B = '99000202';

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

  const mkUser = async (tag, code, createdAt, opts) => {
    const o = opts || {};
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, current_school, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzallusers_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ทุกคน ${tag}`, o.position || 'เจ้าหน้าที่',
      `${code} โรงเรียนทดสอบ ${tag}`, 'staff', 'active', 'school', code,
      // o.currentSchool === null → บัญชีที่ "ยังไม่ได้เลือกโรงเรียน" (current_school ว่าง)
      o.currentSchool === null ? '' : `${code} โรงเรียนทดสอบ ${tag}`,
      createdAt || '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const jget = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const jput = async (p, cookie) => {
    const res = await fetch(BASE + p, { method: 'PUT', headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    // teacher สมัคร "หลัง" หนังสือมาถึง (เดิมจะไม่เห็นหนังสือ)
    const clerk = await mkUser('clerk', A, '2026-10-01 09:00:00');
    const teacher = await mkUser('teacher', A, '2026-12-01 09:00:00');
    const teacher2 = await mkUser('teacher2', A, '2026-12-01 09:00:00');
    /*
     * ผู้ใช้สั่ง 2 ธ.ค. 2569: รอง ผอ. / ครู ที่ยังไม่ได้เลือกโรงเรียน (current_school ว่าง)
     *   เดิมมองไม่เห็นหนังสือรับของโรงเรียนเลย → ต้องเห็นเหมือนคนอื่น
     */
    const vice = await mkUser('vice', A, '2026-10-01 09:00:00', { position: 'รองผู้อำนวยการสถานศึกษา', currentSchool: null });
    const teacher3 = await mkUser('teacher3', A, '2026-10-01 09:00:00', { position: 'ครู', currentSchool: null });
    const outsider = await mkUser('outsider', B, '2026-10-01 09:00:00');
    const st = await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('school', ?, ?)")
      .run(clerk, A);
    madeStaff.push(Number(st.insertId));

    const ins = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      'outgoing', 'ทดสอบ/ทุกคน/1', 'ทดสอบหนังสือถึงทุกคนในโรงเรียน', 'สพป.แพร่ เขต 2',
      `${A} โรงเรียนทดสอบ clerk`, '2026-11-11', 1, 'office', '', 'เนื้อหา', '2026-11-11 09:00:00'
    );
    const docId = Number(ins.insertId);
    madeDocs.push(docId);
    await db.prepare('INSERT INTO document_school_targets (document_id, school_code) VALUES (?,?)').run(docId, A);
    await db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school) VALUES (?,?,?)')
      .run(docId, clerk, A);

    const cClerk = 'sid=' + (await auth.newSession(clerk));
    const cTeacher = 'sid=' + (await auth.newSession(teacher));
    const cTeacher2 = 'sid=' + (await auth.newSession(teacher2));
    const cVice = 'sid=' + (await auth.newSession(vice));
    const cTeacher3 = 'sid=' + (await auth.newSession(teacher3));
    const cOut = 'sid=' + (await auth.newSession(outsider));
    const cAdmin = 'sid=' + (await auth.newSession(1));

    console.log('');
    console.log('① ทุกคนในโรงเรียนเห็นหนังสือ (แม้สมัครหลังหนังสือมาถึง)');
    const tList = await jget('/api/my-incoming', cTeacher);
    const tDoc = (tList.body && tList.body.documents ? tList.body.documents : []).find((d) => Number(d.id) === docId);
    check(tList.status === 200 && !!tDoc, 'ครูที่สมัครภายหลังเห็นหนังสือใน "หนังสือรับ"', JSON.stringify({ status: tList.status }));
    check(tDoc && Number(tDoc.is_read) === 0, 'สถานะเริ่มต้น = ยังไม่อ่าน', JSON.stringify(tDoc && tDoc.is_read));
    // ผู้ที่ยังไม่ได้เลือกโรงเรียน (current_school ว่าง) ต้องเห็นด้วย
    const vList = await jget('/api/my-incoming', cVice);
    const vDoc = (vList.body && vList.body.documents ? vList.body.documents : []).find((d) => Number(d.id) === docId);
    check(!!vDoc, 'รองผู้อำนวยการสถานศึกษา (ยังไม่เลือกโรงเรียน) เห็นหนังสือรับ', JSON.stringify(vList.status));
    const t3List = await jget('/api/my-incoming', cTeacher3);
    const t3Doc = (t3List.body && t3List.body.documents ? t3List.body.documents : []).find((d) => Number(d.id) === docId);
    check(!!t3Doc, 'ครู (ยังไม่เลือกโรงเรียน) เห็นหนังสือรับ', JSON.stringify(t3List.status));
    const oList = await jget('/api/my-incoming', cOut);
    check(!(oList.body && oList.body.documents ? oList.body.documents : []).some((d) => Number(d.id) === docId),
      'โรงเรียนอื่นไม่เห็น');

    console.log('');
    console.log('② ผู้ใช้ที่ไม่ใช่สารบัญเปิดดู → "อ่านแล้ว" เฉพาะของตัวเอง');
    const rT = await jput('/api/document-recipients/' + docId + '/read', cTeacher);
    check(rT.status === 200, `PUT read (ครู) → 200 (ได้ ${rT.status})`, JSON.stringify(rT.body));
    check(rT.body && Number(rT.body.row && rT.body.row.is_read) === 1,
      'คืนสถานะ "อ่านแล้ว" ของตัวเอง', JSON.stringify(rT.body));

    const tListOwn = await jget('/api/my-incoming', cTeacher);
    const tDocOwn = (tListOwn.body && tListOwn.body.documents ? tListOwn.body.documents : []).find((d) => Number(d.id) === docId);
    check(tDocOwn && Number(tDocOwn.is_read) === 1, 'ครูเห็นหนังสือของตัวเองเป็น "อ่านแล้ว"', JSON.stringify(tDocOwn && tDocOwn.is_read));

    const t2List = await jget('/api/my-incoming', cTeacher2);
    const t2Doc = (t2List.body && t2List.body.documents ? t2List.body.documents : []).find((d) => Number(d.id) === docId);
    check(t2Doc && Number(t2Doc.is_read) === 0,
      'ครูคนอื่นในโรงเรียนเดียวกันยังเป็น "ยังไม่อ่าน"', JSON.stringify(t2Doc && t2Doc.is_read));

    const clerkRow = await db.prepare('SELECT is_read FROM document_recipients WHERE document_id = ? AND user_id = ?').get(docId, clerk);
    check(clerkRow && Number(clerkRow.is_read) === 0, 'แถวของสารบัญยังไม่อ่าน', JSON.stringify(clerkRow));

    const senderBefore = await jget('/api/document-recipients/' + docId, cAdmin);
    const recBefore = (senderBefore.body && senderBefore.body.recipients ? senderBefore.body.recipients : [])[0];
    check(recBefore && Number(recBefore.is_read) === 0,
      'คอลัมน์ผู้รับฝั่งผู้ส่งยังเป็น "ยังไม่อ่าน" (ไม่กระทบ)', JSON.stringify(recBefore));

    console.log('');
    console.log('③ สารบัญเปิดดู → โรงเรียนอ่านแล้ว → ผู้ส่งเห็น "อ่านแล้ว"');
    const rC = await jput('/api/document-recipients/' + docId + '/read', cClerk);
    check(rC.status === 200 && Number(rC.body && rC.body.row && rC.body.row.is_read) === 1,
      'สารบัญกดอ่านแล้ว → is_read = 1', JSON.stringify(rC.body));
    const senderAfter = await jget('/api/document-recipients/' + docId, cAdmin);
    const recAfter = (senderAfter.body && senderAfter.body.recipients ? senderAfter.body.recipients : [])[0];
    check(recAfter && Number(recAfter.is_read) === 1, 'ผู้ส่งเห็น "อ่านแล้ว"', JSON.stringify(recAfter));
    const tList2 = await jget('/api/my-incoming', cTeacher);
    const tDoc2 = (tList2.body && tList2.body.documents ? tList2.body.documents : []).find((d) => Number(d.id) === docId);
    check(tDoc2 && Number(tDoc2.is_read) === 1, 'ทุกคนในโรงเรียนเห็น "อ่านแล้ว"', JSON.stringify(tDoc2 && tDoc2.is_read));
    const t2List2 = await jget('/api/my-incoming', cTeacher2);
    const t2Doc2 = (t2List2.body && t2List2.body.documents ? t2List2.body.documents : []).find((d) => Number(d.id) === docId);
    check(t2Doc2 && Number(t2Doc2.is_read) === 1,
      'ครูคนอื่นเห็น "อ่านแล้ว" หลังสารบัญเปิด', JSON.stringify(t2Doc2 && t2Doc2.is_read));

    console.log('');
    console.log('④ หนังสือเก่าที่ไม่มี document_school_targets (มีแค่ to_org) ต้องเห็นด้วย');
    {
      const oldIns = await db.prepare(`INSERT INTO documents
        (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        'outgoing', 'ทดสอบ/ทุกคน/2', 'ทดสอบหนังสือเก่าไม่มี targets', 'สพป.แพร่ เขต 2',
        `${A} โรงเรียนทดสอบ clerk`, '2026-10-01', 1, 'office', '', 'เนื้อหา', '2026-10-01 09:00:00'
      );
      const oldId = Number(oldIns.insertId);
      madeDocs.push(oldId);
      // ไม่ใส่ document_school_targets และไม่ใส่ document_recipients
      const tOld = await jget('/api/my-incoming', cTeacher3);
      const foundOld = (tOld.body && tOld.body.documents ? tOld.body.documents : []).some((d) => Number(d.id) === oldId);
      check(foundOld, 'ครูเห็นหนังสือเก่าที่มีแต่ to_org (ไม่มี targets)', JSON.stringify(tOld.status));
      const oOld = await jget('/api/my-incoming', cOut);
      const otherOld = (oOld.body && oOld.body.documents ? oOld.body.documents : []).some((d) => Number(d.id) === oldId);
      check(!otherOld, 'โรงเรียนอื่นไม่เห็นหนังสือเก่านั้น');

      // เปิดดูแล้วต้องเป็น "อ่านแล้ว" ของตัวเองได้ด้วย (สร้างแถวผู้รับให้จาก to_org)
      const rOld = await jput('/api/document-recipients/' + oldId + '/read', cTeacher3);
      check(rOld.status === 200 && Number(rOld.body && rOld.body.row && rOld.body.row.is_read) === 1,
        'หนังสือเก่า: เปิดดูแล้วเป็น "อ่านแล้ว" ของตัวเอง', JSON.stringify(rOld.body));
      const tOld2 = await jget('/api/my-incoming', cTeacher3);
      const oldRow = (tOld2.body && tOld2.body.documents ? tOld2.body.documents : []).find((d) => Number(d.id) === oldId);
      check(oldRow && Number(oldRow.is_read) === 1, 'รายการของตัวเองขึ้น "อ่านแล้ว"', JSON.stringify(oldRow && oldRow.is_read));
    }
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
