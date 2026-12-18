'use strict';
/**
 * ทดสอบ "หน้า ✎ แก้ไขเวลาลงเวลา: สถานที่ทำงาน + หมายเหตุ" (ผู้ใช้สั่ง 18 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① PUT /time/:id รับ work_site + note → บันทึกลง time_records
 *   ② GET /time/all คืน work_site (ค่าที่แก้) + note ของแถวนั้น
 *   ③ GET /time/report คืน work_site (ค่าที่แก้) + note ของแถวนั้น
 *   ④ ส่งมาแค่เวลาเข้า/ออก (ไม่ส่ง work_site/note) → ค่าเดิมไม่หาย
 *   ⑤ ล้าง work_site (ส่งค่าว่าง) → กลับไปใช้ชื่อสถานที่จากพิกัด GPS ใน clock_in_src
 *   ⑥ note ยาวเกิน 500 ตัวอักษร → ตัดเหลือ 500
 *   ⑦ ผู้ใช้ทั่วไปที่ไม่มีสิทธิ์แก้ไขเวลา → 403
 *
 * ใช้: node scripts/test-clock-edit-site-note.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const DATE = '2026-03-03';
const GPS_SITE = 'สพป.แพร่ เขต 2 อ.ลอง';
const EDIT_SITE = 'ศูนย์พัฒนาวิชาการ ร่องกาศ';

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

const jget = async (p, cookie) => {
  const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jput = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeRecords = [];

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzedittime_${tag}_${Date.now()}_${Math.floor(Math.random() * 10000)}`, hash,
      'นาย', `ทดสอบ แก้ไขเวลา ${tag}`, 'เจ้าหน้าที่', 'สพป.แพร่ เขต 2', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  try {
    const adminRow = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const adminId = adminRow ? Number(adminRow.id) : 1;
    const adminCookie = 'sid=' + (await auth.newSession(adminId));

    const staff = await mkUser('staff');
    const normal = await mkUser('normal');
    const normalCookie = 'sid=' + (await auth.newSession(normal));

    const info = await db.prepare(`INSERT INTO time_records
      (user_id, date, clock_in, clock_out, clock_in_src, clock_out_src, note, work_site)
      VALUES (?,?,?,?,?,?,?,?)`).run(
      staff, DATE, '08:00:00', '17:00:00',
      `GPS (18.1, 100.1) · ${GPS_SITE} (10 ม.)`, 'ไม่ตรวจตำแหน่ง (ลงเวลาออกงาน)', 'หมายเหตุเดิม', null
    );
    const recId = Number(info.insertId);
    madeRecords.push(recId);
    const rowOf = async () => db.prepare('SELECT * FROM time_records WHERE id = ?').get(recId);

    /* ── ① บันทึก work_site + note ─────────────────────────────────── */
    console.log('');
    console.log('① PUT /time/:id รับสถานที่ทำงาน + หมายเหตุ');

    const before = await jget('/api/time/all?date=' + DATE, adminCookie);
    const beforeRow = ((before.body && before.body.records) || []).find((x) => Number(x.id) === recId);
    check(before.status === 200 && beforeRow && beforeRow.work_site === GPS_SITE,
      'ก่อนแก้: work_site มาจากพิกัด GPS เดิม', JSON.stringify(beforeRow && beforeRow.work_site));

    const note = 'แก้ไขหมายเหตุ: มาปฏิบัติงานที่ศูนย์ฯ';
    const r1 = await jput('/api/time/' + recId, adminCookie, {
      clock_in: '08:15',
      clock_out: '16:45',
      work_site: EDIT_SITE,
      note,
    });
    check(r1.status === 200 && r1.body && r1.body.ok, `PUT /time/:id → 200 (ได้ ${r1.status})`,
      JSON.stringify(r1.body));
    const row1 = await rowOf();
    check(row1 && String(row1.work_site || '') === EDIT_SITE, 'บันทึก work_site ลงฐานข้อมูล',
      JSON.stringify(row1 && row1.work_site));
    check(row1 && String(row1.note || '') === note, 'บันทึก note ลงฐานข้อมูล',
      JSON.stringify(row1 && row1.note));
    check(row1 && String(row1.clock_in || '').startsWith('08:15') && String(row1.clock_out || '').startsWith('16:45'),
      'เวลาเข้า/ออกยังถูกบันทึกตามเดิม', JSON.stringify({ i: row1 && row1.clock_in, o: row1 && row1.clock_out }));

    /* ── ② + ③ รายการและรายงานแสดงค่าที่แก้ ───────────────────────── */
    console.log('');
    console.log('② รายการ /time/all และ /time/report แสดงสถานที่ทำงาน + หมายเหตุที่แก้');

    const all1 = await jget('/api/time/all?date=' + DATE, adminCookie);
    const rowAll = ((all1.body && all1.body.records) || []).find((x) => Number(x.id) === recId);
    check(all1.status === 200 && rowAll && rowAll.work_site === EDIT_SITE,
      '/time/all คืน work_site = ค่าที่แก้', JSON.stringify(rowAll && rowAll.work_site));
    check(rowAll && String(rowAll.note || '') === note,
      '/time/all คืน note = ค่าที่แก้', JSON.stringify(rowAll && rowAll.note));

    const rep1 = await jget('/api/time/report?period=day&date=' + DATE, adminCookie);
    const rowRep = ((rep1.body && rep1.body.records) || []).find((x) => Number(x.id) === recId);
    check(rep1.status === 200 && rowRep && rowRep.work_site === EDIT_SITE,
      '/time/report คืน work_site = ค่าที่แก้', JSON.stringify(rowRep && rowRep.work_site));
    check(rowRep && String(rowRep.note || '') === note,
      '/time/report คืน note = ค่าที่แก้', JSON.stringify(rowRep && rowRep.note));

    /* ── ④ ส่งแค่เวลา (ไม่ส่ง work_site/note) → ค่าเดิมไม่หาย ─────── */
    console.log('');
    console.log('③ ส่งเฉพาะเวลาเข้า/ออก → สถานที่ทำงาน/หมายเหตุเดิมไม่หาย');

    const r2 = await jput('/api/time/' + recId, adminCookie, {
      clock_in: '08:30',
      clock_out: '17:00',
    });
    check(r2.status === 200, `PUT /time/:id (ไม่ส่ง work_site/note) → 200 (ได้ ${r2.status})`);
    const row2 = await rowOf();
    check(row2 && String(row2.work_site || '') === EDIT_SITE && String(row2.note || '') === note,
      'ค่า work_site + note เดิมยังอยู่ครบ',
      JSON.stringify({ site: row2 && row2.work_site, note: row2 && row2.note }));

    /* ── ⑤ ล้าง work_site → กลับไปใช้ชื่อจาก GPS ───────────────────── */
    console.log('');
    console.log('④ ล้างสถานที่ทำงาน → กลับไปใช้ชื่อสถานที่จากพิกัด GPS เดิม');

    const r3 = await jput('/api/time/' + recId, adminCookie, {
      clock_in: '08:30',
      clock_out: '17:00',
      work_site: '',
      note: '',
    });
    check(r3.status === 200, `PUT /time/:id (ล้าง work_site/note) → 200 (ได้ ${r3.status})`);
    const row3 = await rowOf();
    check(row3 && !row3.work_site && String(row3.note || '') === '', 'ล้างค่าลงฐานข้อมูลแล้ว',
      JSON.stringify({ site: row3 && row3.work_site, note: row3 && row3.note }));
    const all3 = await jget('/api/time/all?date=' + DATE, adminCookie);
    const rowAll3 = ((all3.body && all3.body.records) || []).find((x) => Number(x.id) === recId);
    check(rowAll3 && rowAll3.work_site === GPS_SITE,
      'ล้าง work_site แล้วแสดงชื่อสถานที่จาก clock_in_src แทน', JSON.stringify(rowAll3 && rowAll3.work_site));

    /* ── ⑥ ตัด note ที่ยาวเกิน 500 ────────────────────────────────── */
    console.log('');
    console.log('⑤ หมายเหตุยาวเกิน 500 ตัวอักษร → ตัดเหลือ 500');

    const r4 = await jput('/api/time/' + recId, adminCookie, {
      clock_in: '08:30',
      clock_out: '17:00',
      note: 'ก'.repeat(600),
    });
    check(r4.status === 200, `PUT /time/:id (note ยาว) → 200 (ได้ ${r4.status})`);
    const row4 = await rowOf();
    check(row4 && String(row4.note || '').length === 500, 'เก็บ note ไม่เกิน 500 ตัวอักษร',
      JSON.stringify({ len: row4 && String(row4.note || '').length }));

    /* ── ⑦ ผู้ใช้ทั่วไปแก้ไม่ได้ ──────────────────────────────────── */
    console.log('');
    console.log('⑥ ผู้ใช้ทั่วไปที่ไม่มีสิทธิ์แก้ไขเวลา → 403');

    const r5 = await jput('/api/time/' + recId, normalCookie, {
      clock_in: '09:00', clock_out: '17:00', work_site: EDIT_SITE, note: 'ไม่ควรถูกบันทึก',
    });
    check(r5.status === 403, `PUT /time/:id (ผู้ใช้ทั่วไป) → 403 (ได้ ${r5.status})`,
      JSON.stringify(r5.body));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeRecords) {
        try { await db.prepare('DELETE FROM time_records WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      for (const id of madeUsers) {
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
