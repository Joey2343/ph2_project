<script setup>
/**
 * DocumentsPage — เมนู 10: หนังสือราชการ
 *
 * ย้าย "โครงหน้า" จาก src/views/DocumentsView.js เป็น Vue SFC
 *   ได้แท็บ + ตัวกรองปี/กลุ่มงาน/ค้นหา + เข้าหน้า (25/หน้า) + ตารางที่ปรับคอลัมน์ตามแท็บ + ปุ่มจัดการ
 *
 * dialog ที่ย้ายมาเป็น Vue แล้วทั้งหมด (src/components/documents/)
 *   DocumentsDetailModal            รายละเอียดหนังสือ (แทน openView)
 *   DocumentsCertA4Modal            แบบฟอร์มหนังสือรับรอง A4 (แทน showCertificateFormA4)
 *   DocumentsExportModal            ดาวน์โหลด Excel (แทน openExportDialog)
 *   DocumentsCertStaffModal         กำหนดเจ้าหน้าที่หนังสือรับรอง (แทน openCertStaffSettings)
 *   DocumentsDocStaffSettingsModal  กำหนดเจ้าหน้าที่สารบัญเขต/สถานศึกษา (แทน openDocStaffSettings)
 *   DocumentsSchoolPrefixModal      กำหนดเลขหนังสือสถานศึกษา (แทน openSetSchoolDocPrefix)
 *   DocumentsStampEditor            ตัวปั้มตรา/ลายเซ็นบน PDF (แทน _stampOverlay)
 *   DocumentsFormModal              ฟอร์ม order / certificate / honor (แทนส่วนแรกของ openForm)
 *   DocumentsIncomingFormModal      ฟอร์มลงทะเบียนรับหนังสือ (แทนส่วนที่สองของ openForm + saveForm)
 *   DocumentsOutgoingFormModal      ฟอร์มลงทะเบียนเลขหนังสือส่ง (แทนส่วนที่สามของ openForm)
 *
 * ฟังก์ชันล้วนที่ไม่มี DOM ถูกแยกไว้ใน src/lib/documents.js และ src/lib/documents-form.js
 * (docTypeMeta, ค่าคงที่เดือน/คอลัมน์, วาดเกียรติบัตรลง canvas, พิมพ์เกียรติบัตร ฯลฯ)
 *
 * ส่วนที่ยังเป็นโมดุลเดิม — สองฟอร์มนี้สร้าง PDF ด้วย PDFLib แล้วเปิดหน้าต่างพิมพ์
 *   DocumentsView.openSendForm()   ส่งหนังสือไปหน่วยงานอื่น
 *   DocumentsView.openPostalForm() ส่งไปรษณีย์ภายในเขต
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import { DocumentsView } from '../views/DocumentsView.js';
import { docTypeMeta, parseFiles, docPriorityMeta } from '../lib/documents.js';
import { applyRow, removeRow } from '../lib/row-update.js';
import { printHonorFile } from '../lib/documents-form.js';
import AppModal from '../components/ui/AppModal.vue';
import Pagination from '../components/ui/Pagination.vue';
import DocumentsDetailModal from '../components/documents/DocumentsDetailModal.vue';
import DocumentsCertA4Modal from '../components/documents/DocumentsCertA4Modal.vue';
import DocumentsExportModal from '../components/documents/DocumentsExportModal.vue';
import DocumentsCertStaffModal from '../components/documents/DocumentsCertStaffModal.vue';
import DocumentsDocStaffSettingsModal from '../components/documents/DocumentsDocStaffSettingsModal.vue';
import DocumentsSchoolPrefixModal from '../components/documents/DocumentsSchoolPrefixModal.vue';
import DocumentsFormModal from '../components/documents/DocumentsFormModal.vue';
import DocumentsIncomingFormModal from '../components/documents/DocumentsIncomingFormModal.vue';
import DocumentsOutgoingFormModal from '../components/documents/DocumentsOutgoingFormModal.vue';
import DocumentsReturnModal from '../components/documents/DocumentsReturnModal.vue';
import DocumentsForwardModal from '../components/documents/DocumentsForwardModal.vue';
import DocumentsFilesModal from '../components/documents/DocumentsFilesModal.vue';
import ToOrgCell from '../components/documents/ToOrgCell.vue';

/* ---------- ประเภททะเบียน ---------- */
const TYPES = [
  { value: 'incoming', label: '▼ หนังสือรับ' },
  { value: 'outgoing', label: '▲ หนังสือส่ง' },
  { value: 'incoming_reg', label: '▭ ทะเบียนหนังสือรับ' },
  { value: 'outgoing_reg', label: '▭ ทะเบียนหนังสือส่ง' },
  { value: 'order', label: '▭ ทะเบียนคำสั่ง' },
  { value: 'certificate', label: '▭ ทะเบียนหนังสือรับรอง' },
  { value: 'honor', label: '▭ ทะเบียนเกียรติบัตร' },
];

const isSchoolUser = computed(() => Auth.user && Auth.user.user_group === 'school');
const isAdmin = computed(() => Auth.isAdmin());

const isOfficeDocStaff = ref(false);
const isSchoolDocStaff = ref(false);
const isCertStaff = ref(false);

/** แท็บที่ผู้ใช้เห็น — ฝั่งสถานศึกษาตัดแท็บที่ไม่เกี่ยวออก */
const tabs = computed(() => {
  const out = [TYPES[0], TYPES[1]];
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: เจ้าหน้าที่ สพป. **ทุกคน** เห็นแท็บ "ทะเบียนหนังสือรับ"
   *   (แต่ไม่มีปุ่มลงทะเบียน/แก้ไข/ลบ — เฉพาะเจ้าหน้าที่สารบัญเขต)
   *   ฝั่งสถานศึกษาไม่แสดงแท็บนี้
   */
  if (!isSchoolUser.value) out.push(TYPES[2]);
  out.push(TYPES[3]);
  if (!isSchoolUser.value) out.push(TYPES[4], TYPES[5], TYPES[6]);
  return out;
});

/* ---------- แท็บปัจจุบัน ----------
 * ผู้ใช้สั่ง 5 พ.ย. 2569: เปิดหน้า หนังสือราชการ → อยู่แท็บ "หนังสือรับ" เสมอ
 *   → ไม่จำแท็บที่เคยเปิด (`localStorage.doc_tab`) อีก
 *
 * ผู้ใช้สั่ง 11 พ.ย. 2569: **อยู่แท็บไหน กดรีเฟรชแล้วต้องอยู่แท็บนั้น**
 *   → เก็บแท็บปัจจุบันไว้ใน URL (`#/documents?tab=outgoing`)
 *     · กด F5 / เปิดลิงก์เดิม → ได้แท็บเดิม
 *     · เปิดจากเมนู (`#/documents` ไม่มี ?tab=) → ยังเริ่มที่ "หนังสือรับ" เหมือนเดิม
 *     · เปลี่ยนแท็บแล้วใช้ router.replace (ไม่เพิ่มประวัติการกด back)
 */
const route = useRoute();
const router = useRouter();

/** แท็บที่ ?tab= ชี้ไว้ — คืน '' ถ้าไม่ใช่แท็บที่มีจริง (กัน deep-link ผิด) */
function tabFromRoute() {
  const t = String(route.query.tab || '').trim();
  return TYPES.some((x) => x.value === t) ? t : '';
}

const currentType = ref(tabFromRoute() || 'incoming');

/** เขียนแท็บปัจจุบันลง URL เพื่อให้รีเฟรชแล้วอยู่แท็บเดิม */
function syncTabUrl(v) {
  if (String(route.query.tab || '') === v) return;
  const query = { ...route.query, tab: v };
  router.replace({ path: route.path, query }).catch(() => {});
}

function setTab(v, syncUrl = true) {
  currentType.value = v;
  // เปลี่ยนแท็บ = ใช้ค่าเริ่มต้น (หน้าสุดท้าย) — load() จะตั้งค่าให้เอง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  if (syncUrl) syncTabUrl(v);
}

const meta = computed(() => docTypeMeta(currentType.value));

/**
 * ตัวกรอง "สังกัด/กลุ่มงาน" — ซ่อนในแท็บ หนังสือส่ง / ทะเบียนหนังสือส่ง ของสถานศึกษา
 * (ผู้ใช้สั่ง 11 พ.ย. 2569: โรงเรียนไม่ต้องกรองกลุ่มงาน เพราะของโรงเรียนมีกลุ่มเดียว)
 */
const showWorkgroupFilter = computed(() =>
  !(isSchoolUser.value && ['outgoing', 'outgoing_reg'].includes(currentType.value)),
);

/* ---------- ตัวกรอง ---------- */
const q = ref('');
const year = ref('');
const workgroup = ref('');
const workgroupOptions = ref([]);

/**
 * แท็บย่อยของ "หนังสือรับ" (เฉพาะเจ้าหน้าที่ สพป.) — ผู้ใช้สั่ง 3 ธ.ค. 2569
 *   school = หนังสือรับจากสถานศึกษา (ผู้ใช้ฝั่งโรงเรียนส่งมา)
 *   office = หนังสือรับภายในเขต (เจ้าหน้าที่ สพป. ส่งถึงกัน/ถึงกลุ่มงาน)
 */
const incomingSource = ref('school');
const showIncomingSource = computed(() => currentType.value === 'incoming' && !isSchoolUser.value);
const INCOMING_SOURCES = [
  { key: 'school', label: '🏫 หนังสือรับจากสถานศึกษา' },
  { key: 'office', label: '🏢 หนังสือรับภายในเขต' },
];

/** เปลี่ยนแท็บย่อย → กลับไปหน้าสุดท้ายของรายการใหม่ */
function setIncomingSource(key) {
  if (incomingSource.value === key) return;
  incomingSource.value = key;
  load();
}

/**
 * แท็บย่อยของ "หนังสือส่ง" (เฉพาะเจ้าหน้าที่ สพป.) — ผู้ใช้สั่ง 4 ธ.ค. 2569
 *   school = ส่งไปสถานศึกษา · office = ส่งภายในเขต (ถึงเจ้าหน้าที่/กลุ่มงาน)
 */
const outgoingSource = ref('school');
const showOutgoingSource = computed(() => currentType.value === 'outgoing' && !isSchoolUser.value);
const OUTGOING_SOURCES = [
  { key: 'school', label: '🏫 หนังสือส่งไปสถานศึกษา' },
  { key: 'office', label: '🏢 หนังสือส่งภายในเขต' },
];

function setOutgoingSource(key) {
  if (outgoingSource.value === key) return;
  outgoingSource.value = key;
  load();
}

/** ค่า source ที่ต้องส่งไปกับ API ของแท็บปัจจุบัน (ว่าง = ไม่ต้องกรอง) */
const activeSource = computed(() => {
  if (showIncomingSource.value) return incomingSource.value;
  if (showOutgoingSource.value) return outgoingSource.value;
  return '';
});

let searchTimer = null;
function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    load();
  }, 350);
}

async function loadYears() {
  let years = [];
  try {
    const d = await api.get('/document-years');
    years = d.years || [];
  } catch {
    years = [new Date().getFullYear() + 543];
  }
  yearOptions.value = years;
  /*
   * ค่าเริ่มต้น = "ทุกปี" (ผู้ใช้สั่ง 9 ธ.ค. 2569)
   *   เดิมตั้งเป็นปีปัจจุบัน → เปิดทะเบียนมาไม่เห็นรายการของปีก่อน ๆ
   *   และป้าย/ยอดนับบนการ์ดเมนูไม่ตรงกับรายการที่เห็น
   *   (เปลี่ยนนโยบายเดิม "ตัวกรองปีเริ่มที่ปีปัจจุบันเสมอ" — ยกเลิกแล้ว)
   */
  year.value = '';
}

const yearOptions = ref([]);

async function loadWorkgroups() {
  try {
    const wg = await api.get('/workplace-groups');
    workgroupOptions.value = (wg.groups || []).map((g) => String(g || '').trim()).filter(Boolean);
  } catch {
    /* โหลดไม่ได้ → จะเติมจากข้อมูลเอกสารแทน */
  }
}

/**
 * เติมกลุ่มงานจากข้อมูลจริงของแท็บปัจจุบัน (สะสม ไม่ล้างตัวเลือกเดิม)
 *
 * ⚠️ ผู้ใช้แจ้ง 4 ธ.ค. 2569: ตัวกรอง "สังกัด/กลุ่มงาน" มีชื่อ "โรงเรียน" ปนมา
 *   เพราะหนังสือที่โรงเรียนส่งมา มี sangkad = ชื่อโรงเรียน
 *   → เติมเฉพาะหนังสือที่ผู้สร้างเป็นฝั่งสำนักงานเขต (`creator_group !== 'school'`)
 *     และกันค่าที่หน้าตาเป็นชื่อโรงเรียนไว้ด้วย
 */
function looksLikeSchool(v) {
  const s = String(v || '').trim();
  return /^โรงเรียน/.test(s) || /^\d{7,8}\s*โรงเรียน/.test(s) || /^\d{7,8}\s/.test(s);
}

function addWorkgroupsFromData(docs) {
  const have = new Set(workgroupOptions.value);
  for (const d of docs) {
    // หนังสือของโรงเรียน → ไม่เอามาเป็นตัวเลือกกลุ่มงานของสำนักงาน
    if (String(d.creator_group || 'office') === 'school') continue;
    // ใช้ค่าที่แสดงจริงในคอลัมน์ (สังกัด/กลุ่มงาน · กลุ่มปฏิบัติ) เพื่อให้เลือกแล้วเจอแถวเสมอ
    for (const w of [d.sangkad, d.workgroup]) {
      const v = String(w || '').trim();
      if (v && !looksLikeSchool(v) && !have.has(v)) {
        have.add(v);
        workgroupOptions.value.push(v);
      }
    }
  }
}

/**
 * เวลาที่บันทึกหนังสือ (จาก created_at) — ใช้แสดงเป็นบรรทัดเล็ก ๆ ใต้ช่อง "วันที่"
 *
 * ผู้ใช้สั่ง 4 ธ.ค. 2569: "รายการหนังสือรับ,ส่ง ให้เพิ่มเวลา (ไว้ใต้วันที่
 *   เป็นตัวหนังสือเล็กกว่าวันที่ และสีจางกว่าวันที่)"
 *   · คอลัมน์ date ของ documents เก็บแค่วันที่ → เวลาจึงมาจาก created_at
 *   · created_at เป็น varchar ('2026-12-04 09:05:12') → ตัดเฉพาะ HH:MM
 */
function docTimeOf(r) {
  const s = String((r && r.created_at) || '');
  const m = s.match(/(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${String(m[1]).padStart(2, '0')}:${m[2]}`;
}

/* ---------- ตาราง ---------- */
const PAGE_SIZE = 25;
const currentPage = ref(1);
const docs = ref([]);
const loading = ref(false);
const loadError = ref('');
/** จำนวนผู้รับหนังสือส่ง — โหลดล่วงหน้าเพื่อไม่ต้องยิง API ทีละแถว */
const recipientCounts = ref({});

const totalPages = computed(() => Math.max(1, Math.ceil(docs.value.length / PAGE_SIZE)));

/**
 * รายการเรียง เก่า → ใหม่ (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   หน้า 1 = รายการแรก (เก่าสุด) · หน้าสุดท้าย = รายการปัจจุบัน (ล่าสุด)
 *   ในแต่ละหน้าแสดงจากล่างขึ้นบน (รายการใหม่กว่าอยู่บนสุด) — เหมือนหน้าคำขอไปราชการ
 *
 * backend ส่งมาใหม่ → เก่า (`ORDER BY id DESC`) จึงกลับก่อนแบ่งหน้า
 */
const orderedDocs = computed(() => docs.value.slice().reverse());
const slice = computed(() =>
  orderedDocs.value
    .slice((currentPage.value - 1) * PAGE_SIZE, currentPage.value * PAGE_SIZE)
    .reverse(),
);

/** ไปหน้าที่ระบุ (ใช้กับ <Pagination>) */
function goPage(p) {
  currentPage.value = p;
}

/** endpoint ของแต่ละแท็บ — แต่ละแท็บใช้มุมมองของตัวเอง */
const ENDPOINTS = {
  incoming: '/my-incoming',
  incoming_reg: '/my-incoming-registered',
  outgoing_reg: '/my-outgoing-registered',
  order: '/my-orders',
  certificate: '/my-certificates',
  honor: '/my-honors',
};

/* ---------- ป้ายแจ้งเตือนรายแท็บ (ผู้ใช้สั่ง 8 ธ.ค. 2569) ----------
 * เดิมมีตัวเลขแค่บนการ์ดเมนูหน้าแรก → ให้แต่ละแท็บมีวงกลมแดงของตัวเอง
 *   · หนังสือรับ = ที่ยังไม่อ่าน (แยกแท็บย่อยด้วย)
 *   · หนังสือส่ง = ฉบับที่ถูกส่งกลับมาให้แก้ไข
 *   · ทะเบียนหนังสือรับ = หนังสือโรงเรียนที่ยังไม่ลงทะเบียน (สารบัญเขต)
 *   · ทะเบียนหนังสือรับรอง = ยังไม่เสร็จ
 */
const badges = ref({});

async function loadBadges() {
  try {
    badges.value = await api.get('/doc-badges');
  } catch {
    /* โหลดไม่ได้ = ไม่แสดงป้าย (ไม่กระทบการใช้งานหลัก) */
  }
}

/** ตัวเลขบนแท็บ (0/ไม่มี = ไม่แสดง) */
function tabBadge(t) {
  const v = Number(badges.value && badges.value[t]) || 0;
  return v;
}

/** เกิน 99 แสดง 99+ (แบบเดียวกับป้ายบนการ์ดเมนู) */
function badgeText(n) {
  return n > 99 ? '99+' : String(n);
}

async function load() {
  loading.value = true;
  loadError.value = '';
  const qs = [];
  if (q.value.trim()) qs.push('q=' + encodeURIComponent(q.value.trim()));
  if (year.value) qs.push('year=' + encodeURIComponent(year.value));
  if (workgroup.value) qs.push('workgroup=' + encodeURIComponent(workgroup.value));
  // แท็บย่อยของหนังสือรับ/หนังสือส่ง (เฉพาะเจ้าหน้าที่ สพป.) — ผู้ใช้สั่ง 3-4 ธ.ค. 2569
  if (activeSource.value) qs.push('source=' + encodeURIComponent(activeSource.value));

  const ep = ENDPOINTS[currentType.value];
  const url = ep ? ep + (qs.length ? '?' + qs.join('&') : '')
    : '/documents?' + (qs.length ? qs.join('&') + '&' : '') + 'doc_type=' + encodeURIComponent(currentType.value);

  try {
    const data = await api.get(url);
    docs.value = data.documents || [];
    addWorkgroupsFromData(docs.value);

    // นับผู้รับหนังสือส่ง (โหลดล่วงหน้า)
    recipientCounts.value = {};
    if (currentType.value === 'outgoing' && docs.value.length) {
      const results = await Promise.all(
        docs.value.map((d) =>
          api
            .get('/document-recipients/' + d.id)
            .then((r) => ({ id: d.id, count: (r.recipients || []).length }))
            .catch(() => ({ id: d.id, count: 0 })),
        ),
      );
      for (const r of results) recipientCounts.value[r.id] = r.count;
    }

    /*
     * หน้าเริ่มต้นของทุกแท็บ = หน้าสุดท้าย (รายการปัจจุบัน) เสมอ — ผู้ใช้สั่ง 4 ธ.ค. 2569
     *   · เปิดหน้า/กดรีเฟรช → หน้าล่าสุด
     *   · เปลี่ยนแท็บ/เปลี่ยนตัวกรอง/ค้นหา → หน้าล่าสุด (ใช้ค่าเริ่มต้นเดียวกัน)
     *   · ไม่จำหน้าค้างไว้ใน localStorage แล้ว (เดิม `doc_page_<tab>` ทำให้กลับไปหน้าของแท็บนั้น)
     */
    currentPage.value = totalPages.value;
  } catch (e) {
    docs.value = [];
    loadError.value = e.message;
  } finally {
    loading.value = false;
    // รีเฟรชป้ายแจ้งเตือนรายแท็บ (อ่าน/ลงทะเบียน/สลับแท็บแล้วตัวเลขต้องอัปเดต)
    loadBadges();
  }
}

watch([year, workgroup], () => {
  // เปลี่ยนตัวกรอง → ไปหน้าสุดท้าย (ให้เห็นรายการปัจจุบัน)
  load();
});

/**
 * ซ่อนตัวกรองกลุ่มงาน (แท็บหนังสือส่งของสถานศึกษา) → ล้างค่าที่ค้างอยู่ด้วย
 * ไม่งั้นค่าจากแท็บอื่นจะยังกรองรายการอยู่ทั้งที่ผู้ใช้มองไม่เห็นช่องกรอง
 */
watch(showWorkgroupFilter, (show) => {
  if (!show && workgroup.value) workgroup.value = '';
});

/**
 * สลับแท็บ = ต้องโหลดข้อมูลของแท็บนั้นใหม่เสมอ
 *
 * ⚠️ เคยพลาดตรงนี้ตอนย้ายจากโมดุลเดิมมาเป็น Vue
 * โค้ดเดิม (docs/legacy/source-v1/js/views/documents.js:129) เรียก load() ใน onclick
 * พอย้ายมาแล้ว setTab() เปลี่ยนแค่ currentType — ตารางกับหัวข้อเปลี่ยนตาม
 * แต่แถวข้อมูลยังเป็นของแท็บเดิม → หนังสือที่ลงทะเบียนแล้วยังโผล่ในแท็บ "หนังสือส่ง"
 *
 * ผู้ใช้สั่ง 4 ธ.ค. 2569: ทุกแท็บที่มีตัวกรอง "สังกัด/กลุ่มงาน" ต้องเริ่มที่
 *   **"ทุกกลุ่มงาน"** ทุกครั้งที่เปลี่ยนแท็บ (และรีเฟรช) — ไม่ค้างค่าจากแท็บก่อน
 */
watch(currentType, () => {
  if (workgroup.value) {
    // เปลี่ยนค่า → watcher [year, workgroup] จะสั่ง load() ให้เอง (กันโหลดซ้ำ)
    workgroup.value = '';
    return;
  }
  load();
});

/**
 * ?tab= เปลี่ยน (deep-link / กด back) → เปลี่ยนแท็บตาม
 * ⚠️ router ไม่ remount component เดิม (path เดิม เปลี่ยนแค่ query)
 *    ถ้าไม่ watch การลิงก์ #/documents?tab=... จากที่อื่นจะไม่มีผล
 */
watch(
  () => route.query.tab,
  (val) => {
    const t = String(val || '').trim();
    const next = TYPES.some((x) => x.value === t) ? t : 'incoming';
    if (next === currentType.value) return;
    // แท็บที่บัญชีนี้เข้าไม่ได้ → อยู่แท็บเดิม
    if (!tabs.value.some((x) => x.value === next)) return;
    setTab(next, false);
  },
);

onMounted(async () => {
  // สิทธิ์เจ้าหน้าที่สารบัญ — ต้องได้ก่อนสร้างแท็บ
  try {
    const ds = await api.get('/document-staff/me');
    isOfficeDocStaff.value = !!ds.isOfficeDocStaff;
    isSchoolDocStaff.value = !!ds.schoolCode;
  } catch {
    isOfficeDocStaff.value = false;
    isSchoolDocStaff.value = false;
  }
  try {
    const cs = await api.get('/cert-staff/me');
    isCertStaff.value = !!cs.isCertStaff;
  } catch {
    isCertStaff.value = false;
  }
  /*
   * ค่าที่ยังต้องส่งให้โมดุลเดิม: เลขหนังสือสถานศึกษาเท่านั้น
   * (openForm ใช้ตอนสร้างเลขหนังสือใหม่)
   *
   * สิทธิ์เจ้าหน้าที่ที่เคยส่งให้ (_isOfficeDocStaff, _isSchoolDocStaff, _isCertStaff, _currentType)
   * ถูกถอดออกแล้ว เพราะ dialog ที่ยังเป็นโมดุลเดิมไม่ได้อ่านค่าเหล่านั้นอีก
   * ส่วน UI ที่ต้องใช้สิทธิ์อยู่ในหน้านี้แล้ว (แท็บ · ปุ่ม · เมนูแถว)
   */
  if (isSchoolDocStaff.value) {
    try {
      const px = await api.get('/document-staff/school-prefix');
      schoolDocPrefix.value = px.doc_prefix || '';
      DocumentsView._schoolDocPrefix = schoolDocPrefix.value;
    } catch {
      schoolDocPrefix.value = '';
      DocumentsView._schoolDocPrefix = '';
    }
  }

  // แท็บที่บันทึกไว้อาจไม่มีสิทธิ์เข้า
  if (!tabs.value.some((t) => t.value === currentType.value)) setTab('incoming');

  await Promise.all([loadYears(), loadWorkgroups()]);
  await load();
  loadBadges();
});

/* ---------- ปุ่มด้านบน ---------- */
/**
 * สิทธิ์แก้ไข/ลบ "ต่อแถว" — ใช้ค่าที่เซิร์ฟเวอร์คำนวณมาให้ก่อน (row.can_edit)
 * เพราะโรงเรียนมี "เจ้าหน้าที่สารบัญสถานศึกษา" ที่แก้/ลบหนังสือของโรงเรียนได้
 * แม้ผู้สร้างจะเป็นบัญชีอื่น (fallback เงื่อนไขเดิมเมื่อค่าไม่มา)
 */
const canEditRows = (r) => {
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: ทุกคนใน สพป. เห็นแท็บ "ทะเบียนหนังสือรับ" ได้
   *   แต่แก้ไข/ลบไม่ได้ — เฉพาะ admin กับเจ้าหน้าที่สารบัญเขต (+ สารบัญสถานศึกษา)
   *   ถ้าเซิร์ฟเวอร์ส่ง can_edit มาแล้ว ใช้ค่านั้น (ตรงกับสิทธิ์จริง)
   */
  if (r.can_edit !== undefined) return !r.locked && !!r.can_edit;
  if (currentType.value === 'incoming_reg' && !isAdmin.value && !isOfficeDocStaff.value && !isSchoolUser.value) return false;
  return !r.locked && (isAdmin.value || isOfficeDocStaff.value || r.created_by === Auth.user?.id);
};
const canCert = (r) => isAdmin.value || isCertStaff.value;
/**
 * ส่งกลับหนังสือให้โรงเรียนแก้ไข ได้เฉพาะ admin หรือเจ้าหน้าที่สารบัญเขต
 *
 * ⚠️ ต้องเช็คฝั่งหน้าเว็บด้วย ไม่ใช่รอให้ backend ตอบ 403
 *   ไม่งั้นโรงเรียนที่เป็นเจ้าของหนังสือจะเห็นปุ่มนี้ในรายการหนังสือส่งของตัวเอง
 *   กดแล้วได้แค่ข้อความ "เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้น" (เสียเวลา 2 คลิก)
 */
const canReturnDocs = computed(() => isAdmin.value || isOfficeDocStaff.value);

/* ---------- dialog ที่ย้ายเป็น Vue ---------- */
/** หนังสือที่กำลังดูรายละเอียด */
const detailDoc = ref(null);
/** หนังสือรับรองที่กำลังพิมพ์ */
const certA4Doc = ref(null);
const exportOpen = ref(false);
const certStaffOpen = ref(false);
/** 'office' | 'school' */
const docStaffType = ref('office');
const docStaffOpen = ref(false);
const prefixOpen = ref(false);

/** เลขหนังสือสถานศึกษาปัจจุบัน — dialog เก็บค่าไว้ใน DocumentsView */
const schoolDocPrefix = ref('');

/** เปิดรายละเอียดหนังสือ */
function openDetail(r) {
  // หนังสือลับที่ยังไม่ปลดล็อก → ต้องกรอกรหัสจากผู้ส่งก่อน ถึงจะเปิดได้
  if (r && r.locked) {
    openUnlock(r);
    return;
  }
  detailDoc.value = r;
}

/* ---------- หนังสือลับ: ปลดล็อกด้วยรหัสจากผู้ส่ง ---------- */
/** หนังสือที่กำลังจะปลดล็อก — null = ปิด dialog */
const unlockDoc = ref(null);
const unlockCode = ref('');
const unlockError = ref('');
const unlockBusy = ref(false);

function openUnlock(r) {
  unlockDoc.value = r;
  unlockCode.value = '';
  unlockError.value = '';
  unlockBusy.value = false;
}

/**
 * ส่งรหัสไปตรวจที่ backend
 * สำเร็จ → backend คืน row ข้อมูลเต็ม (ปลดล็อกผูกกับ session นี้แล้ว)
 * แล้วอัปเดตเฉพาะแถวนั้น + เปิดรายละเอียดให้ทันที
 */
async function submitUnlock() {
  const r = unlockDoc.value;
  if (!r) return;
  const code = String(unlockCode.value || '').trim();
  if (!code) {
    unlockError.value = 'กรุณากรอกรหัสเปิดหนังสือ';
    return;
  }
  unlockBusy.value = true;
  unlockError.value = '';
  try {
    const res = await api.post('/documents/' + r.id + '/unlock', { code });
    const row = res && res.row;
    if (row) {
      // คงสถานะอ่าน/ไม่อ่านของแถวเดิมไว้ (endpoint ปลดล็อกไม่ได้แตะตารางผู้รับ)
      if (r.is_read !== undefined) row.is_read = r.is_read;
      applyRow(docs.value, r.id, { row }, load);
    }
    unlockDoc.value = null;
    UI.toast(res.message || 'ปลดล็อกหนังสือแล้ว');
    const opened = docs.value.find((d) => String(d.id) === String(r.id)) || row;
    if (opened) detailDoc.value = opened;
  } catch (e) {
    unlockError.value = e.message || 'รหัสไม่ถูกต้อง';
  } finally {
    unlockBusy.value = false;
  }
}

/**
 * dialog ทำเครื่องหมายว่าอ่านแล้ว → อัปเดตแถวนั้นทันที
 *
 * ⚠️ เคยเป็นบั๊ก: backend บันทึก is_read เรียบร้อย แต่หน้าเว็บไม่รู้จัก
 *   แถวยังโชว์ "🆕 ใหม่" และตัวนับยังนับเป็นรายการใหม่
 *   ผู้ใช้ต้องรีเฟรชเองถึงจะเห็นว่าอ่านแล้ว (เจอจริงบนหน้าหนังสือรับ)
 */
function onDetailRead(id) {
  // ไม่ต้องรีโหลดทั้งตาราง — แก้แค่แถวนี้ แล้วตัวนับ "รายการใหม่" จะคำนวณใหม่เอง
  const row = docs.value.find((d) => String(d.id) === String(id));
  if (row && row.is_read !== undefined) row.is_read = 1;
  // ป้ายแจ้งเตือนบนแท็บต้องลดลงทันที (ผู้ใช้สั่ง 8 ธ.ค. 2569)
  loadBadges();
}

/**
 * ทำเครื่องหมาย "อ่านแล้ว" ให้หนังสือ 1 แถว (ใช้ตอนกดปุ่มลงทะเบียน)
 *   ผู้ใช้สั่ง 4 ธ.ค. 2569: กดลงทะเบียน = เหมือนเปิดดู → สถานะเปลี่ยนเป็นอ่านแล้ว
 *   · ยิง `PUT /document-recipients/:id/read` (สิทธิ์ตรวจที่เซิร์ฟเวอร์)
 *   · อัปเดตแถวทันทีเมื่อเซิร์ฟเวอร์ยืนยัน (ไม่ต้องรีเฟรช)
 */
function markRowRead(row) {
  if (!row || row.is_read === undefined || row.is_read) return;
  api
    .put('/document-recipients/' + row.id + '/read')
    .then((res) => {
      const v = res && res.row ? Number(res.row.is_read) : 0;
      if (v === 1) {
        onDetailRead(row.id);
        // ป้ายแจ้งเตือนบนแท็บต้องลดลงทันที (ผู้ใช้สั่ง 8 ธ.ค. 2569)
        loadBadges();
      }
    })
    .catch(() => {});
}

/* ---------- ส่งต่อหนังสือ (หนังสือรับภายในเขต) — ผู้ใช้สั่ง 6 ธ.ค. 2569 ---------- */
const forwardDoc = ref(null);

/** เปิดหน้าต่างส่งต่อ — ใช้ได้เฉพาะแถวในแท็บ "หนังสือรับภายในเขต" ของเจ้าหน้าที่ สพป. */
function openForward(r) {
  forwardDoc.value = r;
}

/** ส่งต่อสำเร็จ → โหลดรายการใหม่ (ใบส่งต่อมีผู้ส่งเป็นเรา จึงต้องเห็นในแท็บนี้ด้วย) */
function onForwarded() {
  load();
}

/* ---------- ส่งกลับเพื่อแก้ไข (หนังสือจากสถานศึกษา) ---------- */
/** หนังสือที่กำลังจะส่งกลับ — null = ปิด dialog */
const returnDoc = ref(null);

/** ขอส่งกลับหนังสือฉบับนี้ให้โรงเรียนแก้ไข */
function openReturn(id) {
  if (!canReturnDocs.value) return UI.toast('เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่ส่งกลับหนังสือได้', 'error');
  // หาในตารางก่อน — ได้ข้อมูลครบที่สุด (มี status/revision_note จริงจาก server)
  // ไม่งั้น fallback ไปที่ฟอร์มที่เปิดอยู่ เผื่อหนังสือไม่อยู่ในรายการปัจจุบัน
  returnDoc.value
    = docs.value.find((d) => String(d.id) === String(id))
    || (formDoc.value && String(formDoc.value.id) === String(id) ? formDoc.value : null)
    || null;
  if (!returnDoc.value) UI.toast('ไม่พบหนังสือฉบับนี้ในรายการ', 'error');
}

/**
 * ส่งกลับสำเร็จ → อัปเดตเฉพาะแถวนี้
 * ถ้าข้อมูลที่เปิดอยู่คือฉบับเดียวกัน ต้อง sync ให้ dialog รายละเอียดเห็นสถานะใหม่ด้วย
 * (ไม่งั้นปิด dialog แล้วเปิดใหม่จะเห็นค่าเก่าที่ค้างใน object เดิม)
 */
function onReturned({ id, row }) {
  returnDoc.value = null;
  /*
   * ⚠️ ต้องห่อด้วย { row } ก่อนส่งให้ applyRow
   *
   *   applyRow(list, id, res, reload) รอ "คำตอบของ backend" แล้วเอา res.row ออกมาใช้เอง
   *   ถ้าส่ง row เข้าไปตรง ๆ → rowOf() หา res.row ไม่เจอ → ได้ null
   *   → patchRow ทำงานด้วย {} → ทับแถวด้วยค่าเดิมทั้งก้อน = ไม่มีอะไรเปลี่ยน
   *   → และเพราะ patchRow คืน true หน้าเว็บจะไม่ reload ด้วย
   *   ผลคือคอลัมน์ "สถานะ" ยังเป็นค่าเก่าจนกว่าผู้ใช้กดรีเฟรช (เจอจริงตอนทดสอบ)
   *
   *   หน้าอื่นที่รับ payload { id, row } เขียนถูกแล้ว: LeavePage.vue · MemosPage.vue
   */
  if (applyRow(docs.value, id, { row }, load)) {
    if (detailDoc.value && String(detailDoc.value.id) === String(id) && row) {
      detailDoc.value = Object.assign({}, detailDoc.value, row);
    }
    if (formDoc.value && String(formDoc.value.id) === String(id) && row) {
      formDoc.value = Object.assign({}, formDoc.value, row);
    }
    return;
  }
  load();
}

/** หนังสือที่ถูกส่งกลับรอแก้ไข (ใช้แสดงป้ายใต้ตารางของฝั่งโรงเรียน) */
const returnedRows = computed(() =>
  docs.value.filter((d) => d.status === 'returned' && d.revision_note),
);

/** เปิดแบบฟอร์มหนังสือรับรอง A4 */
function openCertA4(r) {
  certA4Doc.value = r;
}

/** พิมพ์จากไฟล์เกียรติบัตรที่บันทึกไว้ — ย้ายไปอยู่ใน lib/documents-form.js แล้ว */

/** ทำเครื่องหมายหนังสือรับรองว่าดำเนินการเสร็จแล้ว */
async function markCertDone(r) {
  try {
    const res = await api.post('/cert-status/' + r.id, {});
    UI.toast('ดำเนินการเสร็จแล้ว', 'success');
    // อัปเดตเฉพาะแถวนี้ — ไม่ต้องโหลดทั้งตาราง (backend คืน cert_status ที่บันทึกจริงมาให้)
    applyRow(docs.value, r.id, res, load);
  } catch (e) {
    UI.toast(e.message || 'ไม่สำเร็จ', 'error');
  }
}

/** ลบหนังสือ */
async function removeDoc(r) {
  const ok = await UI.confirm(`ต้องการลบหนังสือ "${r.title}" ใช่หรือไม่?`, { danger: true, okText: 'ลบ' });
  if (!ok) return;
  try {
    /*
     * บอกฝั่งที่กำลังลบ — ผู้ใช้สั่ง 17 ธ.ค. 2569
     *   · หนังสือส่ง/ทะเบียนหนังสือส่ง (outgoing/outgoing_reg) → side=sender (ลบเฉพาะฝั่งต้นทาง)
     *   · หนังสือรับ/ทะเบียนหนังสือรับ (incoming/incoming_reg)       → side=recipient (ลบเฉพาะฝั่งผู้รับ)
     *   · เอกสารอื่น (คำสั่ง/รับรอง/เกียรติบัตร) → ลบจริงเหมือนเดิม (ไม่ส่ง side)
     */
    const t = currentType.value;
    const side = (t === 'outgoing' || t === 'outgoing_reg') ? 'sender'
      : (t === 'incoming' || t === 'incoming_reg') ? 'recipient' : '';
    const url = '/documents/' + r.id + (side ? '?side=' + side : '');
    const res = await api.del(url);
    UI.toast(res.message);
    // เอาแถวออกทันที ตารางไม่ต้องหายไปทั้งหน้า
    if (!removeRow(docs.value, r.id)) load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/**
 * นำออกจากทะเบียนหนังสือรับ
 *
 * ไม่ลบหนังสือ แค่ตั้ง is_registered=0
 * หนังสือยังอยู่ในรายการหนังสือรับและหนังสือส่งของสถานศึกษา
 */
async function unregister(r) {
  const ok = await UI.confirm(
    `นำหนังสือ "${r.title}" ออกจากทะเบียนหนังสือรับใช่หรือไม่?\n\n(หนังสือจะยังอยู่ในรายการหนังสือรับและหนังสือส่งของสถานศึกษา)`,
    { danger: true, okText: 'นำออก' },
  );
  if (!ok) return;
  try {
    const fd = new FormData();
    fd.append('is_registered', '0');
    await api.putForm('/documents/' + r.id, fd);
    UI.toast('นำออกจากทะเบียนเรียบร้อย');
    // นำออกจากทะเบียนแล้ว = ไม่อยู่ในแท็บนี้อีกต่อไป
    //   (หนังสือยังอยู่ใน "หนังสือรับ" — คนละแท็บ จึงไม่ต้องโหลดใหม่)
    if (!removeRow(docs.value, r.id)) load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/**
 * ฟอร์มลงทะเบียน/แก้ไขหนังสือ
 *
 * kind: 'simple'    order / certificate / honor  → DocumentsFormModal
 *        'incoming' ลงทะเบียนรับหนังสือ            → DocumentsIncomingFormModal
 *        'outgoing' ลงทะเบียนเลขหนังสือส่ง        → DocumentsOutgoingFormModal
 */
const formKind = ref(null); // null | 'simple' | 'incoming' | 'outgoing'
const formDoc = ref(null);
const formPresetType = ref('order');

/** เปิดฟอร์ม order / certificate / honor */
function openSimpleForm(presetType, row = null) {
  formPresetType.value = presetType;
  formDoc.value = row;
  formKind.value = 'simple';
}

/** เปิดฟอร์มลงทะเบียนรับหนังสือ */
function openIncomingForm(row = null) {
  formDoc.value = row;
  formKind.value = 'incoming';
}

/** เปิดฟอร์มลงทะเบียนเลขหนังสือส่ง */
function openOutgoingForm(row = null) {
  formDoc.value = row;
  formKind.value = 'outgoing';
}

/**
 * เปิดฟอร์ม "▲ ส่งหนังสือไปสถานศึกษา" จากแถวในแท็บ "▭ ทะเบียนหนังสือส่ง"
 *   ดึงข้อมูลของรายการนั้นมาเติมอัตโนมัติ (เลขที่หนังสือ, วันที่, เรื่อง, ข้อความ,
 *   หมายเหตุ, ระดับความสำคัญ และไฟล์แนบพร้อมชื่อไฟล์) — ผู้ใช้สั่ง 22 ธ.ค. 2569
 */
function sendFromRegistry(r) {
  if (!r) return;
  DocumentsView.openSendFromRegistry(r);
}

/**
 * เปิดฟอร์มแก้ไขหนังสือจากปุ่ม ✎ ในตาราง
 *
 * เลือกฟอร์มตาม doc_type ของรายการ:
 *   order / certificate / honor → simple
 *   incoming                    → incoming
 *   outgoing                    → outgoing
 */
function openEditForm(row) {
  const t = row.doc_type;
  if (t === 'order' || t === 'certificate' || t === 'honor') {
    openSimpleForm(t, row);
    return;
  }
  if (t === 'outgoing') {
    /*
     * หนังสือจากโรงเรียน (doc_type outgoing · sender_type school) ที่อยู่ในแท็บหนังสือรับ/ทะเบียนหนังสือรับ
     *   → ต้องเปิดฟอร์ม "▼ ลงทะเบียนรับหนังสือ" (ของหนังสือฉบับนั้น) ไม่ใช่ฟอร์มลงทะเบียนหนังสือส่ง
     *   (ผู้ใช้แจ้ง 17 ธ.ค. 2569: เลข 16199/16200 กด ✎ แล้วไม่เห็นหน้าลงทะเบียนรับหนังสือ)
     */
    const inIncomingTab = currentType.value === 'incoming' || currentType.value === 'incoming_reg';
    if (inIncomingTab && String(row.sender_type || '') === 'school') {
      openIncomingForm(row);
      return;
    }
    openOutgoingForm(row);
    return;
  }
  openIncomingForm(row);
}

/**
 * ปุ่ม "ลงทะเบียนรับ" ในแท็บหนังสือรับ
 *
 * เติมข้อมูลจากรายการหนังสือรับที่เลือกมากรอกให้อัตโนมัติ (เหมือนของเดิม)
 *
 * "ลงวันที่" = วันที่ออกเลขหนังสือของต้นทาง
 * ดึงจากวันที่ของหนังสือที่โรงเรียนส่งเข้ามา (หน้า "ส่งหนังสือไป สพป.แพร่ เขต 2")
 * ถ้าลงทะเบียนไปแล้วและตั้งค่าเองไว้ ก็คงค่าเดิมไว้ ไม่ทับด้วยวันที่รับ
 */
function openIncomingRegister(row) {
  /*
   * ผู้ใช้สั่ง 4 ธ.ค. 2569: กดปุ่ม "ลงทะเบียน" = เปิดดูหนังสือฉบับนั้น
   *   → ทำเครื่องหมายว่าอ่านแล้วทันที (เหมือนเปิดดูในหน้าต่างรายละเอียด)
   *     และอัปเดตแถวบนจอโดยไม่ต้องรีเฟรช
   */
  markRowRead(row);
  openIncomingForm({
    id: row.id,
    doc_type: 'incoming',
    from_org: row.from_org || '',
    doc_no: row.doc_no || '',
    title: row.title || '',
    date: row.date || '',
    letter_date: row.letter_date || row.date || '',
    note: row.note || '',
    reg_no: row.reg_no || '',
    workgroup: row.workgroup || '',
    file: row.file || '',
    file_names: row.file_names || '',
    // ⚠️ ต้องส่งต่อ ไม่งั้นฟอร์มจะคิดว่าเป็นหนังสือทั่วไป
    //   → ปุ่ม "ส่งกลับเพื่อแก้ไข" จะไม่โผล่ตอนลงทะเบียนหนังสือจากโรงเรียน (เจอจริงตอนรีวิว)
    sender_type: row.sender_type || '',
    school_code: row.school_code || '',
    status: row.status || '',
    revision_note: row.revision_note || '',
    returned_at: row.returned_at || '',
  });
}

function closeForm() {
  formKind.value = null;
  formDoc.value = null;
}

/** บันทึกสำเร็จ → ปิดฟอร์มแล้วโหลดตารางใหม่ */
function onFormSaved() {
  closeForm();
  load();
}

/**
 * ลงทะเบียนรับหนังสือสำเร็จ → เปิดหน้าส่งไปรษณีย์ภายในเขตต่อทันที
 *
 * openPostalForm ยังเป็นโมดุลเดิม จึงต้องเรียกจากตรงนี้ (หน้าหลักเป็นคนถือ component)
 */
function onIncomingSavedForPostal({ files, prefill }) {
  closeForm();
  load();
  DocumentsView.openPostalForm(files || [], prefill || {});
}

/** หนังสือรับรองบันทึกแล้ว → เปิดแบบฟอร์ม A4 ให้ดู/พิมพ์ทันที (แทนการรีโหลดหน้า) */
function onCertSaved(formData) {
  closeForm();
  load();
  certA4Doc.value = formData;
}

/** เปิดฟอร์มกำหนดเจ้าหน้าที่สารบัญ */
function openDocStaffSettings(type) {
  docStaffType.value = type;
  docStaffOpen.value = true;
}

/* ---------- ปุ่มรายแท็บ ---------- */
const TAB_ACTIONS = computed(() => {
  const office = [
    { label: '▭ ลงทะเบียนหนังสือรับ', bg: '#0f766e', show: isAdmin.value || isOfficeDocStaff.value, run: () => openIncomingForm() },
  ];
  if (isSchoolUser.value) {
    return {
      incoming: [],
      outgoing: [],
      incoming_reg: office,
      outgoing_reg: [
        { label: '▭ ลงทะเบียนหนังสือส่ง', bg: '#1d4ed8', show: true, run: () => openOutgoingForm() },
        { label: '🔢 กำหนดเลขหนังสือสถานศึกษา', bg: '#7c3aed', show: isSchoolDocStaff.value, run: () => (prefixOpen.value = true) },
      ],
      order: [],
      certificate: [],
      honor: [],
    };
  }
  return {
    incoming: [],
    outgoing: [],
    incoming_reg: office,
    outgoing_reg: [
      { label: '▲ ลงทะเบียนหนังสือส่ง (สพป.แพร่ เขต 2)', bg: '#2563eb', show: true, run: () => openOutgoingForm() },
    ],
    order: [{ label: '▭ ลงทะเบียนคำสั่ง', bg: '#b45309', show: true, run: () => openSimpleForm('order') }],
    certificate: [
      { label: '▭ ลงทะเบียนหนังสือรับรอง', bg: '#be185d', show: canCert({}), run: () => openSimpleForm('certificate') },
      { label: '⊗ กำหนดเจ้าหน้าที่หนังสือรับรอง', bg: '#0f766e', show: isAdmin.value, run: () => (certStaffOpen.value = true) },
    ],
    honor: [{ label: '▭ ลงทะเบียนเกียรติบัตร', bg: '#a16207', show: true, run: () => openSimpleForm('honor') }],
  };
});

const tabActions = computed(() =>
  (TAB_ACTIONS.value[currentType.value] || []).filter((a) => a.show),
);

/* ---------- ช่องไฟล์ ---------- */
function filesOf(r) {
  return parseFiles(r.file);
}

/**
 * ป้ายระดับความสำคัญของหนังสือ (แสดงในแท็บ ▼ หนังสือรับ ของสถานศึกษา — ผู้ใช้สั่ง 23 ธ.ค. 2569)
 *   ใช้ค่า/สีเดียวกับปุ่มระดับความสำคัญในฟอร์มส่งหนังสือ (DocumentsView.js)
 */
function priorityOf(r) {
  return docPriorityMeta(r && r.priority);
}

/** หนังสือลับ (is_secret=1) — ใช้แสดงป้าย 🔒 ลับ กรอบแดงกระพริบช้า ๆ ในคอลัมน์ "เรื่อง" (ผู้ใช้สั่ง 28 ธ.ค. 2569) */
function isSecretDoc(r) {
  return Number(r && r.is_secret) === 1;
}

/**
 * เปิดหน้าต่างดูไฟล์แนบทั้งหมดของหนังสือ 1 ฉบับ (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   คอลัมน์ "ไฟล์" แสดงไอค่อนเอกสาร + จำนวนไฟล์ → คลิกแล้วเห็นทุกไฟล์ในเอกสารนั้น
 *   (เดิมเป็นลิงก์ "เปิดไฟล์" ที่เปิดไฟล์เดียวตามแท็บ — เปลี่ยนเป็นดูทุกไฟล์)
 */
const filesDoc = ref(null);
function openFiles(r) {
  filesDoc.value = r;
}

/* ---------- คอลัมน์ตามแท็บ ---------- */
const COLORS = {
  incoming: { background: '#dbeafe', color: '#1d4ed8' },
  outgoing: { background: '#dcfce7', color: '#15803d' },
  order: { background: '#fef3c7', color: '#b45309' },
  certificate: { background: '#fce7f3', color: '#be185d' },
  honor: { background: '#fef9c3', color: '#a16207' },
};

const columns = computed(() => {
  const t = currentType.value;
  const cols = [];

  // คอลัมน์ประเภท (ตัดออกในแท็บหนังสือรับ/ส่ง เพราะซ้ำกับชื่อแท็บ)
  if (!['incoming', 'incoming_reg', 'outgoing', 'outgoing_reg'].includes(t)) {
    cols.push({
      key: 'doc_type',
      label: 'ประเภท',
      cell: (r) => {
        const c = COLORS[r.doc_type] || { background: '#f1f5f9', color: '#334155' };
        return {
          pill: true,
          text: docTypeMeta(r.doc_type).short,
          background: c.background,
          color: c.color,
        };
      },
    });
  }

  // สถานะอ่าน/ไม่อ่าน (หนังสือรับ)
  //   ถ้าหนังสือถูกส่งกลับไปให้โรงเรียนแก้แล้ว ให้ความสำคัญกว่าอ่าน/ไม่อ่าน
  //   เพราะฝั่ง สพป. ต้องรู้ว่าหนังสือนี้รออยู่ที่โรงเรียน ไม่ใช่รอให้ตัวเองดำเนินการ
  if (t === 'incoming') {
    cols.unshift({
      key: 'is_read',
      label: 'สถานะ',
      cell: (r) => {
        const base =
          r.status === 'returned'
            ? { text: '↩ ส่งกลับเพื่อแก้ไขแล้ว', color: '#b45309', bold: true }
            : r.is_read === undefined
              ? { text: '-', color: '#94a3b8' }
              : r.is_read
                ? { text: '● อ่านแล้ว', color: '#10b981', bold: true }
                : { text: '🆕 ใหม่', color: '#f59e0b', bold: true };
        // หมายเหตุ (ผู้ใช้สั่ง 28 ธ.ค. 2569): เอา "🔒 ลับ" ออกจากคอลัมน์สถานะ — ย้ายไปแสดงในคอลัมน์ "เรื่อง" แทนป้ายระดับความสำคัญ
        return base;
      },
    });
  }

  /*
   * สถานะ "รอให้โรงเรียนแก้ไข" ของหนังสือส่ง — **ไม่แสดงเป็นคอลัมน์แล้ว**
   * (ผู้ใช้สั่ง 4 ธ.ค. 2569: "รายการหนังสือส่งไปสถานศึกษา, หนังสือส่งภายในเขต
   *  และหนังสือส่งของสถานศึกษา เอาคอลัมน์สถานะออก")
   *   · หนังสือที่ถูกส่งกลับยังเห็นสถานะได้ในหน้าต่างดูรายละเอียด + แถบเตือนใต้ตาราง
   */

  // สถานะการดำเนินการ (หนังสือรับรอง)
  if (t === 'certificate') {
    cols.unshift({ key: 'cert_status', label: 'สถานะ', cell: (r) => ({ cert: r.cert_status || 'กำลังดำเนินการ' }) });
  }

  // เลขหนังสือรับ (ทะเบียนหนังสือรับ)
  if (t === 'incoming_reg') cols.unshift({ key: 'reg_no', label: 'เลขหนังสือรับ' });

  // ชื่อ-นามสกุล (เกียรติบัตร)
  if (t === 'honor') {
    cols.splice(1, 0, {
      key: 'person_name',
      label: 'ชื่อ-นามสกุล, โรงเรียน ฯลฯ',
      cell: (r) => ({ text: (r.person_name || '-') + (r.person_school ? ' | ' + r.person_school : '') }),
    });
  }

  cols.push({ key: 'doc_no', label: t === 'order' ? 'เลขที่คำสั่ง' : t === 'honor' ? 'เลขเกียรติบัตร' : 'เลขที่หนังสือ' });

  /*
   * เลขหนังสือรับ — ดึงจาก "ทะเบียนหนังสือรับ" (คอลัมน์ reg_no ของหนังสือฉบับเดียวกัน)
   * ผู้ใช้สั่ง 3 ธ.ค. 2569: หนังสือรับต้องเห็นเลขที่ลงทะเบียนรับด้วย ไม่ต้องสลับไปแท็บทะเบียน
   *   · ยังไม่ลงทะเบียน → "-"
   */
  if (t === 'incoming') {
    cols.push({
      key: 'reg_no',
      label: 'เลขหนังสือรับ',
      /*
       * แสดงเลขหนังสือรับเฉพาะเมื่อ "ลงทะเบียนหนังสือ" แล้ว (is_registered = 1) — ผู้ใช้สั่ง 17 ธ.ค. 2569
       *   โรงเรียนส่งหนังสือถึง สพป. → ยังไม่มีเลขหนังสือรับ (แสดง "-" จนกดลงทะเบียนรับ)
       */
      cell: (r) =>
        Number(r.is_registered) === 1 && r.reg_no
          ? { text: r.reg_no, color: '#0f766e', bold: true }
          : { text: '-', color: '#94a3b8' },
    });
  }

  // ลงวันที่ = วันที่ออกเลขหนังสือของหน่วยงานต้นเรื่อง (ต่อจากเลขที่หนังสือในฟอร์มลงทะเบียนรับ)
  if (t === 'incoming_reg') {
    cols.push({ key: 'letter_date', label: 'ลงวันที่', cell: (r) => ({ text: UI.date(r.letter_date) }) });
  }

  // วันที่ — หนังสือคำสั่งย้ายไปต่อจากเลขที่คำสั่ง, หนังสือรับรองย้ายไปต่อจากเลขที่
  //
  // ทะเบียนหนังสือรับมี "ลงวันที่" (วันที่ออกเลขหนังสือของต้นทาง) อยู่ข้าง ๆ
  // จึงต้องระบุชัดว่าคอลัมน์นี้คือ "วันที่รับ" ไม่ใช่แค่ "วันที่"
  if (t === 'order' || t === 'certificate') {
    cols.push({ key: 'date', label: t === 'order' ? 'สั่ง ณ วันที่' : 'วันที่', cell: (r) => ({ text: UI.date(r.date) }) });
  } else {
    // หนังสือรับ/หนังสือส่ง: แสดงเวลา (HH:MM) เป็นบรรทัดเล็กจาง ๆ ใต้วันที่ — ผู้ใช้สั่ง 4 ธ.ค. 2569
    const withTime = t === 'incoming' || t === 'outgoing';
    cols.push({
      key: 'date',
      label: t === 'incoming_reg' ? 'วันที่รับ' : 'วันที่',
      cell: (r) => ({ text: UI.date(r.date), sub: withTime ? docTimeOf(r) : '' }),
    });
  }

  // เรื่อง: ของสถานศึกษาในแท็บ ▼ หนังสือรับ มีป้ายระดับความสำคัญแสดงก่อนชื่อเรื่อง (ผู้ใช้สั่ง 23 ธ.ค. 2569)
  if (t === 'incoming' && isSchoolUser.value) {
    cols.push({ key: 'title', label: 'เรื่อง', kind: 'subject' });
  } else {
    cols.push({ key: 'title', label: 'เรื่อง' });
  }

  if (t === 'honor') {
    cols.push({ key: 'honor_signer', label: 'ผู้ลงนาม', cell: (r) => ({ text: r.signer_name || '-' }) });
    cols.push({ key: 'honor_saved_file', label: 'พิมพ์', kind: 'printHonor', field: 'honor_saved_file' });
  }

  if (t === 'order') {
    cols.push({ key: 'owner_group', label: 'เจ้าของคำสั่ง', cell: (r) => ({ text: r.owner_group || '-' }) });
    cols.push({ key: 'order_registrar', label: 'ผู้ลงทะเบียน', cell: (r) => ({ text: r.order_registrar || '-' }) });
  }

  if (t === 'certificate') {
    cols.push({ key: 'requester', label: 'ผู้ขอ', cell: (r) => ({ text: r.requester || '-' }) });
    cols.push({ key: 'cert_position', label: 'ตำแหน่ง', cell: (r) => ({ text: r.cert_position || '-' }) });
    cols.push({ key: 'officer', label: 'เจ้าหน้าที่(ผู้ปฏิบัติ)', cell: (r) => ({ text: r.officer || '-' }) });
    cols.push({ key: 'cert_print', label: 'พิมพ์', kind: 'certPrint' });
  }

  if (!['honor', 'order', 'certificate'].includes(t)) {
    cols.push({ key: 'from_org', label: 'จาก' });
    // สังกัด/กลุ่มงาน — ของ สพป. = กลุ่มงาน · ของสถานศึกษา = ชื่อโรงเรียน (ผู้ใช้สั่ง 11 พ.ย. 2569)
    if (t === 'incoming' || t === 'outgoing') {
      cols.push({ key: 'sangkad', label: 'สังกัด/กลุ่มงาน', cell: (r) => ({ text: r.sangkad || '-' }) });
    }
    cols.push({ key: 'to_org', label: t === 'incoming_reg' ? 'กลุ่มปฏิบัติ' : 'ถึง', kind: 'toOrg' });
  }

  if (t === 'incoming_reg' || t === 'outgoing_reg') {
    // กลุ่มปฏิบัติ: ถ้าไม่ได้บันทึกไว้ ใช้ค่าที่คำนวณได้ (สังกัด/กลุ่มงาน) เพื่อไม่ให้ช่องว่าง
    cols.push({ key: 'workgroup', label: 'กลุ่มปฏิบัติ', cell: (r) => ({ text: r.workgroup || r.sangkad || '-' }) });
  }

  if (!['incoming', 'incoming_reg', 'outgoing', 'outgoing_reg', 'honor', 'order', 'certificate'].includes(t)) {
    cols.push({ key: 'category', label: 'หมวดหมู่' });
  }

  // ผู้รับ (หนังสือส่ง)
  if (t === 'outgoing') {
    cols.unshift({ key: 'recipients', label: 'ผู้รับ', kind: 'recipients' });
  }

  cols.push({ key: 'file', label: 'ไฟล์', kind: 'file' });
  return cols;
});

/* ---------- จำนวนรายการใหม่ ---------- */
const unreadCount = computed(() =>
  ['incoming', 'incoming_reg'].includes(currentType.value)
    ? docs.value.filter((d) => d.is_read !== undefined && !d.is_read).length
    : 0,
);

/* ---------- รายชื่อผู้รับหนังสือส่ง ---------- */
const recipsOpen = ref(false);
const recipsOf = ref(null);
const recipsRows = ref([]);
const recipsLoading = ref(false);
/** จำนวนผู้รับจริงในฐานที่ไม่แสดง (คนของโรงเรียนคนอื่นที่ได้รับหนังสือด้วย) */
const recipsHidden = ref(0);

async function showRecipients(r) {
  recipsOf.value = r;
  recipsRows.value = [];
  recipsHidden.value = 0;
  recipsOpen.value = true;
  recipsLoading.value = true;
  try {
    const d = await api.get('/document-recipients/' + r.id);
    recipsRows.value = d.recipients || [];
    recipsHidden.value = Number(d.hidden || 0);
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    recipsLoading.value = false;
  }
}

const recipsReadCount = computed(() => recipsRows.value.filter((x) => x.is_read).length);

/** เมื่อกรองปีอยู่แต่ไม่มีข้อมูล → เดาว่าอาจมีในปีก่อน */
function showAllYears() {
  year.value = '';
  load();
}
</script>

<template>
  <div class="page-head">
    <div><div class="page-title">หนังสือราชการ</div></div>
  </div>

  <!-- ---------- ปุ่มด้านบน (ฝั่ง สพป. / สถานศึกษา) ---------- -->
  <div v-if="!isSchoolUser" id="doc-top-actions" class="toolbar" style="gap: 8px; flex-wrap: wrap; margin-bottom: 10px">
    <button class="btn btn-primary" style="background: #7c3aed" @click="DocumentsView.openSendForm('office')">
      ▲ ส่งหนังสือไปสถานศึกษา
    </button>
    <button class="btn btn-primary" style="background: #7c3aed" @click="DocumentsView.openPostalForm()">
      ✉ ส่งไปรษณีย์ภายในเขต
    </button>
    <button v-if="isAdmin" class="btn btn-primary" style="background: #059669" @click="openDocStaffSettings('office')">
      ⊗ กำหนดเจ้าหน้าที่สารบัญเขต
    </button>
    <button v-if="isAdmin" class="btn btn-primary" style="background: #0891b2" @click="openDocStaffSettings('school')">
      ⊗ กำหนดเจ้าหน้าที่สารบัญสถานศึกษา
    </button>
  </div>

  <div v-else id="doc-top-actions" class="toolbar" style="gap: 8px; flex-wrap: wrap; margin-bottom: 10px">
    <button class="btn btn-primary" style="background: #2563eb" @click="DocumentsView.openSendForm('school')">
      ▲ ส่งหนังสือไป สพป.แพร่ เขต 2
    </button>
    <button class="btn btn-primary" style="background: #0891b2" @click="DocumentsView.openSendForm('school_to_school')">
      ▲ ส่งหนังสือไปสถานศึกษาในสังกัด
    </button>
  </div>

  <!-- ---------- แท็บ ---------- -->
  <div class="segment-row">
    <button
      v-for="t in tabs"
      :key="t.value"
      class="seg-btn"
      :class="{ active: currentType === t.value }"
      @click="setTab(t.value)"
    >
      {{ t.label }}
      <!-- ป้ายแจ้งเตือนรายแท็บ (ผู้ใช้สั่ง 8 ธ.ค. 2569) -->
      <span
        v-if="tabBadge(t.value)"
        class="tab-badge"
        :title="'มี ' + tabBadge(t.value) + ' รายการใหม่ / รอดำเนินการในแท็บนี้'"
      >{{ badgeText(tabBadge(t.value)) }}</span>
    </button>
  </div>

  <!-- ---------- ปุ่มรายแท็บ ---------- -->
  <div v-if="tabActions.length" id="tab-actions" class="toolbar" style="gap: 8px; flex-wrap: wrap; margin-bottom: 10px">
    <button
      v-for="a in tabActions"
      :key="a.label"
      class="btn btn-primary"
      :style="{ background: a.bg }"
      @click="a.run()"
    >
      {{ a.label }}
    </button>
  </div>

  <!-- ---------- แท็บย่อยของ "หนังสือรับ" (เจ้าหน้าที่ สพป.) ---------- -->
  <!-- ผู้ใช้สั่ง 3 ธ.ค. 2569: แยกหนังสือรับจากสถานศึกษา / หนังสือรับภายในเขต -->
  <div v-if="showIncomingSource" id="doc-incoming-source" class="inc-source-row">
    <button
      v-for="s in INCOMING_SOURCES"
      :key="s.key"
      type="button"
      class="inc-source-btn"
      :class="{ active: incomingSource === s.key }"
      @click="setIncomingSource(s.key)"
    >
      {{ s.label }}
      <!-- ป้ายแจ้งเตือนของแท็บย่อย (จากสถานศึกษา / ภายในเขต) -->
      <span
        v-if="tabBadge(s.key === 'school' ? 'incoming_school' : 'incoming_office')"
        class="tab-badge"
        :title="'มี ' + tabBadge(s.key === 'school' ? 'incoming_school' : 'incoming_office') + ' รายการที่ยังไม่อ่าน'"
      >{{ badgeText(tabBadge(s.key === 'school' ? 'incoming_school' : 'incoming_office')) }}</span>
    </button>
  </div>

  <!-- ---------- แท็บย่อยของ "หนังสือส่ง" (เจ้าหน้าที่ สพป.) ---------- -->
  <!-- ผู้ใช้สั่ง 4 ธ.ค. 2569: แยกหนังสือส่งไปสถานศึกษา / หนังสือส่งภายในเขต -->
  <div v-if="showOutgoingSource" id="doc-outgoing-source" class="inc-source-row">
    <button
      v-for="s in OUTGOING_SOURCES"
      :key="s.key"
      type="button"
      class="inc-source-btn"
      :class="{ active: outgoingSource === s.key }"
      @click="setOutgoingSource(s.key)"
    >
      {{ s.label }}
    </button>
  </div>

  <!-- ---------- ตัวกรอง ---------- -->
  <div class="filter-row" style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
    <input
      id="doc-q"
      v-model="q"
      type="search"
      placeholder="ค้นหาเรื่อง/เลขที่/หน่วยงาน..."
      style="min-width: 240px"
      @input="onSearch"
    />

    <select id="doc-year" v-model="year" style="min-width: 150px">
      <option value="">ทุกปี (พ.ศ.)</option>
      <option v-for="y in yearOptions" :key="y" :value="String(y)">ปี พ.ศ. {{ y }}</option>
    </select>

    <select v-if="showWorkgroupFilter" id="doc-workgroup" v-model="workgroup" style="min-width: 210px">
      <option value="">ทุกกลุ่มงาน</option>
      <option v-for="w in workgroupOptions" :key="w" :value="w">{{ w }}</option>
    </select>

    <div style="margin-left: auto">
      <button
        class="btn btn-primary"
        style="background: #059669"
        title="ดาวน์โหลดข้อมูลเป็นไฟล์ Excel ตามตัวกรอง"
        @click="exportOpen = true"
      >
        ⬇ ดาวน์โหลดข้อมูล
      </button>
    </div>
  </div>

  <!-- ---------- ตาราง ---------- -->
  <div class="card">
    <div class="card-title">
      ▭ {{ meta.label }} ({{ docs.length }} รายการ)<template v-if="unreadCount > 0"> ({{ unreadCount }} รายการใหม่)</template>
    </div>

    <!-- เลขหน้า (เหมือนหน้าคำขอไปราชการ · แสดงเลขหน้าสูงสุด 10 หน้า) -->
    <!-- หน้า 1 = รายการแรก · หน้าสุดท้าย = รายการปัจจุบัน (ผู้ใช้สั่ง 3 ธ.ค. 2569) -->
    <Pagination
      :total="docs.length"
      :per-page="PAGE_SIZE"
      :page="currentPage"
      :max-numbers="10"
      @update:page="goPage"
    />

    <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
    <div v-else-if="loadError" class="empty-state"><span class="em">⚠️</span>{{ loadError }}</div>

    <!-- ว่าง: ถ้ากรองปีอยู่ ให้บอกว่าอาจมีรายการในปีก่อน -->
    <div v-else-if="docs.length === 0" class="empty-state">
      <template v-if="year">
        <div style="font-size: 34px">▭</div>
        <div style="margin-top: 6px">ไม่มีรายการในปี พ.ศ. {{ year }} ของทะเบียนนี้</div>
        <div class="hint" style="margin-top: 4px">อาจมีรายการอยู่ในปีอื่น — เลือกปี พ.ศ. ที่ต้องการจากตัวกรองด้านบน</div>
        <button class="btn btn-outline btn-sm" style="margin-top: 10px" @click="showAllYears">📋 ดูทุกปี</button>
      </template>
      <template v-else><span class="em">▭</span>ยังไม่มีข้อมูลในทะเบียนนี้</template>
    </div>

    <div v-else class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th v-for="c in columns" :key="c.key" :class="{ num: c.key === 'days' }">{{ c.label }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in slice" :key="r.id">
            <td v-for="c in columns" :key="c.key">
              <!-- ---------- ป้ายประเภท ---------- -->
              <span
                v-if="c.cell && c.cell(r).pill"
                class="status-pill"
                :style="{
                  background: c.cell(r).background,
                  color: c.cell(r).color,
                  padding: '3px 10px',
                  borderRadius: '999px',
                  fontWeight: 700,
                  fontSize: '12.5px',
                  whiteSpace: 'nowrap',
                  minWidth: '120px',
                  display: 'inline-block',
                  textAlign: 'center',
                }"
                >{{ c.cell(r).text }}</span
              >

              <!-- ---------- สถานะหนังสือรับรอง ---------- -->
              <span
                v-else-if="c.cell && c.cell(r).cert !== undefined"
                class="cert-status"
                :class="r.cert_status === 'เสร็จแล้ว' ? 'done' : 'processing'"
                >{{ c.cell(r).cert }}</span
              >

              <!-- ---------- เรื่อง (หนังสือรับของสถานศึกษา): ป้ายระดับความสำคัญ/🔒 ลับ ก่อนชื่อเรื่อง ---------- -->
              <template v-else-if="c.kind === 'subject'">
                <template v-if="isSecretDoc(r)">
                  <span class="priority-badge secret-subject-badge" title="หนังสือลับ">🔒 ลับ</span
                  ><span class="subject-text">{{ r.title }}</span>
                </template>
                <template v-else>
                  <span
                    class="priority-badge"
                    :class="'p-' + priorityOf(r).key"
                    :style="{ background: priorityOf(r).color }"
                    >{{ priorityOf(r).label }}</span
                  ><span class="subject-text">{{ r.title }}</span>
                </template>
              </template>

              <!-- ---------- คอลัมน์ "ถึง" (ย่อเมื่อเกิน 3 รายการ · คลิกดูทั้งหมด) ---------- -->
              <template v-else-if="c.kind === 'toOrg'">
                <ToOrgCell :text="r.to_org || ''" />
              </template>

              <!-- ---------- ตัวเลขผู้รับ (คลิกดูรายชื่อ) ---------- -->
              <span
                v-else-if="c.kind === 'recipients'"
                :style="{
                  color: (recipientCounts[r.id] || 0) > 0 ? '#10b981' : '#94a3b8',
                  fontWeight: 600,
                  cursor: (recipientCounts[r.id] || 0) > 0 ? 'pointer' : 'default',
                  textDecoration: (recipientCounts[r.id] || 0) > 0 ? 'underline dotted' : 'none',
                }"
                @click="(recipientCounts[r.id] || 0) > 0 && showRecipients(r)"
                >{{ recipientCounts[r.id] || 0 }} คน</span
              >

              <!-- ---------- พิมพ์เกียรติบัตร ---------- -->
              <template v-else-if="c.kind === 'printHonor'">
                <button
                  v-if="r[c.field]"
                  class="btn btn-outline"
                  style="font-size: 12.5px; padding: 4px 10px; border-color: #7c3aed; color: #7c3aed"
                  title="พิมพ์จากไฟล์เกียรติบัตรที่บันทึกไว้"
                  @click="printHonorFile(r[c.field])"
                >
                  🖨 พิมพ์
                </button>
                <span v-else style="color: #94a3b8; font-size: 12.5px">—</span>
              </template>

              <!-- ---------- พิมพ์หนังสือรับรอง (A4) ---------- -->
              <button
                v-else-if="c.kind === 'certPrint'"
                class="btn btn-outline"
                style="font-size: 12.5px; padding: 4px 10px; border-color: #0f766e; color: #0f766e; white-space: nowrap"
                title="แสดงแบบฟอร์ม A4 เพื่อพิมพ์"
                @click="openCertA4(r)"
              >
                🖨 พิมพ์
              </button>

              <!-- ---------- ไอค่อนไฟล์ (คลิก → ดูไฟล์แนบทั้งหมด) ---------- -->
              <template v-else-if="c.kind === 'file'">
                <button
                  v-if="filesOf(r).length"
                  type="button"
                  class="btn btn-xs btn-outline file-icon-btn"
                  :title="`ดูไฟล์แนบทั้งหมด (${filesOf(r).length} ไฟล์)`"
                  @click="openFiles(r)"
                >
                  📄<span class="file-count">{{ filesOf(r).length }}</span>
                </button>
                <span v-else class="hint">-</span>
              </template>

              <!-- ---------- ข้อความธรรมดา ---------- -->
              <span
                v-else-if="c.cell"
                :style="{ color: c.cell(r).color, fontWeight: c.cell(r).bold ? 600 : '' }"
                >{{ c.cell(r).text }}</span
              >
              <!-- เวลาใต้ช่องวันที่ (ตัวเล็กกว่า/สีจางกว่า) — ผู้ใช้สั่ง 4 ธ.ค. 2569 -->
              <span v-if="c.cell && c.cell(r).sub" class="cell-sub">{{ c.cell(r).sub }}</span>
              <!-- คอลัมน์ที่ไม่มี cell() (เช่น เรื่อง · จาก) และไม่ได้ใช้ kind พิเศษ → แสดงค่าดิบของแถว -->
              <template v-if="!c.cell && !c.kind">{{ r[c.key] }}</template>
            </td>

            <!-- ---------- ปุ่มจัดการ ---------- -->
            <td>
              <div class="status-btns">
                <!-- หนังสือลับที่ยังไม่ปลดล็อก → ต้องกรอกรหัสจากผู้ส่งก่อนเปิด -->
                <button
                  v-if="r.locked"
                  class="btn btn-xs btn-outline secret-open-btn"
                  title="หนังสือลับ — กรอกรหัสเพื่อเปิด"
                  @click="openUnlock(r)"
                >
                  🔓 เปิดด้วยรหัส
                </button>
                <button v-else class="btn btn-xs btn-outline" @click="openDetail(r)">👁️</button>

                <!-- ส่งต่อหนังสือ (รายการ "หนังสือรับภายในเขต") — ผู้ใช้สั่ง 6 ธ.ค. 2569 -->
                <button
                  v-if="currentType === 'incoming' && !isSchoolUser && incomingSource === 'office'"
                  id="doc-forward-btn"
                  class="btn btn-xs btn-outline"
                  title="ส่งต่อหนังสือ (ไปรณีย์ภายในเขต)"
                  @click="openForward(r)"
                >
                  ↪ ส่งต่อ
                </button>

                <!-- หนังสือรับรอง: ทำเครื่องหมายว่าเสร็จ -->
                <button
                  v-if="currentType === 'certificate' && r.cert_status !== 'เสร็จแล้ว' && canCert(r)"
                  class="btn btn-xs btn-outline cert-done-btn"
                  style="font-size: 12.5px; padding: 4px 10px; border-color: #16a34a; color: #16a34a"
                  title="ดำเนินการเสร็จแล้ว"
                  @click="markCertDone(r)"
                >
                  ✓
                </button>

                <!-- หนังสือรับ: ลงทะเบียนรับ (หนังสือลับต้องปลดล็อกก่อน) -->
                <button
                  v-if="currentType === 'incoming' && (isAdmin || isOfficeDocStaff) && !r.locked"
                  class="btn btn-xs btn-outline"
                  @click="openIncomingRegister(r)"
                >
                  ▼ ลงทะเบียน
                </button>

                <!-- แก้ไข (หนังสือรับรองผู้ไม่มีสิทธิ์แก้) -->
                <button
                  v-if="!(currentType === 'certificate' && !canCert(r)) && canEditRows(r)"
                  class="btn btn-xs btn-outline"
                  title="แก้ไข"
                  @click="openEditForm(r)"
                >
                  ✎
                </button>

                <!-- ทะเบียนหนังสือรับ: นำออกจากทะเบียน (หนังสือไม่ถูกลบ) — เฉพาะเจ้าหน้าที่สารบัญเขต -->
                <button
                  v-if="currentType === 'incoming_reg' && (isAdmin || isOfficeDocStaff)"
                  class="btn btn-xs btn-outline danger-btn"
                  title="นำออกจากทะเบียน"
                  @click="unregister(r)"
                >
                  ✕
                </button>
                <button
                  v-else-if="!(currentType === 'certificate' && !canCert(r)) && canEditRows(r)"
                  class="btn btn-xs btn-outline danger-btn"
                  title="ลบ"
                  @click="removeDoc(r)"
                >
                  ✕
                </button>

                <!-- ซองจดหมาย (เฉพาะแท็บทะเบียนหนังสือรับ) — เฉพาะเจ้าหน้าที่สารบัญเขต (ผู้ใช้สั่ง 4 ธ.ค. 2569) -->
                <button
                  v-if="currentType === 'incoming_reg' && (isAdmin || isOfficeDocStaff)"
                  class="btn btn-xs btn-outline"
                  title="ส่งไปรษณีย์ภายในเขต"
                  @click="DocumentsView.openPostalFromRegistry(r)"
                >
                  ✉️
                </button>

                <!-- ทะเบียนหนังสือส่ง: ส่งหนังสือไปสถานศึกษา (ดึงข้อมูลจากรายการนี้อัตโนมัติ) — ผู้ใช้สั่ง 22 ธ.ค. 2569 -->
                <button
                  v-if="currentType === 'outgoing_reg' && !r.locked"
                  class="btn btn-xs btn-outline doc-send-from-reg-btn"
                  title="ส่งหนังสือไปสถานศึกษา (ดึงข้อมูลจากรายการนี้อัตโนมัติ)"
                  @click="sendFromRegistry(r)"
                >
                  ▲ ส่งหนังสือไปสถานศึกษา
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- สิ่งที่ สพป. ให้แก้ไข — โรงเรียนต้องเห็นชัดว่าต้องแก้อะไร ไม่ใช่แค่เห็นสถานะ -->
      <div
        v-for="r in returnedRows"
        :key="'rev' + r.id"
        class="hint"
        style="margin-top: 8px; color: #b45309; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 8px 10px; white-space: pre-wrap"
      >
        ↩ หนังสือ "{{ r.title }}"{{ r.reg_no || r.doc_no ? ' · ' + (r.reg_no || r.doc_no) : '' }} — สิ่งที่ให้แก้ไข: {{ r.revision_note }}
      </div>
    </div>
  </div>

  <!-- ---------- รายชื่อผู้รับหนังสือส่ง ---------- -->
  <AppModal
    v-if="recipsOpen"
    :title="'▭ รายชื่อผู้รับหนังสือส่ง — ' + (recipsOf ? recipsOf.title : '')"
    size="lg"
    footer
    @close="recipsOpen = false"
  >
    <div v-if="recipsLoading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
    <div v-else style="padding: 4px; max-height: 60vh; overflow-y: auto">
      <div style="margin-bottom: 10px; font-size: 13px; color: #64748b">
        อ่านแล้ว <b style="color: #16a34a">{{ recipsReadCount }}</b> / {{ recipsRows.length }} คน
        <!-- ผู้ใช้สั่ง 11 พ.ย. 2569: แสดงสถานศึกษาละ 1 คน (เจ้าหน้าที่สารบัญ) -->
        <div v-if="recipsHidden > 0" style="margin-top: 4px; color: #b45309">
          แสดงเฉพาะเจ้าหน้าที่สารบัญสถานศึกษา โรงเรียนละ 1 คน ·
          บุคลากรในโรงเรียนอีก {{ recipsHidden }} คนได้รับหนังสือแต่ไม่แสดงในรายการนี้
        </div>
      </div>
      <table class="tbl">
        <thead>
          <tr>
            <th style="text-align: center; width: 40px">ลำดับ</th>
            <th>ชื่อ-สกุล</th>
            <th>ตำแหน่ง</th>
            <th>สังกัด/กลุ่มงาน</th>
            <th style="text-align: center">สถานะ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(rp, i) in recipsRows" :key="i">
            <td style="text-align: center">{{ i + 1 }}</td>
            <td>
              {{ (rp.title || '') + ' ' + (rp.full_name || '-') }}
              <div v-if="rp.clerk_fallback" style="color: #b45309; font-size: 11px">
                (ยังไม่กำหนดเจ้าหน้าที่สารบัญสถานศึกษา)
              </div>
            </td>
            <td>{{ rp.position || '-' }}</td>
            <!-- รับในฐานะสารบัญสถานศึกษา → แสดงโรงเรียนที่รับ ไม่ใช่ workplace ของ user -->
            <td>{{ rp.as_school_label || rp.workplace || '-' }}</td>
            <td style="text-align: center">
              <span v-if="rp.no_user" style="color: #94a3b8">— ไม่มีบัญชีผู้ใช้</span>
              <template v-else>
                <span v-if="rp.is_read" style="color: #16a34a; font-weight: 600">● อ่านแล้ว</span>
                <span v-else style="color: #ea580c; font-weight: 600">● ยังไม่อ่าน</span>
                <br v-if="rp.read_at" />
                <span v-if="rp.read_at" style="color: #94a3b8; font-size: 11px">{{ rp.read_at }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <button class="btn btn-outline" @click="recipsOpen = false">ปิด</button>
    </template>
  </AppModal>

  <!-- ---------- dialog ที่ย้ายมาเป็น Vue ---------- -->
  <DocumentsDetailModal
    :doc="detailDoc"
    :can-return="canReturnDocs"
    @close="detailDoc = null"
    @read="onDetailRead"
    @return-doc="openReturn"
  />

  <DocumentsCertA4Modal :doc="certA4Doc" @close="certA4Doc = null" />

  <DocumentsExportModal
    v-if="exportOpen"
    :current-type="currentType"
    :current-year="year"
    :extra-query="activeSource ? ['source=' + activeSource] : []"
    @close="exportOpen = false"
  />

  <DocumentsCertStaffModal v-if="certStaffOpen" @close="certStaffOpen = false" />

  <DocumentsDocStaffSettingsModal
    v-if="docStaffOpen"
    :type="docStaffType"
    @close="docStaffOpen = false"
  />

  <DocumentsSchoolPrefixModal
    v-if="prefixOpen"
    :current-prefix="schoolDocPrefix"
    @close="prefixOpen = false"
    @saved="
      (val) => {
        schoolDocPrefix = val;
        DocumentsView._schoolDocPrefix = val;
      }
    "
  />

  <!-- ---------- ฟอร์มลงทะเบียน / แก้ไข ---------- -->
  <DocumentsFormModal
    v-if="formKind === 'simple'"
    :doc="formDoc"
    :preset-type="formPresetType"
    @close="closeForm"
    @saved="onFormSaved"
    @cert-saved="onCertSaved"
  />

  <DocumentsIncomingFormModal
    v-if="formKind === 'incoming'"
    :doc="formDoc"
    :can-return="canReturnDocs"
    @close="closeForm"
    @saved="onFormSaved"
    @open-postal="onIncomingSavedForPostal"
    @return-doc="openReturn"
  />

  <DocumentsOutgoingFormModal v-if="formKind === 'outgoing'" :doc="formDoc" @close="closeForm" @saved="onFormSaved" />

  <!--
    dialog ส่งกลับเพื่อแก้ไข ต้องอยู่ "ท้ายสุด" ของ template เสมอ
    ─────────────────────────────────────────────────────────────
    ทั้ง AppModal ใช้ .modal-backdrop ที่ position:fixed + z-index:200 ตัวเดียวกัน
    การซ้อนกันจึงไม่ได้มาจาก z-index แต่มาจาก "ลำดับใน DOM"
    → modal ที่อยู่ทีหลังใน template จะทับ modal ที่อยู่ก่อนหน้า

    ตอนนี้เปิดได้จาก 2 ที่:
      · หน้ารายละเอียดหนังสือ   (DocumentsDetailModal — อยู่ก่อนหน้า → ไม่มีปัญหา)
      · ฟอร์มลงทะเบียนรับหนังสือ  (DocumentsIncomingFormModal — อยู่ทีหลัง → ทับทั้งขนาด)
    ถ้าวางไว้ตรงนี้ ฟอร์มที่เปิดอยู่จะอยู่ข้างหลัง dialog เสมอ

    ⚠️ ถ้าจะเพิ่ม modal ใหม่ในหน้านี้ ต้องวาง "ก่อน" บล็อกนี้
  -->
  <!-- ปลดล็อกหนังสือลับ: กรอกรหัสที่ผู้ส่งกำหนด -->
  <AppModal v-if="unlockDoc" title="🔒 หนังสือลับ" footer @close="unlockDoc = null">
    <p class="hint" style="margin-bottom: 10px">
      หนังสือฉบับนี้เป็นหนังสือลับ — กรอกรหัสที่ผู้ส่งกำหนดไว้เพื่อเปิดอ่าน
    </p>
    <div class="form-group full">
      <label>รหัสเปิดหนังสือ <span class="req"> *</span></label>
      <input
        v-model="unlockCode"
        type="password"
        autocomplete="off"
        placeholder="กรอกรหัสจากผู้ส่ง"
        @keyup.enter="submitUnlock"
      />
    </div>
    <p v-if="unlockError" class="hint" style="color: #dc2626; margin-top: 6px">{{ unlockError }}</p>
    <template #footer>
      <button class="btn btn-outline" @click="unlockDoc = null">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="unlockBusy" @click="submitUnlock">
        {{ unlockBusy ? 'กำลังตรวจสอบ...' : '🔓 เปิดหนังสือ' }}
      </button>
    </template>
  </AppModal>

  <!-- ไฟล์แนบทั้งหมดของหนังสือ (คลิกไอคอนในคอลัมน์ "ไฟล์") -->
  <DocumentsFilesModal v-if="filesDoc" :doc="filesDoc" @close="filesDoc = null" />

  <!-- ⚠️ ต้องเป็น modal ตัวสุดท้ายของหน้า — modal ใหม่ให้วางไว้ "ก่อน" ตัวนี้เสมอ -->
  <!-- ส่งต่อหนังสือ (หนังสือรับภายในเขต) — ผู้ใช้สั่ง 6 ธ.ค. 2569
       (ต้องอยู่ "ก่อน" DocumentsReturnModal เพราะ dialog ส่งกลับต้องเป็นตัวสุดท้าย) -->
  <DocumentsForwardModal
    v-if="forwardDoc"
    :doc="forwardDoc"
    @close="forwardDoc = null"
    @forwarded="onForwarded"
  />

  <DocumentsReturnModal :doc="returnDoc" @close="returnDoc = null" @returned="onReturned" />

</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */

/* ปุ่มเปิดหนังสือลับ (ผู้รับยังไม่ได้กรอกรหัส) */
.secret-open-btn {
  border-color: #dc2626;
  color: #dc2626;
  font-weight: 600;
}

/*
 * แท็บย่อยของ "หนังสือรับ" (หนังสือรับจากสถานศึกษา / ภายในเขต)
 *   หน้าตาเดียวกับ .segment-row ของ theme แต่เป็นแถวรอง (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 */
.inc-source-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.inc-source-btn {
  padding: 7px 16px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #334155;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}
.inc-source-btn:hover {
  border-color: #93c5fd;
  background: #eff6ff;
}
.inc-source-btn.active {
  background: #0f766e;
  border-color: #0f766e;
  color: #fff;
}

/*
 * เวลาที่แสดงใต้ "วันที่" ในรายการหนังสือรับ/ส่ง — ผู้ใช้สั่ง 4 ธ.ค. 2569
 *   ตัวเล็กกว่าวันที่ (11px) และสีจางกว่า (#94a3b8) · ขึ้นบรรทัดใหม่ใต้เสมอ
 */
.cell-sub {
  display: block;
  margin-top: 1px;
  font-size: 11px;
  font-weight: 400;
  line-height: 1.15;
  color: #94a3b8;
  white-space: nowrap;
}
/*
 * ป้ายแจ้งเตือนบนแท็บ — ลอกหน้าตาจาก .menu-count ของการ์ดเมนูหน้าแรก
 * (แดง · ตัวอักษรขาว · ทรงแคปซูล) แต่เป็น inline ต่อจากชื่อแท็บ ไม่ลอยทับ
 * ผู้ใช้สั่ง 8 ธ.ค. 2569
 */
.tab-badge {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  margin-left: 6px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1;
  vertical-align: middle;
}

/*
 * ป้ายระดับความสำคัญหน้าเรื่อง (หนังสือรับของสถานศึกษา — ผู้ใช้สั่ง 23 ธ.ค. 2569)
 *   · ขนาดเล็กลง ~70% (8.5px) · สีตาม DOC_PRIORITY_META (inline background)
 *   · ด่วนมาก / ด่วนที่สุด กระพริบช้า ๆ ~2.4 วินาที/รอบ
 */
.priority-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  margin-right: 5px;
  border-radius: 999px;
  color: #fff;
  font-size: 8.5px;
  font-weight: 700;
  line-height: 1.55;
  white-space: nowrap;
  vertical-align: 1.5px;
}
@keyframes priorityBlinkSlow {
  0%, 100% { opacity: 1; }
  50% { opacity: .35; }
}
.priority-badge.p-very_urgent,
.priority-badge.p-most_urgent {
  animation: priorityBlinkSlow 2.4s ease-in-out infinite;
}
.subject-text {
  color: #0f172a;
}
/*
 * ป้าย 🔒 ลับ ในคอลัมน์ "เรื่อง" (หนังสือรับของสถานศึกษา — ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *   · กรอบสีแดง + ตัวหนังสือแดง + รูปกุญแจ 🔒 · กระพริบช้า ๆ ~2.4 วินาที/รอบ
 *   · แสดงแทนป้ายระดับความสำคัญเมื่อหนังสือเป็นหนังสือลับ (is_secret = 1)
 */
.priority-badge.secret-subject-badge {
  background: #fff;
  color: #b91c1c;
  border: 1.5px solid #dc2626;
  box-shadow: 0 0 0 1px rgba(220, 38, 38, 0.12);
  padding: 1px 7px;
  font-size: 9px;
  animation: priorityBlinkSlow 2.4s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .priority-badge.p-very_urgent,
  .priority-badge.p-most_urgent,
  .priority-badge.secret-subject-badge { animation: none; }
}
</style>
