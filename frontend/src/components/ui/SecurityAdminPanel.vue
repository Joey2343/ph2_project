<script setup>
/**
 * SecurityAdminPanel — แท็บ "🛡️ ความปลอดภัย & สำรองข้อมูล" (admin เท่านั้น)
 *
 * รวมปุ่มใช้งานสคริปต์ใน scripts/ โดยไม่ต้องพิมพ์คำสั่ง:
 *   · สำรองข้อมูลทันที            → scripts/backup.sh --label manual-ui
 *   · ตรวจความปลอดภัย (ไฟล์)      → scripts/security-check.sh
 *   · ตรวจเว็บจริง (HTTPS)        → scripts/security-check.sh --url <site>
 *   · ตรวจเหตุฉุกเฉิน             → scripts/incident-scan.sh (ไฟล์/โปรเซส/เครือข่าย/cron/DB)
 *   · ย้อนกลับระบบ (rollback)     → scripts/rollback.sh --snapshot ... --all/--data-only/--code-only
 *   · ล้างเซสชันเครื่องอื่น        → DELETE FROM sessions (คงเซสชันปัจจุบัน)
 *
 * API ทั้งหมดเป็น /maintenance/* และตรวจสิทธิ์ admin ที่ฝั่งเซิร์ฟเวอร์
 */
import { ref, computed, onMounted } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';

const loading = ref(false);
const loadError = ref('');
const status = ref({
  dryRun: false, siteUrl: '', backups: [], latestBackup: '', report: '', incidentReport: '',
  manifestExists: false, scripts: { backup: false, rollback: false, securityCheck: false, incidentScan: false },
  busy: null, platform: '',
});

const busyAction = ref('');
const output = ref(null); // { title, ok, message, text, at }
const snapshot = ref('latest');
const mode = ref('all');
const withEnv = ref(false);
const confirmed = ref(false);

const backups = computed(() => status.value.backups || []);
const totalBackupBytes = computed(() => backups.value.reduce((s, b) => s + (Number(b.sizeBytes) || 0), 0));
const serverBusy = computed(() => !!(status.value && status.value.busy));
const anyBusy = computed(() => !!busyAction.value || serverBusy.value);
const noBackups = computed(() => backups.value.length === 0);
const canRollback = computed(() =>
  !!snapshot.value && !!mode.value && confirmed.value && !anyBusy.value && status.value.scripts.rollback,
);

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
  return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}
function fmtTime(v) {
  if (!v) return '-';
  return String(v).replace('T', ' ').slice(0, 19);
}
function shortSha(v) {
  return v ? String(v).slice(0, 10) : '-';
}

async function loadStatus() {
  loading.value = true;
  loadError.value = '';
  try {
    const d = await api.get('/maintenance/status');
    status.value = d || status.value;
    if (!snapshot.value || (snapshot.value !== 'latest' && !(d.backups || []).some((b) => b.name === snapshot.value))) {
      snapshot.value = d.latestBackup || 'latest';
    }
  } catch (e) {
    loadError.value = e.message || 'โหลดสถานะไม่สำเร็จ';
  } finally {
    loading.value = false;
  }
}

function showResult(title, res) {
  const r = res && res.result ? res.result : null;
  const parts = [];
  if (r) {
    if (r.stdout) parts.push(r.stdout.trim());
    if (r.stderr) parts.push('--- STDERR ---\n' + r.stderr.trim());
    if (r.timedOut) parts.push('(หมดเวลารอการทำงาน)');
    if (r.durationMs) parts.push('ใช้เวลา ' + (Number(r.durationMs) / 1000).toFixed(1) + ' วินาที');
    if (r.dryRun) parts.push('(โหมดทดสอบ dry-run — ไม่ได้รันสคริปต์จริง)');
  }
  if (!parts.length && res && res.message) parts.push(res.message);
  output.value = {
    title,
    ok: !!(res && res.ok),
    message: (res && res.message) || '',
    text: parts.join('\n'),
    at: new Date().toLocaleTimeString('th-TH'),
  };
}

/** ชื่อโฟลเดอร์ชุดสำรองตามเวลาที่แสดงในหน้าต่างยืนยัน (รูปแบบเดียวกับ scripts/backup.sh) */
function backupFolderPreview() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp =
    d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' +
    p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  return stamp + '-manual-ui';
}

/** รายการไฟล์ที่จะถูกสร้างในชุดสำรอง */
function backupFilesPreview() {
  return [
    { name: 'db.sql.gz', desc: 'ฐานข้อมูล MariaDB ทั้งหมด' },
    { name: 'uploads.tar.gz', desc: 'ไฟล์อัปโหลดทั้งหมด (backend/public/uploads)' },
    { name: 'public_html.tar.gz', desc: 'ไฟล์เว็บหน้าเว็บ' },
    { name: 'backend.env', desc: 'สำเนา backend/.env (สิทธิ์ 600)' },
    { name: 'meta.env', desc: 'ข้อมูลวันที่, label, commit, ชื่อฐานข้อมูล' },
    { name: 'SHA256SUMS', desc: 'ค่า hash ตรวจสอบไฟล์สำรอง' },
    { name: 'code-<commit>.tar.gz', desc: 'โค้ด commit ก่อนหน้า (ถ้ามี)' },
  ];
}

async function runBackup() {
  if (anyBusy.value) return;
  const folder = backupFolderPreview();
  const files = backupFilesPreview();
  const ok = await UI.confirm(
    `ยืนยันการสำรองข้อมูลหรือไม่?\n\n` +
      `📁 ชื่อชุดสำรอง: ${folder}\n` +
      `📂 เก็บไว้ที่: ~/p2-backups/${folder}/\n\n` +
      `📄 ไฟล์ที่จะสำรองข้อมูล:\n` +
      files.map((f) => `• ${f.name} — ${f.desc}`).join('\n') +
      `\n\nข้อมูลจะถูกสำรองทั้งฐานข้อมูล ไฟล์อัปโหลด ไฟล์เว็บ และค่า config`,
    { okText: '💾 ยืนยันสำรองข้อมูล' },
  );
  if (!ok) return;
  busyAction.value = 'backup';
  try {
    const res = await api.post('/maintenance/backup', {});
    showResult('สำรองข้อมูล', res);
    UI.toast(res.message, res.ok ? undefined : 'error');
    await loadStatus();
  } catch (e) {
    showResult('สำรองข้อมูล', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

async function runSecurityCheck(online) {
  if (anyBusy.value) return;
  busyAction.value = online ? 'check-online' : 'check-offline';
  try {
    const res = await api.post('/maintenance/security-check', { online: !!online });
    showResult(online ? 'ตรวจความปลอดภัย (เว็บจริง)' : 'ตรวจความปลอดภัย (ไฟล์ในเซิร์ฟเวอร์)', res);
    UI.toast(res.message, res.ok ? undefined : 'error');
    await loadStatus();
  } catch (e) {
    showResult('ตรวจความปลอดภัย', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

async function runIncidentScan() {
  if (anyBusy.value) return;
  busyAction.value = 'incident-scan';
  try {
    const res = await api.post('/maintenance/incident-scan', {});
    showResult('ตรวจเหตุฉุกเฉิน', res);
    UI.toast(res.message, res.ok ? undefined : 'error');
    await loadStatus();
  } catch (e) {
    showResult('ตรวจเหตุฉุกเฉิน', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

async function clearSessions() {
  if (anyBusy.value) return;
  const ok = await UI.confirm(
    'ต้องการออกจากระบบทุกเครื่องอื่นหรือไม่?\nเครื่องนี้ยังใช้งานต่อได้ แต่ผู้ใช้คนอื่นจะต้องล็อกอินใหม่ทั้งหมด',
    { danger: true, okText: '🚪 ออกจากระบบทุกเครื่องอื่น' },
  );
  if (!ok) return;
  busyAction.value = 'clear-sessions';
  try {
    const res = await api.post('/maintenance/clear-sessions', {});
    showResult('ล้างเซสชันเครื่องอื่น', { ok: true, message: res.message, result: { stdout: res.message } });
    UI.toast(res.message);
  } catch (e) {
    showResult('ล้างเซสชันเครื่องอื่น', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

async function runRollback() {
  if (!canRollback.value) return;
  if (withEnv.value) {
    const okEnv = await UI.confirm(
      'คุณติ๊ก "คืนค่า backend/.env เดิม" ไว้ — ถ้าเพิ่งเปลี่ยนรหัสฐานข้อมูล ระบบจะกลับไปใช้รหัสเดิมและเชื่อมต่อฐานข้อมูลไม่ได้\nยืนยันหรือไม่?',
      { danger: true, okText: 'เข้าใจแล้ว ดำเนินการต่อ' },
    );
    if (!okEnv) return;
  }
  const label = snapshot.value === 'latest' ? 'ชุดสำรองล่าสุด (latest)' : snapshot.value;
  const ok = await UI.confirm(
    `ยืนยันการย้อนกลับระบบหรือไม่?\nชุดสำรอง: ${label}\nโหมด: ${mode.value === 'all' ? 'ทั้งหมด (ข้อมูล + ไฟล์ + โค้ด)' : (mode.value === 'data' ? 'เฉพาะข้อมูล' : 'เฉพาะโค้ด')}`,
    { danger: true, okText: '↩ ย้อนกลับระบบ' },
  );
  if (!ok) return;
  busyAction.value = 'rollback';
  try {
    const res = await api.post('/maintenance/rollback', {
      snapshot: snapshot.value,
      mode: mode.value,
      withEnv: withEnv.value,
      confirm: 'ROLLBACK',
    });
    showResult('ย้อนกลับระบบ', res);
    UI.toast(res.message, res.ok ? undefined : 'error');
    confirmed.value = false;
    await loadStatus();
    if (res.restarting) {
      showResult('ย้อนกลับระบบ', res);
      setTimeout(() => { try { location.reload(); } catch (e) { /* ignore */ } }, 5000);
    }
  } catch (e) {
    showResult('ย้อนกลับระบบ', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

async function removeBackup(b) {
  if (anyBusy.value || !b || !b.name) return;
  const ok = await UI.confirm(
    `ยืนยันการลบชุดสำรองข้อมูลนี้หรือไม่?\n\n` +
      `${b.name}\n` +
      `วันที่: ${fmtTime(b.createdAt)} · ขนาด ${fmtBytes(b.sizeBytes)}\n\n` +
      `เมื่อตกลง ไฟล์สำรองทั้งหมดในชุดนี้จะถูกลบออกจากเซิร์ฟเวอร์ทันที เพื่อคืนพื้นที่ว่าง และไม่สามารถกู้คืนได้`,
    { danger: true, okText: '🗑 ลบชุดสำรองนี้' },
  );
  if (!ok) return;
  busyAction.value = 'delete-backup';
  try {
    const res = await api.del('/maintenance/backups/' + encodeURIComponent(b.name));
    UI.toast(res.message);
    showResult('ลบชุดสำรองข้อมูล', {
      ok: true,
      message: res.message,
      result: {
        stdout: `ลบชุดสำรอง: ${res.deleted || b.name}\nคืนพื้นที่: ${fmtBytes(b.sizeBytes)}\nชุดสำรองล่าสุด: ${res.latestBackup || '-'}`,
      },
    });
    if (snapshot.value === b.name) snapshot.value = res.latestBackup || 'latest';
    confirmed.value = false;
    await loadStatus();
  } catch (e) {
    showResult('ลบชุดสำรองข้อมูล', { ok: false, message: e.message, result: { stderr: e.message } });
    UI.toast(e.message, 'error');
  } finally {
    busyAction.value = '';
  }
}

function pickRollbackSnapshot(name) {
  snapshot.value = name;
  confirmed.value = false;
}

onMounted(loadStatus);

const isAdmin = computed(() => Auth.isAdmin());
</script>

<template>
  <div v-if="isAdmin" id="sec-panel">
    <!-- ---------- คำอธิบาย + สถานะย่อ ---------- -->
    <div class="card">
      <div class="card-title" style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px">
        <span>🛡️ ความปลอดภัย &amp; สำรองข้อมูล</span>
        <button id="sec-refresh" class="btn btn-outline btn-sm" :disabled="loading || !!busyAction" @click="loadStatus">
          {{ loading ? '⏳ กำลังตรวจ...' : '🔄 ตรวจสถานะล่าสุด' }}
        </button>
        <span v-if="status.dryRun" style="font-size: 12.5px; color: #b45309; font-weight: 700">
          (โหมดทดสอบ dry-run — ปุ่มต่าง ๆ จะไม่สั่งสคริปต์จริง)
        </span>
      </div>

      <div class="hint" style="line-height: 1.8; margin-bottom: 12px">
        หน้านี้ใช้สำหรับผู้ดูแลระบบเท่านั้น — รวมปุ่มสำรองข้อมูล ตรวจความปลอดภัย ย้อนกลับระบบ
        และล้างเซสชัน โดยไม่ต้องพิมพ์คำสั่งบนเซิร์ฟเวอร์<br />
        สถานะสคริปต์:
        <b :style="{ color: status.scripts.backup ? '#059669' : '#dc2626' }">สำรองข้อมูล {{ status.scripts.backup ? 'พร้อม' : 'ไม่พบ' }}</b> ·
        <b :style="{ color: status.scripts.rollback ? '#059669' : '#dc2626' }">ย้อนกลับ {{ status.scripts.rollback ? 'พร้อม' : 'ไม่พบ' }}</b> ·
        <b :style="{ color: status.scripts.securityCheck ? '#059669' : '#dc2626' }">ตรวจความปลอดภัย {{ status.scripts.securityCheck ? 'พร้อม' : 'ไม่พบ' }}</b> ·
        <b :style="{ color: status.scripts.incidentScan ? '#059669' : '#dc2626' }">ตรวจเหตุฉุกเฉิน {{ status.scripts.incidentScan ? 'พร้อม' : 'ไม่พบ' }}</b> ·
        manifest build: <b>{{ status.manifestExists ? 'มี' : 'ยังไม่มี (จะถูกสร้างตอน deploy)' }}</b>
        <span v-if="serverBusy"> · <b style="color: #b45309">กำลังทำงาน: {{ status.busy }}</b></span>
      </div>

      <div v-if="loadError" class="empty-state" style="padding: 12px"><span class="em">⚠️</span>{{ loadError }}</div>

      <!-- ---------- ขั้นตอนใช้งาน ---------- -->
      <div class="form-grid" style="gap: 12px">
        <div style="border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #f8fafc">
          <div style="font-weight: 700; margin-bottom: 4px">1) สำรองข้อมูลก่อนแก้ไขอะไร</div>
          <div class="hint" style="line-height: 1.7; margin-bottom: 10px">
            กดปุ่มด้านล่าง ระบบจะรัน <code>scripts/backup.sh</code> เพื่อสำรองฐานข้อมูล ไฟล์อัปโหลด ไฟล์เว็บ
            และ <code>backend/.env</code> เก็บไว้ที่ <code>~/p2-backups</code>
            (สำรองอัตโนมัติทุกครั้งที่ deploy อยู่แล้ว) — จะมีหน้าต่างยืนยันแสดงชื่อไฟล์ก่อนเริ่มสำรอง
          </div>
          <button id="sec-backup-btn" class="btn btn-primary" :disabled="anyBusy || !status.scripts.backup" @click="runBackup">
            {{ busyAction === 'backup' ? '⏳ กำลังสำรองข้อมูล...' : '💾 สำรองข้อมูลทันที' }}
          </button>
        </div>

        <div style="border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #f8fafc">
          <div style="font-weight: 700; margin-bottom: 4px">2) ตรวจความปลอดภัยและไฟล์แปลกปลอม</div>
          <div class="hint" style="line-height: 1.7; margin-bottom: 10px">
            ตรวจว่าไฟล์เว็บตรงกับ manifest, ไม่มีสคริปต์/redirect แปลกปลอม, <code>.htaccess</code> มี CSP,
            uploads ไม่มีไฟล์อันตราย และ headers ของเว็บจริงครบ
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <button id="sec-check-offline" class="btn btn-outline" :disabled="anyBusy || !status.scripts.securityCheck" @click="runSecurityCheck(false)">
              {{ busyAction === 'check-offline' ? '⏳ กำลังตรวจไฟล์...' : '🔎 ตรวจไฟล์ในเซิร์ฟเวอร์' }}
            </button>
            <button id="sec-check-online" class="btn btn-outline" :disabled="anyBusy || !status.scripts.securityCheck" @click="runSecurityCheck(true)">
              {{ busyAction === 'check-online' ? '⏳ กำลังตรวจเว็บจริง...' : '🌐 ตรวจเว็บจริง (HTTPS + headers)' }}
            </button>
          </div>
        </div>

        <div style="border: 1px solid #fde68a; border-radius: 10px; padding: 12px 14px; background: #fffbeb">
          <div style="font-weight: 700; margin-bottom: 4px">3) ตรวจเหตุฉุกเฉิน (สคริปต์แปลกปลอม/ผู้โจมตีฝังโค้ด)</div>
          <div class="hint" style="line-height: 1.7; margin-bottom: 10px">
            ตรวจเชิงลึกแบบอ่านอย่างเดียว (ไม่แก้ไฟล์): git, <code>.env</code>, ไฟล์ใน <code>public_html</code>/uploads,
            process และ pm2, พอร์ต/การเชื่อมต่อออก, crontab, ไฟล์ startup ของ shell, SSH authorized_keys,
            pm2 dump และฐานข้อมูล (บัญชี admin / trigger / event) —
            ถ้าพบสิ่งที่ผิดปกติ ระบบจะส่งแจ้งเตือน Telegram ถึงผู้ดูแลระบบให้อัตโนมัติ
          </div>
          <button id="sec-incident-scan" class="btn btn-outline" :disabled="anyBusy || !status.scripts.incidentScan" @click="runIncidentScan">
            {{ busyAction === 'incident-scan' ? '⏳ กำลังตรวจเหตุฉุกเฉิน...' : '🚨 ตรวจเหตุฉุกเฉิน (ไฟล์/โปรเซส/เครือข่าย/DB)' }}
          </button>
        </div>

        <div style="border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; background: #fef2f2">
          <div style="font-weight: 700; margin-bottom: 4px; color: #b91c1c">4) ฉุกเฉิน: ออกจากระบบทุกเครื่องอื่น</div>
          <div class="hint" style="line-height: 1.7; margin-bottom: 10px">
            ใช้เมื่อสงสัยว่ามีคนอื่นเข้าบัญชีหรือลืมรหัสผ่าน — ระบบจะลบเซสชันของผู้ใช้ทุกคน
            ยกเว้นเครื่องที่คุณกำลังใช้งานอยู่นี้
          </div>
          <button id="sec-clear-sessions" class="btn btn-danger" :disabled="anyBusy" @click="clearSessions">
            {{ busyAction === 'clear-sessions' ? '⏳ กำลังล้าง...' : '🚪 ออกจากระบบทุกเครื่องอื่น' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ---------- รายการ Backup ---------- -->
    <div class="card">
      <div class="card-title">💾 ชุดสำรองข้อมูลล่าสุด ({{ backups.length }} ชุด · รวม {{ fmtBytes(totalBackupBytes) }})</div>
      <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลด...</div>
      <div v-else-if="noBackups" class="empty-state">
        <span class="em">💾</span>ยังไม่มีชุดสำรอง — กดปุ่ม "สำรองข้อมูลทันที" ด้านบน
      </div>
      <div v-else class="table-wrap" style="max-height: 320px; overflow: auto">
        <table id="sec-backups-table" class="tbl">
          <thead>
            <tr>
              <th>ชุดสำรอง</th>
              <th>วันที่สร้าง</th>
              <th>รายละเอียด</th>
              <th class="num">ขนาด</th>
              <th>จัดการ</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in backups" :key="b.name">
              <td>
                <div style="font-weight: 600; font-size: 12.5px; word-break: break-all">{{ b.name }}</div>
                <div v-if="b.label" class="hint">label: {{ b.label }}</div>
                <div v-if="b.gitHead" class="hint">HEAD: {{ shortSha(b.gitHead) }} · prev: {{ shortSha(b.prevCommit) }}</div>
              </td>
              <td style="font-size: 12.5px">{{ fmtTime(b.createdAt) }}</td>
              <td style="font-size: 12px">
                <span v-if="b.hasDb" style="color: #047857">DB</span>
                <span v-else style="color: #94a3b8">DB</span> ·
                <span v-if="b.hasUploads" style="color: #047857">uploads</span>
                <span v-else style="color: #94a3b8">uploads</span> ·
                <span v-if="b.hasHtml" style="color: #047857">public_html</span>
                <span v-else style="color: #94a3b8">public_html</span> ·
                <span v-if="b.hasEnv" style="color: #047857">.env</span>
                <span v-else style="color: #94a3b8">.env</span>
                <span v-if="b.codeArchive"> · code</span>
              </td>
              <td class="num">{{ fmtBytes(b.sizeBytes) }}</td>
              <td>
                <div style="display: inline-flex; gap: 6px; flex-wrap: wrap">
                  <button class="btn btn-xs btn-outline" :disabled="anyBusy" @click="pickRollbackSnapshot(b.name)">เลือกชุดนี้</button>
                  <button
                    class="btn btn-xs btn-outline danger-btn sec-del-backup"
                    :id="'sec-del-' + b.name"
                    :title="'ลบชุดสำรอง ' + b.name"
                    :disabled="anyBusy"
                    @click="removeBackup(b)"
                  >
                    🗑 ลบ
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ---------- Rollback ---------- -->
    <div class="card" style="border: 1px solid #fecaca">
      <div class="card-title" style="color: #b91c1c">↩️ ย้อนกลับระบบ (Rollback)</div>
      <div class="hint" style="line-height: 1.8; margin-bottom: 12px">
        <b>ขั้นตอน:</b> ① เลือกชุดสำรอง (หรือชุดล่าสุด) → ② เลือกโหมดที่ต้องการ →
        ③ ติ๊กช่องยืนยัน → ④ กดปุ่ม "ย้อนกลับระบบ" แล้วยืนยันอีกครั้ง<br />
        ระบบจะสำรองสถานะปัจจุบันเป็น <code>pre-rollback</code> ก่อนย้อนกลับเสมอ
        และจะรีสตาร์ท backend ให้อัตโนมัติเมื่ออยู่บน pm2 (หน้าเว็บจะโหลดใหม่ใน ~5 วินาที)
      </div>

      <div class="form-grid">
        <div class="form-group">
          <label>① ชุดสำรองที่จะย้อนกลับ</label>
          <select id="sec-rollback-snapshot" v-model="snapshot" :disabled="anyBusy || noBackups">
            <option value="latest">ชุดล่าสุด (latest)</option>
            <option v-for="b in backups" :key="b.name" :value="b.name">{{ b.name }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>② โหมดการย้อนกลับ</label>
          <select id="sec-rollback-mode" v-model="mode" :disabled="anyBusy">
            <option value="all">ทั้งหมด (ฐานข้อมูล + uploads + public_html + โค้ด)</option>
            <option value="data">เฉพาะข้อมูล (ฐานข้อมูล + uploads + public_html)</option>
            <option value="code">เฉพาะโค้ด (checkout commit เดิม + build + sync)</option>
          </select>
        </div>
      </div>

      <label style="display: flex; align-items: center; gap: 8px; font-size: 13.5px; margin-top: 8px; cursor: pointer">
        <input id="sec-rollback-env" v-model="withEnv" type="checkbox" :disabled="anyBusy" style="width: 16px; height: 16px" />
        คืนค่า <code>backend/.env</code> เดิมด้วย (ระวัง: ถ้าเพิ่งเปลี่ยนรหัสฐานข้อมูล ห้ามติ๊ก)
      </label>
      <label style="display: flex; align-items: flex-start; gap: 8px; font-size: 13.5px; margin-top: 10px; cursor: pointer">
        <input id="sec-rollback-confirm" v-model="confirmed" type="checkbox" :disabled="anyBusy" style="width: 16px; height: 16px; margin-top: 2px" />
        <span>
          ③ ข้าพเจ้าเข้าใจว่า การย้อนกลับจะคืนข้อมูล/ไฟล์ทับสถานะปัจจุบัน และผู้ใช้ที่กำลังใช้งานอาจต้องโหลดหน้าใหม่
          — ต้องการดำเนินการ
        </span>
      </label>

      <div class="form-actions" style="margin-top: 14px">
        <button
          id="sec-rollback-btn"
          class="btn btn-danger"
          :disabled="!canRollback"
          @click="runRollback"
        >
          {{ busyAction === 'rollback' ? '⏳ กำลังย้อนกลับระบบ... (ห้ามปิดหน้านี้)' : '↩ ย้อนกลับระบบตามที่เลือก' }}
        </button>
        <span v-if="noBackups" class="hint" style="margin-left: 10px; color: #b45309">ยังไม่มีชุดสำรองให้ย้อนกลับ</span>
      </div>
    </div>

    <!-- ---------- ผลลัพธ์ล่าสุด ---------- -->
    <div v-if="output" class="card">
      <div class="card-title" :style="{ color: output.ok ? '#047857' : '#b91c1c' }">
        {{ output.ok ? '✅' : '⚠️' }} ผลลัพธ์ล่าสุด: {{ output.title }} · {{ output.at }}
      </div>
      <div style="margin-bottom: 8px; font-weight: 600; font-size: 13.5px">{{ output.message }}</div>
      <pre
        id="sec-output"
        style="background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; max-height: 360px; overflow: auto; white-space: pre-wrap; word-break: break-word; font-size: 12.5px; line-height: 1.55"
      >{{ output.text }}</pre>
    </div>

    <!-- ---------- รายงาน deploy ล่าสุด ---------- -->
    <div v-if="status.report" class="card">
      <details>
        <summary style="cursor: pointer; font-weight: 700">📋 รายงานการ deploy ล่าสุด (คลิกเพื่อดู/ซ่อน)</summary>
        <pre style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 8px; margin-top: 10px; max-height: 260px; overflow: auto; white-space: pre-wrap; font-size: 12.5px">{{ status.report }}</pre>
      </details>
    </div>

    <!-- ---------- ผลการตรวจเหตุฉุกเฉินล่าสุด ---------- -->
    <div v-if="status.incidentReport" class="card">
      <details>
        <summary style="cursor: pointer; font-weight: 700">🚨 ผลการตรวจเหตุฉุกเฉินล่าสุด (คลิกเพื่อดู/ซ่อน)</summary>
        <pre style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 8px; margin-top: 10px; max-height: 300px; overflow: auto; white-space: pre-wrap; font-size: 12.5px">{{ status.incidentReport }}</pre>
      </details>
    </div>
  </div>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
code {
  background: #f1f5f9;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 12.5px;
}
</style>
