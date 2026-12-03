'use strict';
/**
 * ทดสอบ "ชื่อไฟล์แนบภาษาไทยของหนังสือราชการ" (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
 *
 * อาการที่เจอ: หน้าต่าง 👁️ รายละเอียดหนังสือราชการ → ส่วนไฟล์แนบ อ่านชื่อไฟล์เป็น "?????????"
 * สาเหตุ: คอลัมน์ documents.file_names ถูกสร้างตอนตารางยังเป็น latin1
 *         (COLUMN_MIGRATIONS เดิมไม่ได้ระบุ COLLATE) → ข้อความไทยถูกแทนด้วย "?"
 *
 * กติกาที่ผ่าน
 *   ① คอลัมน์ documents.file_names เป็น utf8mb4_bin
 *   ② อัปโหลดหนังสือพร้อมชื่อไฟล์ภาษาไทย → ฐานข้อมูลเก็บข้อความไทยครบ (ไม่กลายเป็น "?")
 *
 * ใช้: node scripts/test-doc-file-names-charset.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const THAI_NAME = 'หนังสือรับเข้า-ทดสอบ.pdf';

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

  const madeDocs = [];

  try {
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const cookie = 'sid=' + (await auth.newSession(admin.id));

    console.log('');
    console.log('① คอลัมน์เก็บชื่อไฟล์ต้องเป็น utf8mb4');
    const col = await db.prepare(`SELECT CHARACTER_SET_NAME, COLLATION_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents' AND COLUMN_NAME = 'file_names'`).get();
    check(!!col, 'มีคอลัมน์ documents.file_names', JSON.stringify(col));
    check(col && col.COLLATION_NAME === 'utf8mb4_bin',
      'file_names เป็น utf8mb4_bin (ข้อความไทยไม่กลายเป็น "?")', JSON.stringify(col));

    console.log('');
    console.log('② อัปโหลดพร้อมชื่อไฟล์ภาษาไทย → เก็บครบ');
    const fd = new FormData();
    fd.append('doc_type', 'order');
    fd.append('title', 'ทดสอบชื่อไฟล์ภาษาไทย ' + Date.now());
    fd.append('date', '2026-12-03');
    fd.append('sender_type', 'registered');
    fd.append('file_names', JSON.stringify([THAI_NAME]));
    fd.append('files', new File([Buffer.from('%PDF-1.4 test')], 'upload.pdf', { type: 'application/pdf' }));
    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    const body = await res.json().catch(() => null);
    check(res.status === 200, `POST /documents → 200 (ได้ ${res.status})`, JSON.stringify(body));
    const id = Number(body && body.id) || 0;
    if (id) madeDocs.push(id);

    const row = await db.prepare('SELECT file_names FROM documents WHERE id = ?').get(id);
    let names = [];
    try { names = JSON.parse((row && row.file_names) || '[]'); } catch (e) { names = []; }
    check(names[0] === THAI_NAME, 'ฐานข้อมูลเก็บชื่อไฟล์ไทยครบทุกตัวอักษร', JSON.stringify(row && row.file_names));
    check(!String((row && row.file_names) || '').includes('?'), 'ไม่มี "?" ในชื่อไฟล์', JSON.stringify(row && row.file_names));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      const fs = require('fs');
      const { parseFileList } = require(path.join(__dirname, '..', 'lib', 'uploads.js'));
      for (const id of madeDocs) {
        try {
          const row = await db.prepare('SELECT file FROM documents WHERE id = ?').get(id);
          await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id);
          await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id);
          await db.prepare('DELETE FROM documents WHERE id = ?').run(id);
          for (const f of parseFileList(row && row.file)) {
            const p = path.join(__dirname, '..', 'public', 'uploads', f);
            if (fs.existsSync(p)) fs.unlinkSync(p);
          }
        } catch (e) { /* ignore */ }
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
