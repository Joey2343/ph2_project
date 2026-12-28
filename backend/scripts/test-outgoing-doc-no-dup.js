'use strict';
/**
 * ทดสอบ "กันเลขที่หนังสือส่งของ สพป. (ทะเบียนหนังสือส่ง) ซ้ำ" (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 *   ① POST เลขใหม่ → 200 · POST เลขเดิมซ้ำ → 409 + next = เลขถัดไปที่ว่าง
 *   ② เลขที่มี/ไม่มี "ว" นำหน้า ถือเป็นเลขรันชุดเดียวกัน → ซ้ำ → 409
 *   ③ POST พร้อมกันสองคำขอเลขเดียวกัน → สำเร็จ 1 · 409 1 (คิวตรวจ+บันทึก)
 *   ④ ปีอื่นใช้เลขเดียวกันได้ (เลขรันแยกตามปี)
 *   ⑤ PUT แก้หัวเรื่องแถวที่ซ้ำอยู่ก่อนแล้ว (เลข/ปีเดิม) → 200 (ไม่ล็อกจนแก้ไม่ได้)
 *      PUT เปลี่ยนเลขไปเป็นเลขที่มีคนใช้แล้ว → 409 และข้อมูลเดิมไม่ถูกแก้
 *   ⑥ ซอร์สโค้ด: fetchNextDocNo แยก date เป็น query param + ฟอร์มส่ง date แยก + จับ 409
 *
 * ใช้: node scripts/test-outgoing-doc-no-dup.js
 */
const path = require('path');
const fs = require('fs');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const YEAR = '2039';
const DATE = YEAR + '-05-01';
const OTHER_YEAR = '2040';
const OTHER_DATE = OTHER_YEAR + '-05-01';

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeDocs = [];

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzdocnodupe_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ เลขหนังสือส่งซ้ำ ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, 'เจ้าหน้าที่',
      'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-12-01 09:00:00', '2026-12-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };
  const cookieOf = async (id) => 'sid=' + (await auth.newSession(id));

  const postRegistered = async (cookie, fields) => {
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'registered');
    fd.append('from_org', 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    fd.append('to_org', '');
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    const body = await res.json().catch(() => null);
    if (body && body.id) madeDocs.push(Number(body.id));
    return { status: res.status, body };
  };
  const putDoc = async (cookie, id, fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    const res = await fetch(BASE + '/api/documents/' + id, { method: 'PUT', headers: { Cookie: cookie }, body: fd });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const getJson = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    const user = await mkUser('u');
    const cookie = await cookieOf(user);

    // เลขตั้งต้นของปีทดสอบ = next-doc-no ที่เซิร์ฟเวอร์ให้ (กันชนข้อมูลเดิมในฐานทดสอบ)
    const startRes = await getJson('/api/next-doc-no?type=outgoing&date=' + DATE, cookie);
    const n1 = Number(startRes.body && startRes.body.next) || 1;
    const officeNo = (n, wor) => 'ที่ ศธ 04110/' + (wor ? 'ว' : '') + n;

    console.log('');
    console.log('① POST เลขใหม่ → 200 · เลขเดิมซ้ำ → 409 + next');
    const first = await postRegistered(cookie, { doc_no: officeNo(n1), date: DATE, title: 'ทดสอบเลขใหม่_' + Date.now() });
    check(first.status === 200 && Number(first.body && first.body.id) > 0,
      `POST เลขที่ใหม่ ${officeNo(n1)} → 200 (ได้ ${first.status})`, JSON.stringify(first.body));

    const dup = await postRegistered(cookie, { doc_no: officeNo(n1), date: DATE, title: 'ทดสอบเลขซ้ำ_' + Date.now() });
    check(dup.status === 409 && dup.body && dup.body.code === 'OUTGOING_DOC_NO_DUPLICATE' &&
      String(dup.body.next) === String(n1 + 1),
      `POST เลขเดิมซ้ำ ${officeNo(n1)} → 409 · code=OUTGOING_DOC_NO_DUPLICATE · next=${n1 + 1} (ได้ ${dup.status} · next=${dup.body && dup.body.next})`,
      JSON.stringify(dup.body));

    console.log('');
    console.log('② "ว" นำหน้า / ช่องว่างเพิ่มเติม → ถือเป็นเลขเดียวกัน → 409');
    const dupWor = await postRegistered(cookie, { doc_no: officeNo(n1, true), date: DATE, title: 'ทดสอบเลขซ้ำมีว_' + Date.now() });
    check(dupWor.status === 409 && dupWor.body && String(dupWor.body.next) === String(n1 + 1),
      `POST เลขที่ซ้ำแบบมี "ว" ${officeNo(n1, true)} → 409 · next=${n1 + 1} (ได้ ${dupWor.status} · next=${dupWor.body && dupWor.body.next})`,
      JSON.stringify(dupWor.body));

    const dupSpace = await postRegistered(cookie, { doc_no: 'ที่  ศธ  04110 / ' + n1, date: DATE, title: 'ทดสอบเลขซ้ำเว้นวรรค_' + Date.now() });
    check(dupSpace.status === 409,
      `POST เลขเดิมที่พิมพ์เว้นวรรคต่างกัน → 409 (ได้ ${dupSpace.status})`, JSON.stringify(dupSpace.body));

    console.log('');
    console.log('③ POST พร้อมกันสองคำขอเลขเดียวกัน → สำเร็จ 1 · 409 1');
    const raceNo = officeNo(n1 + 1);
    const [r1, r2] = await Promise.all([
      postRegistered(cookie, { doc_no: raceNo, date: DATE, title: 'ทดสอบแข่งกัน A_' + Date.now() }),
      postRegistered(cookie, { doc_no: raceNo, date: DATE, title: 'ทดสอบแข่งกัน B_' + Date.now() }),
    ]);
    const okCount = [r1, r2].filter((r) => r.status === 200).length;
    const conflictCount = [r1, r2].filter((r) => r.status === 409).length;
    const conflictNext = [r1, r2].find((r) => r.status === 409);
    check(okCount === 1 && conflictCount === 1 && conflictNext && String(conflictNext.body.next) === String(n1 + 2),
      `ยิงพร้อมกันเลข ${raceNo}: สำเร็จ ${okCount} · 409 ${conflictCount} · next=${conflictNext && conflictNext.body && conflictNext.body.next}`,
      JSON.stringify([r1.body, r2.body]));

    const afterRace = await postRegistered(cookie, { doc_no: officeNo(n1 + 2), date: DATE, title: 'ทดสอบเลขถัดไป_' + Date.now() });
    check(afterRace.status === 200, `POST เลขถัดไป ${officeNo(n1 + 2)} → 200 (ได้ ${afterRace.status})`, JSON.stringify(afterRace.body));

    console.log('');
    console.log('④ ปีอื่นใช้เลขเดียวกันได้');
    const otherYear = await postRegistered(cookie, { doc_no: officeNo(n1), date: OTHER_DATE, title: 'ทดสอบปีอื่น_' + Date.now() });
    check(otherYear.status === 200, `POST เลข ${officeNo(n1)} ในปี ${OTHER_YEAR} → 200 (ได้ ${otherYear.status})`, JSON.stringify(otherYear.body));

    console.log('');
    console.log('⑤ PUT: แก้แถวเดิม (เลข/ปีเดิม) ได้ · เปลี่ยนไปเลขที่มีคนใช้แล้ว → 409');
    const docA = first.body && Number(first.body.id);
    if (docA) {
      const editSame = await putDoc(cookie, docA, { doc_no: officeNo(n1), date: DATE, title: 'แก้หัวเรื่องเอง_' + Date.now() });
      check(editSame.status === 200,
        'PUT แถวเดิมโดยเลข/ปีเดิม (แก้หัวเรื่อง) → 200 (ได้ ' + editSame.status + ')', JSON.stringify(editSame.body));
    }
    const docB = afterRace.body && Number(afterRace.body.id);
    const titleB = 'ชื่อเดิมของ B';
    if (docB) {
      const editDup = await putDoc(cookie, docB, { doc_no: officeNo(n1), date: DATE, title: titleB });
      check(editDup.status === 409 && String(editDup.body && editDup.body.next) === String(n1 + 3),
        `PUT เปลี่ยนเลขเป็นเลขที่มีคนใช้แล้ว → 409 · next=${n1 + 3} (ได้ ${editDup.status} · next=${editDup.body && editDup.body.next})`,
        JSON.stringify(editDup.body));
      const rowB = await db.prepare('SELECT doc_no, title FROM documents WHERE id = ?').get(docB);
      check(rowB && String(rowB.doc_no) === officeNo(n1 + 2),
        'แถว B ยังคงเลขเดิมหลังโดน 409 (ไม่ถูกแก้บางส่วน)', JSON.stringify(rowB));
    }

    console.log('');
    console.log('⑥ แถวเก่าที่ซ้ำอยู่ก่อนแล้ว: แก้หัวเรื่อง/รายละเอียด (เลขเดิม) → 200 · แก้เป็นเลขอื่นที่ชน → 409');
    const legacyNo = n1 + 5;
    const leg1 = await db.prepare(`INSERT INTO documents (doc_type, doc_no, title, date, sender_type, school_code, created_by)
      VALUES ('outgoing', ?, ?, ?, 'registered', '', ?)`).run(officeNo(legacyNo), 'legacy A', DATE, user);
    const leg2 = await db.prepare(`INSERT INTO documents (doc_type, doc_no, title, date, sender_type, school_code, created_by)
      VALUES ('outgoing', ?, ?, ?, 'registered', '', ?)`).run(officeNo(legacyNo), 'legacy B', DATE, user);
    const legId1 = Number(leg1.insertId); const legId2 = Number(leg2.insertId);
    madeDocs.push(legId1, legId2);
    const legEdit = await putDoc(cookie, legId1, { doc_no: officeNo(legacyNo), date: DATE, title: 'legacy A แก้แล้ว' });
    check(legEdit.status === 200,
      'PUT แถวเก่าที่ซ้ำ (เลข/ปียังเหมือนเดิม · เปลี่ยนหัวเรื่อง) → 200 (ได้ ' + legEdit.status + ')', JSON.stringify(legEdit.body));
    const legToUsed = await putDoc(cookie, legId1, { doc_no: officeNo(n1), date: DATE, title: 'legacy A ขยับไปเลขที่มีคนใช้' });
    check(legToUsed.status === 409,
      'PUT แถวเก่าเปลี่ยนไปเลขที่มีคนใช้แล้ว → 409 (ได้ ' + legToUsed.status + ')', JSON.stringify(legToUsed.body));

    console.log('');
    console.log('⑦ ซอร์สโค้ด: fetchNextDocNo แยก date + ฟอร์มจับ 409');
    const root = path.join(__dirname, '..', '..');
    const formLib = fs.readFileSync(path.join(root, 'frontend', 'src', 'lib', 'documents-form.js'), 'utf8');
    const modal = fs.readFileSync(path.join(root, 'frontend', 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
    const client = fs.readFileSync(path.join(root, 'frontend', 'src', 'api', 'client.js'), 'utf8');
    check(/export async function fetchNextDocNo\(type, date\)/.test(formLib) &&
      /url \+= '&date=' \+ encodeURIComponent\(String\(date\)\)/.test(formLib) &&
      !/fetchNextDocNo\('outgoing&date='/.test(modal) &&
      /fetchNextDocNo\('outgoing', iso\)/.test(modal),
      'documents-form.js: fetchNextDocNo(type, date) ส่ง date เป็น query param แยก · ฟอร์มเรียก fetchNextDocNo(\'outgoing\', iso)');
    check(/err\.data = data;/.test(client) &&
      /e\.status === 409 && e\.data && e\.data\.next/.test(modal) &&
      /noMain\.value = String\(e\.data\.next\)/.test(modal),
      'client.js แนบ err.data · ฟอร์มเจอ 409 เปลี่ยนช่องเลขเป็นเลขถัดไปและแจ้งให้กดบันทึกอีกครั้ง');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_unlocks WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM document_recipients WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
  }

  console.log('');
  console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exit(fail ? 1 : 0);
})();
