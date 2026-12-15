'use strict';
/**
 * Snapshot ตัวตนเจ้าหน้าที่ ณ เวลาที่ยื่นคำขอ
 *
 * เหตุผล (ผู้ใช้สั่ง 15 ธ.ค. 2569)
 * ──────────────────────────────
 * เอกสารที่ออกไปแล้วต้องไม่เปลี่ยนตามข้อมูลปัจจุบันของผู้ใช้
 *   · เปลี่ยนลายเซ็นภายหลัง → ใบลา/ใบไปราชการ/บันทึกข้อความเก่ายังใช้ลายเซ็นเดิม
 *   · ลบเจ้าหน้าที่ออกจากระบบ → ชื่อ/นามสกุล/ตำแหน่ง/ลายเซ็นในเอกสารเก่ายังอยู่ครบ
 *
 * เก็บเป็น JSON คอลัมน์เดียว (`requester_snapshot`) ในตารางคำขอแต่ละระบบ
 * แล้วให้ endpoint ที่อ่านรายการ "ทับค่าที่ JOIN มาจาก users" ด้วย snapshot
 *   → หน้าเว็บไม่ต้องแก้รูปแบบข้อมูล (ยังอ่าน title/full_name/position/... เหมือนเดิม)
 *   → แถวเก่าที่ยังไม่มี snapshot ใช้ข้อมูลจาก users ตามเดิม (ไม่ทำให้ข้อมูลหาย)
 */

const FIELDS = [
  'title', 'full_name', 'first_name', 'last_name',
  'position', 'workplace', 'signature', 'user_group', 'school_code',
];

/** ฟิลด์ของผู้รับมอบหมายงาน (delegate) ในใบลา */
const DELEGATE_FIELDS = ['title', 'full_name', 'first_name', 'last_name', 'position', 'workplace'];

/** สร้าง snapshot จากแถว users (req.user) */
function snapshotUser(user) {
  if (!user || typeof user !== 'object') return null;
  const out = {};
  for (const f of FIELDS) out[f] = user[f] == null ? '' : String(user[f]);
  return out;
}

/** แปลง snapshot ที่เก็บในฐาน (JSON string หรือ object) → object ที่มีครบทุกฟิลด์ */
function parseSnapshot(raw) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = {};
  for (const f of FIELDS) out[f] = obj[f] == null ? '' : String(obj[f]);
  if (obj.delegate && typeof obj.delegate === 'object' && !Array.isArray(obj.delegate)) {
    const d = {};
    for (const f of DELEGATE_FIELDS) d[f] = obj.delegate[f] == null ? '' : String(obj.delegate[f]);
    if (DELEGATE_FIELDS.some((f) => d[f])) out.delegate = d;
  }
  // ไม่มีข้อมูลอะไรเลย = ไม่ใช่ snapshot ที่ใช้ได้
  if (!FIELDS.some((f) => out[f])) return null;
  return out;
}

/**
 * ทับค่าผู้ขอในแถวด้วย snapshot (ใช้ค่าที่ไม่ว่างเท่านั้น)
 * @param {object} row     แถวที่ SELECT มาจากฐาน (มี requester_snapshot)
 * @param {object} mapping { ฟิลด์ในSnapshot: ฟิลด์ในแถว } — ค่าเริ่มต้น =
 *                         { title:'title', full_name:'full_name', first_name:'first_name',
 *                           last_name:'last_name', position:'position', workplace:'workplace',
 *                           signature:'user_signature' }
 * @returns {object} row เดิม (แก้ในที่)
 */
function applyRequesterSnapshot(row, mapping) {
  const snap = parseSnapshot(row && row.requester_snapshot);
  if (!snap) return row;
  const map = mapping || {
    title: 'title',
    full_name: 'full_name',
    first_name: 'first_name',
    last_name: 'last_name',
    position: 'position',
    workplace: 'workplace',
    signature: 'user_signature',
  };
  for (const key in map) {
    const value = snap[key];
    if (value) row[map[key]] = value;
  }
  return row;
}

/** สร้าง snapshot ของ "ผู้รับมอบหมายงาน" (delegate) ในใบลา */
function snapshotDelegate(user) {
  if (!user || typeof user !== 'object') return null;
  const out = {};
  for (const f of DELEGATE_FIELDS) {
    out[f] = user[f] == null ? '' : String(user[f]);
  }
  if (!out.full_name && !out.first_name) return null;
  return out;
}

/**
 * ทับชื่อ/ตำแหน่ง "ผู้รับมอบหมายงาน" (delegate) ในใบลาด้วย snapshot
 *   ลบเจ้าหน้าที่ผู้รับมอบหมายภายหลัง → ใบลายังแสดงชื่อเดิม
 */
function applyDelegateSnapshot(row) {
  const snap = parseSnapshot(row && row.requester_snapshot);
  const d = snap && snap.delegate;
  if (!d || typeof d !== 'object') return row;
  if (d.full_name) row.delegate_name = d.full_name;
  else if (d.first_name) row.delegate_name = `${d.title || ''}${d.first_name} ${d.last_name || ''}`.replace(/\s+/g, ' ').trim();
  if (d.position) row.delegate_position = d.position;
  return row;
}

/** mapping ของบันทึกข้อความ (ผู้จัดทำ) — alias ต่างจากตารางอื่น */
const MEMO_MAPPING = {
  title: 'maker_title',
  full_name: 'full_name',
  first_name: 'first_name',
  last_name: 'last_name',
  position: 'maker_position',
  workplace: 'workplace',
  signature: 'maker_signature',
};

/** mapping ของไปราชการ — คำนำหน้าชื่อใช้ชื่อคอลัมน์ user_title */
const TRAVEL_MAPPING = {
  title: 'user_title',
  full_name: 'full_name',
  first_name: 'first_name',
  last_name: 'last_name',
  position: 'position',
  workplace: 'workplace',
  signature: 'user_signature',
};

module.exports = {
  FIELDS,
  snapshotUser,
  snapshotDelegate,
  parseSnapshot,
  applyRequesterSnapshot,
  applyDelegateSnapshot,
  MEMO_MAPPING,
  TRAVEL_MAPPING,
};
