<script setup>
/**
 * TravelPage — เมนู 8/9: ขออนุมัติ/อนุญาตเดินทางไปราชการ
 *
 * ย้าจาก src/views/TravelView.js (โค้ดเดิมที่ port เป็น ES module)
 * เป็น Vue SFC โดยแยกหน้าต่างย่อยเป็น component:
 *   TravelForm.vue       — แบบฟอร์มยื่นคำขอ (A4)
 *   TravelDoc.vue        — ฉบับสำเร็จสำหรับดูรายละเอียดและพิมพ์
 *   TravelDecide.vue     — หน้าต่างพิจารณา (3 รูปแบบตามขั้น)
 *   TravelApprovers.vue  — กำหนดผู้อนุมัติ (admin)
 *
 * หน้าเดียวใช้ 2 สโคป
 *   scope = 'office' → เมนู 8  (เจ้าหน้าที่ สพป.แพร่ เขต 2)
 *   scope = 'school' → เมนู 9  (เจ้าหน้าที่สถานศึกษา)
 * แตกต่างกันแค่ชื่อหน้า และการซ่อนปุ่ม "ยื่นคำขอ" เมื่อผู้ใช้เป็นฝ่าย สพป.
 * (ฝ่าย สพป. บนหน้าสถานศึกษามีหน้าที่ตรวจสอบเท่านั้น จึงยื่นไม่ได้)
 */
import { ref, computed, watch, onMounted } from 'vue';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import { applyRow, removeRow } from '../lib/row-update.js';
import { ExportFilterDialog } from '../ui/ExportFilter.js';
import StatusBadge from '../components/ui/StatusBadge.vue';
import TravelForm from '../components/ui/TravelForm.vue';
import TravelDoc from '../components/ui/TravelDoc.vue';
import TravelDecide from '../components/ui/TravelDecide.vue';
import TravelReturnModal from '../components/ui/TravelReturnModal.vue';
import TravelApprovers from '../components/ui/TravelApprovers.vue';
import Pagination from '../components/ui/Pagination.vue';

const props = defineProps({
  /** 'office' | 'school' — ส่งมาจาก registry */
  scope: { type: String, default: 'office' },
});

const isSchoolScope = computed(() => props.scope === 'school');
const groupParam = computed(() => (isSchoolScope.value ? 'school' : 'office'));
const pageTitle = computed(() =>
  isSchoolScope.value
    ? 'ขออนุมัติ/อนุญาตเดินทางไปราชการ (สถานศึกษา)'
    : 'ขออนุมัติ/อนุญาตเดินทางไปราชการ',
);

/**
 * ปุ่มยื่นคำขอ
 * หน้าสถานศึกษา: ซ่อนเมื่อผู้ใช้เป็นฝ่าย สพป. เพราะหน้านั้นเป็นหน้าตรวจสอบของ สพป.
 */
const canSubmit = computed(
  () =>
    !isSchoolScope.value ||
    (Auth.user && (Auth.user.user_group === 'school' || Auth.user.role === 'admin')),
);

/* ---------- ตัวกรอง ---------- */
const curYear = new Date().getFullYear() + 543;
const status = ref('');
const year = ref(String(curYear));

/* ---------- รายการ ---------- */
const requests = ref([]);
const loading = ref(true);
const loadError = ref('');
const approvers = ref({});
const approversSchool = ref({});

/*
 * แบ่งหน้า: หน้าละ 25 รายการ
 *   backend ส่งมาเรียงใหม่ → เก่า (ORDER BY id DESC) → หน้า 1 = ล่าสุด
 *   เปลี่ยนสถานะ/ปี/สโคป → กลับไปหน้า 1
 */
const PER_PAGE = 25;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(requests.value.length / PER_PAGE)));
const curPage = computed(() => Math.min(page.value, pageCount.value));
const pagedRequests = computed(() => {
  const start = (curPage.value - 1) * PER_PAGE;
  // แสดงจากล่างขึ้นบน: เลขรายการมาก (ใหม่กว่า) อยู่บนสุดของหน้านั้น
  return requests.value.slice(start, start + PER_PAGE).reverse();
});

async function load() {
  loading.value = true;
  loadError.value = '';
  const params = [];
  if (status.value) params.push('status=' + UI.encodePath(status.value));
  if (year.value) params.push('year=' + year.value);
  params.push('group=' + groupParam.value);
  try {
    const data = await api.get('/travel?' + params.join('&'));
    // เรียงจากเก่า → ใหม่ (backend ส่งมาใหม่ → เก่า) → หน้า 1 = รายการแรก
    requests.value = (data.requests || []).slice().reverse();
    approvers.value = data.travelApprovers || {};
    approversSchool.value = data.travelApproversSchool || {};
  } catch (e) {
    requests.value = [];
    loadError.value = e.message;
  } finally {
    loading.value = false;
  }
}

watch([status, year, groupParam], () => {
  // เปลี่ยนสถานะ/ปี/สโคป → ไปหน้าสุดท้าย (รายการล่าสุด)
  loadLatest();
});

/** โหลดแล้วไปหน้าสุดท้าย (รายการล่าสุด) — ใช้ตอนเปิดหน้า/เปลี่ยนตัวกรอง */
async function loadLatest() {
  await load();
  page.value = pageCount.value;
}

onMounted(loadLatest);

/* ---------- สิทธิ์อนุมัติ ----------
 * โครงสร้างต่างกันตามสายของ "ผู้ขอ" ไม่ใช่สายของหน้าที่เห็น
 *   สาย สพป.   : ขั้น1 supervisor, ขั้น2 approver
 *   สายสถานศึกษา: ขั้น1 reviewer, ขั้น2 supervisor, ขั้น3 approver
 *
 * ⚠️ จำนวนขั้นไม่ได้นับจากค่ากลางของระบบ แต่มาจากคอลัมน์ที่ admin เลือกไว้
 *   รายคนในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (คอลัมน์ที่ไม่ได้เลือก = ข้ามไป)
 *   backend ส่ง chain มาให้ในแต่ละรายการ เช่น [1,2] = supervisor → approver
 */
function requestIsSchool(r) {
  return (r.user_group || 'office') === 'school';
}

/** สายอนุมัติของคำขอนี้ — ไม่มีค่า (ข้อมูลเก่า) → ค่าเริ่มต้นตามกลุ่ม */
const chainOf = (r) => (Array.isArray(r.chain) && r.chain.length
  ? r.chain
  : (requestIsSchool(r) ? [1, 2, 3] : [1, 2]));

/** ขั้นถัดไปที่ต้องดำเนินการ (เลขขั้น) หรือ null ถ้าครบสายแล้ว */
function nextLevel(r) {
  const chain = chainOf(r);
  const done = UI.approvalDone(r);
  return done < chain.length ? chain[done] : null;
}

/** ผู้ใช้คนนี้อนุมัติคำขอนี้ในขั้นที่ยังรออยู่หรือไม่ */
function canApprove(r) {
  if (!Auth.isLoggedIn() || !r || r.status !== 'pending') return false;
  const u = Auth.user;
  if (!u) return false;
  if (u.role === 'admin') return true;
  if (!u.can_approve) return false;

  const next = nextLevel(r);
  if (next == null) return false;
  const school = requestIsSchool(r);
  /*
   * ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติไว้ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   → ขั้นผู้อนุมัติของคำขอใบนี้เป็นของ "คนที่เลือก" เท่านั้น
   */
  const finalLv = school ? 3 : 2;
  if (Number(r.final_approver_id) && next === finalLv) {
    return Number(r.final_approver_id) === u.id;
  }
  /*
   * ผู้ยื่นเลือกผู้บังคับบัญชาขั้นต้นเอง (สาย สพป. · ผู้ใช้สั่ง 30 พ.ย. 2569)
   *   → ขั้นที่ 1 ของคำขอใบนี้เป็นของ "คนที่เลือก" เท่านั้น
   */
  if (!school && Number(r.chosen_supervisor_id) && next === 1) {
    return Number(r.chosen_supervisor_id) === u.id;
  }
  /*
   * ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้นไว้ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   → ขั้นที่ 2 ของคำขอใบนี้เป็นของ "คนที่เลือก" เท่านั้น
   */
  if (school && Number(r.chosen_supervisor_id) && next === 2) {
    return Number(r.chosen_supervisor_id) === u.id;
  }
  const entry = school
    ? approversSchool.value[String(r.user_id)]
    : approvers.value[String(r.user_id)];
  if (!entry) return false;

  // เลขขั้น → ช่องที่ตั้ง (ข้ามคอลัมน์ที่ไม่ได้เลือกไปแล้ว)
  const field = school
    ? ['reviewer', 'supervisor', 'approver'][next - 1]
    : ['supervisor', 'approver'][next - 1];
  return !!field && Number(entry[field]) === u.id;
}

function canDecide(r) {
  if (!Auth.isLoggedIn() || !r || r.status !== 'pending') return false;
  if (Auth.isAdmin()) return true;
  return canApprove(r);
}

/** ป้ายปุ่มอนุมัติตามขั้น — สายสถานศึกษาขั้นแรกใช้คำว่า "ตรวจสอบ" */
function approveButtonLabel(r) {
  const next = nextLevel(r);
  const school = requestIsSchool(r);
  if (school && next === 1) return '⊙ ตรวจสอบ';
  // สายสถานศึกษา ขั้นที่ 2 = ผู้อนุมัติขั้นต้น
  if (school && next === 2) return '● อนุมัติขั้นต้น';
  // สาย สพป.: ขั้นแรก (ถ้ายังไม่ใช่ขั้นสุดท้าย) = ผู้บังคับบัญชาขั้นต้น
  const required = Number(r.required_levels) || 0;
  const isFinalStep = required > 0 && next >= required;
  return next === 1 && !isFinalStep ? '● ควรอนุญาต' : '● อนุญาต';
}

/** เลขที่เอกสาร — รายการเก่าที่ไม่มีเลขต้องแสดงเป็นขีดกลาง ไม่ใช่ช่องว่าง */
function noOf(r) {
  return r.travel_no || '-';
}

function attachmentOf(r) {
  try {
    const raw = r.form_data;
    const fd = typeof raw === 'string' ? JSON.parse(raw) : raw || {};
    return fd.attachment || '';
  } catch {
    return '';
  }
}

function nameOf(r) {
  const first = [(r.user_title || '') + (r.first_name || ''), r.last_name || '']
    .filter(Boolean)
    .join(' ');
  return first || r.full_name || '';
}

/* ---------- รายละเอียด ---------- */
const detail = ref(null);

function openDetail(r) {
  detail.value = r;
}

/* ---------- ยื่นคำขอ / แก้ไขคำขอ ---------- */
const formOpen = ref(false);
const formSaving = ref(false);
/** record ที่กำลังแก้ไข (null = ยื่นใหม่) */
const editTarget = ref(null);

function openForm() {
  editTarget.value = null;
  formOpen.value = true;
}

function openEdit(r) {
  editTarget.value = r;
  formOpen.value = true;
}

/**
 * ผู้จองแก้ไขคำขอของตัวเองได้ (ผู้ใช้สั่ง 5 พ.ย. 2569)
 *   · เฉพาะตอนที่ยังไม่มีใครอนุมัติ (pending + approval_level = 0)
 *   · ผู้ใช้สั่ง 26 พ.ย. 2569: คำขอที่ถูก "ส่งกลับเพื่อแก้ไข" (returned) แก้ได้เช่นกัน
 *   · ผู้ใช้สั่ง 6 ธ.ค. 2569: **admin แก้ไขได้ทุกสถานะ** (แม้อนุมัติครบแล้ว)
 *     รวมถึงแก้ผลการพิจารณา (ติ๊ก อนุญาต/อนุมัติ) ในฟอร์มแก้ไข
 */
function canEditTravel(r) {
  if (Auth.isAdmin()) return true;
  const editable = r.status === 'pending' || r.status === 'returned';
  return r.user_id === Auth.user?.id && editable && !Number(r.approval_level || 0);
}

async function submitForm(payload) {
  formSaving.value = true;
  try {
    const editing = editTarget.value;
    const { attachment, ...rest } = payload;
    const body = { ...rest };
    for (const [k, v] of Object.entries(body)) {
      if (v && typeof v === 'object') body[k] = JSON.stringify(v);
    }
    let res;
    if (editing) {
      // แก้ไข: PUT /travel/:id (multipart เมื่อมีไฟล์ใหม่)
      if (attachment) {
        const fd = new FormData();
        for (const [k, v] of Object.entries(body)) fd.append(k, v);
        fd.append('attachment', attachment);
        res = await api.putForm('/travel/' + editing.id, fd);
      } else {
        res = await api.put('/travel/' + editing.id, body);
      }
    } else if (attachment) {
      // มีไฟล์แนบ → ต้องส่งเป็น multipart/form-data
      const fd = new FormData();
      for (const [k, v] of Object.entries(body)) fd.append(k, v);
      fd.append('attachment', attachment);
      res = await fetch('/api/travel', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + Auth.token },
        body: fd,
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
    } else {
      res = await api.post('/travel', body);
    }
    UI.toast(res.message);
    formOpen.value = false;
    editTarget.value = null;
    await load();
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    formSaving.value = false;
  }
}

/* ---------- พิจารณา ---------- */
const decideOpen = ref(false);
const decideTarget = ref(null);
const decideMode = ref('level1');
/** ชื่อขั้นที่แสดงบนหัวหน้าต่าง (เช่น "อนุมัติขั้นต้น" ของสายสถานศึกษา) */
const decideStepTitle = ref('');

/**
 * เปิดหน้าต่างพิจารณา และเลือกรูปแบบให้ตรงกับขั้น
 *   ขั้น 1 สายสถานศึกษา → 'forward'  (ผู้ตรวจสอบ: เสนอเรื่อง ไม่บันทึกความเห็น)
 *   ขั้น 2 สายสถานศึกษา → 'level1'   (ผู้อนุมัติขั้นต้น: ควรอนุญาต/ไม่ควรอนุญาต)
 *   ขั้น 1 สาย สพป.     → 'level1'   (ผู้บังคับบัญชาขั้นต้น)
 *   ขั้นสุดท้าย          → 'final'    (อนุญาต/ไม่อนุญาต + ตำแหน่ง)
 */
function openDecide(r) {
  const next = nextLevel(r);
  const school = requestIsSchool(r);
  /*
   * ขั้นสุดท้ายของสายจริง = ผู้อนุมัติ (ไม่ใช่ผู้บังคับบัญชาขั้นต้น)
   *   ใช้ required_levels ที่ API คืนมา — สายที่มีขั้นเดียว (เช่น approval_travel = 1)
   *   ผู้อนุมัติคนนั้นคือ "ผู้อนุมัติ" (ปุ่ม/ตัวเลือกแบบ อนุญาต/อนุมัติ) ไม่ใช่ขั้นต้น
   */
  const required = Number(r.required_levels) || 0;
  const isFinalStep = required > 0 && next >= required;
  decideStepTitle.value = '';
  if (school && next === 1) decideMode.value = 'forward';
  else if (school && next === 2) {
    decideMode.value = 'level1';
    decideStepTitle.value = 'อนุมัติขั้นต้น';
  } else if (!school && next === 1 && !isFinalStep) decideMode.value = 'level1';
  else decideMode.value = 'final';

  decideTarget.value = r;
  decideOpen.value = true;
}

async function onDecide(out) {
  const r = decideTarget.value;
  if (!r) return;
  decideOpen.value = false;

  try {
    let res;
    if (decideMode.value === 'forward') {
      // ผู้ตรวจสอบสายสถานศึกษา: ส่ง approve ว่าง ๆ ไม่บันทึกความเห็น
      // (ถ้าเลือก "เสนอเรื่องถึง" → ส่งคนที่เลือกไปด้วย ผู้ใช้สั่ง 26 พ.ย. 2569)
      const body = {};
      if (out && Number(out.chosen_supervisor_id)) body.chosen_supervisor_id = Number(out.chosen_supervisor_id);
      res = await api.put(`/travel/${r.id}/approve`, body);
    } else {
      const note = JSON.stringify({ choices: out.choices || [], reasonMap: out.reasonMap || {} });
      /*
       * ส่งตำแหน่งที่เลือกไปด้วยเมื่อมี
       *   · ขั้นสุดท้าย (ทุกสาย)
       *   · ขั้น "อนุมัติขั้นต้น" ของสายสถานศึกษา (ผู้ใช้สั่ง 12 พ.ย. 2569)
       * เซิร์ฟเวอร์บันทึกลง approval_data[].position → เอกสารแสดงตำแหน่งที่เลือก
       */
      const body = { note };
      if (out && out.position) body.position = out.position;
      // ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติ (ผู้ใช้สั่ง 26 พ.ย. 2569)
      if (out && Number(out.final_approver_id)) body.final_approver_id = Number(out.final_approver_id);
      res = await api.put(`/travel/${r.id}/approve`, body);
    }
    UI.toast(res.message);
    // อัปเดตเฉพาะแถวนี้ ตารางไม่หายไปรีโหลดทั้งหน้า
    applyRow(requests.value, r.id, res, load);
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ส่งกลับเพื่อแก้ไข (ผู้ใช้สั่ง 26 พ.ย. 2569) ---------- */
const returnOpen = ref(false);
const returnTarget = ref(null);

/**
 * ปุ่ม "ส่งกลับเพื่อแก้ไข" — เฉพาะผู้ตรวจสอบ (ขั้นที่ 1 ของสายสถานศึกษา)
 *   และต้องเป็นผู้ที่มีสิทธิ์พิจารณาขั้นนั้นจริง
 */
function canReturn(r) {
  if (!canApprove(r)) return false;
  if (!requestIsSchool(r)) return false;
  return nextLevel(r) === 1;
}

function openReturn(r) {
  returnTarget.value = r;
  returnOpen.value = true;
}

function onReturned({ id, row }) {
  applyRow(requests.value, id, { row }, load);
}

/* ---------- ลบ ---------- */
async function remove(r) {
  const yes = await UI.confirm('ต้องการลบรายการคำขอนี้ใช่หรือไม่?', { danger: true, okText: 'ลบ' });
  if (!yes) return;
  try {
    const res = await api.del('/travel/' + r.id);
    UI.toast(res.message);
    if (!removeRow(requests.value, r.id)) load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- กำหนดผู้อนุมัติ ---------- */
const approversOpen = ref(false);
const approversSaving = ref(false);

async function saveApprovers({ office, school }) {
  approversSaving.value = true;
  try {
    await api.put('/settings/travel-approvers', office);
    const res = await api.put('/settings/travel-approvers-school', school);
    UI.toast(res.message);
    approversOpen.value = false;
    await load();
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    approversSaving.value = false;
  }
}

/* ---------- ดาวน์โหลด Excel ---------- */
const STATUS_TH = {
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  returned: 'ส่งกลับเพื่อแก้ไข',
  cancelled: 'ยกเลิก',
};

function openExportDialog() {
  ExportFilterDialog.open({
    years: [curYear, curYear - 1],
    title: pageTitle.value,
    getRows: async (yBE, m, wkStart, wkEnd) => {
      const qs = [];
      if (yBE) qs.push('year=' + yBE);
      qs.push('group=' + groupParam.value);
      const data = await api.get('/travel?' + qs.join('&'));
      const rows = ExportFilterDialog.filterRows(
        data.requests || [],
        'date_from',
        yBE,
        m,
        wkStart,
        wkEnd,
      );
      const headers = [
        'เลขที่คำขอ',
        'เรื่อง',
        'ผู้ขอ',
        'สถานที่',
        'วันเดินทาง',
        'ถึงวันที่',
        'จำนวนวัน',
        'สถานะ',
      ];
      const out = rows.map((r) => [
        r.travel_no || '',
        r.title || '',
        nameOf(r),
        r.destination || '',
        r.date_from ? UI.date(r.date_from) : '',
        r.date_to ? UI.date(r.date_to) : '',
        r.days || 1,
        STATUS_TH[r.status] || r.status || '',
      ]);
      return { rows: out, headers, fileName: pageTitle.value };
    },
  });
}
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title"><span class="pi">✈</span>{{ pageTitle }}</div>
      <div class="page-desc">ยื่นคำขอเดินทางไปราชการ รอผู้อนุมัติ</div>
    </div>
    <button v-if="canSubmit" class="btn btn-primary" @click="openForm">
      ✈ ยื่นคำขอไปราชการ
    </button>
  </div>

  <!-- ---------- ตัวกรอง ---------- -->
  <div class="filter-row" style="display: flex; align-items: center; gap: 10px">
    <select id="trv-status" v-model="status">
      <option value="">ทุกสถานะ</option>
      <option value="pending">รออนุมัติ</option>
      <option value="approved">อนุมัติแล้ว</option>
      <option value="rejected">ไม่อนุมัติ</option>
      <option value="returned">ส่งกลับเพื่อแก้ไข</option>
      <option value="cancelled">ยกเลิก</option>
    </select>
    <select id="trv-year" v-model="year">
      <option :value="String(curYear)">{{ curYear }}</option>
      <option :value="String(curYear - 1)">{{ curYear - 1 }}</option>
      <option value="">ทุกปี</option>
    </select>

    <button
      class="btn btn-primary"
      style="background: #059669; margin-left: auto"
      title="ดาวน์โหลดข้อมูลเป็นไฟล์ Excel ตามตัวกรอง"
      @click="openExportDialog"
    >
      ⬇ ดาวน์โหลดข้อมูล
    </button>
    <button
      v-if="Auth.isAdmin()"
      class="btn btn-primary"
      style="font-size: 13px"
      @click="approversOpen = true"
    >
      ⊛ กำหนดผู้อนุมัติ
    </button>
  </div>

  <!-- ---------- ตาราง ---------- -->
  <div class="card">
    <div class="card-title">
      ▭ รายการขออนุมัติ/อนุญาตเดินทางไปราชการ ({{ requests.length }} รายการ)
    </div>

    <!-- เลขหน้า (ด้านบนขวา · หน้าละ 25 รายการ · หน้า 1 = รายการแรก · หน้าสุดท้าย = ล่าสุด) -->
    <Pagination :total="requests.length" :per-page="PER_PAGE" :page="curPage" @update:page="page = $event" />

    <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>

    <div v-else-if="loadError" class="empty-state"><span class="em">⚠️</span>{{ loadError }}</div>

    <div v-else-if="requests.length === 0" class="empty-state">
      <span class="em">✈</span>ยังไม่มีรายการ
    </div>

    <div v-else class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>เลขที่คำขอ</th>
            <th>เรื่อง</th>
            <th>สถานที่</th>
            <th>วันเดินทาง</th>
            <th class="num">จำนวนวัน</th>
            <th>สถานะ</th>
            <th>เอกสารแนบ</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in pagedRequests" :key="r.id">
            <td>{{ noOf(r) }}</td>
            <td>
              {{ r.title }}
              <!-- เหตุผลที่ส่งกลับ (เห็นเฉพาะผู้ยื่น/admin) -->
              <div
                v-if="r.status === 'returned' && r.revision_note"
                class="hint"
                style="color: #b45309; margin-top: 4px; white-space: pre-wrap"
              >
                ↩ สิ่งที่ให้แก้ไข: {{ r.revision_note }}
              </div>
            </td>
            <td>{{ r.destination }}</td>
            <td>{{ UI.date(r.date_from) }} ถึง {{ UI.date(r.date_to) }}</td>
            <td class="num">{{ r.days }}</td>
            <td><StatusBadge :status="r.status" /></td>
            <td>
              <a
                v-if="attachmentOf(r)"
                :href="'/uploads/' + UI.encodePath(attachmentOf(r))"
                target="_blank"
                style="color: #2563eb; text-decoration: underline"
                @click.stop
                >✈ ดูเอกสาร</a
              >
              <span v-else style="color: #9ca3af">-</span>
            </td>
            <td>
              <div class="status-btns">
                <button class="btn btn-xs btn-outline" @click="openDetail(r)">👁️</button>
                <button
                  v-if="canApprove(r)"
                  class="btn btn-xs btn-primary"
                  @click="openDecide(r)"
                >
                  {{ approveButtonLabel(r) }}
                </button>
                <!-- ส่งกลับเพื่อแก้ไข — ผู้ตรวจสอบ (ขั้นที่ 1 สายสถานศึกษา) ผู้ใช้สั่ง 26 พ.ย. 2569 -->
                <button
                  v-if="canReturn(r)"
                  id="travel-return-btn"
                  class="btn btn-xs btn-outline"
                  style="border-color: #b45309; color: #b45309"
                  title="ส่งกลับเพื่อให้แก้ไข"
                  @click="openReturn(r)"
                >
                  ↩ ส่งกลับเพื่อแก้ไข
                </button>
                <button
                  v-if="canEditTravel(r)"
                  class="btn btn-xs btn-outline"
                  title="แก้ไขคำขอ"
                  @click="openEdit(r)"
                >
                  ✎
                </button>
                <button
                  v-if="Auth.isAdmin() || r.user_id === Auth.user?.id"
                  class="btn btn-xs btn-outline danger-btn"
                  @click="remove(r)"
                >
                  ✕
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- ---------- หน้าต่างย่อย ---------- -->
  <TravelForm
    v-if="formOpen"
    :saving="formSaving"
    :scope="props.scope"
    :record="editTarget"
    @close="formOpen = false"
    @submit="submitForm"
  />

  <TravelDoc v-if="detail" :record="detail" @close="detail = null" />

  <TravelDecide
    v-if="decideOpen"
    :record="decideTarget"
    :mode="decideMode"
    :step-title="decideStepTitle"
    :scope="props.scope"
    @close="decideOpen = false"
    @confirm="onDecide"
  />

  <TravelReturnModal
    v-if="returnOpen"
    :record="returnTarget"
    @close="returnOpen = false"
    @done="onReturned"
  />

  <TravelApprovers
    v-if="approversOpen"
    :saving="approversSaving"
    @close="approversOpen = false"
    @save="saveApprovers"
  />
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
