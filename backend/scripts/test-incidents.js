'use strict';
/**
 * ทดสอบเมนู "แจ้งเหตุ" (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① ผู้ใช้ที่ล็อกอินแจ้งเหตุได้ (บันทึกลง disasters · status = reported)
 *   ② เจ้าของแก้ไขได้ แต่เปลี่ยนสถานะไม่ได้ (เฉพาะผู้ดูแล/เจ้าหน้าที่ที่ได้รับมอบหมาย)
 *   ③ admin กำหนดเจ้าหน้าที่ได้ (settings.incident_staff) — ผู้ใช้ทั่วไปทำไม่ได้ (403)
 *   ④ เจ้าหน้าที่ที่ได้รับมอบหมายเปลี่ยนสถานะได้ + canManage = true
 *   ⑤ ลบได้เฉพาะเจ้าของ/admin
 *   ⑥ รายการของคนอื่นลบไม่ได้ (403)
 *
 * ใช้: node scripts/test-incidents.js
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

const req = async (method, p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const jget = (p, c) => req('GET', p, c);
const jpost = (p, c, b) => req('POST', p, c, b);
const jput = (p, c, b) => req('PUT', p, c, b);
const jdel = (p, c) => req('DELETE', p, c);

(async () => {
  console.log('');
  const db = require(path.join(__dirname, '..', 'db.js'));
  await db.init();

  const madeUsers = [];
  const madeIncidents = [];
  let backupStaff = null;

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzincident_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ แจ้งเหตุ ${tag}`, 'ทดสอบ', `แจ้งเหตุ ${tag}`,
      'เจ้าหน้าที่', 'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  try {
    const owner = await mkUser('owner');
    const other = await mkUser('other');
    const staffUser = await mkUser('staff');
    const adminCookie = 'sid=' + (await auth.newSession(1));
    const cOwner = 'sid=' + (await auth.newSession(owner));
    const cOther = 'sid=' + (await auth.newSession(other));
    const cStaff = 'sid=' + (await auth.newSession(staffUser));

    const oldRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'incident_staff'").get();
    backupStaff = oldRow ? oldRow.value : null;

    console.log('');
    console.log('① แจ้งเหตุได้ (status = reported)');
    const created = await jpost('/api/incidents', cOwner, {
      type: 'อุทกภัย',
      title: 'ทดสอบแจ้งเหตุ น้ำท่วมโรงเรียน',
      location: 'โรงเรียนทดสอบ',
      district: 'ลอง',
      date: '2026-11-30',
      time: '10:30',
      detail: 'น้ำท่วมสนาม',
      damage: 'อาคาร 1 หลัง',
    });
    check(created.status === 200 && created.body && created.body.id, `POST /incidents → 200 (ได้ ${created.status})`,
      JSON.stringify(created.body));
    const id = created.body && created.body.id;
    if (id) madeIncidents.push(Number(id));
    const row1 = await db.prepare('SELECT status, title, user_id FROM disasters WHERE id = ?').get(id);
    check(row1 && row1.status === 'reported', 'บันทึกสถานะเริ่มต้นเป็น reported', JSON.stringify(row1));
    check(row1 && Number(row1.user_id) === owner, 'ผูกกับผู้แจ้ง', JSON.stringify(row1 && row1.user_id));

    const list = await jget('/api/incidents?year=2569', cOwner);
    check(list.status === 200 && Array.isArray(list.body.incidents), `GET /incidents → 200 (ได้ ${list.status})`);
    check(list.body && list.body.canManage === false, 'ผู้แจ้งทั่วไป canManage = false', JSON.stringify(list.body && list.body.canManage));
    check((list.body.incidents || []).some((x) => Number(x.id) === Number(id)), 'เห็นรายการที่เพิ่งแจ้ง');

    console.log('');
    console.log('② เจ้าของแก้ไขได้ แต่เปลี่ยนสถานะไม่ได้');
    const upd = await jput('/api/incidents/' + id, cOwner, { title: 'แก้ไขเรื่องแล้ว', status: 'done' });
    check(upd.status === 200, `PUT (เจ้าของ) → 200 (ได้ ${upd.status})`, JSON.stringify(upd.body));
    const row2 = await db.prepare('SELECT status, title FROM disasters WHERE id = ?').get(id);
    check(row2 && row2.title === 'แก้ไขเรื่องแล้ว', 'แก้ไขเรื่องได้', JSON.stringify(row2));
    check(row2 && row2.status === 'reported', 'สถานะยังเป็น reported (ผู้แจ้งเปลี่ยนเองไม่ได้)', JSON.stringify(row2 && row2.status));

    console.log('');
    console.log('③ admin กำหนดเจ้าหน้าที่ (ผู้ใช้ทั่วไปทำไม่ได้)');
    const deny = await jput('/api/incident-staff', cOwner, { ids: [staffUser] });
    check(deny.status === 403, `PUT /incident-staff (ไม่ใช่ admin) → 403 (ได้ ${deny.status})`, JSON.stringify(deny.body));
    const setStaff = await jput('/api/incident-staff', adminCookie, { ids: [staffUser] });
    check(setStaff.status === 200, `PUT /incident-staff (admin) → 200 (ได้ ${setStaff.status})`, JSON.stringify(setStaff.body));
    const staffList = await jget('/api/incident-staff', cStaff);
    check(staffList.status === 200 && (staffList.body.staff || []).some((s) => Number(s.id) === staffUser),
      'รายชื่อเจ้าหน้าที่ที่กำหนดมีผู้ใช้คนนี้', JSON.stringify(staffList.body));

    console.log('');
    console.log('④ เจ้าหน้าที่ที่ได้รับมอบหมายเปลี่ยนสถานะได้');
    const byStaff = await jput('/api/incidents/' + id, cStaff, { status: 'done' });
    check(byStaff.status === 200, `PUT (เจ้าหน้าที่) → 200 (ได้ ${byStaff.status})`, JSON.stringify(byStaff.body));
    const row4 = await db.prepare('SELECT status FROM disasters WHERE id = ?').get(id);
    check(row4 && row4.status === 'done', 'สถานะเปลี่ยนเป็น done', JSON.stringify(row4 && row4.status));
    const staffView = await jget('/api/incidents?year=2569', cStaff);
    check(staffView.body && staffView.body.canManage === true, 'เจ้าหน้าที่ canManage = true',
      JSON.stringify(staffView.body && staffView.body.canManage));

    console.log('');
    console.log('⑤ ลบได้เฉพาะเจ้าของ/admin');
    const delOther = await jdel('/api/incidents/' + id, cOther);
    check(delOther.status === 403, `ลบรายการคนอื่น → 403 (ได้ ${delOther.status})`, JSON.stringify(delOther.body));
    const delOwner = await jdel('/api/incidents/' + id, cOwner);
    check(delOwner.status === 200, `เจ้าของลบ → 200 (ได้ ${delOwner.status})`, JSON.stringify(delOwner.body));
    const gone = await db.prepare('SELECT id FROM disasters WHERE id = ?').get(id);
    check(!gone, 'รายการถูกลบออกจากฐานแล้ว', JSON.stringify(gone));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (backupStaff === null) {
        await db.prepare("DELETE FROM settings WHERE `key` = 'incident_staff'").run();
      } else {
        await db.prepare("INSERT INTO settings (`key`, value) VALUES ('incident_staff', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)")
          .run(backupStaff);
      }
      for (const id of madeIncidents) {
        try { await db.prepare('DELETE FROM disasters WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      await db.prepare("DELETE FROM disasters WHERE title LIKE 'ทดสอบแจ้งเหตุ%'").run();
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
