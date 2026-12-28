'use strict';
/**
 * วันหยุดราชการ (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 *   · ตาราง holidays เก็บวันที่ ค.ศ. (YYYY-MM-DD) + ชื่อวันหยุด (ไม่ซ้ำกัน)
 *   · วันเสาร์–อาทิตย์ถือเป็นวันหยุดปกติอยู่แล้ว ไม่ต้องบันทึกในตาราง
 *   · ใช้ตรวจใน clock-reminder (ไม่ส่งข้อความเตือนลงเวลาในวันหยุด)
 *     และ ops.absentStaffOn (ไม่ขึ้น "ไม่ได้ลงชื่อปฏิบัติงาน" ในวันหยุด)
 */
const db = require('../db');

/** ตรวจรูปแบบ/ความถูกต้องของวันที่ ISO (YYYY-MM-DD) */
function isValidIsoDate(iso) {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** วันเสาร์ (6) / อาทิตย์ (0) หรือไม่ */
function isWeekendDate(iso) {
  if (!isValidIsoDate(iso)) return false;
  const [y, mo, d] = String(iso).trim().split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return dow === 0 || dow === 6;
}

/** เป็นวันหยุดราชการที่ admin กำหนดไว้หรือไม่ */
async function isPublicHoliday(iso) {
  const s = String(iso || '').trim().slice(0, 10);
  if (!isValidIsoDate(s)) return false;
  const row = await db.prepare('SELECT id FROM holidays WHERE date = ? LIMIT 1').get(s);
  return !!row;
}

/** วันหยุด (เสาร์–อาทิตย์ หรือวันหยุดราชการที่กำหนด) */
async function isHolidayOrWeekend(iso) {
  return isWeekendDate(iso) || await isPublicHoliday(iso);
}

/** รายการวันหยุดราชการของปี พ.ศ. ที่ระบุ (เช่น 2570 → 2027) */
async function listByYearBE(yearBE) {
  const yBE = parseInt(yearBE, 10);
  if (!Number.isInteger(yBE) || yBE < 2000 || yBE > 2800) return [];
  const ce = yBE - 543;
  return db.prepare('SELECT id, date, name FROM holidays WHERE date LIKE ? ORDER BY date, id').all(ce + '-%');
}

module.exports = { isValidIsoDate, isWeekendDate, isPublicHoliday, isHolidayOrWeekend, listByYearBE };
