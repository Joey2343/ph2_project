'use strict';
/**
 * ระบบอนุมัติหลายขั้น (Multi-level approval)
 * แต่ละระบบ (ยานพาหนะ/ห้องประชุม/ไปราชการ/ลา) กำหนดจำนวนขั้นที่ต้องอนุมัติผ่าน settings
 * - ขั้นที่ 1 (ผู้ตรวจสอบ) : ผู้ตรวจสอบ
 * - ขั้นที่ 2 (ผู้อนุมัติขั้นต้น) : ผู้อนุมัติขั้นต้น
 * - ขั้นที่ 3 (ผู้อนุมัติ) : ผู้อนุมัติ
 * ทุกขั้นต้องได้รับสิทธิ์อนุมัติ (can_approve) จาก admin ก่อน
 */
const db = require('../db');
const auth = require('./auth');

const APPROVAL_SYSTEMS = ['vehicle', 'room', 'travel', 'leave', 'memo'];

const LEVEL_NAMES = {
  1: 'ขั้นที่ 1 (ผู้ตรวจสอบ)',
  2: 'ขั้นที่ 2 (ผู้อนุมัติขั้นต้น)',
  3: 'ขั้นที่ 3 (ผู้อนุมัติ)',
};

function levelLabel(level) {
  return LEVEL_NAMES[level] || `ขั้นที่ ${level}`;
}

/** จำนวนขั้นการอนุมัติที่ระบบต้องการ (1-3) ตั้งค่าโดย admin ใน settings */
async function getRequiredLevels(system) {
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get('approval_' + system);
  const n = row ? parseInt(row.value, 10) : 1;
  return Math.min(3, Math.max(1, isNaN(n) ? 1 : n));
}

/** คีย์ settings ของชุดผู้ตรวจสอบ/ผู้อนุมัติการลา ตามกลุ่มของผู้ขอ */
async function leaveApproverKeyFor(userId) {
  const u = await db.prepare('SELECT user_group FROM users WHERE id = ?').get(userId);
  return (u && u.user_group) === 'school' ? 'leave_approvers_school' : 'leave_approvers';
}

/**
 * สายอนุมัติการลาของผู้ขอแต่ละคน = ขั้นที่ "ตั้งค่าไว้จริง" ในหน้าเจ้าหน้าที่การลา
 *
 * ผู้ดูแลระบบกำหนดสายรายคนในหน้า ⊛ เจ้าหน้าที่การลา (ต่อคน ต่อขั้น ❶/❷/❸)
 *   เลือกไว้กี่ขั้น = ต้องอนุมัติกี่ขั้น และขั้นที่ไม่ได้เลือกจะถูกข้ามไป
 *     ตั้ง ❶+❷+❸ → ตรวจสอบ → อนุมัติขั้นต้น → อนุมัติ   (3 ขั้น)
 *     ตั้ง ❶+❸     → ตรวจสอบ → อนุมัติ                 (2 ขั้น ข้าม ❷)
 *     ตั้ง ❶        → ตรวจสอบ                            (1 ขั้น)
 *
 * ⚠️ เคยนับจาก settings approval_leave ซึ่งเป็นค่ากลางของระบบ ไม่ใช่สายของผู้ขอ
 *   ทำให้คนที่ตั้งครบ 3 ขั้น กด "อนุมัติขั้นต้น"แล้วจบทันที ไม่ส่งต่อผู้อนุมัติ
 *   และคนที่ตั้ง 2 ขั้น กดแล้วค้าง เพราะขั้นที่ 3 ถูกข้ามไปแต่ระบบยังรอ
 *
 * ไม่มีการตั้งค่าเลย → คืน [1,2,3] (พฤติกรรมเดิม ไม่ทำให้คำขอค้าง)
 *
 * @returns {Promise<number[]>} เช่น [1,2,3] | [1,3] | [1]
 */
async function leaveChainLevels(requesterId) {
  const key = await leaveApproverKeyFor(requesterId);
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = {};
  try { const p = JSON.parse(row ? row.value : '{}'); if (p && typeof p === 'object') obj = p; } catch (e) { /* ignore */ }
  const chain = [];
  for (const lv of [1, 2, 3]) {
    const d = obj[String(lv)];
    if (Array.isArray(d)) { if (d.length) chain.push(lv); continue; }
    if (d && typeof d === 'object' && Number(d[String(requesterId)]) > 0) chain.push(lv);
  }
  return chain.length ? chain : [1, 2, 3];
}

/** จำนวนขั้นของคำขอลาคนนี้ = ความยาวของสายที่ตั้งไว้ (ไว้เรียกจากที่อื่นที่อยากได้แค่ตัวเลข) */
async function leaveRequiredLevelsFor(requesterId) {
  return (await leaveChainLevels(requesterId)).length;
}

/**
 * ผู้อนุมัติการลา ณ ขั้น level "ของผู้ขอคนนี้"
 *
 * รองรับ 2 รูปแบบที่เคยบันทึกไว้ใน settings
 *   - per-person object: { "1": { "<requesterId>": "<approverId>", ... }, ... }
 *     → คืนเฉพาะคนที่ตั้งไว้ให้ผู้ขอลาคนนี้ (คนเดียว)
 *   - array เดิม (ส่วนกลาง): { "1": [id, id] } → ทุกคนในรายชื่ออนุมัติได้
 *
 * ⚠️ ใช้คู่กับ leaveChainLevels() เท่านั้น (ขั้นที่ต้องอนุมัติจริงของคนนั้น)
 *    ถ้าใช้ getUserSystemLevels() ซึ่ง flatten รายชื่อทุกคน จะนับคำขอของคนอื่นมาด้วย
 *    → ป้ายแจ้งเตือนบนการ์ดขึ้นเกินจริง (เจอจริง: ป้ายขึ้น 2 แต่ในรายการมี 1)
 *
 * @returns {Promise<number[]>} id ผู้อนุมัติของขั้นนั้นสำหรับผู้ขอลาคนนี้
 */
async function leaveApproverIdsFor(requesterId, level) {
  const key = await leaveApproverKeyFor(requesterId);
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = {};
  try {
    const p = JSON.parse(row ? row.value : '{}');
    if (p && typeof p === 'object') obj = p;
  } catch (e) { /* ignore */ }
  const d = obj[String(level)];
  if (Array.isArray(d)) return d.map(Number).filter(Boolean);
  if (d && typeof d === 'object') {
    const id = Number(d[String(requesterId)] || 0);
    return id ? [id] : [];
  }
  return [];
}

/**
 * รายชื่อผู้ที่ถูกกำหนดในคอลัมน์ ❷ (ผู้อนุมัติขั้นต้น) หรือ ❸ (ผู้อนุมัติ) ของหน้า
 * ⊛ เจ้าหน้าที่การลา (3 ลำดับ) ตามกลุ่มผู้ขอ
 *   · scope = 'office' → settings.leave_approvers (หน้าเจ้าหน้าที่การลาของ สพป.)
 *   · scope = 'school' → settings.leave_approvers_school (หน้าของสถานศึกษา)
 *   ใช้เป็นตัวเลือกในหน้าต่าง "ตรวจสอบ" และ "อนุมัติขั้นต้น"
 * @returns {Promise<Array<{id:number, name:string, position:string, workplace:string}>>}
 */
async function leaveApproverCandidates(scope, level) {
  const key = scope === 'school' ? 'leave_approvers_school' : 'leave_approvers';
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = {};
  try {
    const p = JSON.parse(row ? row.value : '{}');
    if (p && typeof p === 'object') obj = p;
  } catch (e) { /* ignore */ }
  const lvData = obj[String(Number(level) || 0)];
  const ids = new Set();
  if (Array.isArray(lvData)) {
    for (const v of lvData) { const id = Number(v); if (id > 0) ids.add(id); }
  } else if (lvData && typeof lvData === 'object') {
    for (const k in lvData) { const id = Number(lvData[k]); if (id > 0) ids.add(id); }
  }
  if (!ids.size) return [];
  const list = [...ids];
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position, workplace
    FROM users WHERE id IN (${list.map(() => '?').join(',')}) AND status = 'active'`).all(...list);
  return rows
    .map((u) => ({
      id: Number(u.id),
      title: u.title || '',
      name: `${u.title || ''}${u.first_name || u.full_name || ''} ${u.last_name || ''}`.trim(),
      position: u.position || '',
      workplace: u.workplace || '',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'));
}

/**
 * สายอนุมัติของ "คำขอใบนั้น" — เพิ่มขั้น ❷/❸ ให้ด้วยถ้าผู้ตรวจสอบ/ผู้อนุมัติขั้นต้น
 * เลือกผู้อนุมัติไว้ (chosen_level2_id / chosen_level3_id)
 *   · ถ้าไม่ได้เลือก → ใช้สายตามที่ตั้งไว้รายคนเหมือนเดิม
 *   · เลือกแล้วแต่สายที่ตั้งไว้ไม่มีขั้นนั้น → เพิ่มขั้นนั้นเข้าไป (เหมือนระบบไปราชการ)
 *   · skip_level2 = 1 (ข้ามผู้อนุมัติขั้นต้น — ใช้ได้ทุกประเภทการลา) → ตัดขั้น 2 ออกจากสาย
 *     แล้วส่งต่อไปยังขั้น 3 (ผู้อนุมัติ) ที่เลือกไว้เลย
 */
async function leaveLevelsForRequest(row) {
  if (!row) return [1, 2, 3];
  const base = await leaveChainLevels(row.user_id);
  let levels = base.slice();
  if (Number(row.skip_level2)) levels = levels.filter((lv) => Number(lv) !== 2);
  if (Number(row.chosen_level1_id) && !levels.includes(1)) levels.push(1);
  if (Number(row.chosen_level2_id) && !Number(row.skip_level2) && !levels.includes(2)) levels.push(2);
  if (Number(row.chosen_level3_id) && !levels.includes(3)) levels.push(3);
  /*
   * ⚠️ ขั้นที่อนุมัติไปแล้วต้องไม่หายจากสาย แม้ admin จะแก้ผู้อนุมัติ/ตัวเลือกภายหลัง
   *   (ผู้ใช้สั่ง 22 ธ.ค. 2569: แก้ไขได้ทุกขั้นตอนโดยไม่กระทบการอนุมัติที่อนุมัติไปแล้ว)
   */
  let done = [];
  try { done = parseApprovals(row.approval_data); } catch (e) { done = []; }
  for (const a of done) {
    const lv = Number(a && a.level);
    if (lv > 0 && !levels.includes(lv)) levels.push(lv);
  }
  return levels.sort((a, b) => a - b);
}

/**
 * ผู้อนุมัติของคำขอใบนั้น ณ ขั้น level
 *   · ถ้าขั้นนั้นมีคนที่เลือกไว้ (chosen_level2_id / chosen_level3_id) → เฉพาะคนนั้น
 *   · ขั้น 2 ที่ถูกข้าม (skip_level2) → ไม่มีผู้อนุมัติ
 *   · ไม่งั้นใช้ค่าตั้งรายคน/รายชื่อรวมตามเดิม
 * @returns {Promise<number[]>}
 */
async function leaveApproverIdsForRequest(row, level) {
  const lv = Number(level);
  if (row && lv === 1 && Number(row.chosen_level1_id)) return [Number(row.chosen_level1_id)];
  if (row && lv === 2 && Number(row.skip_level2)) return [];
  if (row && lv === 2 && Number(row.chosen_level2_id)) return [Number(row.chosen_level2_id)];
  if (row && lv === 3 && Number(row.chosen_level3_id)) return [Number(row.chosen_level3_id)];
  return await leaveApproverIdsFor(row ? row.user_id : 0, lv);
}

/** ผู้ใช้มีสิทธิ์อนุมัติขั้น level ของคำขอใบนั้นหรือไม่ (admin ผ่านเสมอ) */
async function canLeaveApprover(user, level, row) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  const ids = await leaveApproverIdsForRequest(row, level);
  return ids.includes(Number(user.id));
}

function parseApprovals(data) {
  try {
    const arr = JSON.parse(data || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

/**
 * ผู้ที่ได้รับมอบหมายให้อนุมัติของแต่ละระบบ (admin ตั้งค่า)
 * ห้องประชุม + ยานพาหนะใช้รายการชุดเดียวกัน (approvers_booking)
 * เพื่อให้คนที่ admin ตั้งสิทธิ์ไว้ เห็นคำขอของทั้ง 2 ระบบ
 */
async function getSystemApprovers(system) {
  const key = (system === 'room' || system === 'vehicle') ? 'approvers_booking' : system + '_approvers';
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let obj = {};
  try {
    const parsed = JSON.parse(row ? row.value : '{}');
    if (parsed && typeof parsed === 'object') obj = parsed;
  } catch (e) { /* ignore */ }
  // รองรับ 3 รูปแบบ: array (เดิม), per-person object, และ { per, flat } (บันทึกข้อความแบบรายบุคคล)
  if (obj.flat && typeof obj.flat === 'object') {
    const f = obj.flat;
    return { 1: (f['1'] || []).map(Number), 2: (f['2'] || []).map(Number), 3: (f['3'] || []).map(Number) };
  }
  const toIds = (v) => {
    if (Array.isArray(v)) return v.map(Number).filter(Boolean);
    if (v && typeof v === 'object') {
      const ids = new Set();
      for (const k in v) { const n = Number(v[k]); if (n) ids.add(n); }
      return [...ids];
    }
    return [];
  };
  return {
    1: toIds(obj['1']),
    2: toIds(obj['2']),
    3: toIds(obj['3']),
  };
}

/** ลำดับขั้นบันทึกข้อความแบบรายบุคคล: { level: { staffId: approverId } } — แต่ละคนมีสายอนุมัติของตัวเอง */
async function getMemoApproversPerPerson() {
  const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get('memo_approvers');
  let obj = {};
  try { const parsed = JSON.parse(row ? row.value : '{}'); if (parsed && typeof parsed === 'object') obj = parsed; } catch (e) { /* ignore */ }
  // รูปแบบใหม่ { per: {...} } / รูปแบบเก่า { 1: {...} }
  const src = (obj.per && typeof obj.per === 'object') ? obj.per : obj;
  const per = (v) => {
    const out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const k in v) { const sid = Number(k), aid = Number(v[k]); if (sid > 0 && aid > 0) out[String(sid)] = aid; }
    }
    return out;
  };
  return { 1: per(src['1']), 2: per(src['2']), 3: per(src['3']) };
}

/** ผู้อนุมัติบันทึกข้อความของบุคคลหนึ่ง ณ ขั้นที่ level (fallback: คนแรกของลำดับรวม) */
async function getMemoApproverFor(staffId, level) {
  const per = await getMemoApproversPerPerson();
  const v = Number((per[level] || {})[String(staffId)]) || 0;
  if (v) return v;
  const flat = (await getSystemApprovers('memo'))[level] || [];
  return flat.length ? flat[0] : 0;
}

/** ผู้ใช้สามารถอนุมัติขั้นที่ level ของระบบนี้ได้หรือไม่ (admin มีสิทธิ์เสมอ) */
async function canApproveSystem(user, system, level) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  if (system === 'leave') {
    const la = await getLeaveApprovers();
    return (la[level] || []).includes(user.id);
  }
  if (system === 'memo') {
    // รายบุคคล: ต้องเป็นผู้อนุมัติของ "ผู้จัดทำ" เท่านั้น (admin ผ่านอยู่แล้วด้านบน)
    return await canApproveMemoFor(user, rowMakerId, level);
  }
  const approvers = await getSystemApprovers(system);
  return (approvers[level] || []).includes(user.id);
}

/** ผู้ใช้เป็นผู้อนุมัติบันทึกข้อความของ staffId ที่ขั้น level หรือไม่ (รายบุคคล + fallback ลำดับรวม) */
async function canApproveMemoFor(user, staffId, level) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  const per = await getMemoApproversPerPerson();
  const v = Number((per[level] || {})[String(staffId)]) || 0;
  if (v) return v === Number(user.id);
  const flat = (await getSystemApprovers('memo'))[level] || [];
  return flat.includes(Number(user.id));
}

/** เจ้าหน้าที่การลา 3 ลำดับ (admin กำหนด) */
async function getLeaveApprovers() {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'leave_approvers'").get();
  let obj = {};
  try {
    const parsed = JSON.parse(row ? row.value : '{}');
    if (parsed && typeof parsed === 'object') obj = parsed;
  } catch (e) { /* ignore */ }
  // Support both old array format and new per-person object format
  const flatten = (lvData) => {
    if (Array.isArray(lvData)) return lvData.map(Number).filter(Boolean);
    if (lvData && typeof lvData === 'object') {
      const ids = new Set();
      for (const k in lvData) { const v = Number(lvData[k]); if (v) ids.add(v); }
      return [...ids];
    }
    return [];
  };
  return {
    1: flatten(obj['1']),
    2: flatten(obj['2']),
    3: flatten(obj['3']),
  };
}

/** ขั้นที่ผู้ใช้ได้รับมอบหมายให้อนุมัติของระบบนี้ (admin ได้ทุกขั้น) */
async function getUserSystemLevels(user, system) {
  if (!user || user.status !== 'active') return [];
  if (user.role === 'admin') return [1, 2, 3];
  if (system === 'leave') {
    // ลา: ใช้ leave_approvers (admin กำหนดเจ้าหน้าที่ 3 ลำดับ)
    const la = await getLeaveApprovers();
    return [1, 2, 3].filter((l) => (la[l] || []).includes(user.id));
  }
  if (system === 'travel') {
    // ไปราชการ: สิทธิ์ตามตำแหน่ง (เมื่อ admin กำหนด can_approve ให้)
    if (user.can_approve) {
      const meta = auth.ROLES[user.role];
      if (meta) return (meta.approveLevels || []).slice();
    }
    return [];
  }
  const approvers = await getSystemApprovers(system);
  return [1, 2, 3].filter((l) => (approvers[l] || []).includes(user.id));
}

/**
/** กลุ่มของ user: office = สพป.แพร่ เขต 2 | school = สถานศึกษา */
async function userGroupOf(userId) {
  const u = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(Number(userId));
  if (!u) return 'office';
  return u.user_group || 'office';
}

/** เป็นเจ้าหน้าที่ สพป.แพร่ เขต 2 หรือไม่ */
async function isOfficeUser(userId) { return await userGroupOf(userId) !== 'school'; }

/** สายอนุมัติไปราชการของผู้ขอ: office 2 ขั้น (supervisor→approver) | school 3 ขั้น (reviewer→supervisor→approver ทุกขั้นเป็นเจ้าหน้าที่ สพป.แพร่ เขต 2) */
async function getTravelChain(requesterId) {
  const group = await userGroupOf(requesterId);
  const key = group === 'school' ? 'travel_approvers_school' : 'travel_approvers';
  const settingRow = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
  let mapping = {};
  try { mapping = JSON.parse(settingRow ? settingRow.value : '{}'); } catch (e) { /* ignore */ }
  return { group, entry: mapping[String(requesterId)] || null };
}

/**
 * สายอนุมัติไปราชการของผู้ขอแต่ละคน = คอลัมน์ที่ admin เลือกไว้ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
 *
 *   สาย สพป.แพร่ เขต 2 : supervisor = ขั้น 1 (ผู้บังคับบัญชาขั้นต้น) · approver = ขั้น 2 (ผู้อนุมัติ)
 *   สายสถานศึกษา      : reviewer = ขั้น 1 · supervisor = ขั้น 2 · approver = ขั้น 3
 *   คอลัมน์ที่ไม่ได้เลือก = ขั้นนั้นถูกข้ามไป (เลขขั้นยังเป็นของเดิม)
 *     ตั้ง supervisor + approver → [1,2]  ·  ตั้งแค่ supervisor → [1]  ·  ตั้งแค่ approver → [2]
 *
 * ⚠️ เคยนับจาก settings approval_travel ซึ่งเป็นค่ากลางของระบบ
 *   บนระบบจริง approval_travel = 1 → ทุกคำขอจบที่ขั้น 1 ทันที
 *   → คอลัมน์ "ผู้อนุมัติ" ที่ตั้งไว้ไม่เคยถูกใช้ (จริง: นิตยาอนุมัติจบ ทั้งที่ตั้งมนัสไว้ขั้น 2)
 *   เป็นบั๊กชนิดเดียวกับที่เจอที่ระบบลา
 *
 * ไม่ได้ตั้งอะไรเลย → คืนสายเต็มของกลุ่มนั้น (ไม่ทำให้คำขอค้าง)
 *
 * @returns {Promise<number[]>} เช่น [1,2] | [1] | [2] | [1,2,3]
 */
async function travelChainLevels(requesterId) {
  const { group, entry } = await getTravelChain(requesterId);
  const full = group === 'school' ? [1, 2, 3] : [1, 2];
  if (!entry) return full;
  const chain = [];
  for (const lv of full) {
    const field = group === 'school' ? ['reviewer', 'supervisor', 'approver'][lv - 1] : ['supervisor', 'approver'][lv - 1];
    if (Number(entry[field]) > 0) chain.push(lv);
  }
  return chain.length ? chain : full;
}

/** จำนวนขั้นอนุมัติไปราชการของผู้ขอแต่ละคน = ความยาวของสายที่ตั้งไว้ */
async function travelRequiredLevels(requesterId) {
  return (await travelChainLevels(requesterId)).length;
}

/** ชื่อขั้นอนุมัติไปราชการของผู้ขอแต่ละคน */
async function travelLevelLabel(requesterId, level) {
  if (await userGroupOf(requesterId) !== 'school') return levelLabel(level);
  return { 1: 'ขั้นที่ 1 (ผู้ตรวจสอบ)', 2: 'ขั้นที่ 2 (ผู้บังคับบัญชาขั้นต้น)', 3: 'ขั้นที่ 3 (ผู้อนุมัติ)' }[level] || ('ขั้นที่ ' + level);
}

/** ขั้น "ผู้อนุมัติ" (ขั้นสุดท้าย) ของแต่ละสาย — office = 2 · school = 3 */
function travelFinalLevel(group) {
  return group === 'school' ? 3 : 2;
}

/** ขั้น "ผู้บังคับบัญชาขั้นต้น" ของแต่ละสาย — office = 1 · school = 2 */
function travelSupervisorLevel(group) {
  return group === 'school' ? 2 : 1;
}

/**
 * ผู้อนุมัติขั้นสุดท้ายที่ "ผู้บังคับบัญชาขั้นต้น" เลือกเอง (ผู้ใช้สั่ง 26 พ.ย. 2569)
 *   เก็บใน travel_requests.final_approver_id — ไม่ตั้ง = ใช้สายตามปกติ
 */
async function travelFinalApproverId(travelRequestId) {
  const row = await db.prepare('SELECT final_approver_id FROM travel_requests WHERE id = ?').get(Number(travelRequestId));
  return row ? Number(row.final_approver_id) || 0 : 0;
}

/**
 * สายอนุมัติของ "คำขอใบนั้น"
 *   · ผู้ตรวจสอบ (ขั้น 1) ของสายสถานศึกษาเลือก "ผู้บังคับบัญชาขั้นต้น" เอง → ต้องมีขั้น 2 ในสาย
 *   · ผู้บังคับบัญชาขั้นต้น (สาย สพป.) เลือก "ผู้อนุมัติ" เอง → ต้องมีขั้นผู้อนุมัติในสาย
 *
 * @param {object} row แถว travel_requests (ต้องมี user_id / final_approver_id / chosen_supervisor_id)
 * @returns {Promise<number[]>}
 */
async function travelLevelsForRequest(row) {
  const base = await travelChainLevels(row.user_id);
  const group = await userGroupOf(row.user_id);
  let levels = base;
  /*
   * ผู้ยื่น/ผู้ตรวจสอบเลือก "ผู้บังคับบัญชาขั้นต้น" เอง
   *   สาย สพป. = ขั้น 1 · สายสถานศึกษา = ขั้น 2 → ต้องมีขั้นนั้นอยู่ในสายเสมอ
   */
  const supLv = travelSupervisorLevel(group);
  if (Number(row.chosen_supervisor_id) && !levels.includes(supLv)) {
    levels = [...levels, supLv].sort((a, b) => a - b);
  }
  const override = Number(row.final_approver_id) || 0;
  if (!override) return levels;
  const finalLv = travelFinalLevel(group);
  if (levels.includes(finalLv)) return levels;
  return [...levels, finalLv].sort((a, b) => a - b);
}

/**
 * ตรวจสอบสิทธิ์อนุมัติไปราชการโดยใช้ travel_approvers (per-user mapping)
 * Level 1 = ผู้บังคับบัญชาขั้นต้น (supervisor)
 * Level 2 = ผู้อนุมัติ (approver)
 *
 * ถ้าคำขอนั้นถูก "เลือก" ไว้ → ขั้นนั้นเป็นของคนที่เลือกเท่านั้น
 *   · chosen_supervisor_id = ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้น (สายสถานศึกษา ขั้น 2)
 *   · final_approver_id    = ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติ (ขั้นสุดท้าย)
 */
async function canTravelApprover(user, level, travelRequestId) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  if (!user.can_approve) return false;
  // ดึง user_id ของผู้ขอจาก travel_requests
  const row = await db.prepare('SELECT user_id, final_approver_id, chosen_supervisor_id FROM travel_requests WHERE id = ?').get(travelRequestId);
  if (!row) return false;
  const chain = await getTravelChain(row.user_id);
  const entry = chain.entry;
  // ผู้อนุมัติทุกขั้น (ทั้งสาย office และ school) ต้องเป็นเจ้าหน้าที่ สพป.แพร่ เขต 2 เท่านั้น
  if (!await isOfficeUser(user.id)) return false;
  /*
   * ผู้อื่นเลือกผู้บังคับบัญชาขั้นต้นเอง (ผู้ใช้สั่ง 26–30 พ.ย. 2569)
   *   · สาย สพป.        : ผู้ยื่นเลือกเองตอนยื่นคำขอ (ขั้น 1)
   *   · สายสถานศึกษา    : ผู้ตรวจสอบเลือกตอนเสนอเรื่อง (ขั้น 2)
   *   → ขั้นนั้นเป็นของคนที่เลือกเท่านั้น
   */
  const supOverride = Number(row.chosen_supervisor_id) || 0;
  if (supOverride && Number(level) === travelSupervisorLevel(chain.group)) {
    return supOverride === Number(user.id);
  }
  /*
   * ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติเอง → คนที่เลือกเป็นผู้อนุมัติขั้นสุดท้ายของคำขอนี้
   *   (ผู้ใช้สั่ง 26 พ.ย. 2569) — ใช้ได้แม้สายที่ตั้งไว้จะไม่มีขั้นนี้
   */
  const override = Number(row.final_approver_id) || 0;
  if (override && Number(level) === travelFinalLevel(chain.group)) {
    return override === Number(user.id);
  }
  if (!entry) return false;
  if (chain.group === 'school') {
    // สายสถานศึกษา 3 ขั้น: ผู้ตรวจสอบ → ผู้บังคับบัญชาขั้นต้น → ผู้อนุมัติ
    if (level === 1) return Number(entry.reviewer) === user.id;
    if (level === 2) return Number(entry.supervisor) === user.id;
    if (level === 3) return Number(entry.approver) === user.id;
    return false;
  }
  // สาย สพป.แพร่ เขต 2 (คงเดิม): ผู้บังคับบัญชาขั้นต้น → ผู้อนุมัติ
  if (level === 1) return Number(entry.supervisor) === user.id;
  if (level === 2) return Number(entry.approver) === user.id;
  return false;
}

/**
 * รายชื่อผู้ที่ถูกกำหนดเป็น "ผู้อนุมัติ" ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (ทั้ง 2 สาย)
 *   ใช้เป็นตัวเลือกในหน้าต่างพิจารณาของผู้บังคับบัญชาขั้นต้น
 * @returns {Promise<Array<{id:number, name:string, position:string, workplace:string, title:string}>>}
 */
async function travelFinalApproverCandidates() {
  return travelCandidatesByField('approver');
}

/**
 * รายชื่อผู้ที่ถูกกำหนดเป็น "ผู้บังคับบัญชาขั้นต้น" ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
 *   ใช้เป็นตัวเลือก "เสนอเรื่องถึง" ของผู้ตรวจสอบ (สายสถานศึกษา ขั้นที่ 1)
 * @returns {Promise<Array<{id:number, name:string, position:string, workplace:string, title:string}>>}
 */
async function travelSupervisorCandidates() {
  return travelCandidatesByField('supervisor');
}

/**
 * รวบรวมรายชื่อจากคอลัมน์ที่ระบุของทั้ง 2 สาย (travel_approvers + travel_approvers_school)
 *   เหลือเฉพาะเจ้าหน้าที่ สพป. ที่ยังใช้งานและมีสิทธิ์อนุมัติ (can_approve)
 */
async function travelCandidatesByField(field) {
  const ids = new Set();
  for (const key of ['travel_approvers', 'travel_approvers_school']) {
    try {
      const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
      const mapping = JSON.parse(row ? row.value : '{}');
      for (const entry of Object.values(mapping || {})) {
        const id = Number(entry && entry[field]) || 0;
        if (id > 0) ids.add(id);
      }
    } catch (e) { /* ignore */ }
  }
  if (!ids.size) return [];
  const list = [...ids];
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position, workplace, can_approve, status, user_group
    FROM users WHERE id IN (${list.map(() => '?').join(',')})`).all(...list);
  return rows
    // ผู้อนุมัติต้องเป็นเจ้าหน้าที่ สพป. ที่ยังใช้งานและมีสิทธิ์อนุมัติ
    .filter((u) => u.status === 'active' && (u.user_group || 'office') !== 'school' && Number(u.can_approve) === 1)
    .map((u) => ({
      id: u.id,
      title: u.title || '',
      name: `${u.title || ''}${u.first_name || u.full_name || ''} ${u.last_name || ''}`.trim(),
      position: u.position || '',
      workplace: u.workplace || '',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'));
}

/** ผู้ใช้นี้ถูกกำหนดเป็นผู้ตรวจสอบ (ขั้นที่ 1), ผู้บังคับบัญชาขั้นต้น (ขั้นที่ 2) หรือผู้อนุมัติ (ขั้นที่ 3) ของสายสถานศึกษาหรือไม่ — ใช้เปิดเมนู ขออนุมัติ/อนุญาตเดินทางไปราชการ (สถานศึกษา) */
async function isSchoolTravelApprover(userId) {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE `key` = ?").get('travel_approvers_school');
    const mapping = JSON.parse(row ? row.value : '{}');
    return Object.values(mapping).some((e) => e && (Number(e.reviewer) === Number(userId) || Number(e.supervisor) === Number(userId) || Number(e.approver) === Number(userId)));
  } catch (e) { return false; }
}

/** ตรวจสอบว่าผู้อนุมัติและผู้ขออยู่กลุ่มเดียวกัน (office = สพป.แพร่ เขต 2 | school = สถานศึกษา) — ใช้เสริมความเข้มข้นให้ canTravelApprover */
async function sameTravelGroup(approverId, requesterId) {
  const a = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(Number(approverId));
  const r = await db.prepare('SELECT user_group, school_code FROM users WHERE id = ?').get(Number(requesterId));
  if (!a || !r) return false;
  var ga = a.user_group || 'office';
  var gr = r.user_group || 'office';
  return ga === gr;
}

/**
 * อนุมัติคำขอหนึ่งขั้น
 * @param {object} opts
 * @param {string} opts.table     ชื่อตาราง (จาก whitelist เท่านั้น)
 * @param {string} opts.system    ระบบ (vehicle/room/travel/leave)
 * @param {number} opts.id        id ของคำขอ
 * @param {object} opts.user      ผู้ที่กดอนุมัติ
 * @param {string} opts.note      หมายเหตุ
 * @param {Function} [opts.onFinal] callback เรียกก่อนอนุมัติขั้นสุดท้าย ถ้าคืนค่า object {error,code} จะหยุด
 * @param {Function} [opts.canApproveFn] ตรวจสิทธิ์อนุมัติขั้นถัดไป (user, level) → bool (ค่าเริ่มต้น: ตามบทบาท)
 * @param {Function} [opts.levelLabelFn] ชื่อขั้นที่ใช้ในข้อความ (level) → string
 * @returns {object} {ok, message, approved, level, error?, code?}
 */
async function approveRequest({ table, system, id, user, note, onFinal, canApproveFn, levelLabelFn, requiredFn, levelsFn }) {
  if (!APPROVAL_SYSTEMS.includes(system)) return { error: 'ระบบไม่ถูกต้อง', code: 400 };
  const row = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) return { error: 'ไม่พบรายการ', code: 404 };
  if (row.status !== 'pending') return { error: 'รายการนี้ไม่รอการอนุมัติแล้ว', code: 400 };

  /*
   * ⚠️ ทุก callback ที่ส่งเข้ามาต้อง await — ทุกตัวเป็น async ได้
   *
   *   ถ้าไม่ await จะได้ Promise ซึ่ง "truthy เสมอ" และเทียบเลขไม่ได้
   *     · requiredFn   → required เป็น Promise → nextLevel > required เป็น NaN
   *                     → ตรวจ "อนุมัติครบทุกขั้นแล้ว" ไม่มีผล
   *                     → done = nextLevel >= required เป็น false เสมอ
   *                     → คำขอที่อนุมัติครบแล้วยังค้างสถานะ pending
   *     · canApproveFn → Promise truthy → if (!check(...)) ไม่เคยทำงาน
   *                     → ใครก็กดอนุมัติได้ ไม่ตรวจสิทธิ์ (เจอจริงที่ยานพาหนะ/ห้องประชุม)
   *     · levelLabelFn → ข้อความ error ออกมาเป็น "[object Promise]"
   *     · levelsFn     → ถ้าไม่ await จะได้ Promise ซึ่งไม่ใช่ array
   *                     → required = 0 → ทุกคำขาถือว่าอนุมัติครบทันที
   *   ผู้เรียกส่ง callback ที่คืน Promise ทั้งหมด (ดู routes/ops.js, routes/requests.js)
   */
  const approvals = parseApprovals(row.approval_data);
  const doneCount = approvals.length;
  let required;
  let nextLevel;
  let isFinal;                // ขั้นที่กำลังจะอนุมัติเป็นขั้นสุดท้ายของคำขอหรือไม่
  let chainExhausted = false; // อนุมัติครบสายแล้วไม่มีขั้นถัดไป

  if (levelsFn) {
    // สายไม่ต้องต่อเนื่องก็ได้ เช่น [1,3] = ตรวจสอบ → อนุมัติ (ข้าม ❷ ที่ไม่ได้ตั้ง)
    const lv = (await levelsFn(row) || []).filter(Boolean).map(Number);
    const chain = lv.length ? lv : [1, 2, 3];
    required = chain.length;
    const next = chain[doneCount];
    chainExhausted = !next;
    // ⚠️ เดิมเทียบ nextLevel > required ซึ่งพังทันทีกับสายที่ไม่ต่อเนื่อง
    //   เช่น [1,3]: ขั้นถัดไปคือ 3 แต่ required = 2 → 3 > 2 → ตอบว่า "ครบทุกขั้น" ทั้งที่ยังไม่ครบ
    //   ต้องนับจาก "ตำแหน่ง" (ทำไปแล้วกี่ขั้น) ไม่ใช่เลขขั้น
    nextLevel = next || chain[chain.length - 1] || required;
    isFinal = doneCount + 1 >= required;
  } else {
    required = requiredFn ? await requiredFn(row) : await getRequiredLevels(system);
    nextLevel = doneCount + 1;
    chainExhausted = nextLevel > required;
    isFinal = nextLevel >= required;
  }
  const label = levelLabelFn ? await levelLabelFn(nextLevel) : levelLabel(nextLevel);
  if (chainExhausted) return { error: 'รายการนี้ได้รับการอนุมัติครบทุกขั้นแล้ว', code: 400 };
  const check = canApproveFn || ((u, lvl) => auth.canApprove(u, lvl));
  if (!await check(user, nextLevel)) {
    return { error: `คุณไม่มีสิทธิ์อนุมัติ${label} (เฉพาะผู้ที่ได้รับมอบหมายเท่านั้น)`, code: 403 };
  }

  if (isFinal && onFinal) {
    // ⚠️ ต้อง await — callback ที่ส่งมาหลายตัวเป็น async
    //   ถ้าไม่ await จะได้ Promise ซึ่ง "truthy เสมอ" → if (err) ผ่านเสมอ
    //   → return Promise ออกไปก่อนถึงบรรทัด UPDATE → อนุมัติขั้นสุดท้ายไม่เคยบันทึก
    //   และผู้ใช้ได้ error 500 (เจอจริงที่หน้าจองยานพาหนะ/ห้องประชุม ขั้นสุดท้าย)
    const err = await onFinal(row);
    if (err) return err;
  }

  // decidedAt ค่าเดียว ใช้ทั้ง approval_data และคอลัมน์ decided_at ต้องตรงกัน
  //   ถ้าเรียก auth.now() สองครั้ง อาจต่างกัน 1 วินาที → หน้าเว็บกับฐานไม่ตรงกัน
  const decidedAt = auth.now();
  const cleanNote = (note || '').trim();

  approvals.push({
    level: nextLevel,
    by: user.id,
    name: user.full_name,
    title: user.title || '',
    first_name: user.first_name || '',
    last_name: user.last_name || '',
    position: user.position || '',
    workplace: user.workplace || '',
    signature: user.signature || '',
    role: user.role,
    at: decidedAt,
    note: cleanNote,
  });

  const done = isFinal;
  await db.prepare(`UPDATE ${table} SET approval_level = ?, approval_data = ?, status = ?, note = ?, decided_by = ?, decided_at = ? WHERE id = ?`)
    .run(nextLevel, JSON.stringify(approvals), done ? 'approved' : 'pending',
      cleanNote, user.id, decidedAt, id);

  return {
    ok: true,
    approved: done,
    level: nextLevel,
    required,
    /*
     * row = สถานะจริงของแถวหลังบันทึกแล้ว
     *
     * คืนกลับไปให้หน้าเว็บอัปเดตเฉพาะแถวนี้ได้เลย ไม่ต้องโหลดตารางใหม่ทั้งหน้า
     * ⚠️ ต้องคืน approvals ด้วย เพราะ UI.approvalDone() ใช้ approvals.length ก่อน approval_level
     *    ถ้าอัปเดตแค่ approval_level ป้าย "อนุมัติแล้ว x/y ขั้น" จะเพี้ยน
     */
    row: {
      approval_level: nextLevel,
      approvals,
      status: done ? 'approved' : 'pending',
      required_levels: required,
      note: cleanNote,
      decided_by: user.id,
      decided_at: decidedAt,
    },
    message: done
      ? `✅ อนุมัติครบทุกขั้นแล้ว รายการได้รับการอนุมัติอย่างเป็นทางการ`
      // ⚠️ เคยใช้ required - nextLevel ซึ่งติดลบได้เมื่อเลขขั้นไม่เรียง 1,2,3
      //   เช่นสาย [1,3] ที่เหลือขั้นเดียว: required(2) - nextLevel(3) = -1 → ขึ้นว่า "เหลืออีก -1 ขั้น"
      : `✅ อนุมัติ${label}แล้ว ยังเหลืออีก ${required - doneCount - 1} ขั้น`,
  };
}

/**
 * ไม่อนุมัติคำขอ (ผู้มีสิทธิ์อนุมัติหรือ admin)
 */
async function rejectRequest({ table, id, user, note, allowFn }) {
  const row = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) return { error: 'ไม่พบรายการ', code: 404 };
  if (row.status !== 'pending') return { error: 'รายการนี้ไม่รอการอนุมัติแล้ว', code: 400 };
  /*
   * ⚠️ ต้อง await เช่นกัน — ผู้เรียกส่ง allowFn ที่เรียก getUserSystemLevels
   *    ซึ่งเป็น async
   *
   *   เคยเป็น:  allowFn: (u) => approvals.getUserSystemLevels(u, 'vehicle').length > 0
   *            Promise.length = undefined → undefined > 0 = false
   *            → if (!ok) เสมอ → ปฏิเสธการจอง/ห้องประชุมไม่ได้เลย
   *              แม้แต่ admin (เพราะส่ง allowFn มาแล้ว ค่าเริ่มต้นจะไม่ถูกใช้)
   */
  const ok = allowFn ? await allowFn(user) : auth.isApprover(user);
  if (!ok) return { error: 'คุณไม่มีสิทธิ์พิจารณาคำขอ', code: 403 };
  const decidedAt = auth.now();
  const cleanNote = (note || '').trim();
  await db.prepare(`UPDATE ${table} SET status = 'rejected', note = ?, decided_by = ?, decided_at = ? WHERE id = ?`)
    .run(cleanNote, user.id, decidedAt, id);
  // approvals = ขั้นที่อนุมัติมาแล้วก่อนหน้านี้ (ไม่ทิ้ง ป้าย "อนุมัติแล้ว x/y ขั้น" ต้องได้ถูก)
  //   ⚠️ อย่าอ้าง row.approvals — แถวที่ SELECT มาจากฐานไม่มีคอลัมน์นี้
  //     มีแต่ตอน API เติมให้หน้าเว็บเท่านั้น
  return {
    ok: true,
    row: {
      status: 'rejected',
      note: cleanNote,
      decided_by: user.id,
      decided_at: decidedAt,
      approval_level: row.approval_level,
      approvals: parseApprovals(row.approval_data),
    },
    message: 'ไม่อนุมัติรายการนี้แล้ว',
  };
}

module.exports = {
  APPROVAL_SYSTEMS, LEVEL_NAMES, levelLabel, getRequiredLevels, leaveRequiredLevelsFor, leaveApproverKeyFor, leaveChainLevels, leaveApproverIdsFor, parseApprovals,
  leaveApproverCandidates, leaveLevelsForRequest, leaveApproverIdsForRequest, canLeaveApprover,
  getSystemApprovers, canApproveSystem, getUserSystemLevels, getLeaveApprovers,
  getMemoApproversPerPerson, getMemoApproverFor, canApproveMemoFor,
  canTravelApprover, isSchoolTravelApprover, sameTravelGroup, userGroupOf, isOfficeUser, getTravelChain, travelChainLevels, travelRequiredLevels, travelLevelLabel,
  travelFinalLevel, travelFinalApproverId, travelLevelsForRequest, travelFinalApproverCandidates, travelSupervisorCandidates,
  travelSupervisorLevel,
  approveRequest, rejectRequest,
};
