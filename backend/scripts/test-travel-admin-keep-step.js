'use strict';
/**
 * admin แก้ไขคำขอไปราชการแล้ว "คงขั้นตอนเดิม" (ผู้ใช้สั่ง 6 ธ.ค. 2569)
 *   · pending ขั้น 0/1 → ยัง pending ขั้นเดิม
 *   · approved → ยัง approved (ขั้นครบ)
 *   · returned → **ยัง returned + เก็บเหตุผลที่ให้แก้** (ไม่ resubmit)
 *   · เจ้าของแก้ returned เอง → กลับเป็น pending ตามเดิม (ส่งเข้าสายใหม่)
 *
 * ใช้: node scripts/test-travel-admin-keep-step.js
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
  const madeRows = [];
  const madeUsers = [];

  const mkUser = async (tag) => {
    const hash = await auth.hashPassword('Test1234**');
    const info = await db.prepare(`INSERT INTO users
      (username, password_hash, title, full_name, position, workplace, role, status,
       user_group, created_at, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      `zzkeep_${tag}_${stamp}`, hash, 'นาย', `ทดสอบ คงขั้น ${tag}`, 'เจ้าหน้าที่',
      'กลุ่มทดสอบคงขั้น', 'staff', 'active', 'office',
      '2026-10-01 09:00:00', '2026-10-01 09:00:00'
    );
    const id = Number(info.insertId);
    madeUsers.push(id);
    return id;
  };

  const note = JSON.stringify({ choices: ['ควรอนุญาต'], reasonMap: {} });
  const mk = async (tag, status, level, ownerId, revision) => {
    const info = await db.prepare(`INSERT INTO travel_requests
      (travel_no, user_id, title, destination, date_from, date_to, days, budget, detail, status,
       approval_level, approval_data, form_data, created_at, revision_note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'ทดสอบ/คงขั้น/' + tag + '/' + stamp, ownerId, `ทดสอบคงขั้น ${tag} ${stamp}`, 'อ.ลอง', '2026-12-08', '2026-12-08', 1, 0, '',
      status, level,
      JSON.stringify([
        { level: 1, by: ownerId, name: 'ผู้ทดสอบ', title: 'นาย', position: 'เจ้าหน้าที่', at: '2026-12-06 09:00:00', note },
      ]),
      JSON.stringify({ dates: ['2026-12-08'], companions: 0, expense_type: 'none' }),
      '2026-12-06 08:00:00', revision || null
    );
    const id = Number(info.insertId);
    madeRows.push(id);
    return id;
  };

  const put = async (cookie, id, tag) => {
    const res = await fetch(BASE + '/api/travel/' + id, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        travel_subject: `ทดสอบคงขั้น ${tag} ${stamp} (แก้)`,
        destination: 'อ.ลอง', date_from: '2026-12-08', date_to: '2026-12-08',
        form_data: { dates: ['2026-12-08'], companions: 0 },
      }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  try {
    const owner = await mkUser('owner');
    const admin = await db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const cAdmin = 'sid=' + (await auth.newSession(admin.id));
    const cOwner = 'sid=' + (await auth.newSession(owner));

    console.log('');
    console.log('① แก้ไขแล้วขั้นตอนไม่เปลี่ยน (pending 0 / pending 1 / approved)');
    for (const [tag, status, level] of [['p0', 'pending', 0], ['p1', 'pending', 1], ['ap', 'approved', 2]]) {
      const id = await mk(tag, status, level, owner);
      const r = await put(cAdmin, id, tag);
      const row = await db.prepare('SELECT status, approval_level FROM travel_requests WHERE id = ?').get(id);
      check(r.status === 200 && row.status === status && Number(row.approval_level) === level,
        `${status}/${level} → ยังเป็น ${row && row.status}/${row && row.approval_level}`,
        JSON.stringify(r.body).slice(0, 160));
    }

    console.log('');
    console.log('② admin แก้รายการที่ "ส่งกลับเพื่อแก้ไข" → ยังเป็น returned (ไม่ resubmit)');
    const idRet = await mk('ret', 'returned', 0, owner, 'กรุณาแก้สถานที่');
    const r2 = await put(cAdmin, idRet, 'ret');
    const rowRet = await db.prepare('SELECT status, approval_level, revision_note FROM travel_requests WHERE id = ?').get(idRet);
    check(r2.status === 200, 'PUT สำเร็จ', JSON.stringify(r2.body).slice(0, 160));
    check(rowRet && rowRet.status === 'returned', 'สถานะยังเป็น returned', JSON.stringify(rowRet && rowRet.status));
    check(rowRet && String(rowRet.revision_note || '').includes('กรุณาแก้สถานที่'), 'ยังเก็บเหตุผลที่ให้แก้ไว้',
      JSON.stringify(rowRet && rowRet.revision_note));
    check(r2.body && r2.body.resubmitted !== true, 'ไม่รายงานว่าส่งคำขอใหม่', JSON.stringify(r2.body && r2.body.resubmitted));

    console.log('');
    console.log('③ เจ้าของแก้ returned เอง → กลับเป็น pending (พฤติกรรมเดิม)');
    const idRet2 = await mk('ret2', 'returned', 0, owner, 'แก้ด้วย');
    const r3 = await put(cOwner, idRet2, 'ret2');
    const rowRet2 = await db.prepare('SELECT status, revision_note FROM travel_requests WHERE id = ?').get(idRet2);
    check(r3.status === 200 && rowRet2.status === 'pending', 'สถานะกลับเป็น pending',
      JSON.stringify({ status: rowRet2 && rowRet2.status, body: r3.body }));
    check(rowRet2 && rowRet2.revision_note === null, 'ล้างเหตุผลที่ให้แก้แล้ว', JSON.stringify(rowRet2 && rowRet2.revision_note));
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
