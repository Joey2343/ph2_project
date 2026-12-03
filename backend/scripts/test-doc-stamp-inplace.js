'use strict';
/**
 * ทดสอบ "ปั้มรับ = เขียนทับไฟล์เดิม ไม่สร้างไฟล์ใหม่" (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① หลังปั้ม Path ในฐานข้อมูลยังเป็นไฟล์เดิม (ชื่อไฟล์ไม่เปลี่ยน)
 *   ② เนื้อหาไฟล์บนดิสก์เปลี่ยนเป็นไฟล์ที่ปั้ม (เขียนทับที่เดิม)
 *   ③ ไม่มีไฟล์ใหม่เพิ่มในโฟลเดอร์ uploads/documents (จำนวนไฟล์เท่าเดิม)
 *   ④ จำนวนไฟล์แนบของหนังสือเท่าเดิม
 *
 * ใช้: node scripts/test-doc-stamp-inplace.js
 */
const path = require('path');
const fs = require('fs');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const { parseFileList } = require(path.join(__dirname, '..', 'lib', 'uploads.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const docDir = () => path.join(UPLOAD_DIR, 'documents');
const countFiles = () => (fs.existsSync(docDir()) ? fs.readdirSync(docDir()).length : 0);

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeDocs = [];
  let madeFile = null;

  try {
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const cookie = 'sid=' + (await auth.newSession(admin.id));

    // หนังสือที่มีไฟล์เดิม 1 ไฟล์ (เนื้อหา "OLD")
    if (!fs.existsSync(docDir())) fs.mkdirSync(docDir(), { recursive: true });
    const fname = `tmp-stamp-inplace-${Date.now()}.pdf`;
    madeFile = `documents/${fname}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, madeFile), '%PDF-1.4 OLD');

    const ins = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, file, body_text, is_registered, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())`).run(
      'incoming', 'ทดสอบ/ปั้มทับ/1', 'ทดสอบปั้มทับไฟล์เดิม', 'สพป.แพร่ เขต 2', 'สพป.แพร่ เขต 2',
      '2026-12-03', admin.id, 'office', madeFile, 'เนื้อหา', 1
    );
    const docId = Number(ins.insertId);
    madeDocs.push(docId);

    const before = countFiles();

    console.log('');
    console.log('① PUT ด้วย stamp_replace → ไฟล์เดิมถูกเขียนทับ');
    const fd = new FormData();
    fd.append('doc_type', 'incoming');
    fd.append('doc_no', 'ทดสอบ/ปั้มทับ/1');
    fd.append('title', 'ทดสอบปั้มทับไฟล์เดิม');
    fd.append('from_org', 'สพป.แพร่ เขต 2');
    fd.append('to_org', 'สพป.แพร่ เขต 2');
    fd.append('date', '2026-12-03');
    fd.append('is_registered', '1');
    fd.append('stamp_replace', madeFile);
    fd.append('files', new File([Buffer.from('%PDF-1.4 NEW-STAMPED')], 'stamped.pdf', { type: 'application/pdf' }));

    const res = await fetch(BASE + '/api/documents/' + docId, { method: 'PUT', headers: { Cookie: cookie }, body: fd });
    const body = await res.json().catch(() => null);
    check(res.status === 200, `PUT /documents/:id → 200 (ได้ ${res.status})`, JSON.stringify(body));

    const row = await db.prepare('SELECT file FROM documents WHERE id = ?').get(docId);
    const files = parseFileList(row && row.file);
    check(files.length === 1, 'จำนวนไฟล์แนบเท่าเดิม (1 ไฟล์)', JSON.stringify(row));
    check(files[0] === madeFile, 'path ยังเป็นไฟล์เดิม (ชื่อไม่เปลี่ยน)', JSON.stringify(files));

    const onDisk = fs.readFileSync(path.join(UPLOAD_DIR, madeFile), 'utf8');
    check(onDisk.includes('NEW-STAMPED'), 'เนื้อหาไฟล์ถูกเขียนทับด้วยฉบับที่ปั้ม', onDisk.slice(0, 40));

    const after = countFiles();
    check(after === before, 'ไม่มีไฟล์ใหม่เพิ่มใน uploads/documents', JSON.stringify({ before, after }));

    console.log('');
    console.log('② วิธีปั้มฝั่งหน้าเว็บ: ฝังเฉพาะรูปที่ปั้ม ไม่ rasterize หน้าทั้งหน้า');
    {
      const { PDFDocument, StandardFonts } = require('pdf-lib');
      const src = await PDFDocument.create();
      const p = src.addPage([595, 842]);
      const f = await src.embedFont(StandardFonts.Helvetica);
      p.drawText('KEEP-VECTOR-TEXT', { x: 50, y: 700, size: 14, font: f });
      const beforeBytes = await src.save();

      // PNG 1x1 โปร่งใส (จำลองรูปปั้ม)
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );
      const out = await PDFDocument.load(beforeBytes);
      const outPage = out.getPage(0);
      const img = await out.embedPng(png);
      outPage.drawImage(img, { x: 100, y: 500, width: 80, height: 40 });
      const afterBytes = await out.save();
      const afterBuf = Buffer.from(afterBytes);
      const asText = afterBuf.toString('latin1');

      check(afterBuf.slice(0, 5).toString() === '%PDF-', 'ได้ไฟล์ PDF กลับมา (รูปแบบเดิม)');
      const reread = await PDFDocument.load(afterBytes);
      const size = reread.getPage(0).getSize();
      check(Math.round(size.width) === 595 && Math.round(size.height) === 842,
        'ขนาดหน้ากระดาษเท่าเดิม (A4)', JSON.stringify(size));
      check(afterBuf.length < beforeBytes.length + 60000,
        'ไฟล์ไม่บวม (ไม่ได้แทนหน้าทั้งหน้าด้วยภาพ)', JSON.stringify({ before: beforeBytes.length, after: afterBuf.length }));
      check((afterBuf.toString('latin1').match(/\/Width 1\b/g) || []).length >= 1,
        'รูปที่ฝังมีขนาดเท่ารูปปั้ม (1×1) ไม่ใช่ภาพเต็มหน้า',
        JSON.stringify({ hasTinyImage: /\/Width 1\b/.test(afterBuf.toString('latin1')) }));
      check(!/\/Width 714\b|\/Width 595\b/.test(afterBuf.toString('latin1')),
        'ไม่มีภาพขนาดเท่าหน้าอบ (ไม่ได้ rasterize หน้า)');
      check(reread.getPageCount() === 1, 'จำนวนหน้าเท่าเดิม');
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
      if (madeFile) {
        const p = path.join(UPLOAD_DIR, madeFile);
        if (fs.existsSync(p)) fs.unlinkSync(p);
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
