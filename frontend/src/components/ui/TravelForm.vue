<script setup>
/**
 * TravelForm — แบบฟอร์มยื่นคำขอ/อนุญาตเดินทางไปราชการ
 *
 * ย้ายจาก TravelView.openForm() ที่สร้าง DOM ผ่าน UI.h()
 * เป็น Vue component ที่ผูก v-model โดยตรง
 *
 * โครงสร้างแบบฟอร์มและข้อความตรงกับของเดิมทุกตัวอักษร เพราะเอกสารนี้ถูกส่งออกเป็น
 * หนังสือราชการ จึงห้ามเปลี่ยนถ้อยคำหรือลำดับบรรทัดใด ๆ
 *
 * ข้อมูลที่เก็บลง form_data ตรงกับ backend และ TravelDoc.vue อ่านกลับได้
 */
import { ref, computed, watch, onMounted } from 'vue';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import api from '../../api/client.js';
import { schoolDisplayName } from '../../lib/school-name.js';
import { approvePositionOptions } from '../../lib/approve-position.js';
import AppModal from './AppModal.vue';
import ThaiDateField from './ThaiDateField.vue';

const props = defineProps({
  /** true = กำลังส่ง (ปิดปุ่มไว้กันกดซ้ำ) */
  saving: { type: Boolean, default: false },
  /** 'office' = เจ้าหน้าที่ สพป. · 'school' = เจ้าหน้าที่สถานศึกษา (หน้าต่างแยกกันชัดเจน) */
  scope: { type: String, default: 'office' },
  /** record เดิม — ส่งมาเมื่อ "แก้ไขคำขอ" (ไม่ส่ง = ยื่นใหม่) */
  record: { type: Object, default: null },
});

const emit = defineEmits(['close', 'submit']);

const isEdit = computed(() => !!props.record);

const todayISO = UI.today();
const buddhaYear = new Date().getFullYear() + 543;

/* ---------- ค่าเริ่มต้นของผู้ยื่น ---------- */
const user = computed(() => Auth.user || {});

/**
 * ข้อมูล "ผู้ยื่นคำขอ" ที่ใช้แสดงหัวฟอร์ม/เขียนที่
 *
 * ผู้ใช้สั่ง 6 ธ.ค. 2569: admin กดแก้ไขรายการของคนอื่น → ต้องยังเป็นชื่อ/ตำแหน่ง
 *   ของ **เจ้าของรายการ** ไม่ใช่ของ admin ที่ล็อกอินอยู่
 *   → โหมดแก้ไข (มี record) ใช้ข้อมูลผู้สร้างที่ API ส่งมา (user_title/full_name/position/workplace)
 */
const applicant = computed(() => {
  const r = props.record;
  if (!r) return user.value;
  return {
    title: r.user_title || '',
    first_name: r.first_name || '',
    last_name: r.last_name || '',
    full_name: r.full_name || '',
    position: r.position || '',
    workplace: r.workplace || '',
    current_school: r.current_school || r.workplace || '',
    department: '',
    group: '',
  };
});

const fullName = computed(() => {
  const a = applicant.value;
  const parts = [a.first_name || '', a.last_name || ''].filter(Boolean).join(' ');
  return parts || a.full_name || '';
});
const titleName = computed(() => applicant.value.title || '');

/** หน้าต่างของสถานศึกษา (แยกจากของ สพป. อย่างชัดเจน) */
const isSchoolScope = computed(() => props.scope === 'school');

/* ---------- admin แก้ไขผลการพิจารณา (ผู้ใช้สั่ง 6 ธ.ค. 2569) ---------- */
/*
 * admin แก้ไขรายการที่อนุมัติแล้วได้ รวมถึง "ติ๊ก อนุญาต/อนุมัติ" ในเอกสาร
 *   ผลการพิจารณาเก็บใน travel_requests.approval_data[] แต่ละขั้นมี note = JSON
 *   { choices: [...], reasonMap: {...} } และ position ของผู้ลงนาม
 *   → ฟอร์มแก้ไข (admin) แสดงตัวเลือกของแต่ละขั้นให้ติ๊ก/แก้ตำแหน่ง แล้วส่งกลับเป็น approval_data
 */
const isAdminUser = computed(() => Auth.isAdmin());
const ADMIN_OPTS_OFFICE = [
  { key: 'ควรอนุญาต', reason: false },
  { key: 'ไม่ควรอนุญาต', reason: true },
  { key: 'ควรอนุมัติ', reason: false },
  { key: 'ไม่ควรอนุมัติ', reason: true },
  { key: 'อนุญาต', reason: false },
  { key: 'ไม่อนุญาต', reason: true },
  { key: 'อนุมัติ', reason: false },
  { key: 'ไม่อนุมัติ', reason: true },
];
const ADMIN_OPTS_SCHOOL = [
  { key: 'ควรอนุญาต', reason: false },
  { key: 'ไม่ควรอนุญาต', reason: true },
  { key: 'อนุญาต', reason: false },
  { key: 'ไม่อนุญาต', reason: true },
];
const adminOpts = computed(() => (isSchoolScope.value ? ADMIN_OPTS_SCHOOL : ADMIN_OPTS_OFFICE));
/** ผลการพิจารณาที่มีอยู่ — [{ level, name, position, choices: [], reasons: {} }] */
const adminAppr = ref([]);

function loadAdminApprovals(rec) {
  adminAppr.value = [];
  if (!rec || !isAdminUser.value) return;
  const list = Array.isArray(rec.approvals) ? rec.approvals : [];
  adminAppr.value = list.map((a) => {
    let n = {};
    try { n = typeof a.note === 'string' ? JSON.parse(a.note || '{}') : (a.note || {}); } catch (e) { n = {}; }
    if (!n || typeof n !== 'object') n = {};
    return {
      level: Number(a.level) || 0,
      name: a.name || '',
      position: a.position || '',
      at: a.at || '',
      /** วันที่พิจารณา (ISO YYYY-MM-DD) สำหรับช่อง ThaiDateField — แก้เฉพาะวันที่ ไม่แตะเวลา/ส่วนอื่น */
      atDate: String(a.at || '').slice(0, 10),
      choices: Array.isArray(n.choices) ? n.choices.map(String) : [],
      reasons: n.reasonMap && typeof n.reasonMap === 'object' ? { ...n.reasonMap } : {},
    };
  });
}

function toggleAdminChoice(row, key, on) {
  const set = new Set(row.choices);
  if (on) set.add(key); else set.delete(key);
  row.choices = [...set];
}

/** ตำแหน่งที่ลงนาม — ใช้ตัวเลือกกลางเดียวกันกับหน้าอนุมัติ */
const adminPosOptions = computed(() => approvePositionOptions(Auth.user?.position));

/**
 * "เขียนที่" เริ่มต้น
 *   - สพป.   → สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2
 *   - สถานศึกษา → ชื่อสถานศึกษา โดยเอารหัสออกและใช้คำว่า "โรงเรียน" นำหน้า
 *     (เช่น "54020001 บ้านน้ำริน" → "โรงเรียนบ้านน้ำริน")
 */
function defaultWritingAt() {
  if (!isSchoolScope.value) return 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2';
  const a = applicant.value;
  return schoolDisplayName(a.current_school || a.workplace || '');
}

/** กลุ่ม/หน่วย — สถานศึกษาใช้ชื่อโรงเรียน (ตัดรหัสออก ใช้คำว่า "โรงเรียน") */
const deptText = computed(() => {
  const a = applicant.value;
  const raw = a.workplace || a.department || a.group || '-';
  return isSchoolScope.value ? schoolDisplayName(raw) : raw;
});

/* ---------- ฟอร์ม ---------- */
/**
 * แปลงค่าที่พิมพ์ในช่องตัวเลข/จำนวนเงินเป็นตัวเลข
 *
 * ผู้ใช้สั่ง 4 ธ.ค. 2569: "ช่องพิมพ์ข้อความ, ช่องพิมพ์ตัวเลข, ช่องใส่จำนวนเงิน ให้ใส่เครื่องหมาย ',' ได้"
 *   → ช่องตัวเลข/เงินเปลี่ยนเป็น `type="text"` (รับ , ได้) แล้วแปลงด้วยฟังก์ชันนี้ตอนใช้ค่าจริง
 *   "1,200.50" → 1200.5 · "๑,๒๐๐" ไม่รองรับ (เลขไทย) · "" / "0" → 0
 */
function numVal(v) {
  const s = String(v == null ? '' : v).replace(/,/g, '').replace(/[^\d.-]/g, '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** แสดงค่าในช่องตัวเลข: 0 หรือว่าง → ช่องว่าง (พิมพ์ต่อได้เลย ไม่ติด "0" นำหน้า) · จัด , ให้ด้วย */
function numText(v) {
  const n = numVal(v);
  return n ? formatNumInput(String(n)) : '';
}

/**
 * จัดรูปแบบตัวเลขขณะพิมพ์ (ผู้ใช้สั่ง 6 ธ.ค. 2569)
 *   "1200" → "1,200" · "1234567.5" → "1,234,567.5" · "1234567.89" → "1,234,567.89"
 *   · เก็บ "." ได้ 1 ตัว ทศนิยมไม่เกิน 2 หลัก
 *   · ตัดอักขระอื่นออก (พิมพ์ , เองก็ได้ — จะถูกจัดให้ใหม่)
 */
function formatNumInput(v) {
  const raw = String(v == null ? '' : v).replace(/,/g, '').replace(/[^\d.]/g, '');
  if (!raw) return '';
  const dot = raw.indexOf('.');
  let intPart = dot === -1 ? raw : raw.slice(0, dot);
  const decPart = dot === -1 ? '' : raw.slice(dot + 1).replace(/\./g, '').slice(0, 2);
  intPart = intPart.replace(/^0+(?=\d)/, '');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dot === -1 ? grouped : `${grouped}.${decPart}`;
}

/** จำนวนเต็ม (เช่น จำนวนคณะ) — คั่นหลักพัน ไม่รับทศนิยม */
function formatIntInput(v) {
  const raw = String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return raw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** พิมพ์ในช่องจำนวนเงิน → จัดรูปแบบทันที (คงตำแหน่งเคอร์เซอร์ไว้ใกล้เดิม) */
function onMoneyInput(field, e, key) {
  const el = e.target;
  const fromEnd = el.value.length - (el.selectionStart || 0);
  const formatted = formatNumInput(el.value);
  if (key) f.value[field][key] = formatted;
  else f.value[field] = formatted;
  // เขียนค่าที่จัดรูปแล้วกลับลงช่อง และวางเคอร์เซอร์ให้ต่อเนื่อง
  el.value = formatted;
  const pos = Math.max(0, formatted.length - fromEnd);
  try { el.setSelectionRange(pos, pos); } catch (err) { /* ช่องที่ไม่รองรับ */ }
}

/** พิมพ์ในช่องจำนวนเต็ม (จำนวนคณะ) → จัดรูปแบบทันที */
function onIntInput(field, e) {
  const el = e.target;
  const fromEnd = el.value.length - (el.selectionStart || 0);
  const formatted = formatIntInput(el.value);
  f.value[field] = formatted;
  el.value = formatted;
  const pos = Math.max(0, formatted.length - fromEnd);
  try { el.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
}

const f = ref({
  writing_at: defaultWritingAt(),
  form_date: todayISO,
  companions: '',
  travel_subject: '',
  destination: '',
  order_doc: '',
  order_date: '',
  expense_type: 'none',
  expense_budget_amount: '',
  expense_fund_source: '',
  expense_project: '',
  expense_project_amount: '',
  expense_items: { baht: '', hotel: '', transport: '', other: '' },
  vehicle_type: 'gov',
  plate_number: '',
  other_vehicle: '',
  date_from: todayISO,
  date_to: todayISO,
  days: 1,
  /** ผู้บังคับบัญชาขั้นต้นที่เลือกเอง (เฉพาะฝั่ง สพป.) — ผู้ใช้สั่ง 30 พ.ย. 2569 */
  chosen_supervisor_id: '',
});

/** รายชื่อผู้บังคับบัญชาขั้นต้น (จากหน้า ⊛ กำหนดผู้อนุมัติไปราชการ คอลัมน์ผู้บังคับบัญชาขั้นต้น) */
const supervisorOptions = ref([]);

const attachment = ref(null);
const attachmentName = ref('');

/*
 * รายชื่อบุคลากร สพป. (ไม่รวมสถานศึกษา) สำหรับช่อง "พร้อมด้วยคณะ"
 * ผู้ใช้ขอ: ใส่จำนวนคณะกี่คน → แสดงช่องเลือกชื่อเท่านั้น ช่องละ 1 คน มีเลขลำดับนำหน้า
 */
const staff = ref([]);
const companionNames = ref([]);

onMounted(async () => {
  try {
    const res = await api.get('/users/active');
    staff.value = (res.users || []).filter((u) => u.user_group !== 'school');
  } catch {
    /* โหลดรายชื่อไม่ได้ → ยังใช้ฟอร์มได้ (ช่องเลือกจะว่าง) */
  }
  /*
   * ผู้บังคับบัญชาขั้นต้น (เฉพาะสาย สพป.) — ผู้ใช้สั่ง 30 พ.ย. 2569
   *   ตัวเลือกมาจากหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (คอลัมน์ผู้บังคับบัญชาขั้นต้น)
   */
  if (!isSchoolScope.value) {
    try {
      const d = await api.get('/travel/supervisor-candidates');
      supervisorOptions.value = d.supervisors || [];
    } catch {
      supervisorOptions.value = [];
    }
  }
  // โหมดแก้ไข: เติมค่าจาก record เดิม (ต้องรอ staff โหลดก่อน เพื่อจับคู่ชื่อ→id ได้)
  if (props.record) fillFromRecord(props.record);
  // admin: เตรียมผลการพิจารณาที่มีอยู่ให้แก้ไขได้ (ผู้ใช้สั่ง 6 ธ.ค. 2569)
  if (props.record) loadAdminApprovals(props.record);
});

/**
 * เติมค่าฟอร์มจาก record เดิม (โหมดแก้ไข)
 *   ข้อมูลหลักอยู่ในคอลัมน์ (title/destination/date_from/date_to/days)
 *   ข้อมูลรายละเอียดอยู่ใน form_data (ดู submit())
 */
function fillFromRecord(rec) {
  let fd = rec.form_data || {};
  if (typeof fd === 'string') {
    try { fd = JSON.parse(fd || '{}'); } catch (e) { fd = {}; }
  }
  if (!fd || typeof fd !== 'object') fd = {};

  const items = fd.expense_items && typeof fd.expense_items === 'object' ? fd.expense_items : {};
  const names = Array.isArray(fd.companion_names) ? fd.companion_names.map((s) => String(s || '').trim()).filter(Boolean) : [];

  f.value = {
    writing_at: fd.writing_at || defaultWritingAt(),
    form_date: fd.form_date || todayISO,
    companions: Number(fd.companions) || names.length || '',
    travel_subject: fd.travel_subject || rec.title || '',
    destination: rec.destination || '',
    order_doc: fd.order_doc || '',
    order_date: fd.order_date || '',
    expense_type: fd.expense_type || 'none',
    expense_budget_amount: numText(fd.expense_budget_amount),
    expense_fund_source: fd.expense_fund_source || '',
    expense_project: fd.expense_project || '',
    expense_project_amount: numText(fd.expense_project_amount),
    expense_items: {
      baht: numText(items.baht),
      hotel: numText(items.hotel),
      transport: numText(items.transport),
      other: numText(items.other),
    },
    vehicle_type: fd.vehicle_type || 'gov',
    plate_number: fd.plate_number || '',
    other_vehicle: fd.other_vehicle || '',
    date_from: String(rec.date_from || '').slice(0, 10) || todayISO,
    date_to: String(rec.date_to || rec.date_from || '').slice(0, 10) || todayISO,
    days: Number(rec.days) || 1,
    chosen_supervisor_id: rec.chosen_supervisor_id ? String(rec.chosen_supervisor_id) : '',
  };

  companionNames.value = names.slice(0, Math.min(50, Math.max(names.length, Number(fd.companions) || 0)));
  f.value.companions = companionNames.value.length ? formatIntInput(String(companionNames.value.length)) : '';

  /*
   * วันที่ไปราชการ — ใช้ form_data.dates ถ้ามี (ข้อมูลใหม่)
   *   ข้อมูลเก่าที่เก็บแต่ช่วงวันที่ → ขยายเป็นรายวันให้ตรงกับที่เคยติ๊ก
   */
  const savedDates = Array.isArray(fd.dates)
    ? fd.dates.map((x) => String(x || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
    : [];
  selectedDates.value = savedDates.length
    ? savedDates
    : expandRange(rec.date_from, rec.date_to || rec.date_from);
  syncSelectedDates();
  const firstDate = selectedDates.value[0];
  if (firstDate) {
    const d = new Date(firstDate + 'T00:00:00');
    calMonth.value = new Date(d.getFullYear(), d.getMonth(), 1);
  }

  expenseChecked.value = {
    baht: Number(items.baht) > 0,
    hotel: Number(items.hotel) > 0,
    transport: Number(items.transport) > 0,
    other: Number(items.other) > 0,
  };

  if (fd.attachment) attachmentName.value = 'ไฟล์เดิม: ' + String(fd.attachment).split('/').pop();
}

/** จำนวนช่องเลือกชื่อ = จำนวนคณะที่กรอก (สูงสุด 50 กันข้อมูลผิดปกติ) */
  watch(
    () => f.value.companions,
    (n) => {
      const count = Math.min(50, Math.max(0, Math.floor(numVal(n))));
      const arr = companionNames.value.slice(0, count);
      while (arr.length < count) arr.push('');
      companionNames.value = arr;
    },
  );

/**
 * ตัวเลือกของช่องที่ index — ตัดรายชื่อที่ถูกเลือกในช่องอื่นออก
 * (ผู้ใช้ขอ: เลือกชื่อในช่องก่อนหน้าแล้ว ช่องถัดไปต้องไม่แสดงชื่อซ้ำ)
 */
function optionsFor(index) {
  const taken = new Set(
    companionNames.value
      .map((s, i) => (i === index ? '' : String(s || '').trim()))
      .filter(Boolean),
  );
  return staff.value.filter((u) => !taken.has(UI.personName(u)));
}

/*
 * ---------- ช่องคณะแบบ "เลือกได้ + พิมพ์ค้นได้" (combobox) ----------
 *
 * ผู้ใช้ขอ: ช่องตัวเลือกเดิมยังอยู่ แต่ต้องพิมพ์ได้ด้วย
 *   และเมื่อพิมพ์ต้องกรองรายชื่อที่มีคำค้นให้เห็น
 *
 * เก็บค่าที่เลือกเป็น "ชื่อ-นามสกุล" เหมือนเดิม (ไม่เปลี่ยนโครงข้อมูลที่บันทึก)
 *   → พิมพ์ชื่อคนที่ไม่มีในรายการก็ได้ (ผู้ร่วมเดินทางคนนอกได้)
 */
const comboOpen = ref(-1);

/** รายชื่อที่ตรงกับคำที่พิมพ์ในช่องนั้น (ว่าง = แสดงทั้งหมด) */
function comboOptions(index) {
  const q = String(companionNames.value[index] || '').trim().toLowerCase();
  const list = optionsFor(index);
  if (!q) return list;
  return list.filter((u) => UI.personName(u).toLowerCase().includes(q));
}

function pickCombo(index, name) {
  companionNames.value[index] = name;
  comboOpen.value = -1;
}

/** กด Enter → เลือกรายการแรกที่กรองไว้ (ถ้าพิมพ์ตรงชื่อพอดีก็ปิดรายการ) */
function pickFirstCombo(index) {
  const opts = comboOptions(index);
  if (!opts.length) return;
  const typed = String(companionNames.value[index] || '').trim();
  const exact = opts.find((u) => UI.personName(u) === typed);
  pickCombo(index, UI.personName(exact || opts[0]));
}

/*
 * ปิดรายการเมื่อคลิกออก — ใช้ @blur ตรง ๆ ไม่หน่วงเวลา
 *   ตัวเลือกใช้ @mousedown.prevent จึงไม่ทำให้ช่องเสียโฟกัสตอนคลิกเลือกรายการ
 *   (เดิมตั้ง setTimeout 120ms แล้วมีปัญหา: blur+focus เร็ว ๆ ทำให้ตัวจับเวลา
 *    ของรอบก่อนมาปิดรายการที่เพิ่งเปิด → เทสต์/ผู้ใช้เห็นรายการหาย)
 */

function reset() {
  f.value = {
    writing_at: defaultWritingAt(),
    form_date: todayISO,
    companions: '',
    travel_subject: '',
    destination: '',
    order_doc: '',
    order_date: '',
    expense_type: 'none',
    expense_budget_amount: '',
    expense_fund_source: '',
    expense_project: '',
    expense_project_amount: '',
    expense_items: { baht: '', hotel: '', transport: '', other: '' },
    vehicle_type: 'gov',
    plate_number: '',
    other_vehicle: '',
    date_from: '',
    date_to: '',
    days: 1,
    chosen_supervisor_id: '',
  };
  attachment.value = null;
  attachmentName.value = '';
  companionNames.value = [];
  comboOpen.value = -1;
  // ผู้ใช้สั่ง 5 พ.ย. 2569: ค่าเริ่มต้น "ไม่ต้องเลือกวันปัจจุบัน" → เริ่มจากว่าง
  selectedDates.value = [];
  calMonth.value = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  expenseChecked.value = { baht: false, hotel: false, transport: false, other: false };
}
watch(() => props.saving, reset);

/* ---------- ปฏิทินเลือกวันที่ไปราชการ (ติ๊กได้หลายวัน ไม่ต้องต่อเนื่อง) ----------
 * ผู้ใช้สั่ง 5 พ.ย. 2569: เปลี่ยน "ตั้งแต่วันที่/ถึงวันที่" เป็น "วันที่"
 *   + ตารางปฏิทินที่ติ๊กเลือกวันได้หลายวัน และผลรวมไปที่ "รวมไปราชการครั้งนี้"
 *
 * เก็บวันที่ที่เลือกทั้งหมดใน form_data.dates (array ISO)
 *   date_from = วันแรก · date_to = วันสุดท้าย · days = จำนวนวันที่เลือก
 *   (คอลัมน์เดิมยังใช้ต่อได้ — รายงาน/การไปราชการอ่าน form_data.dates ก่อน)
 */
const CAL_WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const CAL_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const selectedDates = ref([]);
const calMonth = ref(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

function isoOfDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** วันที่ทั้งหมดในช่วง from..to (ISO) — ใช้กับข้อมูลเก่าที่ไม่ได้เก็บ dates */
function expandRange(from, to) {
  const out = [];
  const a = String(from || '').slice(0, 10);
  const b = String(to || from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return out;
  const d = new Date(a + 'T00:00:00');
  const e = new Date(b + 'T00:00:00');
  for (let guard = 0; d <= e && guard < 400; guard++) {
    out.push(isoOfDate(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

const calTitle = computed(() => {
  const y = calMonth.value.getFullYear();
  const m = calMonth.value.getMonth();
  return `${CAL_MONTHS[m]} ${y + 543}`;
});

const calCells = computed(() => {
  const y = calMonth.value.getFullYear();
  const m = calMonth.value.getMonth();
  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - first.getDay());
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const iso = isoOfDate(d);
    cells.push({
      iso,
      day: d.getDate(),
      inMonth: d.getMonth() === m,
      selected: selectedDates.value.includes(iso),
      isToday: iso === todayISO,
    });
  }
  return cells;
});

const selectedDatesLabel = computed(() =>
  selectedDates.value
    .slice()
    .sort()
    .map((iso) => UI.thaiDate(iso))
    .join(' · '),
);

function shiftCal(delta) {
  const d = calMonth.value;
  calMonth.value = new Date(d.getFullYear(), d.getMonth() + delta, 1);
}

/** รวมยอดวันไปที่ date_from/date_to/days ให้ตรงกับวันที่ติ๊ก */
function syncSelectedDates() {
  const arr = [...new Set(selectedDates.value)].sort();
  selectedDates.value = arr;
  f.value.date_from = arr[0] || '';
  f.value.date_to = arr[arr.length - 1] || '';
  f.value.days = arr.length || 1;
}

function toggleDate(iso) {
  const i = selectedDates.value.indexOf(iso);
  if (i >= 0) selectedDates.value.splice(i, 1);
  else selectedDates.value.push(iso);
  syncSelectedDates();
}

const EXPENSE_ITEMS = [
  { key: 'baht', label: 'ค่าเบี้ยเลี้ยง' },
  { key: 'hotel', label: 'ค่าเช่าที่พัก' },
  { key: 'transport', label: 'ค่าพาหนะ' },
  { key: 'other', label: 'ค่าใช้จ่ายอื่น' },
];

/**
 * ช่องที่ติ๊กไว้ — ใช้คิด disabled ของช่องจำนวนเงิน
 *
 * ⚠️ เคยพังตรงนี้ (ย้ายจาก TravelView.openForm() มาเป็น Vue)
 *   โค้ดเดิม: checkbox onchange → input.disabled = !checkbox.checked
 *              ค่าเริ่มต้น disabled = true แล้วติ๊กแล้วถึงพิมพ์ได้
 *
 *   ตอนย้ายกลับมาเขียน :disabled="f.expense_items[it.key] <= 0"
 *   ค่าเริ่มต้นคือ 0 → 0 <= 0 → disabled ตลอด
 *   และ @change ของ checkbox ล้างค่าเฉพาะตอน "เอาติ๊กออก" ไม่เคยเปิดช่องให้
 *   → ตัวตายวน: พิมพ์ไม่ได้เพราะค่าเป็น 0 · ค่าจะเป็นบวกได้ก็ต่อเมื่อพิมพ์
 *   → ติ๊กช่องก็ไม่ช่วย เพราะ disabled ผูกกับ "ค่า" ไม่ใช่ "การติ๊ก"
 *   ผลคือ กรอกค่าเบี้ยเลี้ยง/ค่าเช่าที่พัก/ค่าพาหนะ/ค่าใช้จ่ายอื่น ไม่ได้เลย
 *
 * ต้องเก็บสถานะ "ติ๊กไว้ไหม" แยกจากจำนวนเงินเสมอ
 */
const expenseChecked = ref({ baht: false, hotel: false, transport: false, other: false });

function toggleExpense(key, on) {
  expenseChecked.value[key] = !!on;
  if (!on) f.value.expense_items[key] = '';
  else if (!numVal(f.value.expense_items[key])) f.value.expense_items[key] = '';
}

function onFile(e) {
  const file = e.target.files && e.target.files[0];
  attachment.value = file || null;
  attachmentName.value = file ? file.name : '';
}

function submit() {
  const v = f.value;
  if (!v.destination.trim()) return UI.toast('กรุณากรอกสถานที่ไปราชการ', 'error');
  if (!selectedDates.value.length) return UI.toast('กรุณาติ๊กเลือกวันที่ไปราชการในปฏิทิน', 'error');

  const form_data = {
    writing_at: v.writing_at.trim(),    form_date: v.form_date || '',
    companions: Math.floor(numVal(v.companions)) || 0,
    // วันที่ไปราชการทั้งหมดที่ติ๊กในปฏิทิน (อาจไม่ต่อเนื่องกัน)
    dates: selectedDates.value.slice().sort(),
    // รายชื่อผู้ร่วมเดินทาง (ช่องเลือกชื่อตามจำนวนคณะ)
    companion_names: companionNames.value.map((s) => String(s || '').trim()).filter(Boolean),
    // id ของผู้ร่วมเดินทาง (ใช้ตรวจว่าใคร "ไปราชการ" บ้าง — กันลงเวลา/แสดงในรายการ)
    companion_ids: companionNames.value
      .map((n) => {
        const u = staff.value.find((x) => UI.personName(x) === String(n || '').trim());
        return u ? Number(u.id) : null;
      })
      .filter(Boolean),
    travel_subject: v.travel_subject.trim(),
    order_doc: v.order_doc.trim(),
    order_date: v.order_date || '',
    expense_type: v.expense_type,
    expense_budget_amount: numVal(v.expense_budget_amount),
    expense_fund_source: v.expense_fund_source.trim(),
    expense_project: v.expense_project.trim(),
    expense_project_amount: numVal(v.expense_project_amount),
    // รายการที่ไม่ได้ติ๊กช่อง = ไม่ได้ขอเบิก
    // ⚠️ ต้องเช็ค "ติ๊กไว้" ไม่ใช่ "ค่ามากกว่า 0"
    //   ถ้าใช้แค่ค่า: ติ๊กช่องแล้วลืมพิมพ์จำนวน → ยอด 0 ถูกส่งไปเหมือนไม่ได้ติ๊ก
    expense_items: {
      baht: expenseChecked.value.baht ? numVal(v.expense_items.baht) : 0,
      hotel: expenseChecked.value.hotel ? numVal(v.expense_items.hotel) : 0,
      transport: expenseChecked.value.transport ? numVal(v.expense_items.transport) : 0,
      other: expenseChecked.value.other ? numVal(v.expense_items.other) : 0,
    },
    vehicle_type: v.vehicle_type,
    plate_number: v.plate_number.trim(),
    other_vehicle: v.other_vehicle.trim(),
  };

  /*
   * admin แก้ไขผลการพิจารณา (ผู้ใช้สั่ง 6 ธ.ค. 2569)
   *   ส่งมาเป็น array [{ level, position, note }] — backend รวมเข้ากับ approval_data เดิม
   *   (เฉพาะ admin เท่านั้นที่ backend ยอมให้แก้)
   */
  const approvalPatch = (isAdminUser.value && adminAppr.value.length)
    ? adminAppr.value.map((a) => {
      const reasonMap = {};
      for (const o of adminOpts.value) {
        if (o.reason && String(a.reasons[o.key] || '').trim()) reasonMap[o.key] = String(a.reasons[o.key]).trim();
      }
      return {
        level: a.level,
        position: a.position || '',
        note: JSON.stringify({ choices: a.choices, reasonMap }),
        // admin แก้ "วันที่พิจารณา" ของแต่ละขั้น (22 ธ.ค. 2569) — คงเวลาเดิมไว้ถ้ามี
        at: a.atDate
          ? (String(a.atDate).slice(0, 10) + (/^\d{4}-\d{2}-\d{2}/.test(String(a.at || '')) && String(a.at).length > 10
            ? String(a.at).slice(10)
            : ' 00:00:00'))
          : '',
      };
    })
    : undefined;

  emit('submit', {
    travel_subject: v.travel_subject.trim(),
    /*
     * ผู้ใช้สั่ง 25 พ.ย. 2569: ฟอร์มของสถานศึกษาใช้ชื่อเรื่อง
     * "ขออนุญาตเดินทางไปราชการในราชอาณาจักร" (ให้ตรงกับหัวแบบฟอร์ม/ใบลา)
     */
    title:
      v.travel_subject.trim() ||
      (isSchoolScope.value ? 'ขออนุญาตเดินทางไปราชการในราชอาณาจักร' : 'ขออนุมัติ/อนุญาตเดินทางไปราชการ'),
    destination: v.destination.trim(),
    date_from: v.date_from,
    date_to: v.date_to,
    days: selectedDates.value.length || 1,
    budget: 0,
    detail: '',
    form_data,
    attachment: attachment.value,
    // ผู้บังคับบัญชาขั้นต้นที่เลือกเอง (เฉพาะฝั่ง สพป.) — ผู้ใช้สั่ง 30 พ.ย. 2569
    chosen_supervisor_id: isSchoolScope.value ? '' : (Number(v.chosen_supervisor_id) || 0),
    // admin: ผลการพิจารณาที่แก้ไข (ไม่ส่ง = ไม่แตะ)
    ...(approvalPatch ? { approval_data: approvalPatch } : {}),
  });
}

/**
 * ชื่อหน้าต่าง — โหมดแก้ไขใช้ "✎ แก้ไขคำขอไปราชการ"
 * (สถานศึกษาแยกข้อความให้เห็นชัดเหมือนตอนยื่นใหม่)
 */
const formTitle = computed(() => {
  if (isEdit.value) {
    return isSchoolScope.value ? '✎ แก้ไขคำขอไปราชการ (สถานศึกษา)' : '✎ แก้ไขคำขอไปราชการ';
  }
  return isSchoolScope.value ? '✈ ยื่นคำขอไปราชการ (สถานศึกษา)' : '✈ ยื่นคำขอไปราชการ';
});

const lineStyle = { marginBottom: '5px' };
const indentStyle = { paddingLeft: '20px' };
const labelStyle = { marginLeft: '5px' };
const numStyle = { width: '100px', fontSize: '14px', textAlign: 'right', verticalAlign: 'middle' };
const checkboxStyle = { width: '16px', height: '16px', flexShrink: '0', verticalAlign: 'middle' };
</script>

<template>
  <AppModal
    :title="formTitle"
    size="lg"
    footer
    @close="emit('close')"
  >
    <div style="font-size: 14px; line-height: 1.8">
      <!-- ---------- เหตุผลที่ถูกส่งกลับเพื่อแก้ไข (ผู้ใช้สั่ง 26 พ.ย. 2569) ---------- -->
      <div
        v-if="record && record.status === 'returned' && record.revision_note"
        style="margin-bottom: 12px; padding: 10px 12px; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 8px; color: #92400e; font-size: 14px; white-space: pre-wrap"
      >
        <b>↩ ส่งกลับเพื่อแก้ไข:</b> {{ record.revision_note }}
      </div>

      <!-- ---------- หัวแบบฟอร์ม ---------- -->
      <!--
        ชื่อเรื่องของแบบฟอร์ม — สถานศึกษาใช้ชื่อ "แบบขออนุญาตเดินทางไปราชการในราชอาณาจักร"
        (ตามที่ผู้ใช้กำหนด) ส่วน สพป. ใช้ชื่อเดิม
      -->
      <div style="text-align: center; font-weight: bold; font-size: 16px; margin-bottom: 15px; text-decoration: underline">
        {{ isSchoolScope ? 'แบบขออนุญาตเดินทางไปราชการในราชอาณาจักร' : 'แบบขออนุมัติ/อนุญาตเดินทางไปราชการ' }}
      </div>

      <div style="text-align: right; margin-bottom: 5px; display: flex; justify-content: flex-end; align-items: center; gap: 5px">
        <span style="white-space: nowrap">เขียนที่ </span>
        <input v-model="f.writing_at" style="width: 350px; font-size: 14px" />
      </div>

      <div style="text-align: right; margin-bottom: 10px; display: flex; justify-content: flex-end; align-items: center; gap: 5px">
        <span style="white-space: nowrap">วันที่ </span>
        <ThaiDateField id="tf-date" v-model="f.form_date" />
      </div>

      <div :style="lineStyle">
        <span style="font-weight: bold">เรื่อง </span>
        <!-- ผู้ใช้สั่ง 25 พ.ย. 2569: ฟอร์มสถานศึกษาใช้ "ขออนุญาตเดินทางไปราชการในราชอาณาจักร" -->
        <span>{{ isSchoolScope ? 'ขออนุญาตเดินทางไปราชการในราชอาณาจักร' : 'ขออนุมัติ/อนุญาตเดินทางไปราชการ' }}</span>
      </div>

      <div style="margin-bottom: 10px">
        <span style="font-weight: bold">เรียน </span>
        <span>ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2</span>
      </div>

      <div :style="lineStyle">
        <span>ข้าพเจ้า </span>
        <span style="font-weight: bold">{{ titleName }}{{ fullName }}</span>
        <span> ตำแหน่ง </span>
        <span style="font-weight: bold">{{ applicant.position || '-' }}</span>
      </div>

      <div :style="lineStyle">
        <span style="margin-right: 6px">{{ isSchoolScope ? 'สถานศึกษา' : 'กลุ่ม/หน่วย' }}</span>
        <span style="font-weight: bold">{{ deptText }}</span>
      </div>

      <div style="margin-bottom: 10px">
        <span>พร้อมด้วยคณะ จำนวน </span>
        <!-- ผู้ใช้สั่ง 4 ธ.ค. 2569: พิมพ์เครื่องหมาย "," ได้ · 6 ธ.ค. 2569: จัดรูป x,xxx อัตโนมัติ -->
        <input
          id="tf-companions-count"
          :value="f.companions"
          type="text"
          inputmode="numeric"
          style="width: 60px; font-size: 14px; text-align: center"
          @input="onIntInput('companions', $event)"
        />
        <span> คน</span>
      </div>

      <!--
        ช่องระบุชื่อผู้ร่วมเดินทาง — จำนวนช่องตามจำนวนคณะที่กรอก
        มีเลขลำดับนำหน้า (1. 2. 3. ...)
        · สพป.   → เลือกจากรายชื่อบุคลากร สพป. **หรือพิมพ์ค้นได้** (combobox, คอลัมน์ละ 15 ช่อง)
        · สถานศึกษา → ช่องพิมพ์ข้อความอิสระ (ผู้ร่วมเดินทางอาจไม่ใช่บุคลากรใน สพป.)
      -->
      <div
        v-if="companionNames.length"
        id="tf-companions"
        class="tf-companions"
        :class="{ 'tf-combos-open': comboOpen >= 0 }"
        style="margin: 0 0 12px 20px"
      >
        <div v-for="(name, i) in companionNames" :key="i" class="tf-companion-row">
          <span class="tf-companion-no">{{ i + 1 }}.</span>
          <input
            v-if="isSchoolScope"
            :id="'tf-companion-' + i"
            v-model="companionNames[i]"
            type="text"
            class="tf-companion-select"
            placeholder="พิมพ์ชื่อ-นามสกุลผู้ร่วมเดินทาง"
            autocomplete="off"
          />
          <div v-else class="tf-combo">
            <input
              :id="'tf-companion-' + i"
              v-model="companionNames[i]"
              type="text"
              class="tf-companion-select"
              placeholder="— เลือกหรือพิมพ์ชื่อบุคลากร —"
              autocomplete="off"
              @click="comboOpen = i"
              @focus="comboOpen = i"
              @input="comboOpen = i"
              @keydown.esc="comboOpen = -1"
              @keydown.enter.prevent="pickFirstCombo(i)"
              @blur="comboOpen = -1"
            />
            <div v-if="comboOpen === i" class="tf-combo-list">
              <div v-if="!comboOptions(i).length" class="tf-combo-empty">ไม่พบรายชื่อที่ตรงกับคำค้น</div>
              <button
                v-for="u in comboOptions(i)"
                :key="u.id"
                type="button"
                class="tf-combo-item"
                @mousedown.prevent="pickCombo(i, UI.personName(u))"
              >
                <span>{{ UI.personName(u) }}</span>
                <span v-if="u.position" class="tf-combo-sub">{{ u.position }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- ---------- ส่วนรายละเอียด ---------- -->
      <div style="font-weight: bold; text-decoration: underline; margin-top: 15px; margin-bottom: 5px">
        มีความประสงค์ขออนุมัติ/อนุญาตเดินทางไปราชการ
      </div>

      <div :style="{ ...lineStyle, ...indentStyle }">
        <span>เรื่อง </span>
        <input v-model="f.travel_subject" style="width: 500px; font-size: 14px" placeholder="เช่น เข้าร่วมประชุมชี้แจงนโยบาย" />
      </div>

      <div :style="{ ...lineStyle, ...indentStyle }">
        <span>สถานที่ </span>
        <input v-model="f.destination" style="width: 500px; font-size: 14px" placeholder="เช่น สำนักงานคณะกรรมการการศึกษาขั้นพื้นฐาน" />
      </div>

      <div style="margin-bottom: 5px; padding-left: 20px; display: flex; align-items: center; flex-wrap: nowrap; gap: 5px">
        <span style="white-space: nowrap">ตามหนังสือ/คำสั่งที่ </span>
        <input v-model="f.order_doc" style="width: 300px; font-size: 14px; flex-shrink: 0" placeholder="เช่น ด่วนที่สุด ที่ sb/0001" />
        <span style="white-space: nowrap">ลงวันที่ </span>
        <ThaiDateField id="tf-order-date" v-model="f.order_date" />
      </div>

      <!-- ---------- วันที่ไปราชการ: ปฏิทินติ๊กเลือกได้หลายวัน ---------- -->
      <div id="tf-date-picker" style="margin-bottom: 10px; padding-left: 20px">
        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 6px">
          <span style="white-space: nowrap">ในวันที่ </span>
          <span id="tf-dates-summary" class="hint">
            {{ selectedDates.length ? selectedDatesLabel : 'ยังไม่ได้ติ๊กเลือกวันที่' }}
          </span>
        </div>

        <div class="tf-cal">
          <div class="tf-cal-head">
            <button type="button" class="btn btn-xs btn-outline" @click="shiftCal(-1)">‹</button>
            <span class="tf-cal-title">{{ calTitle }}</span>
            <button type="button" class="btn btn-xs btn-outline" @click="shiftCal(1)">›</button>
          </div>
          <div class="tf-cal-grid">
            <span v-for="w in CAL_WEEKDAYS" :key="w" class="tf-cal-wd">{{ w }}</span>
            <button
              v-for="c in calCells"
              :key="c.iso"
              type="button"
              class="tf-cal-day"
              :class="{ 'is-out': !c.inMonth, 'is-selected': c.selected, 'is-today': c.isToday }"
              @click="toggleDate(c.iso)"
            >
              {{ c.day }}
            </button>
          </div>
        </div>

        <div style="margin-top: 8px; display: flex; align-items: center; flex-wrap: wrap; gap: 5px">
          <span style="white-space: nowrap">รวมไปราชการครั้งนี้ </span>
          <!--
            ⚠️ ต้องกว้างพอสำหรับ 3 หลัก (เช่น 120 วัน) และ **สูงเท่าช่องอื่น**
            (ผู้ใช้แจ้ง 5 พ.ย. 2569) — ค่ามาจากจำนวนวันที่ติ๊กในปฏิทิน (แก้ไม่ได้)
          -->
          <input
            id="tf-days"
            :value="selectedDates.length"
            type="number"
            readonly
            tabindex="-1"
            style="width: 92px; min-width: 92px; font-size: 14.5px; text-align: center; flex-shrink: 0; padding: 9px 6px"
          />
          <span style="white-space: nowrap">วัน</span>
        </div>
      </div>

      <!-- ---------- โดยข้าพเจ้า ---------- -->
      <div style="font-weight: bold; text-decoration: underline; margin-top: 10px; margin-bottom: 5px">โดยข้าพเจ้า</div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.expense_type" type="radio" value="none" :style="checkboxStyle" />
        <label :style="labelStyle">ไม่ขอเบิกค่าใช้จ่าย</label>
      </div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.expense_type" type="radio" value="budget" :style="checkboxStyle" />
        <label :style="labelStyle">
          ขอเบิกค่าใช้จ่ายตามสิทธิจากเงินงบประมาณ ค่าใช้จ่ายบริหารจัดการเขตพื้นที่การศึกษา ของ สพป.แพร่ เขต 2
          ตามระเบียบกระทรวงการคลังว่าด้วยค่าใช้จ่ายในการเดินทางไปราชการ จำนวน
        </label>
        <input
          id="tf-expense-budget"
          :value="f.expense_budget_amount"
          type="text"
          inputmode="decimal"
          :style="numStyle"
          @input="onMoneyInput('expense_budget_amount', $event)"
        />
        <span> บาท</span>
      </div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.expense_type" type="radio" value="project" :style="checkboxStyle" />
        <label :style="labelStyle">ขอเบิกค่าใช้จ่ายตามสิทธิจากเงินที่ได้รับจัดสรรจาก </label>
        <input v-model="f.expense_fund_source" type="text" style="width: 150px; font-size: 14px; vertical-align: middle" placeholder="แหล่งเงินทุน" />
        <span> โครงการ </span>
        <input v-model="f.expense_project" type="text" style="width: 200px; font-size: 14px; vertical-align: middle" placeholder="ชื่อโครงการ" />
        <span> ตามระเบียบกระทรวงการคลังว่าด้วยค่าใช้จ่ายในการเดินทางไปราชการ จำนวน </span>
        <input
          id="tf-expense-project"
          :value="f.expense_project_amount"
          type="text"
          inputmode="decimal"
          :style="numStyle"
          @input="onMoneyInput('expense_project_amount', $event)"
        />
        <span> บาท</span>
      </div>

      <!-- ---------- ขอเบิกเฉพาะค่าใช้จ่าย ---------- -->
      <div style="font-weight: bold; text-decoration: underline; margin-top: 10px; margin-bottom: 5px">ขอเบิกค่าใช้จ่าย</div>

      <div v-for="it in EXPENSE_ITEMS" :key="it.key" :style="{ ...indentStyle, marginBottom: '3px' }">
        <input
          :id="'tf-exp-' + it.key + '-chk'"
          type="checkbox"
          :style="checkboxStyle"
          :checked="expenseChecked[it.key]"
          @change="toggleExpense(it.key, $event.target.checked)"
        />
        <label :for="'tf-exp-' + it.key + '-chk'" :style="labelStyle">{{ it.label }} </label>
        <input
          :id="'tf-exp-' + it.key"
          :value="f.expense_items[it.key]"
          type="text"
          inputmode="decimal"
          :disabled="!expenseChecked[it.key]"
          :style="numStyle"
          @input="onMoneyInput('expense_items', $event, it.key)"
        />
        <span> บาท</span>
      </div>

      <!-- ---------- ไปราชการด้วย ---------- -->
      <div style="font-weight: bold; text-decoration: underline; margin-top: 10px; margin-bottom: 5px">ไปราชการด้วย</div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.vehicle_type" type="radio" value="gov" :style="checkboxStyle" />
        <label :style="labelStyle">รถยนต์ราชการ</label>
      </div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.vehicle_type" type="radio" value="personal" :style="checkboxStyle" />
        <label :style="labelStyle">รถยนต์ส่วนตัว หมายเลขทะเบียน </label>
        <input v-model="f.plate_number" type="text" :disabled="f.vehicle_type !== 'personal'" style="width: 120px; font-size: 14px; vertical-align: middle" />
      </div>

      <div :style="{ ...indentStyle, marginBottom: '3px' }">
        <input v-model="f.vehicle_type" type="radio" value="other" :style="checkboxStyle" />
        <label :style="labelStyle">อื่นๆ ระบุ </label>
        <input v-model="f.other_vehicle" type="text" :disabled="f.vehicle_type !== 'other'" style="width: 300px; font-size: 14px; vertical-align: middle" />
      </div>

      <!-- ---------- เอกสารต้นเรื่อง ---------- -->
      <div style="font-weight: bold; text-decoration: underline; margin-top: 10px; margin-bottom: 5px">เอกสารต้นเรื่อง</div>
      <div style="padding-left: 20px; margin-bottom: 10px">
        <input id="tf-attachment" type="file" style="font-size: 13px" @change="onFile" />
        <span v-if="attachmentName" class="hint"> เลือกแล้ว: {{ attachmentName }}</span>
      </div>

      <!-- ---------- ผู้บังคับบัญชาขั้นต้น (เฉพาะฝั่ง สพป.) — ผู้ใช้สั่ง 30 พ.ย. 2569 ---------- -->
      <template v-if="!isSchoolScope">
        <div style="font-weight: bold; text-decoration: underline; margin-top: 10px; margin-bottom: 5px">
          เลือกผู้บังคับบัญชาขั้นต้น
        </div>
        <div style="padding-left: 20px; margin-bottom: 10px">
          <select
            id="tf-supervisor"
            v-model="f.chosen_supervisor_id"
            style="width: 460px; max-width: 100%; font-size: 14px"
          >
            <option value="">— ไม่ระบุ (ใช้ผู้บังคับบัญชาตามที่กำหนดไว้) —</option>
            <option v-for="s in supervisorOptions" :key="s.id" :value="String(s.id)">
              {{ s.name }}{{ s.position ? ' · ' + s.position : '' }}
            </option>
          </select>
          <div v-if="!supervisorOptions.length" class="hint" style="margin-top: 6px; color: #b45309">
            ยังไม่มีรายชื่อผู้บังคับบัญชาขั้นต้น — กำหนดได้ที่ปุ่ม "⊛ กำหนดผู้อนุมัติไปราชการ"
            (คอลัมน์ผู้บังคับบัญชาขั้นต้น)
          </div>
          <div v-else class="hint" style="margin-top: 6px">
            คนที่เลือกจะลงนามในช่อง "ผู้บังคับบัญชาขั้นต้น" ของคำขอนี้
          </div>
        </div>
      </template>

      <!-- ---------- admin: แก้ไขผลการพิจารณา (ผู้ใช้สั่ง 6 ธ.ค. 2569) ---------- -->
      <template v-if="isEdit && isAdminUser && adminAppr.length">
        <div style="font-weight: bold; text-decoration: underline; margin-top: 14px; margin-bottom: 5px">
          ผลการพิจารณา (แก้ไขโดยผู้ดูแลระบบ)
        </div>
        <div class="hint" style="margin-bottom: 8px; color: #b45309">
          ใช้แก้กรณีติ๊กผลการพิจารณาผิด หรือแก้ตำแหน่งผู้ลงนาม — บันทึกแล้วเอกสารจะแสดงตามที่แก้
        </div>
        <div
          v-for="(a, ai) in adminAppr"
          :key="'ap' + a.level"
          class="tf-admin-appr"
        >
          <div style="font-weight: 600; margin-bottom: 6px">
            ขั้นที่ {{ ai + 1 }} — {{ a.name || '-' }}
          </div>
          <div class="tf-admin-opts">
            <label v-for="o in adminOpts" :key="o.key" class="tf-admin-opt">
              <input
                type="checkbox"
                :id="'tf-ap-' + a.level + '-' + o.key"
                :checked="a.choices.includes(o.key)"
                @change="toggleAdminChoice(a, o.key, $event.target.checked)"
              />
              <span>{{ o.key }}</span>
            </label>
          </div>
          <div v-for="o in adminOpts.filter((x) => x.reason && a.choices.includes(x.key))" :key="'rs' + o.key" style="margin-top: 6px">
            <label style="font-size: 13px; color: #334155">เหตุผล ({{ o.key }})</label>
            <input
              :id="'tf-ap-reason-' + a.level + '-' + o.key"
              v-model="a.reasons[o.key]"
              type="text"
              style="width: 100%; box-sizing: border-box; font-size: 14px"
            />
          </div>
          <div style="margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
            <label style="font-size: 13px; color: #334155">ตำแหน่งที่ลงนาม</label>
            <select :id="'tf-ap-pos-' + a.level" v-model="a.position" style="min-width: 320px; font-size: 14px">
              <option value="">— ใช้ตำแหน่งเดิมของผู้พิจารณา —</option>
              <option v-for="p in adminPosOptions" :key="p" :value="p">{{ p }}</option>
            </select>
          </div>
          <div style="margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
            <label style="font-size: 13px; color: #334155">วันที่พิจารณา</label>
            <ThaiDateField :id="'tf-ap-date-' + a.level" v-model="a.atDate" />
          </div>
        </div>
      </template>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="saving" @click="emit('close')">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="saving" @click="submit">
        {{ saving ? 'กำลังส่ง…' : (isEdit ? '▽ บันทึกการแก้ไข' : '📨 ส่งคำขอ') }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */

/*
 * ส่วน "ผลการพิจารณา (แก้ไขโดยผู้ดูแลระบบ)" — ผู้ใช้สั่ง 6 ธ.ค. 2569
 *   ตัวเลือกเป็น grid ที่ตัดบรรทัดได้ ไม่ทับกันบนจอแคบ (เหมือน MemoDecide)
 */
.tf-admin-appr {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 10px;
  background: #f8fafc;
}
.tf-admin-opts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 4px 10px;
}
.tf-admin-opt {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 14px;
  white-space: normal;
  line-height: 1.45;
  cursor: pointer;
}
.tf-admin-opt input {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
  margin-top: 2px;
}

/*
 * ช่องเลือกชื่อคณะ — แบ่งคอลัมน์ละ 15 ช่อง
 *   ใช้ CSS grid แบบ "ไหลลงคอลัมน์" (grid-auto-flow: column)
 *   → ช่องที่ 1–15 อยู่คอลัมน์แรก · ช่องที่ 16–30 ขึ้นคอลัมน์ที่สอง · 31+ คอลัมน์ถัดไป
 *   ถ้าจอแคบเกินกว่าจะแสดงครบ ให้เลื่อนแนวนอนได้ (overflow-x)
 */
.tf-companions {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(15, auto);
  gap: 4px 14px;
  align-items: center;
  overflow-x: auto;
  padding-bottom: 2px;
}
.tf-companion-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tf-companion-no {
  flex: 0 0 24px;
  width: 24px;
  text-align: right;
  font-weight: 700;
  white-space: nowrap;
}
.tf-companion-select {
  width: 300px;
  max-width: 100%;
  font-size: 14px;
}

/*
 * combobox ของช่องคณะ (สพป.)
 *   ต้องปล่อย overflow ของกริดให้เห็นรายการที่เปิดอยู่ (ปกติ overflow-x:auto จะตัดแนวตั้งด้วย)
 */
.tf-companions.tf-combos-open {
  overflow: visible;
}
.tf-combo {
  position: relative;
  width: 300px;
  max-width: 100%;
}
.tf-combo .tf-companion-select {
  width: 100%;
}
.tf-combo-list {
  position: absolute;
  top: calc(100% + 2px);
  left: 0;
  z-index: 80;
  width: 100%;
  max-height: 220px;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.18);
  padding: 4px;
}
.tf-combo-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}
.tf-combo-item:hover,
.tf-combo-item:focus {
  background: #eff6ff;
}
.tf-combo-sub {
  font-size: 11.5px;
  color: #64748b;
}
.tf-combo-empty {
  padding: 8px;
  font-size: 13px;
  color: #64748b;
}

/*
 * ปฏิทินติ๊กเลือกวันที่ไปราชการ (หลายวัน)
 *   ขนาดกะทัดรัด 7 คอลัมน์ (อา.–ส.) — ติ๊ก/ยกเลิกได้ทีละวัน
 */
.tf-cal {
  display: inline-block;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
  background: #fff;
}
.tf-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.tf-cal-title {
  font-weight: 700;
  font-size: 14px;
}
.tf-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 34px);
  gap: 4px;
}
.tf-cal-wd {
  text-align: center;
  font-size: 12px;
  color: #64748b;
  padding: 2px 0;
}
.tf-cal-day {
  width: 34px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: #f8fafc;
  font-size: 13.5px;
  padding: 0;
  cursor: pointer;
}
.tf-cal-day:hover {
  background: #e0f2fe;
}
.tf-cal-day.is-out {
  color: #cbd5e1;
  background: transparent;
}
.tf-cal-day.is-today {
  border-color: #93c5fd;
}
.tf-cal-day.is-selected,
.tf-cal-day.is-selected:hover {
  background: #0f766e;
  color: #fff;
  font-weight: 700;
}
</style>
