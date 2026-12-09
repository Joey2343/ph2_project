'use strict';
/**
 * ทดสอบ "ลบไฟล์เดิม" ในหน้าต่าง ▼ ลงทะเบียนรับหนังสือ (ผู้ใช้สั่ง 9 ธ.ค. 2569)
 *
 *  ① PUT /documents/:id + remove_files (ไม่มีไฟล์ใหม่) → ตัดไฟล์ที่สั่งลบ + ลบไฟล์จริงบนดิสก์
 *  ② remove_files + แนบไฟล์ใหม่ → เก็บไฟล์เดิมที่เหลือไว้ก่อน แล้วต่อท้ายไฟล์ใหม่ (ลำดับไม่กลับด้าน)
 *  ③ ลบจนหมด → documents.file = '' และไฟล์ทั้งหมดถูกลบออกจากดิสก์
 *  ④ file_names ยังตรงกับไฟล์ที่เหลือ (index ไม่เลื่อน)
 *
 * ใช้: node scripts/test-doc-file-remove.js
 */
const fs = require('fs');
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads', 'documents');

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
  const madeFiles = [];
  const stamp = (tag) => `zz-remove-${tag}-${Date.now()}.pdf`;

  const writeFile = (name) => {
    const full = path.join(UPLOAD_DIR, name);
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(full, Buffer.from('%PDF-1.4 test'));
    madeFiles.push(full);
    return 'documents/' + name;
  };

  const mkDoc = async (files, names) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code,
       file, file_names, is_registered, body_text, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())`).run(
      'incoming', '', 'ทดสอบลบไฟล์แนบ', 'โรงเรียนทดสอบ', 'สพป.แพร่ เขต 2', '2026-12-09',
      1, 'school', '54020001',
      files.length === 1 ? files[0] : JSON.stringify(files),
      JSON.stringify(names), 1, 'เนื้อหา'
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    return id;
  };

  const put = async (cookie, id, fields, newFile = null) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    if (newFile) {
      fd.append('files', new Blob([Buffer.from('%PDF-1.4 new')], { type: 'application/pdf' }), newFile);
    }
    const res = await fetch(BASE + '/api/documents/' + id, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: fd,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const adminCookie = 'sid=' + (await auth.newSession(1));

    const p1 = writeFile(stamp('a'));
    const p2 = writeFile(stamp('b'));
    const docId = await mkDoc([p1, p2], ['หนังสือหนึ่ง', 'หนังสือสอง']);

    console.log('① ลบไฟล์เดิม 1 ไฟล์ (ไม่มีไฟล์ใหม่) → เหลือไฟล์ที่ไม่ได้สั่งลบ');
    const r1 = await put(adminCookie, docId, {
      title: 'ทดสอบลบไฟล์แนบ',
      is_registered: '1',
      file_names: JSON.stringify(['หนังสือหนึ่ง']),
      remove_files: JSON.stringify([p2]),
    });
    check(r1.status === 200, `PUT /documents/:id → 200 (ได้ ${r1.status})`, JSON.stringify(r1.body));
    const files1 = Array.isArray(r1.body.files) ? r1.body.files : [];
    check(files1.length === 1 && files1[0] === p1, 'เหลือไฟล์แรกไฟล์เดียว', JSON.stringify(files1));
    check(!fs.existsSync(path.join(UPLOAD_DIR, path.basename(p2))), 'ไฟล์ที่สั่งลบถูกนำออกจากดิสก์');
    check(fs.existsSync(path.join(UPLOAD_DIR, path.basename(p1))), 'ไฟล์ที่เหลือยังอยู่บนดิสก์');
    const dbRow1 = await db.prepare('SELECT file, file_names FROM documents WHERE id = ?').get(docId);
    check(String(dbRow1.file) === p1, 'ฐานข้อมูลชี้ไฟล์ที่เหลือ', JSON.stringify(dbRow1));
    check(String(dbRow1.file_names) === JSON.stringify(['หนังสือหนึ่ง']),
      'file_names ตรงกับไฟล์ที่เหลือ (index ไม่เลื่อน)', String(dbRow1.file_names));

    console.log('');
    console.log('② ลบไฟล์เดิม + แนบไฟล์ใหม่ → เก็บไฟล์เดิมที่เหลือก่อน แล้วต่อท้ายไฟล์ใหม่');
    const p3 = writeFile(stamp('c'));
    const p4 = writeFile(stamp('d'));
    const docId2 = await mkDoc([p3, p4], ['เอกสาร ก', 'เอกสาร ข']);
    const r2 = await put(adminCookie, docId2, {
      title: 'ทดสอบลบไฟล์แนบ',
      is_registered: '1',
      file_names: JSON.stringify(['เอกสาร ข', 'ไฟล์ใหม่']),
      remove_files: JSON.stringify([p3]),
    }, stamp('new'));
    check(r2.status === 200, `PUT → 200 (ได้ ${r2.status})`, JSON.stringify(r2.body));
    const files2 = Array.isArray(r2.body.files) ? r2.body.files : [];
    check(files2.length === 2, `เหลือ 2 ไฟล์ (ได้ ${files2.length})`, JSON.stringify(files2));
    check(files2[0] === p4, 'ไฟล์เดิมที่เหลืออยู่ตำแหน่งแรก (ลำดับไม่กลับด้าน)', JSON.stringify(files2));
    check(files2[1] !== p4 && files2[1] !== p3, 'ไฟล์ใหม่ต่อท้าย', JSON.stringify(files2));
    check(!fs.existsSync(path.join(UPLOAD_DIR, path.basename(p3))), 'ไฟล์ที่สั่งลบถูกนำออกจากดิสก์');

    console.log('');
    console.log('③ ลบจนหมด → file = "" และไฟล์ทั้งหมดออกจากดิสก์');
    const remaining = files2.slice();
    const r3 = await put(adminCookie, docId2, {
      title: 'ทดสอบลบไฟล์แนบ',
      is_registered: '1',
      file_names: JSON.stringify([]),
      remove_files: JSON.stringify(remaining),
    });
    check(r3.status === 200, `PUT → 200 (ได้ ${r3.status})`, JSON.stringify(r3.body));
    check(Array.isArray(r3.body.files) && r3.body.files.length === 0, 'ไม่เหลือไฟล์ในรายการ',
      JSON.stringify(r3.body.files));
    const dbRow3 = await db.prepare('SELECT file FROM documents WHERE id = ?').get(docId2);
    check(String(dbRow3.file || '') === '', 'documents.file เป็นค่าว่าง', JSON.stringify(dbRow3));
    check(remaining.every((p) => !fs.existsSync(path.join(UPLOAD_DIR, path.basename(p)))),
      'ไฟล์ทั้งหมดที่สั่งลบถูกนำออกจากดิสก์');

    console.log('');
    console.log('④ ไม่ส่ง remove_files → ไฟล์เดิมยังอยู่ครบ (ไม่ถูกแตะ)');
    const p5 = writeFile(stamp('e'));
    const docId3 = await mkDoc([p5], ['ไฟล์เดิม']);
    const r4 = await put(adminCookie, docId3, {
      title: 'ทดสอบลบไฟล์แนบ',
      is_registered: '1',
      file_names: JSON.stringify(['ไฟล์เดิม']),
    });
    const files4 = Array.isArray(r4.body.files) ? r4.body.files : [];
    check(r4.status === 200 && files4.length === 1 && files4[0] === p5, 'ไฟล์เดิมยังอยู่',
      JSON.stringify(files4));
    check(fs.existsSync(path.join(UPLOAD_DIR, path.basename(p5))), 'ไฟล์เดิมยังอยู่บนดิสก์');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const f of madeFiles) {
        try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (e) { /* ignore */ }
      }
      try {
        for (const f of fs.readdirSync(UPLOAD_DIR)) {
          if (/^zz-remove-/.test(f)) fs.unlinkSync(path.join(UPLOAD_DIR, f));
        }
      } catch (e) { /* ignore */ }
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
