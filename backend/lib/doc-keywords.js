'use strict';
/**
 * คีย์เวิร์ดหนังสือราชการ — เก็บคำที่เคยกรอกไว้แนะนำ "ตลอด" (ผู้ใช้สั่ง 15 ธ.ค. 2569)
 *
 * ช่องที่เก็บ: เรื่อง (title) · หนังสือจาก (from_org) · ถึง (to_org) · หมายเหตุ (note)
 *
 * ทำไมต้องมีตารางแยก
 *   เดิมช่องแนะนำอ่านจากตาราง documents ตรง ๆ (เช่น LIMIT 30 / 50)
 *   → คำที่เคยใช้จะหลุดจากรายการเมื่อมีหนังสือใหม่เข้ามา หรือหายไปเลยถ้าลบหนังสือ
 *   ตอนนี้ทุกครั้งที่สร้าง/แก้หนังสือ จะเก็บสำเนาลง doc_keywords (นับจำนวนใช้ + เวลาใช้ล่าสุด)
 *   และ endpoint คำแนะนำจะ merge ค่าจากตารางนี้เพิ่มเข้าไป
 *
 * ⚠️ ไม่เก็บหนังสือลับ (is_secret = 1) — กันเรื่อง/หมายเหตุของหนังสือลับรั่วผ่านรายการแนะนำ
 */
const crypto = require('crypto');
const db = require('../db');

const FIELDS = ['title', 'from_org', 'to_org', 'note'];
const MAX_LEN = 500;

/** ตัดช่องว่างซ้ำ/หัวท้าย และจำกัดความยาวให้พอดีคอลัมน์ */
function normalize(v) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > MAX_LEN ? s.slice(0, MAX_LEN) : s;
}

/** hash ของ field+value — ใช้เป็นกุญแจกันซ้ำ (value อาจยาวเกิน unique index) */
function valueHash(field, value) {
  return crypto.createHash('sha256').update(String(field) + '\u0000' + String(value)).digest('hex');
}

/**
 * scope ของคีย์เวิร์ด: 'office' หรือ 'school:<รหัสโรงเรียน>'
 *   ใช้กรอง "เรื่อง" ให้ฝั่งโรงเรียนเห็นเฉพาะของฝั่งโรงเรียน (และในทางกลับกัน)
 */
function scopeOf(user, senderType, schoolCode) {
  const st = String(senderType || '');
  const isSchool = st === 'school' || st === 'school_to_school'
    || String((user && user.user_group) || '') === 'school';
  if (!isSchool) return 'office';
  const code = String(schoolCode || (user && user.school_code) || '').trim();
  return 'school:' + code;
}

/**
 * บันทึกคีย์เวิร์ดจากค่าที่บันทึกลงหนังสือ 1 ฉบับ
 * @param {object} values { title, from_org, to_org, note }
 * @param {string} scope  ผลจาก scopeOf()
 */
async function record(values, scope) {
  const sc = String(scope || '');
  for (const field of FIELDS) {
    const v = normalize(values && values[field]);
    if (!v) continue;
    await db.prepare(`INSERT INTO doc_keywords
        (field, value, value_hash, scope, use_count, created_at, last_used_at)
        VALUES (?,?,?,?,1,NOW(),NOW())
        ON DUPLICATE KEY UPDATE
          use_count = use_count + 1,
          value = VALUES(value),
          last_used_at = NOW()`)
      .run(field, v, valueHash(field, v), sc);
  }
}

/**
 * อ่านคีย์เวิร์ดของช่องหนึ่ง (ใหม่ → เก่า ตามเวลาที่ใช้ล่าสุด)
 * @param {string} field title | from_org | to_org | note
 * @param {object} opts  { scope, limit }
 *   scope ใช้กับ field='title' เท่านั้น:
 *     'office'        → เฉพาะของฝั่งสำนักงาน
 *     'school:<code>' → ของโรงเรียนนั้น + ของโรงเรียนที่ยังไม่ทราบรหัส
 *     ไม่ส่ง            → ทุก scope
 */
async function list(field, opts = {}) {
  const f = String(field || '').trim();
  if (!FIELDS.includes(f)) return [];
  const limit = Math.min(Math.max(Number(opts.limit) || 300, 1), 1000);
  let sql = 'SELECT value FROM doc_keywords WHERE field = ?';
  const args = [f];
  if (f === 'title' && opts.scope) {
    const sc = String(opts.scope);
    if (sc === 'office') {
      sql += " AND scope = 'office'";
    } else if (sc.startsWith('school:')) {
      sql += " AND (scope = ? OR scope = 'school:')";
      args.push(sc);
    }
  }
  sql += ` ORDER BY last_used_at DESC, id DESC LIMIT ${limit}`;
  const rows = await db.prepare(sql).all(...args);
  return rows.map((r) => String(r.value || '')).filter(Boolean);
}

/**
 * ดึงค่าที่เคยใช้จากตาราง documents โดยตรง (เข้ากันได้กับข้อมูลเดิม)
 * แล้ว merge กับ doc_keywords — ตัดซ้ำ คงลำดับใหม่ → เก่า
 */
async function mergeWithDocuments(field, docsRows, keywordValues, limit) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const s = normalize(v);
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  for (const r of docsRows || []) push(r.v);
  for (const v of keywordValues || []) push(v);
  const max = Math.min(Math.max(Number(limit) || 300, 1), 1000);
  return out.slice(0, max);
}

module.exports = {
  FIELDS,
  normalize,
  valueHash,
  scopeOf,
  record,
  list,
  mergeWithDocuments,
};
