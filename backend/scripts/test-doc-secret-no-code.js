'use strict';
/**
 * ทดสอบ "หนังสือลับแบบไม่ใส่รหัส" (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 *   ① ติ๊ก "ไม่ใส่รหัส" (is_secret=1 + secret_no_code=1) → บันทึกสำเร็จโดยไม่ต้องมีรหัส
 *        · ฐานข้อมูล: is_secret=1 · secret_code_hash = NULL
 *        · ผู้รับเปิดอ่านได้ทันที (locked=false) โดยยังได้ is_secret=1 + secret_no_code=true
 *          → หน้าเว็บยังแสดงสถานะ 🔒 ลับ
 *   ② ไม่ติ๊ก "ไม่ใส่รหัส" และไม่ส่งรหัส → 400 (ต้องตั้งรหัสอย่างน้อย 4 ตัว)
 *   ③ หนังสือลับแบบตั้งรหัส (ไม่ติ๊กไม่ใส่รหัส) → ผู้รับ locked=true ปิดบังข้อมูล
 *        · รหัสผิด → 403 · รหัสถูก → 200 ปลดล็อกเห็นข้อมูลเต็ม
 *   ④ ซอร์สโค้ด: ฟอร์มส่งหนังสือมี checkbox "ไม่ใส่รหัส" + ส่ง secret_no_code
 *
 * ใช้: node scripts/test-doc-secret-no-code.js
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

const jget = async (p, cookie) => {
  const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jpost = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'POST',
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

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsecretnc_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ ลับไม่ใส่รหัส ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, 'เจ้าหน้าที่',
      'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-12-01 09:00:00', '2026-12-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };
  const cookieOf = async (id) => 'sid=' + (await auth.newSession(id));

  const postDoc = async (cookie, fields) => {
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'office');
    fd.append('to_org', 'ทุกคน');
    fd.append('from_org', 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    fd.append('date', '2026-12-28');
    fd.append('body_text', 'เนื้อหาทดสอบหนังสือลับ');
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const findDoc = (body, id) => ((body && body.documents) || []).find((d) => Number(d.id) === id) || null;

  try {
    const sender = await mkUser('sender');
    const recipient = await mkUser('recipient');
    const cSender = await cookieOf(sender);
    const cRecipient = await cookieOf(recipient);

    console.log('');
    console.log('① ติ๊ก "ไม่ใส่รหัส" → หนังสือลับเปิดได้ทันทีโดยไม่ต้องใช้รหัส');
    const titleNoCode = 'ทดสอบลับไม่ใส่รหัส_' + Date.now();
    const noCode = await postDoc(cSender, {
      title: titleNoCode,
      is_secret: '1',
      secret_no_code: '1',
    });
    const idNoCode = Number(noCode.body && noCode.body.id) || 0;
    if (idNoCode) madeDocs.push(idNoCode);
    check(noCode.status === 200 && idNoCode > 0,
      `POST /documents (is_secret=1 + secret_no_code=1, ไม่ส่ง secret_code) → 200 (ได้ ${noCode.status})`,
      JSON.stringify(noCode.body));

    const dbNoCode = idNoCode ? await db.prepare('SELECT is_secret, secret_code_hash, title FROM documents WHERE id = ?').get(idNoCode) : null;
    check(dbNoCode && Number(dbNoCode.is_secret) === 1 && !dbNoCode.secret_code_hash,
      'ฐานข้อมูล: is_secret=1 · secret_code_hash = NULL',
      JSON.stringify(dbNoCode));

    const incNoCode = await jget('/api/my-incoming?source=office', cRecipient);
    const rowNoCode = findDoc(incNoCode.body, idNoCode);
    check(!!rowNoCode && Number(rowNoCode.is_secret) === 1 && rowNoCode.locked === false &&
      rowNoCode.secret_no_code === true,
      'ผู้รับเห็นเป็นหนังสือลับ (is_secret=1) แต่ locked=false · secret_no_code=true',
      JSON.stringify(rowNoCode && { is_secret: rowNoCode.is_secret, locked: rowNoCode.locked, secret_no_code: rowNoCode.secret_no_code }));
    check(rowNoCode && String(rowNoCode.title) === titleNoCode && String(rowNoCode.body_text || '').includes('เนื้อหาทดสอบหนังสือลับ'),
      'ผู้รับเปิดอ่านชื่อเรื่อง/ข้อความเต็มได้ทันทีโดยไม่ต้องกรอกรหัส',
      JSON.stringify(rowNoCode && { title: rowNoCode.title, body_text: rowNoCode.body_text }));

    console.log('');
    console.log('② ไม่ติ๊ก "ไม่ใส่รหัส" และไม่ส่งรหัส → 400');
    const noPass = await postDoc(cSender, { title: 'ทดสอบลับไม่มีรหัส_' + Date.now(), is_secret: '1' });
    check(noPass.status === 400, `is_secret=1 ไม่มีรหัสและไม่ติ๊กไม่ใส่รหัส → 400 (ได้ ${noPass.status})`,
      JSON.stringify(noPass.body));
    const tooShort = await postDoc(cSender, { title: 'ทดสอบลับรหัสสั้น_' + Date.now(), is_secret: '1', secret_code: '123' });
    check(tooShort.status === 400, `รหัสสั้นกว่า 4 ตัว → 400 (ได้ ${tooShort.status})`, JSON.stringify(tooShort.body));

    console.log('');
    console.log('③ หนังสือลับแบบตั้งรหัส → ยังต้องใช้รหัสเปิดเหมือนเดิม');
    const SECRET_CODE = 'test4321';
    const titleWithCode = 'ทดสอบลับมีรหัส_' + Date.now();
    const withCode = await postDoc(cSender, {
      title: titleWithCode,
      is_secret: '1',
      secret_code: SECRET_CODE,
    });
    const idWithCode = Number(withCode.body && withCode.body.id) || 0;
    if (idWithCode) madeDocs.push(idWithCode);
    check(withCode.status === 200 && idWithCode > 0, `POST หนังสือลับ + secret_code → 200 (ได้ ${withCode.status})`,
      JSON.stringify(withCode.body));
    const dbWithCode = idWithCode ? await db.prepare('SELECT is_secret, secret_code_hash FROM documents WHERE id = ?').get(idWithCode) : null;
    check(dbWithCode && Number(dbWithCode.is_secret) === 1 && !!dbWithCode.secret_code_hash,
      'ฐานข้อมูล: is_secret=1 · secret_code_hash มีค่า (เก็บเป็น hash)', JSON.stringify(dbWithCode && { is_secret: dbWithCode.is_secret, hasHash: !!dbWithCode.secret_code_hash }));

    const incLocked = await jget('/api/my-incoming?source=office', cRecipient);
    const rowLocked = findDoc(incLocked.body, idWithCode);
    check(!!rowLocked && Number(rowLocked.is_secret) === 1 && rowLocked.locked === true &&
      rowLocked.secret_no_code === false &&
      String(rowLocked.title) !== titleWithCode && !String(rowLocked.body_text || ''),
      'ผู้รับยังถูกล็อก (locked=true) และปิดบังชื่อเรื่อง/ข้อความ',
      JSON.stringify(rowLocked && { locked: rowLocked.locked, title: rowLocked.title, secret_no_code: rowLocked.secret_no_code }));

    const wrong = await jpost('/api/documents/' + idWithCode + '/unlock', cRecipient, { code: 'wrong-code' });
    check(wrong.status === 403, `ปลดล็อกด้วยรหัสผิด → 403 (ได้ ${wrong.status})`, JSON.stringify(wrong.body));
    const right = await jpost('/api/documents/' + idWithCode + '/unlock', cRecipient, { code: SECRET_CODE });
    check(right.status === 200 && right.body && right.body.row &&
      right.body.row.locked === false && String(right.body.row.title) === titleWithCode,
      'ปลดล็อกด้วยรหัสถูก → 200 และเห็นข้อมูลเต็ม', JSON.stringify(right.body && right.body.row && { locked: right.body.row.locked, title: right.body.row.title }));

    console.log('');
    console.log('④ ซอร์สโค้ด: ฟอร์มส่งหนังสือมี "ไม่ใส่รหัส"');
    const viewSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'DocumentsView.js'), 'utf8');
    const adminSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    check(/id: 'send-secret-no-code'/.test(viewSrc) && /fd\.append\('secret_no_code', '1'\)/.test(viewSrc) &&
      /secretNoCode/.test(viewSrc),
      'DocumentsView.openSendForm: มี checkbox #send-secret-no-code และส่ง secret_no_code=1');
    check(/const secretNoCode = b\.secret_no_code === true/.test(adminSrc) &&
      /secretHash = isSecretVal && !secretNoCode \? await auth\.hashPassword\(secretCode\) : null/.test(adminSrc) &&
      /row\.secret_no_code = !hasSecretHash;/.test(adminSrc),
      'backend: รับ secret_no_code, เก็บ hash เป็น NULL, และ prepareDocRows ไม่ล็อกหนังสือลับแบบไม่ใส่รหัส');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_unlocks WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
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
