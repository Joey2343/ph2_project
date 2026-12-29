'use strict';
/**
 * ทดสอบ "แก้ไขหนังสือส่ง (outgoing) — จัดการไฟล์แนบเดิม + ชื่อไฟล์ + เพิ่ม/ลบ/แก้ชื่อ"
 * (ผู้ใช้สั่ง 29 ธ.ค. 2569)
 *
 *  ① POST หนังสือส่งภายในเขต (is_dispatch=1) พร้อม 2 ไฟล์ + ชื่อไทย → เก็บครบ
 *  ② PUT merge_files=1 + remove_files 1 ไฟล์ + แนบไฟล์ใหม่ 1 ไฟล์ + file_names ใหม่
 *       → ไฟล์เดิมที่เหลืออยู่ก่อน แล้วต่อด้วยไฟล์ใหม่ · ชื่อตรง index · ไฟล์ที่ลบหายจากดิสก์
 *  ③ PUT merge_files=1 แก้ชื่อไฟล์เดิมอย่างเดียว (ไม่แนบ/ไม่ลบไฟล์) → ไฟล์เดิมครบ ชื่อไทยเปลี่ยนตาม
 *  ④ PUT merge_files=1 ลบไฟล์เดิมโดยไม่แนบใหม่ → เหลือไฟล์ที่ไม่ได้ลบ
 *  ⑤ PUT merge_files=1 แนบใหม่ 2 ไฟล์ต่อท้าย → ลำดับ [ไฟล์เดิมที่เหลือ, ใหม่ D, ใหม่ E] + ชื่อตรงกัน
 *  ⑥ PUT merge_files=1 ลบทั้งหมด → documents.file ว่าง และไฟล์บนดิสก์ถูกลบครบ
 *  ⑦ ซอร์สโค้ด: ฟอร์ม ✎ แก้ไขหนังสือราชการดึงไฟล์เดิม+ชื่อ, ส่ง file_names/remove_files/merge_files
 *     · ฟอร์ม ✉ ส่งไปรษณีย์ภายในเขตมีช่องตั้งชื่อไฟล์ + อ่านชื่อไฟล์ไทย + ส่ง file_names
 *
 * ใช้: node scripts/test-outgoing-edit-files.js
 */
const fs = require('fs');
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const ROOT = path.join(__dirname, '..');
const UPLOAD_DIR = path.join(ROOT, 'public', 'uploads');

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

function pngFile(name, seed) {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  return new File([Buffer.from(b64, 'base64'), Buffer.from('//' + seed)], name, { type: 'image/png' });
}

function parseJsonArr(raw) {
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
/** คอลัมน์ file เก็บได้ทั้ง path เดียวและ JSON array (เหมือน parseFiles ฝั่งหน้าเว็บ) */
function parseFilesRaw(raw) {
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : [String(raw)]; } catch (e) { return [String(raw)]; }
}

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeDocs = [];
  const madeDiskFiles = new Set();

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzouteditfiles_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ แก้ไฟล์หนังสือส่ง ${tag}`, 'ทดสอบ', `นามสกุล ${tag}`, 'เจ้าหน้าที่',
      'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-12-01 09:00:00', '2026-12-01 09:00:00',
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };
  const cookieOf = async (id) => 'sid=' + (await auth.newSession(id));

  const postDoc = async (cookie, fields, files) => {
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'office');
    fd.append('is_dispatch', '1');
    fd.append('from_org', 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
    fd.append('to_org', 'ทุกคน');
    fd.append('date', '2026-12-29');
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    for (const f of files || []) fd.append('files', f);
    const res = await fetch(BASE + '/api/documents', { method: 'POST', headers: { Cookie: cookie }, body: fd });
    const body = await res.json().catch(() => null);
    if (body && body.id) madeDocs.push(Number(body.id));
    return { status: res.status, body };
  };
  const putDoc = async (cookie, id, fields, files) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    for (const f of files || []) fd.append('files', f);
    const res = await fetch(BASE + '/api/documents/' + id, { method: 'PUT', headers: { Cookie: cookie }, body: fd });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const readRow = async (id) => db.prepare('SELECT id, title, file, file_names FROM documents WHERE id = ?').get(id);
  const fileExists = (p) => !!p && fs.existsSync(path.join(UPLOAD_DIR, p));
  const recordFiles = (raw) => parseFilesRaw(raw).forEach((p) => madeDiskFiles.add(p));

  try {
    const user = await mkUser('u');
    const cookie = await cookieOf(user);

    console.log('');
    console.log('① POST หนังสือส่งภายในเขต + 2 ไฟล์ + ชื่อไทย');
    const title = 'ทดสอบแก้ไฟล์หนังสือส่ง_' + Date.now();
    const created = await postDoc(cookie, {
      title,
      doc_no: '',
      file_names: JSON.stringify(['หนังสือนำส่งต้นฉบับ', 'เอกสารแนบ ๑']),
    }, [pngFile('a.png', 'A'), pngFile('b.png', 'B')]);
    const docId = Number(created.body && created.body.id) || 0;
    check(created.status === 200 && docId > 0, `POST /documents → 200 (ได้ ${created.status})`, JSON.stringify(created.body));
    const row1 = docId ? await readRow(docId) : null;
    const p1 = parseFilesRaw(row1 && row1.file);
    recordFiles(row1 && row1.file);
    check(p1.length === 2 && parseJsonArr(row1.file_names).join('|') === 'หนังสือนำส่งต้นฉบับ|เอกสารแนบ ๑',
      'สร้างได้ 2 ไฟล์ + ชื่อไทยตรงตามที่ส่ง', JSON.stringify(row1));
    const [pathA, pathB] = p1;
    check(fileExists(pathA) && fileExists(pathB), 'ไฟล์ทั้ง 2 อยู่บนดิสก์');

    console.log('');
    console.log('② merge_files=1: ลบไฟล์ A + แนบไฟล์ C + เปลี่ยนชื่อที่เหลือ');
    const put2 = await putDoc(cookie, docId, {
      merge_files: '1',
      remove_files: JSON.stringify([pathA]),
      file_names: JSON.stringify(['เอกสารแนบ (เปลี่ยนชื่อไทย)', 'ไฟล์ใหม่.pdf']),
    }, [pngFile('c.png', 'C')]);
    check(put2.status === 200, `PUT merge_files=1 → 200 (ได้ ${put2.status})`, JSON.stringify(put2.body));
    const row2 = await readRow(docId);
    const p2 = parseFilesRaw(row2 && row2.file);
    recordFiles(row2 && row2.file);
    const n2 = parseJsonArr(row2 && row2.file_names);
    const pathC = p2[1];
    check(p2.length === 2 && p2[0] === pathB && p2[1] !== pathA && p2[1] !== pathB,
      'ไฟล์เดิมที่เหลือ (B) อยู่ลำดับแรก แล้วต่อด้วยไฟล์ใหม่ (C)', JSON.stringify({ before: p1, after: p2 }));
    check(n2.length === 2 && n2[0] === 'เอกสารแนบ (เปลี่ยนชื่อไทย)' && n2[1] === 'ไฟล์ใหม่.pdf',
      'file_names ไทยเรียงตรงกับไฟล์ [B, C]', JSON.stringify(n2));
    check(!fileExists(pathA) && fileExists(pathB) && fileExists(pathC),
      'ไฟล์ A ถูกลบจากดิสก์ · B ยังอยู่ · C อยู่ (ไม่ลบไฟล์เดิมที่เก็บไว้)',
      JSON.stringify({ A: fileExists(pathA), B: fileExists(pathB), C: fileExists(pathC) }));

    console.log('');
    console.log('③ merge_files=1: แก้ชื่อไฟล์เดิมอย่างเดียว (ไม่มีไฟล์ใหม่/ไม่ลบ)');
    const put3 = await putDoc(cookie, docId, {
      merge_files: '1',
      file_names: JSON.stringify(['เอกสารแนบ (ชื่อไทยใหม่)', 'ไฟล์ใหม่ (แก้ชื่อ)']),
    });
    const row3 = await readRow(docId);
    check(put3.status === 200 && parseFilesRaw(row3.file).join('|') === p2.join('|') &&
      parseJsonArr(row3.file_names).join('|') === 'เอกสารแนบ (ชื่อไทยใหม่)|ไฟล์ใหม่ (แก้ชื่อ)',
      'ไฟล์เดิมครบเหมือนเดิม · ชื่อไทยเปลี่ยนตาม', JSON.stringify({ status: put3.status, row: row3 }));

    console.log('');
    console.log('④ merge_files=1: ลบไฟล์ B โดยไม่แนบใหม่');
    const put4 = await putDoc(cookie, docId, {
      merge_files: '1',
      remove_files: JSON.stringify([pathB]),
      file_names: JSON.stringify(['ไฟล์ใหม่ (แก้ชื่อ)']),
    });
    const row4 = await readRow(docId);
    const p4 = parseFilesRaw(row4 && row4.file);
    check(put4.status === 200 && p4.length === 1 && p4[0] === pathC &&
      parseJsonArr(row4.file_names).join('|') === 'ไฟล์ใหม่ (แก้ชื่อ)',
      'เหลือไฟล์ C ไฟล์เดียว + ชื่อตรงกัน', JSON.stringify(row4));
    check(!fileExists(pathB) && fileExists(pathC), 'ไฟล์ B ถูกลบจากดิสก์ · C ยังอยู่');

    console.log('');
    console.log('⑤ merge_files=1: แนบใหม่ 2 ไฟล์ต่อท้าย');
    const put5 = await putDoc(cookie, docId, {
      merge_files: '1',
      file_names: JSON.stringify(['ไฟล์ใหม่ (แก้ชื่อ)', 'ภาคผนวก ก', 'ภาคผนวก ข']),
    }, [pngFile('d.png', 'D'), pngFile('e.png', 'E')]);
    const row5 = await readRow(docId);
    const p5 = parseFilesRaw(row5 && row5.file);
    recordFiles(row5 && row5.file);
    const n5 = parseJsonArr(row5 && row5.file_names);
    check(put5.status === 200 && p5.length === 3 && p5[0] === pathC &&
      p5[1] !== p5[2] && p5[1] !== pathC && p5[2] !== pathC,
      'ลำดับไฟล์ = [C, D, E] (เดิมก่อน แล้วต่อด้วยใหม่ตามลำดับ)', JSON.stringify(p5));
    check(n5.join('|') === 'ไฟล์ใหม่ (แก้ชื่อ)|ภาคผนวก ก|ภาคผนวก ข',
      'ชื่อไฟล์ 3 รายการตรงกับไฟล์ทั้ง 3', JSON.stringify(n5));

    console.log('');
    console.log('⑥ merge_files=1: ลบไฟล์ทั้งหมด');
    const put6 = await putDoc(cookie, docId, {
      merge_files: '1',
      remove_files: JSON.stringify(p5),
      file_names: JSON.stringify([]),
    });
    const row6 = await readRow(docId);
    check(put6.status === 200 && String(row6.file || '') === '' && parseJsonArr(row6.file_names).length === 0,
      'documents.file ว่าง และ file_names = []', JSON.stringify(row6));
    check(p5.every((p) => !fileExists(p)), 'ไฟล์ทั้ง 3 ถูกลบออกจากดิสก์ครบ');

    console.log('');
    console.log('⑦ ซอร์สโค้ด: ฟอร์มแก้ไขหนังสือราชการ + ฟอร์มส่งไปรษณีย์ภายในเขต');
    const modalSrc = fs.readFileSync(path.join(ROOT, '..', 'frontend', 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
    const viewSrc = fs.readFileSync(path.join(ROOT, '..', 'frontend', 'src', 'views', 'DocumentsView.js'), 'utf8');
    const adminSrc = fs.readFileSync(path.join(ROOT, 'routes', 'admin.js'), 'utf8');
    check(/import \{ docFileSizeError, parseFiles \} from '\.\.\/\.\.\/lib\/documents\.js'/.test(modalSrc) &&
      /if \(isEdit\) \{[\s\S]{0,160}?const paths = parseFiles\(d\.value\.file\);[\s\S]{0,160}?const names = parseNames\(d\.value\.file_names\);/.test(modalSrc) &&
      /v-for="o in keptOldFiles"/.test(modalSrc) &&
      /@click="removeOldFileRow\(o\)"/.test(modalSrc) &&
      /<datalist id="of-filename-list">/.test(modalSrc),
      'DocumentsOutgoingFormModal: แก้ไข → ดึงไฟล์เดิม+ชื่อ (keptOldFiles), แก้ชื่อ/ลบไฟล์เดิมได้, มี datalist ชื่อไฟล์');
    check(/fd\.append\('file_names', JSON\.stringify\(keptOld\.map\(\(o\) => o\.name\)\.concat\(newEntries\.map\(\(e\) => e\.name\)\)\)\)/.test(modalSrc) &&
      /fd\.append\('remove_files', JSON\.stringify\(removedOld\.value\)\)/.test(modalSrc) &&
      /fd\.append\('merge_files', '1'\)/.test(modalSrc),
      'DocumentsOutgoingFormModal: ส่ง file_names เรียง [ไฟล์เดิมที่เหลือ, ไฟล์ใหม่] + remove_files + merge_files=1');
    check(/row\.name = String\(f\.name \|\| ''\)\.trim\(\)/.test(modalSrc) &&
      /@input="r\.nameAuto = false"/.test(modalSrc),
      'DocumentsOutgoingFormModal: เลือกไฟล์ใหม่ → อ่านชื่อไฟล์จริง (รวมภาษาไทย) มาเติมช่องตั้งชื่ออัตโนมัติ');
    check(/id: 'postal-filename-list'/.test(viewSrc) &&
      /list: 'postal-filename-list'/.test(viewSrc) &&
      /nameInp\.value = String\(f\.name \|\| ''\)/.test(viewSrc) &&
      /docFileSizeError\(f\)/.test(viewSrc),
      'DocumentsView (ส่งไปรษณีย์ภายในเขต): มีช่อง "ตั้งชื่อไฟล์" + datalist + อ่านชื่อไฟล์ไทยจากไฟล์ที่เลือก + ตรวจขนาด 20MB');
    check(/postalFileNames\.push\(ni \? ni\.value\.trim\(\) : ''\)/.test(viewSrc) &&
      /postalFiles\.forEach\(function\(f\) \{ fd\.append\('files', f\); \}\)/.test(viewSrc) &&
      /fd\.append\('file_names', JSON\.stringify\(postalFileNames\)\)/.test(viewSrc) &&
      /loadDocAttachmentEntries\(row\)/.test(viewSrc),
      'DocumentsView (ส่งไปรษณีย์ภายในเขต): ส่ง files + file_names ตรงลำดับ · openPostalFromRegistry ส่งชื่อไฟล์เดิมมาด้วย');
    check(/const mergeKeepOld = b\.merge_files === true \|\| b\.merge_files === '1'/.test(adminSrc) &&
      /if \(\(Number\(b\.is_registered\) === 1 && row\.file\) \|\| mergeKeepOld\) \{/.test(adminSrc),
      'admin.js PUT /documents/:id: merge_files=1 → เก็บไฟล์เดิมที่เหลือ + ต่อท้ายไฟล์ใหม่ (ใช้บล็อกเดียวกับ is_registered)');
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.slice(0, 800) : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_unlocks WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const p of madeDiskFiles) {
        try {
          const abs = path.join(UPLOAD_DIR, p);
          if (fs.existsSync(abs)) fs.unlinkSync(abs);
        } catch (e) { /* ignore */ }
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
