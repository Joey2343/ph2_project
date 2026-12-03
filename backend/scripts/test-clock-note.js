'use strict';
/**
 * หมายเหตุการเข้างาน (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · POST /time/check type=in รับ note (ไม่บังคับ)
 *   · GET /time/all คืน note ของแถวนั้น → หน้าเว็บแสดงคอลัมน์ "หมายเหตุ"
 *     ต่อจากคอลัมน์ "เวลาเข้า"
 *
 * ใช้: node scripts/test-clock-note.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const NOTE = 'ทดสอบหมายเหตุ: เดินทางจากต่างอำเภอ';

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const stamp = Date.now();
  const madeUsers = [];

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzcnote_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ หมายเหตุ ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบหมายเหตุ', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  /** พิกัดที่อยู่ในรัศมีของสถานที่ลงเวลา (ถ้าตั้งพิกัดไว้) */
  const clockGeo = async () => {
    const row = await db.prepare("SELECT value FROM settings WHERE `key` = 'clock_sites'").get();
    let sites = [];
    try { sites = JSON.parse((row && row.value) || '[]'); } catch (e) { sites = []; }
    if (Array.isArray(sites) && sites.length && sites[0] && sites[0].lat) {
      return { lat: Number(sites[0].lat), lng: Number(sites[0].lng) };
    }
    const lat = await db.prepare("SELECT value FROM settings WHERE `key` = 'clock_lat'").get();
    const lng = await db.prepare("SELECT value FROM settings WHERE `key` = 'clock_lng'").get();
    if (lat && lng && String(lat.value || '').trim() !== '') {
      return { lat: Number(lat.value), lng: Number(lng.value) };
    }
    return null;
  };

  try {
    const u1 = await mkUser('with');
    const u2 = await mkUser('without');
    const geo = await clockGeo();
    const cookie1 = 'sid=' + (await auth.newSession(u1));
    const cookie2 = 'sid=' + (await auth.newSession(u2));

    const post = async (cookie, body) => {
      const res = await fetch(BASE + '/api/time/check', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };

    console.log('');
    console.log('① ลงเวลาเข้างานพร้อมหมายเหตุ');
    const payload1 = Object.assign({ type: 'in', note: NOTE }, geo || {});
    const r1 = await post(cookie1, payload1);
    check(r1.status === 200 && r1.body.ok, 'ลงเวลาเข้างานสำเร็จ', JSON.stringify(r1.body).slice(0, 200));

    const rec1 = await db.prepare('SELECT id, date, note, clock_in FROM time_records WHERE user_id = ?').get(u1);
    check(!!rec1 && String(rec1.clock_in || '') !== '', 'มีบันทึกเวลาเข้าของวันนี้');
    check(rec1 && String(rec1.note || '') === NOTE, 'บันทึกหมายเหตุลงฐานข้อมูล', JSON.stringify(rec1 && rec1.note));

    console.log('');
    console.log('② ลงเวลาเข้างานโดยไม่ใส่หมายเหตุ → ว่าง (ไม่บังคับ)');
    const payload2 = Object.assign({ type: 'in' }, geo || {});
    const r2 = await post(cookie2, payload2);
    check(r2.status === 200 && r2.body.ok, 'ลงเวลาเข้างานสำเร็จ (ไม่ส่ง note)', JSON.stringify(r2.body).slice(0, 200));
    const rec2 = await db.prepare('SELECT note FROM time_records WHERE user_id = ?').get(u2);
    check(rec2 && String(rec2.note || '') === '', 'หมายเหตุว่างตามที่ไม่ได้กรอก', JSON.stringify(rec2 && rec2.note));

    console.log('');
    console.log('③ /time/all คืนหมายเหตุของแถวนั้น (ให้หน้าเว็บแสดงคอลัมน์)');
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const adminCookie = admin ? 'sid=' + (await auth.newSession(admin.id)) : '';
    const date = rec1 ? String(rec1.date) : '';
    const res = await fetch(BASE + '/api/time/all?date=' + encodeURIComponent(date), { headers: { Cookie: adminCookie } });
    const body = await res.json().catch(() => ({}));
    const row = (body.records || []).find((x) => Number(x.user_id) === Number(u1)) || null;
    check(res.status === 200, '/time/all ตอบ 200', String(res.status));
    check(!!row, 'พบแถวของเจ้าหน้าที่ในรายการ', JSON.stringify({ n: (body.records || []).length, date }));
    check(!!row && String(row.note || '') === NOTE, 'แถวในรายการมีหมายเหตุตรงกับที่บันทึก',
      JSON.stringify(row && row.note));

    console.log('');
    console.log('④ หมายเหตุยาวเกิน 500 ตัวอักษร → ตัดให้เหลือ 500');
    const u3 = await mkUser('long');
    const cookie3 = 'sid=' + (await auth.newSession(u3));
    const longNote = 'ก'.repeat(600);
    const payload3 = Object.assign({ type: 'in', note: longNote }, geo || {});
    await post(cookie3, payload3);
    const rec3 = await db.prepare('SELECT note FROM time_records WHERE user_id = ?').get(u3);
    check(rec3 && String(rec3.note || '').length === 500, 'เก็บไม่เกิน 500 ตัวอักษร',
      JSON.stringify({ len: rec3 && String(rec3.note || '').length }));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeUsers) {
        try { await db.prepare('DELETE FROM time_records WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM users WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
