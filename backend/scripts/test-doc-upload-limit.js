'use strict';
/**
 * ทดสอบ "ไฟล์แนบของหนังสือราชการ — แต่ละไฟล์ไม่เกิน 20 MB" (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① ไฟล์ 15 MB อัปโหลดได้ (เดิมจำกัด 10 MB → ถูกปฏิเสธ)
 *   ② ไฟล์ 21 MB ถูกปฏิเสธ 400 พร้อมข้อความบอก "20 MB"
 *   ③ ไม่มีไฟล์ค้างบนดิสก์เมื่อถูกปฏิเสธ
 *
 * ใช้: node scripts/test-doc-upload-limit.js
 */
const path = require('path');
const fs = require('fs');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const MB = 1024 * 1024;
const bigFile = (mb, name) => new File([Buffer.alloc(mb * MB, 7)], name, { type: 'application/pdf' });

async function postDoc(cookie, file) {
  const fd = new FormData();
  fd.append('doc_type', 'order');
  fd.append('title', 'ทดสอบขนาดไฟล์แนบ ' + Date.now());
  fd.append('date', '2026-12-03');
  fd.append('sender_type', 'registered');
  if (file) fd.append('files', file);
  const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** ไฟล์ทั้งหมดในโฟลเดอร์ uploads/documents (นับก่อน/หลัง) */
function docFileNames() {
  const dir = path.join(UPLOAD_DIR, 'documents');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir);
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
    console.log('① ไฟล์ 15 MB ต้องอัปโหลดได้ (เดิมจำกัด 10 MB)');
    const before = docFileNames();
    const okRes = await postDoc(cookie, bigFile(15, 'ทดสอบ-15mb.pdf'));
    check(okRes.status === 200, `POST /documents + ไฟล์ 15 MB → 200 (ได้ ${okRes.status})`, JSON.stringify(okRes.body));
    const docId = Number(okRes.body && okRes.body.id) || 0;
    if (docId) madeDocs.push(docId);
    const afterOk = docFileNames();
    check(afterOk.length > before.length, 'ไฟล์ถูกบันทึกลงดิสก์จริง',
      JSON.stringify({ before: before.length, after: afterOk.length }));
    const saved = docId
      ? await db.prepare('SELECT file FROM documents WHERE id = ?').get(docId)
      : null;
    check(!!(saved && saved.file), 'ฐานข้อมูลมีพาธไฟล์แนบ', JSON.stringify(saved));

    console.log('');
    console.log('② ไฟล์ 21 MB ต้องถูกปฏิเสธ พร้อมบอกขนาดที่อนุญาต');
    const before2 = docFileNames();
    const badRes = await postDoc(cookie, bigFile(21, 'ทดสอบ-21mb.pdf'));
    check(badRes.status === 400, `POST /documents + ไฟล์ 21 MB → 400 (ได้ ${badRes.status})`, JSON.stringify(badRes.body));
    check(!!(badRes.body && /20 MB/.test(String(badRes.body.error || ''))),
      'ข้อความบอก "แต่ละไฟล์ต้องไม่เกิน 20 MB"', JSON.stringify(badRes.body && badRes.body.error));
    const after2 = docFileNames();
    check(after2.length === before2.length, 'ไม่มีไฟล์ค้างบนดิสก์เมื่อถูกปฏิเสธ',
      JSON.stringify({ before: before2.length, after: after2.length }));
    const notSaved = await db.prepare("SELECT COUNT(*) AS c FROM documents WHERE title LIKE 'ทดสอบขนาดไฟล์แนบ %'").get();
    check(Number(notSaved.c) <= 1, 'ไม่มีแถวหนังสือใหม่จากการอัปโหลดที่ล้มเหลว', JSON.stringify(notSaved));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try {
          const row = await db.prepare('SELECT file FROM documents WHERE id = ?').get(id);
          await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id);
          await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id);
          await db.prepare('DELETE FROM documents WHERE id = ?').run(id);
          const { parseFileList } = require(path.join(__dirname, '..', 'lib', 'uploads.js'));
          for (const f of parseFileList(row && row.file)) {
            const p = path.join(UPLOAD_DIR, f);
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
