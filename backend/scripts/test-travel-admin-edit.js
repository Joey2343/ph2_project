'use strict';
/**
 * admin แก้ไขคำขอไปราชการได้ทุกสถานะ + แก้ผลการพิจารณา (ผู้ใช้สั่ง 6 ธ.ค. 2569)
 *   · PUT /travel/:id โดย admin บนรายการที่อนุมัติแล้ว → 200
 *   · แก้ approval_data[].note (ติ๊ก อนุญาต/อนุมัติ) + position ได้
 *   · เจ้าของ (ไม่ใช่ admin) แก้หลังอนุมัติ → 403 (พฤติกรรมเดิม)
 *
 * ใช้: node scripts/test-travel-admin-edit.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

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
  const madeRows = [];

  const mkUser = async (tag, group) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zztradm_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ แก้ไขไปราชการ ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบแก้ไขไปราชการ', 'staff', 'active', group,
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const put = async (cookie, id, payload) => {
    const res = await fetch(BASE + '/api/travel/' + id, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const owner = await mkUser('owner', 'office');
    const admin = (await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get());
    if (!admin) { check(false, 'พบผู้ดูแลระบบในฐานข้อมูล'); }

    const approvalNote = JSON.stringify({ choices: ['ควรอนุญาต'], reasonMap: {} });
    const info = await db.prepare(`INSERT INTO travel_requests
      (travel_no, user_id, title, destination, date_from, date_to, days, budget, detail, status,
       approval_level, approval_data, form_data, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/' + stamp, owner, 'ทดสอบแก้ไขโดยแอดมิน', 'อ.ลอง', '2026-12-08', '2026-12-08', 1, 0, '',
      'approved', 2,
      JSON.stringify([
        { level: 1, by: owner, name: 'ผู้ทดสอบ', title: 'นาย', position: 'เจ้าหน้าที่', at: '2026-12-06 09:00:00', note: approvalNote },
        { level: 2, by: owner, name: 'ผู้ทดสอบ', title: 'นาย', position: 'เจ้าหน้าที่', at: '2026-12-06 10:00:00', note: approvalNote },
      ]),
      JSON.stringify({ dates: ['2026-12-08'], companions: 0, expense_type: 'none' }),
      '2026-12-06 08:00:00'
    );
    const id = Number(info.insertId);
    madeRows.push(id);

    const cAdmin = 'sid=' + (await auth.newSession(admin.id));
    const cOwner = 'sid=' + (await auth.newSession(owner));

    console.log('');
    console.log('① admin แก้ข้อความ/ตัวเลขของรายการที่อนุมัติแล้วได้');
    const r1 = await put(cAdmin, id, {
      travel_subject: 'ทดสอบแก้ไขโดยแอดมิน (แก้แล้ว)',
      destination: 'อ.สูงเม่น',
      date_from: '2026-12-09',
      date_to: '2026-12-10',
      form_data: { dates: ['2026-12-09', '2026-12-10'], companions: 0, expense_type: 'budget', expense_budget_amount: 1234.5 },
    });
    check(r1.status === 200 && r1.body.ok, 'PUT สำเร็จ (สถานะ approved)', JSON.stringify(r1.body).slice(0, 180));
    const row1 = await db.prepare('SELECT title, destination, date_from, days, form_data, status FROM travel_requests WHERE id = ?').get(id);
    check(row1 && String(row1.title).includes('แก้แล้ว'), 'ชื่อเรื่องถูกแก้', JSON.stringify(row1 && row1.title));
    check(row1 && row1.destination === 'อ.สูงเม่น', 'สถานที่ถูกแก้', JSON.stringify(row1 && row1.destination));
    check(row1 && Number(row1.days) === 2, 'จำนวนวันอัปเดตตามวันที่', JSON.stringify(row1 && row1.days));
    check(row1 && String(row1.status) === 'approved', 'สถานะยังเป็น approved (ไม่ถูกรีเซ็ต)', JSON.stringify(row1 && row1.status));

    console.log('');
    console.log('② admin แก้ผลการพิจารณา (ติ๊ก อนุญาต/อนุมัติ) + ตำแหน่งลงนาม');
    const newNote = JSON.stringify({ choices: ['อนุญาต', 'อนุมัติ'], reasonMap: {} });
    const r2 = await put(cAdmin, id, {
      travel_subject: 'ทดสอบแก้ไขโดยแอดมิน (แก้แล้ว)',
      destination: 'อ.สูงเม่น',
      date_from: '2026-12-09',
      date_to: '2026-12-10',
      form_data: { dates: ['2026-12-09', '2026-12-10'], companions: 0 },
      approval_data: [
        { level: 1, note: newNote, position: 'รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2' },
        { level: 2, note: newNote, position: 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2' },
      ],
    });
    check(r2.status === 200 && r2.body.ok, 'PUT พร้อม approval_data สำเร็จ', JSON.stringify(r2.body).slice(0, 180));
    const row2 = await db.prepare('SELECT approval_data FROM travel_requests WHERE id = ?').get(id);
    let arr = [];
    try { arr = JSON.parse(row2.approval_data || '[]'); } catch (e) { arr = []; }
    const lv1 = arr.find((x) => Number(x.level) === 1) || {};
    let n1 = {};
    try { n1 = JSON.parse(lv1.note || '{}'); } catch (e) { n1 = {}; }
    check(Array.isArray(n1.choices) && n1.choices.includes('อนุญาต') && n1.choices.includes('อนุมัติ'),
      'ติ๊กผลการพิจารณาของขั้นที่ 1 ถูกบันทึก', JSON.stringify(n1));
    check(String(lv1.position || '').includes('รองผู้อำนวยการ'), 'ตำแหน่งลงนามขั้นที่ 1 ถูกบันทึก', JSON.stringify(lv1.position));
    check(Number(lv1.by) === Number(owner), 'ยังคงผู้พิจารณาคนเดิม (ไม่ถูกเขียนทับ)', JSON.stringify(lv1.by));
    check(arr.length === 2, 'จำนวนขั้นยังเท่าเดิม', JSON.stringify(arr.length));

    console.log('');
    console.log('③ เจ้าของ (ไม่ใช่ admin) แก้หลังอนุมัติไม่ได้');
    const r3 = await put(cOwner, id, {
      travel_subject: 'เจ้าของพยายามแก้', destination: 'อื่น', date_from: '2026-12-09', date_to: '2026-12-10',
    });
    check(r3.status === 403, `PUT ถูกปฏิเสธ (ได้ ${r3.status})`, JSON.stringify(r3.body).slice(0, 160));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeRows) {
        try { await db.prepare('DELETE FROM travel_requests WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
