'use strict';
/**
 * ทดสอบ "ผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง → บันทึกข้อความเริ่มที่ขั้นที่ 2" (ผู้ใช้สั่ง 1 ธ.ค. 2569)
 *
 * กติกาที่ต้องผ่าน
 *   ① เจ้าหน้าที่ที่มีชื่อในคอลัมน์ขั้นที่ 1 (หน้า + เพิ่มเจ้าหน้าที่ (ลำดับขั้นบันทึกข้อความ))
 *      เขียนบันทึกเอง → chain ข้ามขั้นที่ 1 (ids ว่าง) และเริ่มพิจารณาที่ขั้นที่ 2
 *   ② ช่อง "ส่งบันทึกข้อความถึง" เลือกผู้อนุมัติขั้นที่ 2 → บันทึก next_approver_id = คนที่เลือก
 *   ③ ผู้จัดทำอนุมัติเรื่องของตัวเองไม่ได้ · ผู้อนุมัติขั้นที่ 2 เห็นเป็นงานของตัวเอง (next_level = 2)
 *   ④ สายยังไปต่อขั้นที่ 3 ได้ตามปกติ (ผ่านเรื่อง → อนุมัติขั้นที่ 3 → จบ)
 *   ⑤ ผู้จัดทำทั่วไป (ไม่ใช่ผู้อนุมัติขั้นที่ 1) ยังเริ่มที่ขั้นที่ 1 เหมือนเดิม
 *
 * ใช้: node scripts/test-memo-skip-level1.js
 */
const path = require('path');
const auth = require(path.join(__dirname, '..', 'lib', 'auth.js'));
const simdate = require(path.join(__dirname, '..', 'lib', 'simdate.js'));

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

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
const jpost = async (p, cookie, body) => {
  const res = await fetch(BASE + p, {
    method: 'POST',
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
  const madeMemos = [];
  let backupSetting = null;

  const setSetting = (key, value) => db
    .prepare('INSERT INTO settings (`key`, value) VALUES (?,?) ON DUPLICATE KEY UPDATE value = VALUES(value)')
    .run(key, value);

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, first_name, last_name, position, workplace, role, status,
       user_group, school_code, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzskipl1_${tag}_${Date.now()}`, hash, 'นาย', `ทดสอบ ข้ามขั้น ${tag}`, 'ทดสอบ', `ข้ามขั้น ${tag}`,
      'เจ้าหน้าที่', 'สพป.แพร่ เขต 2', 'staff', 'active', 'office', '',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const sendTo = (id, level) => JSON.stringify([{
    id, title: 'นาย', first_name: 'ทดสอบ', last_name: 'ผู้รับ', name: 'ทดสอบ ผู้รับ', position: 'เจ้าหน้าที่', level,
  }]);

  try {
    const writer = await mkUser('writer');      // มีชื่อในคอลัมน์ขั้นที่ 1 (เป็นผู้อนุมัติของคนอื่น)
    const normal = await mkUser('normal');      // ผู้จัดทำทั่วไป
    const approver1 = await mkUser('approver1');
    const approver2 = await mkUser('approver2');
    const approver3 = await mkUser('approver3');

    const oldRow = await db.prepare("SELECT value FROM settings WHERE `key` = 'memo_approvers'").get();
    backupSetting = oldRow ? oldRow.value : null;
    const per = {
      1: { [String(writer)]: approver1, [String(normal)]: approver1, [String(approver2)]: writer },
      2: { [String(writer)]: approver2, [String(normal)]: approver2 },
      3: { [String(writer)]: approver3, [String(normal)]: approver3 },
    };
    await setSetting('memo_approvers', JSON.stringify({ per }));

    const cWriter = 'sid=' + (await auth.newSession(writer));
    const cNormal = 'sid=' + (await auth.newSession(normal));
    const c2 = 'sid=' + (await auth.newSession(approver2));
    const c3 = 'sid=' + (await auth.newSession(approver3));

    console.log('');
    console.log('① ผู้จัดทำที่มีชื่อในคอลัมน์ขั้นที่ 1 เขียนบันทึกเอง → ข้ามขั้นที่ 1');
    const post = await jpost('/api/memos', cWriter, {
      title: 'ทดสอบข้ามขั้นที่ 1',
      content: 'เนื้อหาทดสอบ',
      date: simdate.todayISO(),
      status: 'submitted',
      send_to: sendTo(approver2, 2),
    });
    check(post.status === 200, `POST /memos (ส่ง) → 200 (ได้ ${post.status})`, JSON.stringify(post.body));
    const memoId = Number(post.body && post.body.id) || 0;
    if (memoId) madeMemos.push(memoId);
    const row = await db.prepare('SELECT approval_chain, next_approver_id, approval_level, status FROM memos WHERE id = ?').get(memoId);
    let chain = [];
    try { chain = JSON.parse((row && row.approval_chain) || '[]'); } catch (e) { chain = []; }
    const lv1 = chain.find((x) => Number(x.level) === 1) || {};
    check(Array.isArray(lv1.ids) && lv1.ids.length === 0, 'chain ขั้นที่ 1 เป็นช่องว่าง (ข้าม)',
      JSON.stringify(chain));
    check(Number(row && row.next_approver_id) === approver2, 'บันทึก next_approver_id = ผู้อนุมัติขั้นที่ 2 ที่เลือก',
      JSON.stringify(row));

    console.log('');
    console.log('② รายการของผู้จัดทำ/ผู้อนุมัติ เห็นขั้นถัดไปถูกต้อง');
    const myList = await jget('/api/memos?mine=1', cWriter);
    const mine = (myList.body && myList.body.memos ? myList.body.memos : []).find((x) => Number(x.id) === memoId);
    check(!!mine, 'ผู้จัดทำเห็นบันทึกของตัวเอง', JSON.stringify(myList.status));
    check(mine && Number(mine.next_level) === 2, 'next_level = 2 (เริ่มที่ขั้นที่ 2)', JSON.stringify(mine && mine.next_level));
    check(mine && Number(mine.start_level) === 2, 'start_level = 2', JSON.stringify(mine && mine.start_level));
    check(mine && Number(mine.required_levels) === 3, 'required_levels = 3 (ยังมีขั้นที่ 3)', JSON.stringify(mine && mine.required_levels));

    const list2 = await jget('/api/memos?status=myapprove', c2);
    const forA2 = (list2.body && list2.body.memos ? list2.body.memos : []).some((x) => Number(x.id) === memoId);
    check(forA2, 'ผู้อนุมัติขั้นที่ 2 เห็นเป็นงานรออนุมัติของตัวเอง', JSON.stringify(list2.status));

    console.log('');
    console.log('③ ผู้จัดทำอนุมัติเรื่องของตัวเองไม่ได้');
    const self = await jput('/api/memos/' + memoId + '/approve', cWriter, {
      mode: 'act', act_choices: ['ทราบ'],
    });
    check(self.status === 403, `ผู้จัดทำกดอนุมัติ → 403 (ได้ ${self.status})`, JSON.stringify(self.body));

    console.log('');
    console.log('④ ผู้อนุมัติขั้นที่ 2 ผ่านเรื่อง → ขั้นที่ 3 → จบ');
    const pass2 = await jput('/api/memos/' + memoId + '/approve', c2, {
      mode: 'pass',
      decide: 'เพื่อโปรดพิจารณา',
      next_approver_id: approver3,
    });
    check(pass2.status === 200, `อนุมัติขั้นที่ 2 (ผ่านเรื่อง) → 200 (ได้ ${pass2.status})`, JSON.stringify(pass2.body));
    const row2 = await db.prepare('SELECT status, approval_level, approval_data FROM memos WHERE id = ?').get(memoId);
    check(row2 && row2.status === 'submitted' && Number(row2.approval_level) === 2,
      'ยังรออนุมัติขั้นที่ 3 (submitted · ขั้น 2)', JSON.stringify(row2 && { s: row2.status, l: row2.approval_level }));

    const done3 = await jput('/api/memos/' + memoId + '/approve', c3, { act_choices: ['ทราบ'] });
    check(done3.status === 200, `อนุมัติขั้นที่ 3 → 200 (ได้ ${done3.status})`, JSON.stringify(done3.body));
    const row3 = await db.prepare('SELECT status FROM memos WHERE id = ?').get(memoId);
    check(row3 && row3.status === 'approved', 'อนุมัติครบทุกขั้นแล้ว', JSON.stringify(row3));

    console.log('');
    console.log('⑤ ผู้จัดทำทั่วไป (ไม่ใช่ผู้อนุมัติขั้นที่ 1) ยังเริ่มที่ขั้นที่ 1');
    const post2 = await jpost('/api/memos', cNormal, {
      title: 'ทดสอบผู้จัดทำทั่วไป',
      content: 'เนื้อหาทดสอบ',
      date: simdate.todayISO(),
      status: 'submitted',
      send_to: sendTo(approver1, 1),
    });
    const memo2 = Number(post2.body && post2.body.id) || 0;
    if (memo2) madeMemos.push(memo2);
    const nList = await jget('/api/memos?mine=1', cNormal);
    const nRow = (nList.body && nList.body.memos ? nList.body.memos : []).find((x) => Number(x.id) === memo2);
    check(post2.status === 200 && !!nRow, `POST /memos (ผู้จัดทำทั่วไป) → 200 (ได้ ${post2.status})`, JSON.stringify(post2.body));
    check(nRow && Number(nRow.next_level) === 1, 'next_level = 1 (เริ่มที่ขั้นที่ 1 ตามเดิม)', JSON.stringify(nRow && nRow.next_level));
    check(nRow && Number(nRow.start_level) === 1, 'start_level = 1', JSON.stringify(nRow && nRow.start_level));
  } catch (e) {
    check(false, 'ทดสอบไม่จบ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : String(e));
  } finally {
    try {
      if (backupSetting === null) {
        await db.prepare("DELETE FROM settings WHERE `key` = 'memo_approvers'").run();
      } else {
        await setSetting('memo_approvers', backupSetting);
      }
      for (const id of madeMemos) {
        try { await db.prepare('DELETE FROM memos WHERE id = ?').run(id); } catch (e) { /* ignore */ }
      }      for (const id of madeUsers) {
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
