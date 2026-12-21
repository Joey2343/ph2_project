<script setup>
/**
 * LeaveForm — แบบฟอร์มยื่นคำขอลา / แก้ไขคำขอลา
 *
 * ย้ายจาก openLeaveForm() และ openVacationForm() ใน LeaveView.js
 *
 * หน้าเดียวรองรับ 2 ประเภท (เลือกตาม prop `mode`):
 *   'general'   — ลาป่วย / ลากิจ / ลาคลอดบุตร / ลาบวช (มีช่อง "เนื่องจาก" และ "ลาครั้งสุดท้าย")
 *   'vacation'  — ลาพักผ่อน (มีสิทธิ์วันลาแสดงก่อนช่องวันลา)
 *
 * ส่งเป็น multipart/form-data เสมอ เพราะรองรับไฟล์แนบ
 */
import { ref, computed, onMounted, watch } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import AppModal from './AppModal.vue';
import ThaiDateField from './ThaiDateField.vue';
import { approvePositionOptions } from '../../lib/approve-position.js';

const props = defineProps({
  /** 'general' | 'vacation' */
  mode: { type: String, default: 'general' },
  /** 'office' = เจ้าหน้าที่ สพป. · 'school' = เจ้าหน้าที่สถานศึกษา (หน้าต่างแยกกันชัดเจน) */
  scope: { type: String, default: 'office' },
  /** record ที่กำลังแก้ไข — null = สร้างใหม่ */
  record: { type: Object, default: null },
});

const emit = defineEmits(['close', 'saved']);

const u = computed(() => Auth.user || {});
const isEdit = computed(() => !!props.record);
const isVacation = computed(() => props.mode === 'vacation');
const isSchool = computed(() => props.scope === 'school');

const busy = ref(false);
const statsData = ref([]);
const coUsers = ref([]);
const balance = ref({ accumulated: 0, annual: 10, total: 10 });

/* ---------- วันนี้แบบไทยเต็ม (ข้อความตายตัวในแบบฟอร์มราชการ) ---------- */
const DAYS_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const todayThai = computed(() => {
  const n = new Date();
  return `วัน${DAYS_TH[n.getDay()]}ที่ ${n.getDate()} เดือน${MONTHS_TH[n.getMonth()]} พ.ศ. ${n.getFullYear() + 543}`;
});

/* ---------- ชื่อ/ตำแหน่งผู้ยื่น ---------- */
const uName = computed(() => {
  const r = props.record;
  const x = u.value;
  return r
    ? `${r.title || x.title || ''} ${r.first_name || r.full_name || x.full_name || ''} ${r.last_name || x.last_name || ''}`.trim()
    : `${x.title || ''} ${x.first_name || x.full_name || ''} ${x.last_name || ''}`.trim();
});
const uPos = computed(() => {
  const r = props.record;
  return r ? r.position || u.value.position || '' : u.value.position || '';
});

/* ---------- ค่าเริ่มต้นของฟอร์ม ---------- */
const f = ref(blank());

function blank() {
  const r = props.record;
  return {
    leave_type: isVacation.value
      ? 'ลาพักผ่อน'
      : r
        ? String(r.leave_type || 'ลาป่วย')
        : 'ลาป่วย',
    date_from: r ? r.date_from || '' : '',
    date_to: r ? r.date_to || '' : '',
    days: r ? r.days || 1 : 1,
    writing_at: r && r.writing_at ? r.writing_at : 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2',
    address: r ? r.address || '' : '',
    phone: r ? r.phone || '' : '',
    reason: r ? r.reason || '' : '',
    last_leave_from: r ? r.last_leave_from || '' : '',
    last_leave_to: r ? r.last_leave_to || '' : '',
    last_leave_days: r && r.last_leave_days ? r.last_leave_days : '',
    delegate_to: r && r.delegate_to ? String(r.delegate_to) : '',
  };
}

const attachment = ref(null);
const attachmentName = ref('');

/* ---------- admin: แก้ไขผู้อนุมัติ / ผลการพิจารณา (ผู้ใช้สั่ง 22 ธ.ค. 2569) ---------- */
/*
 * admin แก้ไขได้ทุกขั้นตอนอนุมัติ:
 *   · เปลี่ยนผู้อนุมัติของขั้นที่ยังไม่อนุมัติ (chosen_level1_id/2/3) → ส่งกับ PUT /leaves/:id
 *   · แก้ผลการพิจารณาของขั้นที่อนุมัติแล้ว: ปุ่มติ๊ก อนุญาต/ไม่อนุญาต/เห็นควรอนุญาต ฯลฯ,
 *     ตำแหน่งที่ลงนาม, ข้อความความเห็น → ส่งเป็น approval_data[{level,note,position,choices}]
 *   · backend คงผู้พิจารณา/ชื่อ/ลายเซ็น/เวลาเดิม และไม่แตะ status/approval_level
 *     → การอนุมัติที่อนุมัติไปแล้วไม่ถูกกระทบ
 */
const isAdminUser = computed(() => Auth.isAdmin());
const LEAVE_STEP_LABELS = { 1: 'ผู้ตรวจสอบ', 2: 'ผู้อนุมัติขั้นต้น', 3: 'ผู้อนุมัติ' };
const LEAVE_ADMIN_CHOICES = {
  1: ['ตรวจสอบแล้ว'],
  2: ['เห็นควรอนุญาต', 'ไม่เห็นควรอนุญาต'],
  3: ['อนุญาต', 'ไม่อนุญาต'],
};
const adminApprovers = ref({ 1: [], 2: [], 3: [] });
const adminChosen = ref({ 1: '', 2: '', 3: '' });
const adminAppr = ref([]);
const approversPublic = ref(null);
const adminLoaded = ref(false);
let adminLoadSeq = 0;

/** สายอนุมัติของคำขอใบนี้ (จาก backend) */
const recordChain = computed(() => {
  const c = props.record && Array.isArray(props.record.chain) && props.record.chain.length
    ? props.record.chain : [1, 2, 3];
  return [...new Set(c.map(Number).filter((n) => n > 0))].sort((a, b) => a - b);
});
/** ขั้นที่อนุมัติแล้ว → approval_data entry */
const approvedByLevel = computed(() => {
  const out = {};
  const list = props.record && Array.isArray(props.record.approvals) ? props.record.approvals : [];
  for (const a of list) out[Number(a.level)] = a;
  return out;
});
/** เปลี่ยนผู้อนุมัติได้เฉพาะคำขอที่ยังรออนุมัติ */
const canChangeApprovers = computed(() => !!props.record && props.record.status === 'pending');

/** ค่าเริ่มต้นของปุ่มติ๊กในผลการพิจารณา (รองรับข้อมูลเก่าที่ยังไม่มี choices) */
function initialAdminChoices(level, a) {
  if (Array.isArray(a && a.choices)) return a.choices.map(String);
  const lv = Number(level);
  if (lv === 3) return ['อนุญาต']; // ใบลาเดิมติ๊ก "อนุญาต" ไว้ตายตัว
  if (lv === 2) {
    const n = String((a && a.note) || '');
    if (n.includes('ไม่เห็นควรอนุญาต')) return ['ไม่เห็นควรอนุญาต'];
    if (n.includes('เห็นควรอนุญาต')) return ['เห็นควรอนุญาต'];
    return [];
  }
  if (lv === 1) return ['ตรวจสอบแล้ว'];
  return [];
}

function adminChoicesFor(a) {
  return LEAVE_ADMIN_CHOICES[Number(a && a.level)] || [];
}
function toggleAdminChoice(a, key, on) {
  const allowed = adminChoicesFor(a);
  const set = new Set(Array.isArray(a.choices) ? a.choices : []);
  if (on) set.add(key); else set.delete(key);
  a.choices = [...set].filter((x) => allowed.includes(x));
}

/** ตัวเลือกตำแหน่งลงนามของแต่ละขั้น (รวมตำแหน่งเดิมที่บันทึกไว้) */
function adminPositionOptions(a) {
  const out = [];
  const add = (p) => { const s = String(p || '').trim(); if (s && !out.includes(s)) out.push(s); };
  let base = '';
  for (const lv of [1, 2, 3]) {
    const c = (adminApprovers.value[lv] || []).find((x) => Number(x.id) === Number(a && a.by));
    if (c && c.position) { base = c.position; break; }
  }
  add(a && a.position);
  for (const o of approvePositionOptions(base || (a && a.position) || '')) add(o);
  if (!out.length) add('ไม่ระบุตำแหน่ง');
  return out;
}

function candidateName(lv, id) {
  const c = (adminApprovers.value[lv] || []).find((x) => Number(x.id) === Number(id));
  return c ? (c.name || '') : '';
}
/** ชื่อผู้อนุมัติ "ตามสายเดิม" ของคำขอใบนี้ (ก่อนถูก override) */
function defaultApproverText(lv) {
  const pub = approversPublic.value || {};
  const pp = pub.perPerson && pub.perPerson[String(lv)];
  const uid = String((props.record && props.record.user_id) || '');
  if (pp && Number(pp[uid])) {
    return candidateName(lv, pp[uid]) || ('รหัส ' + pp[uid]);
  }
  const ids = (pub.approvers && pub.approvers[String(lv)]) || [];
  const names = ids.map((id) => candidateName(lv, id) || ('รหัส ' + id)).filter(Boolean);
  return names.length ? names.join(', ') : 'ตามที่ตั้งค่าไว้';
}

async function loadAdminEdit() {
  if (!props.record || !isAdminUser.value) return;
  const seq = ++adminLoadSeq;
  adminChosen.value = {
    1: props.record.chosen_level1_id ? String(props.record.chosen_level1_id) : '',
    2: props.record.chosen_level2_id ? String(props.record.chosen_level2_id) : '',
    3: props.record.chosen_level3_id ? String(props.record.chosen_level3_id) : '',
  };
  const list = Array.isArray(props.record.approvals) ? props.record.approvals : [];
  adminAppr.value = list
    .map((a) => ({
      level: Number(a.level) || 0,
      by: a.by || null,
      name: a.name || '',
      position: a.position || '',
      note: a.note || '',
      choices: initialAdminChoices(Number(a.level) || 0, a),
    }))
    .sort((x, y) => x.level - y.level);
  adminApprovers.value = { 1: [], 2: [], 3: [] };
  adminLoaded.value = true;
  try {
    const pub = await api.get('/leave-approvers-public');
    if (seq === adminLoadSeq) approversPublic.value = pub;
  } catch { /* ใช้ข้อความเริ่มต้น */ }
  for (const lv of recordChain.value) {
    try {
      const d = await api.get('/leave/approver-candidates?scope=' + encodeURIComponent(props.scope) + '&level=' + lv);
      if (seq !== adminLoadSeq) break;
      adminApprovers.value = { ...adminApprovers.value, [lv]: d.approvers || [] };
    } catch {
      if (seq === adminLoadSeq) adminApprovers.value = { ...adminApprovers.value, [lv]: [] };
    }
  }
}

/* ---------- โหลดข้อมูลประกอบ ---------- */
onMounted(async () => {
  const jobs = [
    // สถิติการลา — แก้ไขตอนไม่นับรายการที่กำลังแก้
    api
      .get('/leave-stats' + (props.record ? '?excludeId=' + props.record.id : ''))
      .then((d) => (statsData.value = d.stats || []))
      .catch(() => {}),
    api
      .get('/leave-users')
      .then((d) => (coUsers.value = d.users || []))
      .catch(() => {}),
  ];
  if (isVacation.value) {
    jobs.push(
      api
        .get('/my-leave-balance')
        .then((d) => (balance.value = d))
        .catch(() => {}),
    );
  }
  if (isEdit.value && isAdminUser.value) jobs.push(loadAdminEdit());
  await Promise.all(jobs);

  // เติม "ลาครั้งสุดท้าย" จากประวัติ เฉพาะตอนสร้างใหม่
  if (!isEdit.value && !isVacation.value) {
    try {
      const d = await api.get('/leave-last');
      const last = d.last;
      if (last && last.date_from) {
        f.value.last_leave_from = last.date_from;
        f.value.last_leave_to = last.date_to;
        f.value.last_leave_days = last.days || '';
      }
    } catch {
      /* ไม่มีประวัติ — ปล่อยว่าง */
    }
  }
});

// เปลี่ยน record/mode แล้วต้องล้างค่าเก่า
watch(() => [props.record, props.mode], () => {
  f.value = blank();
  attachment.value = null;
  attachmentName.value = '';
  adminAppr.value = [];
  adminChosen.value = { 1: '', 2: '', 3: '' };
  adminApprovers.value = { 1: [], 2: [], 3: [] };
  approversPublic.value = null;
  adminLoaded.value = false;
  if (isEdit.value && isAdminUser.value) loadAdminEdit();
});

/* ---------- ตารางสถิติการลาในแบบฟอร์ม ---------- */
const statRows = computed(() => {
  if (isVacation.value) {
    const usedBefore = usedOf('ลาพักผ่อน');
    return [{ label: 'ลาพักผ่อน', before: usedBefore, now: num(f.value.days) }];
  }
  const thisDays = num(f.value.days);
  const is = f.value.leave_type;
  const rows = [
    { label: 'ป่วย', before: usedOf('ลาป่วย'), now: is === 'ลาป่วย' ? thisDays : 0 },
    { label: 'กิจส่วนตัว', before: usedOf('ลากิจ'), now: is === 'ลากิจ' ? thisDays : 0 },
    { label: 'คลอดบุตร', before: usedOf('ลาคลอดบุตร'), now: is === 'ลาคลอดบุตร' ? thisDays : 0 },
  ];
  /*
   * ประเภทที่เลิกให้เลือกแล้ว (ผู้ใช้สั่ง 27 พ.ย. 2569) — ยังแสดงแถวเมื่อ
   *   · กำลังแก้ไขคำขอเก่าที่ใช้ประเภทนั้น หรือ
   *   · เคยใช้ประเภทนั้นในปีงบประมาณนี้ (มีตัวเลขให้ดู)
   */
  const assist = 'การลาไปช่วยเหลือภริยาที่คลอดบุตร';
  if (is === assist || usedOf(assist) > 0) {
    rows.push({ label: 'ช่วยเหลือภริยา', before: usedOf(assist), now: is === assist ? thisDays : 0 });
  }
  if (is === 'ลาบวช' || usedOf('ลาบวช') > 0) {
    rows.push({ label: 'บวช', before: usedOf('ลาบวช'), now: is === 'ลาบวช' ? thisDays : 0 });
  }
  return rows;
});

function usedOf(type) {
  return (statsData.value.find((s) => s.leave_type === type) || {}).used || 0;
}

/** จำนวนวัน — รองรับครึ่งวัน (0.5) จึงใช้ Number ไม่ใช่ parseInt */
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** แสดงช่อง "เนื่องจาก" เฉพาะลากิจ ลาป่วย และลาบวช */
const showReason = computed(
  () => f.value.leave_type === 'ลากิจ' || f.value.leave_type === 'ลาป่วย' || f.value.leave_type === 'ลาบวช',
);

/* ---------- คำนวณจำนวนวัน ---------- */
function span(from, to) {
  if (!from || !to) return 0;
  const a = new Date(from + 'T00:00:00');
  const b = new Date(to + 'T00:00:00');
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

function calcDays() {
  f.value.days = span(f.value.date_from, f.value.date_to) || f.value.days;
}

function calcLastDays() {
  const d = span(f.value.last_leave_from, f.value.last_leave_to);
  if (d) f.value.last_leave_days = d;
}

function onFile(e) {
  const file = e.target.files && e.target.files[0];
  attachment.value = file || null;
  attachmentName.value = file ? file.name : '';
}

/* ---------- บันทึก ---------- */
async function save() {
  const v = f.value;
  if (!v.date_from || !v.date_to) return UI.toast('กรุณาระบุวันลา', 'error');

  const fd = new FormData();
  fd.append('leave_type', v.leave_type);
  fd.append('date_from', v.date_from);
  fd.append('date_to', v.date_to);
  fd.append('days', num(v.days) || 1);
  fd.append('writing_at', v.writing_at.trim());
  fd.append('address', v.address.trim());
  fd.append('phone', v.phone.trim());
  if (v.last_leave_from) fd.append('last_leave_from', v.last_leave_from);
  if (v.last_leave_to) fd.append('last_leave_to', v.last_leave_to);
  if (v.last_leave_days) fd.append('last_leave_days', num(v.last_leave_days));
  if (v.delegate_to) fd.append('delegate_to', v.delegate_to);
  // เหตุผลมีเฉพาะลากิจ/ลาป่วย/ลาบวช
  if (showReason.value && v.reason.trim()) fd.append('reason', v.reason.trim());
  if (attachment.value) fd.append('attachment', attachment.value);

  /*
   * admin แก้ไขขั้นตอนอนุมัติ (22 ธ.ค. 2569)
   *   · approval_data = ผลการพิจารณาของขั้นที่อนุมัติแล้ว (note/position/choices)
   *   · chosen_level1_id/2/3 = ผู้อนุมัติของขั้นที่ยังไม่อนุมัติ (0/ว่าง = ตามสายเดิม)
   *   ส่งเฉพาะ admin + edit เท่านั้น — ผู้ใช้ทั่วไปไม่แตะข้อมูลอนุมัติ
   */
  if (props.record && isAdminUser.value && adminLoaded.value) {
    if (adminAppr.value.length) {
      fd.append('approval_data', JSON.stringify(adminAppr.value.map((a) => ({
        level: a.level,
        note: a.note,
        position: a.position,
        choices: a.choices,
      }))));
    }
    fd.append('chosen_level1_id', adminChosen.value[1] || '');
    fd.append('chosen_level2_id', adminChosen.value[2] || '');
    fd.append('chosen_level3_id', adminChosen.value[3] || '');
  }

  busy.value = true;
  try {
    const res = props.record
      ? await api.putForm('/leaves/' + props.record.id, fd)
      : await api.postForm('/leaves', fd);
    UI.toast(res.message || (props.record ? 'แก้ไขคำขอลาเรียบร้อย' : 'ส่งคำขอเรียบร้อย'));
    emit('saved');
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

/*
 * ประเภทการลาของแบบ "ลาป่วย ลากิจ ลาคลอด"
 *   · ผู้ใช้สั่ง 27 พ.ย. 2569: เอา "ลาบวช" และ "การลาไปช่วยเหลือภริยาที่คลอดบุตร" ออก
 *     (เหลือ 3 ประเภทตามแบบฟอร์มราชการ)
 *   · ยังรองรับคำขอเก่าที่ใช้สองประเภทนั้น: ถ้า record เป็นประเภทนั้น จะแสดงตัวเลือกให้
 *     เพื่อไม่ให้การเปิดแก้ไขไปเปลี่ยนประเภทของคำขอเดิมโดยไม่ตั้งใจ
 */
const BASE_TYPES = ['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร'];
const TYPES = computed(() => {
  const t = f.value.leave_type;
  if (t && !BASE_TYPES.includes(t) && t !== 'ลาพักผ่อน') return [...BASE_TYPES, t];
  return BASE_TYPES;
});
const TITLE = computed(
  () =>
    (props.record ? '✎ แก้ไขคำขอลา — ' + (props.record.leave_no || '') : '') ||
    (isVacation.value
      ? '🏖️ ยื่นคำลาพักผ่อน'
      : (isSchool.value
        ? '🤒 ยื่นคำลาป่วย ลากิจ ลาคลอด (สถานศึกษา)'
        : '🤒 ยื่นคำลาป่วย ลากิจ ลาคลอด')),
);
const inputStyle = { width: '100%', padding: '8px', border: '1px solid #d1d5db', borderRadius: '8px' };
</script>

<template>
  <AppModal :title="TITLE" size="lg" footer @close="emit('close')">
    <div class="form-grid" style="font-size: 15px">
      <!-- ---------- วันที่ยื่น ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">วันที่</label>
        <div style="padding: 6px 0; font-size: 15px">{{ todayThai }}</div>
      </div>

      <div class="form-group full">
        <label style="font-weight: 700">เขียนที่</label>
        <input v-model="f.writing_at" :style="inputStyle" />
      </div>

      <!-- ---------- เรื่อง ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">เรื่อง<span v-if="!isVacation" class="req"> *</span></label>
        <div v-if="isVacation" style="padding: 6px 0; font-size: 15px">ขอลาพักผ่อน</div>
        <select v-else v-model="f.leave_type" :style="{ ...inputStyle, width: '100%' }">
          <option v-for="t in TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
      </div>

      <!-- ---------- เนื่องจาก (เฉพาะลากิจ/ลาป่วย) ---------- -->
      <div v-if="!isVacation && showReason" class="form-group full">
        <label style="font-weight: 700">เนื่องจาก</label>
        <textarea
          v-model="f.reason"
          rows="3"
          placeholder="กรอกเหตุผลการลา"
          :style="{ ...inputStyle, resize: 'vertical' }"
        ></textarea>
      </div>

      <!-- ---------- เรียน ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">เรียน</label>
        <div style="padding: 6px 0; font-size: 15px; font-weight: 600">
          ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2
        </div>
      </div>

      <!-- ---------- ข้าพเจ้า ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">ข้าพเจ้า</label>
        <div style="padding: 6px 0; font-size: 15px">{{ uName }} {{ uPos }}</div>
      </div>

      <!-- ---------- สิทธิ์วันลาพักผ่อน (เฉพาะแบบลาพักผ่อน) ---------- -->
      <div v-if="isVacation" class="form-group full">
        <div style="font-size: 14px; line-height: 1.8">
          <span>มีวันลาพักผ่อนสะสม {{ balance.accumulated || 0 }} วันทำการ</span>
          <br />
          <span>มีสิทธิ์ลาพักผ่อนประจำปีนี้อีก {{ balance.annual || 10 }} วันทำการ</span>
          <br />
          <span style="font-weight: 700">
            รวมเป็น {{ balance.total || (balance.accumulated + balance.annual) || 10 }} วันทำการ
          </span>
        </div>
      </div>

      <!-- ---------- ช่วงวันลา ---------- -->
      <div class="form-group">
        <label style="font-weight: 700">
          {{ isVacation ? 'ขอลาพักผ่อนตั้งแต่วันที่' : 'ขอลาตั้งแต่วันที่' }}<span class="req"> *</span>
        </label>
        <ThaiDateField id="lf-from" v-model="f.date_from" @update:model-value="calcDays" />
      </div>

      <div class="form-group">
        <label style="font-weight: 700">ถึงวันที่<span class="req"> *</span></label>
        <ThaiDateField id="lf-to" v-model="f.date_to" @update:model-value="calcDays" />
      </div>

      <div class="form-group">
        <label style="font-weight: 700">มีกำหนด</label>
        <div style="display: flex; align-items: center; gap: 8px">
          <input
            id="lf-days"
            v-model.number="f.days"
            type="number"
            min="0.5"
            step="0.5"
            list="lf-days-options"
            style="width: 90px; padding: 8px; border: 1px solid #d1d5db; border-radius: 8px"
          />
          <span>วัน</span>
          <datalist id="lf-days-options">
            <option value="0.5"></option>
            <option value="1"></option>
            <option value="1.5"></option>
            <option value="2"></option>
            <option value="2.5"></option>
            <option value="3"></option>
          </datalist>
        </div>
        <div class="hint" style="margin-top: 4px">
          ลาครึ่งวันให้กรอก 0.5 (ระบบจะหักวันลา 0.5 วัน)
        </div>
      </div>

      <!-- ---------- ลาครั้งสุดท้าย (เฉพาะลาป่วย/กิจ/คลอด) ---------- -->
      <template v-if="!isVacation">
        <div class="form-group full" style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed #e5e7eb">
          <label style="font-weight: 700; color: #6b7280">ลาครั้งสุดท้าย</label>
        </div>
        <div class="form-group">
          <label>ตั้งแต่วันที่</label>
          <ThaiDateField id="lf-last-from" v-model="f.last_leave_from" />
        </div>
        <div class="form-group">
          <label>ถึงวันที่</label>
          <ThaiDateField id="lf-last-to" v-model="f.last_leave_to" @update:model-value="calcLastDays" />
        </div>
        <div class="form-group">
          <label>มีกำหนด</label>
          <div style="display: flex; align-items: center; gap: 8px">
            <input v-model.number="f.last_leave_days" type="number" min="0" step="0.5" style="width: 90px; padding: 8px; border: 1px solid #d1d5db; border-radius: 8px" />
            <span>วัน</span>
          </div>
        </div>
      </template>

      <!-- ---------- ติดต่อระหว่างลา ---------- -->
      <div class="form-group">
        <label style="font-weight: 700">ระหว่างลาติดต่อได้ที่</label>
        <input
          v-model="f.address"
          placeholder="เช่น 123/45 ต.เด่นชัย อ.เด่นชัย จ.แพร่"
          :style="inputStyle"
        />
      </div>

      <div class="form-group">
        <label style="font-weight: 700">เบอร์โทรศัพท์</label>
        <input v-model="f.phone" placeholder="เช่น 081-2345678" :style="inputStyle" />
      </div>

      <!-- ---------- สถิติการลาปีงบประมาณนี้ ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700; margin-bottom: 6px; display: block">
          สถิติการลาในปีงบประมาณนี้
        </label>
        <table class="leave-stats-table">
          <thead>
            <tr>
              <th>ประเภทการลา</th>
              <th>ลามาแล้ว</th>
              <th>ลาครั้งนี้</th>
              <th style="font-weight: 700">รวมเป็น</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in statRows" :key="s.label">
              <td style="text-align: left">{{ s.label }}</td>
              <td>{{ s.before }}</td>
              <td>{{ s.now }}</td>
              <td style="font-weight: 700; color: #059669">{{ s.before + s.now }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- ---------- เอกสารแนบ ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">เอกสาร (ถ้ามี)</label>
        <input type="file" style="padding: 6px 0" @change="onFile" />
        <span v-if="attachmentName" class="hint"> เลือกแล้ว: {{ attachmentName }}</span>
      </div>

      <!-- ---------- มอบหมายงาน ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">มอบหมายงานให้ผู้ทำหน้าที่แทน</label>
        <select v-model="f.delegate_to" :style="inputStyle">
          <option value="">-- ไม่มี --</option>
          <option v-for="c in coUsers" :key="c.id" :value="String(c.id)">
            {{ UI.personName(c) }} ({{ c.position || '' }})
          </option>
        </select>
      </div>

      <!-- ---------- admin: กำหนดผู้อนุมัติ (เฉพาะขั้นที่ยังไม่อนุมัติ) ---------- -->
      <template v-if="isEdit && isAdminUser">
        <div class="form-group full" style="margin-top: 8px; padding-top: 8px; border-top: 2px solid #e5e7eb">
          <div style="font-weight: 700; text-decoration: underline">การกำหนดผู้อนุมัติ (แก้ไขโดยผู้ดูแลระบบ)</div>
          <div class="hint" style="margin-top: 4px; color: #b45309">
            เปลี่ยนผู้อนุมัติได้เฉพาะขั้นที่ยังไม่ได้รับการอนุมัติ — ขั้นที่อนุมัติแล้วจะคงผู้พิจารณาและผลการอนุมัติเดิมไว้
          </div>
        </div>
        <div
          v-for="lv in recordChain"
          :key="'lf-chg-' + lv"
          class="form-group full"
          :style="{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', background: '#f8fafc' }"
        >
          <div style="font-weight: 600; margin-bottom: 4px">
            ขั้นที่ {{ lv }} — {{ LEAVE_STEP_LABELS[lv] || ('ขั้นที่ ' + lv) }}
          </div>
          <template v-if="approvedByLevel[lv]">
            <div style="font-size: 14px">
              อนุมัติแล้วโดย <b>{{ approvedByLevel[lv].name || '-' }}</b>
              <span v-if="approvedByLevel[lv].at" class="hint"> ({{ approvedByLevel[lv].at }})</span>
            </div>
          </template>
          <template v-else>
            <select
              :id="'lf-admin-chosen-' + lv"
              v-model="adminChosen[lv]"
              :disabled="!canChangeApprovers"
              :style="{ ...inputStyle, width: '100%' }"
            >
              <option value="">— ตามสายเดิม (ไม่เปลี่ยน) —</option>
              <option v-for="c in (adminApprovers[lv] || [])" :key="c.id" :value="String(c.id)">
                {{ c.name }}{{ c.position ? ' · ' + c.position : '' }}
              </option>
            </select>
            <div class="hint" style="margin-top: 4px">
              ตามสายเดิม: {{ defaultApproverText(lv) }}
              <span v-if="!canChangeApprovers"> · เปลี่ยนได้เฉพาะคำขอที่ยังรออนุมัติ</span>
            </div>
          </template>
        </div>

        <!-- admin: ผลการพิจารณาของขั้นที่อนุมัติแล้ว -->
        <template v-if="adminAppr.length">
          <div class="form-group full" style="margin-top: 8px; padding-top: 8px; border-top: 2px solid #e5e7eb">
            <div style="font-weight: 700; text-decoration: underline">ผลการพิจารณา (แก้ไขโดยผู้ดูแลระบบ)</div>
            <div class="hint" style="margin-top: 4px; color: #b45309">
              ใช้แก้ปุ่มติ๊ก อนุญาต/ไม่อนุญาต · ตำแหน่งที่ลงนาม · ข้อความความเห็น — บันทึกแล้วการอนุมัติเดิมยังคงอยู่ (ผู้พิจารณา/วันที่เดิมไม่เปลี่ยน)
            </div>
          </div>
          <div
            v-for="a in adminAppr"
            :key="'lf-ap-' + a.level"
            class="form-group full lf-admin-appr"
            :style="{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', marginBottom: '10px', background: '#f8fafc' }"
          >
            <div style="font-weight: 600; margin-bottom: 6px">
              ขั้นที่ {{ a.level }} — {{ LEAVE_STEP_LABELS[a.level] || ('ขั้นที่ ' + a.level) }} — {{ a.name || '-' }}
            </div>
            <div class="lf-admin-opts" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 4px 10px">
              <label
                v-for="opt in adminChoicesFor(a)"
                :key="opt"
                style="display: flex; align-items: flex-start; gap: 6px; font-size: 14px; line-height: 1.45; cursor: pointer"
              >
                <input
                  type="checkbox"
                  :id="'lf-ap-' + a.level + '-' + opt"
                  :checked="a.choices.includes(opt)"
                  @change="toggleAdminChoice(a, opt, $event.target.checked)"
                />
                <span>{{ opt }}</span>
              </label>
            </div>
            <div style="margin-top: 8px">
              <label style="font-size: 13px; color: #334155">ข้อความความเห็น</label>
              <textarea
                :id="'lf-ap-note-' + a.level"
                v-model="a.note"
                rows="2"
                :style="{ ...inputStyle, width: '100%', resize: 'vertical' }"
              ></textarea>
            </div>
            <div style="margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <label style="font-size: 13px; color: #334155">ตำแหน่งที่ลงนาม</label>
              <select :id="'lf-ap-pos-' + a.level" v-model="a.position" style="min-width: 320px; font-size: 14px">
                <option value="">— ใช้ตำแหน่งเดิมของผู้พิจารณา —</option>
                <option v-for="p in adminPositionOptions(a)" :key="p" :value="p">{{ p }}</option>
              </select>
            </div>
          </div>
        </template>
      </template>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="busy" @click="emit('close')">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="busy" @click="save">
        {{ busy ? 'กำลังบันทึก…' : isEdit ? '💾 บันทึกการแก้ไข' : '📨 ส่งคำขอ' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
