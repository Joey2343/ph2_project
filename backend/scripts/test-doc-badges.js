'use strict';
/**
 * ป้ายแจ้งเตือนรายแท็บของเมนูหนังสือราชการ — GET /doc-badges (ผู้ใช้สั่ง 8 ธ.ค. 2569)
 *   · incoming_school / incoming_office = หนังสือรับที่ยังไม่อ่าน (แยกแท็บย่อย)
 *   · incoming = ผลรวม
 *   · outgoing = หนังสือส่งที่ถูกส่งกลับให้แก้ไข
 *   · incoming_reg = หนังสือโรงเรียนที่ยังไม่ลงทะเบียน (เฉพาะสารบัญเขต/admin)
 *   · อ่านแล้ว → ตัวเลขลดลง
 *
 * ใช้: node scripts/test-doc-badges.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_CODE = '99000931';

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
  const madeDocs = [];
  let clerkId = 0;

  const mkUser = async (tag, group, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzdbadge_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ ป้าย ${tag}`, 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'กลุ่มทดสอบป้าย', 'staff', 'active', group, code || '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (fields, recips, readFlags) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code,
       body_text, created_at, is_dispatch, is_registered, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fields.doc_type || 'outgoing', fields.doc_no || '', fields.title,
      fields.from_org || '-', fields.to_org || '-', '2026-12-08', fields.created_by,
      fields.sender_type || 'office', fields.school_code || '', 'เนื้อหา', '2026-12-08 09:00:00',
      fields.is_dispatch ? 1 : 0, fields.is_registered ? 1 : 0, fields.status || 'received'
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    for (let i = 0; i < recips.length; i += 1) {
      await db.prepare('INSERT INTO document_recipients (document_id, user_id, is_read) VALUES (?,?,?)')
        .run(id, recips[i], readFlags && readFlags[i] ? 1 : 0);
    }
    return id;
  };

  const badges = async (cookie) => {
    const res = await fetch(BASE + '/api/doc-badges', { headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const staff = await mkUser('staff', 'office', '');
    const school = await mkUser('school', 'school', SCHOOL_CODE);
    const clerk = await mkUser('clerk', 'office', '');
    clerkId = clerk;
    await db.prepare("INSERT INTO document_staff (staff_type, user_id, school_code) VALUES ('office', ?, '')").run(clerk);

    // หนังสือจากโรงเรียน (ยังไม่อ่าน) + หนังสือภายในเขตที่ส่งถึงเรา (ยังไม่อ่าน)
    const fromSchool = await mkDoc({
      title: `ทดสอบป้าย จากโรงเรียน ${stamp}`, from_org: `${SCHOOL_CODE} โรงเรียนทดสอบ`,
      created_by: school, sender_type: 'school', school_code: SCHOOL_CODE,
    }, [staff, clerk]);
    const dispatch = await mkDoc({
      title: `ทดสอบป้าย ภายในเขต ${stamp}`, created_by: school,
      sender_type: 'office', is_dispatch: 1,
    }, [staff]);
    // หนังสือที่อ่านแล้ว → ต้องไม่ถูกนับ
    await mkDoc({
      title: `ทดสอบป้าย อ่านแล้ว ${stamp}`, created_by: school,
      sender_type: 'office', is_dispatch: 1,
    }, [staff], [1]);
    // หนังสือส่งที่ถูกส่งกลับ (ของเรา)
    await mkDoc({
      title: `ทดสอบป้าย ส่งกลับ ${stamp}`, created_by: staff, sender_type: 'office', status: 'returned',
    }, []);

    const cStaff = 'sid=' + (await auth.newSession(staff));

    console.log('');
    console.log('① ป้ายหนังสือรับ (แยกแท็บย่อย) + หนังสือส่งที่ถูกส่งกลับ');
    const b1 = await badges(cStaff);
    check(b1.status === 200, '/doc-badges ตอบ 200', String(b1.status));
    check(Number(b1.body.incoming_school) >= 1, 'incoming_school ≥ 1', JSON.stringify(b1.body));
    check(Number(b1.body.incoming_office) >= 1, 'incoming_office ≥ 1', JSON.stringify(b1.body));
    check(Number(b1.body.incoming) === Number(b1.body.incoming_school) + Number(b1.body.incoming_office),
      'incoming = ผลรวม 2 แท็บย่อย', JSON.stringify(b1.body));
    check(Number(b1.body.outgoing) >= 1, 'outgoing ≥ 1 (มีฉบับถูกส่งกลับ)', JSON.stringify(b1.body));
    check(Number(b1.body.incoming_reg) === 0, 'ผู้ใช้ทั่วไปไม่เห็นป้ายทะเบียนหนังสือรับ', JSON.stringify(b1.body.incoming_reg));

    console.log('');
    console.log('② อ่านหนังสือแล้ว → ตัวเลขลดลง');
    const before = Number(b1.body.incoming_school);
    const mark = await fetch(BASE + '/api/document-recipients/' + fromSchool + '/read', {
      method: 'PUT', headers: { Cookie: cStaff },
    });
    check(mark.status === 200, 'ทำเครื่องหมายอ่านแล้วสำเร็จ', String(mark.status));
    const b2 = await badges(cStaff);
    check(Number(b2.body.incoming_school) === before - 1, 'incoming_school ลดลง 1',
      JSON.stringify({ before, after: b2.body.incoming_school }));

    console.log('');
    console.log('③ เจ้าหน้าที่สารบัญเขตเห็นป้าย "ทะเบียนหนังสือรับ" (หนังสือในกล่องของตนที่ยังไม่ลงทะเบียน)');
    const cClerk = 'sid=' + (await auth.newSession(clerk));
    const b3 = await badges(cClerk);
    check(Number(b3.body.incoming_reg) >= 1, 'incoming_reg ≥ 1', JSON.stringify(b3.body.incoming_reg));

    // ลงทะเบียนหนังสือของโรงเรียน → ป้ายต้องลดลง 1
    await db.prepare('UPDATE documents SET is_registered = 1, reg_no = ? WHERE id = ?').run('ทดสอบ-' + stamp, fromSchool);
    const b4 = await badges(cClerk);
    check(Number(b4.body.incoming_reg) === Number(b3.body.incoming_reg) - 1, 'ลงทะเบียนแล้วป้ายลดลง 1',
      JSON.stringify({ before: b3.body.incoming_reg, after: b4.body.incoming_reg }));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (clerkId) {
        try { await db.prepare("DELETE FROM document_staff WHERE staff_type = 'office' AND user_id = ?").run(clerkId); } catch (e) { /* ignore */ }
      }
      for (const id of madeDocs) {
        try { await db.prepare('DELETE FROM document_recipients WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM document_school_targets WHERE document_id = ?').run(id); } catch (e) { /* ignore */ }
        try { await db.prepare('DELETE FROM documents WHERE id = ?').run(id); } catch (e) { /* ignore */ }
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
