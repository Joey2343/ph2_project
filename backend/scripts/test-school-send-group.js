'use strict';
/**
 * โรงเรียนส่งหนังสือถึง "กลุ่มงาน" ใน สพป. (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · ค่าเริ่มต้น = ส่งถึงเจ้าหน้าที่สารบัญเขต → ลงทะเบียนรับ (reg_no มีค่า)
 *   · เลือกกลุ่มงาน → ส่งถึงบุคลากรในกลุ่มนั้นตรง ๆ · ไม่ผ่านสารบัญเขต · ไม่ลงทะเบียนรับ
 *
 * เทสต์สร้างข้อมูลของตัวเองทั้งหมด (กลุ่มงาน · เจ้าหน้าที่ · สารบัญเขต · โรงเรียน)
 * เพื่อให้ผลไม่ขึ้นกับข้อมูลตัวอย่างในฐาน (CI ใช้ฐานใหม่ที่มีแค่ admin)
 *
 * ใช้: node scripts/test-school-send-group.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_CODE = '99000811';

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
  const GROUP = `ทดสอบกลุ่มส่งหนังสือ ${stamp}`;
  const madeUsers = [];
  const madeDocs = [];
  let clerkUserId = 0;

  const mkUser = async (tag, group, workplace, schoolCode) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsgrp_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ กลุ่มส่ง ${tag}`, 'เจ้าหน้าที่',
      workplace, 'staff', 'active', group, schoolCode || '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const post = async (cookie, fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const res = await fetch(BASE + '/api/documents', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: fd,
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };

  const recips = async (docId) =>
    db.prepare(`SELECT r.user_id, u.workplace, COALESCE(u.user_group, 'office') AS ug
                  FROM document_recipients r JOIN users u ON u.id = r.user_id
                 WHERE r.document_id = ?`).all(docId);

  try {
    // ── ข้อมูลของเทสต์เอง ──
    const staffA = await mkUser('a', 'office', GROUP);
    const staffB = await mkUser('b', 'office', GROUP);
    const clerk = await mkUser('clerk', 'office', `กลุ่มสารบัญเขตทดสอบ ${stamp}`);
    clerkUserId = clerk;
    const schoolId = await mkUser('school', 'school', `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`, SCHOOL_CODE);

    // ให้ "เจ้าหน้าที่สารบัญเขต" มีคนของเทสต์อยู่ในรายชื่อด้วย (ฐาน CI อาจยังไม่มีใคร)
    await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')").run(clerk);

    const cookie = 'sid=' + (await auth.newSession(schoolId));

    console.log('');
    console.log('① เลือกกลุ่มงาน → ส่งถึงบุคลากรในกลุ่มนั้นตรง ๆ');
    const r1 = await post(cookie, {
      doc_type: 'outgoing', doc_no: 'ทดสอบ/ส่งกลุ่ม/1', title: 'ทดสอบส่งถึงกลุ่มงาน',
      from_org: `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`, to_org: 'กลุ่ม:' + GROUP,
      date: '2026-12-04', body_text: 'เนื้อหา', sender_type: 'school',
    });
    const docId = Number(r1.body && r1.body.id);
    if (docId) madeDocs.push(docId);
    check(r1.status === 200 && docId > 0, 'บันทึกหนังสือสำเร็จ', JSON.stringify(r1.body).slice(0, 200));

    const row = docId ? await db.prepare('SELECT reg_no, is_registered, to_org FROM documents WHERE id = ?').get(docId) : null;
    check(!!row, 'พบหนังสือที่บันทึก');
    check(row && String(row.reg_no || '') === '', 'ไม่ลงทะเบียนรับ (ไม่มีเลขหนังสือรับ)', JSON.stringify(row && row.reg_no));
    check(row && Number(row.is_registered) === 0, 'is_registered = 0', JSON.stringify(row && row.is_registered));

    const list = docId ? await recips(docId) : [];
    const gotIds = list.map((r) => Number(r.user_id)).sort((a, b) => a - b);
    const wantIds = [staffA, staffB].sort((a, b) => a - b);
    check(JSON.stringify(gotIds) === JSON.stringify(wantIds),
      'ผู้รับ = บุคลากรทุกคนในกลุ่มงานนั้น', JSON.stringify({ got: gotIds, want: wantIds }));
    check(list.every((r) => String(r.workplace) === GROUP),
      'ผู้รับเป็นของกลุ่มงานที่เลือกเท่านั้น', JSON.stringify(list.map((r) => r.workplace)));
    check(list.every((r) => String(r.ug) !== 'school'),
      'ไม่มีผู้รับฝั่งสถานศึกษาปนเข้ามา', JSON.stringify(list.map((r) => r.ug)));
    check(!gotIds.includes(clerk),
      'ไม่ผ่านเจ้าหน้าที่สารบัญเขต (สารบัญเขตไม่อยู่ในรายชื่อผู้รับ)',
      JSON.stringify({ got: gotIds, clerk }));

    console.log('');
    console.log('② ไม่เลือก (ค่าเริ่มต้น) → ส่งถึงเจ้าหน้าที่สารบัญเขต · ยังไม่ออกเลขหนังสือรับ (รอลงทะเบียน)');
    const r2 = await post(cookie, {
      doc_type: 'outgoing', doc_no: 'ทดสอบ/ส่งกลุ่ม/2', title: 'ทดสอบส่งถึงสารบัญเขต',
      from_org: `${SCHOOL_CODE} โรงเรียนทดสอบส่งกลุ่ม`,
      to_org: 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2',
      date: '2026-12-04', body_text: 'เนื้อหา', sender_type: 'school',
    });
    const docId2 = Number(r2.body && r2.body.id);
    if (docId2) madeDocs.push(docId2);
    check(r2.status === 200 && docId2 > 0, 'บันทึกหนังสือสำเร็จ', JSON.stringify(r2.body).slice(0, 200));

    const row2 = docId2 ? await db.prepare('SELECT reg_no, is_registered FROM documents WHERE id = ?').get(docId2) : null;
    check(!!row2 && String(row2.reg_no || '').trim() === '', 'ยังไม่มีเลขหนังสือรับก่อนลงทะเบียน (ผู้ใช้สั่ง 17 ธ.ค. 2569)',
      JSON.stringify(row2 && row2.reg_no));
    check(!!row2 && Number(row2.is_registered) === 0, 'is_registered = 0 จนกว่าเจ้าหน้าที่สารบัญเขตจะลงทะเบียนรับ',
      JSON.stringify(row2 && row2.is_registered));

    const allClerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'office'").all())
      .map((r) => Number(r.user_id)).sort((a, b) => a - b);
    const list2 = docId2 ? await recips(docId2) : [];
    const got2 = list2.map((r) => Number(r.user_id)).sort((a, b) => a - b);
    check(allClerks.length > 0 && JSON.stringify(got2) === JSON.stringify(allClerks),
      'ผู้รับ = เจ้าหน้าที่สารบัญเขต', JSON.stringify({ got: got2, want: allClerks }));
    check(got2.includes(clerk), 'ในรายชื่อผู้รับมีเจ้าหน้าที่สารบัญเขตของเทสต์', JSON.stringify({ got: got2, clerk }));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }
      if (clerkUserId) {
        try { await db.prepare("DELETE FROM document_staff WHERE staff_type = 'office' AND user_id = ?").run(clerkUserId); } catch (e) { /* ignore */ }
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
