'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const db = require('../db');
const simdate = require('../lib/simdate');
const auth = require('../lib/auth');

const approvals = require('../lib/approvals');
const { applyYearFilter } = require('../lib/year-filter');
const holidays = require('../lib/holidays');
const telegram = require('../lib/telegram');
const cleanup = require('../lib/cleanup');
const staffSort = require('../lib/staff-sort');
const userSnapshot = require('../lib/user-snapshot');
const { uploadVehicles, uploadErrorHandler, deleteUploadedFile } = require('../lib/uploads');
const { schoolCodeOf } = require('../lib/school-code');

const router = express.Router();

/** ปี พ.ศ. ปัจจุบัน */
function getYearBE() {
  return simdate.todayISO().slice(0, 4) - 0 + 543;
}

/** สร้างเลขที่อัตโนมัติต่อปี เช่น 001/2569 */
async function nextDocNo(table, idCol, yearBE) {
  if (!yearBE) yearBE = getYearBE();
  const rows = await db.prepare(`SELECT ${idCol} AS no FROM ${table} WHERE ${idCol} LIKE ?`).all(`%/${yearBE}`);
  let max = 0;
  for (const r of rows) {
    const m = String(r.no).match(/^(\d+)\//);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${max + 1}/${yearBE}`;
}

// ---------- ฟอนต์สำหรับเครื่องมือจัดการข้อความ ----------
// โฟลเดอร์ฟอนต์ย้ายไปฝั่ง frontend แล้ว ให้ Vite copy เข้า dist/
// เพื่อให้ Apache เสิร์ฟ /fonts/* ได้เองโดยไม่ต้อง proxy (เดิม backend/font/)
const FONT_DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'fonts');
// ต่อท้ายชื่อไฟล์ เช่น Bold Italic / BoldItalic / -Regular / -Medium → แยกเป็นน้ำหนัก + เอียง
const FONT_TOKENS = ['Bold Italic', 'BoldItalic', 'ExtraBold', 'SemiBold', 'Light', 'Medium', 'Regular', 'Bold', 'Italic'];

function deriveFont(file) {
  const base = String(file).replace(/\.[^.]+$/, '');
  let family = base, weight = 400, style = 'normal';
  for (const tok of FONT_TOKENS) {
    const re = new RegExp('\\s*-?(' + tok.replace(' ', '\\s*') + ')$');
    if (re.test(family)) {
      family = family.replace(re, '');
      if (/Bold/.test(tok)) weight = 700;
      else if (/Light/.test(tok)) weight = 300;
      else if (/Medium/.test(tok)) weight = 500;
      if (/Italic/.test(tok)) style = 'italic';
      break;
    }
  }
  family = family.replace(/[\s_-]+$/, '').trim();
  return { family, weight, style, file };
}

// รายการฟอนต์ทั้งหมดในโฟล์เดอร์ font/ (จัดกลุ่มตามชื่อฟอนต์)
router.get('/fonts', (req, res) => {
  let files = [];
  try {
    files = fs.readdirSync(FONT_DIR).filter((f) => /\.(ttf|otf|woff2?)$/i.test(f));
  } catch (e) { /* ignore */ }
  const families = {};
  for (const f of files) {
    const it = deriveFont(f);
    if (!it.family) continue;
    if (!families[it.family]) families[it.family] = { family: it.family, files: [] };
    families[it.family].files.push({ file: it.file, weight: it.weight, style: it.style });
  }
  res.json({ fonts: Object.values(families) });
});

// ---------- สิทธิ์การแก้ไข/ดูบันทึกเวลาทั้งหมด (admin ตั้งค่า) ----------
const { getTimeEditorIds, isTimeEditor } = auth;

async function getTimeEditorUsers() {
  const ids = await getTimeEditorIds();
  if (!ids.length) return [];
  return await db.prepare(`SELECT id, username, full_name, position, workplace FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
}

// ---------- การตรวจตำแหน่งการลงเวลา (GPS ของอุปกรณ์ เทียบกับพิกัดที่ทำงาน) ----------
/**
 * สถานที่ทำงานที่ใช้ตรวจตำแหน่ง — มี 2 แห่ง (ชื่อคงที่ ตั้งได้แค่พิกัด/รัศมี)
 *
 * ทำไมต้องมีหลายสถานที่
 * ─────────────────────
 * เจ้าหน้าที่ทำงานอยู่ 2 ที่ คือสำนักงานเขต (อ.ลอง) และศูนย์พัฒนาวิชาการ (ร่องกาศ)
 * เดิมตั้งพิกัดได้ชุดเดียว → ลงเวลาได้ที่เดียว อีกที่หนึ่งขึ้น "อยู่นอกพื้นที่"
 *
 * key ใช้ผูกกับค่าที่บันทึกไว้ — ห้ามเปลี่ยน key ของเดิม (ค่าที่ตั้งไว้จะหาย)
 */
const CLOCK_SITES = [
  { key: 'office', name: 'สพป.แพร่ เขต 2 อ.ลอง' },
  { key: 'center', name: 'ศูนย์พัฒนาวิชาการ ร่องกาศ' },
];

/**
 * ดึงชื่อสถานที่ทำงานจาก clock_in_src / clock_out_src
 * รูปแบบที่ระบบบันทึก: "GPS (lat, lng) · <ชื่อสถานที่> (xx ม.)"
 * คืน '' ถ้ายังไม่ได้ระบุตำแหน่ง / ลงเวลาสมัยยังไม่ได้ตั้งพิกัด
 */
function siteNameFromSrc(src) {
  const s = String(src || '').trim();
  if (!s) return '';
  const hit = CLOCK_SITES.find((d) => s.includes(d.name));
  if (hit) return hit.name;
  const m = s.match(/·\s*(.+?)(?:\s*\(\d+\s*ม\.\))?$/);
  return m ? m[1].trim() : '';
}

function withWorkSite(row) {
  if (!row) return row;
  // ค่าที่แก้ไขเองในหน้า ✎ แก้ไขเวลาลงเวลา มาก่อนชื่อสถานที่จากพิกัด GPS เดิม
  const manual = String(row.work_site || '').trim();
  return { ...row, work_site: manual || siteNameFromSrc(row.clock_in_src) };
}

/**
 * ผู้ที่ "ไปราชการ" ของวันที่กำหนด
 *   = ผู้ยื่นคำขอ (travel_requests.user_id)
 *   + คณะผู้ร่วมเดินทางที่เลือกไว้ (form_data.companion_ids)
 *   + สำรอง: จับคู่จากชื่อ (form_data.companion_names) สำหรับข้อมูลเก่า
 *
 * เงื่อนไข: คำขอ status = 'approved' และครอบคลุมวันนั้น (date_from <= date <= date_to)
 *
 * ใช้ที่
 *   - /time/today  → บอกหน้าเว็บว่าวันนี้ไปราชการ (แสดงข้อความเตือน — ยังลงเวลาได้)
 *   - /time/all    → แสดงแถว "ไปราชการ" ในรายการบันทึกเวลาของเจ้าหน้าที่
 *
 * ⚠️ ไม่ได้ใช้บล็อกการลงเวลาอีกแล้ว (เดิม /time/check ใช้ตอบ 403)
 */
async function travelUserIdsOn(date) {
  const out = new Set();
  if (!date) return out;
  const rows = await db.prepare(`SELECT user_id, form_data FROM travel_requests
    WHERE status = 'approved' AND date_from <= ? AND date_to >= ?`).all(date, date);
  if (!rows.length) return out;

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  let users = null; // โหลดเฉพาะเมื่อต้องจับคู่จากชื่อ

  for (const r of rows) {
    let fd = {};
    try {
      fd = typeof r.form_data === 'string' ? JSON.parse(r.form_data || '{}') : (r.form_data || {});
    } catch (e) {
      fd = {};
    }

    /*
     * วันที่ติ๊กในปฏิทิน (form_data.dates) — อาจไม่ต่อเนื่อง
     *   ถ้ามีรายการนี้ ต้องไปราชการเฉพาะวันที่เลือกเท่านั้น
     *   (ช่วง date_from..date_to ครอบคลุมวันคั่นกลางที่ไม่ได้รับเลือกด้วย)
     */
    const picked = Array.isArray(fd.dates)
      ? fd.dates.map((x) => String(x || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
      : [];
    if (picked.length && !picked.includes(String(date).slice(0, 10))) continue;

    out.add(Number(r.user_id));

    // วิธีหลัก: id ของคณะ (แม่นยำ)
    const ids = Array.isArray(fd.companion_ids) ? fd.companion_ids : [];
    for (const id of ids) {
      const n = Number(id);
      if (n > 0) out.add(n);
    }

    // สำรอง: ข้อมูลเก่าที่เก็บแต่ชื่อ → จับคู่กับ users (รูปแบบเดียวกับ UI.personName)
    const names = Array.isArray(fd.companion_names) ? fd.companion_names.map(norm).filter(Boolean) : [];
    if (names.length) {
      if (!users) {
        users = await db.prepare(`SELECT id, title, first_name, last_name, full_name
          FROM users WHERE status = 'active'`).all();
      }
      for (const name of names) {
        const hit = users.find((u) => {
          const built = `${u.title || ''}${u.first_name || ''}  ${u.last_name || ''}`;
          return norm(built) === name || norm(u.full_name) === name;
        });
        if (hit) out.add(Number(hit.id));
      }
    }
  }

  return out;
}

/**
 * ผู้ที่ "ลา" (อนุมัติแล้ว) ของวันที่กำหนด
 *   คืน Map userId → ประเภทการลา (เช่น "ลาป่วย" · "ลาพักผ่อน")
 *
 * เงื่อนไข
 *   - status = 'approved' และครอบคลุมวันนั้น
 *   - เฉพาะเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา — ไม่ใช้ระบบลงเวลา)
 *   - ถ้ามีหลายคำขอที่ครอบคลุมวันเดียวกัน ใช้รายการล่าสุด (id มากสุด)
 */
async function leaveUsersOn(date) {
  const out = new Map();
  if (!date) return out;
  const rows = await db.prepare(`SELECT l.user_id, l.leave_type
    FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE l.status = 'approved' AND l.date_from <= ? AND l.date_to >= ?
      AND u.status = 'active' AND COALESCE(u.user_group, 'office') = 'office'
    ORDER BY l.id ASC`).all(date, date);
  for (const r of rows) out.set(Number(r.user_id), String(r.leave_type || 'ลา'));
  return out;
}

/** วันที่ที่อนุมัติ (YYYY-MM-DD) — ใช้ตรวจว่า "อนุมัติย้อนหลัง" หรือไม่ */
function decidedDateOf(row) {
  const s = String((row && (row.decided_at || row.created_at)) || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

/**
 * คำขอลาที่ "อนุมัติย้อนหลัง" — อนุมัติ *หลังจาก* วันที่ลาจริง
 *
 * ผู้ใช้สั่ง (3 พ.ย. 2569): ถ้าอนุมัติลาหลังจากวันลาแล้ว ให้วันลานั้น
 *   "ตัด" (แทนที่) บันทึกเวลาทำงานของวันนั้น ในรายการ/รายงาน ด้วย
 *   เพราะตอนนั้นยังไม่อนุมัติ เจ้าหน้าที่จึงอาจลงเวลาไปแล้ว
 *
 * @returns {Promise<Map<number, Set<string>>>} userId → วันที่ต้องให้ "ลา" ทับ
 */
async function lateLeaveDates(start, end) {
  const out = new Map();
  if (!start || !end) return out;
  const rows = await db.prepare(`SELECT l.user_id, l.leave_type, l.date_from, l.date_to, l.decided_at, l.created_at
    FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE l.status = 'approved' AND l.date_from <= ? AND l.date_to >= ?
      AND u.status = 'active' AND COALESCE(u.user_group, 'office') = 'office'`).all(end, start);

  for (const r of rows) {
    const decided = decidedDateOf(r);
    if (!decided) continue;
    const from = String(r.date_from || '').slice(0, 10);
    const to = String(r.date_to || r.date_from || '').slice(0, 10);
    // ช่วงวันที่ลาที่ intersect กับช่วงรายงาน
    let first = from > start ? from : start;
    let stop = to < end ? to : end;
    if (first > stop) continue;
    const uid = Number(r.user_id);
    if (!out.has(uid)) out.set(uid, new Set());
    const set = out.get(uid);
    const d = new Date(first + 'T00:00:00');
    for (let guard = 0; guard < 400; guard++) {
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (iso > stop) break;
      // เฉพาะวันลาที่อยู่ "ก่อน" วันอนุมัติ (อนุมัติวันเดียวกับวันลา = ไม่นับย้อนหลัง)
      if (iso < decided) set.add(iso);
      d.setDate(d.getDate() + 1);
    }
  }
  return out;
}

/**
 * วันที่นั้น "จบแล้ว" หรือยัง (ใช้ตัดสินว่าจะแสดงผู้ที่ไม่ได้ลงชื่อปฏิบัติงาน)
 *   - วันในอดีต = จบแล้ว
 *   - วันนี้ = จบเมื่อเวลาผ่าน 17:01 น.
 *   - วันในอนาคต = ยังไม่จบ
 */
function isDayOver(date) {
  const today = simdate.todayISO();
  if (!date) return false;
  if (date < today) return true;
  if (date > today) return false;
  const now = new Date();
  return now.getHours() > 17 || (now.getHours() === 17 && now.getMinutes() >= 1);
}

/**
 * เจ้าหน้าที่ สพป. (ยกเว้น admin) ที่ยังไม่มีแถวของวันนั้น
 *   = ไม่ได้ลงเวลา/ไปราชการ/ลา → "ไม่ได้ลงชื่อปฏิบัติงาน"
 *
 * @param {string} date  วันที่ YYYY-MM-DD
 * @param {Set<number>} have  id ของผู้ที่มีแถวอยู่แล้วของวันนั้น
 * @returns {Promise<Array>} แถวข้อมูล (work_site = "ไม่ได้ลงชื่อปฏิบัติงาน", is_absent = 1)
 */
async function absentStaffOn(date, have) {
  // วันหยุดราชการที่ admin กำหนด → ไม่ถือว่า "ไม่ได้ลงชื่อปฏิบัติงาน" (ผู้ใช้สั่ง 28 ธ.ค. 2569)
  if (await holidays.isPublicHoliday(date)) return [];
  const staff = await db.prepare(`SELECT id, title, full_name, first_name, last_name, username, workplace
    FROM users WHERE status = 'active'
      AND COALESCE(user_group, 'office') = 'office'
      AND role <> 'admin'
      AND (created_at IS NULL OR created_at = '' OR LEFT(created_at, 10) <= ?)`).all(date);
  const out = [];
  for (const u of staff) {
    if (have && have.has(Number(u.id))) continue;
    out.push({
      id: null,
      user_id: u.id,
      date,
      clock_in: null,
      clock_out: null,
      title: u.title,
      full_name: u.full_name,
      first_name: u.first_name,
      last_name: u.last_name,
      username: u.username,
      workplace: u.workplace,
      work_site: 'ไม่ได้ลงชื่อปฏิบัติงาน',
      is_absent: 1,
    });
  }
  return out;
}

/** รัศมีเริ่มต้น (เมตร) เมื่อยังไม่เคยตั้งค่า */
const DEFAULT_CLOCK_RADIUS = 200;

/** แปลงค่าเป็นตัวเลข หรือ null ถ้าไม่ได้กรอก/ไม่ใช่ตัวเลข */
function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** ระยะทางระหว่าง 2 พิกัด (เมตร) โดยใช้สูตร Haversine */function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * อ่านค่าตั้งค่าการลงเวลาตามตำแหน่งจากตาราง settings
 *
 * เก็บเป็น JSON ในคีย์ `clock_sites` = [{ key, lat, lng, radius }, ...]
 *   → เพิ่มสถานที่ที่ 3 ภายหลังได้โดยไม่ต้องเพิ่มคีย์/คอลัมน์ใหม่
 *
 * ⚠️ ค่าเดิม (clock_lat · clock_lng · clock_radius) ยังอ่านเป็น fallback
 *    เพื่อไม่ให้พิกัดที่แอดมินตั้งไว้แล้วหายตอนอัปเดตระบบ
 *
 * ทุกค่าต้อง await เพราะ db adapter เป็น async
 * การไม่ await จะได้ Promise แทนค่าจริง → .trim() ไม่ใช่ฟังก์ชัน
 */
async function getClockGeoConfig() {
  const row = async (key) => {
    const r = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
    return r ? r.value : null;
  };
  const [enabled, sitesRaw, legacyLat, legacyLng, legacyRadius] = await Promise.all([
    row('clock_geo_enabled'),
    row('clock_sites'),
    row('clock_lat'),
    row('clock_lng'),
    row('clock_radius'),
  ]);

  let saved = [];
  if (sitesRaw) {
    try {
      const parsed = JSON.parse(sitesRaw);
      if (Array.isArray(parsed)) saved = parsed;
    } catch (e) {
      saved = [];
    }
  }

  const legacy = {
    lat: numOrNull(legacyLat),
    lng: numOrNull(legacyLng),
    radius: numOrNull(legacyRadius) || DEFAULT_CLOCK_RADIUS,
  };

  const sites = CLOCK_SITES.map((def, i) => {
    const found = saved.find((s) => s && String(s.key) === def.key);
    // ยังไม่เคยบันทึกแบบหลายสถานที่ → ยกพิกัดเดิม (ช่องเดียว) มาเป็นสถานที่แรก
    const f = found || (i === 0 ? legacy : {});
    return {
      key: def.key,
      name: def.name,
      lat: numOrNull(f.lat),
      lng: numOrNull(f.lng),
      radius: numOrNull(f.radius) || DEFAULT_CLOCK_RADIUS,
    };
  });

  return { enabled: enabled !== '0', sites };
}

// admin อ่านค่าตั้งค่าตำแหน่งที่ทำงาน
router.get('/time/location-settings', auth.requireAdmin, async (req, res) => {
  res.json(await getClockGeoConfig());
});

/**
 * ตรวจ/แปลงค่าสถานที่ทำงาน 1 แห่งจากที่หน้าเว็บส่งมา
 *
 * คืน { site } เมื่อถูกต้อง หรือ { error } เมื่อไม่ถูกต้อง
 * (แยกออกมาเป็นฟังก์ชันเพราะ `return` ในลูปจะออกจาก handler ทั้งตัว
 *  → บรรทัด res.json ด้านล่างไม่เคยถูกเรียก แล้วเบราว์เซอร์รอจน timeout)
 */
function normalizeClockSite(s) {
  const key = String((s && s.key) || '').trim();
  if (!key) return { error: 'ไม่พบรหัสสถานที่ทำงาน' };
  if (!CLOCK_SITES.some((d) => d.key === key)) return { error: 'ไม่รู้จักสถานที่ทำงานที่ส่งมา' };

  const lat = numOrNull(s.lat);
  const lng = numOrNull(s.lng);
  const radius = numOrNull(s.radius);
  if ((lat === null) !== (lng === null)) return { error: 'กรุณากรอกละติจูดและลองติจูดให้ครบทั้งคู่' };
  if (lat !== null && (lat < -90 || lat > 90)) return { error: 'ละติจูดไม่ถูกต้อง' };
  if (lng !== null && (lng < -180 || lng > 180)) return { error: 'ลองติจูดไม่ถูกต้อง' };
  if (radius !== null && radius <= 0) return { error: 'รัศมีไม่ถูกต้อง' };

  return { site: { key, lat, lng, radius: radius || DEFAULT_CLOCK_RADIUS } };
}

// admin ตั้งค่าตำแหน่งที่ทำงาน (ละติจูด/ลองติจูด/รัศมี ของแต่ละสถานที่)
router.put('/time/location-settings', auth.requireAdmin, async (req, res) => {
  const { enabled, sites } = req.body || {};
  const set = async (key, value) => {
    await db
      .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
      .run(key, String(value));
  };

  if (enabled !== undefined) await set('clock_geo_enabled', enabled ? '1' : '0');

  if (sites !== undefined) {
    if (!Array.isArray(sites)) return res.status(400).json({ error: 'รูปแบบข้อมูลสถานที่ทำงานไม่ถูกต้อง' });

    const clean = [];
    let bad = '';
    for (const s of sites) {
      const r = normalizeClockSite(s);
      if (r.error) {
        bad = r.error;
        break;
      }
      clean.push(r.site);
    }
    if (bad) return res.status(400).json({ error: bad });

    await set('clock_sites', JSON.stringify(clean));
  }

  res.json({ ok: true, message: 'บันทึกค่าตำแหน่งที่ทำงานเรียบร้อย' });
});

// รายชื่อผู้มีสิทธิ์แก้ไขหมายเหตุ (admin)
router.get('/time/editors', auth.requireAdmin, async (req, res) => {
  res.json({ editors: await getTimeEditorUsers(), ids: await getTimeEditorIds() });
});

// admin ตั้งค่าเจ้าหน้าที่ที่ให้สิทธิ์เห็นปุ่มแก้ไขหมายเหตุ
router.put('/time/editors', auth.requireAdmin, async (req, res) => {
  const { user_ids } = req.body || {};
  const ids = Array.isArray(user_ids)
    ? [...new Set(user_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('time_edit_users', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
    .run(JSON.stringify(ids));
  res.json({ ok: true, message: 'บันทึกสิทธิ์การแก้ไขหมายเหตุเรียบร้อย' });
});

// แก้ไขเวลาเข้างาน/ออกงานของบันทึกเวลา (admin หรือผู้ได้รับสิทธิ์)
router.put('/time/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM time_records WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกเวลา' });
  if (!await isTimeEditor(req.user)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์แก้ไขบันทึกเวลาในหน้านี้' });
  }
  const { clock_in, clock_out, work_site, note } = req.body || {};
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
  const clean = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
  const ci = clean(clock_in);
  const co = clean(clock_out);
  if (ci !== null && !timeRe.test(ci)) return res.status(400).json({ error: 'รูปแบบเวลาเข้างานไม่ถูกต้อง (HH:MM)' });
  if (co !== null && !timeRe.test(co)) return res.status(400).json({ error: 'รูปแบบเวลาออกงานไม่ถูกต้อง (HH:MM)' });
  /*
   * สถานที่ทำงาน + หมายเหตุ (แก้ไขได้จากหน้าต่าง ✎ แก้ไขเวลาลงเวลา)
   *   · ไม่ส่งฟิลด์มา (undefined) = คงค่าเดิม (รองรับการเรียกแบบเดิมที่ส่งแค่เวลา)
   *   · ส่งค่าว่าง/null มา = ล้างค่า (work_site ว่าง → กลับไปใช้ชื่อจากพิกัด GPS เดิม)
   */
  const siteVal = work_site === undefined
    ? (String(row.work_site || '').trim() || null)
    : (String(work_site || '').trim().slice(0, 500) || null);
  const noteVal = note === undefined
    ? row.note
    : String(note || '').trim().slice(0, 500);
  await db.prepare('UPDATE time_records SET clock_in = ?, clock_out = ?, work_site = ?, note = ? WHERE id = ?')
    .run(ci, co, siteVal, noteVal, id);
  res.json({ ok: true, message: 'บันทึกเวลาเรียบร้อย' });
});

// ลบบันทึกเวลา (admin หรือผู้ได้รับสิทธิ์)
router.delete('/time/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM time_records WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบบันทึกเวลา' });
  if (!await isTimeEditor(req.user)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ลบบันทึกเวลาในหน้านี้' });
  }
  await db.prepare('DELETE FROM time_records WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบบันทึกเวลาเรียบร้อย' });
});

// ---------- การ์ดวันเกิด (สมาชิกทุกคน) ----------
router.get('/birthdays', auth.requireAuth, async (req, res) => {
  const today = simdate.todayISO(); // YYYY-MM-DD
  const md = today.slice(5); // MM-DD
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name, birth_date, position, workplace
                           FROM users
                           WHERE status = 'active' AND birth_date IS NOT NULL AND birth_date != ''
                             AND SUBSTRING(birth_date, 6, 5) = ?
                           ORDER BY full_name`).all(md);
  const year = parseInt(today.slice(0, 4), 10);
  const people = rows.map((u) => {
    const b = String(u.birth_date).slice(0, 10);
    const m = b.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    let age = null;
    if (m) {
      age = year - parseInt(m[1], 10);
      if ((m[2] + '-' + m[3]) > md) age--; // ยังไม่ถึงวันเกิดปีนี้
    }
    return { id: u.id, title: u.title, full_name: u.full_name, first_name: u.first_name, last_name: u.last_name, birth_date: u.birth_date, age, position: u.position, workplace: u.workplace };
  });
  res.json({ count: people.length, people });
});

// ---------- สรุปสถานะวันนี้สำหรับหน้าแรก (สมาชิกทั่วไป) ----------
router.get('/today-summary', auth.requireAuth, async (req, res) => {
  const today = simdate.todayISO(); // YYYY-MM-DD
  const md = today.slice(5); // MM-DD
  const year = parseInt(today.slice(0, 4), 10);

  // ผู้ที่ลงเวลาเข้างานวันนี้ (พร้อมสถานที่ทำงานที่ตรวจจากพิกัด GPS ตอนลงเวลาเข้า)
  const workedRows = await db.prepare(`SELECT u.id, u.title, u.full_name, u.first_name, u.last_name, u.position, u.workplace, t.clock_in, t.clock_out, t.clock_in_src
    FROM time_records t JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.clock_in IS NOT NULL AND u.status = 'active'
    ORDER BY u.full_name`).all(today);
  const worked = workedRows.map(withWorkSite);

  // ผู้ที่เกิดวันนี้ (พร้อมอายุ)
  const birthdays = (await db.prepare(`SELECT id, title, full_name, first_name, last_name, birth_date, position, workplace
    FROM users WHERE status = 'active' AND birth_date IS NOT NULL AND birth_date != ''
      AND SUBSTRING(birth_date, 6, 5) = ?
    ORDER BY full_name`).all(md)).map((u) => {
    const m = String(u.birth_date).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    let age = null;
    if (m) {
      age = year - parseInt(m[1], 10);
      if ((m[2] + '-' + m[3]) > md) age--; // ยังไม่ถึงวันเกิดปีนี้
    }
    return { id: u.id, title: u.title, full_name: u.full_name, first_name: u.first_name, last_name: u.last_name, age, position: u.position, workplace: u.workplace };
  });

  // ผู้ที่ลาวันนี้ (คำขอที่อนุมัติแล้วครอบคลุมวันนี้)
  //   ⚠️ ต้องเลือก l.user_id ด้วย — ใช้ตัดคนที่ซ้ำกับการ์ดอื่น (ลงเวลา > ลา > ไปราชการ)
  const leave = await db.prepare(`SELECT l.id, l.user_id, u.title, u.full_name, u.first_name, u.last_name, u.position, u.workplace, l.leave_type, l.date_from, l.date_to
    FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE l.status = 'approved' AND l.date_from <= ? AND l.date_to >= ? AND u.status = 'active'
    ORDER BY u.full_name`).all(today, today);

  /*
   * ผู้ที่ไปราชการวันนี้ (คำขอที่อนุมัติแล้วครอบคลุมวันนี้)
   *
   * ⚠️ ต้องรวม "คณะผู้ร่วมเดินทาง" ด้วย (ผู้ใช้แจ้ง: การ์ดไปราชการUpไม่แสดงรายชื่อคณะ)
   *   แถวของผู้ขอ: ใช้ข้อมูลจาก users ที่ JOIN มา
   *   แถวของคณะ: อ่านจาก form_data.companion_ids (สำรอง: companion_names จับคู่ชื่อ)
   *   ใช้ปลายทาง/วันที่ของคำขอเดียวกัน
   *   ถ้าคนเดียวกันปรากฏหลายคำขอ → แสดงครั้งเดียว (กันชื่อซ้ำบนการ์ด)
   */
  const travelReqs = await db.prepare(`SELECT t.id, t.user_id, t.form_data, u.title, u.full_name, u.first_name, u.last_name, u.position, u.workplace, t.title AS topic, t.destination, t.date_from, t.date_to
    FROM travel_requests t JOIN users u ON u.id = t.user_id
    WHERE t.status = 'approved' AND t.date_from <= ? AND t.date_to >= ? AND u.status = 'active'
    ORDER BY u.full_name`).all(today, today);

  const travelFd = travelReqs.map((t) => {
    let fd = {};
    try {
      fd = typeof t.form_data === 'string' ? JSON.parse(t.form_data || '{}') : (t.form_data || {});
    } catch (e) {
      fd = {};
    }
    const idList = Array.isArray(fd.companion_ids) ? fd.companion_ids.map(Number).filter((n) => n > 0) : [];
    const nameList = Array.isArray(fd.companion_names)
      ? fd.companion_names.map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
      : [];
    // วันที่ติ๊กในปฏิทิน — ถ้ามี ต้องตรวจว่าวันนี้ถูกเลือกจริง (ไม่ใช่แค่อยู่ในช่วง)
    const dateList = Array.isArray(fd.dates)
      ? fd.dates.map((x) => String(x || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
      : [];
    return { idList, nameList, dateList };
  });

  // id ของคณะทั้งหมด (โหลดผู้ใช้ครั้งเดียว)
  const compIdSet = new Set();
  for (const f of travelFd) for (const id of f.idList) compIdSet.add(id);
  const compById = new Map();
  if (compIdSet.size) {
    const rows2 = await db.prepare(`SELECT id, title, full_name, first_name, last_name, position, workplace
      FROM users WHERE id IN (${[...compIdSet].map(() => '?').join(',')})`).all(...compIdSet);
    for (const u of rows2) compById.set(Number(u.id), u);
  }
  // สำรอง: จับคู่จากชื่อ (ข้อมูลเก่าที่ไม่มี companion_ids)
  const nameSet = new Set();
  for (const f of travelFd) for (const n of f.nameList) nameSet.add(n);
  if (nameSet.size) {
    const allUsers = await db.prepare(`SELECT id, title, first_name, last_name, full_name, position, workplace
      FROM users WHERE status = 'active'`).all();
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    for (const u of allUsers) {
      const built = norm(`${u.title || ''}${u.first_name || ''}  ${u.last_name || ''}`);
      if (nameSet.has(built) || nameSet.has(norm(u.full_name))) compById.set(Number(u.id), u);
    }
  }

  const travel = [];
  const seenPeople = new Set();
  for (let i = 0; i < travelReqs.length; i++) {
    const t = travelReqs[i];
    // ข้ามคำขอที่ "วันนี้" ไม่ได้ถูกติ๊ก (กรณีเลือกหลายวันแบบไม่ต่อเนื่อง)
    const picked = travelFd[i].dateList;
    if (picked.length && !picked.includes(today)) continue;
    const base = {
      id: t.id,
      topic: t.topic,
      destination: t.destination,
      date_from: t.date_from,
      date_to: t.date_to,
    };
    // ผู้ยื่นคำขอ
    const ownerId = Number(t.user_id);
    if (!seenPeople.has(ownerId)) {
      seenPeople.add(ownerId);
      travel.push({
        ...base,
        user_id: ownerId,
        title: t.title,
        full_name: t.full_name,
        first_name: t.first_name,
        last_name: t.last_name,
        position: t.position,
        workplace: t.workplace,
      });
    }
    // คณะผู้ร่วมเดินทาง
    const f = travelFd[i];
    for (const cid of f.idList) {
      if (seenPeople.has(cid)) continue;
      const cu = compById.get(cid);
      if (!cu) continue;
      seenPeople.add(cid);
      travel.push({
        ...base,
        user_id: cid,
        title: cu.title,
        full_name: cu.full_name,
        first_name: cu.first_name,
        last_name: cu.last_name,
        position: cu.position,
        workplace: cu.workplace,
      });
    }
  }

  /*
   * คนเดียวกันต้องปรากฏในการ์ดเดียว (ผู้ใช้สั่ง 3 พ.ย. 2569)
   *   ลำดับความสำคัญ: 1) ลงเวลาทำงาน  2) ลา (ทุกกรณี)  3) ไปราชการ
   *
   * ⚠️ ทำที่ฝั่งเซิร์ฟเวอร์ เพราะหน้าแรกใช้ความยาวของแต่ละรายการเป็นตัวเลขบนการ์ด
   *    (ถ้ากรองแค่ตอนแสดง ตัวเลขจะยังนับซ้ำ)
   *
   * ⚠️ ลาที่ "อนุมัติย้อนหลัง" (decided_at หลังวันที่ลา) ให้ย้ายคนนั้นจากการ์ด
   *    "มาทำงาน" ไปการ์ด "ลา" แม้จะมีการลงเวลาในวันนั้น
   *    (ปกติเป็นไปได้เฉพาะโหมดจำลองวันที่ ซึ่งวันจำลองอยู่ก่อนวันอนุมัติจริง)
   */
  const lateToday = await lateLeaveDates(today, today);
  const workedFinal = lateToday.size
    ? worked.filter((r) => {
      const set = lateToday.get(Number(r.id));
      return !(set && set.has(today));
    })
    : worked;

  const workedIds = new Set(workedFinal.map((r) => Number(r.id ?? r.user_id)));
  const leaveFiltered = leave.filter((r) => !workedIds.has(Number(r.user_id)));
  const leaveIds = new Set(leaveFiltered.map((r) => Number(r.user_id)));
  const travelFiltered = travel.filter(
    (r) => !workedIds.has(Number(r.user_id)) && !leaveIds.has(Number(r.user_id)),
  );

  /*
   * การ์ด "ทำงานล่วงเวลา" (ผู้ใช้สั่ง 24 พ.ย. 2569)
   *   แยกจากการ์ดอื่นโดยเจตนา — คนที่ลงเวลาเข้าปกติแล้วก็ยังลงเวลา OT ได้
   *   จึงไม่ต้องตัดซ้ำกับ "มาทำงานวันนี้" (เป็นการทำงานคนละช่วง)
   */
  const overtime = await db.prepare(`SELECT t.user_id, t.ot_in, t.ot_out,
      u.title, u.full_name, u.first_name, u.last_name, u.position, u.workplace
    FROM time_records t JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.ot_in IS NOT NULL AND u.status = 'active'
    ORDER BY u.full_name`).all(today);

  res.json({ today, worked: workedFinal, birthdays, leave: leaveFiltered, travel: travelFiltered, overtime });
});

// ---------- งานที่ค้าง/รออนุมัติของฉัน (เฉพาะ user นั้น ๆ) ----------
router.get('/my-pending', auth.requireAuth, async (req, res) => {
  const uid = req.user.id;
  const count = async (sql) => { return  (await db.prepare(sql).get(uid)).c };
  // งานที่รอการอนุมัติขั้นของ user (ในฐานะผู้อนุมัติ) ต่อขั้น เช่น {1: 2, 2: 1}
  const countAwaiting = async (table, levels) => {
    const out = {};
    if (!levels.length) return out;
    const rows = await db.prepare(`SELECT approval_level FROM ${table}
      WHERE status = 'pending' AND (approval_level + 1) IN (${levels.map(() => '?').join(',')})`).all(...levels);
    for (const l of levels) out[l] = rows.filter((r) => r.approval_level + 1 === l).length;
    return out;
  };
  // บันทึกข้อความ: นับรายการที่รอการอนุมัติจากฉัน (ตาม chain ณ เวลาส่ง)
  const memoLevels = await approvals.getUserSystemLevels(req.user, 'memo');
  const memoApprove = {};
  if (memoLevels.length) {
    const memRows = await db.prepare(`SELECT id, approval_level, approval_chain, next_approver_id FROM memos WHERE status = 'submitted'`).all();
    const liveChain = await approvals.getSystemApprovers('memo');
    /*
     * ขั้นถัดไปของบันทึกข้อความ
     *   ผู้ใช้สั่ง 1 ธ.ค. 2569: บันทึกที่ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 เอง จะเริ่มที่ขั้นที่ 2
     *   → ขั้นที่ 1 ใน chain เป็นช่องว่าง (ids ว่าง) จึงต้องหาขั้นแรกที่มีผู้อนุมัติจริง
     */
    const nextLevelOf = (m) => {
      const done = Number(m.approval_level) || 0;
      if (done) return done + 1;
      let chain = [];
      try { chain = JSON.parse(m.approval_chain || '[]'); } catch (e) { chain = []; }
      const levels = (Array.isArray(chain) ? chain : [])
        .filter((x) => Array.isArray(x.ids) && x.ids.length)
        .map((x) => Number(x.level) || 0)
        .filter((n) => n > 0);
      return levels.length ? Math.min(...levels) : 1;
    };
    for (const l of memoLevels) memoApprove[l] = 0;
    for (const m of memRows) {
      const next = nextLevelOf(m);
      if (!memoLevels.includes(next)) continue;
      let ok = false;
      // ส่งต่อเฉพาะเจาะจง (เรียนเสนอ / ผ่านเรื่อง) → นับเฉพาะผู้ที่ถูกเลือก (และ admin)
      if (m.next_approver_id) {
        ok = Number(m.next_approver_id) === req.user.id || req.user.role === 'admin';
      } else {
        let chain = null;
        try { chain = JSON.parse(m.approval_chain || '[]'); } catch (e) { chain = null; }
        if (Array.isArray(chain) && chain.length) {
          const lv = chain.find((x) => Number(x.level) === next);
          ok = !!lv && Array.isArray(lv.ids) && lv.ids.map(Number).includes(req.user.id);
        } else {
          ok = (liveChain[next] || []).includes(req.user.id);
        }
      }
      if (ok) memoApprove[next] = (memoApprove[next] || 0) + 1;
    }
  }
  /*
   * ⚠️ ค่าทุกตัวใน res.json ต้อง await ให้เสร็จก่อน
   *    ถ้าใส่ Promise (เช่น countAwaiting(...) หรือ IIFE) ไปตรง ๆ
   *    JSON.stringify จะได้ {} → ฝั่งหน้าอ่านได้ 0 ตลอด โดยไม่มีอะไรฟ้อง
   *
   *    เคยพังตรงนี้: approve.vehicle / room / travel / travel_school / leave /
   *    leave_split เป็น Promise ทั้งหมด → การ์ด "งานรอการอนุมัติจากฉัน"
   *    บนหน้าหลักไม่เคยแสดงผลเลย
   */
  const leaveTypeCounts = (async () => {
    const rows = await db.prepare("SELECT leave_type FROM leave_requests WHERE user_id = ? AND status = 'pending'").all(uid);
    const out = { general: 0, vacation: 0 };
    for (const r of rows) {
      if (String(r.leave_type || '').indexOf('พักผ่อน') !== -1) out.vacation++; else out.general++;
    }
    return out;
  })();

  // ไปราชการ สาย สพป. — นับเฉพาะคำขอของเจ้าหน้าที่ สพป. (กันนับซ้ำกับสายสถานศึกษา)
  //   ⚠️ ต้องนับตาม "สายของคำขอแต่ละใบ" (รวมผู้อนุมัติที่ผู้บังคับบัญชาขั้นต้นเลือกเอง)
  //      เดิมนับจากบทบาท (getUserSystemLevels) → ผู้อนุมัติที่ถูกเลือกอาจไม่เห็นป้ายแจ้งเตือน
  const travelOffice = (async () => {
    const out = {};
    if (req.user.role !== 'admin' && !req.user.can_approve) return out;
    const rows = await db.prepare(`SELECT t.id, t.user_id, t.approval_level, t.approval_data, t.final_approver_id
      FROM travel_requests t JOIN users u ON u.id = t.user_id
      WHERE t.status = 'pending' AND COALESCE(u.user_group, 'office') = 'office'`).all();
    for (const r of rows) {
      const levels = await approvals.travelLevelsForRequest(r);
      const done = approvals.parseApprovals(r.approval_data).length;
      const next = levels[done];
      if (!next) continue;
      if (await approvals.canTravelApprover(req.user, next, r.id)) out[next] = (out[next] || 0) + 1;
    }
    return out;
  })();

  // ไปราชการ สายสถานศึกษา (3 ขั้น: reviewer → supervisor → approver)
  //   ⚠️ นับตามสายของแต่ละคำขอ (รวมผู้บังคับบัญชาขั้นต้น/ผู้อนุมัติที่ผู้ตรวจสอบเลือกเอง)
  const travelSchool = (async () => {
    const out = {};
    if (req.user.role !== 'admin' && !req.user.can_approve) return out;
    const pendingRows = await db.prepare(`SELECT t.id, t.user_id, t.approval_level, t.approval_data, t.final_approver_id, t.chosen_supervisor_id
      FROM travel_requests t JOIN users u ON u.id = t.user_id
      WHERE t.status = 'pending' AND COALESCE(u.user_group, 'office') = 'school'`).all();
    for (const r of pendingRows) {
      const levels = await approvals.travelLevelsForRequest(r);
      const done = approvals.parseApprovals(r.approval_data).length;
      const next = levels[done];
      if (!next) continue;
      if (await approvals.canTravelApprover(req.user, next, r.id)) out[next] = (out[next] || 0) + 1;
    }
    return out;
  })();

  /*
   * ลา — นับ "รอฉันพิจารณา" ตามสายรายคนจริง
   *
   * ⚠️ เดิมใช้ countAwaiting('leave_requests', levels) ซึ่งนับทุกคำขอที่ขั้นตรงกับ
   *    ระดับที่ผู้ใช้ได้รับมอบหมาย "กับใครคนใดคนหนึ่ง"
   *    → ป้ายบนการ์ดขึ้นเกินจริง (เจอจริง: ป้ายขึ้น 2 แต่ในรายการมี 1
   *      เพราะอีกคำขอหนึ่งตั้งผู้อนุมัติขั้นนั้นเป็นคนอื่น)
   *
   * ตอนนี้อ่านทีละคำขอ: ขั้นถัดไปตามสายของผู้ขอ + ผู้อนุมัติของขั้นนั้น "ของคนนั้น"
   *   - per-person map { level: { requesterId: approverId } } → ต้องตรงกับผู้ใช้
   *   - array เดิม (ส่วนกลาง) → ใครในรายชื่อก็อนุมัติได้
   * ใช้สูตรเดียวกับหน้า #/leave (myLevels + nextLevelOf) → ตัวเลขตรงกันแน่นอน
   */
  const leavePending = (async () => {
    const out = { byLevel: {}, split: {}, general: 0, vacation: 0, group: '', tabs: {} };
    const rows = await db.prepare(`SELECT l.user_id, l.approval_level, l.approval_data, l.leave_type,
             l.chosen_level1_id, l.chosen_level2_id, l.chosen_level3_id, l.skip_level2, u.user_group
      FROM leave_requests l JOIN users u ON u.id = l.user_id
      WHERE l.status = 'pending'`).all();
    if (!rows.length) return out;
    const isAdmin = req.user.role === 'admin';
    for (const r of rows) {
      // สายจริงของคำขอใบนี้ (รวมผู้อนุมัติขั้นต้น/ผู้อนุมัติที่ถูกเลือกไว้)
      const chain = await approvals.leaveLevelsForRequest(r);
      const done = approvals.parseApprovals(r.approval_data).length;
      const next = chain[done];
      if (!next) continue; // สายจบแล้วไม่ต้องรอใคร
      let mine = isAdmin;
      if (!mine) {
        const ids = await approvals.leaveApproverIdsForRequest(r, next);
        mine = ids.includes(req.user.id);
      }
      if (!mine) continue;
      out.byLevel[next] = (out.byLevel[next] || 0) + 1;
      if (next === 1) out.group = r.user_group || 'office';
      const isVac = String(r.leave_type || '').indexOf('พักผ่อน') !== -1;
      const sys = isVac ? 'leave_vacation' : 'leave_general';
      out.split[sys] = out.split[sys] || {};
      out.split[sys][next] = (out.split[sys][next] || 0) + 1;
      if (isVac) out.vacation++; else out.general++;
      /*
       * ตัวเลขบนป้ายของแต่ละแท็บในหน้า #/leave (ผู้ใช้สั่ง 11 พ.ย. 2569)
       *   ใช้กติกาเดียวกับตัวกรองของแท็บ (ugroup + group):
       *     · ผู้ขอฝั่งสถานศึกษา → แท็บ "general-school" (เฉพาะลาที่ไม่ใช่พักผ่อน)
       *     · ผู้ขอฝั่ง สพป. → "vacation" (ลาพักผ่อน) หรือ "general" (ที่เหลือ)
       */
      const grp = String(r.user_group || '').trim() === 'school' ? 'school' : 'office';
      const tabKey = grp === 'school'
        ? (isVac ? '' : 'general-school')
        : (isVac ? 'vacation' : 'general');
      if (tabKey) out.tabs[tabKey] = (out.tabs[tabKey] || 0) + 1;
    }
    return out;
  })();

  // งานที่รอการอนุมัติขั้นของฉัน ต่อขั้น เช่น {1: 2, 2: 1}
  const leavePendingData = await leavePending;
  const approveData = {
    vehicle: await countAwaiting('vehicle_bookings', await approvals.getUserSystemLevels(req.user, 'vehicle')),
    room: await countAwaiting('room_bookings', await approvals.getUserSystemLevels(req.user, 'room')),
    travel: await travelOffice,
    travel_school: await travelSchool,
    leave: leavePendingData.byLevel,
    leave_split: leavePendingData.split,
    leave_tabs: leavePendingData.tabs,
    memo: memoApprove,
  };

  /*
   * ตัวนับสำหรับป้ายแจ้งเตือนบนการ์ดเมนูหลัก (หน้าหลัก)
   *
   * นับเฉพาะ "รอฉันทำ" เท่านั้น ไม่รวมคำขอของฉันเองที่ยังรอผล
   * (อันนั้นดูได้จากการ์ด "งานที่ค้างของฉัน" ด้านบนแล้ว)
   */
  // หนังสือที่ส่งมาให้ฉันแล้วยังไม่ได้เปิดอ่าน
  //   · หนังสือที่ "ฉันเป็นคนส่ง" ถือว่าอ่านแล้ว (ตรงกับ CASE is_read ของ /my-incoming)
  // ฝ่ายผู้รับสำหรับ document_hides (ต้องตรงกับ docRecipientParty ใน routes/admin.js)
  const docParty = String((req.user && req.user.user_group) || '') === 'school'
    ? 'school:' + ((() => {
        let code = String((req.user && req.user.current_school) || '').trim().split(' ')[0];
        if (!/^\d{7,8}$/.test(code)) code = schoolCodeOf(req.user);
        return code || '';
      })())
    : 'office';
  const documentsUnread = (await db.prepare(`SELECT COUNT(*) c FROM document_recipients dr
    JOIN documents d ON d.id = dr.document_id
    WHERE dr.user_id = ? AND dr.is_read = 0
      AND d.doc_type NOT IN ('honor','order','certificate')
      AND NOT (d.sender_type = 'office' AND d.created_by = ?)
      AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'recipient' AND h.party = ?)`).get(uid, uid, docParty)).c;
  // สมาชิกใหม่ที่รออนุมัติ (admin เท่านั้น)
  const pendingUsers = req.user.role === 'admin'
    ? (await db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'pending'").get()).c
    : 0;

  // ⚠️ count() เป็น async → ต้องรอให้เสร็จก่อนเสมอ
  //   ถ้าไม่ await จะได้ Promise ซึ่ง JSON.stringify แปลงเป็น {} (ไม่ใช่ตัวเลข)
  //   ผลคือหน้าแรกไม่ขึ้นการ์ดเลย เพราะเช็ค `count > 0` แล้ว {} > 0 เป็น false
  const [vehicleNotices, vehicle, room, travel, leave] = await Promise.all([
    count('SELECT COUNT(*) c FROM vehicle_notices WHERE user_id = ? AND `read` = 0'),
    count("SELECT COUNT(*) c FROM vehicle_bookings WHERE user_id = ? AND status = 'pending'"),
    count("SELECT COUNT(*) c FROM room_bookings WHERE user_id = ? AND status = 'pending'"),
    count("SELECT COUNT(*) c FROM travel_requests WHERE user_id = ? AND status = 'pending'"),
    count("SELECT COUNT(*) c FROM leave_requests WHERE user_id = ? AND status = 'pending'"),
  ]);
  const [memo, memoReturned, docReturned] = await Promise.all([
    count("SELECT COUNT(*) c FROM memos WHERE user_id = ? AND status = 'submitted'"),
    count("SELECT COUNT(*) c FROM memos WHERE user_id = ? AND status = 'returned'"),
    // หนังสือของผู้ใช้ที่ สพป. ส่งกลับมาให้แก้ไข (เฉพาะหนังสือที่ตัวผู้ใช้เป็นผู้สร้าง — ไม่นับที่ต้นทางลบแล้ว)
    count("SELECT COUNT(*) c FROM documents d WHERE d.created_by = ? AND d.status = 'returned'"
      + " AND NOT EXISTS (SELECT 1 FROM document_hides h WHERE h.document_id = d.id AND h.side = 'sender')"),
  ]);

  res.json({
    vehicleNotices,
    vehicle,
    room,
    travel,
    leave,
    leaveTypes: await leaveTypeCounts,
    memo,
    memoReturned,
    docReturned,
    approve: approveData,
    documentsUnread,
    pendingUsers,
  });
});

// ---------- เมนู 3: ลงเวลาทำงาน ----------
/**
 * ตรวจตำแหน่ง GPS ของ "การลงเวลาเข้างาน" (และลงเวลาทำงานล่วงเวลา)
 *
 * ผ่านได้ถ้าอยู่ในรัศมีของสถานที่ใดสถานที่หนึ่ง (ตั้งค่าได้หลายแห่งในหน้าตั้งค่าตำแหน่งที่ทำงาน)
 *   · ยังไม่ได้ตั้งพิกัดเลย → ไม่บล็อก แค่เตือน (เพื่อให้เทสต์/ระบบใหม่ใช้งานได้)
 *   · ตั้งพิกัดแล้วแต่ไม่ส่ง lat/lng → 400
 *   · อยู่นอกรัศมี → 403 พร้อมบอกระยะห่าง
 *
 * @returns {{ error?: {code:number, message:string}, src?: string, siteName?: string, warn: string[] }}
 */
async function validateClockGeo(lat, lng) {
  const cfg = await getClockGeoConfig();
  const warn = [];
  let src = '';
  let siteName = '';
  if (!cfg.enabled) return { src, siteName, warn };
  const sites = (cfg.sites || []).filter((s) => s.lat !== null && s.lng !== null);
  if (!sites.length) {
    warn.push('ยังไม่ได้ตั้งค่าพิกัด (ละติจูด/ลองติจูด) ของสถานที่ทำงาน');
    return { src, siteName, warn };
  }
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) {
    return {
      error: {
        code: 400,
        message: 'ไม่ได้รับตำแหน่ง GPS ของอุปกรณ์ — กรุณาอนุญาตให้เบราว์เซอร์เข้าถึงตำแหน่งแล้วลองใหม่',
      },
      warn,
    };
  }
  // ผ่านได้ถ้าอยู่ในรัศมีของสถานที่ "ใดสถานที่หนึ่ง"
  //   best = สถานที่ที่ใกล้ที่สุด (ใช้บอกระยะในข้อความเมื่อไม่ผ่าน)
  //   hit  = สถานที่ที่อยู่ในรัศมี (ถ้ามีหลายแห่ง ใช้แห่งที่ใกล้ที่สุดเป็นชื่อใน src)
  let best = null;
  let hit = null;
  for (const s of sites) {
    const d = haversineMeters(la, lo, s.lat, s.lng);
    if (!best || d < best.dist) best = { site: s, dist: d };
    if (d <= s.radius && (!hit || d < hit.dist)) hit = { site: s, dist: d };
  }
  if (!hit) {
    return {
      error: {
        code: 403,
        message:
          `คุณอยู่นอกพื้นที่ที่กำหนด — ห่างจาก ${best.site.name} ${Math.round(best.dist)} เมตร` +
          ` (ต้องอยู่ในรัศมี ${best.site.radius} เมตร)`,
      },
      warn,
    };
  }
  siteName = hit.site.name;
  src = `GPS (${la.toFixed(6)}, ${lo.toFixed(6)}) · ${siteName} (${Math.round(hit.dist)} ม.)`;
  return { src, siteName, warn };
}

router.get('/time/today', auth.requireAuth, async (req, res) => {
  const today = simdate.todayISO();
  const rec = await db.prepare('SELECT * FROM time_records WHERE user_id = ? AND date = ?').get(req.user.id, today);
  /*
   * วันนี้ไปราชการ/ลาหรือไม่ → หน้าเว็บแสดงข้อความเตือน
   *
   * ⚠️ ไปราชการ "ลงเวลาได้ตามปกติ" (ผู้ใช้สั่ง 3 พ.ย. 2569) — แค่เตือนไว้
   *    ลา ยังลงเวลาไม่ได้เหมือนเดิม
   *    ถ้าเข้าทั้งสองเงื่อนไข (ลา + ไปราชการ) ให้ถือ "ลา" ก่อน (ลำดับความสำคัญ)
   */
  const onTravel = (await travelUserIdsOn(today)).has(Number(req.user.id));
  const leaveType = (await leaveUsersOn(today)).get(Number(req.user.id)) || null;
  const onLeave = !!leaveType;
  res.json({
    today,
    record: rec ? withWorkSite(rec) : null,
    on_travel: onTravel && !onLeave,
    on_leave: onLeave,
    leave_type: leaveType,
  });
});

router.post('/time/check', auth.requireAuth, async (req, res) => {
  // user สถานศึกษาไม่ใช้ระบบลงเวลาทำงาน (ยกเว้น admin)
  if (req.user.user_group === 'school' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'เจ้าหน้าที่สถานศึกษาไม่ใช้ระบบลงเวลาทำงาน' });
  }
  const today = simdate.todayISO();

  /*
   * ⚠️ ผู้ที่ "ไปราชการ" วันนี้ **ลงเวลาได้ตามปกติ** (ผู้ใช้สั่ง 3 พ.ย. 2569)
   *    เดิมบล็อกด้วย 403 "คุณไปราชการในวันนี้ — ไม่ต้องลงเวลาทำงาน"
   *    ตอนนี้ให้ลงเวลาได้ แต่หน้าเว็บยังแสดงข้อความเตือนเหมือนเดิม
   *    (การแสดงผลซ้ำในรายการ/รายงานจัดการด้วยลำดับความสำคัญ ลงเวลา > ลา > ไปราชการ)
   */

  /*
   * ผู้ที่ "ลา" (อนุมัติแล้ว) วันนี้ → ลงเวลาเข้า/ออกไม่ได้
   * แจ้งประเภทการลาด้วย เพื่อให้ผู้ใช้รู้ว่าติดเรื่องอะไร
   */
  const leaveType = (await leaveUsersOn(today)).get(Number(req.user.id));
  if (leaveType) {
    return res.status(403).json({
      error: `คุณลา (${leaveType}) ในวันนี้ — ไม่ต้องลงเวลาทำงาน`,
    });
  }

  const t = new Date().toTimeString().slice(0, 8); // เวลาบนนาฬิกาของระบบ (จำลองตามวันที่ sim_today เมื่อเปิดใช้)
  const { type, lat, lng } = req.body || {};
  const rec = await db.prepare('SELECT * FROM time_records WHERE user_id = ? AND date = ?').get(req.user.id, today);

  // ---- ตรวจตำแหน่งด้วย GPS "เฉพาะการลงเวลาเข้างาน" ----
  // ⚠️ การลงเวลาออกงาน "ไม่ต้องอ้างอิงพิกัด" (ผู้ใช้สั่ง)
  //    เพราะบางวันต้องออกไปปฏิบัติงานนอกสถานที่/กลับบ้านก่อนเวลา
  //    → ไม่บล็อกการออกงาน และไม่บันทึกสถานที่
  let src = '';
  let siteName = '';
  let warn = [];
  if (type === 'in') {
    const geo = await validateClockGeo(lat, lng);
    if (geo.error) return res.status(geo.error.code).json({ error: geo.error.message });
    src = geo.src;
    siteName = geo.siteName;
    warn = geo.warn;
  }

  const note = warn.length ? ` (หมายเหตุ: ${warn.join('; ')})` : '';
  const siteLabel = siteName ? ` (${siteName})` : '';

  if (type === 'in') {
    if (rec && rec.clock_in) {
      return res.status(400).json({ error: 'คุณได้ลงเวลาเข้างานแล้วในวันนี้' });
    }
    /*
     * หมายเหตุการเข้างาน (ไม่บังคับ) — ผู้ใช้สั่ง 4 ธ.ค. 2569
     *   หน้าเว็บจะถามหมายเหตุเมื่อกดเข้างานตั้งแต่ 08:31 เป็นต้นไป
     *   เก็บใน time_records.note (คอลัมน์เดิมที่ยังไม่เคยใช้) แล้วแสดงในตาราง
     *   "บันทึกเวลาทำงานของเจ้าหน้าที่" คอลัมน์หมายเหตุ (ต่อจากเวลาเข้า)
     */
    const clockNote = String((req.body || {}).note || '').trim().slice(0, 500);
    if (!rec) {
      await db.prepare('INSERT INTO time_records (user_id, date, clock_in, clock_in_src, note, requester_snapshot) VALUES (?,?,?,?,?,?)').run(req.user.id, today, t, src || null, clockNote, JSON.stringify(userSnapshot.snapshotUser(req.user)));
    } else {
      /*
       * มีแถวของวันนี้อยู่แล้วแต่ยังไม่ได้ลงเวลาเข้า
       *   เช่น แถวที่เกิดจาก "ลงเวลาทำงานล่วงเวลา" (ot_in) ก่อน
       *   → เติม clock_in ลงแถวเดิม (เดิมตอบ 400 ว่า "ลงเวลาเข้างานแล้ว" ทั้งที่ยังไม่ได้ลง)
       */
      await db.prepare('UPDATE time_records SET clock_in = ?, clock_in_src = ?, note = ?, requester_snapshot = COALESCE(NULLIF(requester_snapshot, \'\'), ?) WHERE id = ?').run(t, src || null, clockNote, JSON.stringify(userSnapshot.snapshotUser(req.user)), rec.id);
    }
    return res.json({ ok: true, site: siteName || null, message: `ลงเวลาเข้างาน ${t}${siteLabel} เรียบร้อย${note}`, warning: warn, note: clockNote });
  }
  if (type === 'out') {
    if (!rec || !rec.clock_in) return res.status(400).json({ error: 'กรุณาลงเวลาเข้างานก่อน' });
    if (rec.clock_out) return res.status(400).json({ error: 'คุณได้ลงเวลาออกงานแล้วในวันนี้' });
    // ออกงานไม่ต้องมีพิกัด — บันทึกที่มาว่าไม่ได้ตรวจตำแหน่ง
    const outSrc = 'ไม่ตรวจตำแหน่ง (ลงเวลาออกงาน)';
    await db.prepare('UPDATE time_records SET clock_out = ?, clock_out_src = ? WHERE id = ?').run(t, outSrc, rec.id);
    return res.json({ ok: true, site: null, message: `ลงเวลาออกงาน ${t} เรียบร้อย`, warning: [] });
  }
  res.status(400).json({ error: 'ประเภทการลงเวลาไม่ถูกต้อง' });
});

/**
 * ลงเวลาทำงานล่วงเวลา (OT) — ผู้ใช้สั่ง 24 พ.ย. 2569
 *   · กดได้ทุกวัน **ยกเว้นเสาร์–อาทิตย์**
 *   · กดเข้า/ออกได้ทุกเวลา (ไม่ผูกกับเวลาเข้างานปกติ)
 *     — แต่ถ้าลงเวลาเข้างานแล้วยังไม่ออกงาน จะลงเวลาล่วงเวลาไม่ได้ (ผู้ใช้สั่ง 24 พ.ย. 2569)
 *   · ลงเวลาเข้าล่วงเวลาใช้พิกัด GPS ชุดเดียวกับ "ลงเวลาเข้างาน" (ออกล่วงเวลาไม่ต้องมีพิกัด)
 *   · เก็บใน time_records ของวันนั้น (ot_in / ot_out) → ไปแสดงในรายการ + การ์ดทำงานล่วงเวลา
 */
router.post('/time/overtime', auth.requireAuth, async (req, res) => {
  if (req.user.user_group === 'school' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'เจ้าหน้าที่สถานศึกษาไม่ใช้ระบบลงเวลาทำงาน' });
  }
  const today = simdate.todayISO();
  const dow = new Date(today + 'T00:00:00').getDay(); // 0 = อาทิตย์, 6 = เสาร์
  if (dow === 0 || dow === 6) {
    return res.status(400).json({ error: 'วันหยุด (เสาร์-อาทิตย์) ไม่ต้องลงเวลาทำงานล่วงเวลา' });
  }
  const type = String((req.body || {}).type || '').trim();
  if (type !== 'in' && type !== 'out') return res.status(400).json({ error: 'ประเภทการลงเวลาไม่ถูกต้อง' });

  const t = new Date().toTimeString().slice(0, 8);
  let rec = await db.prepare('SELECT * FROM time_records WHERE user_id = ? AND date = ?').get(req.user.id, today);

  /*
   * ลงเวลาเข้าล่วงเวลาใช้พิกัด GPS ชุดเดียวกับ "ลงเวลาเข้างาน" (ผู้ใช้สั่ง 24 พ.ย. 2569)
   *   · ตรวจกับสถานที่ในหน้าตั้งค่าตำแหน่งที่ทำงาน (ผ่านได้ถ้าอยู่ในรัศมีแห่งใดแห่งหนึ่ง)
   *   · ลงเวลาออกล่วงเวลาไม่ต้องมีพิกัด (เหมือนออกงานปกติ)
   */
  let otSrc = null;
  if (type === 'in') {
    const geo = await validateClockGeo((req.body || {}).lat, (req.body || {}).lng);
    if (geo.error) return res.status(geo.error.code).json({ error: geo.error.message });
    otSrc = geo.src || null;
  }

  if (type === 'in') {
    if (rec && rec.ot_in) return res.status(400).json({ error: 'คุณได้ลงเวลาทำงานล่วงเวลาแล้ววันนี้' });
    /*
     * ผู้ใช้สั่ง 24 พ.ย. 2569: ถ้าลงเวลาเข้างานแล้วแต่ยังไม่ออกงาน → ลงเวลาล่วงเวลาไม่ได้
     *   (ต้องรอลงเวลาออกงานก่อน) · ถ้ายังไม่ได้ลงเวลาเข้างานเลย → ลงล่วงเวลาได้ตามปกติ
     */
    if (rec && rec.clock_in && !rec.clock_out) {
      return res.status(403).json({ error: 'กรุณาลงเวลาออกงานก่อน จึงจะลงเวลาทำงานล่วงเวลาได้' });
    }
    if (!rec) {
      await db.prepare('INSERT INTO time_records (user_id, date, ot_in, ot_in_src, requester_snapshot) VALUES (?,?,?,?,?)').run(req.user.id, today, t, otSrc, JSON.stringify(userSnapshot.snapshotUser(req.user)));
    } else {
      await db.prepare('UPDATE time_records SET ot_in = ?, ot_in_src = ?, requester_snapshot = COALESCE(NULLIF(requester_snapshot, \'\'), ?) WHERE id = ?').run(t, otSrc, JSON.stringify(userSnapshot.snapshotUser(req.user)), rec.id);
    }
  } else {
    if (!rec || !rec.ot_in) return res.status(400).json({ error: 'กรุณาลงเวลาทำงานล่วงเวลาก่อน' });
    if (rec.ot_out) return res.status(400).json({ error: 'คุณได้ลงเวลาออกงานล่วงเวลาแล้ววันนี้' });
    await db.prepare('UPDATE time_records SET ot_out = ? WHERE id = ?').run(t, rec.id);
  }

  rec = await db.prepare('SELECT ot_in, ot_out FROM time_records WHERE user_id = ? AND date = ?').get(req.user.id, today);
  res.json({
    ok: true,
    date: today,
    ot_in: rec ? rec.ot_in : null,
    ot_out: rec ? rec.ot_out : null,
    message: type === 'in' ? `ลงเวลาทำงานล่วงเวลา ${t} เรียบร้อย` : `ลงเวลาออกงานล่วงเวลา ${t} เรียบร้อย`,
  });
});

router.get('/time/mine', auth.requireAuth, async (req, res) => {
  const month = req.query.month || simdate.todayISO().slice(0, 7);
  const date = req.query.date || '';
  // ส่ง date มา = ดูเฉพาะวันนั้น (หน้าเว็บใช้แบบนี้) · ไม่ส่ง = ทั้งเดือน
  const rows = date
    ? await db.prepare(`SELECT * FROM time_records WHERE user_id = ? AND date = ?
    ORDER BY date DESC`).all(req.user.id, date)
    : await db.prepare(`SELECT * FROM time_records WHERE user_id = ? AND date LIKE ?
    ORDER BY date DESC`).all(req.user.id, month + '%');
  res.json({ records: rows.map(withWorkSite), month, date: date || null, can_edit: await isTimeEditor(req.user) });
});

// ดูบันทึกเวลาทั้งหมด — admin และผู้ที่ได้รับสิทธิ์ (เห็นเหมือน admin)
router.get('/time/all', auth.requireAuth, async (req, res) => {
  if (!await isTimeEditor(req.user)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูบันทึกเวลาทั้งหมดในหน้านี้' });
  const { month, date, user_id } = req.query;
  let sql = `SELECT t.*, u.title, u.full_name, u.first_name, u.last_name, u.username, u.workplace FROM time_records t
             LEFT JOIN users u ON u.id = t.user_id WHERE 1=1`;
  const args = [];
  if (month) { sql += ' AND t.date LIKE ?'; args.push(month + '%'); }
  if (date) { sql += ' AND t.date = ?'; args.push(date); }
  if (user_id) { sql += ' AND t.user_id = ?'; args.push(Number(user_id)); }
  sql += ' ORDER BY t.date DESC, t.user_id';
  const [rows, editors] = await Promise.all([db.prepare(sql).all(...args), getTimeEditorUsers()]);
  // เจ้าหน้าที่ถูกลบออกจากระบบแล้ว → ประวัติการลงเวลายังอยู่ และแสดงชื่อจาก snapshot
  rows.forEach((r) => userSnapshot.applyRequesterSnapshot(r));
  const records = rows.map(withWorkSite);

  /*
   * เพิ่มรายชื่อผู้ "ไปราชการ" ของวันนั้น (จากคำขอที่อนุมัติแล้ว)
   *
   * ทำไม: ผู้ที่ไปราชการไม่ได้ลงเวลาเข้า/ออก แต่ต้องเห็นในรายการบันทึกเวลาของวันนั้น
   *   → แสดงชื่อ + กลุ่มงาน + สถานที่ทำงาน = "ไปราชการ" และไม่แสดงเวลาเข้า/ออก
   *
   * เงื่อนไข
   *   - เฉพาะเมื่อดู "วันเดียว" (date) — ไม่ทำกับมุมมองรายเดือน (จะซ้ำหลายวัน)
   *   - คำขอต้อง status = approved และครอบคลุมวันที่นั้น (date_from <= date <= date_to)
   *   - ข้ามคนที่มีบันทึกเวลาของวันนั้นอยู่แล้ว (กันแถวซ้ำ)
   *   - id = null + is_travel = 1 → หน้าเว็บไม่แสดงปุ่มแก้ไข/ลบ
   */
  if (date && !month) {
    /*
     * ลำดับความสำคัญของแถวเมื่อคนเดียวกันมีหลายสถานะในวันเดียวกัน
     *   (ผู้ใช้สั่ง 3 พ.ย. 2569) ลงเวลาทำงาน > ลา > ไปราชการ
     *
     * ทำได้ด้วยการใส่แถว "ลา" ก่อน "ไปราชการ" แล้วให้แต่ละก้อนข้ามคนที่มีแถวแล้ว
     *   - บันทึกเวลาจริงมีอยู่แล้วใน records (มาจาก DB) → ทั้งลา/ไปราชการถูกข้าม
     *   - คนที่ทั้งลาและไปราชการ → ได้แถว "ลา" (เพราะใส่ก่อน)
     */

    /*
     * อนุมัติลาย้อนหลัง (อนุมัติหลังวันที่ลาจริง) → ให้แถว "ลา" แทนบันทึกเวลาเดิม
     *   ตอนนั้นยังไม่อนุมัติ เจ้าหน้าที่จึงอาจลงเวลาไปแล้ว
     *   → เอาบันทึกเวลาของวันนั้นออกจากรายการก่อน แล้วค่อยใส่แถว "ลา" ด้านล่าง
     */
    const lateMap = await lateLeaveDates(date, date);
    if (lateMap.size) {
      for (let i = records.length - 1; i >= 0; i--) {
        const r = records[i];
        if (String(r.date || '') !== date) continue;
        const set = lateMap.get(Number(r.user_id));
        if (set && set.has(date)) records.splice(i, 1);
      }
    }

    /*
     * ผู้ที่ "ลา" ของวันนั้น (เฉพาะเจ้าหน้าที่ สพป. และอนุมัติแล้ว)
     * → สถานที่ทำงาน = ประเภทการลา · ไม่มีเวลาเข้า/ออก · id = null + is_leave = 1
     */
    const leaveMap = await leaveUsersOn(date);
    if (leaveMap.size) {
      const have2 = new Set(records.map((r) => Number(r.user_id)));
      const ids2 = [...leaveMap.keys()].filter((id) => id && !have2.has(id));
      if (ids2.length) {
        const users2 = await db.prepare(`SELECT id, title, full_name, first_name, last_name, username, workplace
          FROM users WHERE id IN (${ids2.map(() => '?').join(',')})`).all(...ids2);
        for (const u of users2) {
          records.push({
            id: null,
            user_id: u.id,
            date,
            clock_in: null,
            clock_out: null,
            title: u.title,
            full_name: u.full_name,
            first_name: u.first_name,
            last_name: u.last_name,
            username: u.username,
            workplace: u.workplace,
            work_site: leaveMap.get(Number(u.id)) || 'ลา',
            is_leave: 1,
          });
        }
      }
    }

    /*
     * เพิ่มรายชื่อผู้ "ไปราชการ" ของวันนั้น (จากคำขอที่อนุมัติแล้ว)
     *
     * ทำไม: ผู้ที่ไปราชการอาจไม่ได้ลงเวลาเข้า/ออก แต่ต้องเห็นในรายการบันทึกเวลาของวันนั้น
     *   → แสดงชื่อ + กลุ่มงาน + สถานที่ทำงาน = "ไปราชการ" และไม่แสดงเวลาเข้า/ออก
     *
     * เงื่อนไข
     *   - เฉพาะเมื่อดู "วันเดียว" (date) — ไม่ทำกับมุมมองรายเดือน (จะซ้ำหลายวัน)
     *   - คำขอต้อง status = approved และครอบคลุมวันที่นั้น (date_from <= date <= date_to)
     *   - ข้ามคนที่มีบันทึกเวลาของวันนั้นอยู่แล้ว (กันแถวซ้ำ)
     *   - ข้ามคนที่ได้แถว "ลา" ไปแล้ว (ลา > ไปราชการ)
     *   - id = null + is_travel = 1 → หน้าเว็บไม่แสดงปุ่มแก้ไข/ลบ
     */
    const travelIds = await travelUserIdsOn(date);
    if (travelIds.size) {
      const have = new Set(records.map((r) => Number(r.user_id)));
      const ids = [...travelIds].filter((id) => id && !have.has(id));
      if (ids.length) {
        const users = await db.prepare(`SELECT id, title, full_name, first_name, last_name, username, workplace
          FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
        for (const u of users) {
          records.push({
            id: null,
            user_id: u.id,
            date,
            clock_in: null,
            clock_out: null,
            title: u.title,
            full_name: u.full_name,
            first_name: u.first_name,
            last_name: u.last_name,
            username: u.username,
            workplace: u.workplace,
            work_site: 'ไปราชการ',
            is_travel: 1,
          });
        }
      }
    }

    /*
     * หลังเวลา 17:01 ของวันนั้น → เจ้าหน้าที่ที่เหลือ (ไม่มีบันทึกเวลา/ไปราชการ/ลา)
     * ถือว่า "ไม่ได้ลงชื่อปฏิบัติงาน" และแสดงไว้บนสุดของรายการ
     * (logic อยู่ใน absentStaffOn — วันที่ผ่านไปแล้วก็นับด้วย)
     */
    if (isDayOver(date)) {
      const haveAll = new Set(records.map((r) => Number(r.user_id)));
      const absentRows = await absentStaffOn(date, haveAll);
      records.push(...absentRows);
    }
  }

  res.json({ records, editors, can_edit: true });
});

// สถิติภาพรวม — admin และผู้ที่ได้รับสิทธิ์
router.get('/time/stats', auth.requireAuth, async (req, res) => {
  if (!await isTimeEditor(req.user)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูสถิติในหน้านี้' });
  const today = simdate.todayISO();
  /*
   * ผู้ใช้สั่ง 20 พ.ย. 2569: การ์ด "เจ้าหน้าที่ทั้งหมด" ในภาพรวมการลงเวลาวันนี้
   *   นับเฉพาะเจ้าหน้าที่ สพป.แพร่ เขต 2 (ไม่รวมบัญชีสถานศึกษา)
   *   → เวลาเข้า/ออกก็นับเฉพาะฝั่ง สพป. ด้วย (โรงเรียนไม่ใช้ระบบลงเวลา)
   */
  const checkedIn = (await db.prepare(`SELECT COUNT(*) c FROM time_records t JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.clock_in IS NOT NULL AND COALESCE(u.user_group, 'office') <> 'school'`).get(today)).c;
  const checkedOut = (await db.prepare(`SELECT COUNT(*) c FROM time_records t JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.clock_out IS NOT NULL AND COALESCE(u.user_group, 'office') <> 'school'`).get(today)).c;
  const activeUsers = (await db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'active' AND COALESCE(user_group, 'office') <> 'school'").get()).c;
  /*
   * การ์ด "ทำงานล่วงเวลา" (ผู้ใช้สั่ง 24 พ.ย. 2569)
   *   รายชื่อผู้ที่ลงเวลาทำงานล่วงเวลาของวันนี้ (เฉพาะเจ้าหน้าที่ สพป. เช่นเดียวกับตัวเลขอื่น)
   */
  const overtimeRows = await db.prepare(`SELECT t.user_id, t.ot_in, t.ot_out, u.title, u.full_name, u.first_name, u.last_name, u.position, u.workplace
    FROM time_records t JOIN users u ON u.id = t.user_id
    WHERE t.date = ? AND t.ot_in IS NOT NULL AND COALESCE(u.user_group, 'office') <> 'school'
    ORDER BY u.full_name`).all(today);
  res.json({ date: today, checkedIn, checkedOut, activeUsers, overtime: overtimeRows, overtimeCount: overtimeRows.length });
});

// ---------- รายงานการลงเวลา (วัน/สัปดาห์/เดือน) ----------
/** วันที่ทั้งหมดในช่วง [start, end] (YYYY-MM-DD) */
function dateListInRange(start, end) {
  const out = [];
  const d = new Date(start + 'T00:00:00');
  const e = new Date(end + 'T00:00:00');
  for (let guard = 0; d <= e && guard < 800; guard++) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    );
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/**
 * เรียงแถวรายงานให้เหมือนหน้า "บันทึกเวลาทำงานของเจ้าหน้าที่"
 *   วันที่ใหม่ → เก่า · "ไม่ได้ลงชื่อปฏิบัติงาน" ขึ้นก่อนในแต่ละวัน
 *   · เวลาเข้าล่าสุดก่อน · แถวที่ไม่มีเวลาเข้า (ไปราชการ/ลา) ไปท้าย
 */
function sortReportRows(a, b) {
  const d1 = String(a.date || '');
  const d2 = String(b.date || '');
  if (d1 !== d2) return d2.localeCompare(d1);
  if (!!a.is_absent !== !!b.is_absent) return a.is_absent ? -1 : 1;
  const t1 = String(a.clock_in || '');
  const t2 = String(b.clock_in || '');
  if (!t1 && !t2) return 0;
  if (!t1) return 1;
  if (!t2) return -1;
  return t2.localeCompare(t1);
}

/**
 * เติมแถว "ไปราชการ" และ "ลา" ให้รายงาน (ช่วงวันที่)
 *
 * ผู้ใช้ขอ: รายงานการลงเวลาต้องดึงไปราชการ/ลามาแสดงด้วย
 *   และเรียงลำดับเหมือนหน้า "บันทึกเวลาทำงานของเจ้าหน้าที่"
 *
 * records = แถวจาก time_records (ต้องมี user_id และ date)
 * ข้ามคนที่มีบันทึกเวลาของวันนั้นอยู่แล้ว (กันแถวซ้ำ)
 */
async function addNonWorkingReportRows(records, start, end) {
  const dates = dateListInRange(start, end);
  if (!dates.length) return records;

  // ผู้ที่มีแถวแล้ว แยกตามวัน (สำหรับตัดสินผู้ขาดงานของแต่ละวัน)
  const haveByDate = new Map();
  const haveOf = (date) => {
    if (!haveByDate.has(date)) haveByDate.set(date, new Set());
    return haveByDate.get(date);
  };
  for (const r of records) haveOf(String(r.date)).add(Number(r.user_id));

  /*
   * อนุมัติลาย้อนหลัง (อนุมัติหลังวันที่ลาจริง) → ให้แถว "ลา" แทนบันทึกเวลาเดิม
   *   ตอนนั้นยังไม่อนุมัติ เจ้าหน้าที่จึงอาจลงเวลาไปแล้ว (หรือระบบปิดเวลาออกอัตโนมัติ 17:00)
   *   → เอาแถวบันทึกเวลาของวันนั้นออกก่อน แล้วค่อยให้ลูป "ลา" ใส่แถวให้
   */
  const lateMap = await lateLeaveDates(start, end);
  if (lateMap.size) {
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i];
      const uid = Number(r.user_id);
      const d = String(r.date || '');
      const set = lateMap.get(uid);
      if (!set || !set.has(d)) continue;
      records.splice(i, 1);
      if (haveByDate.has(d)) haveByDate.get(d).delete(uid);
    }
  }

  const pushRow = (row) => {
    const set = haveOf(String(row.date));
    if (set.has(Number(row.user_id))) return;
    set.add(Number(row.user_id));
    records.push(row);
  };
  const baseRow = (u, date, site, flag) => ({
    id: null,
    user_id: Number(u.id ?? u.user_id),
    date,
    clock_in: null,
    clock_out: null,
    title: u.title,
    full_name: u.full_name,
    first_name: u.first_name,
    last_name: u.last_name,
    username: u.username,
    position: u.position,
    workplace: u.workplace,
    work_site: site,
    [flag]: 1,
  });

  /*
   * ลำดับความสำคัญเมื่อคนเดียวกันมีหลายสถานะในวันเดียว: ลงเวลา > ลา > ไปราชการ
   *   (ผู้ใช้สั่ง 3 พ.ย. 2569) → ใส่ "ลา" ก่อน "ไปราชการ"
   *   pushRow() จะข้ามคนที่มีแถวของวันนั้นแล้ว
   */

  // ---- ลา (เฉพาะเจ้าหน้าที่ สพป. และอนุมัติแล้ว) ----
  const leaves = await db.prepare(`SELECT l.user_id, l.leave_type, l.date_from, l.date_to,
      u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace
    FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE l.status = 'approved' AND l.date_from <= ? AND l.date_to >= ?
      AND u.status = 'active' AND COALESCE(u.user_group, 'office') = 'office'`)
    .all(end, start);

  for (const l of leaves) {
    const from = String(l.date_from || '').slice(0, 10);
    const to = String(l.date_to || l.date_from || '').slice(0, 10);
    const site = String(l.leave_type || 'ลา');
    for (const date of dates) {
      if (date < from || date > to) continue;
      pushRow(baseRow({ ...l, id: l.user_id }, date, site, 'is_leave'));
    }
  }

  // ---- ไปราชการ (ผู้ยื่นคำขอ + คณะ) ----
  const travels = await db.prepare(`SELECT t.id, t.user_id, t.form_data, t.date_from, t.date_to,
      u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace
    FROM travel_requests t JOIN users u ON u.id = t.user_id
    WHERE t.status = 'approved' AND t.date_from <= ? AND t.date_to >= ? AND u.status = 'active'`)
    .all(end, start);

  if (travels.length) {
    const parsed = travels.map((t) => {
      let fd = {};
      try { fd = typeof t.form_data === 'string' ? JSON.parse(t.form_data || '{}') : (t.form_data || {}); } catch (e) { fd = {}; }
      const idList = Array.isArray(fd.companion_ids) ? fd.companion_ids.map(Number).filter((n) => n > 0) : [];
      const nameList = Array.isArray(fd.companion_names)
        ? fd.companion_names.map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
        : [];
      // วันที่ติ๊กในปฏิทิน (อาจไม่ต่อเนื่อง) — มีแล้วใช้แทนช่วงวันที่
      const dateList = Array.isArray(fd.dates)
        ? fd.dates.map((x) => String(x || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
        : [];
      return { idList, nameList, dateList };
    });

    // ข้อมูลคณะ (โหลดครั้งเดียว)
    const compIds = new Set();
    for (const p of parsed) for (const id of p.idList) compIds.add(id);
    const compById = new Map();
    if (compIds.size) {
      const cu = await db.prepare(`SELECT id, title, full_name, first_name, last_name, username, position, workplace
        FROM users WHERE id IN (${[...compIds].map(() => '?').join(',')})`).all(...compIds);
      for (const u of cu) compById.set(Number(u.id), u);
    }
    const nameSet = new Set();
    for (const p of parsed) for (const n of p.nameList) nameSet.add(n);
    if (nameSet.size) {
      const allUsers = await db.prepare(`SELECT id, title, first_name, last_name, full_name, username, position, workplace
        FROM users WHERE status = 'active'`).all();
      const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      for (const u of allUsers) {
        const built = norm(`${u.title || ''}${u.first_name || ''}  ${u.last_name || ''}`);
        if (nameSet.has(built) || nameSet.has(norm(u.full_name))) compById.set(Number(u.id), u);
      }
    }

    const travelDates = (t, picked) => {
      const from = String(t.date_from || '').slice(0, 10);
      const to = String(t.date_to || t.date_from || '').slice(0, 10);
      let list = dates.filter((d) => d >= from && d <= to);
      // มีวันที่ติ๊กไว้ → แสดงเฉพาะวันเหล่านั้น (ข้ามวันคั่นกลางที่ไม่ได้รับเลือก)
      if (Array.isArray(picked) && picked.length) {
        const set = new Set(picked);
        list = list.filter((d) => set.has(d));
      }
      return list;
    };

    for (let i = 0; i < travels.length; i++) {
      const t = travels[i];
      const days = travelDates(t, parsed[i].dateList);
      if (!days.length) continue;
      for (const date of days) {
        pushRow(baseRow({ ...t, id: t.user_id }, date, 'ไปราชการ', 'is_travel'));
        for (const cid of parsed[i].idList) {
          const cu = compById.get(cid);
          if (cu) pushRow(baseRow(cu, date, 'ไปราชการ', 'is_travel'));
        }
      }
    }
  }

  // ---- "ไม่ได้ลงชื่อปฏิบัติงาน" (วันที่จบแล้ว: อดีต หรือวันนี้หลัง 17:01) ----
  for (const date of dates) {
    if (!isDayOver(date)) continue;
    const absent = await absentStaffOn(date, haveOf(date));
    for (const row of absent) records.push(row);
  }

  return records;
}

/** แถวรายงานทั้งหมด (บันทึกเวลา + ไปราชการ + ลา) เรียงเหมือนหน้ารายการ */
async function buildReportRows(range) {
  const rows = await db.prepare(`SELECT t.id, t.user_id, t.date, t.clock_in, t.clock_out, t.clock_in_src,
      t.work_site, t.note, t.ot_in, t.ot_out,
      u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace
    FROM time_records t LEFT JOIN users u ON u.id = t.user_id
    WHERE t.date BETWEEN ? AND ?`).all(range.start, range.end);
  // เจ้าหน้าที่ถูกลบออกจากระบบแล้ว → รายงานย้อนหลังยังแสดงชื่อ/ตำแหน่งจาก snapshot
  rows.forEach((r) => userSnapshot.applyRequesterSnapshot(r));
  const all = await addNonWorkingReportRows(rows.map(withWorkSite), range.start, range.end);
  all.sort(sortReportRows);
  return all;
}

/** คำนวณช่วงวันที่จาก period + วันที่อ้างอิง (YYYY-MM-DD หรือ YYYY-MM) */
function reportRange(period, ref) {
  const simIso = simdate.todayISO(); // YYYY-MM-DD (วันจำลองเมื่อเปิดโหมดจำลอง)
  const today = simIso;
  let y = Number(simIso.slice(0, 4)), mo = Number(simIso.slice(5, 7)), d = Number(simIso.slice(8, 10));
  if (ref && /^\d{4}-\d{2}-\d{2}$/.test(ref)) {
    y = Number(ref.slice(0, 4)); mo = Number(ref.slice(5, 7)); d = Number(ref.slice(8, 10));
  } else if (ref && /^\d{4}-\d{2}$/.test(ref)) {
    y = Number(ref.slice(0, 4)); mo = Number(ref.slice(5, 7)); d = 1;
  } else if (ref && /^\d{4}$/.test(ref)) {
    y = Number(ref.slice(0, 4)); mo = 1; d = 1;
  } else if (ref) {
    return null;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (yy, mm, dd) => `${yy}-${pad(mm)}-${pad(dd)}`;
  const dayOfWeek = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay(); // 0=อาทิตย์
  // แสดงวันที่แบบไทย (พ.ศ.) เช่น 14/08/2569
  const beDate = (yy, mm, dd) => `${pad(dd)}/${pad(mm)}/${yy + 543}`;
  const monthsThai = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

  if (period === 'day') {
    return { start: iso(y, mo, d), end: iso(y, mo, d), label: `${parseInt(d, 10)} ${monthsThai[mo - 1]} ${y + 543}` };
  }
  if (period === 'week') {
    const dow = (dayOfWeek(y, mo, d) + 6) % 7; // จันทร์ = 0
    const sDate = new Date(Date.UTC(y, mo - 1, d - dow));
    const sY = sDate.getUTCFullYear(), sM = sDate.getUTCMonth() + 1, sD = sDate.getUTCDate();
    const eDate = new Date(Date.UTC(sY, sM - 1, sD + 6));
    const eY = eDate.getUTCFullYear(), eM = eDate.getUTCMonth() + 1, eD = eDate.getUTCDate();
    return { start: iso(sY, sM, sD), end: iso(eY, eM, eD), label: `${beDate(sY, sM, sD)} ถึง ${beDate(eY, eM, eD)}` };
  }
  if (period === 'month') {
    const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return { start: iso(y, mo, 1), end: iso(y, mo, lastDay), label: `${monthsThai[mo - 1]} ${y + 543}` };
  }
  if (period === 'year') {
    return { start: iso(y, 1, 1), end: iso(y, 12, 31), label: `ปี พ.ศ. ${y + 543} (1 มกราคม - 31 ธันวาคม ${y + 543})` };
  }
  return null;
}

// ข้อมูลรายงาน — admin หรือผู้ได้รับสิทธิ์
/**
 * อ่านรายการ user_id ที่ส่งมาเป็น "1,2,3" (ตัวกรอง "ชื่อบุคลากร")
 *   ผู้ใช้สั่ง 20 พ.ย. 2569: รายงานการลงเวลาทำงานมีตัวกรองชื่อบุคลากร (เฉพาะ สพป.)
 */
function parseUserIdsParam(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => Number(String(s).trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

router.get('/time/report', auth.requireAuth, async (req, res) => {
  if (!await isTimeEditor(req.user)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูรายงานในหน้านี้' });
  const period = ['day', 'week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'day';
  const range = reportRange(period, req.query.date);
  if (!range) return res.status(400).json({ error: 'วันที่ไม่ถูกต้อง' });
  // รวมบันทึกเวลา + ไปราชการ + ลา (เรียงเหมือนหน้า "บันทึกเวลาทำงานของเจ้าหน้าที่")
  let records = await buildReportRows(range);
  const userIds = parseUserIdsParam(req.query.user_ids);
  if (userIds.length) records = records.filter((r) => userIds.includes(Number(r.user_id)));
  res.json({ period, range, records, user_ids: userIds });
});

// ดาวน์โหลดรายงาน .xlsx — admin หรือผู้ได้รับสิทธิ์
router.get('/time/report.xlsx', auth.requireAuth, async (req, res) => {
  if (!await isTimeEditor(req.user)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดาวน์โหลดรายงานในหน้านี้' });
  const period = ['day', 'week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'day';
  const range = reportRange(period, req.query.date);
  if (!range) return res.status(400).json({ error: 'วันที่ไม่ถูกต้อง' });
  // แถวเดียวกับหน้าเว็บ (รวมไปราชการ/ลา และเรียงลำดับเดียวกัน)
  let rows = await buildReportRows(range);
  const userIds = parseUserIdsParam(req.query.user_ids);
  if (userIds.length) rows = rows.filter((r) => userIds.includes(Number(r.user_id)));

  const XLSX = require('xlsx');
  const head = [['รายงานการลงเวลาทำงาน', '', '', '', '', '', '', ''],
    ['สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2', '', '', '', '', '', '', ''],
    [`ช่วงเวลา: ${range.label}`, '', '', '', '', '', '', ''],
    []];
  // คอลัมน์ "ล่วงเวลา" (ผู้ใช้สั่ง 1 ธ.ค. 2569) — แสดงช่วงเวลาเข้า-ออกล่วงหน้า
  const otTextOf = (r) => {
    if (!r.ot_in && !r.ot_out) return '-';
    return `${r.ot_in || '-'} - ${r.ot_out || '-'}`;
  };
  const body = rows.map((r) => [
    r.date,
    r.full_name,
    r.position || '',
    r.workplace || '',
    r.work_site || siteNameFromSrc(r.clock_in_src) || '-',
    r.clock_in || '-',
    r.clock_out || '-',
    otTextOf(r),
  ]);
  const aoa = head.concat([['วันที่', 'ชื่อ-นามสกุล', 'ตำแหน่ง', 'กลุ่มงาน', 'สถานที่ทำงาน', 'เวลาเข้า', 'เวลาออก', 'ล่วงเวลา']], body);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 12 }, { wch: 26 }, { wch: 30 }, { wch: 28 }, { wch: 26 }, { wch: 10 }, { wch: 10 }, { wch: 18 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'รายงานการลงเวลา');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="report-time-${range.start}-to-${range.end}.xlsx"`);
  res.send(buf);
});

// ---------- เมนู 4: จองยานพาหนะ ----------
router.get('/vehicles', async (req, res) => {
  res.json({ vehicles: await db.prepare('SELECT * FROM vehicles ORDER BY id').all() });
});

/** รายชื่อบุคลากรที่ใช้งานอยู่ (สำหรับเลือกพนักงานขับรถ ฯลฯ) */
router.get('/users/active', auth.requireAuth, async (req, res) => {
  // ⚠️ เดิม ORDER BY full_name (A-Z ไทย) และ SELECT ไม่มีคอลัมน์ที่ sortStaff ต้องใช้
  //    → เพิ่ม position/workplace/staff_no/user_group/school_code/current_school
  const rows = await db.prepare(`SELECT id, title, first_name, last_name, full_name, position,
             workplace, staff_no, user_group, school_code, current_school
     FROM users WHERE status = 'active'`).all();
  // คนละฝั่งเรียงคนละกฎ: ฝั่งสถานศึกษาเรียงตามรหัสสถานศึกษา
  const office = staffSort.sortStaff(rows.filter((r) => r.user_group !== 'school'), 'office');
  const school = staffSort.sortStaff(rows.filter((r) => r.user_group === 'school'), 'school');
  res.json({ users: office.concat(school) });
});

router.post('/vehicles', auth.requireAdmin, uploadVehicles.single('photo'), uploadErrorHandler, async (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'กรุณากรอกชื่อยานพาหนะ' });
  const photo = req.file ? 'vehicles/' + req.file.filename : null;
  const info = await db.prepare('INSERT INTO vehicles (name, plate, type, capacity, status, notes, photo) VALUES (?,?,?,?,?,?,?)')
    .run(String(b.name).trim(), (b.plate || '').trim(), (b.type || '').trim(),
      Number(b.capacity) || 0, b.status || 'available', (b.notes || '').trim(), photo);
  res.json({ ok: true, id: info.lastInsertRowid, message: 'เพิ่มยานพาหนะเรียบร้อย' });
});

router.put('/vehicles/:id', auth.requireAdmin, uploadVehicles.single('photo'), uploadErrorHandler, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบยานพาหนะ' });
  const b = req.body || {};
  // รูปใหม่: ไฟล์ที่อัปโหลด / ส่งค่า '' เพื่อลบรูปเดิม / ไม่ส่ง = คงรูปเดิม
  let newPhoto = cur.photo;
  const clearPhoto = b.photo !== undefined && String(b.photo) === '';
  if (clearPhoto) newPhoto = null;
  if (req.file) newPhoto = 'vehicles/' + req.file.filename;
  await db.prepare('UPDATE vehicles SET name=?, plate=?, type=?, capacity=?, status=?, notes=?, photo=? WHERE id=?')
    .run(String(b.name || '').trim(), (b.plate || '').trim(), (b.type || '').trim(),
      Number(b.capacity) || 0, b.status || 'available', (b.notes || '').trim(), newPhoto, id);
  // ลบไฟล์เดิม "หลัง" อัปเดตฐานข้อมูลสำเร็จแล้วเท่านั้น
  // (เดิมลบก่อนอัปเดต → ถ้า UPDATE ล้มเหลว ไฟล์หายแต่ฐานยังชี้ไฟล์เดิม)
  // และต้องลบเมื่อผู้ใช้สั่งลบรูปด้วย ไม่ใช่เฉพาะตอนอัปโหลดรูปใหม่
  if ((req.file || clearPhoto) && cur.photo) deleteUploadedFile(cur.photo);
  res.json({ ok: true, message: 'แก้ไขยานพาหนะเรียบร้อย' });
});

router.delete('/vehicles/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const cur = await db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
  if (cur && cur.photo) deleteUploadedFile(cur.photo);
  // ลบการจองทั้งหมดที่ผูกกับรถคันนี้ + ข้อความแจ้งเตือนของการจองนั้น (ไม่ทิ้งค่าค้างใน DB)
  await cleanup.purgeVehicleBookings(id);
  await db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบยานพาหนะเรียบร้อย' });
});

// ---------- การมอบหมายผู้อนุมัติยานพาหนะ (admin ตั้งค่า) ----------
router.get('/vehicle/approvers', auth.requireAdmin, async (req, res) => {
  const approvers = await approvals.getSystemApprovers('vehicle');
  // ⚠️ เดิม ORDER BY full_name (A-Z ไทย) ไม่ตรงกับหน้าเจ้าหน้าที่
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name,
             position, workplace, staff_no, user_group, school_code, current_school, role
     FROM users WHERE status = 'active'`).all();
  // endpoint นี้ไม่ได้กรอง user_group → ต้องแยกสองฝั่งเรียงคนละกฎ (ฝั่ง สพป. ก่อน)
  const staff = staffSort.sortStaff(rows.filter((r) => r.user_group !== 'school'), 'office')
    .concat(staffSort.sortStaff(rows.filter((r) => r.user_group === 'school'), 'school'));
  res.json({ approvers, staff });
});

router.put('/vehicle/approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const toIds = (v) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
  let level1 = toIds(b.level1), level2 = toIds(b.level2);
  const all = [...new Set([...level1, ...level2])];
  if (all.length) {
    const rows = await db.prepare(`SELECT id FROM users WHERE id IN (${all.map(() => '?').join(',')}) AND status = 'active'`).all(...all);
    const valid = new Set(rows.map((r) => r.id));
    level1 = level1.filter((n) => valid.has(n));
    level2 = level2.filter((n) => valid.has(n));
  }
  const approvers = { 1: level1, 2: level2 };
  // ห้องประชุม + ยานพาหนะใช้รายการผู้อนุมัติชุดเดียวกัน
  await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'approvers_booking'").run(JSON.stringify(approvers));
  res.json({ ok: true, message: 'บันทึกผู้อนุมัติการจอง (ห้องประชุม + ยานพาหนะ) เรียบร้อย' });
});

// ขั้นที่ผู้ใช้ปัจจุบันได้รับมอบหมายให้อนุมัติยานพาหนะ
router.get('/vehicle/approvers/me', auth.requireAuth, async (req, res) => {
  const levels = await approvals.getUserSystemLevels(req.user, 'vehicle');
  res.json({ levels, can_approve: levels.length > 0 });
});

/**
 * ตัวกรอง "ปี พ.ศ." สำหรับรายการจองห้องประชุมและยานพาหนะ
 *
 * ครอบ applyYearFilter() จาก lib/year-filter.js ไว้ในไฟล์นี้
 * เพื่อให้อ่านต่อเนื่องกับ SQL ที่อยู่ข้าง ๆ
 *
 * ประวัติ: เดิมใช้ booking_no LIKE '%/<ปี>' ซึ่งพังกับรายการที่ไม่มีเลขเอกสาร
 * → เลือกปีปัจจุบันแล้วเห็น 0 รายการ ทั้งที่มีข้อมูลอยู่จริง
 */
router.get('/vehicle-bookings', auth.requireAuth, async (req, res) => {
  // ทุก user (ที่ล็อกอิน) เห็นรายการจองทั้งหมด — ลบ/ยกเลิกได้เฉพาะของตัวเอง (ตรวจใน DELETE)
  const { status, vehicle_id, mine, year } = req.query;
  let sql = `SELECT v.*, u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace, u.signature AS user_signature, vh.name AS vehicle_name, vh.plate
             FROM vehicle_bookings v LEFT JOIN users u ON u.id = v.user_id
             LEFT JOIN vehicles vh ON vh.id = v.vehicle_id WHERE 1=1`;
  const args = [];
  if (mine === '1') { sql += ' AND v.user_id = ?'; args.push(req.user.id); }
  if (status) { sql += ' AND v.status = ?'; args.push(status); }
  if (vehicle_id) { sql += ' AND v.vehicle_id = ?'; args.push(Number(vehicle_id)); }
  sql = applyYearFilter(sql, args, 'v.date', year);
  sql += ' ORDER BY v.created_at DESC, v.id DESC';
  const rows = await db.prepare(sql).all(...args);
  const required = await approvals.getRequiredLevels('vehicle');
  res.json({ bookings: rows.map((r) => {
    userSnapshot.applyRequesterSnapshot(r);
    return { ...r, required_levels: required, approvals: approvals.parseApprovals(r.approval_data) };
  }) });
});

// ตรวจสอบว่ายานพาหนะถูกจองซ้อนทับกับรายการอื่นหรือไม่ (คันเดียวกัน + ช่วงวันที่/เวลาซ้อนทับ)
async function findVehicleClash(vehicleId, dateFrom, dateTo, startTime, endTime, excludeId) {
  if (!vehicleId) return null; // มอบเจ้าหน้าที่จัดให้ → ยังไม่เช็คคันรถ
  const s = (startTime || '').slice(0, 5), e = (endTime || '').slice(0, 5);
  const rows = await db.prepare(`SELECT v.id, v.start_time, v.end_time, v.purpose, v.date, v.date_to, v.requester_snapshot, u.full_name
    FROM vehicle_bookings v LEFT JOIN users u ON u.id = v.user_id
    WHERE v.vehicle_id = ? AND v.status IN ('pending','approved') AND v.id != ?
      AND COALESCE(v.date_to, v.date) >= ? AND v.date <= ?`)
    .all(Number(vehicleId), Number(excludeId) || 0, dateFrom, dateTo || dateFrom);
  // ผู้จองถูกลบออกจากระบบแล้ว → ยังต้องกันการจองซ้ำ โดยใช้ชื่อจาก snapshot
  rows.forEach((r) => userSnapshot.applyRequesterSnapshot(r));
  return rows.find((c) => timeOverlap(s, e, c.start_time, c.end_time)) || null;
}

/**
 * ตรวจว่า "พนักงานขับรถ" ชื่อนี้มีรายการจองอื่นที่ทับช่วงวันที่/เวลาหรือไม่ (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   เงื่อนไขครบ 3 อย่าง: ชื่อตรงกับคอลัมน์ driver_name + วันที่ทับ + เวลาทับ
 *   (นับเฉพาะรายการที่ยังมีผล: pending / approved — ไม่รวมที่ถูกปฏิเสธ/ยกเลิก)
 * @param {string} driverName  ชื่อพนักงานขับรถ ( trim แล้วเทียบตรง ๆ )
 * @param {string} dateFrom    วันที่เริ่ม (YYYY-MM-DD)
 * @param {string} dateTo      วันที่สิ้นสุด (ว่าง = วันเดียวกับ dateFrom)
 */
async function findDriverClash(driverName, dateFrom, dateTo, startTime, endTime, excludeId) {
  const name = String(driverName || '').trim();
  if (!name || !dateFrom) return null;
  const s = (startTime || '').slice(0, 5), e = (endTime || '').slice(0, 5);
  const to = (dateTo && String(dateTo) >= String(dateFrom)) ? dateTo : dateFrom;
  const rows = await db.prepare(`SELECT v.id, v.start_time, v.end_time, v.purpose, v.date, v.date_to, v.vehicle_id, v.requester_snapshot, u.full_name
    FROM vehicle_bookings v LEFT JOIN users u ON u.id = v.user_id
    WHERE TRIM(COALESCE(v.driver_name, '')) = ? AND v.status IN ('pending','approved') AND v.id != ?
      AND COALESCE(NULLIF(v.date_to, ''), v.date) >= ? AND v.date <= ?
    ORDER BY v.date, v.start_time`).all(name, Number(excludeId) || 0, dateFrom, to);
  // ผู้จองถูกลบออกจากระบบแล้ว → ยังแสดงชื่อผู้จองจาก snapshot ได้
  rows.forEach((r) => userSnapshot.applyRequesterSnapshot(r));
  return rows.find((c) => timeOverlap(s, e, c.start_time, c.end_time)) || null;
}

// ตรวจสอบว่าช่วงวันที่/เวลาที่เลือกซ้อนทับกับการจองยานพาหนะที่มีอยู่หรือไม่ (ชื่อคนจอง + วัตถุประสงค์)
//   + ตรวจพนักงานขับรถซ้ำ (driver_name + วันที่ + เวลา) → คืน driverConflict (ผู้ใช้สั่ง 17 ธ.ค. 2569)
router.get('/vehicle-bookings/conflicts', auth.requireAuth, async (req, res) => {
  const { vehicle_id, date, date_to, start_time, end_time, exclude, driver_name } = req.query;
  const driverName = String(driver_name || '').trim();
  if ((!vehicle_id && !driverName) || !date) return res.json({ conflicts: [], driverConflict: null });
  const excludeId = Number(exclude) || 0;
  const hit = vehicle_id ? await findVehicleClash(Number(vehicle_id), date, date_to, start_time, end_time, excludeId) : null;
  const dHit = driverName ? await findDriverClash(driverName, date, date_to, start_time, end_time, excludeId) : null;
  res.json({ conflicts: hit ? [hit] : [], driverConflict: dHit || null });
});

router.post('/vehicle-bookings', auth.requireAuth, async (req, res) => {
  const b = req.body || {};
  if (!b.date) return res.status(400).json({ error: 'กรุณาเลือกวันที่' });
  if (!b.purpose || !String(b.purpose).trim()) return res.status(400).json({ error: 'กรุณากรอกวัตถุประสงค์' });
  // vehicle_id ว่าง/0 = มอบเจ้าหน้าที่จัดให้ (ไม่มีรถเฉพาะ)
  const vehicleId = b.vehicle_id ? Number(b.vehicle_id) : 0;
  // กันการจองซ้ำ: คันเดียวกัน + ช่วงวันที่/เวลาซ้อนทับ
  const clash = await findVehicleClash(vehicleId, b.date, b.date_to, b.start_time, b.end_time, 0);
  if (clash) {
    return res.status(409).json({ error: `ยานพาหนะคันนี้ถูกจองไว้แล้วในช่วงเวลานี้ (${clash.full_name} • ${clash.purpose})` });
  }
  /*
   * กันพนักงานขับรถซ้ำ (ผู้ใช้สั่ง 17 ธ.ค. 2569): ติ๊ก "ขออนุญาตเป็นผู้ขับรถ..." แล้วเลือกพนักงานขับรถ
   * → ชื่อต้องไม่ไปตรงกับพนักงานขับรถของรายการอื่นที่วัน/เวลาทับกัน (pending/approved)
   */
  const driverNameVal = b.self_drive ? String(b.driver_name || '').trim() : '';
  if (driverNameVal) {
    const dClash = await findDriverClash(driverNameVal, b.date, b.date_to, b.start_time, b.end_time, 0);
    if (dClash) {
      return res.status(409).json({ error: `พนักงานขับรถคนนี้มีรายการซ้ำ (${dClash.full_name} • ${dClash.purpose})` });
    }
  }
  const totalDays = calcTripDays(b.date, b.date_to);
  const bookingNo = await nextDocNo('vehicle_bookings', 'booking_no');
  const info = await db.prepare(`INSERT INTO vehicle_bookings
    (booking_no, vehicle_id, user_id, date, start_time, date_to, end_time, total_days, purpose, destination,
     passenger_count, controller, fuel_choice, fuel_project, fuel_activity, fuel_amount, self_drive, driver_name,
     requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(bookingNo, vehicleId, req.user.id, b.date, (b.start_time || '').trim(), b.date_to || null,
      (b.end_time || '').trim(), totalDays, String(b.purpose).trim(), (b.destination || '').trim(),
      Number(b.passenger_count) || 0, (b.controller || '').trim(), (b.fuel_choice || '').trim(),
      (b.fuel_project || '').trim(), (b.fuel_activity || '').trim(), Number(b.fuel_amount) || 0,
      b.self_drive ? 1 : 0,
      // ผู้ขอเลือกพนักงานขับรถไว้ → ผู้อนุมัติขั้นต้นเห็นในช่อง "เลือกพนักงานขับรถ"
      b.self_drive ? String(b.driver_name || '').trim() || null : null,
      JSON.stringify(userSnapshot.snapshotUser(req.user)));
  // แจ้งเตือน Telegram ไปยังผู้อนุมัติขั้นต้นว่ามีคำขอใช้ยานพาหนะใหม่
  await telegram.notifyVehicleSubmitted(Number(info.lastInsertRowid));
  res.json({ ok: true, id: info.lastInsertRowid, message: 'ส่งคำขอยืมยานพาหนะเรียบร้อย รอผู้ดูแลระบบอนุมัติ' });
});

/** คำนวณจำนวนวันเดินทาง (รวมวันแรกและวันสุดท้าย) จากวันที่เริ่ม-สิ้นสุด */
function calcTripDays(from, to) {
  if (!from) return 1;
  if (!to || to === from) return 1;
  const a = new Date(from + 'T00:00:00');
  const b = new Date(to + 'T00:00:00');
  if (isNaN(a.getTime()) || isNaN(b.getTime()) || b < a) return 1;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

function timeOverlap(aStart, aEnd, bStart, bEnd) {
  const s1 = aStart || '00:00', e1 = aEnd || '23:59';
  const s2 = bStart || '00:00', e2 = bEnd || '23:59';
  return s1 < e2 && s2 < e1;
}

router.put('/vehicle-bookings/:id/approve', auth.requireAuth, async (req, res) => {
  const { note, driver_name, vehicle_id } = req.body || {};
  const bookingId = Number(req.params.id);
  /*
   * ตรวจก่อนแก้ไขอะไรทั้งสิ้น (กันบันทึกรถแล้วแต่พนักงานขับรถซ้ำ → ข้อมูลไม่สมบูรณ์)
   *   1) ผู้อนุมัติขั้นต้นเลือกยานพาหนะให้ผู้ขอ (ผู้ขอเลือกมอบเจ้าหน้าที่จัดให้) → ต้องไม่ทับรายการอื่น
   *   2) พนักงานขับรถที่เลือกต้องไม่มีรายการซ้ำ (ชื่อ + วันที่ + เวลา) — ผู้ใช้สั่ง 17 ธ.ค. 2569
   */
  const booking = await db.prepare('SELECT date, date_to, start_time, end_time FROM vehicle_bookings WHERE id = ?').get(bookingId);
  const assignVehicleId = vehicle_id !== undefined && Number(vehicle_id) > 0 ? Number(vehicle_id) : 0;
  if (assignVehicleId && booking) {
    const clash = await findVehicleClash(assignVehicleId, booking.date, booking.date_to, booking.start_time, booking.end_time, bookingId);
    if (clash) {
      return res.status(409).json({ error: `ไม่สามารถจัดยานพาหนะคันนี้ได้ — ถูกจองไว้แล้วในช่วงเวลาที่ขอ (${clash.full_name} • ${clash.purpose})` });
    }
  }
  const assignDriverName = String(driver_name || '').trim();
  if (assignDriverName && booking) {
    const dClash = await findDriverClash(assignDriverName, booking.date, booking.date_to, booking.start_time, booking.end_time, bookingId);
    if (dClash) {
      return res.status(409).json({ error: `พนักงานขับรถคนนี้มีรายการซ้ำ (${dClash.full_name} • ${dClash.purpose})` });
    }
  }
  if (assignVehicleId) {
    await db.prepare('UPDATE vehicle_bookings SET vehicle_id = ? WHERE id = ?').run(assignVehicleId, bookingId);
  }
  // บันทึกพนักงานขับรถที่ผู้อนุมัติขั้นต้นเลือก (ถ้ามี)
  if (assignDriverName) {
    await db.prepare('UPDATE vehicle_bookings SET driver_name = ? WHERE id = ?').run(assignDriverName, bookingId);
  }
  const result = await approvals.approveRequest({
    table: 'vehicle_bookings', system: 'vehicle', id: Number(req.params.id), user: req.user, note,
    canApproveFn: (u, level) => approvals.canApproveSystem(u, 'vehicle', level),
    levelLabelFn: (level) => (level <= 1 ? 'ขั้นต้น' : 'ขั้นสุดท้าย'),
    onFinal: async (row) => {
      // ไม่ระบุรถ (มอบเจ้าหน้าที่จัดให้) → ไม่ตรวจการซ้อนทับของรถ
      if (!row.vehicle_id) return null;
      const clash = await db.prepare(`SELECT * FROM vehicle_bookings
        WHERE vehicle_id = ? AND date = ? AND status = 'approved' AND id != ?`).all(row.vehicle_id, row.date, row.id);
      for (const c of clash) {
        if (timeOverlap(row.start_time, row.end_time, c.start_time, c.end_time)) {
          // loop-exit: เจอรายการที่ชนครั้งแรกก็พอ — คืน error ออกจาก onFinal ให้ approveRequest จัดการ
          return { error: `ช่วงเวลาซ้อนทับกับการจองที่อนุมัติแล้ว (${c.purpose})`, code: 409 }; // loop-exit
        }
      }
      return null;
    },
  });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  if (result.approved) {
    // อนุมัติครบขั้นแล้ว → แจ้งเตือน Telegram (ข้อความสีเขียว 🟢) ไปยังผู้จอง
    await telegram.notifyRequest({ system: 'vehicle', id: Number(req.params.id), approved: true, deciderName: req.user.full_name, note });
  } else {
    // ผ่านขั้นต้น → แจ้งผู้อนุมัติขั้นถัดไป + พนักงานขับรถที่ถูกเลือก
    await telegram.notifyVehicleNextLevel(Number(req.params.id), req.user.full_name);
    await telegram.notifyVehicleDriver(Number(req.params.id), req.user.full_name);
  }
  /*
   * เติมยานพาหนะ + พนักงานขับรถ + ชื่อ/ทะเบียน เข้าไปใน row ที่คืนกลับ
   *
   * ⚠️ จำเป็นมาก: ขั้นตอนก่อนหน้านี้แก้ vehicle_id / driver_name ในฐานไปแล้ว
   *   แต่ไม่ได้คืนค่ากลับ → ถ้าหน้าเว็บอัปเดตเฉพาะแถว (ไม่โหลดใหม่)
   *   คอลัมน์ "ยานพาหนะ" และ "พนักงานขับรถ" จะยังโชว์ค่าเก่า
   *   คือผู้อนุมัติเพิ่งจัดรถให้แล้ว แต่หน้าจอยังขึ้นว่า "มอบเจ้าหน้าที่จัดให้"
   */
  const fresh = await db.prepare(`SELECT vehicle_id, driver_name FROM vehicle_bookings WHERE id = ?`).get(bookingId);
  const vh = fresh && fresh.vehicle_id
    ? await db.prepare('SELECT name, plate FROM vehicles WHERE id = ?').get(fresh.vehicle_id)
    : null;
  res.json(Object.assign({}, result, {
    row: Object.assign({}, result.row, {
      vehicle_id: fresh ? fresh.vehicle_id : null,
      driver_name: (fresh && fresh.driver_name) || '',
      vehicle_name: vh ? vh.name : null,
      plate: vh ? vh.plate : null,
    }),
  }));
});

router.put('/vehicle-bookings/:id/reject', auth.requireAuth, async (req, res) => {
  const { note } = req.body || {};
  const result = await approvals.rejectRequest({
    table: 'vehicle_bookings', id: Number(req.params.id), user: req.user, note,
    // ⚠️ ต้องเป็น async และ await ข้างใน
    //    เดิมเป็น (u) => ...getUserSystemLevels(...).length > 0
    //    → getUserSystemLevels เป็น async → .length = undefined → undefined > 0 = false
    //    → ปฏิเสธการจองยานพาหนะไม่ได้เลย แม้แต่ admin
    allowFn: async (u) => (await approvals.getUserSystemLevels(u, 'vehicle')).length > 0,
  });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ไม่อนุมัติ → แจ้งเตือนทันที (ข้อความสีแดง 🔴) ไปยังผู้จอง
  await telegram.notifyRequest({ system: 'vehicle', id: Number(req.params.id), approved: false, deciderName: req.user.full_name, note });
  res.json(result);
});

// ยกเลิกรายการจองยานพาหนะ — เจ้าของรายการ (ยังรออนุมัติ) / ผู้อนุมัติขั้นต้น / admin ยกเลิกได้
// เมื่อยกเลิก ระบบจะส่งข้อความในระบบ + Telegram แจ้งผู้จองและพนักงานขับรถ
router.delete('/vehicle-bookings/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM vehicle_bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
  const isOwner = Number(row.user_id) === req.user.id;
  const isApprover = req.user.role === 'admin' || (await approvals.getUserSystemLevels(req.user, 'vehicle')).includes(1);
  if (!isOwner && !isApprover) return res.status(403).json({ error: 'ไม่มีสิทธิ์ยกเลิกรายการนี้' });
  if (isOwner && !isApprover && row.status !== 'pending') {
    return res.status(403).json({ error: 'รายการนี้ผ่านการอนุมัติแล้ว — เฉพาะผู้อนุมัติขั้นต้นหรือผู้ดูแลระบบเท่านั้นที่ยกเลิกได้' });
  }
  // เตรียมข้อมูลสำหรับการแจ้งเตือนก่อนลบ (ชื่อรถ + ผู้จอง)
  const veh = row.vehicle_id ? await db.prepare('SELECT name AS vehicle_name, plate AS vehicle_plate FROM vehicles WHERE id = ?').get(row.vehicle_id) : null;
  const notifyRow = {
    ...row,
    vehicle_name: veh ? veh.vehicle_name : null,
    vehicle_plate: veh ? veh.vehicle_plate : null,
  };
  await db.prepare('DELETE FROM vehicle_bookings WHERE id = ?').run(id);
  // ผู้จองยกเลิกเอง → ไม่ต้องแจ้งตัวเองซ้ำ (admin/ขั้นต้นยกเลิก → แจ้งผู้จอง + พนักงานขับรถ)
  await telegram.notifyVehicleCancelled(notifyRow, req.user.full_name, { skipBooker: isOwner && !isApprover });
  res.json({ ok: true, message: 'ยกเลิกรายการจองยานพาหนะเรียบร้อย — แจ้งเตือนผู้จองและพนักงานขับรถแล้ว' });
});

/*
 * ขอยกเลิกการจองยานพาหนะ (ผู้ใช้สั่ง 11 ธ.ค. 2569)
 *
 *   · เจ้าของรายการกด "✕ ขอยกเลิก" → บันทึก `cancel_status = 'cancel_requested'`
 *     (ยังไม่ลบรายการ — ผู้จองอาจยกเลิกเองไม่ได้ถ้าอนุมัติแล้ว)
 *   · เจ้าหน้าที่ผู้ดูแลการจองยานพาหนะ (หรือ admin) กด "✓ อนุมัติยกเลิก"
 *     → ลบรายการทันที **ไม่ผ่านขั้นอนุมัติปกติ** แล้วแจ้ง Telegram
 *     ผู้จอง + พนักงานขับรถ ว่ารายการถูกยกเลิกแล้ว
 */
router.put('/vehicle-bookings/:id/cancel-request', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id, status, cancel_status FROM vehicle_bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
  const isOwner = Number(row.user_id) === Number(req.user.id);
  if (!isOwner && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'เฉพาะเจ้าของรายการหรือผู้ดูแลระบบเท่านั้นที่ขอยกเลิกได้' });
  }
  if (!['pending', 'approved'].includes(String(row.status || ''))) {
    return res.status(400).json({ error: 'ขอยกเลิกได้เฉพาะรายการที่รออนุมัติหรืออนุมัติแล้ว' });
  }
  if (String(row.cancel_status || '') === 'cancel_requested') {
    return res.status(400).json({ error: 'รายการนี้อยู่ระหว่างรอเจ้าหน้าที่ยืนยันการยกเลิก' });
  }
  await db.prepare("UPDATE vehicle_bookings SET cancel_status = 'cancel_requested' WHERE id = ?").run(id);
  res.json({
    ok: true,
    // row = สถานะจริงหลังบันทึก ให้หน้าเว็บอัปเดตเฉพาะแถวนี้
    row: { id, cancel_status: 'cancel_requested' },
    message: 'ส่งคำขอยกเลิกไปยังเจ้าหน้าที่เรียบร้อย',
  });
});

router.put('/vehicle-bookings/:id/cancel-confirm', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM vehicle_bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
  if (String(row.cancel_status || '') !== 'cancel_requested') {
    return res.status(400).json({ error: 'รายการนี้ไม่ได้อยู่ระหว่างขอยกเลิก' });
  }
  // "เจ้าหน้าที่" = ผู้ที่ถูกกำหนดเป็นผู้อนุมัติการจองยานพาหนะ (ขั้นใดขั้นหนึ่ง) หรือ admin
  //   ⚠️ ไม่ผ่าน approvals.approveRequest — เป็นการยืนยันยกเลิกครั้งเดียว ไม่ไล่ขั้น
  const isStaff = req.user.role === 'admin'
    || (await approvals.getUserSystemLevels(req.user, 'vehicle')).length > 0;
  if (!isStaff) {
    return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่ผู้ดูแลการจองยานพาหนะหรือผู้ดูแลระบบเท่านั้น' });
  }
  // เตรียมข้อมูลแจ้งเตือนก่อนลบ (ชื่อรถ + ผู้จอง)
  const veh = row.vehicle_id
    ? await db.prepare('SELECT name AS vehicle_name, plate AS vehicle_plate FROM vehicles WHERE id = ?').get(row.vehicle_id)
    : null;
  const notifyRow = {
    ...row,
    vehicle_name: veh ? veh.vehicle_name : null,
    vehicle_plate: veh ? veh.vehicle_plate : null,
  };
  await db.prepare('DELETE FROM vehicle_bookings WHERE id = ?').run(id);
  // แจ้งทั้งเจ้าของรายการและพนักงานขับรถ (เจ้าหน้าที่เป็นคนยืนยัน → ไม่ข้ามผู้จอง)
  await telegram.notifyVehicleCancelled(notifyRow, req.user.full_name);
  res.json({
    ok: true,
    deleted: true,
    message: 'อนุมัติยกเลิกแล้ว — ลบรายการและแจ้งเตือนผู้จองกับพนักงานขับรถแล้ว',
  });
});

// แก้ไขการจองยานพาหนะ (เฉพาะผู้อนุมัติขั้นต้น / admin — แก้ได้แม้อนุมัติแล้ว)
// แก้ไขได้: ยานพาหนะ, วันที่/เวลา, พนักงานขับรถ → ส่งข้อความในระบบ + Telegram แจ้งผู้จอง/พนักงานขับรถ
router.put('/vehicle-bookings/:id/edit', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM vehicle_bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการจอง' });

  /*
   * สิทธิ์แก้ไข (ผู้ใช้สั่ง 5 พ.ย. 2569)
   *   · admin / ผู้อนุมัติขั้นต้น → แก้ได้ทุกอย่าง (รวมจัดรถ/พนักงานขับ)
   *   · ผู้จอง (เจ้าของรายการ) → แก้ได้เฉพาะ "ข้อมูลคำขอ" ของตัวเอง
   *     (วัน/เวลา · สถานที่ · วัตถุประสงค์ · จำนวนผู้โดยสาร)
   *     ⚠️ ห้ามเปลี่ยน vehicle_id / driver_name จากฝั่งผู้จอง
   *        การจัดรถเป็นหน้าที่ของเจ้าหน้าที่/ผู้อนุมัติ
   */
  const isAdmin = req.user.role === 'admin';
  const isLevel1 = (await approvals.getUserSystemLevels(req.user, 'vehicle')).includes(1);
  const isOwner = Number(row.user_id) === Number(req.user.id);
  if (!isAdmin && !isLevel1 && !isOwner) {
    return res.status(403).json({ error: 'เฉพาะผู้จอง ผู้อนุมัติขั้นต้น หรือผู้ดูแลระบบเท่านั้นที่แก้ไขการจองได้' });
  }
  /*
   * ผู้จองแก้ได้เฉพาะตอนที่ยังไม่มีใครอนุมัติเลย (ผู้ใช้สั่ง 5 พ.ย. 2569)
   *   · อนุมัติขั้นต้นแล้ว (approval_level >= 1) → แก้ไม่ได้
   *   · อนุมัติครบทุกขั้น (approved) → แก้ไม่ได้
   */
  if (isOwner && !isAdmin && !isLevel1) {
    if (Number(row.approval_level) > 0) {
      return res.status(403).json({ error: 'รายการนี้ได้รับการอนุมัติขั้นต้นแล้ว แก้ไขไม่ได้' });
    }
    if (row.status !== 'pending') {
      return res.status(403).json({ error: 'รายการนี้ได้รับการอนุมัติแล้ว แก้ไขไม่ได้' });
    }
  }
  const ownerOnly = isOwner && !isAdmin && !isLevel1;

  const b = req.body || {};
  // ค่าที่แก้ไข (ถ้าไม่ส่ง = คงเดิม)
  const vehicleId = ownerOnly
    ? row.vehicle_id
    : (b.vehicle_id !== undefined && b.vehicle_id !== '' ? Number(b.vehicle_id) : row.vehicle_id);
  const date = b.date || row.date;
  const dateTo = b.date_to !== undefined ? (b.date_to || null) : row.date_to;
  const startTime = b.start_time !== undefined ? String(b.start_time || '').trim() : row.start_time;
  const endTime = b.end_time !== undefined ? String(b.end_time || '').trim() : row.end_time;
  const driverName = ownerOnly
    ? row.driver_name
    : (b.driver_name !== undefined ? String(b.driver_name || '').trim() : row.driver_name);
  // กรณีเปลี่ยนแปลงพนักงานขับรถ (ชื่อพนักงานขับรถ + เหตุผลที่เปลี่ยน) — ผู้ใช้สั่ง 23 ธ.ค. 2569
  // แก้ได้เฉพาะผู้มีสิทธิ์จัดรถ (admin/ผู้อนุมัติขั้นต้น) · ผู้จองแก้ไม่ได้ (เหมือน driver_name)
  const driverChangeNote = ownerOnly
    ? (row.driver_change_note || '')
    : (b.driver_change_note !== undefined ? String(b.driver_change_note || '').trim().slice(0, 2000) : (row.driver_change_note || ''));
  const destination = b.destination !== undefined ? String(b.destination || '').trim() : (row.destination || '');
  const purpose = b.purpose !== undefined ? String(b.purpose || '').trim() : (row.purpose || '');
  const passengerCount = b.passenger_count !== undefined
    ? Math.max(0, parseInt(b.passenger_count, 10) || 0)
    : (Number(row.passenger_count) || 0);
  if (!date) return res.status(400).json({ error: 'กรุณาระบุวันที่' });
  if (!purpose) return res.status(400).json({ error: 'กรุณากรอกวัตถุประสงค์' });
  // กันการจองซ้ำกับรายการอื่น (คันเดียวกัน + ช่วงวันที่/เวลาซ้อนทับ)
  if (vehicleId) {
    const clash = await findVehicleClash(vehicleId, date, dateTo, startTime, endTime, id);
    if (clash) {
      return res.status(409).json({ error: `ยานพาหนะคันนี้ถูกจองไว้แล้วในช่วงเวลาที่แก้ไข (${clash.full_name} • ${clash.purpose})` });
    }
  }
  // กันพนักงานขับรถซ้ำกับรายการอื่น (ชื่อ + วันที่ + เวลา) — ผู้ใช้สั่ง 17 ธ.ค. 2569
  if (driverName) {
    const dClash = await findDriverClash(driverName, date, dateTo, startTime, endTime, id);
    if (dClash) {
      return res.status(409).json({ error: `พนักงานขับรถคนนี้มีรายการซ้ำ (${dClash.full_name} • ${dClash.purpose})` });
    }
  }
  const oldDriver = row.driver_name;
  const totalDays = calcTripDays(date, dateTo);
  await db.prepare(`UPDATE vehicle_bookings SET vehicle_id=?, date=?, start_time=?, date_to=?, end_time=?, total_days=?, driver_name=?, driver_change_note=?, destination=?, purpose=?, passenger_count=? WHERE id=?`)
    .run(vehicleId, date, startTime, dateTo, endTime, totalDays, driverName || null,
      driverChangeNote || null, destination, purpose, passengerCount, id);
  // แจ้งเตือนผู้จอง + พนักงานขับรถเดิม + พนักงานขับรถคนใหม่ (ในระบบ + Telegram)
  await telegram.notifyVehicleEdited(id, req.user.full_name, { oldDriver, newDriver: driverName });
  res.json({ ok: true, message: 'แก้ไขการจองยานพาหนะเรียบร้อย — แจ้งเตือนผู้เกี่ยวข้องแล้ว' });
});

// ข้อความแจ้งเตือนในระบบ (มีการแก้ไข/ยกเลิกการจองยานพาหนะ) ของผู้ใช้ปัจจุบัน — เฉพาะที่ยังไม่ได้อ่าน (อ่านแล้วจะหายไป)
router.get('/vehicle-bookings/notices', auth.requireAuth, async (req, res) => {
  const rows = await db.prepare(`SELECT * FROM vehicle_notices WHERE user_id = ? AND \`read\` = 0 ORDER BY id DESC LIMIT 50`).all(req.user.id);
  res.json({ notices: rows, unread: rows.length });
});

// อ่านข้อความแจ้งเตือนทั้งหมดแล้ว
router.put('/vehicle-bookings/notices/read', auth.requireAuth, async (req, res) => {
  await db.prepare('UPDATE vehicle_notices SET `read` = 1 WHERE user_id = ? AND `read` = 0').run(req.user.id);
  res.json({ ok: true, message: 'ทำเครื่องหมายอ่านแล้ว' });
});

/** ข้อมูลครบสำหรับแบบฟอร์ม บันทึกการขอใช้ยานพาหนะ (ผู้ขอ + เจ้าหน้าที่/คนขับ + ผู้อนุมัติ พร้อมลายเซ็น) */
router.get('/vehicle-bookings/:id/document', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare(`SELECT v.*, u.title AS req_title, u.full_name AS req_name, u.first_name AS req_first_name, u.last_name AS req_last_name, u.position AS req_position, u.signature AS req_signature
    FROM vehicle_bookings v LEFT JOIN users u ON u.id = v.user_id WHERE v.id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการ' });
  // ผู้ขอถูกลบ/เปลี่ยนลายเซ็นภายหลัง → ใช้ snapshot ณ วันจอง (ถ้ามี)
  userSnapshot.applyRequesterSnapshot(row, {
    title: 'req_title',
    full_name: 'req_name',
    first_name: 'req_first_name',
    last_name: 'req_last_name',
    position: 'req_position',
    signature: 'req_signature',
  });
  /*
   * ผู้อนุมัติตามลำดับขั้น — ใช้ snapshot ใน approval_data ก่อน
   *   (เปลี่ยนลายเซ็น/ตำแหน่งภายหลัง หรือลบผู้อนุมัติออกจากระบบ เอกสารเก่าต้องไม่เปลี่ยน)
   *   ข้อมูลจาก users ใช้เป็น fallback ของแถวเก่าที่ยังไม่มี snapshot เท่านั้น
   */
  const approvers = await Promise.all(approvals.parseApprovals(row.approval_data).map(async (a) => {
    const uid = a.user_id ?? a.by;
    const u = uid ? await db.prepare('SELECT title, full_name, first_name, last_name, position, signature FROM users WHERE id = ?').get(uid) : null;
    const live = u || {};
    return {
      title: a.title || live.title || '',
      full_name: a.name || live.full_name || '',
      first_name: a.first_name || live.first_name || '',
      last_name: a.last_name || live.last_name || '',
      position: a.position || live.position || '',
      signature: a.signature || live.signature || null,
    };
  }));
  // เจ้าหน้าที่ = ผู้อนุมัติขั้นต้น (คนแรกที่อนุมัติ) — ผู้อนุมัติ = คนสุดท้ายที่อนุมัติ (เฉพาะเมื่อครบทุกขั้น)
  const staff = approvers.length ? approvers[0] : null;
  const finalApprover = row.status === 'approved' && approvers.length ? approvers[approvers.length - 1] : null;
  // พนักงานขับรถ (สำหรับข้อความ เห็นควรให้ ... เป็นพนักงานขับรถในราชการนี้)
  // เปรียบเทียบโดยตัดคำนำหน้า + ย่อช่องว่างหลายช่องให้เป็น 1 ช่อง (รองรับรูปแบบชื่อที่ต่างกัน)
  const driver = row.driver_name ? await findDriver(row.driver_name) : null;
  res.json({ row, staff, approvers, finalApprover, driver });
});

/** ค้นหาผู้ใช้ที่เป็นพนักงานขับรถจากชื่อ (ตัดคำนำหน้า + ย่อช่องว่าง) */
async function findDriver(name) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const dn = norm(name);
  if (!dn) return null;
  // 1) ชื่อตรงกันทุกตัว (ไม่รวมคำนำหน้า)
  const all = await db.prepare("SELECT title, full_name, first_name, last_name, position, signature FROM users WHERE status = 'active'").all();
  const byName = all.find((u) => norm(u.full_name) === dn);
  if (byName) return byName;
  // 2) ตัดคำนำหน้า (นาย/นาง/นางสาว/ว่าที่...) ออกจากชื่อที่ส่งมา แล้วเทียบกับ full_name
  const bare = dn.replace(/^(ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|นาย|นางสาว|นาง)\s*/, '');
  const hit = all.find((u) => norm(u.full_name) === bare || norm(u.full_name).includes(bare));
  return hit || null;
}

// ---------- เมนู 5: จองห้องประชุม ----------
router.get('/rooms', async (req, res) => {
  res.json({ rooms: await db.prepare('SELECT * FROM rooms ORDER BY id').all() });
});

router.post('/rooms', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'กรุณากรอกชื่อห้องประชุม' });
  const info = await db.prepare('INSERT INTO rooms (name, capacity, location, equipment, status, notes) VALUES (?,?,?,?,?,?)')
    .run(String(b.name).trim(), Number(b.capacity) || 0, (b.location || '').trim(),
      (b.equipment || '').trim(), b.status || 'available', (b.notes || '').trim());
  res.json({ ok: true, id: info.lastInsertRowid, message: 'เพิ่มห้องประชุมเรียบร้อย' });
});

router.put('/rooms/:id', auth.requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!await db.prepare('SELECT id FROM rooms WHERE id = ?').get(id)) return res.status(404).json({ error: 'ไม่พบห้องประชุม' });
  const b = req.body || {};
  await db.prepare('UPDATE rooms SET name=?, capacity=?, location=?, equipment=?, status=?, notes=? WHERE id=?')
    .run(String(b.name || '').trim(), Number(b.capacity) || 0, (b.location || '').trim(),
      (b.equipment || '').trim(), b.status || 'available', (b.notes || '').trim(), id);
  res.json({ ok: true, message: 'แก้ไขห้องประชุมเรียบร้อย' });
});

router.delete('/rooms/:id', auth.requireAdmin, async (req, res) => {
  // ลบการจองทั้งหมดที่ผูกกับห้องนี้ (ไม่ทิ้งค่าค้างใน DB)
  await cleanup.purgeRoomBookings(Number(req.params.id));
  await db.prepare('DELETE FROM rooms WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true, message: 'ลบห้องประชุมเรียบร้อย' });
});

// ---------- การมอบหมายผู้อนุมัติห้องประชุม (admin ตั้งค่า) ----------
router.get('/room/approvers', auth.requireAdmin, async (req, res) => {
  const approvers = await approvals.getSystemApprovers('room');
  // ⚠️ เดิม ORDER BY full_name (A-Z ไทย) ไม่ตรงกับหน้าเจ้าหน้าที่
  const rows = await db.prepare(`SELECT id, title, full_name, first_name, last_name,
             position, workplace, staff_no, user_group, school_code, current_school, role
     FROM users WHERE status = 'active'`).all();
  // endpoint นี้ไม่ได้กรอง user_group → ต้องแยกสองฝั่งเรียงคนละกฎ (ฝั่ง สพป. ก่อน)
  const staff = staffSort.sortStaff(rows.filter((r) => r.user_group !== 'school'), 'office')
    .concat(staffSort.sortStaff(rows.filter((r) => r.user_group === 'school'), 'school'));
  res.json({ approvers, staff });
});

router.put('/room/approvers', auth.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const toIds = (v) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
  let level1 = toIds(b.level1), level2 = toIds(b.level2);
  const all = [...new Set([...level1, ...level2])];
  if (all.length) {
    const rows = await db.prepare(`SELECT id FROM users WHERE id IN (${all.map(() => '?').join(',')}) AND status = 'active'`).all(...all);
    const valid = new Set(rows.map((r) => r.id));
    level1 = level1.filter((n) => valid.has(n));
    level2 = level2.filter((n) => valid.has(n));
  }
  const approvers = { 1: level1, 2: level2 };
  // ห้องประชุม + ยานพาหนะใช้รายการผู้อนุมัติชุดเดียวกัน
  await db.prepare("UPDATE settings SET value = ? WHERE `key` = 'approvers_booking'").run(JSON.stringify(approvers));
  res.json({ ok: true, message: 'บันทึกผู้อนุมัติการจอง (ห้องประชุม + ยานพาหนะ) เรียบร้อย' });
});

// ขั้นที่ผู้ใช้ปัจจุบันได้รับมอบหมายให้อนุมัติห้องประชุม
router.get('/room/approvers/me', auth.requireAuth, async (req, res) => {
  const levels = await approvals.getUserSystemLevels(req.user, 'room');
  res.json({ levels, can_approve: levels.length > 0 });
});

router.get('/room-bookings', auth.requireAuth, async (req, res) => {
  // ทุก user เห็นการจองทุกรายการ (แก้ไข/ยกเลิกได้เฉพาะของตัวเองเท่านั้น — ตรวจใน DELETE)
  const { status, room_id, year } = req.query;
  let sql = `SELECT r.*, u.title, u.full_name, u.first_name, u.last_name, u.username, u.position, u.workplace, u.signature AS user_signature, rm.name AS room_name, rm.capacity AS room_capacity
             FROM room_bookings r LEFT JOIN users u ON u.id = r.user_id
             JOIN rooms rm ON rm.id = r.room_id WHERE 1=1`;
  const args = [];
  if (status) { sql += ' AND r.status = ?'; args.push(status); }
  if (room_id) { sql += ' AND r.room_id = ?'; args.push(Number(room_id)); }
  sql = applyYearFilter(sql, args, 'r.date', year);
  sql += ' ORDER BY r.created_at DESC, r.id DESC';
  const rows = await db.prepare(sql).all(...args);
  const required = await approvals.getRequiredLevels('room');
  res.json({ bookings: rows.map((r) => {
    userSnapshot.applyRequesterSnapshot(r);
    return { ...r, required_levels: required, approvals: approvals.parseApprovals(r.approval_data) };
  }) });
});

// ตรวจสอบว่าช่วงเวลาที่เลือกซ้อนทับกับการจองที่มีอยู่หรือไม่ (ชื่อคนจอง + หัวข้อ)
/*
 * ผู้ใช้สั่ง 18 พ.ย. 2569: จองห้องประชุมมี "ถึงวันที่" (จองหลายวันได้)
 *   → การชนกันต้องเทียบทั้งช่วงวันที่และช่วงเวลา
 *   แถวเก่าที่ไม่มี date_to = จองวันเดียว (date_to = date)
 */
function roomDateTo(row) {
  const d = String((row && row.date_to) || '').slice(0, 10);
  return d || String((row && row.date) || '').slice(0, 10);
}

/** แถวการจองที่ช่วงวันที่ทับกับ [date, dateTo] */
async function roomRowsInDateRange(roomId, date, dateTo, excludeId = 0) {
  let sql = `SELECT r.id, r.date, r.date_to, r.start_time, r.end_time, r.topic, r.status, r.requester_snapshot, u.full_name
    FROM room_bookings r LEFT JOIN users u ON u.id = r.user_id
    WHERE r.room_id = ? AND r.status IN ('pending','approved')
      AND r.date <= ? AND COALESCE(NULLIF(r.date_to, ''), r.date) >= ?`;
  const args = [Number(roomId), dateTo, date];
  if (excludeId) { sql += ' AND r.id <> ?'; args.push(Number(excludeId)); }
  const rows = await db.prepare(sql).all(...args);
  // ผู้จองถูกลบออกจากระบบแล้ว → ยังต้องกันการจองซ้ำ โดยใช้ชื่อจาก snapshot
  rows.forEach((r) => userSnapshot.applyRequesterSnapshot(r));
  return rows;
}

router.get('/room-bookings/conflicts', auth.requireAuth, async (req, res) => {
  const { room_id, date, start_time, end_time } = req.query;
  const dateTo = String(req.query.date_to || date || '').slice(0, 10);
  if (!room_id || !date) return res.json({ conflicts: [] });
  const rows = await roomRowsInDateRange(room_id, String(date).slice(0, 10), dateTo);
  const s = (start_time || '').slice(0, 5), e = (end_time || '').slice(0, 5);
  const conflicts = s && e ? rows.filter((r) => timeOverlap(s, e, r.start_time, r.end_time)) : [];
  res.json({ conflicts });
});

router.post('/room-bookings', auth.requireAuth, async (req, res) => {
  const b = req.body || {};
  if (!b.room_id || !b.date) return res.status(400).json({ error: 'กรุณาเลือกห้องประชุมและวันที่' });
  if (!b.topic || !String(b.topic).trim()) return res.status(400).json({ error: 'กรุณากรอกหัวข้อการประชุม' });
  const dateFrom = String(b.date).slice(0, 10);
  const dateTo = String(b.date_to || b.date).slice(0, 10);
  if (dateTo < dateFrom) return res.status(400).json({ error: 'ถึงวันที่ต้องไม่ก่อนวันที่เริ่มใช้ห้อง' });
  const start = (b.start_time || '').slice(0, 5), end = (b.end_time || '').slice(0, 5);
  if (start && end) {
    const clash = await roomRowsInDateRange(b.room_id, dateFrom, dateTo);
    const hit = clash.find((c) => timeOverlap(start, end, c.start_time, c.end_time));
    if (hit) {
      const dayLabel = roomDateTo(hit) !== String(hit.date).slice(0, 10)
        ? ` (${hit.date} ถึง ${roomDateTo(hit)})`
        : ` (${hit.date})`;
      return res.status(409).json({ error: `ห้องประชุมนี้ถูกจองไว้แล้วในช่วงเวลานี้ (${hit.full_name} • ${hit.topic})${dayLabel}` });
    }
  }
  const bookingNo = await nextDocNo('room_bookings', 'booking_no');
  const info = await db.prepare(`INSERT INTO room_bookings (booking_no, room_id, user_id, date, date_to, start_time, end_time, topic, attendees, requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(bookingNo, Number(b.room_id), req.user.id, dateFrom,
    dateTo, start, end, String(b.topic).trim(), Number(b.attendees) || 0,
    JSON.stringify(userSnapshot.snapshotUser(req.user)));
  // แจ้งเตือน Telegram ไปยังผู้อนุมัติขั้นต้นว่ามีคำขอจองใหม่
  await telegram.notifyRoomSubmitted(Number(info.lastInsertRowid));
  res.json({ ok: true, id: info.lastInsertRowid, message: 'ส่งคำขอจองห้องประชุมเรียบร้อย รอผู้ดูแลระบบอนุมัติ' });
});

router.put('/room-bookings/:id/approve', auth.requireAuth, async (req, res) => {
  const { note } = req.body || {};
  const result = await approvals.approveRequest({
    table: 'room_bookings', system: 'room', id: Number(req.params.id), user: req.user, note,
    canApproveFn: (u, level) => approvals.canApproveSystem(u, 'room', level),
    levelLabelFn: (level) => (level <= 1 ? 'ขั้นต้น' : 'ขั้นสุดท้าย'),
    onFinal: async (row) => {
      const clash = await db.prepare(`SELECT * FROM room_bookings
        WHERE room_id = ? AND date = ? AND status = 'approved' AND id != ?`).all(row.room_id, row.date, row.id);
      for (const c of clash) {
        if (timeOverlap(row.start_time, row.end_time, c.start_time, c.end_time)) {
          // loop-exit: เจอห้องที่ชนครั้งแรกก็พอ — คืน error ออกจาก onFinal ให้ approveRequest จัดการ
          return { error: `ช่วงเวลาซ้อนทับกับการจองที่อนุมัติแล้ว (${c.topic})`, code: 409 }; // loop-exit
        }
      }
      return null;
    },
  });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  if (result.approved) {
    // อนุมัติครบขั้นแล้ว → แจ้งเตือน Telegram (ข้อความสีเขียว 🟢) ไปยังผู้จอง
    await telegram.notifyRequest({ system: 'room', id: Number(req.params.id), approved: true, deciderName: req.user.full_name, note });
  } else {
    // อนุมัติขั้นต้นแล้ว (ยังไม่ครบทุกขั้น) → แจ้งเตือนผู้อนุมัติขั้นถัดไปว่าขั้นต้นอนุมัติแล้ว
    await telegram.notifyRoomNextLevel(Number(req.params.id), req.user.full_name);
  }
  res.json(result);
});

router.put('/room-bookings/:id/reject', auth.requireAuth, async (req, res) => {
  const { note } = req.body || {};
  const result = await approvals.rejectRequest({
    table: 'room_bookings', id: Number(req.params.id), user: req.user, note,
    // ⚠️ ต้องเป็น async และ await ข้างใน (เหตุผลเดียวกับฝั่งยานพาหนะ)
    allowFn: async (u) => (await approvals.getUserSystemLevels(u, 'room')).length > 0,
  });
  if (result.error) return res.status(result.code || 400).json({ error: result.error });
  // ไม่อนุมัติ → แจ้งเตือนทันที (ข้อความสีแดง 🔴) ไปยังผู้จอง
  await telegram.notifyRequest({ system: 'room', id: Number(req.params.id), approved: false, deciderName: req.user.full_name, note });
  res.json(result);
});

router.delete('/room-bookings/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id FROM room_bookings WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
  /*
   * สิทธิ์ลบ/ยกเลิก (ผู้ใช้สั่ง 4 ธ.ค. 2569)
   *   · เจ้าของรายการ · admin
   *   · **ผู้อนุมัติการจองห้องประชุม** (ขั้นใดขั้นหนึ่งในหน้า "+ เพิ่มเจ้าหน้าที่")
   *     → มีปุ่ม "ยกเลิก" ในคอลัมน์จัดการ และลบรายการออกจากระบบได้
   */
  let isApprover = false;
  if (row.user_id !== req.user.id && req.user.role !== 'admin') {
    try {
      isApprover = (await approvals.getUserSystemLevels(req.user, 'room')).length > 0;
    } catch (e) {
      isApprover = false;
    }
    if (!isApprover) return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบรายการนี้' });
  }
  await db.prepare('DELETE FROM room_bookings WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบรายการจองเรียบร้อย' });
});

// ---------- เมนู: แจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569) ----------
/*
 * ตาราง `disasters` มีอยู่เดิมในฐาน (type/title/location/district/date/time/detail/damage/status)
 *   ใช้เป็นที่เก็บ "รายการแจ้งเหตุ" — เพิ่ม API ให้หน้าเว็บใหม่
 *
 * สิทธิ์
 *   · ผู้ใช้ที่ล็อกอินทุกคน (รวมสถานศึกษา) แจ้งเหตุได้
 *   · เจ้าของ/ผู้ดูแลระบบ/เจ้าหน้าที่ที่ได้รับมอบหมาย แก้ไขได้
 *   · เปลี่ยนสถานะได้เฉพาะ admin + เจ้าหน้าที่ที่ได้รับมอบหมาย ("กำหนดเจ้าหน้าที่")
 */

/** รหัสเจ้าหน้าที่ผู้ดูแลการแจ้งเหตุ (settings.incident_staff = JSON array ของ user id)
 *  · เอาเฉพาะเจ้าหน้าที่ฝั่งสำนักงานเขต — ไม่รวมเจ้าหน้าที่สถานศึกษา (ผู้ใช้สั่ง 30 พ.ย. 2569)
 */
async function incidentStaffIds() {
  const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'incident_staff'").get();
  let ids = [];
  try {
    const arr = JSON.parse(row ? row.value : '[]');
    ids = Array.isArray(arr) ? arr.map(Number).filter((n) => n > 0) : [];
  } catch (e) {
    return [];
  }
  if (!ids.length) return [];
  const users = await db.prepare(`SELECT id FROM users
    WHERE id IN (${ids.map(() => '?').join(',')})
      AND status = 'active' AND COALESCE(user_group, 'office') <> 'school'`).all(...ids);
  const ok = new Set(users.map((u) => Number(u.id)));
  return ids.filter((n) => ok.has(n));
}

/** ผู้ใช้นี้ดูแลการแจ้งเหตุได้หรือไม่ (admin ผ่านเสมอ) */
async function canManageIncidents(user) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  return (await incidentStaffIds()).includes(Number(user.id));
}

const INCIDENT_STATUSES = ['reported', 'in_progress', 'done'];

router.get('/incidents', auth.requireAuth, async (req, res) => {
  const { year, status } = req.query;
  let sql = `SELECT i.*, u.title AS reporter_title, u.full_name, u.first_name, u.last_name, u.position, u.workplace,
      COALESCE(u.user_group, 'office') AS user_group
    FROM disasters i LEFT JOIN users u ON u.id = i.user_id WHERE 1=1`;
  const args = [];
  if (status) { sql += ' AND i.status = ?'; args.push(String(status)); }
  sql = applyYearFilter(sql, args, 'i.date', year);
  sql += ' ORDER BY i.id DESC';
  // ⚠️ disasters.title คือ "เรื่องที่แจ้ง" ส่วนชื่อผู้แจ้งต้องประกอบจาก u.title (คำนำหน้า) — ห้ามทับกัน
  const rows = (await db.prepare(sql).all(...args)).map((r) => {
    // ผู้แจ้งถูกลบออกจากระบบแล้ว → ใช้ snapshot ณ วันที่แจ้ง (ชื่อ/ตำแหน่ง/กลุ่มงาน)
    userSnapshot.applyRequesterSnapshot(r, {
      title: 'reporter_title',
      full_name: 'full_name',
      first_name: 'first_name',
      last_name: 'last_name',
      position: 'position',
      workplace: 'workplace',
    });
    return {
      ...r,
      reporter_name: `${r.reporter_title || ''}${r.first_name || r.full_name || ''} ${r.last_name || ''}`
        .replace(/\s+/g, ' ')
        .trim(),
    };
  });
  res.json({ incidents: rows, canManage: await canManageIncidents(req.user), isAdmin: req.user.role === 'admin' });
});

router.post('/incidents', auth.requireAuth, async (req, res) => {
  const b = req.body || {};
  if (!String(b.type || '').trim()) return res.status(400).json({ error: 'กรุณาระบุประเภทการแจ้งเหตุ' });
  if (!String(b.title || '').trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่องที่แจ้งเหตุ' });
  if (!b.date) return res.status(400).json({ error: 'กรุณาระบุวันที่เกิดเหตุ' });
  const info = await db.prepare(`INSERT INTO disasters
    (type, title, location, district, date, time, detail, damage, status, user_id, requester_snapshot)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    String(b.type).trim(), String(b.title).trim(), String(b.location || '').trim(),
    String(b.district || '').trim(), String(b.date).slice(0, 10), String(b.time || '').trim(),
    String(b.detail || '').trim(), String(b.damage || '').trim(), 'reported', req.user.id,
    JSON.stringify(userSnapshot.snapshotUser(req.user)),
  );
  const newId = Number(info.lastInsertRowid);
  // แจ้งเตือนเจ้าหน้าที่ที่ถูกกำหนดใน "กำหนดเจ้าหน้าที่ (แจ้งเหตุ)" (ไม่บล็อกการตอบกลับ)
  telegram.notifyIncidentReported(newId).catch(() => {});
  res.json({ ok: true, id: newId, message: 'แจ้งเหตุเรียบร้อย' });
});

router.put('/incidents/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT * FROM disasters WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการแจ้งเหตุ' });
  const manage = await canManageIncidents(req.user);
  const isOwner = Number(row.user_id) === Number(req.user.id);
  if (!manage && !isOwner) return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขรายการนี้' });
  const b = req.body || {};
  if (b.title !== undefined && !String(b.title).trim()) return res.status(400).json({ error: 'กรุณากรอกเรื่องที่แจ้งเหตุ' });
  if (b.date !== undefined && !b.date) return res.status(400).json({ error: 'กรุณาระบุวันที่เกิดเหตุ' });
  const pick = (v, old) => (v === undefined ? old : String(v || '').trim());
  // เปลี่ยนสถานะได้เฉพาะผู้ดูแล/เจ้าหน้าที่ที่ได้รับมอบหมาย
  let status = row.status || 'reported';
  const prevStatus = status;
  if (b.status !== undefined && manage && INCIDENT_STATUSES.includes(String(b.status))) status = String(b.status);
  await db.prepare(`UPDATE disasters SET type = ?, title = ?, location = ?, district = ?, date = ?, time = ?, detail = ?, damage = ?, status = ?
    WHERE id = ?`).run(
    pick(b.type, row.type), pick(b.title, row.title), pick(b.location, row.location),
    pick(b.district, row.district), pick(b.date, row.date), pick(b.time, row.time),
    pick(b.detail, row.detail), pick(b.damage, row.damage), status, id,
  );
  /*
   * เจ้าหน้าที่เปลี่ยนสถานะ → แจ้งเตือนเจ้าของเรื่อง (ผู้ใช้สั่ง 30 พ.ย. 2569)
   *   ส่งเฉพาะเมื่อสถานะ "เปลี่ยนจริง" (แก้ข้อความอย่างเดียวไม่ส่ง)
   */
  if (status !== prevStatus) {
    const label = { reported: 'แจ้งเหตุ', in_progress: 'กำลังดำเนินการ', done: 'เสร็จสิ้น' }[status] || status;
    telegram.notifyIncidentStatus(id, req.user.full_name, label).catch(() => {});
  }
  res.json({
    ok: true,
    row: { status, title: pick(b.title, row.title), type: pick(b.type, row.type) },
    message: 'บันทึกการแก้ไขเรียบร้อย',
  });
});

router.delete('/incidents/:id', auth.requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = await db.prepare('SELECT id, user_id FROM disasters WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ไม่พบรายการแจ้งเหตุ' });
  if (Number(row.user_id) !== Number(req.user.id) && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบรายการนี้' });
  }
  await db.prepare('DELETE FROM disasters WHERE id = ?').run(id);
  res.json({ ok: true, message: 'ลบรายการแจ้งเหตุเรียบร้อย' });
});

router.get('/incident-staff', auth.requireAuth, async (req, res) => {
  const ids = await incidentStaffIds();
  const staff = ids.length
    ? await db.prepare(`SELECT id, title, full_name, first_name, last_name, position, workplace, user_group
        FROM users WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'active'
          AND COALESCE(user_group, 'office') <> 'school'
        ORDER BY full_name`).all(...ids)
    : [];
  res.json({ staff, isAdmin: req.user.role === 'admin', canManage: await canManageIncidents(req.user) });
});

router.put('/incident-staff', auth.requireAdmin, async (req, res) => {
  const raw = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
  const ids = [...new Set(raw.map((n) => Number(n)).filter((n) => n > 0))];
  if (ids.length) {
    // เฉพาะเจ้าหน้าที่ฝั่งสำนักงานเขตที่ยังใช้งาน — ไม่รับเจ้าหน้าที่สถานศึกษา (ผู้ใช้สั่ง 30 พ.ย. 2569)
    const rows = await db.prepare(`SELECT id FROM users
      WHERE id IN (${ids.map(() => '?').join(',')})
        AND status = 'active' AND COALESCE(user_group, 'office') <> 'school'`).all(...ids);
    const valid = new Set(rows.map((r) => Number(r.id)));
    const clean = ids.filter((n) => valid.has(n));
    await db.prepare("INSERT INTO settings (`key`, value) VALUES ('incident_staff', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
      .run(JSON.stringify(clean));
    return res.json({ ok: true, ids: clean, message: 'บันทึกเจ้าหน้าที่เรียบร้อย' });
  }
  await db.prepare("INSERT INTO settings (`key`, value) VALUES ('incident_staff', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)").run('[]');
  res.json({ ok: true, ids: [], message: 'บันทึกเจ้าหน้าที่เรียบร้อย' });
});

// ห่อ router เพื่อจับ error จาก async handler (Express 4 ไม่ catch promise เอง)
const { wrapRouter } = require('../lib/async-route');
module.exports = wrapRouter(router);
