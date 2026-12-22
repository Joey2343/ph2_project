'use strict';
const path = require('path');
const { schoolCodeOf } = require('../lib/school-code');
function getSchoolPrefix(req) {
  const code = schoolCodeOf(req.user);
  if (code) return code + '/';
  return '';
}

const express = require('express');
const fs = require('fs');
const db = require('../db');
const auth = require('../lib/auth');
const { uploadTravel, uploadLeaves, uploadMemos, uploadErrorHandler, deleteUploadedFile } = require('../lib/uploads');
const { applyYearFilter } = require('../lib/year-filter');
const { createDynamicUpload } = require('../lib/uploads');
// อัปโหลดแบบแยกโฟลเดอร์ตามรหัสหน่วยงาน (school_code) — ต้องตรงกับ path ที่บันทึกใน DB (getSchoolPrefix)
const uploadMemosDyn  = createDynamicUpload('memos',  { fileSize: 5 * 1024 * 1024, fieldSize: 8 * 1024 * 1024 });
const uploadTravelDyn = createDynamicUpload('travel');
const uploadLeavesDyn = createDynamicUpload('leaves');
const simdate = require('../lib/simdate');
const approvals = require('../lib/approvals');
const telegram = require('../lib/telegram');
const htmlText = require('../lib/html-text');
const staffSort = require('../lib/staff-sort');
const userSnapshot = require('../lib/user-snapshot');

const router = express.Router();

/** ปี พ.ศ. ปัจจุบัน */
function getYearBE() {
  return simdate.todayISO().slice(0, 4) - 0 + 543;
}

/** ปีงบประมาณ พ.ศ. (ตุลาคม - กันยายน) เช่น ต.ค.2569 → ปีงบประมาณ 2570 */
function getFiscalYearBE() {
  const now = simdate.todayISO(); // YYYY-MM-DD (วันจำลองเมื่อเปิดโหมดจำลอง)
  const month = Number(now.slice(5, 7)); // 1=Jan
  const yearBE = Number(now.slice(0, 4)) + 543;
  return month >= 10 ? yearBE + 1 : yearBE; // >= ต.ค. = ปี+1
}

/** สร้างเลขที่อัตโนมัติต่อปี เช่น 001/2569 */
async function nextDocNo(table, idCol, yearBE, schoolCode) {
  if (!yearBE) yearBE = getYearBE();
  var whereClause = "WHERE " + idCol + " LIKE ?";
  var args = ["%/" + yearBE];
  if (schoolCode) { whereClause += " AND user_id IN (SELECT id FROM users WHERE school_code = ?)"; args.push(schoolCode); }
  var query = "SELECT " + idCol + " AS no FROM " + table + " " + whereClause;
  const rows = await db.prepare(query).all(...args);
  let max = 0;
  for (const r of rows) {
    var m = String(r.no).match(/^([0-9]+)/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return (max + 1) + "/" + yearBE;
}

/** ปีงบประมาณ สำหรับ leave (ต.ค. - ก.ย.) */
function leaveFiscalYearBE() {
  return getFiscalYearBE();
}

/** สร้างเลขที่คำขอลาแยกตามประเภทการลา — ลาป่วย/ลากิจ/ลาคลอด และ ลาพักผ่อน รันเลขของตัวเอง ไม่รันต่อกัน
 *  เมนูขออนุญาตลานับปีงบประมาณ (1 ต.ค. - 30 ก.ย.) — เลขเริ่ม 1 ใหม่ทุกวันที่ 1 ต.ค. */
async function nextLeaveNo(leaveType) {
  const yearBE = getFiscalYearBE();
  const rows = await db.prepare("SELECT leave_no AS no FROM leave_requests WHERE leave_type = ? AND leave_no LIKE ?").all(leaveType, '%/' + yearBE);
  let max = 0;
  for (const r of rows) {
    var m = String(r.no).match(/^([0-9]+)/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return (max + 1) + '/' + yearBE;
}

function canEdit(user, row) {
  return user.role === 'admin' || row.user_id === user.id;
}

/**
 * ตรวจ/สร้างชุดค่า chosen_level1/2/3 ที่ admin จะแก้ในคำขอลา (22 ธ.ค. 2569)
 *   · เปลี่ยนได้เฉพาะขั้นที่ยังไม่มีใน approval_data และคำขอยัง pending
 *   · ต้องอยู่ในรายชื่อคอลัมน์ของกลุ่มผู้ขอ
 * @returns {{error?:string, code?:number, patch?:{1:number,2:number,3:number}}}
 */
async function leaveChosenPatchForAdmin(row, b, doneLevels) {
  const key = await requesterApproverKey(row.user_id);
  const scope = key === 'leave_approvers_school' ? 'school' : 'office';
  const nextChosen = {
    1: Number(row.chosen_level1_id) || 0,
    2: Number(row.chosen_level2_id) || 0,
    3: Number(row.chosen_level3_id) || 0,
  };
  let err = null;
  for (const lv of [1, 2, 3]) {
    const field = 'chosen_level' + lv + '_id';
    if (b[field] === undefined) continue;
    const wantId = Number(b[field]) || 0;
    if (wantId === nextChosen[lv]) continue;
    if (doneLevels.has(lv)) {
      err = { code: 400, error: `ขั้นที่ ${lv} อนุมัติแล้ว ไม่สามารถเปลี่ยนผู้อนุมัติของขั้นนี้ได้ (การอนุมัติเดิมยังคงอยู่)` };
      break;
    }
    if (row.status !== 'pending') {
      err = { code: 403, error: 'เปลี่ยนผู้อนุมัติได้เฉพาะคำขอที่ยังรออนุมัติเท่านั้น' };
      break;
    }
    if (wantId) {
      const candidates = await approvals.leaveApproverCandidates(scope, lv);
      if (!candidates.some((c) => Number(c.id) === wantId)) {
        err = { code: 400, error: 'ผู้อนุมัติที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' };
        break;
      }
    }
    nextChosen[lv] = wantId;
  }
  if (err) return err;
  return { patch: nextChosen };
}

function daysBetween(from, to) {
  const a = new Date(from), b = new Date(to);
  if (isNaN(a) || isNaN(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

/**
 * วันที่ไปราชการที่ผู้ใช้ติ๊กในปฏิทิน (form_data.dates) — ผู้ใช้สั่ง 5 พ.ย. 2569
 *   รับได้ทั้ง array และค่าเดียว · ตัดค่าซ้ำ/รูปแบบผิด · เรียงจากน้อยไปมาก
 *   คืน [] ถ้าไม่มีข้อมูล (ข้อมูลเก่าที่เก็บแต่ช่วงวันที่)
 */
function normalizeTravelDates(v) {
  if (!Array.isArray(v)) return [];
  const out = new Set();
  for (const x of v) {
    const s = String(x || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out.add(s);
  }
  return [...out].sort();
}

// ---------- เมนู 6: บันทึกข้อความ ----------
/** แปลง JSON รายการไฟล์ (จากคอลัมน์ ref_files/enc_files/draft_file) เป็น array — รองรับทั้ง array และ object เดียว */
function parseMemoFiles(data) {
  try {
    const d = JSON.parse(data || 'null');
    if (Array.isArray(d)) return d;
    if (d && d.file) return [d]; // ร่างหนังสือส่งเก็บเป็น object เดียว
    return [];
  } catch (e) {
    return [];
  }
}

/** ลบไฟล์แนบทั้งหมดของบันทึกข้อความออกจากดิสก์ */
function deleteMemoFiles(row) {
  const files = [
    ...parseMemoFiles(row.ref_files),
    ...parseMemoFiles(row.enc_files),
    ...parseMemoFiles(row.draft_file),
  ].map((f) => (typeof f === 'string' ? f : (f && f.file) || ''));
  for (const f of files) {
    if (f) deleteUploadedFile(f);
  }
  if (row.attachment) deleteUploadedFile(row.attachment);
}

/** จับคู่ไฟล์ที่อัปโหลดกับชื่อไฟล์ที่ผู้ใช้พิมพ์ (array ตามลำดับ) */
function buildFileList(req, fileArr, namesRaw) {
  const arr = Array.isArray(fileArr) ? fileArr : (fileArr ? [fileArr] : []);
  let names = [];
  try { names = JSON.parse(namesRaw || '[]'); } catch (e) { names = []; }
  if (!Array.isArray(names)) names = [];
  return arr.map((f, i) => ({
    file: getSchoolPrefix(req) + 'memos/' + f.filename,
    name: String(names[i] || '').trim() || f.originalname,
  }));
}

/** จำนวนขั้นการอนุมัติของบันทึกข้อความนี้ = จำนวนขั้นใน chain (snapshot ณ เวลาส่ง) */
async function memoRequired(row) {
  let chain = null;
  try { chain = JSON.parse(row.approval_chain || '[]'); } catch (e) { chain = null; }
  if (Array.isArray(chain) && chain.length) {
    return Math.max(...chain.map((x) => Number(x.level) || 0));
  }
  // fallback: นับขั้นที่มีผู้ได้รับมอบหมายในปัจจุบัน (สายของผู้จัดทำ)
  const ap = await memoChainFor(row.user_id);
  return [1, 2, 3].filter((l) => (ap[l] || []).length).length || 1;
}

/** สายการอนุมัติบันทึกข้อความของบุคคลหนึ่ง: { 1: [approverId], 2: [...], 3: [...] } (รายบุคคล + fallback ลำดับรวม) */
async function memoChainFor(staffId) {
  const per = await approvals.getMemoApproversPerPerson();
  const flat = await approvals.getSystemApprovers('memo');
  const out = { 1: [], 2: [], 3: [] };
  for (const lv of ['1', '2', '3']) {
    const v = Number((per[lv] || {})[String(staffId)]) || 0;
    out[lv] = v ? [v] : (flat[lv] || []).slice();
  }
  return out;
}

/** ผู้มีสิทธิ์ขั้นที่ level ของบันทึกข้อความนี้ (จาก chain snapshot ณ เวลาส่ง หรือ config ปัจจุบัน) */
async function memoLevelIds(row, level) {
  let chain = null;
  try { chain = JSON.parse(row.approval_chain || '[]'); } catch (e) { chain = null; }
  if (Array.isArray(chain) && chain.length) {
    const lv = chain.find((x) => Number(x.level) === level);
    if (lv && Array.isArray(lv.ids) && lv.ids.length) return lv.ids.map(Number);
  }
  // fallback: สายของผู้จัดทำ (รายบุคคล)
  return (await memoChainFor(row.user_id))[level] || [];
}

/**
 * รายชื่อผู้ที่ถูกกำหนดเป็นผู้อนุมัติขั้นที่ level ในหน้า "+ เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ)"
 *   = ทุกคนที่ปรากฏในคอลัมน์ขั้นนั้น (ไม่จำกัดเฉพาะสายของผู้จัดทำ) + ลำดับรวมเดิม
 *
 * ใช้เป็นตัวเลือกในช่อง "เรียนเสนอ" (ขั้น 1 → 2) / "ผ่านเรื่อง/เสนอต่อ" (ขั้น 2 → 3)
 * เมื่อผู้ตรวจเลือกคนไหน ระบบส่งเรื่องไปที่คนนั้น (next_approver_id) — ผู้ใช้สั่ง 27 พ.ย. 2569
 */
async function memoLevelCandidates(level) {
  const per = await approvals.getMemoApproversPerPerson();
  const flat = await approvals.getSystemApprovers('memo');
  const ids = new Set();
  for (const v of Object.values(per[level] || {})) {
    const n = Number(v) || 0;
    if (n > 0) ids.add(n);
  }
  for (const v of (flat[level] || [])) {
    const n = Number(v) || 0;
    if (n > 0) ids.add(n);
  }
  return [...ids];
}

/** ผู้ใช้พิจารณาบันทึกข้อความนี้ได้หรือไม่ (ผู้อนุมัติขั้นที่กำลังรอ หรือผู้ที่ถูกเรียนเสนอเลือกไว้) */
async function canDecideMemo(user, row, nextLevel) {
  // รายบุคคล: ต้องเป็นผู้อนุมัติของ "ผู้จัดทำ" ณ ขั้นนั้้น (หรือถูกส่งต่อเจาะจงถึง)
  if (await approvals.canApproveMemoFor(user, row.user_id, nextLevel)) return true;
  return !!(row.next_approver_id && Number(row.next_approver_id) === user.id);
}

/* ─────────────────────────────────────────────────────────────────────────
 * ข้ามขั้นที่ 1 เมื่อ "ผู้จัดทำ" เป็นผู้อนุมัติขั้นที่ 1 เสียเอง (ผู้ใช้สั่ง 1 ธ.ค. 2569)
 *
 *   หน้า "+ เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ)" → คอลัมน์ขั้นที่ 1 คือรายชื่อผู้อนุมัติขั้นต้น
 *   ถ้าคนที่มีชื่อในคอลัมน์นั้นเป็นคนเขียนบันทึกข้อความเอง → เขาไม่มีทางอนุมัติเรื่องของตัวเอง
 *   ระบบจึงข้ามขั้นที่ 1 แล้วเริ่มพิจารณาที่ขั้นที่ 2 (เลือกผู้รับในช่อง "ส่งบันทึกข้อความถึง")
 * ───────────────────────────────────────────────────────────────────────── */

/** chain snapshot ของบันทึกข้อความ (array ของ { level, ids }) */
function memoChainOf(row) {
  try {
    const arr = JSON.parse(row.approval_chain || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

/**
 * ขั้นเริ่มต้นของบันทึกข้อความ = ขั้นแรกที่มีผู้อนุมัติใน chain
 *   (ขั้นที่ `ids` ว่าง = ข้าม — เช่นผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง)
 */
function memoStartLevel(row) {
  const withIds = memoChainOf(row)
    .filter((x) => Array.isArray(x.ids) && x.ids.length)
    .map((x) => Number(x.level) || 0)
    .filter((n) => n > 0);
  return withIds.length ? Math.min(...withIds) : 1;
}

/** ขั้นถัดไปที่ต้องพิจารณา (เริ่มที่ขั้นของ chain ไม่ใช่ 1 เสมอ) */
function memoNextLevel(row) {
  const arr = approvals.parseApprovals(row.approval_data);
  if (arr.length) return Math.max(...arr.map((a) => Number(a.level) || 0)) + 1;
  return memoStartLevel(row);
}

/**
 * ผู้ใช้คนนี้เป็น "ผู้อนุมัติขั้นที่ 1" ในหน้า + เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ) หรือไม่
 *   = มีชื่ออยู่ในคอลัมน์ขั้นที่ 1 (ของใครก็ได้) หรืออยู่ในลำดับรวมขั้นที่ 1
 */
async function memoIsLevel1Approver(userId) {
  const id = Number(userId) || 0;
  if (!id) return false;
  const per = await approvals.getMemoApproversPerPerson();
  if (Object.values(per['1'] || {}).some((v) => Number(v) === id)) return true;
  const flat = await approvals.getSystemApprovers('memo');
  return (flat['1'] || []).map(Number).includes(id);
}

/**
 * สร้าง chain snapshot ของผู้จัดทำ + ข้ามขั้นที่ 1 เมื่อผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง
 * @returns {{ chain: Array<{level:number, ids:number[], skipped?:boolean}>, skip: boolean }}
 */
async function memoBuildChain(staffId) {
  const ap = await memoChainFor(staffId);
  const chain = [1, 2, 3].filter((l) => (ap[l] || []).length).map((l) => ({ level: l, ids: ap[l].map(Number) }));
  // ข้ามได้เฉพาะเมื่อมีผู้อนุมัติขั้นที่ 2 ให้รับเรื่องต่อ (ไม่งั้นเรื่องจะค้าง)
  const skip = (await memoIsLevel1Approver(staffId)) && (ap[2] || []).length > 0;
  if (skip) {
    const i = chain.findIndex((x) => Number(x.level) === 1);
    if (i >= 0) chain[i] = { level: 1, ids: [], skipped: true };
  }
  return { chain, skip };
}

/** id ของผู้รับที่เลือกในช่อง "ส่งบันทึกข้อความถึง" (JSON array) */
function memoSendToId(json) {
  try {
    const arr = JSON.parse(json || '[]');
    if (Array.isArray(arr) && arr.length) return Number(arr[0].id) || 0;
  } catch (e) { /* ignore */ }
  return 0;
}

/** ตัวเลือกในส่วน ปฏิบัติราชการ/รักษาราชการแทน (ขั้นที่ 2) — ติ๊กได้หลายช่อง */
const MEMO_ACT_CHOICES = ['ทราบ', 'ลงนามแล้ว', 'อนุญาต', 'ไม่อนุญาต', 'อนุมัติ', 'ไม่อนุมัติ', 'ชอบ/ให้ดำเนินการตามเสนอ'];

/** เลขที่หนังสือนี้ยังว่าง (ไม่มีบันทึกอื่นใช้) หรือไม่ */
async function docNoAvailable(table, idCol, no) {
  if (!no) return false;
  return !await db.prepare(`SELECT 1 FROM ${table} WHERE ${idCol} = ?`).get(no);
}

// เลขที่อัตโนมัติ (ที่) สำหรับบันทึกข้อความถัดไป — แสดงในฟอร์ม แก้ไขไม่ได้
router.get('/memos/next-no', auth.requireAuth, async (req, res) => {
  const isSchool = req.user.user_group === 'school';
  const schoolCode = schoolCodeOf(req.user);
  if (schoolCode) {
    var rows = await db.prepare("SELECT doc_no FROM memos WHERE user_id IN (SELECT id FROM users WHERE school_code = ?)").all(schoolCode);
    var max = 0;
    for (var r of rows) {
      var m = String(r.doc_no || '').match(/^([0-9]+)/);
      if (m) { var v = parseInt(m[0], 10); if (v > max) max = v; }
    }
    res.json({ next: String(max + 1) });
  } else {
    res.json({ next: await nextDocNo('memos', 'doc_no') });
  }
});

// ลำดับขั้นการส่งบันทึกข้อความ (admin กำหนดชื่อผู้รับในช่อง ส่งบันทึกข้อความถึง)
router.get('/memo/approvers', auth.requireAuth, async (req, res) => {
  const approvers = await approvals.getSystemApprovers('memo');
  // แผนที่รายบุคคล: approvers[level][staffId] = approverId
  let perPerson = await approvals.getMemoApproversPerPerson();
  // เฉพาะเจ้าหน้าที่ฝั่งสำนักงานเขต — ไม่รวมเจ้าหน้าที่สถานศึกษา
  // แยกด้วย user_group ไม่ใช่รหัสโรงเรียน (รหัสสำนักงานเขตถูกถอดจาก schools ไปแล้ว)
  // ⚠️ เดิม ORDER BY full_name (A-Z ไทย) ไม่ตรงกับหน้าเจ้าหน้าที่
  const staff = staffSort.sortStaff(await db.prepare(`SELECT id, title, full_name, first_name, last_name,
             position, workplace, staff_no, user_group, school_code, current_school, role
     FROM users WHERE status = 'active' AND COALESCE(user_group, 'office') = 'office'`).all(), 'office');
  // ยังไม่เคยบันทึกรายบุคคล → ใช้ค่า effective จากลำดับรวมเดิม (คนแรกของแต่ละขั้น) ให้ทุกคน เพื่อไม่ให้ตารางว่าง
  const hasPer = ['1', '2', '3'].some((lv) => Object.keys(perPerson[lv] || {}).length);
  if (!hasPer) {
    perPerson = { 1: {}, 2: {}, 3: {} };
    for (const lv of ['1', '2', '3']) {
      const first = (approvers[lv] || [])[0];
      if (first) staff.forEach((u) => { perPerson[lv][String(u.id)] = first; });
    }
  }
  res.json({ approvers, perPerson, staff });
});

router.put('/memo/approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  // รูปแบบรายบุคคล: { 1: { staffId: approverId }, 2: {...}, 3: {...} } — แต่ละคนเลือกสายอนุมัติของตัวเองได้อิสระ
  const toMap = (v) => {
    const out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const k in v) { const sid = Number(k), aid = Number(v[k]); if (sid > 0 && aid > 0) out[String(sid)] = aid; }
    }
    return out;
  };
  const per = { 1: toMap(b['1'] || b.per1), 2: toMap(b['2'] || b.per2), 3: toMap(b['3'] || b.per3) };
  // ตรวจว่าทุก id เป็นเจ้าหน้าที่ฝั่งสำนักงานเขตที่ active เท่านั้น
  const all = [...new Set([...Object.keys(per[1]), ...Object.keys(per[2]), ...Object.keys(per[3]).concat(Object.values(per[3]))].map(Number).concat(Object.values(per[1]), Object.values(per[2])))];
  if (all.length) {
    const rows = await db.prepare(`SELECT id FROM users WHERE id IN (${all.map(() => '?').join(',')}) AND status = 'active' AND COALESCE(user_group, 'office') = 'office'`).all(...all);
    const valid = new Set(rows.map((r) => r.id));
    for (const lv of ['1', '2', '3']) {
      for (const sid in per[lv]) {
        if (!valid.has(Number(sid)) || !valid.has(Number(per[lv][sid]))) delete per[lv][sid];
      }
    }
  }
  // รวมเป็นลำดับรวม (สำหรับ fallback/telegram) จากชุดผู้อนุมัติทั้งหมด
  const flat = { 1: [...new Set(Object.values(per[1]))], 2: [...new Set(Object.values(per[2]))], 3: [...new Set(Object.values(per[3]))] };
  await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'memo_approvers'").run(JSON.stringify({ per, flat }));
  res.json({ ok: true, message: 'บันทึกลำดับขั้นการส่งบันทึกข้อความเรียบร้อย' });
});

router.get('/memos', auth.requireAuth, async (req, res) => {
  const { status, q, mine, year } = req.query;
  // ทุกคนมองเห็นบันทึกข้อความของทุกคน (แก้ไขได้เฉพาะของตัวเอง ตรวจในฝั่งหน้าเว็บ)
  // ระบุคอลัมน์ชัดเจน (กัน u.title ชนกับ m.title) — maker_title คือคำนำหน้าชื่อของผู้จัดทำ
  let sql = `SELECT m.id, m.doc_no, m.user_id, m.title, m.content, m.date, m.status, m.attachment, m.office,
                    m.urgency, m.to_text, m.ref_files, m.enc_files, m.draft_file, m.send_to, m.created_at,
                    m.approval_level, m.approval_data, m.approval_chain, m.note, m.revision_note, m.decided_at, m.next_approver_id, m.requester_snapshot,
                    u.title AS maker_title, u.full_name, u.first_name, u.last_name, u.username,
                    u.position AS maker_position, u.signature AS maker_signature
             FROM memos m LEFT JOIN users u ON u.id = m.user_id WHERE 1=1`;
  const args = [];
  // ปุ่ม "บันทึกข้อความของฉัน" — กรองเฉพาะของตัวเอง
  if (mine === '1') { sql += ' AND m.user_id = ?'; args.push(req.user.id); }
  if (status && status !== 'myapprove') { sql += ' AND m.status = ?'; args.push(status); }
  if (q) { sql += ' AND (m.title LIKE ? OR m.content LIKE ? OR m.doc_no LIKE ?)'; const p = `%${q}%`; args.push(p, p, p); }
  sql = applyYearFilter(sql, args, 'm.date', year);
  sql += ' ORDER BY m.id DESC';
  let rows = await db.prepare(sql).all(...args);
  // ฟิลเตอร์ "รอการอนุมัติของฉัน" — เฉพาะรายการที่กำลังรอขั้นที่ฉันได้รับมอบหมาย (อ้างอิง chain ณ เวลาส่ง)
  if (status === 'myapprove') {
    rows = rows.filter(async (r) => {
      if (r.status !== 'submitted') return false;
      // ขั้นถัดไปตาม chain snapshot (บันทึกที่ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 จะเริ่มที่ขั้นที่ 2)
      const next = memoNextLevel(r);
      // ส่งต่อเฉพาะเจาะจง (เรียนเสนอจากขั้นที่ 1) → เฉพาะผู้ที่ถูกเลือก (และ admin) เห็นเป็นงานรออนุมัติ
      if (r.next_approver_id) {
        return Number(r.next_approver_id) === req.user.id || req.user.role === 'admin';
      }
      // สายรายบุคคล: ต้องเป็นผู้อนุมัติของ "ผู้จัดทำ" ณ ขั้นถัดไป
      return await approvals.canApproveMemoFor(req.user, r.user_id, next);
    });
  }
  // ⚠️ ห้าม map(async ...) ตรง ๆ แล้วส่งเข้า res.json
  // เพราะแต่ละ element จะเป็น Promise → JSON.stringify ได้ [{}]
  // ผู้ใช้จะเห็นแถวว่างเปล่า กดลบ/แก้ไขไม่ได้ เพราะไม่มี id
  // (เคยเกิดจริง: หน้าบันทึกข้อความแสดงแถวเปล่า 1 รายการ และลบไม่ได้)
  const out = await Promise.all(rows.map(async (r) => {
    // ผู้จัดทำถูกลบ/เปลี่ยนชื่อ-ลายเซ็นภายหลัง → ใช้ snapshot ณ เวลาที่เขียน
    userSnapshot.applyRequesterSnapshot(r, userSnapshot.MEMO_MAPPING);
    return {
      ...r,
      required_levels: await memoRequired(r),
      approvals: approvals.parseApprovals(r.approval_data),
      // ขั้นเริ่มต้น/ขั้นถัดไป — บันทึกที่ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง จะเริ่มที่ขั้นที่ 2
      start_level: memoStartLevel(r),
      next_level: memoNextLevel(r),
    };
  }));
  res.json({ memos: out });
});

const memoUpload = uploadMemosDyn.fields([
  { name: 'ref_files', maxCount: 10 },
  { name: 'enc_files', maxCount: 10 },
  { name: 'draft_file', maxCount: 1 },
]);

router.post('/memos', auth.requireAuth, memoUpload, uploadErrorHandler, async (req, res) => {
  const b = req.body || {};
  if (!b.title || !String(b.title).trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่อง (หัวข้อ) ของบันทึกข้อความ' });
  // เลขที่หนังสือ: ใช้ค่าที่แสดงในฟอร์มถ้ายังว่างอยู่ ไม่เช่นนั้นออกเลขใหม่ (กันเลขซ้ำ)
  let docNo = (b.doc_no || '').trim();
  if (!await docNoAvailable('memos', 'doc_no', docNo)) docNo = await nextDocNo('memos', 'doc_no');
  const status = b.status === 'submitted' ? 'submitted' : 'draft';
  const files = req.files || {};
  const refFiles = buildFileList(req, files.ref_files, b.ref_names);
  const encFiles = buildFileList(req, files.enc_files, b.enc_names);
  const draftList = buildFileList(req, files.draft_file, b.draft_names);
  const draftFile = draftList[0] || null;
  const office = (b.office || '').trim();
  const urgency = ['ปกติ', 'ด่วน', 'ด่วนที่สุด'].includes(b.urgency) ? b.urgency : 'ปกติ';
  // เมื่อกดส่งจริง: สร้างสายการอนุมัติจากลำดับขั้น (snapshot ณ เวลาส่ง) + ระดับเริ่มต้น 0
  let approvalChain = null;
  let approvalLevel = 0;
  let firstApproverId = null;
  if (status === 'submitted') {
    // snapshot สายอนุมัติของ "ผู้จัดทำ" ณ เวลาส่ง (รายบุคคล)
    //   ผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง → ขั้นที่ 1 เป็นช่องว่าง (ข้าม) เริ่มที่ขั้นที่ 2
    const built = await memoBuildChain(req.user.id);
    approvalChain = JSON.stringify(built.chain);
    if (built.skip) {
      /*
       * ผู้จัดทำเลือก "ส่งบันทึกข้อความถึง" = ผู้อนุมัติขั้นที่ 2 → ส่งตรงถึงคนนั้น
       * (ต้องอยู่ในรายชื่อขั้นที่ 2 เท่านั้น · ไม่ระบุ/ไม่ถูกต้อง = ใช้ผู้อนุมัติขั้นที่ 2 ตามสาย)
       */
      const picked = memoSendToId(b.send_to);
      const level2 = [...new Set([...(await memoLevelIds({ approval_chain: approvalChain }, 2)), ...(await memoLevelCandidates(2))])];
      if (picked && level2.includes(picked)) firstApproverId = picked;
    }
  }
  const info = await db.prepare(`INSERT INTO memos
    (doc_no, user_id, title, content, date, status, office, urgency, to_text, ref_files, enc_files, draft_file, send_to, approval_level, approval_data, approval_chain, next_approver_id, requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(docNo, req.user.id, String(b.title).trim(), (b.content || '').trim(),
    (b.date || simdate.todayISO()), status, office || null, urgency,
    (b.to_text || '').trim() || null, JSON.stringify(refFiles), JSON.stringify(encFiles),
    draftFile ? JSON.stringify(draftFile) : null, (b.send_to || '').trim() || null,
    approvalLevel, '[]', approvalChain, firstApproverId,
    // snapshot ผู้จัดทำ ณ เวลาที่เขียน (ลายเซ็น/ตำแหน่งที่ใช้ในเอกสาร)
    JSON.stringify(userSnapshot.snapshotUser(req.user)));
  const newId = info.lastInsertRowid;
  if (status === 'submitted') {
    // แจ้งเตือน Telegram ไปยังผู้อนุมัติขั้นที่ 1 ว่ามีบันทึกข้อความใหม่ส่งเข้ามา
    await telegram.notifyMemoSubmitted(newId);
  }
  res.json({ ok: true, id: newId, message: status === 'submitted' ? 'บันทึกข้อความถูกส่งเรียบร้อย' : 'บันทึกฉบับร่างเรียบร้อย' });
});

// อนุมัติบันทึกข้อความทีละขั้น (ขั้นที่ 1 → 2 → 3 ตามลำดับขั้นที่ admin กำหนด)
// ขั้นที่ 1 (ผู้อนุมัติขั้นต้น): เลือกความเห็น + เลือกผู้อนุมัติขั้นที่ 2 (เรียนเสนอ) เพื่อส่งต่อเรื่อง
// ขั้นที่ 2: เลือก ผ่านเรื่อง (ส่งต่อขั้นที่ 3 / เสนอต่อ) หรือ ปฏิบัติราชการ/รักษาราชการแทน (สิ้นสุดที่ขั้นที่ 2)
// ขั้นที่ 3 (สุดท้าย): บันทึกสั่งการ — ติ๊กได้หลายช่อง (ทราบ/ลงนามแล้ว/อนุญาต/...) แล้วถือเป็นสิ้นสุดการพิจารณา
router.put('/memos/:id/approve', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  if (row.status !== 'submitted') return res.status(400).json({ error: 'รายการนี้ไม่รอการอนุมัติแล้ว' });
  const required = await memoRequired(row);
  const approvalsArr = approvals.parseApprovals(row.approval_data);
  // ขั้นถัดไป = ตาม chain snapshot (บันทึกที่ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 จะเริ่มที่ขั้นที่ 2)
  const nextLevel = memoNextLevel(row);
  if (nextLevel > required) return res.status(400).json({ error: 'รายการนี้ได้รับการอนุมัติครบทุกขั้นแล้ว' });
  if (!await canDecideMemo(req.user, row, nextLevel)) {
    return res.status(403).json({ error: `คุณไม่มีสิทธิ์อนุมัติ${approvals.levelLabel(nextLevel)} (เฉพาะผู้ที่ได้รับมอบหมายเท่านั้น)` });
  }
  const note = ((req.body || {}).note || '').trim();
  const comment = ((req.body || {}).comment || '').trim() || null;
  // ขั้นที่ 1 (ผู้อนุมัติขั้นต้น) ต้องเลือกความเห็น (เพื่อโปรดพิจารณา / เพื่อโปรดทราบ)
  let decide = ((req.body || {}).decide || '').trim();
  if (nextLevel === 1) {
    if (!['เพื่อโปรดพิจารณา', 'เพื่อโปรดทราบ'].includes(decide)) {
      return res.status(400).json({ error: 'กรุณาเลือกความเห็นในส่วนอนุมัติขั้นต้น (เพื่อโปรดพิจารณา / เพื่อโปรดทราบ)' });
    }
  }
  // ขั้นที่ 1 ต้องเลือกผู้อนุมัติขั้นที่ 2 (เรียนเสนอ) เพื่อส่งต่องาน — เมื่อมีผู้ได้รับมอบหมายขั้นที่ 2
  //   ตัวเลือก = สายของผู้จัดทำ + ทุกคนที่ถูกกำหนดในคอลัมน์ขั้นที่ 2 ของหน้า "+ เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ)"
  const level2Ids = [...new Set([...(await memoLevelIds(row, 2)), ...(await memoLevelCandidates(2))])];
  const level3Ids = [...new Set([...(await memoLevelIds(row, 3)), ...(await memoLevelCandidates(3))])];
  let mode = null;
  let actChoices = [];
  let nextApproverId = null;
  let nextApproverName = null;
  if (nextLevel === 1 && level2Ids.length) {
    nextApproverId = Number((req.body || {}).next_approver_id);
    if (!level2Ids.includes(nextApproverId)) {
      return res.status(400).json({ error: 'กรุณาเลือกผู้อนุมัติขั้นที่ 2 (เรียนเสนอ) ก่อนยืนยันอนุมัติ' });
    }
    const nextUser = await db.prepare('SELECT full_name, title, first_name, last_name FROM users WHERE id = ?').get(nextApproverId);
    nextApproverName = nextUser ? nextUser.full_name : null;
  }
  if (nextLevel === 2) {
    mode = ((req.body || {}).mode || '').trim();
    if (!['pass', 'act'].includes(mode)) {
      return res.status(400).json({ error: 'กรุณาเลือก ผ่านเรื่อง หรือ ปฏิบัติราชการ/รักษาราชการแทน' });
    }
    if (mode === 'pass') {
      // ผ่านเรื่อง/เสนอต่อ: เลือกความเห็น + เลือกผู้อนุมัติขั้นที่ 3 (สุดท้าย) เพื่อส่งต่อ
      if (!level3Ids.length) {
        return res.status(400).json({ error: 'ไม่มีผู้อนุมัติขั้นที่ 3 ในระบบ — ไม่สามารถผ่านเรื่องต่อได้' });
      }
      decide = ((req.body || {}).decide || '').trim();
      if (!['เพื่อโปรดพิจารณา', 'เพื่อโปรดทราบ'].includes(decide)) {
        return res.status(400).json({ error: 'กรุณาเลือกความเห็นในส่วน ผ่านเรื่อง/เสนอต่อ (เพื่อโปรดทราบ / เพื่อโปรดพิจารณา)' });
      }
      nextApproverId = Number((req.body || {}).next_approver_id);
      if (!level3Ids.includes(nextApproverId)) {
        return res.status(400).json({ error: 'กรุณาเลือกผู้อนุมัติขั้นที่ 3 (สุดท้าย) ก่อนยืนยันอนุมัติ' });
      }
      const nextUser = await db.prepare('SELECT full_name, title, first_name, last_name FROM users WHERE id = ?').get(nextApproverId);
      nextApproverName = nextUser ? nextUser.full_name : null;
    } else {
      // ปฏิบัติราชการ/รักษาราชการแทน: ติ๊กได้หลายช่อง (ทราบ/ลงนามแล้ว/อนุญาต/...) → สิ้นสุดการพิจารณาที่ขั้นที่ 2
      actChoices = Array.isArray((req.body || {}).act_choices)
        ? (req.body || {}).act_choices.filter((c) => typeof c === 'string' && MEMO_ACT_CHOICES.includes(c))
        : [];
      if (!actChoices.length) {
        return res.status(400).json({ error: 'กรุณาเลือกอย่างน้อย 1 รายการในส่วน ปฏิบัติราชการ/รักษาราชการแทน' });
      }
    }
  }
  // ขั้นที่ 3 (สุดท้าย): บันทึกสั่งการ — ติ๊กได้หลายช่อง (ทราบ/ลงนามแล้ว/อนุญาต/...) แล้วถือเป็นสิ้นสุดการพิจารณา
  if (nextLevel === 3) {
    actChoices = Array.isArray((req.body || {}).act_choices)
      ? (req.body || {}).act_choices.filter((c) => typeof c === 'string' && MEMO_ACT_CHOICES.includes(c))
      : [];
    if (!actChoices.length) {
      return res.status(400).json({ error: 'กรุณาเลือกอย่างน้อย 1 รายการในส่วน บันทึกสั่งการ' });
    }
  }
  // decidedAt ค่าเดียว ใช้ทั้ง approval_data และคอลัมน์ decided_at ต้องตรงกัน
  //   ถ้าเรียก auth.now() สองครั้ง อาจต่างกัน 1 วินาที → หน้าเว็บกับฐานไม่ตรงกัน
  const decidedAt = auth.now();
  /*
   * ตำแหน่งที่จะลงนาม (ผู้ใช้สั่ง 10 พ.ย. 2569)
   *   หน้าอนุมัติส่ง position มาเมื่อเลือก "ปฏิบัติราชการ/รักษาราชการแทน"
   *   → บันทึกแทนตำแหน่งของบัญชี เพื่อให้เอกสารแสดงตำแหน่งที่เลือก
   */
  const pickedPosition = String((req.body || {}).position || '').trim();
  approvalsArr.push({
    level: nextLevel, by: req.user.id, name: req.user.full_name,
    title: req.user.title, first_name: req.user.first_name, last_name: req.user.last_name,
    position: pickedPosition || req.user.position, signature: req.user.signature || null, decide: decide || null,
    role: req.user.role, at: decidedAt, note,
    mode: mode || undefined, comment: comment || undefined,
    act_choices: actChoices.length ? actChoices : undefined,
    next_approver_id: nextApproverId, next_approver_name: nextApproverName,
  });
  // ปฏิบัติราชการ/รักษาราชการแทน (ขั้นที่ 2) = สิ้นสุดการพิจารณาที่ขั้นที่ 2 (ไม่ส่งต่อขั้นที่ 3)
  const done = nextLevel >= required || (nextLevel === 2 && mode === 'act');
  const storeNext = (nextLevel === 1 || (nextLevel === 2 && mode === 'pass')) ? nextApproverId : null;
  // next_approver_id: เก็บเฉพาะตอนขั้นที่ 1 (เรียนเสนอ) และขั้นที่ 2 (ผ่านเรื่อง/เสนอต่อ) ส่งต่อ (ขั้นที่ 3 ใช้ chain ตามปกติ → ล้างค่า)
  await db.prepare(`UPDATE memos SET approval_level = ?, approval_data = ?, status = ?, note = ?, decided_by = ?, decided_at = ?, next_approver_id = ? WHERE id = ?`)
    .run(nextLevel, JSON.stringify(approvalsArr), done ? 'approved' : 'submitted',
      note, req.user.id, decidedAt, storeNext, id);
  if (done) {
    // อนุมัติครบขั้น → แจ้งเตือน Telegram (สีเขียว 🟢) ไปยังผู้จัดทำ พร้อมรายละเอียดบันทึกสั่งการ/ปฏิบัติราชการฯ + ความเห็น
    const extra = [];
    if (nextLevel === 3 && actChoices.length) extra.push(`• บันทึกสั่งการ: ${actChoices.join(', ')}`);
    if (nextLevel === 2 && mode === 'act') extra.push(`• ปฏิบัติราชการ/รักษาราชการแทน: ${actChoices.join(', ')}`);
    if (comment) extra.push(`• ความเห็น: ${comment}`);
    await telegram.notifyRequest({ system: 'memo', id, approved: true, deciderName: req.user.full_name, note, extra });
  } else if (nextApproverId) {
    // ส่งต่อเฉพาะเจาะจง → แจ้งเตือน Telegram เฉพาะผู้ที่ถูกเลือกเท่านั้น
    await telegram.notifyMemoForwarded(id, nextApproverId, req.user.full_name, decide, nextLevel === 2 ? 'ผ่านเรื่อง/เสนอต่อ' : undefined);
  } else {
    // ยังไม่ครบขั้น → แจ้งเตือนผู้อนุมัติขั้นถัดไปว่าขั้นก่อนหน้าได้อนุมัติแล้ว (พร้อมความเห็นขั้นต้น)
    await telegram.notifyMemoNextLevel(id, req.user.full_name, decide);
  }
  let message;
  if (done) {
    message = nextLevel === 2 && mode === 'act'
      ? '✅ อนุมัติครบทุกขั้นแล้ว (ปฏิบัติราชการ/รักษาราชการแทน) — บันทึกข้อความสิ้นสุดการพิจารณาที่ขั้นที่ 2'
      : nextLevel === 3 && actChoices.length
        ? `✅ อนุมัติครบทุกขั้นแล้ว (บันทึกสั่งการ: ${actChoices.join(', ')}) — บันทึกข้อความได้รับการอนุมัติอย่างเป็นทางการ`
        : '✅ อนุมัติครบทุกขั้นแล้ว บันทึกข้อความได้รับการอนุมัติอย่างเป็นทางการ';
  } else if (nextApproverId) {
    message = nextLevel === 2
      ? `✅ อนุมัติ${approvals.levelLabel(2)}แล้ว (ผ่านเรื่อง) ส่งต่อให้ผู้อนุมัติขั้นที่ 3 (${nextApproverName || '-'}) แล้ว`
      : `✅ อนุมัติ${approvals.levelLabel(1)}แล้ว ส่งต่อให้ผู้อนุมัติขั้นที่ 2 (${nextApproverName || '-'}) แล้ว ยังเหลืออีก ${required - nextLevel} ขั้น`;
  } else {
    message = `✅ อนุมัติ${approvals.levelLabel(nextLevel)}แล้ว ยังเหลืออีก ${required - nextLevel} ขั้น`;
  }
  // row = สถานะจริงของแถวหลังบันทึก ให้หน้าเว็บอัปเดตเฉพาะแถวนี้ได้เลย ไม่ต้องโหลดตารางใหม่
  // ⚠️ ต้องคืน approvals ด้วย เพราะ UI.approvalDone() ใช้ approvals.length ก่อน approval_level
  res.json({
    ok: true,
    approved: done,
    level: nextLevel,
    required,
    mode,
    row: {
      approval_level: nextLevel,
      approvals: approvalsArr,
      status: done ? 'approved' : 'submitted',
      required_levels: required,
      note: note || '',
      decided_by: req.user.id,
      decided_at: decidedAt,
      next_approver_id: storeNext,
      next_approver_name: storeNext ? nextApproverName : null,
    },
    message,
  });
});

// ไม่อนุมัติบันทึกข้อความ (ผู้มีสิทธิ์ขั้นที่กำลังรอ หรือ admin)
router.put('/memos/:id/reject', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  if (row.status !== 'submitted') return res.status(400).json({ error: 'รายการนี้ไม่รอการอนุมัติแล้ว' });
  const approvalsArr = approvals.parseApprovals(row.approval_data);
  const nextLevel = memoNextLevel(row);
  if (!await canDecideMemo(req.user, row, nextLevel)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาบันทึกข้อความนี้' });
  }
  const note = ((req.body || {}).note || '').trim();
  const decidedAt = auth.now();
  await db.prepare(`UPDATE memos SET status = 'rejected', note = ?, decided_by = ?, decided_at = ? WHERE id = ?`)
    .run(note, req.user.id, decidedAt, id);
  // แจ้งเตือน Telegram (สีแดง 🔴) ไปยังผู้จัดทำทันที
  await telegram.notifyRequest({ system: 'memo', id, approved: false, deciderName: req.user.full_name, note });
  res.json({
    ok: true,
    // approval_level = จำนวนขั้นที่อนุมัติมาแล้ว (ไม่ใช่ขั้นที่เพิ่งจะอนุมัติ)
    //   เพราะการปฏิเสธไม่ได้นับเป็นขั้นที่ผ่าน
    row: { status: 'rejected', note, decided_by: req.user.id, decided_at: decidedAt, approvals: approvalsArr, approval_level: nextLevel - 1 },
    message: 'ไม่อนุมัติบันทึกข้อความนี้แล้ว',
  });
});

// ส่งกลับเพื่อให้แก้ไข (ผู้มีสิทธิ์ขั้นที่กำลังรอ หรือ admin) — ผู้จัดทำแก้ไขแล้วกดส่งใหม่ได้
router.put('/memos/:id/return', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  if (row.status !== 'submitted') return res.status(400).json({ error: 'รายการนี้ไม่รอการอนุมัติแล้ว' });
  const approvalsArr = approvals.parseApprovals(row.approval_data);
  const nextLevel = memoNextLevel(row);
  if (!await canDecideMemo(req.user, row, nextLevel)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาบันทึกข้อความนี้' });
  }
  // ข้อความ "สิ่งที่ให้แก้ไข" เป็น HTML ได้ (มีไฮไลท์สี) → ทำความสะอาดก่อนบันทึก
  // และตรวจว่ามีข้อความจริง (ไม่ใช่มีแต่แท็ก/ไฮไลท์เปล่า ๆ)
  const note = htmlText.sanitizeNoteHtml(String((req.body || {}).note || ''));
  if (!htmlText.htmlToText(note)) {
    return res.status(400).json({ error: 'กรุณากรอกสิ่งที่ให้แก้ไขก่อนส่งกลับ' });
  }
  const decidedAt = auth.now();
  await db.prepare(`UPDATE memos SET status = 'returned', revision_note = ?, decided_by = ?, decided_at = ? WHERE id = ?`)
    .run(note, req.user.id, decidedAt, id);
  // แจ้งเตือนผู้จัดทำ (การ์ดหน้าแรก + Telegram)
  await telegram.notifyMemoReturned(id, req.user.full_name, note);
  res.json({
    ok: true,
    row: { status: 'returned', note: '', revision_note: note, decided_by: req.user.id, decided_at: decidedAt, approvals: approvalsArr, approval_level: nextLevel - 1 },
    message: 'ส่งกลับเพื่อให้แก้ไขแล้ว — ผู้จัดทำจะได้รับแจ้งเตือน',
  });
});

// ลงนามในร่างเอกสาร (ผู้อนุมัติขั้นที่ 2/3) — ฝังลายเซ็นของผู้ลงนามลงในไฟล์ร่างหนังสือส่ง แล้วเซฟทับไฟล์เดิมในระบบ
router.post('/memos/:id/sign-draft', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  const draft = parseMemoFiles(row.draft_file)[0];
  if (!draft || !draft.file) return res.status(400).json({ error: 'บันทึกข้อความนี้ไม่มีไฟล์ร่างหนังสือส่ง' });
  if (!req.user.signature) return res.status(400).json({ error: 'คุณยังไม่มีลายเซ็นในระบบ — กรุณาอัปโหลดลายเซ็นก่อนลงนามในร่างเอกสาร' });
  const approvalsArr = approvals.parseApprovals(row.approval_data);
  const nextLevel = memoNextLevel(row);
  // เฉพาะผู้อนุมัติขั้นที่ 2 และ 3 (ขั้นที่กำลังรอพิจารณา) เท่านั้นที่ลงนามในร่างเอกสารได้
  if (![2, 3].includes(nextLevel)) {
    return res.status(400).json({ error: 'ลงนามในร่างเอกสารได้เฉพาะผู้อนุมัติขั้นที่ 2 หรือ 3 เท่านั้น' });
  }
  if (!await canDecideMemo(req.user, row, nextLevel)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ลงนามในร่างเอกสารของบันทึกข้อความนี้' });
  }
  const stamps = (req.body || {}).stamps;
  if (!Array.isArray(stamps) || !stamps.length) {
    return res.status(400).json({ error: 'ไม่พบตำแหน่งลายเซ็นที่จะวางในเอกสาร' });
  }
  const draftPath = path.join(__dirname, '..', 'public', 'uploads', draft.file);
  const sigPath = path.join(__dirname, '..', 'public', 'uploads', req.user.signature);
  if (!fs.existsSync(draftPath)) return res.status(400).json({ error: 'ไม่พบไฟล์ร่างหนังสือส่งในระบบ' });
  if (!fs.existsSync(sigPath)) return res.status(400).json({ error: 'ไม่พบไฟล์ลายเซ็นของคุณในระบบ' });
  (async () => {
    try {
      const { PDFDocument } = require('pdf-lib');
      const pdf = await PDFDocument.load(fs.readFileSync(draftPath), { ignoreEncryption: true });
      const sigExt = path.extname(req.user.signature).toLowerCase();
      let img;
      if (sigExt === '.png') img = await pdf.embedPng(fs.readFileSync(sigPath));
      else if (sigExt === '.jpg' || sigExt === '.jpeg') img = await pdf.embedJpg(fs.readFileSync(sigPath));
      else return res.status(400).json({ error: 'ไฟล์ลายเซ็นต้องเป็น PNG หรือ JPG' });
      const pages = pdf.getPages();
      for (const s of stamps) {
        const pageNum = Number(s.page);
        if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > pages.length) continue;
        const page = pages[pageNum - 1];
        const { width, height } = page.getSize();
        // ตำแหน่งจากหน้าจอเป็นสัดส่วน 0-1 (ซ้ายบน) → แปลงเป็นพิกัด PDF (ล่างซ้าย)
        const w = Math.min(0.9, Math.max(0.02, Number(s.w) || 0.15)) * width;
        const h = w * (img.height / img.width);
        const x = (Number(s.x) || 0) * width;
        const y = height - ((Number(s.y) || 0) * height) - h;
        page.drawImage(img, { x: Math.max(0, x), y: Math.max(0, y), width: w, height: h });
      }
      fs.writeFileSync(draftPath, await pdf.save()); // เซฟทับไฟล์เดิม
      res.json({ ok: true, message: 'ลงนามในร่างเอกสารเรียบร้อย — บันทึกทับไฟล์เดิมแล้ว' });
    } catch (e) {
      console.error('sign-draft error', e);
      res.status(500).json({ error: 'ไม่สามารถลงนามในเอกสารได้ (รองรับเฉพาะไฟล์ PDF): ' + (e.message || '') });
    }
  })();
});

router.put('/memos/:id', auth.requireAuth, memoUpload, uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  if (!canEdit(req.user, row)) return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขบันทึกนี้' });
  const b = req.body || {};
  let docNo = (b.doc_no || '').trim();
  if (!await docNoAvailable('memos', 'doc_no', docNo)) docNo = row.doc_no || await nextDocNo('memos', 'doc_no');
  const status = b.status === 'submitted' ? 'submitted' : 'draft';
  const files = req.files || {};
  // ไฟล์ใหม่ (ถ้ามี) + คงไฟล์เดิมที่ไม่ได้อัปโหลดใหม่
  const oldRef = parseMemoFiles(row.ref_files);
  const oldEnc = parseMemoFiles(row.enc_files);
  const oldDraft = parseMemoFiles(row.draft_file)[0] || null;
  const refFiles = [...oldRef, ...buildFileList(req, files.ref_files, b.ref_names)];
  const encFiles = [...oldEnc, ...buildFileList(req, files.enc_files, b.enc_names)];
  const draftFile = buildFileList(req, files.draft_file, b.draft_names)[0] || oldDraft;
  const office = (b.office || '').trim();
  const urgency = ['ปกติ', 'ด่วน', 'ด่วนที่สุด'].includes(b.urgency) ? b.urgency : (row.urgency || 'ปกติ');
  // กดส่งจากฉบับร่าง/ส่งกลับ: สร้างสายการอนุมัติใหม่ (snapshot) + ระดับเริ่มต้น 0 + ล้างหมายเหตุส่งกลับ + แจ้งเตือนขั้นที่ 1
  // กรณีถูกคืนเรื่องจากขั้นที่ 2 ขึ้นไป (คืนเรื่องเพื่อแก้ไข): คงขั้นอนุมัติเดิมไว้ (ลายเซ็นของผู้จัดทำ + ผู้อนุมัติขั้นก่อนหน้า)
  // และเมื่อแก้ไขแล้วกดส่งใหม่ เรื่องจะกลับไปที่ผู้อนุมัติขั้นเดิม (ขั้นที่ 2) ทันที โดยไม่ผ่านขั้นที่ 1
  let approvalChain = row.approval_chain;
  let approvalLevel = row.approval_level || 0;
  let approvalData = row.approval_data || '[]';
  let revisionNote = row.revision_note || null;
  let justSubmitted = false;
  let resubmittedToPrevLevel = false;
  let firstApproverId = row.next_approver_id || null;
  if (status === 'submitted' && row.status !== 'submitted') {
    if (row.status === 'returned' && (row.approval_level || 0) >= 1) {
      approvalLevel = row.approval_level || 1;
      approvalData = row.approval_data || '[]';
      approvalChain = row.approval_chain;
      revisionNote = null;
      justSubmitted = true;
      resubmittedToPrevLevel = true;
    } else {
      // ผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง → ขั้นที่ 1 เป็นช่องว่าง (ข้าม) เริ่มที่ขั้นที่ 2
      const built = await memoBuildChain(req.user.id);
      approvalChain = JSON.stringify(built.chain);
      approvalLevel = 0;
      approvalData = '[]';
      revisionNote = null;
      justSubmitted = true;
      firstApproverId = null;
      if (built.skip) {
        // ผู้จัดทำเลือก "ส่งบันทึกข้อความถึง" = ผู้อนุมัติขั้นที่ 2 → ส่งตรงถึงคนนั้น
        const picked = memoSendToId(b.send_to);
        const level2 = [...new Set([...(await memoLevelIds({ approval_chain: approvalChain }, 2)), ...(await memoLevelCandidates(2))])];
        if (picked && level2.includes(picked)) firstApproverId = picked;
      }
    }
  }
  // แถวเก่ายังไม่มี snapshot: ผู้จัดทำแก้เอง → เก็บตัวตนปัจจุบันไว้ให้เอกสารครั้งนี้
  const memoFillSnapshot = !row.requester_snapshot && Number(row.user_id) === Number(req.user.id)
    ? JSON.stringify(userSnapshot.snapshotUser(req.user))
    : null;
  await db.prepare(`UPDATE memos SET doc_no=?, title=?, content=?, date=?, status=?, office=?, urgency=?, to_text=?,
      ref_files=?, enc_files=?, draft_file=?, send_to=?, approval_chain=?, approval_level=?, approval_data=?, revision_note=?, next_approver_id=?, decided_by=?, decided_at=?,
      requester_snapshot = COALESCE(NULLIF(requester_snapshot, ''), ?) WHERE id=?`)
    .run(docNo, String(b.title || '').trim(), (b.content || '').trim(),
      (b.date || row.date || simdate.todayISO()), status, office || null, urgency,
      (b.to_text || '').trim() || null, JSON.stringify(refFiles), JSON.stringify(encFiles),
      draftFile ? JSON.stringify(draftFile) : null, (b.send_to || '').trim() || null,
      approvalChain, approvalLevel, approvalData, revisionNote,
      (resubmittedToPrevLevel || !justSubmitted) ? (row.next_approver_id || null) : firstApproverId,
      justSubmitted ? null : row.decided_by, justSubmitted ? null : row.decided_at,
      memoFillSnapshot, id);
  if (justSubmitted) {
    if (resubmittedToPrevLevel) {
      // คืนเรื่องจากขั้นที่ 2 แล้วแก้ไข → แจ้งผู้อนุมัติขั้นเดิม (ขั้นที่ 2 / คนที่ถูกเรียนเสนอ) ว่ามีบันทึกแก้ไขแล้วส่งกลับมา
      await telegram.notifyMemoResubmitted(id, req.user.full_name);
    } else {
      await telegram.notifyMemoSubmitted(id);
    }
  }
  res.json({ ok: true, message: status === 'submitted' ? 'ส่งบันทึกข้อความเรียบร้อย' : 'แก้ไขบันทึกข้อความเรียบร้อย' });
});

router.delete('/memos/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM memos WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกข้อความ' });
  if (!canEdit(req.user, row)) return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบบันทึกนี้' });
  deleteMemoFiles(row);
  await db.prepare('DELETE FROM memos WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบบันทึกข้อความเรียบร้อย' });
});

// ---------- เมนู 7: ขออนุญาตไปราชการ ----------
router.get('/travel', auth.requireAuth, async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const { status, year, group } = req.query;  let sql = `SELECT t.*, u.title AS user_title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace, u.user_group, u.school_code, u.signature AS user_signature, v.name AS vehicle_name, v.plate
    FROM travel_requests t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE 1=1`;
  const args = [];
  // ให้ทุกคนเห็นรายการทั้งหมด (เหมือน leave_requests)
  // if (!isAdmin) { sql += ' AND t.user_id = ?'; args.push(req.user.id); }
  // แยกหน้าตามกลุ่มผู้ใช้: group=office → เฉพาะเจ้าหน้าที่ สพป.แพร่ เขต 2 (user_group=office)
  //                       group=school → เฉพาะเจ้าหน้าที่สถานศึกษา (user_group=school)
  if (group === 'office') { sql += " AND COALESCE(u.user_group, 'office') = 'office'"; }
  if (group === 'school') { sql += " AND COALESCE(u.user_group, 'office') = 'school'"; }
  if (status) { sql += ' AND t.status = ?'; args.push(status); }
  sql = applyYearFilter(sql, args, 't.date_from', year);
  sql += ' ORDER BY t.id DESC';
  const rows = await db.prepare(sql).all(...args);
  // ส่ง travelApprovers (สาย สพป.แพร่ เขต 2) + travelApproversSchool (สายสถานศึกษา 3 ขั้น) เพื่อให้ frontend ตรวจสอบสิทธิ์
  let travelApprovers = {};
  let travelApproversSchool = {};
  try {
    const taRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'travel_approvers'").get();
    travelApprovers = JSON.parse(taRow ? taRow.value : '{}');
    const tasRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'travel_approvers_school'").get();
    travelApproversSchool = JSON.parse(tasRow ? tasRow.value : '{}');
  } catch (e) { /* ignore */ }
  // ⚠️ ห้าม map(async ...) ตรง ๆ — ดูคำอธิบายที่ GET /memos ด้านบน
  const out = await Promise.all(rows.map(async (r) => {
    // แถวที่เจ้าหน้าที่ถูกลบไปแล้ว: เติมชื่อ/ตำแหน่ง/ลายเซ็นจาก snapshot ณ วันยื่น
    userSnapshot.applyRequesterSnapshot(r, userSnapshot.TRAVEL_MAPPING);
    // สายจริงของคำขอใบนี้ (ถ้าผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติไว้ → ใช้คนที่เลือก)
    const levels = await approvals.travelLevelsForRequest(r);
    return {
      ...r,
      // สายจริงของผู้ขอคนนี้ (ขั้นที่ตั้งไว้ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ)
      // ให้หน้าเว็บวาดปุ่มตรงกับ backend ไม่ต้องเดาเอง
      chain: levels,
      required_levels: levels.length,
      approvals: approvals.parseApprovals(r.approval_data),
    };
  }));
  res.json({
    requests: out,
    travelApprovers,
    travelApproversSchool,
  });
});

/**
 * รายชื่อตัวเลือก "ผู้อนุมัติ" สำหรับหน้าต่างพิจารณาของผู้บังคับบัญชาขั้นต้น
 * (ผู้ใช้สั่ง 26 พ.ย. 2569) — ดึงจากคอลัมน์ผู้อนุมัติในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
 */
router.get('/travel/final-approvers', auth.requireApprover, async (req, res) => {
  const approvers = await approvals.travelFinalApproverCandidates();
  res.json({ approvers });
});

/**
 * รายชื่อตัวเลือก "เสนอเรื่องถึง" (ผู้บังคับบัญชาขั้นต้น ขั้นที่ 2)
 * สำหรับหน้าต่างของผู้ตรวจสอบ (สายสถานศึกษา · ขั้นที่ 1) — ผู้ใช้สั่ง 26 พ.ย. 2569
 * ดึงจากคอลัมน์ "ผู้บังคับบัญชาขั้นต้น" ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
 */
router.get('/travel/supervisor-candidates', auth.requireAuth, async (req, res) => {
  const supervisors = await approvals.travelSupervisorCandidates();
  res.json({ supervisors });
});

router.post('/travel', auth.requireAuth, uploadTravelDyn.single('attachment'), uploadErrorHandler, async (req, res) => {
  const b = req.body || {};
  if (!b.travel_subject || !String(b.travel_subject).trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่อง/งานที่ไปราชการ' });
  if (!b.destination || !String(b.destination).trim()) return res.status(400).json({ error: 'กรุณากรอกสถานที่ไปราชการ' });
  if (!b.date_from || !b.date_to) return res.status(400).json({ error: 'กรุณาระบุวันเดินทาง (จาก-ถึง)' });
  const days0 = daysBetween(b.date_from, b.date_to);
  let form_data = b.form_data || {};
  if (typeof form_data === 'string') { try { form_data = JSON.parse(form_data); } catch (_e) {} }
  /*
   * วันที่ติ๊กจากปฏิทิน (form_data.dates) — อาจไม่ต่อเนื่อง
   *   ใช้เป็นตัวกำหนด date_from/date_to/days เพื่อให้รายงาน/การไปราชการตรงกับที่เลือก
   */
  const pickedDates = normalizeTravelDates(form_data && form_data.dates);
  let dateFrom = b.date_from;
  let dateTo = b.date_to;
  let days = days0;
  if (pickedDates.length) {
    form_data.dates = pickedDates;
    dateFrom = pickedDates[0];
    dateTo = pickedDates[pickedDates.length - 1];
    days = pickedDates.length;
  }
  const attachment = req.file ? getSchoolPrefix(req) + 'travel/' + req.file.filename : null;
  if (attachment) form_data.attachment = attachment;
  /*
   * ผู้ยื่นเลือก "ผู้บังคับบัญชาขั้นต้น" เองได้ (เฉพาะสาย สพป. · ผู้ใช้สั่ง 30 พ.ย. 2569)
   *   ต้องเป็นคนที่ถูกกำหนดไว้ในคอลัมน์ผู้บังคับบัญชาขั้นต้น (หน้า ⊛ กำหนดผู้อนุมัติไปราชการ)
   */
  let chosenSupervisorId = null;
  if (b.chosen_supervisor_id) {
    const wantId = Number(b.chosen_supervisor_id) || 0;
    if (wantId) {
      const group = await approvals.userGroupOf(req.user.id);
      if (group === 'school') {
        return res.status(400).json({ error: 'การเลือกผู้บังคับบัญชาขั้นต้นใช้กับเจ้าหน้าที่ สพป.แพร่ เขต 2 เท่านั้น' });
      }
      const supervisors = await approvals.travelSupervisorCandidates();
      if (!supervisors.some((s) => Number(s.id) === wantId)) {
        return res.status(400).json({ error: 'ผู้บังคับบัญชาขั้นต้นที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
      }
      chosenSupervisorId = wantId;
    }
  }
  const info = await db.prepare(`INSERT INTO travel_requests
    (travel_no, user_id, title, destination, date_from, date_to, days, vehicle_id, budget, detail, form_data, chosen_supervisor_id, requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    // ⚠️ nextDocNo เป็น async — ไม่ await จะส่ง Promise ไปแทนเลขที่ → HTTP 500
    .run(await nextDocNo('travel_requests', 'travel_no'), req.user.id,
    String(b.travel_subject || b.title || '').trim(), String(b.destination).trim(), dateFrom, dateTo, days,
    b.vehicle_id ? Number(b.vehicle_id) : null, Number(b.budget) || 0, (b.detail || '').trim(),
    JSON.stringify(form_data), chosenSupervisorId,
    // snapshot ตัวตนผู้ยื่น ณ วันยื่น — เปลี่ยนลายเซ็น/ตำแหน่งภายหลังต้องไม่กระทบเอกสารเก่า
    JSON.stringify(userSnapshot.snapshotUser(req.user)));
  // แจ้งเตือนผู้บังคับบัญชาขั้นต้นผ่าน Telegram
  await telegram.notifyTravelSubmitted(info.lastInsertRowid);
  res.json({ ok: true, id: info.lastInsertRowid, message: 'ส่งคำขออนุญาตไปราชการเรียบร้อย รอผู้ดูแลระบบอนุมัติ' });
});

/**
 * PUT /travel/:id — แก้ไขคำขอของตัวเอง (ผู้ใช้สั่ง 5 พ.ย. 2569)
 *
 * สิทธิ์
 *   · ผู้จอง: แก้ได้เฉพาะตอนที่ยังไม่มีใครอนุมัติ (status = pending และ approval_level = 0)
 *     — อนุมัติขั้นต้นหรืออนุมัติครบแล้วแก้ไม่ได้
 *   · admin: แก้ได้ทุกสถานะ
 *
 * แก้ได้ทุกช่องเหมือนตอนยื่นใหม่ (เรื่อง สถานที่ วันเดินทาง ค่าใช้จ่าย คณะ ฯลฯ)
 * ไฟล์แนบ: ถ้าอัปโหลดใหม่ จะลบไฟล์เดิมออกจากดิสก์แล้วใช้ไฟล์ใหม่
 */
router.put('/travel/:id', auth.requireAuth, uploadTravelDyn.single('attachment'), uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM travel_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });

  const isAdmin = req.user.role === 'admin';
  const isOwner = Number(row.user_id) === Number(req.user.id);
  if (!isAdmin && !isOwner) return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขรายการนี้' });
  if (!isAdmin) {
    if (Number(row.approval_level) > 0) {
      return res.status(403).json({ error: 'รายการนี้ได้รับการอนุมัติขั้นต้นแล้ว แก้ไขไม่ได้' });
    }
    /*
     * ผู้ใช้สั่ง 26 พ.ย. 2569: คำขอที่ถูก "ส่งกลับเพื่อแก้ไข" (status = returned)
     *   เจ้าของแก้ไขได้ทันที — บันทึกแล้วระบบส่งกลับเข้าสายอนุมัติให้เอง
     */
    if (row.status !== 'pending' && row.status !== 'returned') {
      return res.status(403).json({ error: 'รายการนี้ดำเนินการแล้ว แก้ไขไม่ได้' });
    }
  }
  const wasReturned = row.status === 'returned';
  /*
   * ผู้ใช้สั่ง 6 ธ.ค. 2569: admin แก้ไขแล้ว **ต้องคงสถานะ/ขั้นตอนเดิมไว้**
   *   → การ "ส่งกลับเข้าสายอนุมัติใหม่" ให้ทำเฉพาะเมื่อเจ้าของเป็นผู้แก้เอง
   *   (admin แก้รายการที่ถูกส่งกลับ → ยังเป็น returned + เก็บเหตุผลไว้ให้เจ้าของแก้ต่อ)
   */
  const resubmit = wasReturned && !isAdmin;

  const b = req.body || {};
  if (!b.travel_subject || !String(b.travel_subject).trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่อง/งานที่ไปราชการ' });
  if (!b.destination || !String(b.destination).trim()) return res.status(400).json({ error: 'กรุณากรอกสถานที่ไปราชการ' });
  if (!b.date_from || !b.date_to) return res.status(400).json({ error: 'กรุณาระบุวันเดินทาง (จาก-ถึง)' });

  let form_data = b.form_data !== undefined ? b.form_data : row.form_data;
  if (typeof form_data === 'string') {
    try { form_data = JSON.parse(form_data || '{}'); } catch (_e) { form_data = {}; }
  }
  if (!form_data || typeof form_data !== 'object') form_data = {};

  // ไฟล์แนบเดิม — เก็บไว้เมื่อไม่ได้อัปโหลดไฟล์ใหม่ (ไม่งั้น form_data ใหม่จะทับจนไฟล์หาย)
  let oldFd = {};
  try { oldFd = typeof row.form_data === 'string' ? JSON.parse(row.form_data || '{}') : (row.form_data || {}); } catch (_e) { oldFd = {}; }
  if (!oldFd || typeof oldFd !== 'object') oldFd = {};

  let oldFile = '';
  if (req.file) {
    oldFile = String(oldFd.attachment || '');
    form_data.attachment = getSchoolPrefix(req) + 'travel/' + req.file.filename;
  } else if (oldFd.attachment) {
    form_data.attachment = oldFd.attachment;
  }

  const days0 = daysBetween(b.date_from, b.date_to);
  const pickedDates = normalizeTravelDates(form_data && form_data.dates);
  let dateFrom = b.date_from;
  let dateTo = b.date_to;
  let days = days0;
  if (pickedDates.length) {
    form_data.dates = pickedDates;
    dateFrom = pickedDates[0];
    dateTo = pickedDates[pickedDates.length - 1];
    days = pickedDates.length;
  }
  /*
   * ผู้บังคับบัญชาขั้นต้นที่เลือกเอง (ฝั่ง สพป.) — บันทึกได้ตราบที่ยังไม่มีใครอนุมัติ
   *   `b.chosen_supervisor_id` ไม่ส่งมา = คงค่าเดิมไว้ (ผู้ใช้สั่ง 30 พ.ย. 2569)
   */
  let chosenSupervisorId = Number(row.chosen_supervisor_id) || null;
  if (b.chosen_supervisor_id !== undefined) {
    const wantId = Number(b.chosen_supervisor_id) || 0;
    // ผู้ใช้สั่ง 6 ธ.ค. 2569: admin แก้ไขได้แม้อนุมัติแล้ว
    if (Number(row.approval_level) > 0 && !isAdmin) {
      return res.status(403).json({ error: 'อนุมัติขั้นต้นแล้ว แก้ไขผู้บังคับบัญชาขั้นต้นไม่ได้' });
    }
    if (wantId) {
      const group = await approvals.userGroupOf(row.user_id);
      if (group === 'school') {
        return res.status(400).json({ error: 'การเลือกผู้บังคับบัญชาขั้นต้นใช้กับเจ้าหน้าที่ สพป.แพร่ เขต 2 เท่านั้น' });
      }
      const supervisors = await approvals.travelSupervisorCandidates();
      if (!supervisors.some((s) => Number(s.id) === wantId)) {
        return res.status(400).json({ error: 'ผู้บังคับบัญชาขั้นต้นที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
      }
      chosenSupervisorId = wantId;
    } else {
      chosenSupervisorId = null;
    }
  }
  // แถวเก่าที่ยังไม่มี snapshot: เจ้าของแก้เอง → เก็บตัวตนปัจจุบันไว้ให้เอกสารครั้งนี้ (admin แก้ไม่ทับ)
  const fillSnapshot = !row.requester_snapshot && isOwner
    ? JSON.stringify(userSnapshot.snapshotUser(req.user))
    : null;
  await db.prepare(`UPDATE travel_requests
    SET title = ?, destination = ?, date_from = ?, date_to = ?, days = ?, budget = ?, detail = ?, form_data = ?, chosen_supervisor_id = ?,
        requester_snapshot = COALESCE(NULLIF(requester_snapshot, ''), ?)
    WHERE id = ?`).run(
    String(b.travel_subject || b.title || '').trim(),
    String(b.destination).trim(),
    dateFrom, dateTo, days,
    Number(b.budget) || 0,
    String(b.detail || '').trim(),
    JSON.stringify(form_data),
    chosenSupervisorId,
    fillSnapshot,
    id,
  );

  /*
   * ผู้ใช้สั่ง 6 ธ.ค. 2569: admin แก้ไข "ผลการพิจารณา" (ติ๊ก อนุญาต/อนุมัติ) ได้
   *   แม้รายการจะอนุมัติครบแล้ว — ส่งมาเป็น JSON array [{ level, note, position }]
   *   · note = JSON { choices: [...], reasonMap: {...} } (รูปแบบเดียวกับตอนกดอนุมัติ)
   *   · คงข้อมูลเดิมของแต่ละขั้นไว้ (ผู้พิจารณา/ชื่อ/ตำแหน่ง/เวลา) เปลี่ยนเฉพาะที่ส่งมา
   */
  if (isAdmin && b.approval_data !== undefined) {
    let patchList = [];
    try {
      patchList = typeof b.approval_data === 'string' ? JSON.parse(b.approval_data || '[]') : b.approval_data;
    } catch (_e) { patchList = []; }
    if (Array.isArray(patchList) && patchList.length) {
      const arr = approvals.parseApprovals(row.approval_data) || [];
      for (const p of patchList) {
        const lv = Number(p && p.level);
        const entry = arr.find((x) => Number(x.level) === lv);
        if (!entry) continue;
        if (p.note !== undefined) entry.note = String(p.note || '').slice(0, 2000);
        if (p.position !== undefined) entry.position = String(p.position || '').slice(0, 300);
        // admin แก้ "วันที่พิจารณา" ของขั้นนั้น (22 ธ.ค. 2569) — รับ YYYY-MM-DD หรือ YYYY-MM-DD HH:MM:SS
        // คงผู้พิจารณา/ชื่อ/ลายเซ็น/ตำแหน่ง/หมายเหตุ/ตัวเลือกอื่น ๆ เดิมไว้ทั้งหมด
        if (p.at !== undefined) {
          const rawAt = String(p.at || '').trim();
          const mAt = rawAt.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}:\d{2}))?$/);
          if (mAt) entry.at = mAt[1] + ' ' + (mAt[2] || '00:00:00');
          else if (!rawAt) entry.at = '';
        }
      }
      await db.prepare('UPDATE travel_requests SET approval_data = ? WHERE id = ?').run(JSON.stringify(arr), id);
    }
  }

  // ลบไฟล์แนบเดิม "หลัง" บันทึกสำเร็จเท่านั้น (กันไฟล์หายถ้า UPDATE ล้มเหลว)
  if (oldFile && oldFile !== form_data.attachment) deleteUploadedFile(oldFile);

  /*
   * เดิมเป็นคำขอที่ถูก "ส่งกลับเพื่อแก้ไข" → บันทึกแล้วส่งเข้าสายอนุมัติใหม่ทันที
   * (ผู้ใช้สั่ง 26 พ.ย. 2569) · แจ้งผู้ตรวจสอบ/ผู้บังคับบัญชาขั้นต้นรายเดิมอีกครั้ง
   */
  if (resubmit) {
    await db.prepare("UPDATE travel_requests SET status = 'pending', revision_note = NULL, returned_at = NULL, returned_by = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?").run(id);
    await telegram.notifyTravelSubmitted(id);
  }

  res.json({
    ok: true,
    message: resubmit ? 'แก้ไขและส่งคำขอใหม่เรียบร้อย' : 'บันทึกการแก้ไขคำขอไปราชการเรียบร้อย',
    resubmitted: resubmit,
    row: resubmit ? { status: 'pending', revision_note: '', returned_at: null, returned_by: null, decided_by: null, decided_at: null } : undefined,
  });
});

/**
 * ส่งกลับเพื่อให้แก้ไข (ผู้ใช้สั่ง 26 พ.ย. 2569)
 *
 * ผู้ตรวจสอบ/ผู้บังคับบัญชาขั้นต้นที่กำลังพิจารณาขั้นแรก กด "ส่งกลับเพื่อแก้ไข"
 *   → status = 'returned' + บันทึกเหตุผล (revision_note) + แจ้งเตือนผู้ยื่นคำขอ
 *   → ผู้ยื่นแก้ไขแล้วบันทึก (PUT /travel/:id) ระบบส่งเข้าสายอนุมัติใหม่ให้เอง
 */
router.put('/travel/:id/return', auth.requireApprover, async (req, res) => {
  const id = Number(req.params.id);
  const note = String((req.body || {}).note || '').trim();
  if (!note) return res.status(400).json({ error: 'กรุณากรอกสิ่งที่ให้แก้ไขก่อนส่งกลับ' });
  const row = await db.prepare('SELECT * FROM travel_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (row.status !== 'pending') return res.status(400).json({ error: 'รายการนี้ไม่รอการอนุมัติแล้ว' });
  const doneCount = approvals.parseApprovals(row.approval_data).length;
  if (doneCount > 0) {
    return res.status(400).json({ error: 'ส่งกลับเพื่อแก้ไขได้เฉพาะตอนผู้ตรวจสอบพิจารณาครั้งแรกเท่านั้น' });
  }
  const levels = await approvals.travelLevelsForRequest(row);
  const nextLevel = Number(levels[doneCount]) || levels[0];
  if (!await approvals.canTravelApprover(req.user, nextLevel, id)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาคำขอนี้' });
  }
  const at = auth.now();
  await db.prepare("UPDATE travel_requests SET status = 'returned', revision_note = ?, returned_at = ?, returned_by = ? WHERE id = ?")
    .run(note, at, req.user.id, id);
  // แจ้งเตือนผู้ยื่นคำขอ (ไม่บล็อกการตอบกลับ)
  await telegram.notifyTravelReturned(id, req.user.full_name, note).catch(() => {});
  res.json({
    ok: true,
    row: { status: 'returned', revision_note: note, returned_at: at, returned_by: req.user.id },
    message: 'ส่งกลับเพื่อให้แก้ไขแล้ว — ผู้ยื่นคำขอจะได้รับแจ้งเตือน',
  });
});

router.put('/travel/:id/approve', auth.requireApprover, async (req, res) => {
  const { note, position } = req.body || {};
  /*
   * ผู้บังคับบัญชาขั้นต้นเลือก "ผู้อนุมัติ" เองได้ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   → คนที่เลือกกลายเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น
   *   ส่งมาเฉพาะตอนพิจารณาครั้งแรก (ยังไม่มีใครอนุมัติ) ของสาย สพป. เท่านั้น
   */
  const finalApproverId = Number((req.body || {}).final_approver_id) || 0;
  /*
   * ผู้ตรวจสอบ (สายสถานศึกษา ขั้น 1) เลือก "ผู้บังคับบัญชาขั้นต้น" ได้ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   → คนที่เลือกกลายเป็นผู้บังคับบัญชาขั้นต้น (ขั้นที่ 2) ของคำขอใบนั้น
   *   ส่งมาเฉพาะตอนพิจารณาครั้งแรกของผู้ตรวจสอบเท่านั้น
   */
  const chosenSupervisorId = Number((req.body || {}).chosen_supervisor_id) || 0;
  // ถ้ามี position ให้ใช้ position ที่เลือกแทน position ของผู้ใช้
  const user = position ? Object.assign({}, req.user, { position }) : req.user;
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT user_id, approval_data, status, final_approver_id, chosen_supervisor_id FROM travel_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (chosenSupervisorId) {
    const group = await approvals.userGroupOf(row.user_id);
    if (group !== 'school') {
      return res.status(400).json({ error: 'การเลือกผู้บังคับบัญชาขั้นต้นใช้กับสายสถานศึกษาเท่านั้น' });
    }
    if (approvals.parseApprovals(row.approval_data).length > 0) {
      return res.status(400).json({ error: 'เลือกผู้บังคับบัญชาขั้นต้นได้เฉพาะตอนผู้ตรวจสอบพิจารณาครั้งแรกเท่านั้น' });
    }
    const baseLevels = await approvals.travelChainLevels(row.user_id);
    if (Number(baseLevels[0]) !== 1) {
      return res.status(400).json({ error: 'ขั้นนี้ไม่ใช่ขั้นของผู้ตรวจสอบ ไม่ต้องเลือกผู้บังคับบัญชาขั้นต้น' });
    }
    // ต้องเป็นผู้ที่มีสิทธิ์พิจารณาขั้นนี้จริง (กันคนอื่นตั้งค่าแล้วโดน 403 ทีหลัง)
    if (!await approvals.canTravelApprover(user, Number(baseLevels[0]), id)) {
      return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาคำขอในขั้นนี้' });
    }
    const supervisors = await approvals.travelSupervisorCandidates();
    if (!supervisors.some((s) => Number(s.id) === chosenSupervisorId)) {
      return res.status(400).json({ error: 'ผู้บังคับบัญชาขั้นต้นที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
    }
    await db.prepare('UPDATE travel_requests SET chosen_supervisor_id = ? WHERE id = ?').run(chosenSupervisorId, id);
    row.chosen_supervisor_id = chosenSupervisorId;
  }
  if (finalApproverId) {
    const group = await approvals.userGroupOf(row.user_id);
    const doneCount = approvals.parseApprovals(row.approval_data).length;
    const currentLevels = await approvals.travelLevelsForRequest(row);
    const curLevel = Number(currentLevels[doneCount]) || 0;
    const finalLv = approvals.travelFinalLevel(group);
    if (row.final_approver_id) {
      return res.status(400).json({ error: 'คำขอนี้เลือกผู้อนุมัติไว้แล้ว' });
    }
    if (!curLevel || curLevel === finalLv) {
      return res.status(400).json({ error: 'ขั้นนี้เป็นขั้นของผู้อนุมัติอยู่แล้ว ไม่ต้องเลือกผู้อนุมัติ' });
    }
    // ต้องเป็นผู้ที่มีสิทธิ์พิจารณาขั้นนี้จริง (กันคนอื่นตั้งค่าแล้วโดน 403 ทีหลัง)
    if (!await approvals.canTravelApprover(user, curLevel, id)) {
      return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาคำขอในขั้นนี้' });
    }
    const candidates = await approvals.travelFinalApproverCandidates();
    if (!candidates.some((c) => Number(c.id) === finalApproverId)) {
      return res.status(400).json({ error: 'ผู้อนุมัติที่เลือกไม่ได้อยู่ในรายชื่อผู้อนุมัติที่กำหนดไว้' });
    }
    await db.prepare('UPDATE travel_requests SET final_approver_id = ? WHERE id = ?').run(finalApproverId, id);
    row.final_approver_id = finalApproverId;
  }
  // สายจริงของคำขอใบนี้ — ถ้าเลือกผู้อนุมัติไว้ ต้องมีขั้นผู้อนุมัติอยู่ในสายเสมอ
  const levels = await approvals.travelLevelsForRequest(row);
  const chain = levels;
  const result = await approvals.approveRequest({ table: 'travel_requests', system: 'travel', id, user, note,
    canApproveFn: async (u, lvl) => { return  await approvals.canTravelApprover(u, lvl, id) },
    // ⚠️ ต้องส่งสายจริง ไม่ใช่ค่า approval_travel ตรง ๆ
    //   ค่ากลางทำให้คอลัมน์ "ผู้อนุมัติ" ที่ตั้งไว้ไม่เคยถูกใช้ (จริงบนระบบจริง approval_travel = 1)
    //   ดูที่ approvals.travelChainLevels()
    levelsFn: () => levels,
    levelLabelFn: (lvl) => approvals.travelLevelLabel(row ? row.user_id : null, lvl) });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ส่ง final_approver_id + chosen_supervisor_id + สายจริงกลับไปให้หน้าเว็บอัปเดตแถวนี้ได้ทันที
  if (result.row) {
    result.row.chain = levels;
    if (Number(row.final_approver_id)) result.row.final_approver_id = Number(row.final_approver_id);
    if (Number(row.chosen_supervisor_id)) result.row.chosen_supervisor_id = Number(row.chosen_supervisor_id);
  }
  if (result.approved) {
    // อนุมัติครบขั้นแล้ว → แจ้งเตือน Telegram (ข้อความสีเขียว 🟢) ไปยังผู้ยื่นคำขอ
    await telegram.notifyRequest({ system: 'travel', id: id, approved: true, deciderName: req.user.full_name, note });
    // แจ้งคณะผู้ร่วมเดินทางที่เลือกไว้ในส่วน "พร้อมด้วยคณะ" ด้วย
    await telegram.notifyTravelCompanions(id, { approved: true, deciderName: req.user.full_name, note });
  } else if (result.level >= 1) {
    // ยังไม่ครบสาย → แจ้งผู้พิจารณาขั้นถัดไปตามสายจริง
    // ⚠️ ต้องหาจาก chain ไม่ใช่เดาเองว่าขั้น 2 คือใคร
    const nextLv = chain[chain.indexOf(result.level) + 1];
    if (nextLv) await telegram.notifyTravelNextLevel(id, req.user.full_name, nextLv);
  }
  res.json(result);
});

router.put('/travel/:id/reject', auth.requireApprover, async (req, res) => {
  const { note } = req.body || {};
  const result = await approvals.rejectRequest({ table: 'travel_requests', id: Number(req.params.id), user: req.user, note });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ไม่อนุมัติ → แจ้งเตือนทันที (ข้อความสีแดง 🔴) ไปยังผู้ขอ
  await telegram.notifyRequest({ system: 'travel', id: Number(req.params.id), approved: false, deciderName: req.user.full_name, note });
  res.json(result);
});

router.delete('/travel/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id FROM travel_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (!canEdit(req.user, row)) return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบรายการนี้' });
  await db.prepare('DELETE FROM travel_requests WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบรายการเรียบร้อย' });
});

// ---------- เมนู 8: ขออนุญาตลา ----------
const LEAVE_TYPES = ['ลากิจ', 'ลาป่วย', 'ลาพักผ่อน', 'ลาคลอดบุตร', 'ลาเข้ารับการตรวจคัดเลือก', 'ลาอื่น ๆ'];
/*
 * ตัวเลือก "ผลการพิจารณา" ที่ admin แก้ไขได้ในฟอร์มแก้ไขคำขอลา (ผู้ใช้สั่ง 22 ธ.ค. 2569)
 *   เก็บใน approval_data[].choices (แยกจาก note ข้อความอิสระ) — คงค่าเดิมไว้ถ้าไม่ส่งมา
 */
const LEAVE_ADMIN_CHOICES = {
  1: ['ตรวจสอบแล้ว'],
  2: ['เห็นควรอนุญาต', 'ไม่เห็นควรอนุญาต'],
  3: ['อนุญาต', 'ไม่อนุญาต'],
};

router.get('/leaves', auth.requireAuth, async (req, res) => {
  const { status, group, year, ugroup, round } = req.query;  let sql = `SELECT l.*, u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace,
    u.signature AS user_signature,
    d.full_name AS delegate_name, d.position AS delegate_position FROM leave_requests l
    LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users d ON d.id = l.delegate_to WHERE 1=1`;
  const args = [];
  if (group === 'vacation') {
    sql += " AND l.leave_type = 'ลาพักผ่อน'";
  } else if (group === 'general') {
    sql += " AND l.leave_type != 'ลาพักผ่อน'";
  }
  // รอบพิจารณาความชอบ: round1 = 1 ต.ค. ปีที่ผ่านมา - 31 มี.ค. | round2 = 1 เม.ย. - 30 ก.ย. | year = ในรอบปี
  // ยึดปีตามพารามิเตอร์ year (พ.ศ.) ถ้าส่งมา — ทำให้เลือกดูรายการปีอื่น (เช่น ปี 2570) ได้ ไม่ล็อกที่ปีปัจจุบัน
  const yBE = Number(year) || getFiscalYearBE();
  if (round === 'round1' || round === 'round2') {
    const y = yBE - 543;
    const from = round === 'round1' ? (y - 1) + '-10-01' : y + '-04-01';
    const to = round === 'round1' ? y + '-03-31' : y + '-09-30';
    sql += ' AND l.date_from >= ? AND l.date_from <= ?';
    args.push(from, to);
  } else if (round === 'year') {
    // ในรอบปี = ทั้งปีงบประมาณ (1 ต.ค. ปีก่อน - 30 ก.ย. ปีที่เลือก) — ครอบคลุมรอบที่ 1 + รอบที่ 2 พอดี
    const y = yBE - 543;
    sql += " AND l.date_from >= ? AND l.date_from <= ?";
    args.push((y - 1) + '-10-01', y + '-09-30');
  }
  // แยกรายการตามกลุ่มผู้ใช้: ugroup=office → เจ้าหน้าที่ สพป.แพร่ เขต 2 | ugroup=school → เจ้าหน้าที่สถานศึกษา
  if (ugroup === 'office') { sql += " AND COALESCE(u.user_group, 'office') = 'office'"; }
  if (ugroup === 'school') { sql += " AND COALESCE(u.user_group, 'office') = 'school'"; }
  if (status) { sql += ' AND l.status = ?'; args.push(status); }
  // ปีงบประมาณ (ปี พ.ศ.): 1 ต.ค. ปีก่อน - 30 ก.ย. ปีที่เลือก (เช่น ปีงบประมาณ 2569 = 1 ต.ค. 2568 - 30 ก.ย. 2569)
  if (year) { const yCE = Number(year) - 543; sql += " AND l.date_from >= ? AND l.date_from <= ?"; args.push((yCE - 1) + '-10-01', yCE + '-09-30'); }
  sql += ' ORDER BY l.id DESC';
  const rows = await db.prepare(sql).all(...args);
  // สายอนุมัติต่างกันตามคน (ตั้งในหน้าเจ้าหน้าที่การลา) → คำนวณครั้งเดียวต่อผู้ขอ
  const out = [];
  for (const r of rows) {
    // ลบเจ้าหน้าที่ออกจากระบบแล้ว คำขอยังอยู่ (LEFT JOIN) — ใช้ snapshot แทนข้อมูล users ที่หายไป
    userSnapshot.applyRequesterSnapshot(r);
    userSnapshot.applyDelegateSnapshot(r);
    // สายจริงของคำขอใบนี้ (รวมผู้อนุมัติขั้นต้น/ผู้อนุมัติที่ถูกเลือกไว้)
    const chain = await approvals.leaveLevelsForRequest(r);
    out.push({
      ...r,
      chain,
      required_levels: chain.length,
      approvals: approvals.parseApprovals(r.approval_data),
    });
  }
  res.json({ requests: out });
});

// รายชื่อบุคลากรในกลุ่มงานเดียวกัน (สำหรับมอบหมายงาน)
router.get('/leave-users', auth.requireAuth, async (req, res) => {
  const wp = req.user.workplace || '';
  if (!wp) return res.json({ users: [] });
  // กรองด้วย workplace อยู่แล้ว (เป็นกลุ่มเดียว) → เหลือแค่เรียงตามอันดับตำแหน่ง
  // ⚠️ เดิม ORDER BY full_name (A-Z ไทย) ไม่ตรงกับหน้าเจ้าหน้าที่
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position,
             workplace, staff_no, user_group, school_code, current_school
     FROM users WHERE workplace = ? AND status = 'active' AND id != ?`).all(wp, req.user.id);
  res.json({ users: staffSort.sortStaff(rows, req.user.user_group === 'school' ? 'school' : 'office') });
});

// ข้อมูลเจ้าหน้าที่การลา 3 ลำดับ (อ่านได้ทุกคน — ใช้เช็คสิทธิ์ ผู้ตรวจสอบ) — รวมทั้ง 2 กลุ่ม (สพป. + สถานศึกษา)
router.get('/leave-approvers-public', auth.requireAuth, async (req, res) => {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
  const rowSchool = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers_school'").get();
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  // Flatten per-person data to unique approver IDs per level
  const flatten = (lvData) => {
    if (Array.isArray(lvData)) return lvData.map(Number).filter(Boolean);
    if (lvData && typeof lvData === 'object') {
      const ids = new Set();
      for (const k in lvData) { const v = Number(lvData[k]); if (v) ids.add(v); }
      return [...ids];
    }
    return [];
  };
  let objSchool = {};
  try { objSchool = JSON.parse(rowSchool ? rowSchool.value : '{}'); } catch (e) { /* ignore */ }
  // รวมทั้งสองชุด (office + school) เพื่อให้สิทธิ์ผู้ตรวจสอบ/ผู้อนุมัติครอบคลุมทุกกลุ่ม
  const merged = { '1': {}, '2': {}, '3': {} };
  for (var src of [obj, objSchool]) {
    for (var lv0 = 1; lv0 <= 3; lv0++) {
      var d0 = src[String(lv0)] || {};
      if (typeof d0 === 'object' && !Array.isArray(d0)) {
        for (var k0 in d0) { var v0 = Number(d0[k0]); if (v0) merged[String(lv0)][String(k0)] = v0; }
      }
    }
  }
  const result = { 1: flatten(merged['1']), 2: flatten(merged['2']), 3: flatten(merged['3']) };
  /*
   * schoolApprovers = ผู้ที่ถูกกำหนดใน "เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ)" เท่านั้น
   *   ใช้ให้เจ้าหน้าที่ สพป. ที่เป็นผู้อนุมัติสายสถานศึกษาเห็นแท็บ
   *   "ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)" (ผู้ใช้สั่ง 11 พ.ย. 2569)
   */
  const schoolApprovers = {
    1: flatten(objSchool['1']),
    2: flatten(objSchool['2']),
    3: flatten(objSchool['3']),
  };
  // Also include per-person map so frontend can check per-requester assignment
  const perPerson = { 1: {}, 2: {}, 3: {} };
  for (var lv = 1; lv <= 3; lv++) {
    var lvData = merged[String(lv)] || {};
    if (typeof lvData === 'object' && !Array.isArray(lvData)) {
      for (var k in lvData) { var v = Number(lvData[k]); if (v) perPerson[lv][String(k)] = v; }
    }
  }
  res.json({ approvers: result, perPerson, schoolApprovers });
});

/**
 * รายชื่อตัวเลือก "ผู้อนุมัติขั้นต้น" (level 2) / "ผู้อนุมัติ" (level 3)
 *   ดึงจากคอลัมน์ ❷ / ❸ ของหน้า ⊛ เจ้าหน้าที่การลา (3 ลำดับ)
 *   scope=office → leave_approvers · scope=school → leave_approvers_school
 *   ใช้ในหน้าต่าง "ตรวจสอบ" และ "อนุมัติขั้นต้น" ของเมนูขออนุญาตลา
 */
router.get('/leave/approver-candidates', auth.requireAuth, async (req, res) => {
  const scope = req.query.scope === 'school' ? 'school' : 'office';
  // รองรับขั้น 1 (ผู้ตรวจสอบ) ด้วย — admin ใช้เลือกผู้อนุมัติทุกขั้นในฟอร์มแก้ไข (22 ธ.ค. 2569)
  const lvRaw = Number(req.query.level);
  const level = [1, 2, 3].includes(lvRaw) ? lvRaw : 2;
  const approvers = await approvals.leaveApproverCandidates(scope, level);
  res.json({ approvers });
});

// ดึงข้อมูลเจ้าหน้าที่ (สำหรับ user ทุกคน)
router.get('/staff-public/:id', auth.requireAuth, async (req, res) => {
  const u = await db.prepare('SELECT id, citizen_id, title, first_name, last_name, full_name, nickname, position, workplace, phone, email, signature, photo, status, can_approve, role FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  res.json({ user: u });
});

// สถิติการลาปีงบประมาณนี้ (ต.ค. - ก.ย.)
router.get('/leave-stats', auth.requireAuth, async (req, res) => {
  const userId = Number(req.query.userId) || req.user.id;
  // excludeId = ไม่นับรายการนี้ (ใช้เมื่อเปิดดู/ตรวจสอบรายการที่กำลังรออนุมัติ เพื่อไม่ให้นับตัวเองใน "ลามาแล้ว")
  const excludeId = Number(req.query.excludeId) || 0;
  const excl = excludeId ? ' AND id != ' + excludeId : '';
  const todayIso = simdate.todayISO(); // YYYY-MM-DD (วันจำลองเมื่อเปิดโหมดจำลอง)
  // ปีงบประมาณ = ต.ค.ปีนี้ ถึง ก.ย.ปีหน้า
  const fyCE = Number(todayIso.slice(0, 4)), fyMo = Number(todayIso.slice(5, 7));
  const fy = fyMo >= 10 ? fyCE : fyCE - 1;
  const fyFrom = `${fy}-10-01`;
  const fyTo = `${fy + 1}-09-30`;    // เพิ่ม "ลาบวช" + "การลาไปช่วยเหลือภริยาที่คลอดบุตร" ตามประเภทที่เพิ่มใหม่ (25–27 พ.ย. 2569)
    const types = ['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', 'การลาไปช่วยเหลือภริยาที่คลอดบุตร', 'ลาบวช'];
    const stats = await Promise.all(types.map(async (t) => {
      const row = await db.prepare(`SELECT COALESCE(SUM(days), 0) as total
        FROM leave_requests WHERE user_id = ? AND leave_type = ?
        AND status IN ('approved', 'pending') AND date_from >= ? AND date_from <= ?${excl}`).get(userId, t, fyFrom, fyTo);
      return { leave_type: t, used: row.total };
    }));
    // ลาพักผ่อน: นับตามวันที่ลาในปีงบประมาณเดียวกัน (1 ต.ค. - 30 ก.ย.) — ไม่อิงเลขที่ (เลขที่รันตามปี พ.ศ.)
    const vacRow = await db.prepare(`SELECT COALESCE(SUM(days), 0) as total
      FROM leave_requests WHERE user_id = ? AND leave_type = 'ลาพักผ่อน'
      AND status IN ('approved', 'pending') AND date_from >= ? AND date_from <= ?${excl}`).get(userId, fyFrom, fyTo);
    stats.push({ leave_type: 'ลาพักผ่อน', used: vacRow.total });
    res.json({ stats, fyYear: fy });
});

// ดึงรายการลาล่าสุดของผู้ใช้ (ลาป่วย/ลากิจ/ลาคลอดบุตร/ช่วยเหลือภริยา/ลาบวช)
router.get('/leave-last', auth.requireAuth, async (req, res) => {
  const userId = req.user.id;
  const row = await db.prepare(`SELECT date_from, date_to, days, leave_type
    FROM leave_requests WHERE user_id = ? AND leave_type IN ('ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', 'การลาไปช่วยเหลือภริยาที่คลอดบุตร', 'ลาบวช')
    AND status IN ('approved', 'pending') ORDER BY id DESC LIMIT 1`).get(userId);
  res.json({ last: row || null });
});

/**
 * สร้าง JSON snapshot ของคำขอลา = ตัวตนผู้ขอลา ณ วันยื่น + ผู้รับมอบหมายงาน (delegate)
 *   ลบเจ้าหน้าที่ผู้รับมอบหมายภายหลัง → ใบลายังแสดงชื่อเดิม
 */
async function buildLeaveSnapshot(requesterUser, delegateTo) {
  const snap = userSnapshot.snapshotUser(requesterUser) || {};
  const did = Number(delegateTo) || 0;
  if (did) {
    const d = await db.prepare('SELECT title, full_name, first_name, last_name, position, workplace FROM users WHERE id = ?').get(did);
    const ds = userSnapshot.snapshotDelegate(d);
    if (ds) snap.delegate = ds;
  }
  return JSON.stringify(snap);
}

router.post('/leaves', auth.requireAuth, uploadLeavesDyn.single('attachment'), uploadErrorHandler, async (req, res) => {
  const b = req.body || {};
  if (!b.leave_type) return res.status(400).json({ error: 'กรุณาเลือกประเภทการลา' });
  if (!b.date_from || !b.date_to) return res.status(400).json({ error: 'กรุณาระบุวันลา (จาก-ถึง)' });
  if (b.leave_type === 'ลากิจ' && (!b.reason || !String(b.reason).trim())) return res.status(400).json({ error: 'กรุณากรอกเหตุผลการลากิจ' });
  const days = b.days || daysBetween(b.date_from, b.date_to);
  const attachment = req.file ? getSchoolPrefix(req) + 'leaves/' + req.file.filename : null;
  const info = await db.prepare(`INSERT INTO leave_requests
    (leave_no, user_id, leave_type, date_from, date_to, days, reason, address, phone,
     writing_at, last_leave_from, last_leave_to, last_leave_days, attachment, delegate_to,
     requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    // ⚠️ nextLeaveNo เป็น async (ไปอ่านตารางเพื่อหาเลขที่กำลังใช้สูงสุด)
    //    ถ้าไม่ await → ได้ Promise ไปแทนเลขที่ → mysql2 โยน
    //      TypeError: The first argument must be of type string ... Received an instance of Promise
    //      → หน้าเว็บขึ้น "เกิดข้อผิดพลาดในระบบ [POST /api/leaves · HTTP 500]"
    //    ทุกครั้ง ไม่ว่าจะกรอกอะไร — ใช้งานไม่ได้เลยตั้งแต่ commit แรก
    .run(await nextLeaveNo(b.leave_type), req.user.id,
    b.leave_type, b.date_from, b.date_to, days, (b.reason ? String(b.reason).trim() : null),
    (b.address || '').trim(), (b.phone || '').trim(),
    (b.writing_at || '').trim(),
    b.last_leave_from || null, b.last_leave_to || null,
    b.last_leave_days ? Number(b.last_leave_days) : null,
    attachment,
    b.delegate_to ? Number(b.delegate_to) : null,
    // snapshot ตัวตนผู้ขอลา ณ วันยื่น + ผู้รับมอบหมายงาน — เปลี่ยนลายเซ็น/ตำแหน่งภายหลังต้องไม่กระทบใบลาเก่า
    await buildLeaveSnapshot(req.user, b.delegate_to));
  res.json({ ok: true, id: info.lastInsertRowid, message: 'ส่งคำขอลาเรียบร้อย รอผู้ตรวจสอบตรวจสอบ' });
  // แจ้งเตือน Telegram ไปยังผู้ตรวจสอบ (level 1)
  await telegram.notifyLeaveSubmitted(info.lastInsertRowid);
});

// ผู้ตรวจสอบ: กด 'ตรวจสอบแล้ว' → ส่งต่อผู้อนุมัติขั้นต้น
router.put('/leaves/:id/review', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (row.status !== 'pending') return res.status(400).json({ error: 'รายการนี้ไม่รอการตรวจสอบแล้ว' });
  if (row.reviewed) return res.status(400).json({ error: 'รายการนี้ได้รับการตรวจสอบแล้ว' });
  // ตรวจสอบสิทธิ์: ต้องเป็นผู้ตรวจสอบ (leave_approvers level 1 ของกลุ่มผู้ขอ) หรือ admin
  const isAdmin = req.user.role === 'admin';
  let isInspector = false;
  const laRow = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(await requesterApproverKey(row.user_id));
  try {
    const la = JSON.parse(laRow ? laRow.value : '{}');
    const lv1 = la['1'] || {};
    const requesterId = String(row.user_id);
    if (Array.isArray(lv1)) {
      // Old format: global array of inspector IDs
      isInspector = lv1.map(Number).includes(req.user.id);
    } else if (typeof lv1 === 'object') {
      // Per-person format: lv1[requesterId] = inspectorId
      isInspector = Number(lv1[requesterId]) === req.user.id;
    }
  } catch (e) { /* ignore */ }
  if (!isAdmin && !isInspector) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ตรวจสอบคำขอนี้' });

  /*
   * ตัวเลือกของหน้าตรวจสอบ:
   *   · ปกติ → เลือก "ผู้อนุมัติขั้นต้น" (คอลัมน์ ❷ → chosen_level2_id)
   *   · คำขอลาพักผ่อน + ติ๊ก "ข้ามผู้อนุมัติขั้นต้น" → เลือก "ผู้อนุมัติ" (คอลัมน์ ❸ → chosen_level3_id)
   *     และบันทึก skip_level2 = 1 เพื่อให้สายของคำขอเป็น [1,3] (ส่งถึงผู้อนุมัติเลย)
   */
  const b = req.body || {};
  const skipLevel2 = b.skip_level2 === true || b.skip_level2 === 1 || b.skip_level2 === '1' || b.skip_level2 === 'true';
  const chosenLevel2Id = Number(b.chosen_level2_id) || 0;
  const chosenLevel3Id = Number(b.chosen_level3_id) || 0;
  if (skipLevel2) {
    if (row.leave_type !== 'ลาพักผ่อน') {
      return res.status(400).json({ error: 'ข้ามผู้อนุมัติขั้นต้นใช้ได้เฉพาะคำขอลาพักผ่อนเท่านั้น' });
    }
    if (!chosenLevel3Id) {
      return res.status(400).json({ error: 'กรุณาเลือกผู้อนุมัติเมื่อข้ามผู้อนุมัติขั้นต้น' });
    }
    const key = await requesterApproverKey(row.user_id);
    const scope = key === 'leave_approvers_school' ? 'school' : 'office';
    const candidates = await approvals.leaveApproverCandidates(scope, 3);
    if (!candidates.some((c) => Number(c.id) === chosenLevel3Id)) {
      return res.status(400).json({ error: 'ผู้อนุมัติที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
    }
    await db.prepare('UPDATE leave_requests SET skip_level2 = 1, chosen_level2_id = NULL, chosen_level3_id = ? WHERE id = ?')
      .run(chosenLevel3Id, id);
    row.skip_level2 = 1;
    row.chosen_level2_id = null;
    row.chosen_level3_id = chosenLevel3Id;
  } else if (chosenLevel2Id) {
    const key = await requesterApproverKey(row.user_id);
    const scope = key === 'leave_approvers_school' ? 'school' : 'office';
    const candidates = await approvals.leaveApproverCandidates(scope, 2);
    if (!candidates.some((c) => Number(c.id) === chosenLevel2Id)) {
      return res.status(400).json({ error: 'ผู้อนุมัติขั้นต้นที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
    }
    await db.prepare('UPDATE leave_requests SET chosen_level2_id = ? WHERE id = ?').run(chosenLevel2Id, id);
    row.chosen_level2_id = chosenLevel2Id;
  }

  // สายจริงของผู้ขอคนนี้ (ตั้งไว้ในหน้าเจ้าหน้าที่การลา + ผู้อนุมัติที่เลือก/ข้ามขั้นต้น)
  const chain = await approvals.leaveLevelsForRequest(row);
  // ตั้งไว้แค่ขั้นเดียว (❶ ผู้ตรวจสอบ) → ไม่ต้องส่งต่อ ให้จบที่ตรวจสอบเลย
  // ไม่งั้นคำขาจะค้างเป็น pending เพราะไม่มีขั้นที่สองให้กด
  const reviewOnly = chain.length <= 1;

  // บันทึกว่าตรวจสอบแล้ว + เพิ่ม level 1 ใน approval_data + บันทึกสถิติที่แก้ไข
  const reviewedStats = req.body.reviewed_stats || null;
  const existingApprovals = approvals.parseApprovals(row.approval_data);
  // decidedAt ค่าเดียว ใช้ทั้ง approvals[].at และคอลัมน์ decided_at ต้องตรงกัน
  //   ถ้าเรียก auth.now() แยกสองที่ อาจต่างกัน 1 วินาที → หน้าเว็บกับฐานไม่ตรงกัน
  const decidedAt = auth.now();
  // snapshot ผู้ตรวจสอบ (ชื่อ/ตำแหน่ง/ลายเซ็น) — ลบเจ้าหน้าที่ภายหลังใบลาต้องยังแสดงลายเซ็นเดิม
  existingApprovals.push({
    level: 1,
    by: req.user.id,
    name: req.user.full_name,
    title: req.user.title || '',
    first_name: req.user.first_name || '',
    last_name: req.user.last_name || '',
    position: req.user.position || '',
    workplace: req.user.workplace || '',
    signature: req.user.signature || '',
    role: req.user.role,
    at: decidedAt,
    note: 'ตรวจสอบแล้ว',
  });
  if (reviewOnly) {
    await db.prepare('UPDATE leave_requests SET reviewed = 1, approval_level = 1, reviewed_stats = ?, approval_data = ?, status = ?, decided_by = ?, decided_at = ? WHERE id = ?')
      .run(reviewedStats ? JSON.stringify(reviewedStats) : null, JSON.stringify(existingApprovals), 'approved', req.user.id, decidedAt, id);
    await telegram.notifyRequest({ system: 'leave', id, approved: true, deciderName: req.user.full_name, note: 'ตรวจสอบแล้ว (ไม่มีขั้นอนุมัติถัดไป)' });
    return res.json({
      ok: true,
      chain,
      // row = สถานะจริงหลังบันทึก — สายที่ตั้งไว้มีแค่ขั้นตรวจสอบ
      //   สถานะจึงเปลี่ยนเป็น approved ทันทีโดยไม่ต้องรอผู้อนุมัติขั้นถัดไป
      //   (ถ้าไม่คืน row หน้าเว็บจะยังโชว์ "รออนุมัติ" จนกว่าจะรีเฟรช)
      row: {
        reviewed: 1,
        approval_level: 1,
        approvals: existingApprovals,
        status: 'approved',
        required_levels: chain.length,
        chain,
        chosen_level2_id: Number(row.chosen_level2_id) || null,
        chosen_level3_id: Number(row.chosen_level3_id) || null,
        skip_level2: Number(row.skip_level2) || 0,
        decided_by: req.user.id,
        decided_at: decidedAt,
      },
      message: '✅ ตรวจสอบแล้ว อนุมัติเรียบร้อย (สายของคุณมีเพียงขั้นตรวจสอบ)',
    });
  }

  // เลื่อน approval_level → 1 เพื่อให้ระบบนับว่าคำขอกำลังรอผู้อนุมัติขั้นถัดไป
  await db.prepare('UPDATE leave_requests SET reviewed = 1, approval_level = 1, reviewed_stats = ?, approval_data = ? WHERE id = ?').run(reviewedStats ? JSON.stringify(reviewedStats) : null, JSON.stringify(existingApprovals), id);
  // แจ้งเตือน Telegram ไปยังผู้อนุมัติขั้นถัดไป (ขั้นจริงตามสาย ไม่ใช่ 3 แบบตายตัว)
  await telegram.notifyLeaveNextLevel(id, req.user.full_name, chain[1], 1);
  const next = chain[1];
  res.json({
    ok: true,
    chain,
    // row = สถานะจริงหลังบันทึก — ยังรอผู้อนุมัติขั้นถัดไป แต่ขั้นที่ 1 (ตรวจสอบ) ถือว่าเสร็จแล้ว
    row: {
      reviewed: 1,
      approval_level: 1,
      approvals: existingApprovals,
      status: 'pending',
      required_levels: chain.length,
      chain,
      chosen_level2_id: Number(row.chosen_level2_id) || null,
      chosen_level3_id: Number(row.chosen_level3_id) || null,
      skip_level2: Number(row.skip_level2) || 0,
    },
    message: next === 3
      ? '✅ ตรวจสอบแล้ว ส่งต่อผู้อนุมัติเรียบร้อย'
      : '✅ ตรวจสอบแล้ว ส่งต่อผู้อนุมัติขั้นต้นเรียบร้อย',
  });
});

router.put('/leaves/:id/approve', auth.requireAuth, async (req, res) => {
  const { note, position } = req.body || {};
  /*
   * ตำแหน่งที่เลือกจากหน้าต่าง "ยืนยันการดำเนินการ" (ผู้ใช้สั่ง 10 พ.ย. 2569)
   *   ใช้แทน position ของบัญชีผู้ใช้ตอนบันทึกลง approval_data
   *   (เหมือนเส้นทางอนุมัติไปราชการ — เลือก "ปฏิบัติหน้าที่ราชการแทน..." ได้)
   */
  const approver = position ? Object.assign({}, req.user, { position: String(position) }) : req.user;
  const id = Number(req.params.id);
  // ตรวจสอบว่าผู้ใช้มีสิทธิ์อนุมัติขั้นนี้จริง (ใช้สายของคำขอใบนี้ + ผู้อนุมัติที่ถูกเลือก)
  const row = await db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (row.status !== 'pending') return res.status(400).json({ error: 'รายการนี้ไม่รอการอนุมัติแล้ว' });
  const approvalsData = approvals.parseApprovals(row.approval_data);
  // สายอนุมัติจริงของคำขอใบนี้ = ขั้นที่ตั้งไว้ในหน้าเจ้าหน้าที่การลา
  //   + ขั้นที่ถูกเพิ่มเพราะมีการเลือกผู้อนุมัติเอง (chosen_level2_id / chosen_level3_id)
  //   เช่น [1,2,3] = ตรวจสอบ→ขั้นต้น→อนุมัติ | [1,3] = ตรวจสอบ→อนุมัติ (ข้าม ❷)
  let chain = await approvals.leaveLevelsForRequest(row);
  const nextLevel = chain[approvalsData.length];
  if (!nextLevel) return res.status(400).json({ error: 'รายการนี้ได้รับการอนุมัติครบทุกขั้นแล้ว' });
  const isAdmin = req.user.role === 'admin';
  let canDo = isAdmin;
  if (!canDo) {
    const ids = await approvals.leaveApproverIdsForRequest(row, nextLevel);
    canDo = ids.includes(Number(req.user.id));
  }
  if (!canDo) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์อนุมัติขั้นนี้' });

  /*
   * ผู้อนุมัติขั้นต้นเลือก "ผู้อนุมัติ" เองได้ (คอลัมน์ ❸ ของหน้าตั้งค่าตามกลุ่มผู้ขอ)
   *   → คนที่เลือกกลายเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น (chosen_level3_id)
   *   ส่งมาได้เฉพาะตอนขั้นปัจจุบันเป็นขั้นอนุมัติขั้นต้น (ขั้น 2) และยังไม่เคยเลือก
   */
  const chosenLevel3Id = Number((req.body || {}).chosen_level3_id) || 0;
  if (chosenLevel3Id) {
    if (Number(nextLevel) !== 2) {
      return res.status(400).json({ error: 'เลือกผู้อนุมัติได้เฉพาะตอนอนุมัติขั้นต้นเท่านั้น' });
    }
    if (Number(row.chosen_level3_id)) {
      return res.status(400).json({ error: 'คำขอนี้เลือกผู้อนุมัติไว้แล้ว' });
    }
    const key = await requesterApproverKey(row.user_id);
    const scope = key === 'leave_approvers_school' ? 'school' : 'office';
    const candidates = await approvals.leaveApproverCandidates(scope, 3);
    if (!candidates.some((c) => Number(c.id) === chosenLevel3Id)) {
      return res.status(400).json({ error: 'ผู้อนุมัติที่เลือกไม่ได้อยู่ในรายชื่อที่กำหนดไว้' });
    }
    await db.prepare('UPDATE leave_requests SET chosen_level3_id = ? WHERE id = ?').run(chosenLevel3Id, id);
    row.chosen_level3_id = chosenLevel3Id;
    // เลือกผู้อนุมัติแล้ว → ต้องมีขั้น 3 อยู่ในสายของคำขอใบนี้เสมอ
    chain = await approvals.leaveLevelsForRequest(row);
  }

  const result = await approvals.approveRequest({ table: 'leave_requests', system: 'leave', id, user: approver, note,
    // ⚠️ ต้องส่งสายจริง ไม่ใช่ค่า approval_leave ตรง ๆ
    //   ระบบลามีขั้น "ตรวจสอบ" แยก และแต่ละคนมีจำนวนขั้นไม่เท่ากัน
    //   นับจาก approval_leave เดิม → คนที่ตั้งครบ 3 ขั้นกด "อนุมัติขั้นต้น"แล้วจบทันที
    levelsFn: () => chain,
    canApproveFn: () => canDo });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ส่งสายจริง + ผู้อนุมัติที่เลือกกลับไปให้หน้าเว็บอัปเดตแถวนี้ได้ทันที
  if (result.row) {
    result.row.chain = chain;
    result.row.chosen_level2_id = Number(row.chosen_level2_id) || null;
    result.row.chosen_level3_id = Number(row.chosen_level3_id) || null;
    result.row.skip_level2 = Number(row.skip_level2) || 0;
  }
  if (result.approved) {
    // อนุมัติครบทุกขั้น → แจ้ง Telegram กลับผู้ขอ (สีเขียว 🟢)
    await telegram.notifyRequest({ system: 'leave', id, approved: true, deciderName: req.user.full_name, note });
  } else {
    // ยังไม่ครบทุกขั้น → แจ้ง Telegram ไปยังผู้อนุมัติขั้นถัดไป (ขั้นจริงตามสาย + ผู้อนุมัติที่เลือก)
    const nextLv = chain[approvalsData.length + 1];
    if (nextLv) await telegram.notifyLeaveNextLevel(id, req.user.full_name, nextLv, nextLevel);
  }
  res.json(result);
});

router.put('/leaves/:id/reject', auth.requireAuth, async (req, res) => {
  const { note } = req.body || {};
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  // ตรวจสอบสิทธิ์: admin หรือผู้ที่เป็นผู้อนุมัติ/ผู้ตรวจสอบของผู้ขอ
  const isAdmin = req.user.role === 'admin';
  let canDo = false;
  if (isAdmin) { canDo = true; } else {
    // ผู้ที่เกี่ยวข้องกับคำขอใบนี้ (สายตั้งไว้ + ผู้อนุมัติที่ถูกเลือกเอง) เท่านั้นที่ไม่อนุมัติได้
    for (const lvl of [1, 2, 3]) {
      const ids = await approvals.leaveApproverIdsForRequest(row, lvl);
      // loop-exit: ตรงกับขั้นใดขั้นหนึ่งก็ถือว่าพิจารณาได้
      if (ids.includes(Number(req.user.id))) { canDo = true; break; } // loop-exit
    }
  }
  if (!canDo) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์พิจารณาคำขอนี้' });
  const result = await approvals.rejectRequest({ table: 'leave_requests', id, user: req.user, note, allowFn: () => true });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ไม่อนุมัติ → แจ้ง Telegram กลับผู้ขอ (สีแดง 🔴)
  await telegram.notifyRequest({ system: 'leave', id, approved: false, deciderName: req.user.full_name, note });
  res.json(result);
});

router.delete('/leaves/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (!canEdit(req.user, row)) return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบรายการนี้' });
  await db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบรายการเรียบร้อย' });
});

// ---------- ขอยกเลิกวันลา (เฉพาะรายการอนุมัติแล้ว — เจ้าของหรือ admin) ----------
// ส่งเรื่องให้ผู้ตรวจสอบ (level 1) พิจารณา และสิ้นสุดที่ผู้ตรวจสอบ (ไม่ส่งต่อขั้นถัดไป)
router.post('/leaves/:id/cancel-request', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id, status, cancel_status FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  const isOwner = row.user_id === req.user.id;
  const isAdmin = req.user.role === 'admin';
  if (!isOwner && !isAdmin) return res.status(403).json({ error: 'เฉพาะเจ้าของรายการหรือผู้ดูแลระบบเท่านั้น' });
  if (row.status !== 'approved') return res.status(400).json({ error: 'ยกเลิกได้เฉพาะรายการที่อนุมัติแล้วเท่านั้น' });
  if (row.cancel_status === 'cancel_requested') return res.status(400).json({ error: 'รายการนี้อยู่ระหว่างรอยกเลิกแล้ว' });
  await db.prepare("UPDATE leave_requests SET cancel_status = 'cancel_requested' WHERE id = ?").run(id);
  // แจ้งเตือน Telegram ไปยังผู้ตรวจสอบ (level 1 ของผู้ขอ) ว่ามีการขอยกเลิกวันลา
  await telegram.notifyLeaveCancelRequested(id);
  // row = สถานะจริงหลังบันทึก ให้หน้าเว็บอัปเดตแถวนี้ทันที
  res.json({
    ok: true,
    row: { id, cancel_status: 'cancel_requested' },
    message: 'ส่งคำขอยกเลิกวันลาไปยังผู้ตรวจสอบเรียบร้อย',
  });
});

// ผู้ตรวจสอบ: ยืนยันยกเลิกวันลา → ลบรายการ (สถิติคำนวณใหม่อัตโนมัติเพราะนับจากตาราง) + แจ้งผู้ขอ
router.put('/leaves/:id/cancel-confirm', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id, cancel_status FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (row.cancel_status !== 'cancel_requested') return res.status(400).json({ error: 'รายการนี้ไม่ได้อยู่ระหว่างรอยกเลิก' });
  const isAdmin = req.user.role === 'admin';
  let isInspector = false;
  const laRow = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(await requesterApproverKey(row.user_id));
  try {
    const la = JSON.parse(laRow ? laRow.value : '{}');
    const lv1 = la['1'] || {};
    const requesterId = String(row.user_id);
    if (Array.isArray(lv1)) {
      isInspector = lv1.map(Number).includes(req.user.id);
    } else if (typeof lv1 === 'object') {
      isInspector = Number(lv1[requesterId]) === req.user.id;
    }
  } catch (e) { /* ignore */ }
  if (!isAdmin && !isInspector) return res.status(403).json({ error: 'เฉพาะผู้ตรวจสอบของผู้ขอหรือผู้ดูแลระบบเท่านั้น' });
  // แจ้ง Telegram ผู้ขอยกเลิกก่อนลบรายการ (ต้องดึงข้อมูลแถวเดิม)
  await telegram.notifyLeaveCancelled(id, req.user.full_name);
  // ลบรายการวันลา — สถิติ (จำนวนครั้ง/จำนวนวัน) คำนวณจากตารางโดยตรง จึงถูกต้องทันทีหลังลบ
  await db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ยกเลิกวันลาเรียบร้อย รายการถูกลบและสถิติปรับใหม่แล้ว' });
});

// แก้ไขคำขอลา — เจ้าของหรือ admin (admin แก้ไขได้ทุกรายการในระบบ)
router.put('/leaves/:id', auth.requireAuth, uploadLeavesDyn.single('attachment'), uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (!canEdit(req.user, row)) return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขรายการนี้' });
  const isAdmin = req.user.role === 'admin';
  const b = req.body || {};
  /*
   * admin เปลี่ยนผู้อนุมัติของคำขอใบนี้ได้ทุกขั้นที่ยังไม่อนุมัติ (22 ธ.ค. 2569)
   *   · chosen_level1_id / chosen_level2_id / chosen_level3_id = ผู้ที่ถูกเลือก (0/ว่าง = ใช้ตามสายเดิม)
   *   · ขั้นที่อนุมัติไปแล้วเปลี่ยนไม่ได้ → คงการอนุมัติเดิมไว้ ("ไม่กระทบขั้นตอนที่อนุมัติแล้ว")
   *   · ต้องเป็นผู้ที่อยู่ในรายชื่อคอลัมน์ขั้นนั้นของกลุ่มผู้ขอ
   */
  let adminChosenPatch = null;
  if (isAdmin && (b.chosen_level1_id !== undefined || b.chosen_level2_id !== undefined || b.chosen_level3_id !== undefined)) {
    const doneLevels = new Set(approvals.parseApprovals(row.approval_data).map((a) => Number(a.level)));
    const picked = await leaveChosenPatchForAdmin(row, b, doneLevels);
    if (picked && picked.error) return res.status(picked.code || 400).json({ error: picked.error });
    adminChosenPatch = picked ? picked.patch : null;
  }
  const leaveType = b.leave_type ? String(b.leave_type).trim() : row.leave_type;
  if (leaveType === 'ลากิจ' && b.leave_type && (!b.reason || !String(b.reason).trim())) return res.status(400).json({ error: 'กรุณากรอกเหตุผลการลากิจ' });
  const dateFrom = b.date_from || row.date_from;
  const dateTo = b.date_to || row.date_to;
  const days = b.days ? Number(b.days) : row.days;
  const attachment = req.file ? getSchoolPrefix(req) + 'leaves/' + req.file.filename : row.attachment;
  /*
   * snapshot ผู้ขอ + ผู้รับมอบหมายงาน (เฉพาะเมื่อยังไม่มี snapshot หรือเปลี่ยนตัวผู้รับมอบหมาย)
   *   · แถวเก่าที่ยังไม่มี snapshot: ใช้ข้อมูล "เจ้าของใบลา" (row.user_id) ไม่ใช่ผู้ที่กดแก้ (อาจเป็น admin)
   *   · มี snapshot แล้ว: คงตัวตนเดิมไว้ เปลี่ยนเฉพาะ delegate ให้ตรงกับค่าที่เลือกใหม่
   */
  const newDelegateId = b.delegate_to ? Number(b.delegate_to) : 0;
  let leaveSnap = null;
  if (!row.requester_snapshot) {
    const ownerRow = await db.prepare(`SELECT title, full_name, first_name, last_name, position, workplace,
        signature, user_group, school_code FROM users WHERE id = ?`).get(row.user_id);
    leaveSnap = await buildLeaveSnapshot(ownerRow || req.user, newDelegateId);
  } else if (Number(row.delegate_to || 0) !== newDelegateId) {
    const cur = userSnapshot.parseSnapshot(row.requester_snapshot) || {};
    delete cur.delegate;
    if (newDelegateId) {
      const d = await db.prepare('SELECT title, full_name, first_name, last_name, position, workplace FROM users WHERE id = ?').get(newDelegateId);
      const ds = userSnapshot.snapshotDelegate(d);
      if (ds) cur.delegate = ds;
    }
    leaveSnap = JSON.stringify(cur);
  }
  await db.prepare(`UPDATE leave_requests SET
    leave_type = ?, date_from = ?, date_to = ?, days = ?, reason = ?, address = ?, phone = ?,
    writing_at = ?, last_leave_from = ?, last_leave_to = ?, last_leave_days = ?, attachment = ?, delegate_to = ?,
    requester_snapshot = COALESCE(?, requester_snapshot)
    WHERE id = ?`).run(
    leaveType, dateFrom, dateTo, days,
    b.reason !== undefined ? String(b.reason || '').trim() : (row.reason || ''),
    b.address !== undefined ? String(b.address || '').trim() : (row.address || ''),
    b.phone !== undefined ? String(b.phone || '').trim() : (row.phone || ''),
    b.writing_at !== undefined ? String(b.writing_at || '').trim() : (row.writing_at || ''),
    b.last_leave_from || null, b.last_leave_to || null,
    b.last_leave_days ? Number(b.last_leave_days) : null,
    attachment,
    b.delegate_to ? Number(b.delegate_to) : null,
    leaveSnap,
    id);

  if (adminChosenPatch) {
    await db.prepare('UPDATE leave_requests SET chosen_level1_id = ?, chosen_level2_id = ?, chosen_level3_id = ? WHERE id = ?')
      .run(adminChosenPatch[1] || null, adminChosenPatch[2] || null, adminChosenPatch[3] || null, id);
  }

  /*
   * admin แก้ไข "ผลการพิจารณา" ของขั้นที่อนุมัติแล้วได้ (22 ธ.ค. 2569)
   *   รับ approval_data = [{ level, note, position, choices }]
   *   · คงข้อมูลเดิมของแต่ละขั้นไว้ (ผู้พิจารณา/ชื่อ/ลายเซ็น/เวลา) เปลี่ยนเฉพาะที่ส่งมา
   *   · choices เก็บใน approval_data[].choices (ตรวจกับตัวเลือกที่อนุญาตตามขั้น)
   *   · ไม่แตะ status / approval_level / decided_by / decided_at → การอนุมัติเดิมไม่ถูกกระทบ
   */
  if (isAdmin && b.approval_data !== undefined) {
    let patchList = [];
    try {
      patchList = typeof b.approval_data === 'string' ? JSON.parse(b.approval_data || '[]') : b.approval_data;
    } catch (_e) { patchList = []; }
    if (Array.isArray(patchList) && patchList.length) {
      const arr = approvals.parseApprovals(row.approval_data) || [];
      for (const p of patchList) {
        const lv = Number(p && p.level);
        const entry = arr.find((x) => Number(x.level) === lv);
        if (!entry) continue;
        if (p.note !== undefined) entry.note = String(p.note || '').slice(0, 2000);
        if (p.position !== undefined) entry.position = String(p.position || '').slice(0, 300);
        if (p.choices !== undefined) {
          let rawChoices = p.choices;
          if (typeof rawChoices === 'string') {
            try { rawChoices = JSON.parse(rawChoices); } catch (_e) { rawChoices = []; }
          }
          const allowed = LEAVE_ADMIN_CHOICES[lv] || [];
          const picked = [];
          if (Array.isArray(rawChoices)) {
            for (const c of rawChoices) {
              const s = String(c || '').trim();
              if (allowed.includes(s) && !picked.includes(s)) picked.push(s);
            }
          }
          entry.choices = picked;
        }
      }
      await db.prepare('UPDATE leave_requests SET approval_data = ? WHERE id = ?').run(JSON.stringify(arr), id);
    }
  }

  res.json({ ok: true, message: 'แก้ไขคำขอลาเรียบร้อย' });
});

// ---------- วันลาพักผ่อนสะสมของฉัน (user ทั่วไปใช้ได้) ----------
/**
 * ผู้ใช้คนนี้ดูวันลาพักผ่อนสะสม "ของคนอื่น" ได้ไหม
 *   ใช้กับใบลา: ผู้เปิดดูอาจเป็น admin/ผู้อนุมัติ (ไม่ใช่เจ้าของใบลา)
 *   → ต้องแสดงยอดของ "ผู้ขอลา" ไม่ใช่ยอดของผู้เปิดดู (ผู้ใช้แจ้ง 16 พ.ย. 2569)
 */
async function canViewLeaveBalanceOfUser(user, targetUserId) {
  if (!user) return false;
  if (Number(user.id) === Number(targetUserId)) return true;
  if (user.role === 'admin') return true;
  if (user.can_approve) return true;
  const chain = await approvals.leaveChainLevels(targetUserId);
  for (const lv of chain) {
    const ids = await approvals.leaveApproverIdsFor(targetUserId, lv);
    // loop-exit: ตรงกับขั้นใดขั้นหนึ่งก็ถือว่าเป็นผู้อนุมัติของคนนี้
    if (ids.includes(Number(user.id))) return true; // loop-exit
  }
  return false;
}

router.get('/my-leave-balance', auth.requireAuth, async (req, res) => {
  // ค่าเริ่มต้น = ปีงบประมาณปัจจุบัน (1 ต.ค. เริ่มปีงบใหม่ทันที เช่น 1 ต.ค. 2569 = ปีงบประมาณ 2570) — เรียกดูปีเก่าได้ด้วย ?year=
  const year = Number(req.query.year) || getFiscalYearBE();
  /*
   * ?userId= ระบุเจ้าของยอด (ใบลาของคนอื่น)
   *   ⚠️ เดิมใช้ req.user.id เสมอ → ใบลาของครู 76/2570 แสดงยอดสะสมของผู้เปิดดู (เช่น 5 วัน)
   *      ทั้งที่ยอดจริงของครูคือ 20 วัน (ผู้ใช้แจ้ง 16 พ.ย. 2569)
   */
  const targetId = Number(req.query.userId) || req.user.id;
  if (!await canViewLeaveBalanceOfUser(req.user, targetId)) {
    return res.status(403).json({ error: 'ไม่มีสิทธิ์ดูวันลาพักผ่อนสะสมของเจ้าหน้าที่คนนี้' });
  }
  const bal = await db.prepare('SELECT vacation_accumulated, vacation_annual FROM user_leave_balances WHERE user_id = ? AND year = ?').get(targetId, year);
  const accumulated = bal ? bal.vacation_accumulated : 0;
  const annual = bal ? bal.vacation_annual : 10;
  const total = accumulated + annual;
  // ดึงยอดลาพักผ่อนที่ใช้ไปแล้ว "ปีงบประมาณนี้" (1 ต.ค. ปีก่อน - 30 ก.ย. ปีที่เลือก) — เดิมนับตามปีปฏิทินซึ่งคลาดเคลื่อนช่วง ต.ค.-ธ.ค.
  const usedRow = await db.prepare("SELECT COALESCE(SUM(days),0) as total FROM leave_requests WHERE user_id = ? AND leave_type = 'ลาพักผ่อน' AND status = 'approved' AND date_from >= ? AND date_from <= ?").get(targetId, (year - 544) + '-10-01', (year - 543) + '-09-30');
  const used = usedRow ? (usedRow.total || 0) : 0;
  const remaining = total - used;
  res.json({ accumulated, annual, total, used, remaining, year, userId: targetId });
});

// ---------- เมนู วันลาพักผ่อนสะสม ----------

/**
 * "เจ้าหน้าที่วันลาพักผ่อนสะสม" — รายชื่อที่ admin กำหนด (ผู้ใช้สั่ง 11 พ.ย. 2569)
 * เก็บเป็น JSON array ของ user id ใน settings key `leave_balance_staff`
 */
const LEAVE_BALANCE_STAFF_KEY = 'leave_balance_staff';

async function leaveBalanceStaffIds() {
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(LEAVE_BALANCE_STAFF_KEY);
  try {
    const parsed = JSON.parse(row ? row.value : '[]');
    return Array.isArray(parsed) ? parsed.map(Number).filter((n) => n > 0) : [];
  } catch (e) {
    return [];
  }
}

async function isLeaveBalanceStaff(user) {
  if (!user) return false;
  return (await leaveBalanceStaffIds()).includes(Number(user.id));
}

/**
 * สิทธิ์ "ดู" ตารางวันลาพักผ่อนสะสม — คงของเดิมไว้
 *   admin · ผู้อนุมัติ (can_approve) · ผู้ตรวจสอบ (ขั้นที่ 1) · เจ้าหน้าที่วันลาพักผ่อนสะสม
 */
async function canViewLeaveBalance(user) {
  if (user.role === 'admin') return true;
  if (user.can_approve) return true;
  if (await isLeaveBalanceStaff(user)) return true;
  const laRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
  let la = {};
  try { la = JSON.parse(laRow ? laRow.value : '{}'); } catch (e) { /* ignore */ }
  const inspectorIds = Array.isArray(la['1']) ? la['1'].map(Number) : [];
  if (inspectorIds.includes(Number(user.id))) return true;
  // ผู้ตรวจสอบของฝั่งสถานศึกษา (key แยกกัน)
  const lsRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers_school'").get();
  let ls = {};
  try { ls = JSON.parse(lsRow ? lsRow.value : '{}'); } catch (e) { /* ignore */ }
  const schoolInspectors = Array.isArray(ls['1']) ? ls['1'].map(Number) : [];
  return schoolInspectors.includes(Number(user.id));
}

/**
 * สิทธิ์ "แก้ไข" วันลาพักผ่อนสะสมของทุกคน
 *
 * ผู้ใช้สั่ง 11 พ.ย. 2569: "คนที่ไม่ใช่เจ้าหน้าที่วันลาพักผ่อนสะสมจะไม่มีปุ่มแก้ไข"
 *   → admin หรือคนที่ถูกกำหนดใน "เจ้าหน้าที่วันลาพักผ่อนสะสม" เท่านั้น
 *   (เดิมให้ can_approve/ผู้ตรวจสอบแก้ได้ด้วย — ยกเลิกตามคำสั่ง)
 *
 * ⚠️ GET (ดู) ใช้ canViewLeaveBalance · PUT (แก้) ใช้ canEditLeaveBalance
 *    ต้องแยกกันให้ชัด ไม่งั้นสิทธิ์จะ drift (เคยเจอ: เห็นปุ่มแต่กดบันทึกแล้ว 403)
 */
async function canEditLeaveBalance(user) {
  if (user.role === 'admin') return true;
  return isLeaveBalanceStaff(user);
}

/** GET /leave-balance-staff — สิทธิ์ของฉัน + (admin) รายชื่อเจ้าหน้าที่ที่กำหนดไว้ */
router.get('/leave-balance-staff', auth.requireAuth, async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const canEdit = await canEditLeaveBalance(req.user);
  const canView = await canViewLeaveBalance(req.user);
  const staffIds = await leaveBalanceStaffIds();
  let staffUsers = [];
  let candidates = [];
  if (isAdmin) {
    const all = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position,
             workplace, user_group, status FROM users WHERE status = 'active' ORDER BY full_name`).all();
    const byId = new Map(all.map((u) => [Number(u.id), u]));
    staffUsers = staffIds.map((id) => byId.get(Number(id))).filter(Boolean);
    candidates = all.filter((u) => !staffIds.includes(Number(u.id)));
  }
  res.json({ canEdit, canView, isAdmin, staffIds, staffUsers, candidates });
});

/** PUT /leave-balance-staff — กำหนดรายชื่อ (แทนที่ทั้งชุด · admin เท่านั้น) */
router.put('/leave-balance-staff', auth.requireAuth, auth.requireAdmin, async (req, res) => {
  const raw = Array.isArray(req.body && req.body.userIds) ? req.body.userIds : [];
  const ids = [...new Set(raw.map(Number).filter((n) => n > 0))];
  let valid = [];
  if (ids.length) {
    const rows = await db
      .prepare(`SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`)
      .all(...ids);
    const found = new Set(rows.map((r) => Number(r.id)));
    valid = ids.filter((id) => found.has(id));
  }
  await db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(LEAVE_BALANCE_STAFF_KEY, JSON.stringify(valid));
  res.json({
    ok: true,
    message: 'บันทึกเจ้าหน้าที่วันลาพักผ่อนสะสมเรียบร้อย (' + valid.length + ' คน)',
    staffIds: valid,
  });
});

router.get('/leave-balances', auth.requireAuth, async (req, res) => {
  if (!await canViewLeaveBalance(req.user)) return res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบ ผู้อนุมัติ ผู้ตรวจสอบ หรือเจ้าหน้าที่วันลาพักผ่อนสะสมเท่านั้น' });
  // ค่าเริ่มต้น = ปีงบประมาณปัจจุบัน (พอถึง 1 ต.ค. เปลี่ยนเป็นปีงบใหม่ทันที) — ข้อมูลปีเก่าเก็บครบตามคอลัมน์ year เรียกดูย้อนหลังได้
  const year = Number(req.query.year) || getFiscalYearBE(); // พ.ศ. (ปีงบประมาณ)
  // ดึงรายชื่อเจ้าหน้าที่ สพป. ที่ active
  // (ผู้ใช้สั่ง 15 ธ.ค. 2569: ตารางวันลาพักผ่อนสะสมแสดงเฉพาะเจ้าหน้าที่ สพป.
  //  — โรงเรียนไม่ใช้ระบบวันลาพักผ่อนสะสม จึงไม่ต้องแสดงในตารางนี้)
  // ⚠️ เดิมเรียงด้วย ROW_NUMBER() ใน SQL แค่ staff_no → ไม่ตรงกับหน้าเจ้าหน้าที่
  //    (ไม่ได้จัดกลุ่มงานและอันดับตำแหน่ง) แก้เป็นใช้กฎเดียวกันทั้งระบบ
  const rawUsers = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position,
             workplace, staff_no, user_group, school_code, current_school
     FROM users WHERE status = 'active' AND COALESCE(user_group, 'office') <> 'school'`).all();
  // เขียน seq ใหม่ให้ตรงกับลำดับจริง (ฝั่งหน้าเว็บเรียงตาม seq)
  const users = staffSort.sortStaff(rawUsers, 'office').map((u, i) => ({ ...u, seq: i + 1 }));
  // ดึงยอดลาพักผ่อนที่ได้รับอนุมัติแล้วปีนี้
  // "ลาปีนี้" นับตามปีงบประมาณ (1 ต.ค. ปีก่อน - 30 ก.ย. ปีที่เลือก) เช่น ปีงบประมาณ 2569 = 1 ต.ค. 2568 - 30 ก.ย. 2569
  const usedRows = await db.prepare(`SELECT user_id, SUM(days) as total FROM leave_requests WHERE leave_type = 'ลาพักผ่อน' AND status = 'approved' AND date_from >= ? AND date_from <= ? GROUP BY user_id`).all((year - 544) + '-10-01', (year - 543) + '-09-30');
  const usedMap = {};
  usedRows.forEach(r => { usedMap[r.user_id] = r.total; });
  // ดึงยอดสะสมและประจำปี
  const balRows = await db.prepare('SELECT user_id, vacation_accumulated, vacation_annual FROM user_leave_balances WHERE year = ?').all(year);
  const balMap = {};
  balRows.forEach(r => { balMap[r.user_id] = r; });
  const result = users.map(u => {
    const bal = balMap[u.id] || { vacation_accumulated: 0, vacation_annual: 10 };
    const hasData = !!balMap[u.id]; // มีแถวตั้งค่าจริงของปีนี้หรือไม่ (admin ยังไม่ได้ตั้งค่า = false)
    const accumulated = bal.vacation_accumulated;
    const annual = bal.vacation_annual;
    const total = accumulated + annual;
    const used = usedMap[u.id] || 0;
    const remaining = total - used;
    return { ...u, accumulated, annual, total, used, remaining, hasData };
  });
  // hasDataAny = มีการตั้งค่าวันลาของปีที่เลือกแล้วอย่างน้อย 1 คนในรายชื่อที่แสดง
  // (ใช้ชั่วคราวแสดงข้อมูลปีก่อนหน้าตอนเปลี่ยนปีงบประมาณ) — คิดจากเจ้าหน้าที่ สพป. เท่านั้น
  const hasDataAny = users.some((u) => !!balMap[u.id]);
  res.json({ balances: result, year, hasDataAny });
});

router.put('/leave-balances/:userId', auth.requireAuth, async (req, res) => {
  const userId = Number(req.params.userId);
  // สิทธิ์แก้ไข: admin หรือ "เจ้าหน้าที่วันลาพักผ่อนสะสม" เท่านั้น (ผู้ใช้สั่ง 11 พ.ย. 2569)
  if (!await canEditLeaveBalance(req.user)) {
    return res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือเจ้าหน้าที่วันลาพักผ่อนสะสมเท่านั้น' });
  }
  const u = await db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!u) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่' });
  const b = req.body || {};
  // ปีงบประมาณต้องเป็นตัวเลขจริง — ถ้าฝั่งหน้าส่ง Vue ref (object) มา จะได้ NaN
  // ซึ่งทำให้บันทึกผิดปีงบประมาณเงียบ ๆ ไม่ใช่ของปีที่เลือกไว้
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 2500 || year > 2600) {
    return res.status(400).json({ error: 'ปีงบประมาณไม่ถูกต้อง (ต้องเป็น พ.ศ. 4 หลัก เช่น 2570)' });
  }
  const accumulated = Number(b.vacation_accumulated) || 0;
  const annual = Number(b.vacation_annual) || 0;
  await db.prepare(`INSERT INTO user_leave_balances (user_id, year, vacation_accumulated, vacation_annual)
    VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE vacation_accumulated=VALUES(vacation_accumulated), vacation_annual=VALUES(vacation_annual)
  `).run(userId, year, accumulated, annual);
  res.json({ ok: true, message: 'บันทึกข้อมูลวันลาพักผ่อนเรียบร้อย' });
});

// === GET/PUT settings/leave-approvers (admin) ===
// Data format: { "1": { "staffId": approverId, ... }, "2": {...}, "3": {...} }
// Each staff member picks their own inspector/approver per level
// แยกตามกลุ่มผู้ใช้: ?scope=office → key 'leave_approvers' | ?scope=school → key 'leave_approvers_school'
const leaveApproverKeys = { office: 'leave_approvers', school: 'leave_approvers_school' };
function leaveApproverKey(scope) {
  return leaveApproverKeys[scope === 'school' ? 'school' : 'office'] || 'leave_approvers';
}
// หา scope ของผู้ขอ (requester) จาก user_group/school_code — ใช้เลือกชุดการตั้งค่าที่ถูกต้องตอนตรวจ/อนุมัติ
async function requesterApproverKey(userId) {
  const u = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(userId);
  if (!u) return 'leave_approvers';
  const group = u.user_group || 'office';
  return group === 'school' ? 'leave_approvers_school' : 'leave_approvers';
}
router.get('/settings/leave-approvers', auth.requireAuth, auth.requireAdmin, async (req, res) => {
  const key = leaveApproverKey(req.query.scope);
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = {};
  try { obj = JSON.parse(row ? row.value : '{}'); } catch (e) { /* ignore */ }
  // Normalize: support both old array format and new per-person object format
  const approvers = { 1: {}, 2: {}, 3: {} };
  for (var lv = 1; lv <= 3; lv++) {
    var lvData = obj[String(lv)] || {};
    if (Array.isArray(lvData)) {
      // Old format migration: empty arrays
      approvers[lv] = {};
    } else if (typeof lvData === 'object') {
      approvers[lv] = {};
      for (var k in lvData) {
        var v = Number(lvData[k]);
        if (v) approvers[lv][String(k)] = v;
      }
    }
  }
  res.json({ approvers });
});

router.put('/settings/leave-approvers', auth.requireAuth, auth.requireAdmin, async (req, res) => {
  const key = leaveApproverKey(req.query.scope);
  const b = req.body || {};
  const data = { '1': {}, '2': {}, '3': {} };
  for (var lv = 1; lv <= 3; lv++) {
    var lvObj = b[String(lv)] || {};
    if (typeof lvObj === 'object' && !Array.isArray(lvObj)) {
      for (var staffId in lvObj) {
        var approverId = Number(lvObj[staffId]);
        if (approverId) data[String(lv)][String(staffId)] = approverId;
      }
    }
  }
  await db.prepare('INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)').run(key, JSON.stringify(data));
  res.json({ ok: true, message: 'บันทึกเจ้าหน้าที่การลาเรียบร้อย', approvers: data });
});

// ห่อ router เพื่อจับ error จาก async handler (Express 4 ไม่ catch promise เอง)
const { wrapRouter } = require('../lib/async-route');
module.exports = wrapRouter(router);
