'use strict';
/**
 * ตรวจฐานข้อมูลสำหรับ scripts/incident-scan.sh (อ่านอย่างเดียว ไม่แก้ข้อมูล)
 *
 * ตรวจ:
 *   · บัญชีผู้ดูแลระบบ (admin) ทั้งหมด + ใครถูกสร้างภายใน 7 วัน
 *   · จำนวน session ที่ใช้งานอยู่
 *   · trigger / event ที่อาจถูกฝังไว้ในฐานข้อมูล (ระบบนี้ปกติไม่มี)
 *
 * ใช้: node scripts/incident-db-check.js
 * ผลลัพธ์เป็นบรรทัด key=value ให้ shell อ่านต่อ (ไม่พิมพ์รหัสผ่าน/ข้อความลับ)
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const db = require('../db');

function clean(v) {
  return String(v == null ? '' : v).replace(/[|\r\n]/g, ' ').slice(0, 160);
}

async function safeAll(sql) {
  try { return await db.prepare(sql).all(); } catch (e) { return null; }
}

(async () => {
  try {
    await db.init();
    const admins = await db.prepare(
      "SELECT id, username, status, created_at FROM users WHERE role = 'admin' ORDER BY id"
    ).all();
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    console.log('DB_OK=1');
    for (const a of admins) {
      const t = Date.parse(String(a.created_at || '').replace(' ', 'T'));
      const recent = Number.isFinite(t) && t >= cutoff ? '1' : '0';
      console.log(`ADMIN=${clean(a.username)}|${clean(a.status)}|${clean(a.created_at)}|${recent}|${clean(a.id)}`);
    }
    let sess = null;
    try { sess = await db.prepare('SELECT COUNT(*) AS c FROM sessions').get(); } catch (e) { sess = null; }
    console.log(`SESSIONS=${sess ? Number(sess.c) || 0 : -1}`);

    const triggers = await safeAll('SHOW TRIGGERS');
    if (triggers) {
      console.log(`TRIGGERS=${triggers.length}`);
      for (const t of triggers.slice(0, 20)) {
        const tbl = t.Table || t.table || '';
        const name = t.Trigger || t.trigger || '';
        console.log(`TRIGGER=${clean(tbl)}|${clean(name)}`);
      }
    } else {
      console.log('TRIGGERS=-1');
    }

    const events = await safeAll('SHOW EVENTS');
    if (events) {
      console.log(`EVENTS=${events.length}`);
      for (const ev of events.slice(0, 20)) {
        console.log(`EVENT=${clean(ev.Name || ev.name || '')}`);
      }
    } else {
      console.log('EVENTS=-1');
    }

    try { await db.close(); } catch (e) { /* ignore */ }
    process.exit(0);
  } catch (e) {
    console.log('DB_OK=0');
    console.log('DB_ERR=' + clean(e && e.message ? e.message : e));
    try { await db.close(); } catch (err) { /* ignore */ }
    process.exit(0);
  }
})();
