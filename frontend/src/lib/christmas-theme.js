/**
 * ธีมคริสต์มาส/ปีใหม่ชั่วคราว — ผู้ใช้สั่ง 26 ธ.ค. 2569
 *
 * เปิดใช้งาน: 26 ธ.ค. 2569 00:00:00 ถึง 4 ม.ค. 2570 23:59:59 (เวลาไทย UTC+7)
 * รวม 10 วัน · หลังเวลาสิ้นสุด ระบบกลับเป็นธีมปกติอัตโนมัติ
 *
 * คำนวณจากเวลาจริง (ไม่ผูกกับ sim-date ของระบบ) และไม่ต้อง deploy ใหม่ตอนปิด
 */
export const CHRISTMAS_THEME_START_ISO = '2026-12-25T17:00:00.000Z'; // 2026-12-26 00:00:00 +07:00
export const CHRISTMAS_THEME_END_ISO = '2027-01-04T17:00:00.000Z'; // 2027-01-05 00:00:00 +07:00 (สิ้นสุด 4 ม.ค. 23:59:59)

export const CHRISTMAS_THEME_START_MS = Date.parse(CHRISTMAS_THEME_START_ISO);
export const CHRISTMAS_THEME_END_MS = Date.parse(CHRISTMAS_THEME_END_ISO);

/**
 * ธีมคริสต์มาสเปิดอยู่หรือไม่ ณ เวลาที่กำหนด
 * @param {Date|number|string} [now] เวลาที่จะตรวจ (ค่าเริ่มต้น = เวลาปัจจุบัน)
 * @returns {boolean}
 */
export function isChristmasThemeActive(now = new Date()) {
  const ms = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.parse(String(now)));
  if (!Number.isFinite(ms)) return false;
  return ms >= CHRISTMAS_THEME_START_MS && ms < CHRISTMAS_THEME_END_MS;
}
