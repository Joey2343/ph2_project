'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('../db');
const simdate = require('../lib/simdate');
const auth = require('../lib/auth');
const { uploadDocuments, uploadStaff, createDynamicUpload, getUploadSubdir, uploadErrorHandler, deleteUploadedFile, parseFileList, renameAsCitizen } = require('../lib/uploads');
const cleanup = require('../lib/cleanup');
const staffSort = require('../lib/staff-sort');
const docKeywords = require('../lib/doc-keywords');
const telegram = require('../lib/telegram');
const maintenance = require('../lib/maintenance');
const holidays = require('../lib/holidays');
const { schoolCodeOf, eightDigits } = require('../lib/school-code');
/*
 * ไฟล์แนบของหนังสือราชการ — แต่ละไฟล์ไม่เกิน 20 MB (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   ค่าเริ่มต้นของ createDynamicUpload คือ 10 MB → ต้องระบุให้ชัด
 *   ⚠️ ฝั่งหน้าเว็บใช้ DOC_MAX_FILE_BYTES ใน src/lib/documents.js (ต้องตรงกัน)
 *   ⚠️ ถ้า production มี proxy (nginx) ต้องตั้ง client_max_body_size ให้พอด้วย
 *     ไม่งั้นจะได้ 413 ก่อนถึง Node
 */
const uploadDocDynamic = createDynamicUpload('documents', { fileSize: 20 * 1024 * 1024 });

const router = express.Router();
// Get school prefix for file paths
// ⚠️ ใช้ schoolCodeOf() ไม่ใช่ req.user.school_code ตรง ๆ
//    เพราะบัญชีสถานศึกษาที่ school_code ว่าง (บั๊กเดิม) จะได้ path ไม่มีรหัสโรงเรียน
function getSchoolPrefix(req) {
  const code = schoolCodeOf(req.user);
  if (code) return code + '/';
  return '';
}

/**
 * เงื่อนไข "เอกสารของโรงเรียนนี้" (alias ตาราง documents คือ d)
 *
 * ทำไมต้องมี helper
 * ────────────────
 * เอกสารฝั่งสถานศึกษาเป็นของ "โรงเรียน" ไม่ใช่ของบัญชีเจ้าหน้าที่สารบัญ
 * เปลี่ยนตัวเจ้าหน้าที่แล้ว คนใหม่ต้องเห็นงานเดิมทั้งหมด
 *
 * เงื่อนไข 2 ชั้น
 *   ① d.school_code = รหัสโรงเรียน  → แถวที่บันทึกหลังแก้บั๊ก (ปกติ)
 *   ② school_code ว่าง + ผู้สร้างเป็นคนของโรงเรียนนี้ → แถวเก่าก่อน migrate เติม
 *      (created_by ไม่มี FK → แถวยังอยู่แม้ลบบัญชีผู้สร้าง)
 *
 * ไม่รู้รหัสโรงเรียนเลย (school_code/workplace/current_school ว่างหมด)
 *   → เห็นเฉพาะที่ตัวเองสร้าง (ปลอดภัยกว่าเห็นของโรงเรียนอื่น)
 *
 * @returns {{clause: string, params: any[]}} ต่อท้ายด้วย " AND (clause) "
 */
/**
 * ผู้ใช้คนนี้เป็น "เจ้าหน้าที่สารบัญสถานศึกษา" ของโรงเรียนที่ระบุไหม
 *   admin นับด้วย (ผ่านทุกอย่าง)
 *   ผู้ใช้สั่ง 11 พ.ย. 2569: คนเดียวเป็นสารบัญได้หลายโรงเรียน (ตรวจทีละรหัส)
 */
async function isSchoolDocClerk(user, code) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!code) return false;
  const row = await db
    .prepare("SELECT id FROM document_staff WHERE staff_type = 'school' AND school_code = ? AND user_id = ?")
    .get(String(code), user.id);
  return !!row;
}

/**
 * บัญชีสถานศึกษาที่ "ไม่ใช่เจ้าหน้าที่สารบัญ" เห็นเฉพาะเอกสารตั้งแต่ตัวเองเข้ามาในระบบ
 *   (ผู้ใช้สั่ง 11 พ.ย. 2569 ข้อ 2: ผู้ใช้ใหม่ต้องไม่เห็นรายการก่อนหน้านั้นของสถานศึกษา)
 *   เจ้าหน้าที่สารบัญเห็นทั้งหมดของโรงเรียน (ข้อ 1)
 */
function joinedAtOf(user) {
  const s = String((user && user.created_at) || '').trim();
  return s ? s.slice(0, 19) : '0000-00-00 00:00:00';
}

async function schoolDocScope(user) {
  const code = schoolCodeOf(user);
  if (!code) return { clause: 'd.created_by = ?', params: [user.id] };

  const mates = await db
    .prepare("SELECT id FROM users WHERE user_group = 'school' AND (school_code = ? OR workplace LIKE ? OR current_school LIKE ?)")
    .all(code, code + '%', code + '%');
  const ids = mates.map((r) => Number(r.id)).filter((n) => n > 0);
  if (!ids.length) return { clause: 'd.school_code = ?', params: [code] };

  return {
    clause:
      "d.school_code = ? OR ((d.school_code IS NULL OR d.school_code = '') AND d.created_by IN (" +
      ids.map(() => '?').join(',') + '))',
    params: [code, ...ids],
  };
}

/**
 * ผู้ใช้คนนี้เป็น "เจ้าหน้าที่สารบัญเขต" ไหม (admin นับด้วย)
 *
 * ใช้ตัดสินว่าใครเห็นงานหนังสือราชการ "ของทั้งสำนักงานเขต"
 * ไม่ใช่ของบัญชีผู้ใช้ — เปลี่ยนตัวเจ้าหน้าที่แล้วงานเดิมต้องอยู่ครบ
 */
async function isOfficeDocStaff(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const row = await db
    .prepare("SELECT id FROM document_staff WHERE staff_type = 'office' AND user_id = ?")
    .get(user.id);
  return !!row;
}


function getYearBE() { return simdate.todayISO().slice(0, 4) - 0 + 543; }
async function nextDocNo(table, idCol) {
  var sql = 'SELECT ' + idCol + ' AS no FROM ' + table + ' WHERE ' + idCol + " IS NOT NULL AND " + idCol + " != ''";
  const rows = await db.prepare(sql).all();
  let max = 0;
  for (const r of rows) {
    const val = parseInt(String(r.no).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(val) && val > max) max = val;
  }
  return String(max + 1);
}

router.get('/next-doc-no', auth.requireAuth, async (req, res) => {
  const type = req.query.type || '';
  const isSchool = req.user.user_group === 'school';
  const schoolCode = schoolCodeOf(req.user);
  if (type === 'honor') {
    res.json({ next: await nextHonorDocNo() });
  } else if (type === 'certificate') {
    res.json({ next: await nextCertificateDocNo() });
  } else if (type === 'order') {
    res.json({ next: await nextOrderDocNo() });
  } else if (type === 'honorees') {
    // รายชื่อสำหรับ autocomplete ในฟอร์มเกียรติบัตร: คำนำหน้า+ชื่อ-นามสกุล และชื่อสถานศึกษา
    // ⚠️ เดิมไม่มี ORDER BY เลย → ลำดับที่โชว์ตาม id โดยไม่ตั้งใจ
    //    แก้เป็นเรียงตามกฎหน้าเจ้าหน้าที่ ให้ตรงกับที่เห็นในรายการ
    var staff = staffSort.sortStaff(await db.prepare("SELECT title, full_name, first_name, last_name, position, workplace, staff_no, user_group, school_code, current_school FROM users WHERE status = 'active' AND full_name != ''").all(), 'office');
    var persons = staff.map(function(s) {
      var full = ((s.title ? s.title + ' ' : '') + (s.full_name || '')).trim();
      return { name: full, workplace: s.workplace || '' };
    }).filter(function(p) { return p.name; });
    var schools = (await db.prepare("SELECT DISTINCT name FROM schools WHERE name IS NOT NULL AND name != '' ORDER BY name").all()).map(function(r) { return r.name; });
    res.json({ persons: persons, schools: schools });
  } else if (type === 'outgoing') {
    // นับเฉพาะปีปัจจุบัน (เลขหนังสือรันใหม่ทุกปี) — รายการต่างปีต้องไม่มีผลกับเลขถัดไป
    var yCE = simdate.todayISO().slice(0, 4);
    try { var _dm = String(req.query.date || '').match(/^(\d{4})-/); if (_dm) yCE = _dm[1]; } catch (e) {}
    var sql = "SELECT doc_no FROM documents WHERE doc_type = 'outgoing' AND sender_type = 'registered' AND doc_no IS NOT NULL AND doc_no != '' AND SUBSTRING(date,1,4) = ?";
    if (isSchool && schoolCode) {
      // นับจาก school_code ของหนังสือโดยตรง (ไม่นับหนังสือของโรงเรียนอื่นที่ user เคยสร้างไว้)
      sql += " AND school_code = '" + schoolCode + "'";
    }
    var rows = await db.prepare(sql).all(yCE);
    var max = 0;
    for (var r of rows) {
      var no = String(r.doc_no);
      if (isSchool) {
        // โรงเรียน: เลขชุดของโรงเรียนตัวเอง (หลัง / สุดท้าย)
        var m = no.split('/').pop().match(/[0-9]+/);
        if (m) { var v = parseInt(m[0], 10); if (v > max) max = v; }
      } else {
        // สำนักงาน: นับเฉพาะชุดรวม "ที่ ศธ 04110/[ว]เลข" — ไม่นับชุดย่อยของกลุ่มปฏิบัติ (เช่น ที่ ศธ 04110.111/1)
        var m2 = no.match(/^ที่\s*ศธ\s*04110\/(ว?)([0-9]+)$/);
        if (m2) { var v2 = parseInt(m2[2], 10); if (v2 > max) max = v2; }
      }
    }
    res.json({ next: String(max + 1) });
  } else {
    /*
     * เลขหนังสือรับถัดไปของ "▼ ลงทะเบียนรับหนังสือ" (ผู้ใช้สั่ง 17 ธ.ค. 2569 · แก้ให้เริ่ม 1 ใหม่ทุกปี 28 ธ.ค. 2569)
     *   ดึงจากคอลัมน์เลขหนังสือรับของรายการใน "▭ ทะเบียนหนังสือรับ" (is_registered = 1)
     *   = หนังสือรับ (doc_type incoming) + หนังสือจากโรงเรียนที่ลงทะเบียนรับแล้ว
     *     (doc_type outgoing, sender_type school)
     *   → นับเฉพาะรายการของปี พ.ศ. ปัจจุบัน (ตามวันที่รับ d.date / สำรอง created_at)
     *     เมื่อขึ้นปีใหม่ (1 ม.ค.) จะเริ่มที่ 1 ใหม่ · โรงเรียนแยกตาม school_code
     */
    var yCE2 = simdate.todayISO().slice(0, 4);
    try { var _dm2 = String(req.query.date || '').match(/^(\d{4})-/); if (_dm2) yCE2 = _dm2[1]; } catch (e) {}
    var sql2 = "SELECT reg_no FROM documents WHERE is_registered = 1"
      + " AND (doc_type = 'incoming' OR (doc_type = 'outgoing' AND sender_type = 'school'))"
      + " AND SUBSTRING(COALESCE(NULLIF(date, ''), created_at), 1, 4) = ?";
    var args2 = [yCE2];
    if (isSchool && schoolCode) {
      sql2 += ' AND school_code = ?';
      args2.push(schoolCode);
    }
    var rows2 = await db.prepare(sql2).all(...args2);
    var max2 = 0;
    for (var r2 of rows2) {
      var m2 = String(r2.reg_no || '').match(/[0-9]+/);
      if (m2) { var v2 = parseInt(m2[0], 10); if (v2 > max2) max2 = v2; }
    }
    res.json({ next: String(max2 + 1) });
  }
});

// หมายเหตุ: คอลัมน์ของ documents / document_recipients ทั้งหมดถูกย้ายไปประกาศ
// ใน COLUMN_MIGRATIONS ของ db.js แล้ว เพราะเดิมประกาศด้วย ALTER TABLE ระดับ module
// ซึ่งทำงานไม่ได้เมื่อระบบเป็น async และไม่ portable ข้าม dialect

// ---------- เมนู 9: หนังสือราชการ (ทะเบียนหนังสือ) ----------
router.post('/cert-status/:id', auth.requireAuth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!row || row.doc_type !== 'certificate') return res.status(404).json({ error: 'not found' });
  if (req.user.role !== 'admin' && !await isCertStaffUser(req.user.id)) return res.status(403).json({ error: 'ไม่มีสิทธิ์เปลี่ยนสถานะ' });
  await db.prepare('UPDATE documents SET cert_status = ? WHERE id = ?').run('เสร็จแล้ว', req.params.id);
  // row = สถานะจริงหลังบันทึก ให้หน้าเว็บอัปเดตแถวนี้ทันที
  res.json({ ok: true, row: { id: Number(req.params.id), cert_status: 'เสร็จแล้ว' } });
});

async function isCertStaffUser(userId) {
  return !!await db.prepare("SELECT id FROM document_staff WHERE staff_type = 'certificate' AND user_id = ?").get(userId);
}

/**
 * ส่งกลับหนังสือจากสถานศึกษา เพื่อให้ไปแก้ไข
 *
 * ทำไมต้องมี
 * ──────────
 * โรงเรียนส่งหนังสือเข้ามาที่ สพป. แล้วข้อมูลผิด (เลขหนังสือ/ชื่อเรื่อง/ปลายทาง)
 * เดิมต้องโทรหรือไปบอกเพื่อให้โรงเรียนแก้ แล้วส่งใหม่อีกรอบ
 * → ตอนนี้ สพป. กดส่งกลับพร้อมระบุสาเหตุ → โรงเรียนเห็นในรายการหนังสือส่งของตัวเองทันที
 *
 * เงื่อนไข
 *   · เฉพาะหนังสือที่ "ส่งมาจากสถานศึกษา" (sender_type = 'school') เท่านั้น
 *     หนังสือของ สพป. เองไม่ต้องส่งกลับตัวเอง
 *   · ผู้กดต้องเป็น admin หรือเจ้าหน้าที่สารบัญเขต
 *   · ต้องกรอกสาเหตุเสมอ (บังคับ) — ไม่งั้นโรงเรียนไม่รู้จะแก้อะไร
 *   · ส่งกลับซ้ำได้ ถ้ายังไม่แก้ (ทับสาเหตุเดิม + เวลาใหม่)
 *
 * หลังส่งกลับ หนังสือยังอยู่ในรายการของ สพป. (เปลี่ยนสถานะเป็น 'returned')
 * คนไม่ได้ทำงานที่ สพป. จะเห็นสถานะว่า "รอให้โรงเรียนแก้ไข"
 */
router.put('/documents/:id/return', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบหนังสือ' });

  if (String(row.sender_type || '') !== 'school') {
    return res.status(400).json({ error: 'ส่งกลับได้เฉพาะหนังสือที่ส่งมาจากสถานศึกษาเท่านั้น' });
  }
  const isOfficeClerk = await isOfficeDocStaff(req.user);
  if (!isOfficeClerk) return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่ส่งกลับหนังสือได้' });

  const note = ((req.body || {}).note || '').trim();
  if (!note) return res.status(400).json({ error: 'กรุณากรอกสาเหตุที่ส่งกลับเพื่อแก้ไข' });

  /*
   * กันข้อความที่เสียรูปแบบ — เคยเจอจริงในระบบจริง (ซ้ำ 2 ครั้ง)
   *
   * อาการ: ผู้ใช้พิมพ์/วางสาเหตุภาษาไทย → บันทึกเป็น "????????" (1 ตัวต่อ 1 อักษร)
   *   ทั้งช่อง "เรื่อง" "หมายเหตุ" ของหนังสือเดียวกันกลับมาสมบูรณ์
   *   ทดสอบที่เครื่องผมผ่าน → ไม่ใช่ปัญหา browser หรือ JSON body
   *   วัดแล้วว่า server ได้รับค่าเป็น ? อยู่แล้ว → ต้นเหตุอยู่ที่ชั้นใดชั้นหนึ่ง
   *   ระหว่าง server → ฐานข้อมูล (เช่น คอลัมน์มี charset ต่างจาก utf8mb4)
   *
   *   ⚠️ เดิมไม่มีการตรวจ → บันทึกของเสียลงฐานเงียบ ๆ
   *      โรงเรียนเห็นแต่เครื่องหมายคำถาม และไม่มีใครรู้ว่าต้นเหตุอยู่ที่ไหน
   *      เจอซ้ำ 2 ครั้งจนต้องย้อนกลับไปตรวจทีละชั้น
   *
   * เงื่อนไขปฏิเสธ: ข้อความ "ไม่มีอักษรไทย/ตัวเลข/อักษรอังกฤษเลย" และมี ? ตั้งแต่ 3 ตัวขึ้นไป
   *   ไม่กวนกับการใช้งานจริง เช่น "ขอแก้เลขที่ 2" หรือหมายเหตุเป็นภาษาอังกฤษ
   */
  const hasRealContent = /[\u0E00-\u0E7F0-9A-Za-z]/.test(note);
  const qRun = (note.match(/\?{3,}/g) || []).length;
  if (!hasRealContent && qRun > 0) {
    console.warn('[documents/return] ข้อความส่งกลับเป็น ? ทั้งหมด — ข้อความที่ server ได้รับคือ:', JSON.stringify(note));
    return res.status(400).json({
      // เขียนตามที่วัดได้จริง: server ได้รับข้อความนี้มาแล้ว และมันไม่มีอักษรจริงเลย
      error: 'ข้อความที่ส่งมามีแต่เครื่องหมาย (?) ไม่มีตัวอักษรจริงเลย\n'
        + 'ระบบจึงยังไม่บันทึก เพื่อไม่ให้โรงเรียนเห็นแต่เครื่องหมายคำถาม\n\n'
        + 'ลองวิธีใดวิธีหนึ่ง:\n'
        + '· คัดลอกข้อความภาษาไทยจากที่อื่นมาวาง (Ctrl+V) แทนการพิมพ์\n'
        + '· ถ้ายังเป็น ? เช่นเดิม แจ้งผู้ดูแลระบบให้ตรวจการตั้งค่า charset ของฐานข้อมูล',
      debug_note: note,
    });
  }

  const returnedAt = auth.now();
  await db.prepare(`UPDATE documents SET status = 'returned', revision_note = ?, returned_at = ?, returned_by = ? WHERE id = ?`)
    .run(note, returnedAt, req.user.id, id);

  /*
   * Read-back verification — อ่านค่าที่บันทึกจริงกลับมาเทียบกับที่ส่งไป
   * ถ้าไม่ตรงกัน = ฐานข้อมูลแปลงค่าเสีย (เช่น charset ของคอลัมน์ไม่รองรับไทย)
   * คืน error พร้อมค่าที่อ่านกลับมาได้ เพื่อวินิจฉัยได้ทันที ไม่ต้องเดา
   */
  const verify = await db.prepare('SELECT revision_note FROM documents WHERE id = ?').get(id);
  if (verify && String(verify.revision_note || '') !== note) {
    console.error('[documents/return] revision_note อ่านกลับไม่ตรงกับที่เขียน — '
      + 'เขียน=' + JSON.stringify(note) + ' อ่านกลับ=' + JSON.stringify(verify.revision_note));
    return res.status(500).json({
      error: 'ระบบบันทึกข้อความแล้วแต่อ่านกลับไม่ตรงกับที่ส่ง — '
        + 'ฐานข้อมูลอาจแปลงอักขระภาษาไทยเป็นเครื่องหมาย (?) กรุณาแจ้งผู้ดูแลระบบ',
      debug_sent: note,
      debug_readback: verify.revision_note,
    });
  }

  // แจ้งผู้ส่ง (เจ้าหน้าที่โรงเรียน) ทาง Telegram ให้รู้ว่าต้องแก้อะไร
  await telegram.notifyDocumentReturned(id, req.user.full_name, note);

  // row = สถานะจริงหลังบันทึก (อ่านจากฐานข้อมูลจริง ไม่ใช่ค่าที่ส่งไป) → หน้าเว็บอัปเดตเฉพาะแถวนี้
  res.json({
    ok: true,
    row: {
      id,
      status: 'returned',
      revision_note: verify ? verify.revision_note : note,
      returned_at: returnedAt,
      returned_by: req.user.id,
    },
    message: 'ส่งกลับเพื่อแก้ไขแล้ว — โรงเรียนจะได้รับแจ้งเตือน',
  });
});

/**
 * โรงเรียนแก้หนังสือที่ถูกส่งกลับมาแล้วส่งอีกครั้ง → ล้างสถานะ "ส่งกลับ"
 *
 * เรียกจาก PUT /documents/:id เมื่อผู้แก้ไขเป็นคนส่งหนังสือนั้นเอง
 * ต้องล้างให้ครบ ไม่งั้นหนังสือจะค้างสถานะ 'returned' และโรงเรียนแก้ไปเรื่อย ๆ
 *   และ สพป. จะเห็นสถานะ "รอให้โรงเรียนแก้ไข" ทั้งที่โรงเรียนแก้แล้ว
 * รวมถึงล้างธง "อ่านแล้ว" ของผู้รับฝั่ง สพป. ด้วย ให้เห็นเป็นหนังสือใหม่ที่ยังไม่ได้อ่าน
 */
async function clearReturnedState(docId, senderUserId) {
  const row = await db.prepare('SELECT status, created_by FROM documents WHERE id = ?').get(docId);
  if (!row || row.status !== 'returned') return false;
  // ป้องกันคนอื่นในโรงเรียนเดียวกันแก้ทับโดยไม่ตั้งใจ — ให้ผู้ส่งเดิมเป็นคนเคลียร์สถานะ
  if (senderUserId && row.created_by && Number(row.created_by) !== Number(senderUserId)) return false;
  await db.prepare(`UPDATE documents SET status = 'received', revision_note = NULL, returned_at = NULL, returned_by = NULL WHERE id = ?`)
    .run(docId);
  await db.prepare('UPDATE document_recipients SET is_read = 0, read_at = NULL WHERE document_id = ?').run(docId);
  return true;
}

// ---------- เจ้าหน้าที่หนังสือรับรอง (admin only) ----------
router.get('/cert-staff', auth.requireAdmin, async (req, res) => {
  // เรียงตามกฎหน้าเจ้าหน้าที่ (ต้องมี position/workplace/staff_no ใน SELECT)
  const rows = await db.prepare(`SELECT ds.id, ds.user_id, u.full_name, u.first_name, u.last_name,
           u.title, u.position, u.workplace, u.staff_no, u.user_group, u.school_code, u.current_school
    FROM document_staff ds JOIN users u ON u.id = ds.user_id WHERE ds.staff_type = 'certificate'`).all();
  res.json({ certStaff: staffSort.sortStaff(rows, 'office') });
});
router.post('/cert-staff', auth.requireAdmin, async (req, res) => {
  const ids = req.body.userIds || [];
  if (!ids.length) return res.status(400).json({ error: 'กรุณาเลือกเจ้าหน้าที่' });
  const ins = db.prepare("INSERT IGNORE INTO document_staff (staff_type, user_id) VALUES ('certificate', ?)");
  let added = 0;
  for (const uid of ids) { if ((await ins.run(Number(uid))).changes) added++; };
  res.json({ ok: true, message: 'เพิ่มเจ้าหน้าที่เรียบร้อย (' + added + ' คน)' });
});
router.delete('/cert-staff/:id', auth.requireAdmin, async (req, res) => {
  await db.prepare("DELETE FROM document_staff WHERE id = ? AND staff_type = 'certificate'").run(Number(req.params.id));
  res.json({ ok: true, message: 'ลบเจ้าหน้าที่เรียบร้อย' });
});
router.get('/cert-staff/me', auth.requireAuth, async (req, res) => {
  res.json({ isCertStaff: await isCertStaffUser(req.user.id) });
});

/* ---------- หนังสือลับ (ผู้รับต้องใช้รหัสจากผู้ส่งก่อนเปิด) ---------- */

/** เรื่องที่แสดงแทนหนังสือลับที่ยังไม่ปลดล็อก */
const SECRET_TITLE = '🔒 หนังสือลับ — ต้องใช้รหัสจากผู้ส่งเพื่อเปิด';
/** รหัสสั้นที่สุดที่ยอมรับ */
const SECRET_MIN_LEN = 4;

/**
 * เตรียมแถวหนังสือก่อนส่งให้หน้าเว็บ
 *
 * ⚠️ secret_code_hash ห้ามหลุดออก API เด็ดขาด → ตัดทิ้งทุกครั้ง
 * ⚠️ หนังสือลับที่ยังไม่ปลดล็อก → ปิดบังเรื่อง/ข้อความ/หมายเหตุ/ไฟล์ แล้วตั้ง locked = true
 *    หน้าเว็บใช้ locked ตัดสินใจว่าจะเปิดรายละเอียดหรือถามรหัสก่อน
 */
/**
 * "สังกัด/กลุ่มงาน" ของหนังสือ (ผู้ใช้สั่ง 11 พ.ย. 2569)
 *   · ของ สพป. → สังกัด/กลุ่มงาน ของผู้สร้าง (เช่น กลุ่มส่งเสริมการศึกษาทางไกลฯ)
 *   · ของสถานศึกษา → ชื่อโรงเรียน (ตัดรหัส 7–8 หลักที่นำหน้าออก)
 * ลำดับ: ค่าที่บันทึกไว้ (workgroup) → ผู้สร้างเป็นสถานศึกษา → workplace ของผู้สร้าง
 */
function docSangkad(row) {
  const saved = String((row && row.workgroup) || '').trim();
  if (saved) return saved;
  const group = String((row && row.creator_group) || '').trim();
  const sender = String((row && row.sender_type) || '').trim();
  const schoolCode = String((row && row.school_code) || '').trim();
  const isSchoolDoc = group === 'school' || sender === 'school' || sender === 'school_to_school' || !!schoolCode;
  if (isSchoolDoc) {
    const raw = String((row && row.from_org) || '').trim();
    return raw.replace(/^\d{7,8}\s*/, '') || raw || '';
  }
  return String((row && row.creator_workplace) || '').trim();
}

/**
 * นิพจน์ SQL ของ "สังกัด/กลุ่มงาน" — ต้องให้ผลตรงกับ docSangkad() ฝั่ง JS
 *   ใช้ในตัวกรอง "สังกัด/กลุ่มงาน" ของรายการหนังสือ (หนังสือรับ/ส่ง · ทะเบียนรับ/ส่ง)
 *   ลำดับเดียวกับ JS: workgroup ที่บันทึกไว้ → ชื่อโรงเรียน (ตัดรหัสนำหน้า) → workplace ผู้สร้าง
 */
function sangkadSql(docAlias = 'd', userAlias = 'u') {
  return `COALESCE(NULLIF(TRIM(${docAlias}.workgroup), ''),`
    + ` CASE WHEN COALESCE(${userAlias}.user_group, 'office') = 'school'`
    + ` OR ${docAlias}.sender_type IN ('school', 'school_to_school')`
    + ` OR COALESCE(${docAlias}.school_code, '') <> ''`
    + ` THEN REGEXP_REPLACE(TRIM(COALESCE(${docAlias}.from_org, '')), '^[0-9]{7,8}[[:space:]]*', '')`
    + ` ELSE TRIM(COALESCE(${userAlias}.workplace, '')) END)`;
}

/**
 * เงื่อนไขกรอง "สังกัด/กลุ่มงาน"
 *   เทียบทั้ง workgroup ที่บันทึกไว้ และค่าที่คำนวณได้ (คอลัมน์ที่แสดง)
 *   → เลือกจากตัวเลือกที่เห็นในตารางแล้วต้องเจอแถวเสมอ
 * @returns {{clause: string, args: string[]}}
 */
function sangkadFilter(value) {
  const v = String(value || '').trim();
  return {
    clause: ` AND (TRIM(COALESCE(d.workgroup, '')) = ? OR ${sangkadSql()} = ?)`,
    args: [v, v],
  };
}

/**
 * รหัสโรงเรียน "ของหนังสือ" 1 แถว
 *   ใช้ตัดสินสิทธิ์ของเจ้าหน้าที่สารบัญสถานศึกษา (แก้ไข/ลบเฉพาะหนังสือของโรงเรียนตัวเอง)
 *   ลำดับ: documents.school_code → ถ้าผู้สร้างเป็นฝั่งสถานศึกษา ใช้รหัสจาก workplace ของผู้สร้าง
 *   (รายการเก่าก่อนมีคอลัมน์ school_code จะดูจากผู้สร้าง)
 */
function docSchoolCode(row) {
  const code = String((row && row.school_code) || '').trim();
  if (code) return code;
  if (String((row && row.creator_group) || '') === 'school') {
    const viaCreator = eightDigits(row.creator_workplace);
    if (viaCreator) return viaCreator;
  }
  /*
   * รายการเก่ามากที่ไม่มี school_code และผู้สร้างถูกลบออกจากระบบแล้ว
   *   → ใช้รหัสโรงเรียนนำหน้า "จาก" ของหนังสือของโรงเรียน (จาก = "54020001 ชื่อโรงเรียน")
   *   เฉพาะหนังสือที่มาจากฝั่งสถานศึกษาเท่านั้น (หนังสือของสำนักงานไม่มีรหัสนำหน้า)
   */
  const sender = String((row && row.sender_type) || '');
  if (sender === 'school' || sender === 'school_to_school' || sender === 'registered' || Number(row && row.is_registered)) {
    return eightDigits(row && row.from_org);
  }
  return '';
}

async function prepareDocRows(rows, req) {
  const list = Array.isArray(rows) ? rows : (rows ? [rows] : []);
  const secretIds = list.filter((r) => r && Number(r.is_secret)).map((r) => Number(r.id));
  let unlocked = new Set();
  if (secretIds.length && req.sessionToken) {
    const ph = secretIds.map(() => '?').join(',');
    const got = await db
      .prepare(`SELECT document_id FROM document_unlocks WHERE session_token = ? AND document_id IN (${ph})`)
      .all(req.sessionToken, ...secretIds);
    unlocked = new Set(got.map((r) => Number(r.document_id)));
  }
  const isAdmin = !!(req.user && req.user.role === 'admin');
  const uid = req.user ? Number(req.user.id) : 0;
  /*
   * สิทธิ์แก้ไข/ลบ "ต่อแถว" — คำนวณที่เซิร์ฟเวอร์
   *
   * ผู้ใช้สั่ง 11 พ.ย. 2569: เจ้าหน้าที่สารบัญสถานศึกษาเห็นหนังสือของโรงเรียนย้อนหลังทั้งหมด
   *   (แม้ผู้สร้างจะเป็นคนอื่น/บัญชีเก่าที่ถูกลบ) แต่ฝั่งหน้าเว็บเช็คแค่ created_by
   *   → ไม่มีปุ่มลบให้หนังสือที่ลงทะเบียนโดยเจ้าหน้าที่คนก่อน
   *   (ผู้ใช้แจ้ง: หนังสือส่ง 54020001 เลขที่ ศธ 04110.0001/2 · 54020002 เลขที่ 04110.0002/2 ลบไม่ได้)
   *
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: แถวใน "ทะเบียนหนังสือรับ" แก้/ลบได้เฉพาะเจ้าหน้าที่สารบัญเขต (+ admin)
   *   — เจ้าหน้าที่ สพป. คนอื่นเห็นได้อย่างเดียว
   */
  const officeClerk = req.user ? await isOfficeDocStaff(req.user) : false;
  const mySchoolCode = req.user ? schoolCodeOf(req.user) : '';
  const schoolClerk = req.user && mySchoolCode ? await isSchoolDocClerk(req.user, mySchoolCode) : false;
  const out = list.map((r) => {
    if (!r) return r;
    const row = Object.assign({}, r);
    const hasSecretHash = !!row.secret_code_hash;
    delete row.secret_code_hash;
    // สังกัด/กลุ่มงาน (ของ สพป. = กลุ่มงาน · ของสถานศึกษา = ชื่อโรงเรียน)
    row.sangkad = docSangkad(row);
    const isIncomingRegistryRow =
      row.doc_type === 'incoming'
      || (row.doc_type === 'outgoing' && String(row.sender_type || '') === 'school' && Number(row.is_registered) === 1);
    if (!Number(row.is_secret)) {
      row.locked = false;
      row.secret_no_code = false;
    } else {
      /*
       * หนังสือลับ 2 แบบ (ผู้ใช้สั่ง 28 ธ.ค. 2569):
       *   · secret_code_hash = NULL → "ลับแบบไม่ใส่รหัส" (secret_no_code = true)
       *     ยังคงสถานะลับ (is_secret=1 → หน้าเว็บแสดง 🔒 ลับ) แต่เปิดอ่านได้ทันทีโดยไม่ต้องกรอกรหัส
       *   · มี secret_code_hash → ต้องปลดล็อกด้วยรหัส (ผู้ส่ง/admin/unlocked ในเซสชันนี้เปิดได้เลย)
       */
      row.secret_no_code = !hasSecretHash;
      if (!hasSecretHash) {
        row.locked = false;
      } else {
        // ผู้ส่ง (เจ้าของหนังสือ) และ admin เปิดได้เลย — คนอื่นต้องปลดล็อกด้วยรหัสในเซสชันนี้
        row.locked = !(isAdmin || Number(row.created_by) === uid || unlocked.has(Number(row.id)));
        if (row.locked) {
          row.title = SECRET_TITLE;
          row.body_text = '';
          row.note = '';
          row.file = null;
          row.file_names = '';
          row.honor_saved_file = '';
        }
      }
    }
    row.can_edit = !row.locked && (
      isAdmin || officeClerk
      || (!isIncomingRegistryRow && Number(row.created_by) === uid)
      || (schoolClerk && mySchoolCode && docSchoolCode(row) === mySchoolCode)
    );
    return row;
  });
  return Array.isArray(rows) ? out : out[0];
}

router.get('/documents', auth.requireAuth, async (req, res) => {
  const { doc_type, q, year } = req.query;
  let sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d
             LEFT JOIN users u ON u.id = d.created_by WHERE 1=1`;
  const args = [];
  if (doc_type) {
    sql += ' AND d.doc_type = ?';
    args.push(doc_type);
    // For outgoing documents, only show documents created by current user
    if (doc_type === 'outgoing') {
      // ต้นทางลบออกจากรายการของตัวเองแล้ว → ไม่แสดงใน "หนังสือส่ง" (ปลายทางยังเห็นผ่าน /my-incoming)
      sql += " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'sender')";
      sql += ' AND (d.sender_type IS NULL OR d.sender_type != ?)';
      args.push('registered');
      if (req.user.user_group === 'school') {
        // โรงเรียน: หนังสือส่งเป็นของ "โรงเรียน" ไม่ใช่ของบัญชีเจ้าหน้าที่สารบัญ
        // (เดิมกรอง d.created_by = ตัวเอง → เปลี่ยนเจ้าหน้าที่แล้วหนังสือส่งเดิมหายหมด)
        // ยังคงแยกชัดเจนระหว่างโรงเรียน เช่น 54020036 ≠ 54020055
        const scope = await schoolDocScope(req.user);
        sql += ' AND (' + scope.clause + ')';
        args.push(...scope.params);
        // ไม่ใช่เจ้าหน้าที่สารบัญ → เห็นเฉพาะหนังสือตั้งแต่ตัวเองเข้ามาในระบบ
        if (!await isSchoolDocClerk(req.user, schoolCodeOf(req.user))) {
          sql += ' AND d.created_at >= ?';
          args.push(joinedAtOf(req.user));
        }
      } else if (await isOfficeDocStaff(req.user)) {
        /*
         * สำนักงานเขต: "หนังสือส่ง" ของสารบัญเขต = ของสำนักงาน ไม่ใช่ของบัญชี
         * ─────────────────────────────────────────────────────────────────
         * เดิมกรอง d.created_by = ตัวเอง → ลบเจ้าหน้าที่สารบัญเขตคนเก่า
         * แล้วเพิ่มคนใหม่ หนังสือส่งที่คนเก่าส่งไว้หายหมดจากสายตา
         * (เจอจริง 25 ต.ค. 2569 · สพป. 54020000 เปลี่ยนตัวสารบัญเขต)
         *
         * ใช้เงื่อนไขเดียวกับทะเบียนหนังสือส่งฝั่งสำนักงานเขต:
         *   ไม่มีรหัสโรงเรียน (ของโรงเรียนเป็นของโรงเรียน) + ผู้สร้างไม่ใช่ฝั่งสถานศึกษา
         * เจ้าหน้าที่ทั่วไปที่ไม่ได้เป็นสารบัญเขต ยังเห็นเฉพาะหนังสือที่ตัวเองสร้าง
         */
        sql += " AND (d.school_code IS NULL OR d.school_code = '') AND COALESCE(u.user_group, 'office') != 'school'";
      } else {
        sql += ' AND d.created_by = ?';
        args.push(req.user.id);
      }
    }
  }
  if (q) { sql += ' AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ?)'; const p = `%${q}%`; args.push(p, p, p, p); }
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: แยก "หนังสือส่ง" ของเจ้าหน้าที่ สพป. เป็น 2 แท็บ
   *   source=school → ส่งไปสถานศึกษา (มีปลายทางเป็นโรงเรียน)
   *   source=office → ส่งภายในเขต (ถึงเจ้าหน้าที่ สพป. / กลุ่มงาน)
   *   ตรวจว่า "ส่งไปโรงเรียน" จากตาราง document_school_targets หรือรูปแบบ to_org
   */
  {
    const src = String(req.query.source || '').trim();
    if (doc_type === 'outgoing' && req.user.user_group !== 'school' && (src === 'school' || src === 'office')) {
      const toSchool = `(EXISTS (SELECT 1 FROM document_school_targets t2 WHERE t2.document_id = d.id)
        OR d.to_org REGEXP '^[0-9]{7,8}'
        OR d.to_org LIKE 'ส่งทุกโรงเรียน%'
        OR d.to_org LIKE 'ส่งกลุ่มโรงเรียน%'
        OR d.to_org LIKE 'กลุ่มโรงเรียน%')`;
      sql += src === 'school' ? ` AND ${toSchool}` : ` AND NOT ${toSchool}`;
    }
  }
  const wg0 = (req.query.workgroup || '').trim(); if (wg0) { const sf = sangkadFilter(wg0); sql += sf.clause; args.push(...sf.args); }
  const yc0 = docYearClause(year); if (yc0) { sql += yc0.clause; args.push(yc0.arg); }
  sql += ' ORDER BY d.id DESC';
  res.json({ documents: await prepareDocRows(await db.prepare(sql).all(...args), req) });
});

/**
 * POST /documents/:id/unlock — ปลดล็อกหนังสือลับด้วยรหัสที่ผู้ส่งกำหนด
 *
 * ปลดล็อกผูกกับ session (คุกกี้ sid) → เปิดใหม่ในเบราว์เซอร์อื่นต้องกรอกรหัสอีกครั้ง
 * คืน row ข้อมูลเต็มเพื่อให้หน้าเว็บอัปเดตแถวนั้นได้ทันที (ไม่ต้องโหลดตารางใหม่)
 */
router.post('/documents/:id/unlock', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'รหัสหนังสือไม่ถูกต้อง' });
  const row = await db.prepare('SELECT id, is_secret, secret_code_hash FROM documents WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบหนังสือฉบับนี้' });
  if (!Number(row.is_secret) || !row.secret_code_hash) {
    return res.json({ ok: true, message: 'หนังสือนี้ไม่ได้ตั้งรหัสไว้', row: await getDocRow(id, req) });
  }
  const code = String((req.body && req.body.code) || '').trim();
  if (!code) return res.status(400).json({ error: 'กรุณากรอกรหัสเปิดหนังสือ' });
  const ok = await auth.verifyPassword(code, row.secret_code_hash);
  if (!ok) return res.status(403).json({ error: 'รหัสไม่ถูกต้อง กรุณาตรวจสอบรหัสจากผู้ส่งหนังสือ' });
  if (req.sessionToken) {
    await db
      .prepare('INSERT IGNORE INTO document_unlocks (session_token, document_id) VALUES (?, ?)')
      .run(req.sessionToken, id);
  }
  res.json({ ok: true, message: 'ปลดล็อกหนังสือแล้ว', row: await getDocRow(id, req) });
});

/** อ่านหนังสือหนึ่งฉบับแบบเต็ม (ใช้ตอบหลังปลดล็อก) — ตัด hash และปิดบังตามสิทธิ์เหมือนรายการ */
async function getDocRow(id, req) {
  const row = await db
    .prepare("SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.id = ?")
    .get(id);
  if (!row) return null;
  return await prepareDocRows(row, req);
}

const DOC_TYPES = ['incoming', 'outgoing', 'order', 'certificate', 'honor'];

/** ปี พ.ศ. ปัจจุบัน (1 ม.ค. - 31 ธ.ค.) */
function getCurrentYearBE() { return simdate.todayISO().slice(0, 4) - 0 + 543; }

/** ตัวกรองปี พ.ศ. สำหรับตาราง documents — year เป็น พ.ศ. กรองจากคอลัมน์ date (ค.ศ.) เช่น year=2569 → 2026-01-01..2026-12-31
 *  คืน { clause, arg } หรือ null เมื่อไม่ระบุปี */
function docYearClause(year) {
  const yBE = Number(year);
  if (!yBE) return null;
  return { clause: ' AND SUBSTRING(d.date, 1, 4) = ?', arg: String(yBE - 543) };
}

/** รายชื่อปี พ.ศ. ที่มีหนังสืออยู่จริง + ปีปัจจุบัน (ปีปัจจุบันขึ้นแรกเสมอ — เมื่อขึ้นปีใหม่ 1 ม.ค. รายการจะเพิ่มปีใหม่อัตโนมัติ) */
/**
 * GET /doc-subjects — "เรื่อง" ที่เคยพิมพ์ไว้ (สำหรับแนะนำในช่อง เรื่อง)
 *
 * ผู้ใช้สั่ง 3 ธ.ค. 2569: หน้าต่าง ✎ เขียนบันทึกข้อความ · ▲ ส่งหนังสือไปสถานศึกษา ·
 *   ✉ ส่งไปรษณีย์ภายในเขต → พิมพ์ในช่อง "เรื่อง" แล้วมีรายการเก่าให้เลือก
 *   (เลือกแล้วไม่ต้องพิมพ์ใหม่ทั้งหมด)
 *
 * query:
 *   kind=memo            → เรื่องจากตาราง memos (ทุกคนเห็นบันทึกของทุกคนอยู่แล้ว)
 *   kind=documents&scope=school  → เรื่องจากหนังสือของโรงเรียนนั้น
 *   kind=documents&scope=office  → เรื่องจากหนังสือฝั่งสำนักงานเขต
 *   kind=documents&scope=all     → เรื่องจากหนังสือทั้งหมด (ใช้ในฟอร์มลงทะเบียนรับหนังสือ
 *                                  เพราะหนังสือที่ต้องลงทะเบียนส่วนใหญ่เป็นของโรงเรียน)
 */
router.get('/doc-subjects', auth.requireAuth, async (req, res) => {
  const kind = req.query.kind === 'memo' ? 'memo' : 'documents';
  const scope = req.query.scope === 'school' ? 'school' : req.query.scope === 'all' ? 'all' : 'office';
  const LIMIT = 300;
  let rows = [];
  let kwScope = null;
  if (kind === 'memo') {
    rows = await db.prepare(`SELECT title AS v FROM memos
      WHERE TRIM(COALESCE(title, '')) <> ''
      GROUP BY title ORDER BY MAX(id) DESC LIMIT 30`).all();
  } else if (scope === 'all') {
    rows = await db.prepare(`SELECT d.title AS v FROM documents d
      WHERE TRIM(COALESCE(d.title, '')) <> '' AND COALESCE(d.is_secret, 0) = 0
      GROUP BY d.title ORDER BY MAX(d.id) DESC LIMIT 30`).all();
  } else if (scope === 'school' && req.user.user_group === 'school') {
    const sc = await schoolDocScope(req.user);
    kwScope = docKeywords.scopeOf(req.user, 'school', schoolCodeOf(req.user));
    rows = await db.prepare(`SELECT d.title AS v FROM documents d
      WHERE TRIM(COALESCE(d.title, '')) <> '' AND COALESCE(d.is_secret, 0) = 0 AND (${sc.clause})
      GROUP BY d.title ORDER BY MAX(d.id) DESC LIMIT 30`).all(...sc.params);
  } else {
    kwScope = 'office';
    rows = await db.prepare(`SELECT d.title AS v FROM documents d
      LEFT JOIN users u ON u.id = d.created_by
      WHERE TRIM(COALESCE(d.title, '')) <> '' AND COALESCE(d.is_secret, 0) = 0
        AND COALESCE(u.user_group, 'office') <> 'school'
      GROUP BY d.title ORDER BY MAX(d.id) DESC LIMIT 30`).all();
  }
  /*
   * เพิ่มคีย์เวิร์ดที่เคยใช้ (doc_keywords) — ผู้ใช้สั่ง 15 ธ.ค. 2569
   *   ให้คำที่เคยพิมพ์ยังแนะนำอยู่ "ตลอด" แม้หนังสือถูกแทนที่ด้วยรายการใหม่หรือถูกลบ
   *   เรียงตามเวลาที่ใช้ล่าสุด · ไม่เก็บ/ไม่คืนค่าจากหนังสือลับ
   */
  const extra = kind === 'memo' ? [] : await docKeywords.list('title', { scope: kwScope });
  res.json({ subjects: await docKeywords.mergeWithDocuments('title', rows, extra, LIMIT) });
});

/**
 * GET /doc-badges — จำนวน "แจ้งเตือน" แยกตามแท็บของเมนูหนังสือราชการ (ผู้ใช้สั่ง 8 ธ.ค. 2569)
 *
 * คืนตัวเลขต่อแท็บ ให้หน้าเว็บแสดงวงกลมแดงบนแท็บนั้น ๆ (แบบเดียวกับหน้า #/leave)
 *   incoming        หนังสือรับที่ยังไม่อ่าน (ผลรวมของ 2 แท็บย่อย)
 *   incoming_school หนังสือรับจากสถานศึกษา ที่ยังไม่อ่าน
 *   incoming_office หนังสือรับภายในเขต ที่ยังไม่อ่าน
 *   outgoing        หนังสือส่งของฉันที่ถูกส่งกลับมาให้แก้ไข
 *   incoming_reg    หนังสือจากโรงเรียนที่ยังไม่ลงทะเบียนรับ (เฉพาะสารบัญเขต/admin)
 *   outgoing_reg / order / honor   ไม่มีรายการค้าง (คืน 0)
 *   certificate     หนังสือรับรองที่ยังไม่เสร็จ (admin/เจ้าหน้าที่หนังสือรับรอง)
 */
/**
 * ฝ่าย "ปลายทาง" ของผู้ใช้สำหรับ document_hides: 'office' หรือ 'school:<รหัสโรงเรียน>'
 *   ใช้ active school เดียวกับ /my-incoming (current_school ก่อน แล้วค่อย schoolCodeOf)
 */
function docRecipientParty(user) {
  const isSchool = String((user && user.user_group) || '') === 'school';
  if (!isSchool) return 'office';
  let code = String((user && user.current_school) || '').trim().split(' ')[0];
  if (!/^\d{7,8}$/.test(code)) code = schoolCodeOf(user);
  return 'school:' + (code || '');
}

router.get('/doc-badges', auth.requireAuth, async (req, res) => {
  const uid = Number(req.user.id);
  const isSchool = req.user.user_group === 'school';
  const isAdmin = req.user.role === 'admin';
  const docParty = docRecipientParty(req.user);
  const zero = {
    incoming: 0, incoming_school: 0, incoming_office: 0,
    outgoing: 0, incoming_reg: 0, outgoing_reg: 0, order: 0, certificate: 0, honor: 0,
  };

  let out = { ...zero };

  // ① หนังสือรับที่ยังไม่อ่าน — นับเฉพาะแถวผู้รับของผู้ใช้เอง (ไม่นับของกลุ่ม/ของคนอื่น)
  const unread = await db.prepare(`SELECT
        SUM(CASE WHEN d.sender_type IN ('school','school_to_school') OR COALESCE(u.user_group,'office') = 'school' THEN 1 ELSE 0 END) AS school_c,
        SUM(CASE WHEN NOT (d.sender_type IN ('school','school_to_school') OR COALESCE(u.user_group,'office') = 'school') THEN 1 ELSE 0 END) AS office_c,
        COUNT(*) AS total_c
      FROM document_recipients dr
      JOIN documents d ON d.id = dr.document_id
      LEFT JOIN users u ON u.id = d.created_by
     WHERE dr.user_id = ? AND COALESCE(dr.is_read, 0) = 0
       AND d.doc_type NOT IN ('honor','order','certificate')
       /*
        * หนังสือที่ "ฉันเป็นคนส่ง" ถือว่าอ่านแล้ว (ตรงกับ CASE is_read ของ /my-incoming)
        *   ไม่งั้นป้ายจะนับเพิ่มทั้งที่ในลิสต์แสดง "อ่านแล้ว" (ผู้ใช้แจ้ง 9 ธ.ค. 2569: ป้าย 2 แต่เห็น 1)
        */
       AND NOT (d.sender_type = 'office' AND d.created_by = ?)
       /* ซ่อนหนังสือที่ปลายทางฝ่ายนี้ลบออกจากกล่องรับแล้ว (document_hides) — ผู้ใช้สั่ง 17 ธ.ค. 2569 */
       AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = ?)`).get(uid, uid, docParty);
  const schoolC = Number(unread && unread.school_c) || 0;
  const officeC = Number(unread && unread.office_c) || 0;
  out.incoming_school = schoolC;
  out.incoming_office = isSchool ? 0 : officeC;
  // incoming = จำนวนแถวผู้รับที่ยังไม่อ่านทั้งหมด (ตรงกับ documentsUnread ของหน้าแรกเสมอ)
  out.incoming = Number(unread && unread.total_c) || 0;

  // ② หนังสือส่งที่ถูกส่งกลับมาให้แก้ไข (ของฉัน) — ไม่นับที่ต้นทางลบออกจากรายการแล้ว
  const ret = await db.prepare("SELECT COUNT(*) c FROM documents d WHERE d.created_by = ? AND d.status = 'returned'"
    + " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'sender')").get(uid);
  out.outgoing = Number(ret && ret.c) || 0;

  // ③ ทะเบียนหนังสือรับ: หนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน **และอยู่ในกล่องรับของฉัน**
  //    (เฉพาะสารบัญเขต/admin) — ผู้ใช้สั่ง 9 ธ.ค. 2569: เดิมนับทุกฉบับในระบบ
  //    ทำให้ขึ้นเตือนใบที่ตัวเองมองไม่เห็น/ลงทะเบียนไม่ได้
  if (!isSchool && (isAdmin || await isOfficeDocStaff(req.user))) {
    const reg = await db.prepare(`SELECT COUNT(*) c FROM documents d
       WHERE d.sender_type = 'school' AND d.doc_type = 'outgoing' AND COALESCE(d.is_registered, 0) = 0
         AND EXISTS (SELECT 1 FROM document_recipients r WHERE r.document_id = d.id AND r.user_id = ?)
         AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = ?)`).get(uid, docParty);
    out.incoming_reg = Number(reg && reg.c) || 0;
  }

  // ④ หนังสือรับรองที่ยังไม่เสร็จ (admin/เจ้าหน้าที่หนังสือรับรอง)
  if (isAdmin || await isCertStaffUser(uid)) {
    const cert = await db.prepare(`SELECT COUNT(*) c FROM documents
       WHERE doc_type = 'certificate' AND COALESCE(cert_status, '') <> 'เสร็จแล้ว'`).get();
    out.certificate = Number(cert && cert.c) || 0;
  }

  res.json(out);
});

/**
 * GET /doc-suggest — คำที่เคยพิมพ์ในช่องของฟอร์มลงทะเบียนรับหนังสือ (ผู้ใช้สั่ง 8 ธ.ค. 2569)
 *   kind=from     → "หนังสือจาก" ที่เคยกรอก (documents.from_org)
 *   kind=filename → ชื่อไฟล์แนบที่เคยตั้ง (documents.file_names · แยกด้วยจุลภาค)
 *
 * คืน { items: [...] } ใหม่ → เก่า · ไม่ซ้ำ · ไม่เกิน 50 รายการ
 */
router.get('/doc-suggest', auth.requireAuth, async (req, res) => {
  const kind = String(req.query.kind || 'from').trim();
  const LIMIT = 300;

  if (kind === 'filename') {
    /*
     * ดึงล่าสุดก่อน แล้วค่อยแยกชื่อ
     *
     * ⚠️ ผู้ใช้แจ้ง 8 ธ.ค. 2569: รายการแนะนำติดเครื่องหมาย `"` `[` `]` มาแสดงด้วย
     *   เพราะ `documents.file_names` เก็บเป็น JSON array (`["ก.pdf","ข.pdf"]`)
     *   → ต้องแปลง JSON ก่อน แล้วตัดอักขระ `" [ ] ' \` ออก ให้เหลือแต่ชื่อไฟล์จริง
     */
    const rows = await db.prepare(`SELECT file_names FROM documents
      WHERE TRIM(COALESCE(file_names, '')) <> '' AND COALESCE(is_secret, 0) = 0
      ORDER BY id DESC LIMIT 300`).all();
    const clean = (s) => String(s == null ? '' : s)
      .replace(/[\[\]"'\\]/g, '')
      .trim();
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const raw = String(r.file_names || '').trim();
      let parts = [];
      if (raw.startsWith('[') || raw.startsWith('{')) {
        try {
          const arr = JSON.parse(raw);
          parts = Array.isArray(arr) ? arr : [arr];
        } catch (e) {
          parts = raw.split(',');
        }
      } else {
        parts = raw.split(',');
      }
      for (const part of parts) {
        const v = clean(part);
        // ต้องมีตัวอักษรหรือตัวเลขจริง (กันค่าเหลือแต่เครื่องหมาย)
        if (!v || !/[0-9A-Za-zก-๙]/.test(v) || seen.has(v)) continue;
        seen.add(v);
        out.push(v);
        if (out.length >= LIMIT) break;
      }
      if (out.length >= LIMIT) break;
    }
    return res.json({ items: out });
  }

  /*
   * kind = from | to | note | title → คำที่เคยพิมพ์ในช่องนั้น (ผู้ใช้สั่ง 15 ธ.ค. 2569)
   *   รวมค่าจากหนังสือเดิม + คีย์เวิร์ดถาวรใน doc_keywords (ใหม่ → เก่า · ไม่ซ้ำ)
   *   ไม่คืนค่าจากหนังสือลับ (is_secret = 1)
   */
  const FIELD_BY_KIND = { from: 'from_org', to: 'to_org', note: 'note', title: 'title' };
  const field = FIELD_BY_KIND[kind] || 'from_org';
  const rows = await db.prepare(`SELECT ${field} AS v FROM documents
    WHERE COALESCE(is_secret, 0) = 0 AND TRIM(COALESCE(${field}, '')) <> ''
    GROUP BY ${field} ORDER BY MAX(id) DESC LIMIT ${LIMIT}`).all();
  const extra = await docKeywords.list(field, { limit: LIMIT });
  res.json({ items: await docKeywords.mergeWithDocuments(field, rows, extra, LIMIT) });
});

router.get('/document-years', auth.requireAuth, async (req, res) => {  const rows = await db.prepare("SELECT DISTINCT SUBSTRING(date, 1, 4) AS y FROM documents WHERE date IS NOT NULL AND date != ''").all();
  const years = rows.map(r => Number(r.y) + 543);
  const cur = getCurrentYearBE();
  if (!years.includes(cur)) years.push(cur);
  years.sort((a, b) => b - a); // ใหม่ → เก่า
  // ปีปัจจุบันขึ้นแรกเสมอ (ตามสเปก — เมื่อขึ้น 1 ม.ค. ปีใหม่จะกลายเป็นตัวเลือกแรกเอง)
  const idx = years.indexOf(cur);
  if (idx > 0) { years.splice(idx, 1); years.unshift(cur); }
  res.json({ years, current: cur });
});

/** เลขที่หนังสือรับรองถัดไป — รันอัตโนมัติ ที่ 1/{ปี พ.ศ. ปัจจุบัน} เริ่ม 1 ใหม่ทุกปี */
async function nextCertificateDocNo() {
  const yearBE = simdate.todayISO().slice(0, 4) - 0 + 543;
  const rows = await db.prepare("SELECT doc_no AS no FROM documents WHERE doc_type = 'certificate' AND doc_no LIKE ?").all('%/' + yearBE);
  let max = 0;
  for (const r of rows) {
    const m = String(r.no).match(/([0-9]+)\s*\/\s*[0-9]{4}$/);
    if (m) { const v = parseInt(m[1], 10); if (!isNaN(v) && v > max) max = v; }
  }
  return 'ที่ ' + (max + 1) + '/' + yearBE;
}

/** เลขที่คำสั่งถัดไป — รันอัตโนมัติ 1/{ปี พ.ศ. ปัจจุบัน} เริ่ม 1 ใหม่ทุกปี (ไม่มีคำนำหน้า) */
async function nextOrderDocNo() {
  const yearBE = simdate.todayISO().slice(0, 4) - 0 + 543;
  const rows = await db.prepare("SELECT doc_no AS no FROM documents WHERE doc_type = 'order' AND doc_no LIKE ?").all('%/' + yearBE);
  let max = 0;
  for (const r of rows) {
    const m = String(r.no).match(/([0-9]+)\s*\/\s*[0-9]{4}$/);
    if (m) { const v = parseInt(m[1], 10); if (!isNaN(v) && v > max) max = v; }
  }
  return (max + 1) + '/' + yearBE;
}

/** ปี พ.ศ. ปัจจุบัน (ใช้รันเลขเกียรติบัตร — เมื่อเปลี่ยนปีเริ่มนับ 1 ใหม่) */
async function nextHonorDocNo() {
  const yearBE = simdate.todayISO().slice(0, 4) - 0 + 543;
  const rows = await db.prepare("SELECT doc_no AS no FROM documents WHERE doc_type = 'honor' AND doc_no LIKE ?").all('%/' + yearBE);
  let max = 0;
  for (const r of rows) {
    const m = String(r.no).match(/([0-9]+)\s*\/\s*[0-9]{4}$/);
    if (m) { const v = parseInt(m[1], 10); if (!isNaN(v) && v > max) max = v; }
  }
  return 'เลขที่ ' + (max + 1) + '/' + yearBE;
}

/**
 * จัดรูปแบบ "เลขที่ผู้ใช้พิมพ์" ให้เป็น `<prefix><เลข>/<ปี พ.ศ. ปัจจุบัน>`
 *   รองรับสิ่งที่ผู้ใช้พิมพ์มา: "12", "12/2569", "เลขที่ 12/2569", "ที่ 12 / 2569"
 *   คืน '' ถ้าไม่มีตัวเลขเลย (ให้ผู้เรียกไปรันอัตโนมัติแทน)
 */
function normalizeYearDocNo(raw, prefix) {
  const yearBE = simdate.todayISO().slice(0, 4) - 0 + 543;
  const num = (String(raw || '').match(/([0-9]+)/) || [])[1] || '';
  if (!num) return '';
  return String(prefix || '') + num + '/' + yearBE;
}

// ---------- โหมดจำลองวันที่ (ทดสอบการเปลี่ยนปี พ.ศ.) ----------
// เปิด: PUT /api/sim-date { "date": "2027-01-01" } • ปิด/กลับเวลาจริง: PUT /api/sim-date { "date": null }
// เป็นการจำลองเฉพาะ "นาฬิกาของระบบ" ไม่แก้ไขข้อมูลจริงใด ๆ และปิดแล้วทุกอย่างกลับปกติทันที
// GET ให้ผู้ใช้ทุกคนที่ล็อกอินอ่านได้ (frontend ต้องรู้วันจำลองเพื่อ patch ปฏิทิน/ฟอร์มของ user สถานศึกษาด้วย) — ส่วนเปิด/ปิด (PUT) เฉพาะ admin
router.get('/sim-date', auth.requireAuth, (req, res) => {
  res.json({ sim_today: simdate.simulating(), real_today: simdate.realTodayISO() });
});

router.put('/sim-date', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const val = b.date == null ? '' : String(b.date).trim();
  if (val && !/^\d{4}-\d{2}-\d{2}$/.test(val)) return res.status(400).json({ error: 'รูปแบบวันที่ไม่ถูกต้อง (ต้องเป็น ค.ศ. YYYY-MM-DD เช่น 2027-01-01)' });
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('sim_today', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(val);
  const applied = await simdate.reload();
  res.json({ ok: true, sim_today: applied || null, message: applied ? ('เปิดโหมดจำลอง: ระบบถือว่าวันนี้คือ ' + applied) : 'ปิดโหมดจำลอง — กลับสู่เวลาจริงแล้ว' });
});

// ---------- สถานศึกษาปลายทางของหนังสือ (ถาวร ไม่ผูกกับบัญชีผู้ใช้) ----------

/**
 * แปลงค่า recipient_schools ที่ส่งมาจากฟอร์ม → รหัสโรงเรียน (ไม่ซ้ำ)
 *
 * รับได้ทั้ง array ของรหัส, array ของ JSON string, และ string เดียว
 * (ฟอร์มเดิมส่ง JSON.stringify ต่อหนึ่งค่า และบางสาขาส่งซ้ำหลายค่า)
 */
function parseRecipientSchoolCodes(raw) {
  const out = [];
  const push = (v) => {
    const code = String(v == null ? '' : v).split(' ')[0].trim();
    if (/^\d{7,8}$/.test(code) && out.indexOf(code) === -1) out.push(code);
  };
  const list = Array.isArray(raw) ? raw : [raw];
  for (const item of list) {
    if (item == null) continue;
    let parsed = null;
    try { parsed = JSON.parse(item); } catch (e) { parsed = null; }
    if (Array.isArray(parsed)) parsed.forEach(push);
    else String(item).split(',').forEach(push);
  }
  return out;
}

/**
 * บันทึก "โรงเรียนปลายทาง" ลงตารางถาวร (document_school_targets)
 *
 * ⚠️ ห้ามพึ่ง document_recipients อย่างเดียว — แถวนั้นผูกกับผู้ใช้ (ON DELETE CASCADE)
 *    ลบเจ้าหน้าที่สารบัญออก = หลักฐานว่าโรงเรียนไหนได้รับหนังสือหายทั้งหมด
 *    แล้วสารบัญคนใหม่จะไม่เห็นหนังสือเก่า (เจอจริง 25 ต.ค. 2569)
 */
async function recordSchoolTargets(docId, codes) {
  if (!docId || !codes || !codes.length) return;
  const ins = db.prepare(
    'INSERT IGNORE INTO document_school_targets (document_id, school_code) VALUES (?,?)'
  );
  for (const code of codes) {
    try { await ins.run(docId, code); } catch (e) { /* ไม่กระทบการบันทึกหนังสือ */ }
  }
}

/* ───────────── กันเลขที่หนังสือส่ง (ทะเบียนหนังสือส่งของ สพป.) ซ้ำ ─────────────
 * ปัญหาที่พบ (28 ธ.ค. 2569): ฟอร์มดึงเลข "ถัดไป" ครั้งเดียวตอนเปิด แล้วไม่จองเลข
 *   → ถ้าเปิดฟอร์มค้างไว้จนมีคนอื่นบันทึกเลขเดียวกันไปก่อน พอบันทึกทีหลังจะได้เลขซ้ำ
 *   และเดิมเซิร์ฟเวอร์INSERT ตรง ๆ ไม่ตรวจซ้ำ (ตาราง documents ไม่มี UNIQUE บน doc_no)
 *
 * แก้ที่ต้นเหตุ:
 *   ① ตรวจเลขซ้ำก่อน INSERT/UPDATE ของทะเบียนหนังสือส่งฝั่ง สพป. (school_code ว่าง)
 *      ในปีเดียวกับวันที่ของหนังสือ — ซ้ำ → 409 พร้อมเลขถัดไปที่ว่าง (next)
 *   ② ล็อกคิวสั้น ๆ ครอบ "ตรวจ + บันทึก" กันคำขอพร้อมกันสองคนผ่านการตรวจไปพร้อมกัน
 *      (single process ของ pm2 → คิวในหน่วยความจำเพียงพอ; ไม่แตะแถวเก่าที่ซ้ำอยู่แล้ว
 *       เพื่อให้แก้ไขแถวเดิมได้ตามปกติ)
 */
const OFFICE_OUTGOING_DOC_NO_RE = /^ที่\s*ศธ\s*04110\s*\/\s*(ว?)\s*([0-9]+)$/;

function outgoingDocNoKey(docNo) {
  const raw = String(docNo || '').trim();
  if (!raw) return '';
  const m = raw.match(OFFICE_OUTGOING_DOC_NO_RE);
  // "ที่ ศธ 04110/ว123" กับ "ที่ ศธ 04110/123" ใช้ชุดเลขรันเดียวกัน → ถือเป็นเลขเดียวกัน
  if (m) return 'office:' + String(parseInt(m[2], 10));
  return 'raw:' + raw.replace(/\s+/g, ' ');
}

let outgoingDocNoQueue = Promise.resolve();
function withOutgoingDocNoLock(task) {
  const run = outgoingDocNoQueue.then(task, task);
  outgoingDocNoQueue = run.then(() => {}, () => {});
  return run;
}

async function officeOutgoingRowsOfYear(dateISO) {
  const year = String(dateISO || simdate.todayISO()).slice(0, 4);
  return db.prepare(
    "SELECT id, doc_no, date, created_at FROM documents"
    + " WHERE doc_type = 'outgoing' AND sender_type = 'registered'"
    + " AND (school_code IS NULL OR school_code = '')"
    + " AND doc_no IS NOT NULL AND doc_no != ''"
    + " AND SUBSTRING(COALESCE(NULLIF(date, ''), created_at), 1, 4) = ?"
  ).all(year);
}

/**
 * คืนข้อมูลเลขที่ซ้ำ (และเลขถัดไปที่ว่าง) หรือ null ถ้าไม่ซ้ำ
 *   excludeId = แถวที่กำลังแก้ไข (ไม่ถือว่าซ้ำกับตัวเอง)
 *   เลขถัดไปคำนวณจากทุกแถวรวมแถวที่แก้ไข → ได้เลขที่ว่างจริงหลังเปลี่ยนเลข (ไม่ใช่เลขเดิมของตัวเอง)
 */
async function findOfficeOutgoingDocNoConflict(docNo, dateISO, excludeId) {
  const key = outgoingDocNoKey(docNo);
  if (!key) return null;
  const rows = await officeOutgoingRowsOfYear(dateISO);
  const ex = Number(excludeId) || 0;
  const hit = rows.find((r) => Number(r.id) !== ex && outgoingDocNoKey(r.doc_no) === key);
  if (!hit) return null;
  let max = 0;
  const used = new Set();
  for (const r of rows) {
    const m = String(r.doc_no || '').trim().match(OFFICE_OUTGOING_DOC_NO_RE);
    if (m) {
      const n = parseInt(m[2], 10);
      used.add(n);
      if (n > max) max = n;
    }
  }
  let next = max + 1;
  while (used.has(next)) next += 1;
  return {
    docNo: String(docNo || '').trim(),
    conflictId: Number(hit.id) || 0,
    year: String(dateISO || simdate.todayISO()).slice(0, 4),
    next: String(next),
  };
}

function sendOfficeOutgoingDocNoConflict(res, c) {
  return res.status(409).json({
    error: 'เลขที่หนังสือ "' + c.docNo + '" ถูกใช้ไปแล้วในทะเบียนหนังสือส่งปี ' + c.year
      + ' — เลขถัดไปที่ว่างคือ ' + c.next + ' กรุณาตรวจสอบแล้วบันทึกอีกครั้ง',
    code: 'OUTGOING_DOC_NO_DUPLICATE',
    conflictId: c.conflictId,
    next: c.next,
  });
}

router.post('/documents', auth.requireAuth, uploadDocDynamic.array('files', 7), uploadErrorHandler, async (req, res) => {
  const b = req.body || {};
  if (!DOC_TYPES.includes(b.doc_type)) return res.status(400).json({ error: 'กรุณาเลือกประเภทหนังสือ' });
  if (b.doc_type === 'certificate' && req.user.role !== 'admin' && !await isCertStaffUser(req.user.id)) return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่หนังสือรับรองเท่านั้นที่ลงทะเบียนได้' });
  if (!b.title || !String(b.title).trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่องของหนังสือ' });
  // Handle multiple files
  let file = null;
  if (req.files && req.files.length > 0) {
    var fPrefix = getSchoolPrefix(req);
    if (req.files.length === 1) {
      file = fPrefix + 'documents/' + req.files[0].filename;
    } else {
      file = JSON.stringify(req.files.map(function(f) { return fPrefix + 'documents/' + f.filename; }));
    }
  } else if (req.file) {
    file = getSchoolPrefix(req) + 'documents/' + req.file.filename;
  }
  /*
   * เลขหนังสือรับ (reg_no) ของหนังสือจากโรงเรียน (ผู้ใช้สั่ง 17 ธ.ค. 2569)
   *   โรงเรียน ▲ ส่งหนังสือไป สพป. แพร่ เขต 2 → ต้องยังไม่มีเลขหนังสือรับ
   *   (คอลัมน์ "เลขหนังสือรับ" ในรายการ ▼ หนังสือรับ แสดง "-" จนกว่าเจ้าหน้าที่สารบัญเขต
   *    จะกด "▼ ลงทะเบียนรับหนังสือ" แล้วบันทึก → ตอนนั้นค่อยออกเลขจากทะเบียนหนังสือรับล่าสุด + 1)
   *   ใช้ reg_no ที่ client ส่งมาเฉพาะเมื่อเป็นการบันทึกในฐานะลงทะเบียนรับแล้ว (is_registered=1)
   */
  var autoRegNo = (b.reg_no || '').trim();
  var senderTypeVal = (b.sender_type || 'office').trim();
  /*
   * โรงเรียนส่งหนังสือถึง "กลุ่มงาน" ใน สพป. → ไม่ลงทะเบียนรับ (ผู้ใช้สั่ง 4 ธ.ค. 2569)
   *   เพราะไม่ผ่านเจ้าหน้าที่สารบัญเขต → ใบนี้ไม่ต้องมีเลขหนังสือรับ/ไม่เข้าแท็บทะเบียนหนังสือรับ
   */
  var _toOrgVal = String(b.to_org || '').trim();
  var toOfficeGroup = senderTypeVal === 'school' && _toOrgVal.startsWith('กลุ่ม:');
  /*
   * คำสั่ง/เกียรติบัตร: ผู้ใช้พิมพ์เลขเองได้ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   ส่งมา → ใช้ค่าที่ส่งมา (จัดรูปแบบ "<เลข>/<ปี พ.ศ.>" ให้เสมอ)
   *   ไม่ส่ง/ว่าง → รันอัตโนมัติเหมือนเดิม · หนังสือรับรองยังรันอัตโนมัติเท่านั้น
   */
  const givenDocNo = String(b.doc_no || '').trim();
  if (b.doc_type === 'honor') {
    b.doc_no = normalizeYearDocNo(givenDocNo, 'เลขที่ ') || await nextHonorDocNo();
  } else if (b.doc_type === 'order') {
    b.doc_no = normalizeYearDocNo(givenDocNo, '') || await nextOrderDocNo();
  }
  // หนังสือรับรอง: ระบบรันเลขอัตโนมัติ ที่ 1/{ปี พ.ศ.} เริ่ม 1 ใหม่ทุกปี — ไม่ใช้ค่าจาก client
  if (b.doc_type === 'certificate') b.doc_no = await nextCertificateDocNo();
  // ⚠ ตรวจผู้รับก่อนบันทึก: ถ้าระบบหาผู้รับจากช่อง "ถึง" ไม่ได้เลย → บังคับให้ผู้ส่งแก้ชื่อก่อน (กันหนังสือหล่นหายเงียบ)
  // ข้ามกรณีที่ไม่ได้ตั้งใจส่งถึงใคร: sender_type 'registered' (ลงทะเบียนเลขหนังสือส่ง), หนังสือรับรอง/คำสั่ง/เกียรติบัตร (ไม่มีช่องถึง),
  // และการส่งหลายโรงเรียนที่มี recipient_schools (โรงเรียนที่ยังไม่มีบุคลากรจะข้ามไปเฉพาะโรงเรียนนั้น ไม่บล็อกทั้งฉบับ)
  {
    const _toOrg = (b.to_org || '').trim();
    const _senderType = (b.sender_type || 'office').trim();
    const _skipGuard = _senderType === 'registered' || !_toOrg || b.recipient_schools || _senderType === 'school' || (_senderType === 'school_to_school' && !_toOrg);
    if (!_skipGuard) {
      if (_senderType === 'office') {
        if (!_toOrg.startsWith('ทุกคน') && !_toOrg.startsWith('กลุ่ม:')) {
          // ส่งถึงชื่อเจาะจง (คั่นด้วยจุลภาค) — ตรวจทีละชื่อ ถ้ามีชื่อใดไม่เจอในระบบเลย ให้แก้ก่อนบันทึก
          const names = _toOrg.split(',').map(n => n.trim()).filter(Boolean);
          if (!names.length) return res.status(400).json({ error: 'ไม่พบผู้รับจากช่อง "ถึง": "' + _toOrg + '" — กรุณาพิมพ์ชื่อ-นามสกุลผู้รับให้ตรงกับบุคลากรในระบบ หรือเลือกส่งแบบ "ทุกคน"/"กลุ่ม:" ก่อนบันทึก' });
          const missing = [];
          for (const name of names) {
            let u = await db.prepare(`SELECT id FROM users WHERE (title || ' ' || full_name) = ? OR full_name = ?`).get(name, name);
            if (!u) u = await db.prepare(`SELECT id FROM users WHERE ? LIKE (title || ' ' || full_name) || ' %' OR ? LIKE full_name || ' %' ORDER BY id LIMIT 1`).get(name, name);
            if (!u) missing.push(name);
          }
          if (missing.length) return res.status(400).json({ error: 'ไม่พบผู้รับจากช่อง "ถึง": ' + missing.join(', ') + ' — กรุณาตรวจสอบและแก้ไขชื่อผู้รับให้ตรงกับบุคลากรในระบบก่อนบันทึก (พิมพ์ชื่อ-นามสกุลให้ตรง หรือเลือกส่งแบบ "ทุกคน"/"กลุ่ม:")' });
        }
        // ทุกคน/กลุ่ม: เช็คล่วงหน้าไม่ได้ว่าจะมีสมาชิกกี่คน — ถ้าไม่ได้ผู้รับเลยจะเตือนหลังบันทึก (ด้านล่าง)
      } else if (_senderType === 'school_to_school') {
        // ส่งถึงโรงเรียนเดียว (client เก่า) — ต้องระบุรหัสโรงเรียนนำหน้าในช่อง "ถึง"
        const targetSchoolCode = _toOrg.split(' ')[0];
        if (!targetSchoolCode) return res.status(400).json({ error: 'กรุณาระบุสถานศึกษาปลายทางในช่อง "ถึง" (รูปแบบ: รหัสโรงเรียน ชื่อโรงเรียน) ก่อนส่งหนังสือ' });
        let tClerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'school' AND school_code = ?").all(targetSchoolCode)).map(r => r.user_id);
        if (!tClerks.length) tClerks = (await db.prepare("SELECT id FROM users WHERE user_group = 'school' AND school_code = ? AND status = 'active'").all(targetSchoolCode)).map(r => r.id);
        if (!tClerks.length) return res.status(400).json({ error: 'ไม่พบผู้รับที่สถานศึกษาปลายทาง (รหัส ' + targetSchoolCode + ') — โรงเรียนนี้ยังไม่มีสารบัญสถานศึกษาหรือบุคลากรในระบบ กรุณาตรวจสอบก่อนส่งหนังสือ' });
      }
    }
  }
  // ⚠️ ใช้ schoolCodeOf() ไม่ใช่ req.user.school_code ตรง ๆ — บัญชีสถานศึกษาที่ school_code
  //    ว่าง (บั๊ก regex เดิม) จะทำให้หนังสือทุกฉบับถูกบันทึกโดยไม่มีรหัสโรงเรียน
  //    → ทะเบียนหนังสือส่งของโรงเรียนหายทั้งกระดานเมื่อเปลี่ยนเจ้าหน้าที่สารบัญ
  const docSchoolCode = schoolCodeOf(req.user);
  const isRegisteredVal = Number(b.is_registered) ? 1 : 0;
  /*
   * ใบส่งต่อภายใน (หน้าต่าง "ส่งไปรณีย์ภายในเขต") — ผู้ใช้สั่ง 3 ธ.ค. 2569
   *   server รับธงจาก client (is_dispatch) เพื่อไม่ให้ไปโผล่ใน "หนังสือรับ" ของเจ้าหน้าที่ สพป.
   */
  const isDispatchVal = Number(b.is_dispatch) ? 1 : 0;
  /*
   * หนังสือลับ (ผู้ใช้สั่ง 28 ธ.ค. 2569):
   *   · ปกติ (ไม่ติ๊ก "ไม่ใส่รหัส") → ต้องมีรหัสอย่างน้อย 4 ตัวอักษร เก็บเฉพาะ hash (bcrypt)
   *   · ติ๊ก "ไม่ใส่รหัส" (secret_no_code=1) → is_secret=1 แต่ secret_code_hash = NULL
   *     (ยังคงสถานะลับ แต่ผู้รับเปิดอ่านได้ทันทีโดยไม่ต้องใช้รหัส)
   */
  const isSecretVal = Number(b.is_secret) ? 1 : 0;
  const secretNoCode = b.secret_no_code === true || b.secret_no_code === 1 || b.secret_no_code === '1' || b.secret_no_code === 'true';
  const secretCode = String(b.secret_code || '').trim();
  if (isSecretVal && !secretNoCode && secretCode.length < SECRET_MIN_LEN) {
    return res.status(400).json({ error: 'รหัสเปิดหนังสือต้องมีอย่างน้อย ' + SECRET_MIN_LEN + ' ตัวอักษร' });
  }
  const secretHash = isSecretVal && !secretNoCode ? await auth.hashPassword(secretCode) : null;
  /*
   * กันเลขที่หนังสือส่งของ สพป. ซ้ำ (ผู้ใช้สั่ง 28 ธ.ค. 2569):
   *   ตรวจ + INSERT อยู่ในคิวเดียวกัน → ถ้าเลขถูกใช้ไปแล้วตอบ 409 พร้อมเลขถัดไปที่ว่าง
   *   (ไม่บันทึกแถวใหม่ · ไฟล์แนบที่เพิ่งอัปโหลดถูกลบออกจากดิสก์)
   */
  const isOfficeRegisteredOutgoing = b.doc_type === 'outgoing' && senderTypeVal === 'registered'
    && !String(docSchoolCode || '').trim();
  const insertOutcome = await withOutgoingDocNoLock(async () => {
    if (isOfficeRegisteredOutgoing) {
      const conflict = await findOfficeOutgoingDocNoConflict(
        (b.doc_no || '').trim(), b.date || simdate.todayISO(), 0
      );
      if (conflict) return { conflict };
    }
    const info = await db.prepare(`INSERT INTO documents (doc_type, doc_no, reg_no, title, from_org, to_org, date, letter_date, category, file, file_names, note, created_by, body_text, priority, workgroup, sender_type, school_code, person_name, person_school, honor_signer, honor_template, honor_saved_file, is_registered, requester, cert_position, officer, owner_group, order_registrar, is_secret, secret_code_hash, is_dispatch)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(b.doc_type, (b.doc_no || '').trim(), autoRegNo, String(b.title).trim(),
    (b.from_org || '').trim(), (b.to_org || '').trim(), (b.date || simdate.todayISO()), (b.letter_date || '').trim(),
    (b.category || '').trim(), file, (b.file_names || '').trim(), (b.note || '').trim(), req.user.id,
    (b.body_text || '').trim(), (b.priority || 'normal').trim(), (b.workgroup || '').trim(), (b.sender_type || 'office').trim(), docSchoolCode,
    (b.person_name || '').trim(), (b.person_school || '').trim(), (b.honor_signer || '').trim(), (b.honor_template || '').trim(), (b.honor_saved_file || '').trim(), isRegisteredVal,
    (b.requester || '').trim(), (b.cert_position || '').trim(), (b.officer || '').trim(), (b.owner_group || '').trim(), (b.order_registrar || '').trim(),
    isSecretVal, secretHash, isDispatchVal);
    return { info };
  });
  if (insertOutcome.conflict) {
    if (file) deleteUploadedFile(file);
    return sendOfficeOutgoingDocNoConflict(res, insertOutcome.conflict);
  }
  const info = insertOutcome.info;
  const docId = info.lastInsertRowid;
  // Add recipients based on to_org
  const toOrg = (b.to_org || '').trim();
  const senderType = (b.sender_type || 'office').trim();
  if (senderType === 'office' && toOrg) {
    const insertRecip = db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?, ?)');    if (toOrg.startsWith('ทุกคน')) {
      // ส่งถึงเจ้าหน้าที่ฝั่งสำนักงานทุกคน
      const officeStaff = await db.prepare("SELECT id FROM users WHERE user_group != 'school' AND status = 'active'").all();
      for (const s of officeStaff) { await insertRecip.run(docId, s.id) };
    } else if (toOrg.startsWith('กลุ่ม:')) {
      // ส่งถึงเจ้าหน้าที่ในกลุ่มที่เลือก
      const groups = toOrg.replace('กลุ่ม:', '').split(',').map(g => g.trim()).filter(Boolean);
      if (groups.length) {
        const placeholders = groups.map(() => '?').join(',');
        const staff = await db.prepare(`SELECT id FROM users WHERE user_group != 'school' AND status = 'active' AND workplace IN (${placeholders})`).all(...groups);
        for (const s of staff) { await insertRecip.run(docId, s.id) };
      }
    } else {
      // Send to specific staff (comma-separated names)
      const names = toOrg.split(',').map(n => n.trim()).filter(Boolean);
      for (const name of names) {
      let user = await db.prepare(`SELECT id FROM users WHERE (title || ' ' || full_name) = ? OR full_name = ?`).get(name, name);
      if (!user) {
        // ชื่อผู้รับอาจพิมพ์ต่อท้ายด้วยข้อมูลอื่น (เช่น กลุ่มงาน) — ลองจับกรณีชื่อจริงเป็นคำนำหน้าของข้อความ กันผู้รับหายเงียบ
        user = await db.prepare(`SELECT id FROM users WHERE ? LIKE (title || ' ' || full_name) || ' %' OR ? LIKE full_name || ' %' ORDER BY id LIMIT 1`).get(name, name);
      }
      if (user) await insertRecip.run(docId, user.id);
    };
    }
  } else if (senderType === 'school') {
    /*
     * โรงเรียนส่งหนังสือมา สพป.
     *   · ปกติ → ผู้รับ = เจ้าหน้าที่สารบัญเขต (ถ้ายังไม่ได้ตั้ง ให้ admin รับชั่วคราว กันหนังสือหาย)
     *   · ส่งถึง "กลุ่ม:…" (ผู้ใช้สั่ง 4 ธ.ค. 2569) → บุคลากรในกลุ่มงานนั้นโดยตรง
     *     ไม่ผ่านเจ้าหน้าที่สารบัญเขต และไม่ลงทะเบียนรับ (reg_no/is_registered ว่าง)
     */
    const insertRecip = db.prepare('INSERT IGNORE INTO document_recipients (document_id, user_id) VALUES (?, ?)');
    if (toOfficeGroup) {
      const groupNames = _toOrgVal.replace('กลุ่ม:', '').split(',').map(g => g.trim()).filter(Boolean);
      if (groupNames.length) {
        const ph = groupNames.map(() => '?').join(',');
        const staff = await db.prepare(
          `SELECT id FROM users WHERE COALESCE(user_group, 'office') <> 'school' AND status = 'active' AND workplace IN (${ph})`
        ).all(...groupNames);
        for (const s of staff) { await insertRecip.run(docId, s.id) };
      }
    } else {
      let clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'office'").all()).map(r => r.user_id);
      if (!clerks.length && req.user.role === 'admin') clerks = [req.user.id];
      for (const s of clerks) { await insertRecip.run(docId, s) };
    }
  } else if (senderType === 'school_to_school' && !b.recipient_schools) {
    // School sending to another school (โรงเรียนเดียว จาก client เก่า) — สารบัญสถานศึกษาของโรงเรียนปลายทางรับ
    const insertRecip2 = db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school) VALUES (?, ?, ?)');
    const targetSchoolCode = (toOrg || '').split(' ')[0];
    if (targetSchoolCode) {
      let clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'school' AND school_code = ?").all(targetSchoolCode)).map(r => r.user_id);
      if (!clerks.length) {
        // โรงเรียนปลายทางยังไม่มีสารบัญ — fallback ให้บุคลากรของโรงเรียนนั้นรับไว้ก่อน (กันหนังสือหาย)
        clerks = (await db.prepare("SELECT id FROM users WHERE user_group = 'school' AND school_code = ? AND status = 'active'").all(targetSchoolCode)).map(r => r.id);
      }
      var seen2 = new Set();
      for (const s of clerks) { if (!seen2.has(s)) { seen2.add(s); await insertRecip2.run(docId, s, targetSchoolCode); } };
    }
  }
  // school_to_school แบบเลือกหลายโรงเรียน/กลุ่ม/ทุกโรงเรียน → ผู้รับ = สารบัญสถานศึกษาของแต่ละโรงเรียนปลายทาง (dedupe กันแถวซ้ำ)
  if (senderType === 'school_to_school' && b.recipient_schools) {
    try {
      var rawListS = Array.isArray(b.recipient_schools) ? b.recipient_schools : [b.recipient_schools];
      var parsedS = [];
      rawListS.forEach(function(rv) {
        try { var arr = JSON.parse(rv); if (Array.isArray(arr)) parsedS = parsedS.concat(arr); } catch (e) { parsedS.push(rv); }
      });
      var schoolCodesS = [];
      parsedS.forEach(function(c) { var code = String(c).split(' ')[0].trim(); if (code && schoolCodesS.indexOf(code) === -1) schoolCodesS.push(code); });
      var seenUserS = new Set();
      var insRecipS = db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school) VALUES (?, ?, ?)');
      for (const code of schoolCodesS) {
      var clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'school' AND school_code = ?").all(code)).map(function(r) { return r.user_id; });
      if (!clerks.length) {
        // โรงเรียนนี้ยังไม่มีสารบัญ — fallback ให้บุคลากรของโรงเรียนรับไว้ก่อน (กันหนังสือหาย)
        clerks = (await db.prepare("SELECT id FROM users WHERE user_group = 'school' AND school_code = ? AND status = 'active'").all(code)).map(function(r) { return r.id; });
      }
      // หนึ่ง user อาจเป็นสารบัญหลายโรงเรียน — สร้างแถวผู้รับแยกต่อโรงเรียน + เก็บ as_school (โรงเรียนที่รับในฐานะนั้น)
      for (const s of clerks) { if (!seenUserS.has(s + '|' + code)) { seenUserS.add(s + '|' + code); await insRecipS.run(docId, s, code); } };
    };
    } catch (e) { /* ignore parse errors */ }
  }
  // ส่งหนังสือถึงสถานศึกษาเฉพาะเจาะจง → ผู้รับเป็นสารบัญสถานศึกษาของโรงเรียนนั้น (ไม่ใช่ทั้งโรงเรียน)
  if (senderType === 'office' && b.recipient_schools) {
  try {
    var rawList2 = Array.isArray(b.recipient_schools) ? b.recipient_schools : [b.recipient_schools];
    var parsed2 = [];
    rawList2.forEach(function(rv) {
      try { var arr = JSON.parse(rv); if (Array.isArray(arr)) parsed2 = parsed2.concat(arr); } catch (e) { parsed2.push(rv); }
    });
    var schoolCodes2 = [];
    parsed2.forEach(function(c) { var code = String(c).split(' ')[0].trim(); if (code && schoolCodes2.indexOf(code) === -1) schoolCodes2.push(code); });
    var insertSchoolRecip = db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school) VALUES (?, ?, ?)');
    for (const code of schoolCodes2) {
    var clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'school' AND school_code = ?").all(code)).map(function(r) { return r.user_id; });
    if (!clerks.length) {
      // โรงเรียนนี้ยังไม่มีสารบัญ — fallback ให้บุคลากรของโรงเรียนรับไว้ก่อน (กันหนังสือหาย)
      clerks = (await db.prepare("SELECT id FROM users WHERE user_group = 'school' AND school_code = ? AND status = 'active'").all(code)).map(function(r) { return r.id; });
    }
    var seenC = new Set();
    for (const s of clerks) { if (!seenC.has(s)) { seenC.add(s); await insertSchoolRecip.run(docId, s, code); } };
  };
  } catch (e) { /* ignore parse errors */ }
}
  /*
   * บันทึกโรงเรียนปลายทางลงตารางถาวร — ต้องทำ "ก่อน" ตอบกลับ
   * ให้ครอบทุกเส้นทางที่ส่งถึงโรงเรียน: สพป.→โรงเรียน (เลือกเอง/ทุกโรงเรียน/กลุ่ม)
   * และโรงเรียน→โรงเรียน (เดียว/หลายโรงเรียน/กลุ่ม)
   */
  try {
    const targetCodes = new Set();
    if (b.recipient_schools) {
      for (const code of parseRecipientSchoolCodes(b.recipient_schools)) targetCodes.add(code);
    }
    if (senderType === 'office' || senderType === 'school_to_school') {
      // ฟอร์มเก่าที่พิมพ์ "รหัส โรงเรียน" ลงช่องถึงตรง ๆ (ไม่มี recipient_schools)
      for (const code of String(toOrg).match(/\d{7,8}/g) || []) targetCodes.add(code);
    }
    await recordSchoolTargets(docId, [...targetCodes]);
  } catch (e) { /* ไม่กระทบการบันทึกหนังสือ */ }
  /*
   * เก็บคีย์เวิร์ด เรื่อง / หนังสือจาก / ถึง / หมายเหตุ ไว้แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569)
   *   ข้ามหนังสือลับ — กันข้อความลับไปโผล่ในรายการแนะนำของคนอื่น
   */
  if (!isSecretVal) {
    try {
      await docKeywords.record({
        title: String(b.title || '').trim(),
        from_org: String(b.from_org || '').trim(),
        to_org: String(b.to_org || '').trim(),
        note: String(b.note || '').trim(),
      }, docKeywords.scopeOf(req.user, senderType, docSchoolCode));
    } catch (e) { /* ไม่กระทบการบันทึกหนังสือ */ }
  }
  // เตือนหลังบันทึก: กรณีที่ตรวจล่วงหน้าไม่ได้ (ทุกคน/กลุ่ม: ไม่มีสมาชิก) — หนังสือถูกบันทึกแต่ไม่มีผู้รับ
  try {
    const recipCount = (await db.prepare('SELECT COUNT(*) AS c FROM document_recipients WHERE document_id = ?').get(docId)).c;
    /*
     * แจ้งเตือน Telegram: "มีหนังสือส่งมาจาก....เรื่อง....ให้ตรวจสอบในเมนูหนังสือรับ"
     * (ผู้ใช้สั่ง 11 พ.ย. 2569) — ส่งถึงผู้รับทุกคนที่ตั้งค่า Telegram ไว้
     * ⚠️ ไม่ await: การส่งหลายคน (เช่นทุกโรงเรียน) ต้องไม่ทำให้ผู้ใช้รอหน้าบันทึกค้าง
     *    ตัวฟังก์ชันจับ error เองแล้ว (ไม่ทำให้ request ล้ม)
     */
    if (recipCount > 0) telegram.notifyIncomingDocument(docId).catch(() => {});
    if (!recipCount && (senderType === 'office' && toOrg)) {
      return res.json({ ok: true, id: docId, files: parseFileList(file), file_names: (b.file_names || '').trim(), message: 'บันทึกหนังสือแล้ว ⚠ แต่ไม่พบผู้รับจากช่อง "ถึง": "' + toOrg + '" — หนังสืออาจไม่ถึงปลายทาง กรุณาแก้ไขชื่อผู้รับให้ตรงกับบุคลากรในระบบแล้วส่งใหม่' });
    }
  } catch (e) { /* ไม่เป็นผลต่อการบันทึก */ }
  // files = รายการไฟล์แนบจริงหลังบันทึก (หน้าเว็บใช้ส่งต่อเข้า "ส่งไปรษณีย์ภายในเขต")
  res.json({ ok: true, id: docId, files: parseFileList(file), file_names: (b.file_names || '').trim(), message: 'ลงทะเบียนหนังสือเรียบร้อย' });
});

router.put('/documents/:id', auth.requireAuth, uploadDocDynamic.array('files', 7), uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบหนังสือ' });
  if (row.doc_type === 'certificate' && req.user.role !== 'admin' && !await isCertStaffUser(req.user.id)) return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่หนังสือรับรองเท่านั้นที่แก้ไขได้' });
  // สารบัญเขตสามารถลงทะเบียน/แก้ไขหนังสือที่สถานศึกษาหรือบุคคลอื่นส่งมาได้
  // สารบัญสถานศึกษาแก้ไขหนังสือของโรงเรียนตัวเองได้ (แม้ผู้สร้างเป็นบัญชีอื่น — ผู้ใช้สั่ง 11 พ.ย. 2569)
  const isOfficeClerk = !!await db.prepare("SELECT id FROM document_staff WHERE staff_type = 'office' AND user_id = ?").get(req.user.id);
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: แถวใน "ทะเบียนหนังสือรับ" (หนังสือรับ / หนังสือโรงเรียนที่ลงทะเบียนแล้ว)
   *   แก้ไขได้เฉพาะ admin + เจ้าหน้าที่สารบัญเขต (+ สารบัญสถานศึกษาของโรงเรียนนั้น)
   *   เจ้าหน้าที่ สพป. คนอื่นดูได้อย่างเดียว
   */
  const isIncomingRegistry = row.doc_type === 'incoming'
    || (row.doc_type === 'outgoing' && String(row.sender_type || '') === 'school' && Number(row.is_registered) === 1);
  let isSchoolClerkHere = false;
  if (req.user.role !== 'admin') {
    const creator = await db
      .prepare('SELECT user_group, school_code, workplace, current_school FROM users WHERE id = ?')
      .get(row.created_by);
    const rowSchool = docSchoolCode({
      school_code: row.school_code,
      sender_type: row.sender_type,
      is_registered: row.is_registered,
      from_org: row.from_org,
      creator_group: creator ? creator.user_group : '',
      creator_workplace: creator ? creator.workplace : '',
    });
    isSchoolClerkHere = rowSchool ? await isSchoolDocClerk(req.user, rowSchool) : false;
    if (isIncomingRegistry && !isOfficeClerk && !isSchoolClerkHere) {
      return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่แก้ไขหนังสือในทะเบียนหนังสือรับได้' });
    }
    if (row.created_by !== req.user.id && !isOfficeClerk && !isSchoolClerkHere) {
      return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขหนังสือนี้' });
    }
  }
  const b = req.body || {};
  let file = row.file;
  /*
   * ⚠️ ไฟล์เดิมต้องถูกลบ "หลัง" UPDATE สำเร็จเท่านั้น
   *
   *   เดิมลบตรงนี้เลย → ถ้า UPDATE ล้มเหลว (ข้อมูลไม่ผ่าน constraint / คอลัมน์สั้นเกิน /
   *   การเชื่อมต่อฐานขาด) ไฟล์ถูกทิ้งไปแล้ว แต่ฐานข้อมูลยังชี้ชื่อไฟล์เดิม
   *   → ไฟล์แนบหายถาวรทั้งที่ผู้ใช้เห็นข้อความ "บันทึกไม่สำเร็จ"
   *
   *   เก็บค่าไว้ในตัวแปร แล้วไปลบหลัง UPDATE (แบบเดียวกับยานพาหนะ/โรงเรียน)
   */
  let fileToDelete = null;
  /*
   * "ลบไฟล์เดิมที่แนบไว้แล้ว" (ผู้ใช้สั่ง 9 ธ.ค. 2569)
   *   หน้าต่าง ▼ ลงทะเบียนรับหนังสือ ส่ง `remove_files` = JSON array ของ path ที่ผู้ใช้กด ✕
   *   → ต้องตัดออกจากรายการไฟล์ของเอกสาร และลบไฟล์จริงบนดิสก์ "หลัง UPDATE สำเร็จ"
   *   (รูปแบบเดียวกับ fileToDelete — ไม่ลบก่อนบันทึก กันไฟล์หายทั้งที่บันทึกไม่สำเร็จ)
   */
  const parseRemoveList = (v) => {
    if (!v) return [];
    try {
      const a = JSON.parse(v);
      if (Array.isArray(a)) return a.map((x) => String(x || '').trim()).filter(Boolean);
    } catch (e) { /* ไม่ใช่ JSON → แยกด้วยจุลภาค */ }
    return String(v).split(',').map((s) => s.trim()).filter(Boolean);
  };
  const removePaths = parseRemoveList(b.remove_files);
  /*
   * merge_files=1 — ฟอร์ม ✎ แก้ไขหนังสือราชการ (outgoing) ส่งธงนี้มา:
   *   ผู้ใช้จัดการไฟล์เดิมครบแล้ว (เก็บบางไฟล์/ลบผ่าน remove_files) + แนบไฟล์ใหม่ต่อท้าย
   *   → เซิร์ฟเวอร์ต้อง "เก็บไฟล์เดิมที่เหลือไว้" แล้วต่อด้วยไฟล์ใหม่ (ไม่ลบ/ไม่แทนที่ทั้งหมด)
   *   ใช้บล็อกเดียวกับ flow ลงทะเบียนรับ/ปั้มรับ (is_registered=1) ที่คงลำดับไฟล์เดิมและเก็บชื่อตรง index
   *   (ผู้ใช้สั่ง 29 ธ.ค. 2569)
   */
  const mergeKeepOld = b.merge_files === true || b.merge_files === '1' || b.merge_files === 1 || b.merge_files === 'true';
  const removedOldFiles = [];
  if (req.files && req.files.length) {
    var fPrefixUp = getSchoolPrefix(req);
    var newFiles = req.files.map(f => fPrefixUp + 'documents/' + f.filename);
    // Flow ลงทะเบียน/ปั้มรับ (is_registered=1) หรือ edit outgoing ที่ส่ง merge_files=1:
    // เก็บไฟล์เดิมไว้ครบ (ยกเว้นที่สั่ง remove_files) แล้วเพิ่มไฟล์ใหม่ต่อท้าย — ไม่ลบ/ไม่ทับไฟล์เดิม
    if ((Number(b.is_registered) === 1 && row.file) || mergeKeepOld) {
      var allOldFiles = parseFileList(row.file);
      // ไฟล์ที่ผู้ใช้กดลบในหน้าต่างลงทะเบียนรับหนังสือ → ตัดออกจากรายการ (ลบจริงหลัง UPDATE)
      var oldFiles = allOldFiles.filter(function (f) { return !removePaths.includes(f); });
      removedOldFiles.push.apply(removedOldFiles, allOldFiles.filter(function (f) { return removePaths.includes(f); }));
      /*
       * ปั้มรับ "ทับไฟล์เดิม" (ผู้ใช้สั่ง 11 พ.ย. 2569 · ปรับ 3 ธ.ค. 2569)
       *   หน้าเว็บส่ง `stamp_replace` = path ของไฟล์ต้นฉบับที่ถูกปั้ม
       *   → **เขียนทับไฟล์เดิมในที่เดิม** (path/ชื่อไฟล์เดิม) ไม่สร้างไฟล์ใหม่
       *     ชื่อไฟล์ในฐานข้อมูลจึงไม่เปลี่ยน และไม่มีไฟล์ขยะเพิ่ม
       *   ⚠️ เดิมสลับ path เป็นไฟล์ใหม่ (multer ตั้งชื่อใหม่) แล้วลบไฟล์เดิม
       *      → ชื่อไฟล์เปลี่ยนทุกครั้งที่ปั้ม และมีไฟล์เพิ่มชั่วคราว
       */
      var restFiles = newFiles.slice();
      var replacePath = String(b.stamp_replace || '').trim();
      if (replacePath) {
        var replaceIdx = oldFiles.indexOf(replacePath);
        if (replaceIdx >= 0 && restFiles.length) {
          var uploadedPath = restFiles.shift();
          try {
            var uploadRoot = path.join(__dirname, '..', 'public', 'uploads');
            var srcAbs = path.join(uploadRoot, uploadedPath);
            var dstAbs = path.join(uploadRoot, replacePath);
            if (fs.existsSync(srcAbs)) {
              fs.copyFileSync(srcAbs, dstAbs); // เขียนทับเนื้อหาไฟล์เดิม
              fs.unlinkSync(srcAbs);           // ลบไฟล์ชั่วคราวที่ multer สร้าง
            }
          } catch (e) {
            console.error('[documents] เขียนทับไฟล์ที่ปั้มไม่สำเร็จ:', e.message);
          }
          // คง path เดิมไว้ในรายการไฟล์ (ไม่สลับเป็นชื่อใหม่)
        }
      }
      /*
       * ⚠️ ห้ามใช้ unshift ต่อทีละไฟล์
       *    unshift ดันของเดิมไปหน้าเสมอ → ลำดับไฟล์เดิมกลับด้าน
       *    เช่น เดิม [a, b] กลายเป็น [b, a, ใหม่]
       *
       *    เดิมไม่มีผลกระทบเพราะทุกไฟล์แสดงชื่อจาก path ตัวเอง
       *    แต่ documents.file_names ผูกชื่อกับไฟล์ด้วยลำดับ index
       *    ถ้าลำดับเพี้ยน ชื่อจะไปตกกับไฟล์ผิดตัว
       */
      var mergedFiles = oldFiles.concat(restFiles.filter(function(f) { return !oldFiles.includes(f); }));
      // ไฟล์เดียวเก็บเป็น path ธรรมดา (ให้ตรงกับรูปแบบเดิมของคอลัมน์ file) · ไม่เหลือไฟล์ = ว่าง
      file = mergedFiles.length === 0 ? '' : (mergedFiles.length === 1 ? mergedFiles[0] : JSON.stringify(mergedFiles));
    } else {
      file = newFiles.length === 1 ? newFiles[0] : JSON.stringify(newFiles);
      fileToDelete = row.file;
    }
  } else if (req.file) {
    file = getSchoolPrefix(req) + 'documents/' + req.file.filename;
    fileToDelete = row.file;
  } else if (removePaths.length) {
    /*
     * ไม่ได้แนบไฟล์ใหม่ แต่สั่งลบไฟล์เดิม (หน้าต่าง ▼ ลงทะเบียนรับหนังสือ / ✎ แก้ไขหนังสือราชการ)
     *   → ตัดเฉพาะไฟล์ที่ถูกสั่งลบ เก็บไฟล์ที่เหลือไว้ตามเดิม (เรียงลำดับเดิม)
     */
    var allOldNoNew = parseFileList(row.file);
    var keepFiles = allOldNoNew.filter(function (f) { return !removePaths.includes(f); });
    removedOldFiles.push.apply(removedOldFiles, allOldNoNew.filter(function (f) { return removePaths.includes(f); }));
    file = keepFiles.length === 0 ? '' : (keepFiles.length === 1 ? keepFiles[0] : JSON.stringify(keepFiles));
  }
  // ไฟล์เกียรติบัตรที่ถูกแทนที่ก็ต้องลบของเดิม (ไม่ให้ค้างเป็นขยะบนดิสก์)
  const oldHonorFile = row.honor_saved_file || '';
  const newHonorFile = (b.honor_saved_file ?? (row.honor_saved_file || '')).trim();
  /*
   * กันเลขที่หนังสือส่งของ สพป. ซ้ำตอนแก้ไข (ผู้ใช้สั่ง 28 ธ.ค. 2569):
   *   ตรวจเฉพาะเมื่อ "เปลี่ยนเลขที่หนังสือ" หรือ "ย้ายปีของวันที่" — การแก้หัวเรื่อง/รายละเอียด
   *   ของแถวเก่า (รวมแถวที่ซ้ำอยู่ก่อนแล้ว) ต้องทำได้ตามปกติ ไม่ถูกล็อกจนแก้เลขไม่ได้
   *   ตรวจ + UPDATE อยู่ในคิวเดียวกับ POST กันคำขอพร้อมกันบันทึกเลขเดียวกัน
   */
  const upDocType = b.doc_type || row.doc_type;
  const upDocNo = (b.doc_no ?? (row.doc_no || '')).trim();
  const upDate = b.date || row.date || simdate.todayISO();
  const upIsOfficeRegisteredOutgoing = upDocType === 'outgoing'
    && String(row.sender_type || '') === 'registered'
    && !String(row.school_code || '').trim();
  const updateOutcome = await withOutgoingDocNoLock(async () => {
    if (upIsOfficeRegisteredOutgoing) {
      const sameNumberAndYear = outgoingDocNoKey(upDocNo) === outgoingDocNoKey(row.doc_no)
        && String(upDate).slice(0, 4) === String(row.date || '').slice(0, 4);
      if (!sameNumberAndYear) {
        const conflict = await findOfficeOutgoingDocNoConflict(upDocNo, upDate, id);
        if (conflict) return { conflict };
      }
    }
    await db.prepare(`UPDATE documents SET doc_type=?, doc_no=?, title=?, from_org=?, to_org=?, date=?, letter_date=?, category=?, file=?, file_names=?, note=?, body_text=?, priority=?, person_name=?, person_school=?, honor_signer=?, honor_template=?, honor_saved_file=?, reg_no=?, workgroup=?, is_registered=?, requester=?, cert_position=?, officer=?, owner_group=?, order_registrar=? WHERE id=?`)
      .run(b.doc_type || row.doc_type, (b.doc_no ?? (row.doc_no || '')).trim(), String(b.title || row.title).trim(),
        (b.from_org ?? (row.from_org || '')).trim(), (b.to_org ?? (row.to_org || '')).trim(),
        b.date || row.date || simdate.todayISO(), (b.letter_date ?? (row.letter_date || '')).trim(), (b.category ?? (row.category || '')).trim(),
        file, (b.file_names ?? (row.file_names || '')).toString().trim(), (b.note ?? (row.note || '')).trim(),
        (b.body_text ?? (row.body_text || '')).trim(), (b.priority ?? (row.priority || 'normal')).trim(),
        (b.person_name ?? (row.person_name || '')).trim(), (b.person_school ?? (row.person_school || '')).trim(),
        (b.honor_signer ?? (row.honor_signer || '')).trim(), (b.honor_template ?? (row.honor_template || '')).trim(), newHonorFile,
        (b.reg_no ?? row.reg_no ?? '').toString().trim(), (b.workgroup ?? row.workgroup ?? '').toString().trim(),
        (b.is_registered !== undefined ? (Number(b.is_registered) ? 1 : 0) : (row.is_registered ? 1 : 0)),
        (b.requester ?? (row.requester || '')).trim(), (b.cert_position ?? (row.cert_position || '')).trim(), (b.officer ?? (row.officer || '')).trim(), (b.owner_group ?? (row.owner_group || '')).trim(), (b.order_registrar ?? (row.order_registrar || '')).trim(), id);
    return {};
  });
  if (updateOutcome.conflict) {
    // ไฟล์ใหม่ที่เพิ่งอัปโหลดในคำขอนี้ยังไม่ถูกผูกกับแถว → ลบออก (ไฟล์เดิมของแถวไม่ถูกแตะ)
    if (req.files && req.files.length) {
      const upPrefix = getSchoolPrefix(req);
      for (const f of req.files) deleteUploadedFile(upPrefix + 'documents/' + f.filename);
    } else if (req.file) {
      deleteUploadedFile(getSchoolPrefix(req) + 'documents/' + req.file.filename);
    }
    return sendOfficeOutgoingDocNoConflict(res, updateOutcome.conflict);
  }

  /*
   * เก็บคีย์เวิร์ดที่เพิ่งบันทึก (ผู้ใช้สั่ง 15 ธ.ค. 2569) — ข้ามหนังสือลับ
   * (ใช้ค่าหลัง UPDATE เพื่อให้ค่าที่ผู้ใช้แก้ล่าสุดกลายเป็นคำแนะนำ)
   */
  if (!Number(row.is_secret)) {
    try {
      await docKeywords.record({
        title: String(b.title || row.title || '').trim(),
        from_org: String(b.from_org ?? (row.from_org || '')).trim(),
        to_org: String(b.to_org ?? (row.to_org || '')).trim(),
        note: String(b.note ?? (row.note || '')).trim(),
      }, docKeywords.scopeOf(req.user, row.sender_type || b.sender_type, row.school_code || ''));
    } catch (e) { /* ไม่กระทบการบันทึกหนังสือ */ }
  }

  // ลบไฟล์เดิมได้ก็ต่อเมื่อ UPDATE ข้างบนสำเร็จแล้ว (ถ้าถึงบรรทัดนี้ = สำเร็จ)
  if (fileToDelete) deleteUploadedFile(fileToDelete);
  // ไฟล์เดิมที่ผู้ใช้กดลบในหน้าต่างลงทะเบียนรับหนังสือ → ลบออกจากดิสก์หลังบันทึกสำเร็จ
  for (const p of removedOldFiles) deleteUploadedFile(p);
  /*
   * ไฟล์เกียรติบัตร: ลบของเดิมเฉพาะเมื่อ "ถูกแทนที่ด้วยไฟล์ใหม่"
   * ⚠️ ไม่ลบเมื่อค่าถูกส่งมาเป็น '' เพราะหนังสือลับจะถูกปิดข้อมูล (honor_saved_file = '')
   *    ตอนอ่านจาก API — ถ้าลบตาม ไฟล์ของเจ้าของจะหายไปโดยที่ไม่มีใครสั่ง
   *    (ไฟล์ที่ค้างแบบนี้หาได้ด้วย `npm run uploads:find`)
   */
  if (oldHonorFile && newHonorFile && oldHonorFile !== newHonorFile) deleteUploadedFile(oldHonorFile);

  /*
   * โรงเรียนแก้หนังสือที่ถูกส่งกลับมาแล้วส่งอีกครั้ง → ล้างสถานะ "ส่งกลับ"
   *
   * ⚠️ ต้องล้างธง "อ่านแล้ว" ของผู้รับฝั่ง สพป. ด้วย
   *   ไม่งั้น สพป. จะเห็นเป็นหนังสือที่อ่านแล้ว (ไม่มีจุดต่างจากฉบับเก่าที่ส่งกลับไป)
   *   แล้วหนังสือฉบับที่แก้แล้วจะหลุดสายตาจนกว่าจะมีคนกดเปิดดูอีกครั้ง
   */
  const wasReturned = await clearReturnedState(id, req.user.id);

  // row = สถานะจริงหลังบันทึก → ให้หน้าเว็บอัปเดตเฉพาะแถวนี้ ไม่ต้องโหลดทั้งตาราง
  res.json({
    ok: true,
    row: wasReturned
      ? { id, status: 'received', revision_note: '', returned_at: '', returned_by: null }
      : null,
    // files = ไฟล์แนบทั้งหมดหลังบันทึก (ใช้ส่งต่อเข้า "ส่งไปรษณีย์ภายในเขต")
    files: parseFileList(file),
    file_names: (b.file_names ?? (row.file_names || '')).toString().trim(),
    message: wasReturned
      ? 'แก้ไขหนังสือเรียบร้อย — ส่งกลับไปที่ สพป. เรียบร้อย'
      : 'แก้ไขหนังสือเรียบร้อย',
  });
});

// POST /honor-certificate — บันทึกภาพเกียรติบัตรที่ประกอบแล้ว (dataURL) ลง public/uploads/honors/
// คืน path สัมพัทธ์ (honors/xxx.jpg) สำหรับเก็บใน documents.honor_saved_file
router.post('/honor-certificate', auth.requireAuth, (req, res) => {
  try {
    const dataUrl = String(req.body.image || '');
    const m = dataUrl.match(/^data:image\/(png|jpeg);base64,(.+)$/);
    if (!m) return res.status(400).json({ error: 'รูปแบบภาพไม่ถูกต้อง' });
    const HONORS_DIR = path.join(__dirname, '..', 'public', 'uploads', 'honors');
    if (!fs.existsSync(HONORS_DIR)) fs.mkdirSync(HONORS_DIR, { recursive: true });
    const name = 'honor-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.jpg';
    fs.writeFileSync(path.join(HONORS_DIR, name), Buffer.from(m[2], 'base64'));
    res.json({ ok: true, path: 'honors/' + name, url: '/uploads/honors/' + name });
  } catch (e) {
    console.error('[honor-certificate]', e);
    res.status(500).json({ error: 'บันทึกไฟล์เกียรติบัตรไม่สำเร็จ' });
  }
});

router.delete('/documents/:id', auth.requireAuth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'ไม่พบหนังสือ' });
  if (row.doc_type === 'certificate' && req.user.role !== 'admin' && !await isCertStaffUser(req.user.id)) return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่หนังสือรับรองเท่านั้นที่ลบได้' });
  /*
   * สิทธิ์ลบ = admin · เจ้าหน้าที่สารบัญเขต · เจ้าของรายการ
   *          · เจ้าหน้าที่สารบัญสถานศึกษา "ของโรงเรียนที่เป็นเจ้าของหนังสือ"
   *
   * ⚠️ เดิมอนุญาตแค่ admin กับเจ้าของ (created_by) แต่หน้าเว็บโชว์ปุ่ม ✕ ให้
   *    "เจ้าหน้าที่สารบัญเขต" ด้วย (canEditRows ใน DocumentsPage.vue)
   *    → สารบัญเขตกดลบหนังสือที่โรงเรียนส่งมาแล้วได้ 403 "ไม่มีสิทธิ์ลบหนังสือนี้"
   *      รายการค้างในแท็บหนังสือรับลบไม่ได้เลย (เจอจริง: โรงเรียน 54020001, 54020002)
   *
   * 11 พ.ย. 2569: เจ้าหน้าที่สารบัญสถานศึกษาเห็นหนังสือของโรงเรียนย้อนหลังทั้งหมด
   *   แต่ลบไม่ได้เพราะผู้สร้างเป็นบัญชีอื่น (เจ้าหน้าที่คนก่อน/ผอ./บัญชีที่ถูกลบ)
   *   → ให้สารบัญสถานศึกษาลบหนังสือของโรงเรียนตัวเองได้ (เหมือนฝั่งสำนักงานเขต)
   */
  const creator = await db
    .prepare('SELECT user_group, school_code, workplace, current_school FROM users WHERE id = ?')
    .get(row.created_by);
  const rowSchool = docSchoolCode({
    school_code: row.school_code,
    sender_type: row.sender_type,
    is_registered: row.is_registered,
    from_org: row.from_org,
    creator_group: creator ? creator.user_group : '',
    creator_workplace: creator ? creator.workplace : '',
  });
  const isSchoolClerkOfDoc = rowSchool ? await isSchoolDocClerk(req.user, rowSchool) : false;
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: แถวใน "ทะเบียนหนังสือรับ" ลบได้เฉพาะ admin + เจ้าหน้าที่สารบัญเขต
   *   (+ สารบัญสถานศึกษาของโรงเรียนนั้น) — เจ้าหน้าที่ สพป. คนอื่นลบไม่ได้
   */
  const isIncomingRegistry = row.doc_type === 'incoming'
    || (row.doc_type === 'outgoing' && String(row.sender_type || '') === 'school' && Number(row.is_registered) === 1);
  if (req.user.role !== 'admin') {
    const isOfficeClerk = await isOfficeDocStaff(req.user);
    if (isIncomingRegistry && !isOfficeClerk && !isSchoolClerkOfDoc) {
      return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่ลบหนังสือในทะเบียนหนังสือรับได้' });
    }
    if (!isOfficeClerk && row.created_by !== req.user.id && !isSchoolClerkOfDoc) {
      return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบหนังสือนี้' });
    }
  }
  /*
   * ลบ "เฉพาะฝั่งของตัวเอง" (ผู้ใช้สั่ง 17 ธ.ค. 2569)
   *   frontend ส่ง ?side=sender (ต้นทาง/หนังสือส่ง) หรือ ?side=recipient (ปลายทาง/หนังสือรับ)
   *   · ต้นทางลบ → ซ่อนจากรายการฝั่งต้นทาง/หนังสือส่ง (ผู้รับยังเห็นหนังสือเดิมครบ)
   *   · ปลายทางลบ → ซ่อนจากกล่องรับ/ทะเบียนฝั่งผู้รับ (ต้นทางยังเห็นหนังสือเดิมครบ)
   *   ไม่ลบแถว documents/ไฟล์/ผู้รับ → อีกฝ่ายไม่ได้รับผลกระทบ
   */
  const side = String((req.query && req.query.side) || (req.body && req.body.side) || '').trim();
  if (side === 'sender' || side === 'recipient') {
    const party = side === 'recipient' ? docRecipientParty(req.user) : '';
    await db.prepare('INSERT IGNORE INTO document_hides (document_id, side, party, created_by) VALUES (?,?,?,?)')
      .run(row.id, side, party, req.user.id);
    return res.json({ ok: true, message: 'ลบหนังสือเรียบร้อย' });
  }
  if (row.file) deleteUploadedFile(row.file);
  if (row.honor_saved_file) deleteUploadedFile(row.honor_saved_file); // ลบไฟล์เกียรติบัตรที่บันทึกไว้ด้วย
  await cleanup.purgeDocumentChildren(row.id); // ลบผู้รับ + สถานะการอ่านที่ผูกกับหนังสือนี้ (ไม่ทิ้งค่าค้างใน DB)
  await db.prepare('DELETE FROM documents WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true, message: 'ลบหนังสือเรียบร้อย' });
});

// ตรวจสอบว่า user ปัจจุบันเป็นเจ้าหน้าที่สารบัญหรือไม่
router.get('/document-staff/me', auth.requireAuth, async (req, res) => {
  const userId = req.user.id;
  const isOffice = await db.prepare('SELECT id FROM document_staff WHERE staff_type = ? AND user_id = ?').get('office', userId);
  const schoolRow = await db.prepare('SELECT school_code FROM document_staff WHERE staff_type = ? AND user_id = ? AND school_code = ?').get('school', userId, schoolCodeOf(req.user));
  res.json({
    isOfficeDocStaff: !!isOffice,
    schoolCode: schoolRow ? schoolRow.school_code : null
  });
});

/*
 * เลขหนังสือของสถานศึกษา — เก็บตาม "โรงเรียน" (school_doc_prefix)
 *
 * ⚠️ เดิมเก็บใน document_staff.doc_prefix ซึ่งเป็นแถวของ "บัญชีผู้ใช้"
 *    พอลบเจ้าหน้าที่สารบัญออกจากระบบ เลขที่ตั้งไว้หายไปด้วย
 *    แล้วคนใหม่ที่รับช่วงต่อต้องตั้งเลขใหม่ทั้งที่โรงเรียนเดิม
 *    (เจอจริง 25 ต.ค. 2569 — โรงเรียน 54020071)
 *
 *    ตั้งแต่ตอนนี้ค่าอยู่กับโรงเรียน → เปลี่ยนคนกี่ครั้งก็ยังเป็นเลขเดิม
 *    ยังเขียนสำเนาลง document_staff.doc_prefix ด้วย เพื่อให้โค้ด/รายงานเดิมอ่านได้
 */
router.get('/document-staff/school-prefix', auth.requireAuth, async (req, res) => {
  const myCode = schoolCodeOf(req.user);
  if (!myCode) return res.json({ doc_prefix: '', school_code: '' });
  /*
   * ผู้ใช้สั่ง 26 พ.ย. 2569: "เลขหนังสือสถานศึกษา" ต้องเป็นค่าเดียวกันทั้งโรงเรียน
   *   → ผู้ใช้ทุกคนของสถานศึกษานี้อ่านค่าได้ (เดิมอ่านได้เฉพาะเจ้าหน้าที่สารบัญ
   *     ทำให้คนอื่นลงทะเบียนหนังสือส่งแล้วได้เลขคนละชุด)
   *   · การ "กำหนด/แก้ไข" เลขยังเป็นสิทธิ์ของเจ้าหน้าที่สารบัญเท่านั้น (PUT ด้านล่าง)
   */
  let row = await db.prepare('SELECT doc_prefix FROM school_doc_prefix WHERE school_code = ?').get(myCode);
  if (!row) {
    // ค่าเดิมเคยอยู่กับบัญชีผู้ใช้ — ย้ายมาเก็บตามโรงเรียนเมื่อเปิดใช้ครั้งแรก
    const legacy = await db
      .prepare(
        "SELECT doc_prefix FROM document_staff WHERE staff_type = 'school' AND school_code = ? AND doc_prefix IS NOT NULL AND doc_prefix <> '' ORDER BY id DESC LIMIT 1"
      )
      .get(myCode);
    if (legacy && legacy.doc_prefix) {
      await db
        .prepare('INSERT IGNORE INTO school_doc_prefix (school_code, doc_prefix) VALUES (?, ?)')
        .run(myCode, legacy.doc_prefix);
      row = { doc_prefix: legacy.doc_prefix };
    }
  }
  res.json({ doc_prefix: row ? row.doc_prefix || '' : '', school_code: myCode });
});

router.put('/document-staff/school-prefix', auth.requireAuth, async (req, res) => {
  const userId = req.user.id;
  const myCode = schoolCodeOf(req.user);
  const { doc_prefix } = req.body || {};
  if (!myCode) return res.status(400).json({ error: 'ไม่พบสถานศึกษาของผู้ใช้' });
  const row = await db
    .prepare('SELECT id FROM document_staff WHERE staff_type = ? AND user_id = ? AND school_code = ?')
    .get('school', userId, myCode);
  if (!row) return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขเลขหนังสือของสถานศึกษานี้' });
  const val = String(doc_prefix || '');
  await db
    .prepare(
      'INSERT INTO school_doc_prefix (school_code, doc_prefix) VALUES (?, ?) ON DUPLICATE KEY UPDATE doc_prefix = VALUES(doc_prefix)'
    )
    .run(myCode, val);
  // สำเนาไว้ที่แถวเจ้าหน้าที่ (คอลัมน์เดิม) — ไม่ใช่แหล่งข้อมูลหลักแล้ว
  await db
    .prepare("UPDATE document_staff SET doc_prefix = ? WHERE staff_type = 'school' AND school_code = ?")
    .run(val, myCode);
  res.json({ message: 'บันทึกเลขหนังสือเรียบร้อย', doc_prefix: val, school_code: myCode });
});

// ---------- เจ้าหน้าที่หนังสือราชการ (admin only) ----------

// ดึงรายชื่อเจ้าหน้าที่หนังสือราชการทั้งหมด
router.get('/document-staff', auth.requireAdmin, async (req, res) => {
  // ⚠️ SELECT ต้องมีครบ: position, workplace, staff_no (ฝั่ง สพป.)
  //    และ school_code (ฝั่งสถานศึกษา) ไม่งั้น sortStaff เรียงไม่ได้
  const officeStaff = await db.prepare(`
    SELECT ds.id, ds.user_id, u.full_name, u.first_name, u.last_name, u.title,
           u.position, u.workplace, u.staff_no, u.user_group, u.school_code, u.current_school
    FROM document_staff ds
    JOIN users u ON u.id = ds.user_id
    WHERE ds.staff_type = 'office'
  `).all();
  const schoolStaff = await db.prepare(`
    SELECT ds.id, ds.user_id, ds.school_code, u.full_name, u.first_name, u.last_name,
           u.title, u.position, u.workplace, u.staff_no, u.user_group, u.current_school,
           s.name AS school_name
    FROM document_staff ds
    JOIN users u ON u.id = ds.user_id
    LEFT JOIN schools s ON s.code = ds.school_code
    WHERE ds.staff_type = 'school'
  `).all();
  res.json({
    officeStaff: staffSort.sortStaff(officeStaff, 'office'),
    schoolStaff: staffSort.sortStaff(schoolStaff, 'school'),
  });
});

// เพิ่มเจ้าหน้าที่ สพป. (หลายคนพร้อมกัน)
router.post('/document-staff/office', auth.requireAdmin, async (req, res) => {
  const ids = req.body.userIds || [];
  if (!ids.length) return res.status(400).json({ error: 'กรุณาเลือกเจ้าหน้าที่' });
  const ins = db.prepare('INSERT IGNORE INTO document_staff (staff_type, user_id) VALUES (?, ?)');
  // สารบัญคนใหม่ต้องเห็นหนังสือที่สถานศึกษาส่งมาทั้งหมดที่เคยมี (sync ผู้รับย้อนหลัง)
  // ⚠️ document_recipients ไม่มี UNIQUE(document_id,user_id) → INSERT IGNORE กันซ้ำไม่ได้
  const syncRecip = db.prepare(`
    INSERT INTO document_recipients (document_id, user_id)
    SELECT d.id, ? FROM documents d
    WHERE d.sender_type = 'school'
      AND NOT EXISTS (SELECT 1 FROM document_recipients dr WHERE dr.document_id = d.id AND dr.user_id = ?)
  `);
  let added = 0;
  for (const uid of ids) { const r = await ins.run('office', Number(uid)); if (r.changes) { added++; await syncRecip.run(Number(uid), Number(uid)); } };
  res.json({ ok: true, message: 'เพิ่มเจ้าหน้าที่เรียบร้อย (' + added + ' คน)' });
});

// ลบเจ้าหน้าที่ สพป.
router.delete('/document-staff/office/:id', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare('SELECT user_id FROM document_staff WHERE id = ? AND staff_type = ?').get(Number(req.params.id), 'office');
  await db.prepare('DELETE FROM document_staff WHERE id = ? AND staff_type = ?').run(Number(req.params.id), 'office');
  // ถ้า user นี้ไม่ได้เป็นสารบัญเขตแล้ว ถอดออกจากผู้รับหนังสือที่สถานศึกษาส่งมา (ตัวหนังสือยังเก็บในทะเบียนครบ)
  if (row) {
    const still = await db.prepare('SELECT id FROM document_staff WHERE staff_type = ? AND user_id = ?').get('office', row.user_id);
    if (!still) await db.prepare("DELETE FROM document_recipients WHERE user_id = ? AND document_id IN (SELECT id FROM documents WHERE sender_type = 'school')").run(row.user_id);
  }
  res.json({ ok: true, message: 'ลบเจ้าหน้าที่เรียบร้อย' });
});

/*
 * บันทึกเจ้าหน้าที่สารบัญสถานศึกษา (replace ทั้งหมดของโรงเรียนนั้น)
 *
 * ⚠️ กุญแจสำคัญ: "หนังสือของโรงเรียน" ต้องผูกกับโรงเรียน ไม่ใช่บัญชีผู้ใช้
 *   document_recipients ผูกกับ users (ON DELETE CASCADE) → ลบคนเก่าออก แถวผู้รับหายหมด
 *   ถ้า sync ย้อนหลังใช้แค่ to_org/ผู้รับเดิม สารบัญคนใหม่จะไม่เห็นหนังสือเก่า
 *   (เจอจริง 25 ต.ค. 2569: โรงเรียน 54020071 เปลี่ยนตัวสารบัญ แล้วหนังสือรับหายทั้งกอง)
 *
 *   จึง sync จาก document_school_targets (ตารางถาวรที่บันทึกตอนส่งหนังสือ) เป็นหลัก
 *   และคงเส้นทางเดิม (to_org / ผู้รับที่ยังเหลือ) ไว้เป็น fallback สำหรับหนังสือเก่า
 *
 * ⚠️ document_recipients ไม่มี UNIQUE(document_id, user_id)
 *   INSERT IGNORE จึงกันแถวซ้ำไม่ได้ → ต้องเช็ค NOT EXISTS เอง
 *   ไม่งั้นกดบันทึกซ้ำ = หนังสือโผล่ซ้ำในรายการรับ
 */
router.post('/document-staff/school', auth.requireAdmin, async (req, res) => {
  const school_code = String((req.body || {}).school_code || '').trim();
  if (!school_code) return res.status(400).json({ error: 'กรุณาเลือกสถานศึกษา' });
  const ids = (req.body.userIds || []).map(Number).filter((n) => !!n);
  const before = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'school' AND school_code = ?").all(school_code)).map(r => r.user_id);
  await db.prepare('DELETE FROM document_staff WHERE staff_type = ? AND school_code = ?').run('school', school_code);
  const ins = db.prepare('INSERT INTO document_staff (staff_type, user_id, school_code) VALUES (?, ?, ?)');
  for (const uid of ids) { await ins.run('school', uid, school_code) };

  /*
   * 0) แถวผู้รับเก่าที่ยังไม่มี as_school (ก่อนมีคอลัมน์นี้) → รับมาเป็นของโรงเรียนนี้
   *    ทำก่อน insert เพื่อไม่ให้เกิดแถวซ้ำ และเพื่อให้ "อ่านแล้ว" แยกกันได้จริง
   */
  const adoptLegacy = db.prepare(`
    UPDATE document_recipients dr
    JOIN documents d ON d.id = dr.document_id
    SET dr.as_school = ?
    WHERE dr.user_id = ?
      AND (dr.as_school IS NULL OR dr.as_school = '')
      AND (
        EXISTS (SELECT 1 FROM document_school_targets t
                 WHERE t.document_id = d.id AND t.school_code = ?)
        OR d.to_org LIKE ?
      )
  `);

  // 1) หนังสือที่ "ส่งถึงโรงเรียนนี้" ตามตารางถาวร — ครอบทั้ง สพป.→โรงเรียน และ โรงเรียน→โรงเรียน
  /*
   * ⚠️ ต้องเทียบ as_school ด้วย (เดิมเทียบแค่ document_id + user_id)
   *   ผู้ใช้สั่ง 11 พ.ย. 2569: สารบัญคนเดียวดูแลหลายโรงเรียน (54020001 + 54020002)
   *   เดิมกำหนดโรงเรียนที่ 2 แล้วระบบเห็นว่ามีแถวผู้รับอยู่แล้ว (ของโรงเรียนแรก)
   *   → ไม่สร้างแถวของโรงเรียนที่ 2 → สถานะ "อ่านแล้ว" ของ 2 โรงเรียนปนกัน
   */
  const syncFromTargets = db.prepare(`
    INSERT INTO document_recipients (document_id, user_id, as_school)
    SELECT t.document_id, ?, t.school_code
    FROM document_school_targets t
    WHERE t.school_code = ?
      AND NOT EXISTS (
        SELECT 1 FROM document_recipients dr
        WHERE dr.document_id = t.document_id AND dr.user_id = ? AND dr.as_school = ?
      )
  `);
  // 2) หนังสือเก่าก่อนมีตารางถาวร — ใช้ to_org หรือผู้รับที่ยังเหลือเป็นหลักฐาน
  const syncLegacy = db.prepare(`
    INSERT INTO document_recipients (document_id, user_id, as_school)
    SELECT d.id, ?, ?
    FROM documents d
    WHERE d.sender_type IN ('office', 'school_to_school')
      AND (d.to_org LIKE ? OR EXISTS (
        SELECT 1 FROM document_recipients dr JOIN users u ON u.id = dr.user_id
        WHERE dr.document_id = d.id AND u.user_group = 'school'
          AND (u.school_code = ? OR u.workplace LIKE ?)
      ))
      AND NOT EXISTS (
        SELECT 1 FROM document_recipients dr2
        WHERE dr2.document_id = d.id AND dr2.user_id = ? AND dr2.as_school = ?
      )
  `);
  for (const uid of ids) {
    await adoptLegacy.run(school_code, uid, school_code, school_code + '%');
    await syncFromTargets.run(uid, school_code, uid, school_code);
    await syncLegacy.run(uid, school_code, school_code + '%', school_code, school_code + '%', uid, school_code);
  }

  // 3) ผู้ที่ถูกปลดออกจากสารบัญของโรงเรียนนี้ → ถอดสิทธิ์รับ "เฉพาะหนังสือของโรงเรียนนี้"
  //    (ถ้ายังดูแลโรงเรียนอื่นอยู่ แถวของโรงเรียนนั้นมี as_school ต่างกัน จึงไม่ถูกแตะ)
  const delOld = db.prepare(`
    DELETE FROM document_recipients
    WHERE user_id = ?
      AND (
        as_school = ?
        OR (
          (as_school IS NULL OR as_school = '')
          AND (
            document_id IN (SELECT document_id FROM document_school_targets WHERE school_code = ?)
            OR document_id IN (
              SELECT id FROM documents
              WHERE sender_type IN ('office', 'school_to_school') AND to_org LIKE ?
            )
          )
        )
      )
  `);
  for (const oldUid of before) {
    // เดิมเป็น `return` → ออกจาก handler ก่อน res.json() ทำให้ค้าง และข้ามการถอดผู้รับคนที่เหลือ
    if (ids.indexOf(Number(oldUid)) >= 0) continue;
    await delOld.run(Number(oldUid), school_code, school_code, school_code + '%');
  }
  res.json({ ok: true, message: 'บันทึกเจ้าหน้าที่สถานศึกษาเรียบร้อย (' + ids.length + ' คน)' });
});

// บันทึกการอ่านหนังสือ
router.post('/document-reads/:docId', auth.requireAuth, async (req, res) => {
  const docId = Number(req.params.docId);
  const userId = req.user.id;
  await db.prepare('INSERT IGNORE INTO document_reads (doc_id, user_id) VALUES (?, ?)').run(docId, userId);
  res.json({ ok: true });
});

// ดึงสถานะการอ่านหนังสือ
router.get('/document-reads/:docId', auth.requireAuth, async (req, res) => {
  const docId = Number(req.params.docId);
  const reads = await db.prepare(`
    SELECT dr.user_id, dr.read_at, u.full_name, u.title
    FROM document_reads dr JOIN users u ON u.id = dr.user_id
    WHERE dr.doc_id = ?
  `).all(docId);
  res.json({ reads });
});

// ---------- เมนู 10: บริหารงบประมาณ ----------
router.get('/budgets', auth.requireAuth, async (req, res) => {
  const budgets = await db.prepare('SELECT * FROM budgets ORDER BY sort, id').all();
  const summary = await Promise.all(budgets.map(async (b) => {
    const used = (await db.prepare("SELECT COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END),0) - COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END),0) AS used FROM budget_transactions WHERE budget_id = ?").get(b.id)).used;
    return { ...b, used: Number(used), remaining: Number(b.plan) - Number(used) };
  }));
  const totalPlan = summary.reduce((s, b) => s + Number(b.plan), 0);
  const totalUsed = summary.reduce((s, b) => s + b.used, 0);
  res.json({ budgets: summary, totalPlan, totalUsed, totalRemaining: totalPlan - totalUsed });
});

router.post('/budgets', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.category || !String(b.category).trim()) return res.status(400).json({ error: 'กรุณากรอกรายการงบประมาณ' });
  const info = await db.prepare('INSERT INTO budgets (year, category, plan, note, sort) VALUES (?,?,?,?,?)')
    .run(Number(b.year) || simdate.todayISO().slice(0, 4) - 0 + 543, String(b.category).trim(), Number(b.plan) || 0,
      (b.note || '').trim(), Number(b.sort) || 0);
  res.json({ ok: true, id: info.lastInsertRowid, message: 'เพิ่มรายการงบประมาณเรียบร้อย' });
});

router.put('/budgets/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!await db.prepare('SELECT id FROM budgets WHERE id = ?').get(id)) return res.status(404).json({ error: 'ไม่พบรายการ' });
  const b = req.body || {};
  await db.prepare('UPDATE budgets SET year=?, category=?, plan=?, note=?, sort=? WHERE id=?')
    .run(Number(b.year) || simdate.todayISO().slice(0, 4) - 0 + 543, String(b.category || '').trim(), Number(b.plan) || 0,
      (b.note || '').trim(), Number(b.sort) || 0, id);
  res.json({ ok: true, message: 'แก้ไขรายการงบประมาณเรียบร้อย' });
});

router.delete('/budgets/:id', auth.requireAdmin, async (req, res) => {
  await db.prepare('DELETE FROM budget_transactions WHERE budget_id = ?').run(Number(req.params.id));
  await db.prepare('DELETE FROM budgets WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true, message: 'ลบรายการงบประมาณเรียบร้อย' });
});
router.get('/budgets/:id/transactions', auth.requireAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM budget_transactions WHERE budget_id = ? ORDER BY date DESC, id DESC')
    .all(Number(req.params.id));
  res.json({ transactions: rows });
});

router.post('/budgets/:id/transactions', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.description || !String(b.description).trim()) return res.status(400).json({ error: 'กรุณากรอกรายละเอียดรายการ' });
  if (isNaN(Number(b.amount)) || Number(b.amount) <= 0) return res.status(400).json({ error: 'กรุณาระบุจำนวนเงินที่ถูกต้อง' });
  const info = await db.prepare('INSERT INTO budget_transactions (budget_id, date, description, amount, type) VALUES (?,?,?,?,?)')
    .run(Number(req.params.id), b.date || simdate.todayISO(), String(b.description).trim(),
      Number(b.amount), b.type === 'income' ? 'income' : 'expense');
  res.json({ ok: true, id: info.lastInsertRowid, message: 'บันทึกรายการเรียบร้อย' });
});

router.delete('/budgets/:id/transactions/:tid', auth.requireAdmin, async (req, res) => {
  await db.prepare('DELETE FROM budget_transactions WHERE id = ?').run(Number(req.params.tid));
  res.json({ ok: true, message: 'ลบรายการเรียบร้อย' });
});

// ---------- เมนู 11: บริหารงานวิชาการ ----------
router.get('/academic', auth.requireAuth, async (req, res) => {
  const { status } = req.query;
  let sql = 'SELECT * FROM academic_projects WHERE 1=1';
  const args = [];
  if (status) { sql += ' AND status = ?'; args.push(status); }
  sql += ' ORDER BY id DESC';
  res.json({ projects: await db.prepare(sql).all(...args) });
});

router.post('/academic', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'กรุณากรอกชื่อโครงการ/กิจกรรม' });
  const info = await db.prepare(`INSERT INTO academic_projects (name, kind, detail, date_from, date_to, status, responsible, budget, result)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(String(b.name).trim(), b.kind === 'activity' ? 'activity' : 'project',
    (b.detail || '').trim(), (b.date_from || '').trim(), (b.date_to || '').trim(),
    b.status || 'planned', (b.responsible || '').trim(), Number(b.budget) || 0, (b.result || '').trim());
  res.json({ ok: true, id: info.lastInsertRowid, message: 'เพิ่มโครงการ/กิจกรรมเรียบร้อย' });
});

router.put('/academic/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!await db.prepare('SELECT id FROM academic_projects WHERE id = ?').get(id)) return res.status(404).json({ error: 'ไม่พบรายการ' });
  const b = req.body || {};
  await db.prepare(`UPDATE academic_projects SET name=?, kind=?, detail=?, date_from=?, date_to=?, status=?, responsible=?, budget=?, result=? WHERE id=?`)
    .run(String(b.name || '').trim(), b.kind === 'activity' ? 'activity' : 'project',
      (b.detail || '').trim(), (b.date_from || '').trim(), (b.date_to || '').trim(),
      b.status || 'planned', (b.responsible || '').trim(), Number(b.budget) || 0, (b.result || '').trim(), id);
  res.json({ ok: true, message: 'แก้ไขโครงการ/กิจกรรมเรียบร้อย' });
});

router.delete('/academic/:id', auth.requireAdmin, async (req, res) => {
  await db.prepare('DELETE FROM academic_projects WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true, message: 'ลบโครงการ/กิจกรรมเรียบร้อย' });
});// ---------- เมนู 12: เจ้าหน้าที่ในระบบ ----------
router.get('/staff', auth.requireAdmin, async (req, res) => {
  const { status, q, user_group } = req.query;
  let sql = `SELECT id, username, title, full_name, first_name, last_name, nickname, blood_type,
             academic_rank, highest_education, birth_date, citizen_id, staff_no, position, workplace, workplace_secondary, phone, email,
             telegram_token, telegram_chat_id, photo, signature, role, can_approve, status, user_group, created_at, approved_at,
             school_code, current_school
             FROM users WHERE 1=1`;
  const args = [];
  if (status) { sql += ' AND status = ?'; args.push(status); }
  if (user_group) { sql += ' AND user_group = ?'; args.push(user_group); }
  if (q) { sql += ' AND (username LIKE ? OR full_name LIKE ? OR position LIKE ? OR workplace LIKE ? OR citizen_id LIKE ?)'; const p = `%${q}%`; args.push(p, p, p, p, p); }
  // เรียงตามกฎของหน้าเจ้าหน้าที่ (lib/staff-sort.js) ไม่ใช่แค่ staff_no
  //   ฝั่ง สพป.: ผู้บริหารฯ → กลุ่มงานตามลำดับที่กำหนด → หน่วยตรวจสอบภายใน
  //            ภายในกลุ่ม: ผู้อำนวยการ → รองผู้อำนวยการ → ผู้อำนวยการกลุ่ม/หน่วย → ตาม staff_no
  //   ฝั่งสถานศึกษา: รหัสสถานศึกษาน้อย→มาก แล้ว ผอ. → รอง ผอ. → ครู → เจ้าหน้าที่ธุรการ
  //
  // ⚠️ endpoint นี้ถูกใช้ทั้งหน้าเจ้าหน้าที่ และ dialog ตั้งค่าอีก 6 จุด
  //   (ผู้อนุมัติการลา · ผู้อนุมัติไปราชการ · ผู้แก้เวลา · สารบัญเขต · สารบัญสถานศึกษา · หนังสือรับรอง)
  //   ถ้าเรียงไม่ตรง รายการใน dropdown จะไม่ตรงกับที่เห็นในหน้าเจ้าหน้าที่
  //
  // ถ้าไม่ระบุ user_group (dialog ที่ต้องการทั้งสองฝั่งพร้อมกัน)
  //   → เรียงฝั่ง สพป. ก่อน แล้วฝั่งสถานศึกษา เพราะสองฝั่งใช้กฎเรียงต่างกัน
  //     (ฝั่งสถานศึกษาเรียงตามเลขรหัสสถานศึกษา)
  const rows = await db.prepare(sql).all(...args);
  let sorted;
  if (user_group === 'school' || user_group === 'office') {
    sorted = staffSort.sortStaff(rows, user_group);
  } else {
    const office = rows.filter((r) => (r.user_group || 'office') !== 'school');
    const school = rows.filter((r) => r.user_group === 'school');
    sorted = staffSort.sortStaff(office, 'office').concat(staffSort.sortStaff(school, 'school'));
  }
  // auth.publicUser เป็น async → คืน Promise
  // ถ้าใช้ rows.map(auth.publicUser) ตรง ๆ จะได้ Promise[] ซึ่ง JSON.stringify แปลงเป็น {}
  // ทำให้หน้าเว็บเห็นแถวเปล่า (ชื่อ-นามสกุล ตำแหน่ง กลุ่มงาน ว่างหมด)
  // จุดอื่นในไฟล์นี้ใช้ await ถูกต้องแล้ว เช่นบรรทัด 723, 803, 814
  res.json({ staff: await Promise.all(sorted.map(auth.publicUser)) });
});

/**
 * ดาวน์โหลดรายชื่อเจ้าหน้าที่เป็นไฟล์ Excel (.xlsx)
 *
 * รองรับตัวกรองชุดเดียวกับ GET /staff (status / q / user_group)
 * เพื่อให้ไฟล์ที่ได้ตรงกับรายการที่เห็นบนหน้าจออยู่เสมอ
 *
 * คอลัมน์ตามที่ขอ: ที่ · ชื่อ-นามสกุล · ชื่อเล่น · เลขบัตรประชาชน · ตำแหน่ง · วิทยฐานะ
 *              กลุ่มงาน · วุฒิการศึกษาสูงสุด · วัน/เดือน/ปี เกิด · อายุ · เบอร์โทร · อีเมล
 *
 * ⚠️ ดึงเฉพาะคอลัมน์ที่ต้องใช้เท่านั้น (ไม่เอา password_hash / telegram_token)
 * ⚠️ ลำดับแถวใช้ staffSort.sortStaff() ตัวเดียวกับที่หน้าเว็บเรียง
 *    ไม่งั้นคอลัมน์ "ที่" ในไฟล์จะไม่ตรงกับหมายเลขบนจอ
 */
router.get('/staff.xlsx', auth.requireAdmin, async (req, res) => {
  const { status, q, user_group } = req.query;
  let sql = `SELECT id, title, full_name, first_name, last_name, nickname, citizen_id,
             academic_rank, highest_education, birth_date, position, workplace,
             phone, email, staff_no, user_group, school_code, current_school
             FROM users WHERE 1=1`;
  const args = [];
  if (status) { sql += ' AND status = ?'; args.push(status); }
  if (user_group) { sql += ' AND user_group = ?'; args.push(user_group); }
  if (q) { sql += ' AND (username LIKE ? OR full_name LIKE ? OR position LIKE ? OR workplace LIKE ? OR citizen_id LIKE ?)'; const p = `%${q}%`; args.push(p, p, p, p, p); }
  const group = user_group === 'school' ? 'school' : 'office';
  const rows = staffSort.sortStaff(await db.prepare(sql).all(...args), group);

  const HEAD = ['ที่', 'ชื่อ-นามสกุล', 'ชื่อเล่น', 'เลขบัตรประชาชน', 'ตำแหน่ง', 'วิทยฐานะ',
    'กลุ่มงาน', 'วุฒิการศึกษาสูงสุด', 'วัน/เดือน/ปี เกิด', 'อายุ', 'เบอร์โทร', 'อีเมล'];
  const body = rows.map((u) => [
    u._seq,
    staffSort.personName(u),
    u.nickname || '',
    u.citizen_id || '',
    u.position || '',
    u.academic_rank || '',
    u.workplace || '',
    u.highest_education || '',
    staffSort.thaiBirthDate(u.birth_date),
    staffSort.ageFromBirth(u.birth_date),
    u.phone || '',
    u.email || '',
  ]);

  const title = group === 'school' ? 'รายชื่อเจ้าหน้าที่สถานศึกษา' : 'รายชื่อเจ้าหน้าที่ สพป.แพร่ เขต 2';
  const aoa = [
    [title, ...HEAD.slice(1).map(() => '')],
    [`จำนวน ${rows.length} คน`, ...HEAD.slice(1).map(() => '')],
    [],
    HEAD,
    ...body,
  ];

  const XLSX = require('xlsx');
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 5 }, { wch: 26 }, { wch: 16 }, { wch: 18 }, { wch: 30 },
    { wch: 16 }, { wch: 30 }, { wch: 24 }, { wch: 18 }, { wch: 6 }, { wch: 16 }, { wch: 26 }];
  // เลขบัตรประชาชน/เบอร์โทร ต้องคงเป็นข้อความ ไม่ให้ Excel แปลงเป็นตัวเลขหรือ scientific
  const bodyStart = 4;
  for (let r = bodyStart; r < bodyStart + body.length; r += 1) {
    for (const c of [3, 10]) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.t = 's';
    }
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายชื่อเจ้าหน้าที่');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="staff-${group}-${stamp}.xlsx"`);
  res.send(buf);
});

// Route สำหรับดึงรายชื่อเจ้าหน้าที่สพป. (ใช้ได้ทุก user สำหรับส่งไปรษณีย์)
router.get('/office-staff', auth.requireAuth, async (req, res) => {
  // ⚠️ เพิ่ม staff_no เข้ามาให้ sortStaff ใช้เรียงลำดับ
  //    (เดิม SELECT ไม่มี staff_no แต่ ORDER BY ใน SQL กลับอ้างถึงมันอยู่)
  // endpoint นี้ถูกใช้ 5 จุด: ผู้รับหนังสือ · บุคคลปฏิบัติ · ผู้ลงนามเกียรติบัตร
  //                       ผู้ลงทะเบียนทะเบียนคำสั่ง · เจ้าหน้าที่ผู้ปฏิบัติหนังสือรับรอง
  const rows = await db.prepare(`
    SELECT id, title, first_name, last_name, full_name, position, workplace,
           staff_no, user_group, school_code, current_school, status, signature
    FROM users
    WHERE user_group != 'school' AND status = 'active'
  `).all();
  res.json({ staff: staffSort.sortStaff(rows, 'office') });
});

router.get('/staff/:id', auth.requireAdmin, async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  res.json({ user: await auth.publicUser(u) });
});

router.put('/staff/:id/status', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const { status, note } = req.body || {};
  if (!['pending', 'active', 'inactive', 'rejected'].includes(status)) return res.status(400).json({ error: 'สถานะไม่ถูกต้อง' });
  if (u.id === req.user.id && status !== 'active') {
    return res.status(400).json({ error: 'ไม่สามารถระงับหรือลบบัญชีของตนเองได้' });
  }
  const approvedAt = status === 'active' ? auth.now() : null;
  await db.prepare('UPDATE users SET status=?, approved_at=COALESCE(?, approved_at) WHERE id=?').run(status, approvedAt, id);
  if (status !== 'active') await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  res.json({ ok: true, message: `อัปเดตสถานะ${u.full_name} เป็น ${status} เรียบร้อย` });
});

// แก้ไขข้อมูลสมาชิกโดย admin (ทุกฟิลด์ รวมรูปถ่ายและลายเซ็น)
router.put('/staff/:id', auth.requireAdmin, uploadStaff.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'signature', maxCount: 1 },
]), uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const b = req.body || {};
  const firstName = (b.first_name !== undefined ? String(b.first_name).trim() : u.first_name || '');
  const lastName = (b.last_name !== undefined ? String(b.last_name).trim() : u.last_name || '');
  const fullName = (firstName + ' ' + lastName).trim() || u.full_name;
  const newCitizenId = (b.citizen_id !== undefined ? String(b.citizen_id).trim() : u.citizen_id || '');

  // รูปถ่ายและลายเซ็นใหม่ (ตั้งชื่อตามเลขบัตรประชาชน) — ส่งค่า '' เพื่อลบรูปเดิม
  let newPhoto = u.photo, newSignature = u.signature;
  if (b.photo !== undefined && String(b.photo) === '') newPhoto = null;
  if (b.signature !== undefined && String(b.signature) === '') newSignature = null;
  if (req.files && req.files.photo && req.files.photo[0]) {
    newPhoto = renameAsCitizen(req.files.photo[0].filename, newCitizenId, 'photo');
  }
  if (req.files && req.files.signature && req.files.signature[0]) {
    newSignature = renameAsCitizen(req.files.signature[0].filename, newCitizenId, 'signature');
  }

  await db.prepare(`UPDATE users SET
    title=?, full_name=?, first_name=?, last_name=?, nickname=?, blood_type=?, academic_rank=?,
    highest_education=?, birth_date=?, citizen_id=?, position=?, workplace=?, phone=?, email=?,
    staff_no=?, telegram_token=?, telegram_chat_id=?, role=?, can_approve=?, photo=?, signature=?, school_code=?
    WHERE id=?`)
    .run(
      (b.title !== undefined ? String(b.title).trim() : u.title) || 'นาย/นาง/นางสาว',
      fullName, firstName, lastName,
      (b.nickname !== undefined ? String(b.nickname).trim() : u.nickname || ''),
      (b.blood_type !== undefined ? String(b.blood_type).trim() : u.blood_type || ''),
      (b.academic_rank !== undefined ? String(b.academic_rank).trim() : u.academic_rank || ''),
      (b.highest_education !== undefined ? String(b.highest_education).trim() : u.highest_education || ''),
      (b.birth_date !== undefined ? (String(b.birth_date).trim() || null) : u.birth_date || null),
      newCitizenId,
      (b.position !== undefined ? String(b.position).trim() : u.position || ''),
      (b.workplace !== undefined ? String(b.workplace).trim() : u.workplace || ''),
      (b.phone !== undefined ? String(b.phone).trim() : u.phone || ''),
      (b.email !== undefined ? String(b.email).trim() : u.email || ''),
      (b.staff_no !== undefined ? String(b.staff_no).trim() : u.staff_no || ''),
      (b.telegram_token !== undefined ? String(b.telegram_token).trim() : u.telegram_token || ''),
      (b.telegram_chat_id !== undefined ? String(b.telegram_chat_id).trim() : u.telegram_chat_id || ''),
      (b.role !== undefined ? b.role : u.role),
      (b.can_approve !== undefined ? (b.can_approve ? 1 : 0) : u.can_approve),
      newPhoto, newSignature,
      // ⚠️ เดิมเขียน /^d{8}/ (ขาด backslash) → ไม่มีวัน match → school_code หาย
      //    ตอนนี้ใช้ schoolCodeOf(): workplace ก่อน (ถ้าแอดมินย้ายโรงเรียน รหัสต้องตามไปด้วย)
      //    แล้วค่อย fallback เป็นรหัสเดิมของผู้ใช้
      (b.user_group === 'school' || u.user_group === 'school')
        ? (schoolCodeOf({ workplace: b.workplace || u.workplace }) || schoolCodeOf(u) || '')
        : (u.school_code || ''),
      id);

  // ลบไฟล์เก่าหลังอัปเดตสำเร็จ (เฉพาะเมื่อเปลี่ยนไฟล์ใหม่)
  if (newPhoto !== u.photo && u.photo) deleteUploadedFile(u.photo);
  if (newSignature !== u.signature && u.signature) deleteUploadedFile(u.signature);
  if (newCitizenId !== u.citizen_id) {
    // ถ้าเปลี่ยนเลขบัตร ไฟล์เก่าที่อ้างอิงเลขบัตรเดิมถูกลบทิ้ง (ไฟล์ใหม่ถูกตั้งชื่อตามเลขบัตรใหม่แล้ว)
    if (u.photo && u.photo === newPhoto) deleteUploadedFile(u.photo);
    if (u.signature && u.signature === newSignature) deleteUploadedFile(u.signature);
  }

  const fresh = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json({ ok: true, user: await auth.publicUser(fresh), message: 'แก้ไขข้อมูลเจ้าหน้าที่เรียบร้อย' });
});

/**
 * POST /staff/:id/test-telegram — ทดสอบส่งข้อความ Telegram ถึงเจ้าหน้าที่คนนี้ (admin)
 *   ใช้ Token/Chat ID ที่กรอกในฟอร์มแก้ไข (ถ้าส่งมา) หรือค่าที่บันทึกไว้ใน users
 *   → ปุ่ม "📣 ทดสอบส่งข้อความ" ในหน้าต่าง ✎ แก้ไขข้อมูลเจ้าหน้าที่ (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   ต้องเป็น admin เท่านั้น (ต่างจาก /auth/profile/test-telegram ที่ทดสอบของตัวเอง)
 */
router.post('/staff/:id/test-telegram', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, telegram_token, telegram_chat_id FROM users WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const b = req.body || {};
  const token = String(b.telegram_token || row.telegram_token || '').trim();
  const chatId = String(b.telegram_chat_id || row.telegram_chat_id || '').trim();
  if (!token || !chatId) return res.status(400).json({ error: 'กรุณากรอก Telegram Token Key และ Telegram Chat ID ก่อนทดสอบ' });
  const text = [
    '🔔 ข้อความแจ้งเตือน จากระบบ P2-SMART สพป.แพร่ เขต 2',
    '',
    'นี่คือข้อความทดสอบ — ระบบแจ้งเตือนของคุณพร้อมใช้งาน',
  ].join(String.fromCharCode(10));
  try {
    const ok = await telegram.sendTelegram({ token, chatId, text });
    if (!ok) return res.status(400).json({ error: 'ส่งข้อความไม่สำเร็จ — กรุณาตรวจสอบ Token และ Chat ID อีกครั้ง' });
    res.json({ ok: true, message: 'ส่งข้อความทดสอบสำเร็จ ตรวจสอบที่ Telegram ของคุณ' });
  } catch (e) {
    res.status(500).json({ error: 'ส่งข้อความไม่สำเร็จ: ' + e.message });
  }
});

router.put('/staff/:id/role', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const { role } = req.body || {};
  if (!auth.ROLES[role]) return res.status(400).json({ error: 'บทบาทไม่ถูกต้อง' });
  // บทบาทของ สพป. กับของสถานศึกษาแยกกัน — ตั้งข้ามฝั่งไม่ได้
  // (เช่น ให้เจ้าหน้าที่สถานศึกษาเป็น "รองผู้อำนวยการ สพป.แพร่ เขต 2")
  if (!auth.isValidRoleFor(role, u.user_group)) {
    return res.status(400).json({
      error: u.user_group === 'school'
        ? `เจ้าหน้าที่สถานศึกษาต้องใช้บทบาทฝั่งสถานศึกษาเท่านั้น (${auth.SCHOOL_ROLE_ORDER.map((r) => auth.roleLabel(r)).join(', ')})`
        : 'เจ้าหน้าที่ สพป.แพร่ เขต 2 ต้องใช้บทบาทฝั่งสำนักงานเท่านั้น',
    });
  }
  if (u.id === req.user.id && role !== 'admin') return res.status(400).json({ error: 'ไม่สามารถถอดสิทธิ์ผู้ดูแลของตนเองได้' });
  await db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  res.json({ ok: true, user: await auth.publicUser(await db.prepare('SELECT * FROM users WHERE id = ?').get(id)), message: `ปรับสิทธิ์เป็น "${auth.roleLabel(role)}" เรียบร้อย` });
});

// กำหนด/ถอนสิทธิ์การอนุมัติให้ผู้ใช้ (admin เป็นผู้กำหนด)
router.put('/staff/:id/approve', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const { can_approve } = req.body || {};
  const val = can_approve ? 1 : 0;
  await db.prepare('UPDATE users SET can_approve = ? WHERE id = ?').run(val, id);
  res.json({ ok: true, user: await auth.publicUser(await db.prepare('SELECT * FROM users WHERE id = ?').get(id)),
    message: val ? `ให้สิทธิ์ ${u.full_name} อนุมัติคำขอตามบทบาทแล้ว` : `ถอนสิทธิ์การอนุมัติของ ${u.full_name} แล้ว` });
});

// ตั้งค่าจำนวนขั้นการอนุมัติของแต่ละระบบ
router.get('/settings/approvals', auth.requireAdmin, async (req, res) => {
  const settings = {};
  for (const s of require('../lib/approvals').APPROVAL_SYSTEMS) {
    const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get('approval_' + s);
    settings['approval_' + s] = row ? parseInt(row.value, 10) : 1;
  }
  res.json({ settings });
});

router.put('/settings/approvals', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  /*
   * ⚠️ มีแค่ 2 ระบบที่ยังใช้ "จำนวนขั้น" จากค่ากลางนี้จริง
   *   · ระบบลา    → นับจากคอลัมน์ที่เลือกในหน้า ⊛ เจ้าหน้าที่การลา (รายคน)
   *   · ไปราชการ → นับจากคอลัมน์ที่เลือกในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (รายคน)
   *   เคยรับ approval_travel / approval_leave มาบันทึกด้วย แต่ค่าไม่มีผลกับระบบจริง
   *   (approval_travel = 1 ทำให้คอลัมน์ "ผู้อนุมัติ" ที่ตั้งไว้ไม่เคยถูกพิจารณา)
   *   ถ้าวันหนึ่งมีการเพิ่มระบบเข้ามา ต้องเพิ่ม key กลับที่นี่ด้วย
   */
  const keys = ['approval_vehicle', 'approval_room'];
  for (const k of keys) {
    if (b[k] !== undefined) {
      const n = Math.min(3, Math.max(1, parseInt(b[k], 10) || 1));
      await db.prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)').run(k, String(n));
    }
  }
  res.json({ ok: true, message: 'บันทึกการตั้งค่าการอนุมัติเรียบร้อย' });
});

// เจ้าหน้าที่การลา 3 ลำดับ
router.get('/settings/leave-approvers', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  const result = { 1: Array.isArray(obj['1']) ? obj['1'] : [], 2: Array.isArray(obj['2']) ? obj['2'] : [], 3: Array.isArray(obj['3']) ? obj['3'] : [] };
  res.json({ approvers: result });
});

router.put('/settings/leave-approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const data = {};
  for (const lvl of [1, 2, 3]) {
    data[lvl] = Array.isArray(b[lvl]) ? b[lvl].map(Number).filter((n) => n > 0) : [];
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('leave_approvers', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกเจ้าหน้าที่การลาเรียบร้อย' });
});

// === ตั้งค่าผู้อนุมัติขั้นต้นตามกลุ่มงาน ===
router.get('/settings/leave-group-approvers', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_group_approvers'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  res.json({ groupApprovers: obj });
});

router.put('/settings/leave-group-approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  // b = { "กลุ่มอำนวยการ": 7, "กลุ่มส่งเสริม...": 2, ... }
  const data = {};
  for (const [group, userId] of Object.entries(b)) {
    if (group && userId) data[group] = Number(userId);
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('leave_group_approvers', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกการตั้งค่าผู้อนุมัติขั้นต้นตามกลุ่มงานเรียบร้อย' });
});

// === ตั้งค่าผู้อนุมัติ (level 2 → level 3) ===
router.get('/settings/leave-final-approvers', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_final_approvers'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  res.json({ finalApprovers: obj });
});

router.put('/settings/leave-final-approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  // b = { "7": 5, "2": 1, ... } → level2 userId → level3 userId
  const data = {};
  for (const [lvl2Uid, lvl3Uid] of Object.entries(b)) {
    if (lvl2Uid && lvl3Uid) data[String(lvl2Uid)] = Number(lvl3Uid);
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('leave_final_approvers', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกการตั้งค่าผู้อนุมัติเรียบร้อย' });
});

// === ตั้งค่าผู้อนุมัติไปราชการ (per-person: supervisor + approver) ===
router.get('/settings/travel-approvers', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'travel_approvers'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  res.json({ travelApprovers: obj });
});

router.put('/settings/travel-approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  // b = { "1": { supervisor: 3, approver: 5 }, "2": { supervisor: 4, approver: 7 }, ... }
  const data = {};
  for (const [uid, val] of Object.entries(b)) {
    if (uid && val) data[String(uid)] = { supervisor: Number(val.supervisor) || 0, approver: Number(val.approver) || 0 };
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('travel_approvers', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกการตั้งค่าผู้อนุมัติไปราชการเรียบร้อย' });
});

// === ตั้งค่าผู้อนุมัติไปราชการของเจ้าหน้าที่สถานศึกษา (3 ขั้น: ผู้ตรวจสอบ → ผู้บังคับบัญชาขั้นต้น → ผู้อนุมัติ — ทุกขั้นเป็นเจ้าหน้าที่ สพป.แพร่ เขต 2) ===
router.get('/settings/travel-approvers-school', auth.requireAdmin, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'travel_approvers_school'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  res.json({ travelApprovers: obj });
});

router.put('/settings/travel-approvers-school', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  // b = { "21": { reviewer: 3, supervisor: 4, approver: 5 }, ... }
  const data = {};
  for (const [uid, val] of Object.entries(b)) {
    if (uid && val) data[String(uid)] = { reviewer: Number(val.reviewer) || 0, supervisor: Number(val.supervisor) || 0, approver: Number(val.approver) || 0 };
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('travel_approvers_school', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run(JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกการตั้งค่าผู้อนุมัติไปราชการของสถานศึกษาเรียบร้อย' });
});

router.post('/staff/:id/reset-password', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const { new_password, username } = req.body || {};
  // แก้ไขชื่อผู้ใช้ (Username) พร้อมกัน — ตรวจรูปแบบเดียวกับตอนสมัคร + กันชื่อซ้ำ
  if (username !== undefined) {
    const uname = String(username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(uname)) {
      return res.status(400).json({ error: 'ชื่อผู้ใช้ต้องเป็นตัวอักษร ตัวเลข หรือ _ . - และมีความยาว 3-30 ตัวอักษร' });
    }
    const dup = await db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(uname, id);
    if (dup) return res.status(400).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้งานแล้ว กรุณาเลือกชื่ออื่น' });
    await db.prepare('UPDATE users SET username = ? WHERE id = ?').run(uname, id);
  }
  const pwErr = auth.validatePasswordStrength(new_password || '');
  if (pwErr) return res.status(400).json({ error: pwErr });
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await auth.hashPassword(new_password), id);
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  res.json({ ok: true, message: 'รีเซ็ตรหัสผ่านเรียบร้อย ผู้ใช้ต้องเข้าสู่ระบบใหม่' });
});

router.delete('/staff/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'ไม่สามารถลบบัญชีของตนเองได้' });
  const adminCount = (await db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").get()).c;
  if (u.role === 'admin' && adminCount <= 1) return res.status(400).json({ error: 'ไม่สามารถลบผู้ดูแลระบบคนสุดท้ายได้' });
  if (u.photo) deleteUploadedFile(u.photo);
  /*
   * ⚠️ ห้ามลบไฟล์ลายเซ็น (ผู้ใช้สั่ง 15 ธ.ค. 2569)
   *   เอกสารเก่า (ใบลา/ไปราชการ/บันทึกข้อความ) อ้าง path ไฟล์นี้จาก requester_snapshot
   *   และ approval_data[].signature — ลบไฟล์แล้วลายเซ็นในเอกสารที่อนุมัติไปแล้วจะหาย
   */
  // ลบข้อมูลลูกที่เป็นสิทธิ์/เซสชันเท่านั้น (เก็บคำขอ/เอกสารที่ออกไปแล้ว) + เอาออกจากสายอนุมัติใน settings
  await cleanup.purgeUser(id);
  await db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบเจ้าหน้าที่เรียบร้อย' });
});

// ---------- สถิติสำหรับหน้าแรก (admin และผู้มีสิทธิ์อนุมัติ) ----------
router.get('/dashboard', async (req, res) => {
  if (!req.user || req.user.status !== 'active') return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
  if (req.user.role !== 'admin' && !req.user.can_approve) {
    return res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือผู้มีสิทธิ์อนุมัติเท่านั้น' });
  }

  const pendingVehicle = (await db.prepare("SELECT COUNT(*) c FROM vehicle_bookings WHERE status='pending'").get()).c;
  const pendingRoom = (await db.prepare("SELECT COUNT(*) c FROM room_bookings WHERE status='pending'").get()).c;
  const pendingTravel = (await db.prepare("SELECT COUNT(*) c FROM travel_requests WHERE status='pending'").get()).c;
  const pendingLeave = (await db.prepare("SELECT COUNT(*) c FROM leave_requests WHERE status='pending'").get()).c;
  const pendingUsers = (await db.prepare("SELECT COUNT(*) c FROM users WHERE status='pending'").get()).c;
  const today = simdate.todayISO();
  const todayClockedIn = (await db.prepare(`SELECT COUNT(DISTINCT t.user_id) c FROM time_records t
    JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.clock_in IS NOT NULL AND u.status = 'active'`).get(today)).c;
  res.json({
    pendingVehicle, pendingRoom, pendingTravel, pendingLeave, pendingUsers,
    pendingTotal: pendingVehicle + pendingRoom + pendingTravel + pendingLeave,
    todayClockedIn,
  });
});


// ---------- ทะเบียนหนังสือรับ (document recipients) ----------
/**
 * รายชื่อผู้รับ "แบบแสดงสถานศึกษาละ 1 คน" (ผู้ใช้สั่ง 11 พ.ย. 2569)
 * ────────────────────────────────────────────────────────────────
 * หนังสือส่งของ สพป. ที่ส่งถึงสถานศึกษา → ในคอลัมน์ "ผู้รับ" ต้องเห็น
 * "สถานศึกษาละ 1 คน" คือ **เจ้าหน้าที่สารบัญสถานศึกษา** ของโรงเรียนนั้น
 * (บุคลากรคนอื่นของโรงเรียนยังได้รับหนังสือจริง แต่ไม่แสดงในรายการนี้)
 * ส่งทุกโรงเรียน → ได้ครบทุกโรงเรียน (โรงเรียนละ 1 ชื่อ ≈ 103 คน)
 *
 * โรงเรียนที่ยังไม่ได้กำหนดเจ้าหน้าที่สารบัญ → แสดงผู้รับที่มีอยู่ 1 คน
 * พร้อมธง clerk_fallback = 1 เพื่อให้หน้าเว็บแจ้งว่า "ยังไม่กำหนดเจ้าหน้าที่สารบัญ"
 * โรงเรียนปลายทางที่ยังไม่มีบัญชีผู้ใช้เลย → แสดงแถวแทน (no_user = 1) เพื่อให้จำนวน
 * ตรงกับ "ส่งทุกโรงเรียน (103 โรงเรียน)" ไม่ขาดหาย
 * ส่วนผู้รับที่ไม่ผูกกับโรงเรียน (เช่น เจ้าหน้าที่สำนักงาน) แสดงตามเดิมทุกคน
 *
 * @param {object[]} rows แถวจาก document_recipients (ต้องมี as_school / user_* / as_school_label)
 * @param {{school_code:string,label:string}[]} [targets] โรงเรียนปลายทางใน document_school_targets
 * @returns {{ recipients: object[], total: number, hidden: number }}
 *   total = จำนวนแถวผู้รับจริงในฐาน · hidden = แถวที่ถูกตัดออกจากการแสดงผล
 */
async function dedupeSchoolRecipients(rows, targets) {
  const clerkRows = await db
    .prepare("SELECT school_code, user_id FROM document_staff WHERE staff_type = 'school'")
    .all();
  const clerkMap = new Map();
  for (const c of clerkRows) {
    const code = String(c.school_code || '').trim();
    if (!code) continue;
    if (!clerkMap.has(code)) clerkMap.set(code, new Set());
    clerkMap.get(code).add(Number(c.user_id));
  }

  const kept = [];
  const buckets = new Map();
  let shownRows = 0;
  for (const r of rows) {
    // โรงเรียนของแถวนี้: as_school ก่อน แล้วค่อยเดาจากบัญชีผู้รับ (แถวเก่าที่ไม่ได้เก็บ as_school)
    const code = String(r.as_school || '').trim()
      || (String(r.user_group || '') === 'school'
        ? schoolCodeOf({
          school_code: r.user_school_code,
          workplace: r.workplace,
          current_school: r.user_current_school,
        })
        : '');
    if (!code) { kept.push(r); shownRows += 1; continue; }
    let bucket = buckets.get(code);
    if (!bucket) {
      bucket = { label: r.as_school_label || r.workplace || code, clerk: [], fallback: [] };
      buckets.set(code, bucket);
    }
    if (!bucket.label && r.as_school_label) bucket.label = r.as_school_label;
    const ids = clerkMap.get(code);
    if (ids && ids.has(Number(r.user_id))) bucket.clerk.push(r);
    else bucket.fallback.push(r);
  }

  const schools = [];
  for (const [code, bucket] of buckets) {
    schools.push({ code, label: bucket.label, clerk: bucket.clerk, fallback: bucket.fallback, noUser: false });
  }
  // โรงเรียนปลายทางที่ไม่มีแถวผู้รับเลย → เติมแถวแทน เพื่อให้เห็นครบทุกโรงเรียน
  const known = new Set(schools.map((s) => s.code));
  for (const t of (targets || [])) {
    const code = String((t && t.school_code) || '').trim();
    if (!code || known.has(code)) continue;
    known.add(code);
    schools.push({
      code,
      label: String((t && t.label) || '').trim() || code,
      clerk: [],
      fallback: [],
      noUser: true,
    });
  }
  schools.sort((a, b) => String(a.label).localeCompare(String(b.label), 'th'));
  for (const s of schools) {
    if (s.noUser) {
      kept.push({
        user_id: null,
        title: '',
        full_name: 'ยังไม่มีผู้ใช้ในระบบ',
        position: '',
        as_school: s.code,
        as_school_label: s.label,
        is_read: 0,
        no_user: 1,
      });
    } else if (s.clerk.length) {
      kept.push(...s.clerk);
      shownRows += s.clerk.length;
    } else if (s.fallback.length) {
      kept.push({ ...s.fallback[0], clerk_fallback: 1 });
      shownRows += 1;
    }
  }
  return { recipients: kept, total: rows.length, hidden: rows.length - shownRows };
}

router.get('/document-recipients/:docId', auth.requireAuth, async (req, res) => {
  const docId = Number(req.params.docId);
  const rows = await db.prepare(`
    SELECT dr.*, u.title, u.full_name, u.position, u.workplace,
      COALESCE(u.user_group, 'office') AS user_group,
      u.school_code AS user_school_code,
      u.current_school AS user_current_school,
      CASE WHEN dr.as_school IS NOT NULL AND dr.as_school != ''
        THEN (SELECT (s.code || ' ' || s.name) FROM schools s WHERE s.code = dr.as_school LIMIT 1)
        ELSE NULL END AS as_school_label
    FROM document_recipients dr
    LEFT JOIN users u ON u.id = dr.user_id
    WHERE dr.document_id = ?
    ORDER BY u.full_name
  `).all(docId);
  // โรงเรียนปลายทางที่บันทึกไว้ (ถาวร) — ใช้เติมแถวให้ครบทุกโรงเรียนที่ส่งไป
  const targets = await db.prepare(`
    SELECT t.school_code,
      (SELECT (s.code || ' ' || s.name) FROM schools s WHERE s.code = t.school_code LIMIT 1) AS label
    FROM document_school_targets t
    WHERE t.document_id = ?
  `).all(docId);
  const { recipients, total, hidden } = await dedupeSchoolRecipients(rows, targets);
  res.json({ recipients, total, hidden });
});

// GET /my-incoming - get incoming documents for current user
router.get('/my-incoming', auth.requireAuth, async (req, res) => {
  const q = req.query.q || '';
  /*
   * ผู้ใช้ฝั่งสถานศึกษา: "หนังสือรับ" เป็นของ "โรงเรียน" ไม่ใช่ของบัญชีผู้ใช้
   *   เห็นได้เมื่อ ① เป็นผู้รับใน document_recipients หรือ
   *              ② หนังสือถูกส่งถึงโรงเรียนนี้ (document_school_targets)
   *
   * ⚠️ เดิมเห็นเฉพาะแถวผู้รับของตัวเอง → โรงเรียนที่ยังไม่ได้ตั้ง "เจ้าหน้าที่สารบัญ"
   *    หรือเปลี่ยนตัวเจ้าหน้าที่แล้ว บัญชีอื่นของโรงเรียนเปิดมาไม่เห็นหนังสือ
   *    (ผู้ใช้แจ้ง 11 พ.ย. 2569: สพป. ส่งหนังสือถึง 54020001 แต่หน้า หนังสือรับ ของ
   *     โรงเรียนไม่แสดง — ผู้รับถูกบันทึกให้บัญชีอื่นของโรงเรียนเท่านั้น)
   */
  const isSchool = req.user.user_group === 'school';
  /*
   * โรงเรียนที่กำลังใช้งาน
   *   · ปกติมาจาก current_school (เจ้าหน้าที่สารบัญที่ดูแลหลายโรงเรียนเลือกไว้)
   *   · ⚠️ ผู้ใช้สั่ง 2 ธ.ค. 2569: "รอง ผอ. / ครู ที่ไม่ใช่สารบัญ มองไม่เห็นหนังสือรับ"
   *     สาเหตุ: บัญชีที่ไม่ได้เลือกโรงเรียน (current_school ว่าง) เคยตกไปเส้นทาง
   *     ที่เห็นเฉพาะแถวผู้รับของตัวเอง → ไม่มีแถว = ไม่เห็นหนังสือของโรงเรียนเลย
   *     → ต้องใช้ schoolCodeOf() (school_code → workplace → current_school) เป็นตัวสำรอง
   */
  let activeCode = String(req.user.current_school || '').trim().split(' ')[0];
  if (isSchool && !/^\d{7,8}$/.test(activeCode)) activeCode = schoolCodeOf(req.user);
  let sql;
  let params;
  if (isSchool && /^\d{7,8}$/.test(activeCode)) {
    /*
     * ⚠️ ผู้ใช้สั่ง 11 พ.ย. 2569: เจ้าหน้าที่สารบัญคนเดียวดูแลหลายโรงเรียน
     *   (เช่น 54020001 + 54020002) → สถานะ "อ่านแล้ว" ต้องแยกตามโรงเรียนที่กำลังใช้งาน
     *
     *   เดิม subquery เอาแถวแรกของผู้ใช้ (`ORDER BY r.id LIMIT 1`) โดยไม่ดูโรงเรียน
     *   → อ่านที่ 54020001 แล้วเข้า 54020002 กลับเห็น "อ่านแล้ว" ด้วย
     *     (สถานะจริงของ 54020002 ยังไม่อ่าน แต่หน้าเว็บอ่านผิดแถว)
     *   → ทุก subquery ต้องกรอง as_school = โรงเรียนที่กำลังใช้งาน (หรือแถวเก่าที่ไม่มี as_school)
     */
    const mine = "(r.as_school = ? OR r.as_school IS NULL OR r.as_school = '')";
    const prefer = 'ORDER BY (CASE WHEN r.as_school = ? THEN 0 ELSE 1 END), r.id LIMIT 1';
    sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace,
                  COALESCE(u.user_group, 'office') AS creator_group,
                  /*
                   * สถานะ "อ่านแล้ว" ของโรงเรียน
                   *   · แถวของตัวเองถูกทำเครื่องหมาย (ผู้ใช้เปิดดูเอง) → อ่านแล้ว (เฉพาะของตัวเอง)
                   *   · หรือ "เจ้าหน้าที่สารบัญสถานศึกษา" เปิดดู → โรงเรียนอ่านแล้ว (ทุกคนเห็น)
                   *   ผู้ใช้สั่ง 1 ธ.ค. 2569: ผู้ใช้ทั่วไปเปิดดูแล้วต้องไม่ไปเปลี่ยนสถานะของผู้ส่ง
                   *     (ผู้ส่งนับจากแถวของสารบัญเท่านั้น) และไม่ทำให้คนอื่นในโรงเรียนเป็นอ่านแล้ว
                   */
                  CASE WHEN COALESCE((SELECT r.is_read FROM document_recipients r
                                       WHERE r.document_id = d.id AND r.user_id = ? AND ${mine}
                                       ${prefer}), 0) = 1
                         OR EXISTS (SELECT 1 FROM document_recipients rs
                                      JOIN document_staff ds ON ds.user_id = rs.user_id
                                        AND ds.staff_type = 'school' AND ds.school_code = rs.as_school
                                     WHERE rs.document_id = d.id AND rs.as_school = ? AND rs.is_read = 1)
                       THEN 1 ELSE 0 END AS is_read,
                  (SELECT r.read_at FROM document_recipients r
                    WHERE r.document_id = d.id AND r.user_id = ? AND ${mine}
                    ${prefer}) AS read_at,
                  (SELECT r.as_school FROM document_recipients r
                    WHERE r.document_id = d.id AND r.user_id = ? AND ${mine}
                    ${prefer}) AS as_school
           FROM documents d
           LEFT JOIN users u ON u.id = d.created_by
           WHERE (
             EXISTS (SELECT 1 FROM document_recipients r2
                      WHERE r2.document_id = d.id AND r2.user_id = ?
                        AND (r2.as_school = ? OR r2.as_school IS NULL OR r2.as_school = ''))
             OR EXISTS (SELECT 1 FROM document_school_targets t
                         WHERE t.document_id = d.id AND t.school_code = ?)
             /*
              * หนังสือเก่าที่บันทึกก่อนมีตาราง document_school_targets
              *   ปลายทางอยู่ใน to_org เป็น "<รหัสโรงเรียน> โรงเรียน..." → ให้เห็นด้วย
              *   (ผู้ใช้สั่ง 2 ธ.ค. 2569: รอง ผอ./ครู ที่ไม่ใช่สารบัญมองไม่เห็นหนังสือรับ)
              */
             OR d.to_org LIKE ?
           )`;
    params = [
      req.user.id, activeCode, activeCode, activeCode,
      req.user.id, activeCode, activeCode,
      req.user.id, activeCode, activeCode,
      req.user.id, activeCode,
      activeCode,
      activeCode + '%',
    ];
  } else {
    /*
     * ผู้ใช้ฝั่งสำนักงานเขต (และบัญชีสถานศึกษาที่ยังไม่รู้รหัสโรงเรียน)
     *
     * ผู้ใช้สั่ง 3 ธ.ค. 2569: "ในรายการ ▼ หนังสือรับ ของเจ้าหน้าที่ สพป. ให้เห็นหนังสือรับ
     *   ของทุกกลุ่มงาน (ที่มีการส่งจากเจ้าหน้าที่สารบัญเขต)"
     *   → เปลี่ยนจาก JOIN เฉพาะแถวผู้รับของตัวเอง เป็น LEFT JOIN แถวของตัวเอง
     *     แล้วเปิดให้เห็นหนังสือที่ "ส่งจากฝั่งสำนักงาน" (`sender_type='office'`) ซึ่งมีผู้รับ
     *     เป็นเจ้าหน้าที่ฝั่งสำนักงาน (กลุ่มงานใดก็ได้) ด้วย
     *   · ยังไม่เห็นจดหมายที่โรงเรียนส่งตรงถึงสารบัญเขตคนเดียว (ไม่ใช่ "ส่งจากสารบัญเขต")
     *   · สถานะ "อ่านแล้ว" ยังเป็นของแต่ละคน (dr.is_read ของแถวตัวเอง — ว่าง = ยังไม่อ่าน)
     */
    const officeShared = isSchool
      ? ''
      : ` OR (d.sender_type = 'office'
             AND COALESCE(d.is_dispatch, 0) = 0
             AND EXISTS (
             SELECT 1 FROM document_recipients r2
               JOIN users u2 ON u2.id = r2.user_id
              WHERE r2.document_id = d.id AND COALESCE(u2.user_group, 'office') <> 'school'
           ))`;
    sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace,
                  COALESCE(u.user_group, 'office') AS creator_group,
                  /*
                   * ผู้ใช้สั่ง 4 ธ.ค. 2569: หนังสือภายในเขตที่ "ฉันเป็นคนส่ง" → อ่านแล้วอัตโนมัติ
                   *   (ผู้ส่งย่อมรู้เนื้อหาแล้ว) · ถ้าไม่ใช่คนส่ง → ใช้สถานะของผู้รับ (ใหม่/อ่านแล้ว)
                   */
                  (CASE WHEN COALESCE(dr.is_read, 0) = 1 THEN 1
                        WHEN d.sender_type = 'office' AND d.created_by = ? THEN 1
                        ELSE 0 END) AS is_read,
                  (dr.id IS NOT NULL) AS has_recipient,
                  dr.read_at, dr.as_school
             FROM documents d
             LEFT JOIN users u ON u.id = d.created_by
             LEFT JOIN document_recipients dr ON dr.document_id = d.id AND dr.user_id = ?
            WHERE (dr.id IS NOT NULL
                   ${officeShared})`;
    /*
     * ⚠️ ผู้ใช้แจ้ง 3 ธ.ค. 2569 (หนังสือเลขรับ 15879 ส่งเข้ากลุ่มนิเทศฯ):
     *   "ใบส่งต่อภายใน" (ส่งไปรณีย์ภายในเขต) **ต้องเห็นได้โดยผู้รับจริงของใบนั้น**
     *   (สมาชิกกลุ่มที่ถูกส่งถึง) ไม่งั้นกลุ่มจะไม่เห็นหนังสือเลย
     *   → ตัดออกจากเส้นทาง "เห็นของทุกกลุ่มงาน" เท่านั้น (ดู officeShared ข้างบน)
     *
     * ผู้ใช้สั่ง 6 ธ.ค. 2569: "ส่งต่อ" แล้วใบส่งต่อต้องไปอยู่ที่ผู้รับที่เลือกเท่านั้น
     *   → **ไม่ให้ผู้ส่งเห็นใบที่ตัวเองส่งในแท็บนี้** (เดิมเพิ่ม OR created_by ไว้
     *     ทำให้เจ้าของใบส่งต่อเห็นหนังสือที่ตัวเองเพิ่งส่งต่อในกล่องรับของตัวเองด้วย)
     */
    params = [req.user.id, req.user.id];
    // ผู้ใช้กลุ่มสถานศึกษาที่ยังไม่รู้รหัสโรงเรียนที่ใช้งาน → เดิมกรองตาม as_school
    if (isSchool && activeCode) {
      sql += " AND (dr.as_school = ? OR (dr.as_school IS NULL AND NOT (d.to_org REGEXP '^[0-9]' AND d.to_org NOT LIKE ?)))";
      params.push(activeCode, activeCode + '%');
    }
  }
  // ซ่อนรายการที่ "ปลายทางฝ่ายนี้" ลบออกจากกล่องรับแล้ว (document_hides) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  sql += " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = ?)";
  params.push(docRecipientParty(req.user));
  /*
   * ผู้ใช้สั่ง 1 ธ.ค. 2569: "หนังสือที่ส่งไปสถานศึกษา → ทุกคนในสถานศึกษาได้รับหนังสือ"
   *   → ไม่กรองด้วยวันที่สมัครของผู้ใช้ในหน้านี้ (เดิมบัญชีที่สมัครหลังหนังสือมาถึงจะไม่เห็น)
   *   · สถานะ "อ่านแล้ว" ของแต่ละคน = แถวของตัวเอง (ผู้ใช้สั่ง 1 ธ.ค. 2569)
   *     หรือ "เจ้าหน้าที่สารบัญสถานศึกษา" เปิดดู → ทั้งโรงเรียนอ่านแล้ว
   *     (ผู้ใช้ทั่วไปเปิดดูไม่ทำให้คนอื่นเป็นอ่านแล้ว และไม่กระทบคอลัมน์ผู้รับฝั่งผู้ส่ง)
   */
  /*
   * ผู้ใช้สั่ง 3 ธ.ค. 2569: แยก "หนังสือรับ" ของเจ้าหน้าที่ สพป. เป็น 2 แท็บ
   *   source=school  → หนังสือที่ส่งมาจากบัญชีฝั่งสถานศึกษา
   *   source=office  → หนังสือภายในเขต (เจ้าหน้าที่ สพป. ส่งถึงกัน/ถึงกลุ่มงาน)
   *   ไม่ส่งมา = ทั้งหมด (คงพฤติกรรมเดิม)
   */
  {
    const src = String(req.query.source || '').trim();
    if (!isSchool && (src === 'school' || src === 'office')) {
      const isSchoolLetter = "(d.sender_type IN ('school', 'school_to_school') OR COALESCE(u.user_group, 'office') = 'school')";
      /*
       * ผู้ใช้สั่ง 4 ธ.ค. 2569: แท็บ "🏢 หนังสือรับภายในเขต" ของ ▼ หนังสือรับ
       *   ให้เห็น **เฉพาะหนังสือที่เจ้าหน้าที่ สพป. ส่งผ่าน "✉ ส่งไปรณีย์ภายในเขต"**
       *   (`is_dispatch = 1`) เท่านั้น
       *   · ไม่เอาหนังสือที่ลงทะเบียนใน "▭ ทะเบียนหนังสือรับ" (เช่นหนังสือจากโรงเรียนที่ลงทะเบียนรับแล้ว) มาแสดง
       *   · ผู้รับยังเห็นเฉพาะใบที่ส่งถึงตัวเอง/กลุ่มของตัวเอง (มาจาก dr.id ตามปกติ)
       *
       * ผู้ใช้แจ้ง 9 ธ.ค. 2569: ป้ายหน้าแรกขึ้น 1 แต่ในแท็บไม่มีใบนั้นให้เปิด
       *   เพราะ **หนังสือที่ส่งถึงฉันโดยตรง** (มีแถวผู้รับเป็นฉัน) บางฉบับไม่มีธง dispatch
       *   (ข้อมูลเก่าที่ `sender_type` ว่าง หรือส่งเฉพาะบุคคล) → เดิมถูกกรองออกทั้งที่อยู่ในกล่องรับฉัน
       *   → รวมใบที่มี `dr.id` ของฉันด้วย (ยังไม่รวมใบที่ส่งถึงคนอื่นและไม่ได้ตั้งธง dispatch)
       */
      if (src === 'school') {
        sql += ` AND ${isSchoolLetter}`;
      } else {
        sql += ` AND NOT ${isSchoolLetter} AND (COALESCE(d.is_dispatch, 0) = 1 OR dr.id IS NOT NULL)`;
      }
    }
  }
  const yc1 = docYearClause(req.query.year); if (yc1) { sql += yc1.clause; params.push(yc1.arg); }
  const wgi = (req.query.workgroup || '').trim(); if (wgi) { const sf = sangkadFilter(wgi); sql += sf.clause; params.push(...sf.args); }
  if (q) {
    sql += ' AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ?)';
    const like = '%' + q + '%';
    params.push(like, like, like, like);
  }
  sql += ' ORDER BY d.id DESC';
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});

// PUT /document-recipients/:docId/read - mark document as read
router.put('/document-recipients/:docId/read', auth.requireAuth, async (req, res) => {
  const docId = Number(req.params.docId);
  const userId = req.user.id;
  const isSchool = req.user.user_group === 'school';
  /*
   * โรงเรียน "ที่กำลังใช้งาน" — ต้องแยกสถานะเป็นรายโรงเรียน
   *
   * ผู้ใช้สั่ง 11 พ.ย. 2569: เจ้าหน้าที่สารบัญคนเดียวดูแล 2 โรงเรียน
   * (54020001 + 54020002) → เปิดดูที่ 54020001 ต้องเปลี่ยนสถานะเฉพาะ 54020001
   * ห้ามไปเปลี่ยนของ 54020002 จนกว่าจะเข้าไปเปิดดูในโรงเรียนนั้นเอง
   */
  let activeCode = String(req.user.current_school || '').trim().split(' ')[0];
  // ไม่ได้เลือกโรงเรียนไว้ → ใช้รหัสโรงเรียนของบัญชี (school_code → workplace → current_school)
  if (isSchool && !/^\d{7,8}$/.test(activeCode)) activeCode = schoolCodeOf(req.user);

  /**
   * หนังสือนี้ "ส่งถึงโรงเรียนที่กำลังใช้งาน" หรือไม่
   *   ① มีแถวใน document_school_targets **หรือ**
   *   ② to_org ขึ้นต้นด้วยรหัสโรงเรียน (หนังสือเก่าก่อนมีตาราง targets) — ผู้ใช้สั่ง 2 ธ.ค. 2569
   */
  const sentToActiveSchool = async () => {
    if (!/^\d{7,8}$/.test(activeCode)) return false;
    const targeted = await db
      .prepare('SELECT 1 AS ok FROM document_school_targets WHERE document_id = ? AND school_code = ? LIMIT 1')
      .get(docId, activeCode);
    if (targeted) return true;
    const byOrg = await db
      .prepare('SELECT 1 AS ok FROM documents WHERE id = ? AND to_org LIKE ? LIMIT 1')
      .get(docId, activeCode + '%');
    return !!byOrg;
  };

  /*
   * ผู้ใช้สั่ง 1 ธ.ค. 2569: ผู้ใช้ทั่วไปในโรงเรียน (ไม่ใช่เจ้าหน้าที่สารบัญ)
   *   เปิดดูหนังสือรับ → "อ่านแล้ว" เฉพาะของตัวเอง
   *   · ทำเครื่องหมายแถวของตัวเอง (as_school = โรงเรียนที่กำลังใช้งาน) — สร้างแถวถ้ายังไม่มี
   *   · ไม่แตะแถวของคนอื่น → คอลัมน์ผู้รับฝั่งผู้ส่ง (แถวสารบัญ) ยังเป็น "ยังไม่อ่าน"
   *     จนกว่าเจ้าหน้าที่สารบัญจะเปิดดู
   *   · ไม่ทำเครื่องหมายทั้งโรงเรียน (ต่างจากเจ้าหน้าที่สารบัญ)
   */
  if (isSchool && req.user.role !== 'admin') {
    const isClerk = activeCode
      ? await db
        .prepare("SELECT id FROM document_staff WHERE staff_type = 'school' AND school_code = ? AND user_id = ?")
        .get(activeCode, userId)
      : null;
    if (!isClerk) {
      let ownRead = 0;
      if (/^\d{7,8}$/.test(activeCode)) {
        const exact = await db.prepare(`
          UPDATE document_recipients SET is_read = 1, read_at = NOW()
          WHERE document_id = ? AND user_id = ? AND as_school = ?
        `).run(docId, userId, activeCode);
        let changes = Number(exact && (exact.changes || exact.affectedRows)) || 0;
        // แถวเก่าก่อนมีคอลัมน์ as_school → ทำเครื่องหมายเฉพาะแถวของตัวเอง (ไม่ตั้ง as_school)
        if (!changes) {
          const legacy = await db.prepare(`
            UPDATE document_recipients SET is_read = 1, read_at = NOW()
            WHERE document_id = ? AND user_id = ? AND (as_school IS NULL OR as_school = '')
          `).run(docId, userId);
          changes = Number(legacy && (legacy.changes || legacy.affectedRows)) || 0;
        }
        // ยังไม่มีแถวผู้รับเลย แต่หนังสือส่งถึงโรงเรียนนี้ → สร้างแถวของตัวเอง (อ่านแล้ว)
        if (!changes) {
          if (await sentToActiveSchool()) {
            await db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school, is_read, read_at) VALUES (?,?,?,1,NOW())')
              .run(docId, userId, activeCode);
            changes = 1;
          }
        }
        ownRead = changes ? 1 : 0;
      } else {
        // ไม่รู้รหัสโรงเรียน → ทำเครื่องหมายเฉพาะแถวของตัวเอง
        const mineRow = await db.prepare(`
          UPDATE document_recipients SET is_read = 1, read_at = NOW()
          WHERE document_id = ? AND user_id = ?
        `).run(docId, userId);
        ownRead = Number(mineRow && (mineRow.changes || mineRow.affectedRows)) ? 1 : 0;
      }
      return res.json({ ok: true, row: { id: docId, is_read: ownRead } });
    }
  }

  if (isSchool && /^\d{7,8}$/.test(activeCode)) {
    /*
     * ① แถวของโรงเรียนที่กำลังใช้งานเท่านั้น (as_school = รหัสโรงเรียน)
     *    ⚠️ ห้ามใช้เงื่อนไขกว้าง (as_school IS NULL ด้วย) เพราะจะไปโดนแถวของโรงเรียนอื่น
     */
    const exact = await db.prepare(`
      UPDATE document_recipients SET is_read = 1, read_at = NOW()
      WHERE document_id = ? AND user_id = ? AND as_school = ?
    `).run(docId, userId, activeCode);
    let changes = Number(exact && (exact.changes || exact.affectedRows)) || 0;

    /*
     * ② แถวเก่าก่อนมีคอลัมน์ as_school → รับแถวนั้นมาเป็นของโรงเรียนนี้
     *    (ตั้ง as_school ไปด้วย ครั้งต่อไปจะแยกกันชัดเจน ไม่ปนกันอีก)
     */
    if (!changes) {
      const legacy = await db.prepare(`
        UPDATE document_recipients SET is_read = 1, read_at = NOW(), as_school = ?
        WHERE document_id = ? AND user_id = ? AND (as_school IS NULL OR as_school = '')
      `).run(activeCode, docId, userId);
      changes = Number(legacy && (legacy.changes || legacy.affectedRows)) || 0;
    }

    /*
     * ③ ยังไม่มีแถวผู้รับของบัญชีนี้ แต่เห็นหนังสือได้เพราะ "ส่งถึงโรงเรียน"
     *   (document_school_targets หรือ to_org ขึ้นต้นด้วยรหัสโรงเรียน)
     *   → สร้างแถวผู้รับให้แล้วทำเครื่องหมายว่าอ่านแล้ว
     *   ไม่งั้นกดอ่านแล้วสถานะยังเป็น "ใหม่" ตลอด
     */
    if (!changes) {
      if (await sentToActiveSchool()) {
        await db.prepare('INSERT INTO document_recipients (document_id, user_id, as_school, is_read, read_at) VALUES (?,?,?,1,NOW())')
          .run(docId, userId, activeCode);
      }
    }

    /*
     * ④ ผู้ใช้สั่ง 11 พ.ย. 2569: "เจ้าหน้าที่สารบัญสถานศึกษาดูหนังสือแล้ว
     *    ให้สถานะของคนอื่นในสถานศึกษาเดียวกันเปลี่ยนเป็นอ่านแล้วด้วย"
     *
     *    (คนอื่นกดเองยังไม่เปลี่ยน — เฉพาะเจ้าหน้าที่สารบัญที่ลงชื่อรับแทนโรงเรียน)
     *    ⚠️ เฉพาะแถวของโรงเรียนนี้ (as_school = activeCode) โรงเรียนอื่นไม่ถูกแตะ
     */
    await db.prepare(`
      UPDATE document_recipients SET is_read = 1, read_at = NOW()
      WHERE document_id = ? AND as_school = ? AND (is_read = 0 OR is_read IS NULL)
    `).run(docId, activeCode);
  } else {
    const upd = await db.prepare(`
      UPDATE document_recipients SET is_read = 1, read_at = NOW()
      WHERE document_id = ? AND user_id = ?
    `).run(docId, userId);
    const changed = Number(upd && (upd.changes || upd.affectedRows)) || 0;
    /*
     * ผู้ใช้สั่ง 3 ธ.ค. 2569: เจ้าหน้าที่ สพป. เห็นหนังสือรับของทุกกลุ่มงาน
     *   (หนังสือที่ฝั่งสำนักงานส่งให้กลุ่มอื่น) → ไม่มีแถวผู้รับของตัวเอง
     *   เปิดดูแล้วต้องเป็น "อ่านแล้ว" ของตัวเองจริง ไม่ใช่แค่หน้าจอ
     *   → สร้างแถวผู้รับของตัวเอง (is_read = 1) เมื่อหนังสือเป็นของฝั่งสำนักงาน
     */
    if (!changed && !isSchool) {
      const shared = await db.prepare(`
        SELECT 1 AS ok
          FROM documents d
          JOIN document_recipients r2 ON r2.document_id = d.id
          JOIN users u2 ON u2.id = r2.user_id
         WHERE d.id = ? AND d.sender_type = 'office'
           AND COALESCE(u2.user_group, 'office') <> 'school'
         LIMIT 1
      `).get(docId);
      if (shared) {
        await db.prepare('INSERT INTO document_recipients (document_id, user_id, is_read, read_at) VALUES (?,?,1,NOW())')
          .run(docId, userId);
      }
    }
  }
  // row = สถานะจริงหลังทำเครื่องหมายว่าอ่านแล้ว
  //   หน้าเว็บใช้อัปเดตแถวนี้ทันที ไม่ต้องรอผู้ใช้รีเฟรชเอง
  //   (เคยต้องรีเฟรชเพราะ response เดิมคืนแค่ { ok: true } ไม่มีข้อมูลให้อัปเดต)
  //   ⚠️ ไม่คืน read_at — ฐานเขียนด้วย NOW() ของ MariaDB
  //     ถ้าเอา auth.now() มาใส่จะเป็นค่าที่ไม่ได้บันทึกจริง (ต่างกันได้)
  //     และหน้าเว็บก็ไม่ได้ใช้ค่านี้อยู่แล้ว
  res.json({ ok: true, row: { id: docId, is_read: 1 } });
});

// GET /my-incoming-registered - get documents registered as incoming by current user
router.get('/my-incoming-registered', auth.requireAuth, async (req, res) => {
  const userId = req.user.id;
  const isSchool = req.user.user_group === 'school';
  const schoolCode = schoolCodeOf(req.user);
  const q = req.query.q || '';
  // แทปทะเบียนหนังสือรับ: แสดงเฉพาะรายการที่ลงทะเบียนรับหนังสือแล้วเท่านั้น (is_registered = 1)
  let sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE (d.doc_type = 'incoming' OR (d.doc_type = 'outgoing' AND d.sender_type = 'school')) AND d.is_registered = 1`;
  const params = [];
  if (isSchool) {
    // ทะเบียนของโรงเรียน = หนังสือที่ "ส่งถึงโรงเรียนนี้" — ต้องไม่หายเมื่อเปลี่ยนตัวเจ้าหน้าที่สารบัญ
    // จึงดูจาก document_school_targets (ถาวร) ด้วย ไม่ใช่แค่ school_code/to_org
    if (schoolCode) {
      sql += " AND (d.school_code = ? OR d.to_org LIKE ? OR EXISTS (SELECT 1 FROM document_school_targets t WHERE t.document_id = d.id AND t.school_code = ?))";
      params.push(schoolCode, "%" + schoolCode + "%", schoolCode);
    } else {
      // ⚠️ ไม่รู้รหัสโรงเรียน (school_code + workplace + current_school ว่างหมด)
      //    เดิมปล่อยเป็น to_org LIKE '%%' → เห็นทะเบียนหนังสือรับของ *ทุกโรงเรียน* ในประเทศ
      //    ปลอดภัยกว่า: เห็นเฉพาะฉบับที่ตัวเองเป็นผู้รับ
      sql += ' AND EXISTS (SELECT 1 FROM document_recipients r WHERE r.document_id = d.id AND r.user_id = ?)';
      params.push(userId);
    }
    // ไม่ใช่เจ้าหน้าที่สารบัญสถานศึกษา → เห็นเฉพาะรายการตั้งแต่ตัวเองเข้ามาในระบบ
    if (!await isSchoolDocClerk(req.user, schoolCode)) {
      sql += ' AND d.created_at >= ?';
      params.push(joinedAtOf(req.user));
    }
  }
  else {
    /*
     * ผู้ใช้สั่ง 4 ธ.ค. 2569: เจ้าหน้าที่ สพป. **ทุกคน** เห็นแท็บ "ทะเบียนหนังสือรับ"
     *   → แสดงรายการที่ลงทะเบียนรับแล้วทั้งของสำนักงานและของโรงเรียน (เหมือนที่สารบัญเขตเห็น)
     *   · สิทธิ์แก้ไข/ลบ ยังเป็นของ admin + เจ้าหน้าที่สารบัญเขตเท่านั้น (ดู prepareDocRows/PUT/DELETE)
     */
    sql += " AND (COALESCE(u.user_group, 'office') != 'school' OR d.sender_type = 'school')";
  }
  const yc2 = docYearClause(req.query.year); if (yc2) { sql += yc2.clause; params.push(yc2.arg); }
  // ตัวกรองกลุ่มปฏิบัติ (เช่น กลุ่มส่งเสริมการศึกษาทางไกล เทคโนโลยีสารสนเทศฯ)
  const wg1 = (req.query.workgroup || '').trim();
  if (wg1) { const sf = sangkadFilter(wg1); sql += sf.clause; params.push(...sf.args); }
  if (q) { sql += ` AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ?)`; const like = '%' + q + '%'; params.push(like, like, like, like); }
  // ซ่อนรายการที่ปลายทางฝ่ายนี้ลบออกจากทะเบียนแล้ว (document_hides) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  sql += " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = ?)";
  params.push(docRecipientParty(req.user));
  /*
   * เรียงตาม "ปีของวันที่รับ" ใหม่→เก่า แล้วตามด้วยเลขหนังสือรับล่าสุด (ค่าตัวเลขมากสุด) — ผู้ใช้สั่ง 17 ธ.ค. 2569
   *   · แก้ 28 ธ.ค. 2569: เลขหนังสือรับเริ่มนับ 1 ใหม่ทุกปี → ต้องเรียงปีใหม่ขึ้นก่อน
   *     (เลข 1/2 ของปี 2570 ต้องอยู่เหนือเลข 16199 ของปี 2569)
   *   · เลขที่เป็นตัวเลขล้วน → เรียงจากมากไปน้อยภายในปีเดียวกัน
   *   · ค่าที่ไม่ใช่ตัวเลขล้วน (เช่น "ทดสอบรับ 12/2569") → ไว้ท้ายสุด เรียงตาม id ใหม่→เก่า
   *   (frontend กลับลำดับก่อนแบ่งหน้า → หน้าสุดท้าย/หน้าที่เปิดเริ่มต้น จึงมีเลขล่าสุดอยู่บนสุด)
   */
  sql += ` ORDER BY (TRIM(COALESCE(d.reg_no, '')) REGEXP '^[0-9]+$') DESC,
                   SUBSTRING(COALESCE(NULLIF(d.date, ''), d.created_at), 1, 4) DESC,
                   CASE WHEN TRIM(COALESCE(d.reg_no, '')) REGEXP '^[0-9]+$' THEN CAST(TRIM(d.reg_no) AS UNSIGNED) ELSE 0 END DESC,
                   d.id DESC`;
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});

// GET /my-outgoing-registered - get all outgoing registered documents
router.get('/my-outgoing-registered', auth.requireAuth, async (req, res) => {
  const userId = req.user.id;
  const isSchool = req.user.user_group === 'school';
  const q = req.query.q || '';
  let sql = "SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.doc_type = 'outgoing' AND d.sender_type = 'registered'";
  const params = [];
  if (isSchool) {
    /*
     * ทะเบียนหนังสือส่งเป็นของ "โรงเรียน" ไม่ใช่ของบัญชีเจ้าหน้าที่สารบัญ
     * ────────────────────────────────────────────────────────────────
     * เดิมกรอง d.school_code = req.user.school_code ตรง ๆ ซึ่งพังได้ 2 ทาง
     *   ① บัญชีใหม่มี school_code = '' (บั๊ก regex /^d{8}/ ตอนสมัคร/อนุมัติ)
     *      → กรองด้วย '' = ไม่เห็นอะไรเลย
     *   ② รายการเก่าที่ลงทะเบียนตอน school_code ยังว่าง → school_code = ''
     *      → ไม่มีใครที่มีรหัสถูกต้องเห็นอีกเลย
     * → ใช้ schoolDocScope() (ดูคำอธิบายที่ตัวช่วยด้านบนไฟล์)
     */
    const scope = await schoolDocScope(req.user);
    sql += ' AND (' + scope.clause + ')';
    params.push(...scope.params);
    // ไม่ใช่เจ้าหน้าที่สารบัญสถานศึกษา → เห็นเฉพาะรายการตั้งแต่ตัวเองเข้ามาในระบบ
    if (!await isSchoolDocClerk(req.user, schoolCodeOf(req.user))) {
      sql += ' AND d.created_at >= ?';
      params.push(joinedAtOf(req.user));
    }
  }
  // ฝั่งสำนักงานเขต: เฉพาะรายการที่ไม่มีรหัสโรงเรียน (ของโรงเรียนเป็นของโรงเรียน)
  // (เดิมคัดด้วย d.school_code = '54020000' ซึ่งไม่มีผล เพราะรหัสนี้ถูกถอดจาก schools แล้ว
  //  และผู้ใช้ฝั่งสำนักงานไม่มี school_code → ทำให้ลงทะเบียนแล้วไม่โผล่ในทะเบียนเลย)
  // + กันรายการของโรงเรียนที่ผู้สร้างถูกลบไปแล้วหลุดมาอยู่ทะเบียนของสำนักงานเขต
  else { sql += " AND (d.school_code IS NULL OR d.school_code = '') AND COALESCE(u.user_group, 'office') != 'school'"; }
  const yc3 = docYearClause(req.query.year); if (yc3) { sql += yc3.clause; params.push(yc3.arg); }
  // ตัวกรองกลุ่มปฏิบัติ
  const wg2 = (req.query.workgroup || '').trim();
  if (wg2) { const sf = sangkadFilter(wg2); sql += sf.clause; params.push(...sf.args); }
  if (q) { sql += ' AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ?)'; const like = '%' + q + '%'; params.push(like, like, like, like); }
  // ซ่อนรายการที่ต้นทางลบออกจากรายการแล้ว (document_hides side=sender) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  sql += " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'sender' AND h.party = '')";
  sql += ' ORDER BY d.id DESC';
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});
// GET /my-orders - get order documents (คำสั่ง)
router.get('/my-orders', auth.requireAuth, async (req, res) => {
  const q = req.query.q || '';
  let sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.doc_type = 'order'`;
  const params = [];
  const yc4 = docYearClause(req.query.year); if (yc4) { sql += yc4.clause; params.push(yc4.arg); }
  const wg4 = (req.query.workgroup || '').trim(); if (wg4) { const sf = sangkadFilter(wg4); sql += sf.clause; params.push(...sf.args); }
  if (q) { sql += ` AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ? OR d.owner_group LIKE ? OR d.order_registrar LIKE ?)`; const like = '%' + q + '%'; params.push(like, like, like, like, like, like); }
  sql += ' ORDER BY d.id DESC';
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});
// GET /my-certificates - get certificate documents (หนังสือรับรอง)
router.get('/my-certificates', auth.requireAuth, async (req, res) => {
  const q = req.query.q || '';
  let sql = `SELECT d.*, u.full_name AS creator_name, u.workplace AS creator_workplace, COALESCE(u.user_group, 'office') AS creator_group FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.doc_type = 'certificate'`;
  const params = [];
  const yc5 = docYearClause(req.query.year); if (yc5) { sql += yc5.clause; params.push(yc5.arg); }
  const wg5 = (req.query.workgroup || '').trim(); if (wg5) { const sf = sangkadFilter(wg5); sql += sf.clause; params.push(...sf.args); }
  if (q) { sql += ` AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.from_org LIKE ? OR d.to_org LIKE ?)`; const like = '%' + q + '%'; params.push(like, like, like, like); }
  sql += ' ORDER BY d.id DESC';
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});
// GET /my-honors - get honor documents (เกียรติบัตร) — แนบชื่อผู้ลงนามมาด้วย
router.get('/my-honors', auth.requireAuth, async (req, res) => {
  const q = req.query.q || '';
  let sql = `SELECT d.*, u.full_name AS creator_name,
    (SELECT TRIM(COALESCE(s.title || ' ', '') || s.full_name) FROM users s WHERE s.id = TRIM(d.honor_signer)) AS signer_name
    FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.doc_type = 'honor'`;
  const params = [];
  const yc6 = docYearClause(req.query.year); if (yc6) { sql += yc6.clause; params.push(yc6.arg); }
  const wg6 = (req.query.workgroup || '').trim(); if (wg6) { const sf = sangkadFilter(wg6); sql += sf.clause; params.push(...sf.args); }
  if (q) { sql += ` AND (d.title LIKE ? OR d.doc_no LIKE ? OR d.person_name LIKE ?)`; const like = '%' + q + '%'; params.push(like, like, like); }
  sql += ' ORDER BY d.id DESC';
  const docs = await db.prepare(sql).all(...params);
  res.json({ documents: await prepareDocRows(docs, req) });
});

router.get('/workplace-groups', auth.requireAuth, async (req, res) => {
  const groups = await db.prepare("SELECT DISTINCT workplace FROM users WHERE workplace IS NOT NULL AND workplace != '' AND user_group = 'office' ORDER BY workplace").all();
  res.json({ groups: groups.map(g => g.workplace) });
});

/* ---------- ผู้ดูแลระบบ: วันหยุดราชการ (ผู้ใช้สั่ง 28 ธ.ค. 2569) ---------- */
// GET /holidays?year=2570 (พ.ศ.) → รายการวันหยุดราชการของปีนั้น (ไม่รวมเสาร์–อาทิตย์)
router.get('/holidays', auth.requireAdmin, async (req, res) => {
  const yearBE = Number(req.query.year) || getCurrentYearBE();
  if (!Number.isInteger(yearBE) || yearBE < 2400 || yearBE > 2700) {
    return res.status(400).json({ error: 'ปี พ.ศ. ไม่ถูกต้อง' });
  }
  const rows = await holidays.listByYearBE(yearBE);
  res.json({
    year: yearBE,
    holidays: rows.map((r) => ({ id: Number(r.id), date: String(r.date), name: String(r.name) })),
    weekendsAreHolidays: true,
  });
});

// POST /holidays { date: 'YYYY-MM-DD', name } → เพิ่มวันหยุดราชการ (admin)
router.post('/holidays', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const date = String(b.date || '').trim();
  const name = String(b.name || '').trim().slice(0, 200);
  if (!holidays.isValidIsoDate(date)) return res.status(400).json({ error: 'วันที่ไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)' });
  if (holidays.isWeekendDate(date)) {
    return res.status(400).json({ error: 'วันเสาร์–อาทิตย์เป็นวันหยุดปกติอยู่แล้ว ไม่ต้องเพิ่มในรายการวันหยุดราชการ' });
  }
  if (!name) return res.status(400).json({ error: 'กรุณากรอกชื่อวันหยุด' });
  const dup = await db.prepare('SELECT id FROM holidays WHERE date = ?').get(date);
  if (dup) return res.status(409).json({ error: `วันที่ ${date} ถูกกำหนดเป็นวันหยุดอยู่แล้ว` });
  try {
    const info = await db.prepare('INSERT INTO holidays (date, name, created_by) VALUES (?,?,?)').run(date, name, req.user.id);
    res.json({
      ok: true,
      message: 'เพิ่มวันหยุดราชการเรียบร้อย',
      holiday: { id: Number(info.insertId), date, name },
    });
  } catch (e) {
    if (e && /Duplicate|ER_DUP/i.test(String(e.code || e.message || ''))) {
      return res.status(409).json({ error: `วันที่ ${date} ถูกกำหนดเป็นวันหยุดอยู่แล้ว` });
    }
    throw e;
  }
});

// PUT /holidays/:id { name } → แก้ไขชื่อวันหยุด (admin)
router.put('/holidays/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM holidays WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบวันหยุดราชการ' });
  const name = String((req.body || {}).name || '').trim().slice(0, 200);
  if (!name) return res.status(400).json({ error: 'กรุณากรอกชื่อวันหยุด' });
  await db.prepare('UPDATE holidays SET name = ? WHERE id = ?').run(name, id);
  res.json({ ok: true, message: 'แก้ไขวันหยุดราชการเรียบร้อย', holiday: { id, date: String(row.date), name } });
});

// DELETE /holidays/:id → ลบวันหยุดราชการ (admin)
router.delete('/holidays/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id FROM holidays WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบวันหยุดราชการ' });
  await db.prepare('DELETE FROM holidays WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบวันหยุดราชการเรียบร้อย' });
});

/* ---------- ผู้ดูแลระบบ: ความปลอดภัย & สำรองข้อมูล (เรียกสคริปต์ใน scripts/) ---------- */
let maintenanceBusy = '';

function maintenanceLock(name, res) {
  if (maintenanceBusy) {
    res.status(409).json({ error: `มีงาน "${maintenanceBusy}" กำลังทำงานอยู่ กรุณารอให้เสร็จก่อน` });
    return false;
  }
  maintenanceBusy = name;
  return true;
}
function maintenanceUnlock() { maintenanceBusy = ''; }

function maintenanceOverviewSafe() {
  const ov = maintenance.overview();
  delete ov.appDir;
  delete ov.webDir;
  delete ov.manifestPath;
  return { ...ov, busy: maintenanceBusy || null };
}

router.get('/maintenance/status', auth.requireAdmin, async (req, res) => {
  res.json(maintenanceOverviewSafe());
});

router.post('/maintenance/backup', auth.requireAdmin, async (req, res) => {
  if (!maintenanceLock('สำรองข้อมูล', res)) return;
  try {
    const result = await maintenance.runScript('backup.sh', ['--label', 'manual-ui'], { timeoutMs: 5 * 60 * 1000 });
    const ov = maintenanceOverviewSafe();
    res.json({
      ok: result.ok,
      message: result.ok ? 'สำรองข้อมูลเรียบร้อยแล้ว' : 'สำรองข้อมูลไม่สำเร็จ — ดูรายละเอียดด้านล่าง',
      result,
      backups: ov.backups,
      latestBackup: ov.latestBackup,
      report: ov.report,
      dryRun: ov.dryRun,
    });
  } catch (e) {
    res.status(500).json({ error: 'สำรองข้อมูลไม่สำเร็จ: ' + e.message });
  } finally {
    maintenanceUnlock();
  }
});

router.post('/maintenance/security-check', auth.requireAdmin, async (req, res) => {
  if (!maintenanceLock('ตรวจความปลอดภัย', res)) return;
  try {
    const online = !!(req.body && req.body.online === true);
    const args = online ? ['--url', maintenance.siteUrl()] : [];
    const result = await maintenance.runScript('security-check.sh', args, { timeoutMs: 2 * 60 * 1000 });
    res.json({
      ok: result.ok,
      message: result.ok ? 'ตรวจสอบผ่าน — ไม่พบสิ่งที่ต้องแก้ไข' : 'พบสิ่งที่ควรตรวจสอบ — ดูรายละเอียดด้านล่าง',
      result,
      online,
      url: online ? maintenance.siteUrl() : null,
      dryRun: maintenance.dryRun(),
    });
  } catch (e) {
    res.status(500).json({ error: 'ตรวจความปลอดภัยไม่สำเร็จ: ' + e.message });
  } finally {
    maintenanceUnlock();
  }
});

router.post('/maintenance/incident-scan', auth.requireAdmin, async (req, res) => {
  if (!maintenanceLock('ตรวจเหตุฉุกเฉิน', res)) return;
  try {
    const result = await maintenance.runScript('incident-scan.sh', [], { timeoutMs: 3 * 60 * 1000 });
    if (!result.dryRun) {
      try {
        maintenance.writeIncidentReport([
          `date: ${new Date().toISOString()}`,
          result.timedOut ? 'timed_out: yes' : '',
          result.stdout ? result.stdout.trim() : '(ไม่มี stdout)',
          result.stderr ? '--- STDERR ---\n' + result.stderr.trim() : '',
        ].filter(Boolean).join('\n'));
      } catch (e) { /* ignore */ }
    }
    let notified = 0;
    if (!result.ok && !result.dryRun && result.code !== 127) {
      try { notified = await telegram.notifyIncidentScan(result); } catch (e) { notified = 0; }
    }
    res.json({
      ok: result.ok,
      message: result.ok
        ? 'ตรวจเหตุฉุกเฉินผ่าน — ไม่พบสิ่งที่ผิดปกติ'
        : 'พบสิ่งที่ต้องตรวจสอบ — ดูรายละเอียดด้านล่าง' +
          (notified ? ` (แจ้งเตือน Telegram แล้ว ${notified} คน)` : ''),
      notified,
      result,
      incidentReport: maintenance.readIncidentReport(),
      dryRun: maintenance.dryRun(),
    });
  } catch (e) {
    res.status(500).json({ error: 'ตรวจเหตุฉุกเฉินไม่สำเร็จ: ' + e.message });
  } finally {
    maintenanceUnlock();
  }
});

router.post('/maintenance/rollback', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const snapshot = String(b.snapshot || '').trim();
  if (!maintenance.isValidSnapshotName(snapshot)) {
    return res.status(400).json({ error: 'ชื่อชุดสำรองไม่ถูกต้อง' });
  }
  const mode = maintenance.normalizeMode(b.mode);
  if (!mode) return res.status(400).json({ error: 'กรุณาเลือกโหมดการย้อนกลับให้ถูกต้อง' });
  if (snapshot !== 'latest' && !maintenance.listBackups().some((x) => x.name === snapshot)) {
    return res.status(400).json({ error: 'ไม่พบชุดสำรองที่เลือก' });
  }
  if (String(b.confirm || '') !== 'ROLLBACK') {
    return res.status(400).json({ error: 'กรุณายืนยันการย้อนกลับ (ต้องส่ง confirm = ROLLBACK)' });
  }
  if (!maintenanceLock('ย้อนกลับระบบ', res)) return;
  try {
    const args = [
      '--snapshot', snapshot,
      mode === 'all' ? '--all' : (mode === 'data' ? '--data-only' : '--code-only'),
      '--yes', '--no-restart',
    ];
    if (b.withEnv === true) args.push('--with-env');
    const result = await maintenance.runScript('rollback.sh', args, { timeoutMs: 10 * 60 * 1000 });
    const ov = maintenanceOverviewSafe();
    let restarting = false;
    if (result.ok) restarting = maintenance.schedulePm2Restart(2500);
    res.json({
      ok: result.ok,
      message: result.ok
        ? (restarting ? 'ย้อนกลับสำเร็จ — ระบบจะรีสตาร์ทเซิร์ฟเวอร์ภายใน 2 วินาที' : 'ย้อนกลับสำเร็จ')
        : 'ย้อนกลับไม่สำเร็จ — ดูรายละเอียดด้านล่าง',
      restarting,
      result,
      backups: ov.backups,
      latestBackup: ov.latestBackup,
      report: ov.report,
      dryRun: ov.dryRun,
    });
  } catch (e) {
    res.status(500).json({ error: 'ย้อนกลับระบบไม่สำเร็จ: ' + e.message });
  } finally {
    maintenanceUnlock();
  }
});

router.delete('/maintenance/backups/:name', auth.requireAdmin, async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!maintenance.isValidSnapshotName(name) || name === 'latest') {
    return res.status(400).json({ error: 'ชื่อชุดสำรองไม่ถูกต้อง (ไม่สามารถลบ latest ได้)' });
  }
  if (!maintenance.listBackups().some((x) => x.name === name)) {
    return res.status(404).json({ error: 'ไม่พบชุดสำรองที่ต้องการลบ' });
  }
  if (!maintenanceLock('ลบชุดสำรอง', res)) return;
  try {
    const del = maintenance.deleteBackup(name);
    if (!del.ok) return res.status(del.code || 400).json({ error: del.error || 'ลบชุดสำรองไม่สำเร็จ' });
    const ov = maintenanceOverviewSafe();
    res.json({
      ok: true,
      message: `ลบชุดสำรอง ${name} แล้ว (เหลือ ${del.remaining} ชุด)`,
      deleted: name,
      latestBackup: del.latestBackup,
      backups: ov.backups,
      report: ov.report,
    });
  } catch (e) {
    res.status(500).json({ error: 'ลบชุดสำรองไม่สำเร็จ: ' + e.message });
  } finally {
    maintenanceUnlock();
  }
});

router.post('/maintenance/clear-sessions', auth.requireAdmin, async (req, res) => {
  try {
    const keep = req.sessionToken || '';
    const cnt = await db.prepare('SELECT COUNT(*) c FROM sessions WHERE token <> ?').get(keep);
    const n = Number(cnt && cnt.c) || 0;
    await db.prepare('DELETE FROM sessions WHERE token <> ?').run(keep);
    try {
      await db.prepare('DELETE FROM document_unlocks WHERE session_token <> ?').run(keep);
    } catch (e) { /* ตารางอาจไม่มีในบางเวอร์ชัน */ }
    res.json({ ok: true, deleted: n, message: `ออกจากระบบทุกเครื่องอื่นแล้ว ${n} รายการ (คงเซสชันเครื่องนี้ไว้)` });
  } catch (e) {
    res.status(500).json({ error: 'ล้างเซสชันไม่สำเร็จ: ' + e.message });
  }
});

// ห่อ router เพื่อจับ error จาก async handler (Express 4 ไม่ catch promise เอง)
const { wrapRouter } = require('../lib/async-route');
module.exports = wrapRouter(router);
