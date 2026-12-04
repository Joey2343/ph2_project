'use strict';
/**
 * ทดสอบ "หนังสือรับ" ของเจ้าหน้าที่ สพป. แยก 2 แท็บ (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   source=school → หนังสือที่ส่งมาจากบัญชีฝั่งสถานศึกษา
 *   source=office → หนังสือภายในเขต (เจ้าหน้าที่ สพป. ส่งถึงกัน/ถึงกลุ่มงาน)
 *
 * ใช้: node scripts/test-incoming-source-tabs.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SCHOOL_A = '99000701';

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

  const madeUsers = [];
  const madeDocs = [];

  const mkUser = async (tag, group, code) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzsrc_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ แท็บ ${tag}`, 'เจ้าหน้าที่',
      code ? `${code} โรงเรียนทดสอบ` : 'สพป.แพร่ เขต 2', 'staff', 'active', group, code || '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const mkDoc = async (fields, recipients) => {
    const info = await db.prepare(`INSERT INTO documents
      (doc_type, doc_no, title, from_org, to_org, date, created_by, sender_type, school_code, body_text, created_at, is_dispatch, is_registered)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fields.doc_type || 'outgoing', fields.doc_no, fields.title, fields.from_org, fields.to_org,
      '2026-12-03', fields.created_by, fields.sender_type || 'office', fields.school_code || '',
      'เนื้อหา', '2026-12-03 09:00:00', Number(fields.is_dispatch) ? 1 : 0, Number(fields.is_registered) ? 1 : 0
    );
    const id = Number(info.insertId);
    madeDocs.push(id);
    for (const uid of recipients || []) {
      await db.prepare('INSERT INTO document_recipients (document_id, user_id) VALUES (?,?)').run(id, uid);
    }
    return id;
  };

  const idsOf = async (p, cookie) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    return (body.documents || []).map((d) => Number(d.id));
  };

  /** ดึงแถวของหนังสือ 1 ฉบับจากรายการ */
  const jgetDoc = async (p, cookie, id) => {
    const res = await fetch(BASE + p, { headers: { Cookie: cookie } });
    const body = await res.json().catch(() => ({}));
    return (body.documents || []).find((d) => Number(d.id) === Number(id)) || null;
  };

  try {
    const office = await mkUser('office', 'office', '');
    const school = await mkUser('school', 'school', SCHOOL_A);

    const fromSchool = await mkDoc({
      doc_no: 'ทดสอบ/จากโรงเรียน/1', title: 'ทดสอบหนังสือจากสถานศึกษา',
      from_org: `${SCHOOL_A} โรงเรียนทดสอบ`, to_org: 'สพป.แพร่ เขต 2',
      created_by: school, sender_type: 'school', school_code: SCHOOL_A,
    }, [office]);
    const internal = await mkDoc({
      doc_no: 'ทดสอบ/ภายใน/1', title: 'ทดสอบหนังสือภายในเขต',
      from_org: 'สพป.แพร่ เขต 2', to_org: 'กลุ่ม:กลุ่มอำนวยการ',
      created_by: office, sender_type: 'office',
    }, [office]);
    // หนังสือที่ส่งผ่าน "✉ ส่งไปรณีย์ภายในเขต" (is_dispatch = 1) — ต้องเห็นในแท็บ "ภายในเขต"
    const postal = await mkDoc({
      doc_no: 'ทดสอบ/ไปรณีย์/1', title: 'ทดสอบหนังสือไปรณีย์ภายในเขต',
      from_org: 'สพป.แพร่ เขต 2', to_org: 'กลุ่ม:กลุ่มอำนวยการ',
      created_by: office, sender_type: 'office', is_dispatch: 1,
    }, [office]);

    const cookie = 'sid=' + (await auth.newSession(office));

    console.log('');
    console.log('① source=school → เฉพาะหนังสือจากสถานศึกษา');
    const schoolIds = await idsOf('/api/my-incoming?source=school', cookie);
    check(schoolIds.includes(fromSchool), 'มีหนังสือจากสถานศึกษา', JSON.stringify(schoolIds.slice(0, 5)));
    check(!schoolIds.includes(internal), 'ไม่มีหนังสือภายในเขต', JSON.stringify(schoolIds.slice(0, 5)));

    console.log('');
    console.log('② source=office → เฉพาะหนังสือที่ส่งผ่าน "✉ ส่งไปรณีย์ภายในเขต"');
    const officeIds = await idsOf('/api/my-incoming?source=office', cookie);
    check(officeIds.includes(postal), 'มีหนังสือที่ส่งไปรณีย์ภายในเขต', JSON.stringify(officeIds.slice(0, 5)));
    check(!officeIds.includes(internal), 'ไม่เอาหนังสือภายในเขตที่ไม่ได้ส่งไปรณีย์', JSON.stringify(officeIds.slice(0, 5)));
    check(!officeIds.includes(fromSchool), 'ไม่เอาหนังสือจากสถานศึกษา (เช่นในทะเบียนหนังสือรับ)', JSON.stringify(officeIds.slice(0, 5)));

    console.log('');
    console.log('③ ไม่ส่ง source → เห็นทั้งสองแบบ (พฤติกรรมเดิม)');
    const allIds = await idsOf('/api/my-incoming', cookie);
    check(allIds.includes(fromSchool) && allIds.includes(internal) && allIds.includes(postal),
      'เห็นครบทั้ง 3 ฉบับ', JSON.stringify({ n: allIds.length }));

    console.log('');
    console.log('④ หนังสือภายในเขตที่ "ฉันเป็นคนส่ง" → อ่านแล้วอัตโนมัติ (ผู้ใช้สั่ง 4 ธ.ค. 2569)');
    {
      const otherStaff = await mkUser('other', 'office', '');
      // ผู้ใช้ office ส่งหนังสือ (ไปรณีย์ภายในเขต) ถึง "คนอื่น" (ตัวเองไม่ใช่ผู้รับ)
      const sent = await mkDoc({
        doc_no: 'ทดสอบ/ส่งเอง/1', title: 'ทดสอบหนังสือที่ฉันส่งเอง',
        from_org: 'สพป.แพร่ เขต 2', to_org: 'กลุ่ม:กลุ่มอำนวยการ',
        created_by: office, sender_type: 'office', is_dispatch: 1,
      }, [otherStaff]);

      const mine = await jgetDoc('/api/my-incoming?source=office', cookie, sent);
      check(!!mine, 'ผู้ส่งเห็นหนังสือที่ตัวเองส่งในรายการ', JSON.stringify(mine));
      check(mine && Number(mine.is_read) === 1, 'สถานะของ "คนส่ง" = อ่านแล้ว', JSON.stringify(mine && mine.is_read));

      const cOther = 'sid=' + (await auth.newSession(otherStaff));
      const theirs = await jgetDoc('/api/my-incoming?source=office', cOther, sent);
      check(theirs && Number(theirs.is_read) === 0, 'ผู้รับ (ไม่ใช่คนส่ง) ยังเป็น "ใหม่"',
        JSON.stringify(theirs && theirs.is_read));
    }

    console.log('');
    console.log('⑤ หนังสือจากสถานศึกษาที่ "ลงทะเบียนรับแล้ว" → ไม่เข้าแท็บภายในเขต');
    {
      await db.prepare('UPDATE documents SET is_registered = 1, reg_no = ? WHERE id = ?')
        .run('ทดสอบ-เลขรับ-1', fromSchool);

      const afterOffice = await idsOf('/api/my-incoming?source=office', cookie);
      check(!afterOffice.includes(fromSchool), 'ไม่แสดงในแท็บหนังสือรับภายในเขต',
        JSON.stringify(afterOffice.slice(0, 6)));

      const stillSchool = await idsOf('/api/my-incoming?source=school', cookie);
      check(stillSchool.includes(fromSchool), 'ยังเห็นในแท็บจากสถานศึกษา',
        JSON.stringify(stillSchool.slice(0, 6)));
    }
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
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
