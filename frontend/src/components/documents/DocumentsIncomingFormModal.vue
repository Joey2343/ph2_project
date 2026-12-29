<script setup>
/**
 * DocumentsIncomingFormModal — ฟอร์มลงทะเบียนรับหนังสือ
 *
 * ย้ายจาก DocumentsView.openForm() สาขา incoming + saveForm('incoming')
 * (ย้าย saveForm จาก DocumentsView.js ที่ถูกตัดทิ้งไปแล้วมาไว้ที่นี่ พร้อมแก้ช่องที่อ่านจาก DOM เป็น state)
 *
 * จุดที่ต่างจากของเดิม
 *   - บันทึกเสร็จแล้ว emit('saved') แทน location.reload()
 *   - ไฟล์ที่แนบส่งต่อให้หน้าหลักผ่าน event 'open-postal' (แทนที่จะเรียก openPostalForm เอง)
 *     เพราะ openPostalForm ยังเป็นโมดุลเดิม — ให้หน้าหลักเป็นคนเรียก
 */
import { ref, computed, onMounted } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import { fetchNextRegNo, fetchWorkplaceGroups, fetchSchools } from '../../lib/documents-form.js';
import { parseFiles, docFileSizeError } from '../../lib/documents.js';
import ThaiDateField from '../ui/ThaiDateField.vue';
import DocumentsStampEditor from './DocumentsStampEditor.vue';
import AppModal from '../ui/AppModal.vue';

const props = defineProps({
  /** record ที่กำลังลงทะเบียน/แก้ไข (null = สร้างใหม่) */
  doc: { type: Object, default: null },
  /**
   * ผู้ใช้มีสิทธิ์ส่งกลับหนังสือให้โรงเรียนแก้ไขหรือไม่ (admin / สารบัญเขต)
   * ต้องรับจากหน้าหลัก — ดูรายละเอียดใน DocumentsDetailModal.vue
   */
  canReturn: { type: Boolean, default: false },
});

/** 'returned' = ส่งกลับหนังสือเสร็จแล้ว · 'return-doc' = ขอส่งกลับหนังสือนี้ (ส่ง id) */
const emit = defineEmits(['close', 'saved', 'open-postal', 'return-doc']);

const d = computed(() => props.doc || {});

/** ปุ่มส่งกลับ: ต้องมีสิทธิ์ และหนังสือต้องมาจากสถานศึกษา */
const showReturn = computed(
  () => props.canReturn && !!props.doc && String(props.doc.sender_type || '') === 'school',
);

/* ---------- ค่าในฟอร์ม ---------- */
const regNo = ref('');
const docNo = ref('');
/** วันที่ออกเลขหนังสือของหน่วยงานต้นเรื่อง (ISO) — แยกจาก dateTH ซึ่งคือวันที่รับ */
const letterDate = ref('');
const dateTH = ref(UI.today());
const title = ref('');
const workgroup = ref('');
const note = ref('');

/** "เรื่อง" ที่เคยลงทะเบียนไว้ → แนะนำในช่องเรื่อง (ผู้ใช้สั่ง 4 ธ.ค. 2569) */
const subjectOptions = ref([]);

/* ---------- ตัวเลือก ---------- */
const workgroups = ref([]);
const schools = ref([]);

/* ---------- หนังสือจาก: ค้นหา + เลือก/ยกเลิก ----------
 * fromInput เป็นค่าเดียวที่ใช้ทั้งแสดงผล ตรวจ และบันทึก
 *
 * ⚠️ เคยเป็นบั๊ก: มี 2 ตัวแปร (fromOrg กับ fromInput) แต่ไม่เคยเชื่อมกัน
 *    ช่องกรอกเขียนลง fromInput ส่วนตอนตรวจ/บันทึกอ่าน fromOrg ที่ว่างตลอด
 *    → กรอกครบแล้วกดบันทึก ก็ขึ้น "กรุณาเลือกหน่วยงานต้นเรื่อง" และไม่ยิง request เลย
 *    ของเดิมอ่านจาก input ตัวเดียวกัน (document.getElementById('df-from').value)
 */
const fromInput = ref('');
const fromListOpen = ref(false);
const fromFilter = ref('');
/** ยืนยันแล้ว = ล็อกช่อง ซ่อนปุ่ม "เลือก" แสดงปุ่ม "ยกเลิก" */
const fromLocked = ref(false);

/* ---------- คำที่เคยพิมพ์ (ผู้ใช้สั่ง 8 ธ.ค. 2569) ----------
 * "หนังสือจาก" และ "ชื่อไฟล์แนบ" → แสดงคำที่เคยกรอกไว้ให้เลือก
 *   · หนังสือจาก: ต่อท้ายรายชื่อสถานศึกษา (เฉพาะคำที่ไม่มีอยู่ในรายชื่อ)
 *   · ชื่อไฟล์: datalist ใต้ช่องตั้งชื่อไฟล์
 */
const fromHistory = ref([]);
const fileNameHistory = ref([]);
/** คำที่เคยพิมพ์ในช่อง "หมายเหตุ" → เก็บไว้แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569) */
const noteHistory = ref([]);

const schoolOptions = computed(() => {
  const all = schools.value.map((s) => ({ code: s.code, name: s.name }));
  // เพิ่ม "หนังสือจากหน่วยงานอื่น" ให้กรอกเองได้
  all.push({ code: 'อื่นๆ', name: 'อื่นๆ (กรอกเอง)' });

  const f = fromFilter.value.toLowerCase().trim();
  const list = all.filter((s) => !f || (s.code + ' - ' + s.name).toLowerCase().includes(f))
    .map((s) => s.code + ' - ' + s.name);

  /*
   * คำที่เคยพิมพ์ไว้ในช่องนี้ (ไม่ได้อยู่ในรายชื่อสถานศึกษา) → แสดงต่อท้าย
   *   ผู้ใช้สั่ง 8 ธ.ค. 2569: "คีย์เวิร์ดของข้อความที่เคยพิมพ์ในช่องนี้ที่ไม่ได้อยู่ในตัวเลือกก็จะแสดงขึ้นมา"
   */
  const have = new Set(list);
  for (const h of fromHistory.value) {
    const v = String(h || '').trim();
    if (!v || have.has(v)) continue;
    if (f && !v.toLowerCase().includes(f)) continue;
    have.add(v);
    list.push(v);
  }
  return list;
});

function pickFrom(v) {
  fromInput.value = v;
  fromListOpen.value = false;
}

function onFromFocus() {
  fromFilter.value = fromInput.value;
  fromListOpen.value = true;
}

function onFromInput() {
  fromFilter.value = fromInput.value;
  fromListOpen.value = true;
}

function confirmFrom() {
  if (!fromInput.value.trim()) return;
  fromLocked.value = true;
  fromListOpen.value = false;
}

function cancelFrom() {
  fromLocked.value = false;
  fromInput.value = '';
}

/* ---------- ไฟล์แนบ ---------- */
const fileRows = ref([]);
let seq = 1;

const MAX_FILES = 7;

function addFileRow(preset = null, presetName = '') {
  if (fileRows.value.length >= MAX_FILES) {
    UI.toast('แนบไฟล์ได้สูงสุด 7 ไฟล์', 'error');
    return;
  }
  fileRows.value.push({ key: seq++, file: preset, name: presetName });
}

function removeFileRow(key) {
  fileRows.value = fileRows.value.filter((r) => r.key !== key);
}

/**
 * เลือกไฟล์แนบ → ตรวจขนาด "ต่อไฟล์" ไม่เกิน 20 MB (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   ไฟล์ใหญ่เกิน → แจ้งเตือนและไม่รับไฟล์นั้น
 */
function pickFile(e, key) {
  const f = (e.target.files && e.target.files[0]) || null;
  const err = docFileSizeError(f);
  if (err) {
    UI.toast(err, 'error');
    e.target.value = '';
    return;
  }
  const row = fileRows.value.find((x) => x.key === key);
  if (row) row.file = f;
}

/** ไฟล์เดิมที่ผู้ใช้กดลบ (ยังไม่บันทึก) — path ที่จะส่งไปกับ `remove_files` */
const removedOld = ref([]);

function removeOldFileRow(o) {
  if (!o || !o.path) return;
  if (!removedOld.value.includes(o.path)) removedOld.value.push(o.path);
  // ถ้าไฟล์ที่กำลังจะปั้มทับถูกลบไปแล้ว → ยกเลิกคำสั่งปั้มทับ (ไม่ให้เขียนทับไฟล์ที่ไม่มีในรายการ)
  if (stampReplacePath.value && stampReplacePath.value === o.path) stampReplacePath.value = '';
}

/** ไฟล์เดิมทั้งหมด (ตามลำดับ index เดิมของ file_names) */
const allOldFiles = computed(() => {
  if (!d.value.file) return [];
  try {
    const parsed = JSON.parse(d.value.file);
    return Array.isArray(parsed) ? parsed : [d.value.file];
  } catch {
    return [d.value.file];
  }
});

/** ไฟล์เดิมที่แนบไว้แล้ว (ตัดไฟล์ที่ผู้ใช้กดลบออก) */
const oldFiles = computed(() => allOldFiles.value.filter((p) => !removedOld.value.includes(p)));

/** ชื่อไฟล์ที่ตั้งไว้เดิม — JSON array เรียงตามลำดับ index ของ file */
function parseFileNames(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x || '')) : [];
  } catch {
    return [];
  }
}

/**
 * ไฟล์เดิม + ชื่อที่ตั้งไว้ (คู่กันตาม index ของ `file` เดิม)
 * ⚠️ ต้อง map ชื่อจาก "รายการเดิมทั้งหมด" ก่อน แล้วจึงตัดไฟล์ที่ถูกลบ
 *    (ถ้าตัดก่อน ชื่อจะเลื่อนไปจับไฟล์ผิดตัว — เช่นลบไฟล์ที่ 2 แล้วชื่อไฟล์ที่ 3 ไปอยู่ไฟล์ที่ 2)
 */
const oldFileRows = computed(() => {
  const names = parseFileNames(d.value.file_names);
  return allOldFiles.value
    .map((path, i) => {
      const raw = names[i] || '';
      /*
       * ชื่อเก่าที่เก็บเป็น "???????????? 1" (คอลัมน์ file_names เคยเป็น latin1)
       *   → เริ่มช่องด้วยค่าว่าง ให้ผู้ใช้ตั้งชื่อใหม่ได้ทันที และไม่บันทึก "?" ซ้ำ
       *   (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
       */
      const broken = /\?/.test(raw) && !/[A-Za-zก-๙]/.test(raw);
      return { key: 'old-' + i, path, name: broken ? '' : raw };
    })
    .filter((o) => !removedOld.value.includes(o.path));
});

/* ---------- ตัวปั้มตรา ---------- */
const stampFile = ref(null);
/** ไฟล์ที่ปั้มแล้ว (ถ้าทำให้ช่องไฟล์แรกยังไม่ได้เลือกไฟล์) */
const stampedFile = ref(null);
/**
 * path ของไฟล์ "เดิม" ที่ถูกปั้มทับ (ผู้ใช้สั่ง 11 พ.ย. 2569)
 *
 * ปั้มรับต้อง "ทับไฟล์เดิม ไม่สร้างไฟล์ใหม่" → ส่ง path นี้ไปกับบันทึก
 * ให้เซิร์ฟเวอร์เอาไฟล์ที่ปั้มแล้วใส่แทนตำแหน่งเดิม (แล้วลบไฟล์ต้นฉบับ)
 * (ไม่ใส่ = ไฟล์ใหม่ต่อท้ายเหมือนเดิม)
 */
const stampReplacePath = ref('');

/**
 * ไฟล์ต้นฉบับสำหรับปั้ม: ไฟล์ที่เพิ่งเลือก ถ้าไม่มีใช้ไฟล์เดิมของรายการ
 */
const existingFirstFile = computed(() => (oldFiles.value.length ? oldFiles.value[0] : null));

/**
 * แถวของไฟล์ที่กำลังปั้ม (เฉพาะกรณีปั้มทับ "ไฟล์ที่แนบใหม่" ที่ยังไม่บันทึก)
 *   ใช้แทนที่ไฟล์ในแถวนั้นเลย → ไม่มีไฟล์เกินมา 1 ไฟล์ (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
 */
const stampRowKey = ref(null);

function openStamp() {
  const row = fileRows.value.find((r) => r.file);
  if (row) {
    stampRowKey.value = row.key;
    stampReplacePath.value = '';
    stampFile.value = row.file;
    return;
  }
  stampRowKey.value = null;
  if (existingFirstFile.value) {
    // โหลดไฟล์เดิมจากเซิร์ฟเวอร์เพื่อปั้มต่อ (ปั้มทับไฟล์เดิม ไม่เพิ่มไฟล์ใหม่)
    stampReplacePath.value = existingFirstFile.value;
    fetch('/uploads/' + UI.encodePath(existingFirstFile.value))
      .then((r) => {
        if (!r.ok) throw new Error('โหลดไฟล์ไม่สำเร็จ');
        return r.blob();
      })
      .then((blob) => {
        const name = String(existingFirstFile.value).split('/').pop();
        const type = blob.type || (/\.png$/i.test(name) ? 'image/png' : 'application/pdf');
        stampFile.value = new File([blob], name, { type });
      })
      .catch((e) => {
        stampReplacePath.value = '';
        UI.toast(e.message || 'โหลดไฟล์ไม่สำเร็จ', 'error');
      });
    return;
  }
  UI.toast('Attach file first', 'error');
}

/**
 * ได้ไฟล์ที่ปั้มแล้ว
 *
 * ① ปั้มทับ "ไฟล์ที่แนบใหม่" (ยังไม่บันทึก) → เอาไฟล์ที่ปั้มใส่แทนในแถวเดิม
 *    ⚠️ เดิมเอาไปเก็บใน stampedFile แล้วต่อท้าย → เอกสารมี 2 ไฟล์ (เกินมา 1)
 * ② ปั้มทับ "ไฟล์เดิมของเอกสาร" → เก็บใน stampedFile (เซิร์ฟเวอร์เขียนทับไฟล์เดิมให้)
 * ③ ยังไม่มีไฟล์เลย → ใส่ช่องแรก
 */
function onStamped(f) {
  stampFile.value = null;
  if (stampRowKey.value != null) {
    const row = fileRows.value.find((r) => r.key === stampRowKey.value);
    stampRowKey.value = null;
    if (row) {
      row.file = f;
      UI.toast('ปั้มรับทับไฟล์เดิมแล้ว: ' + f.name);
      return;
    }
  }
  const first = fileRows.value[0];
  if (first && !first.file) {
    first.file = f;
    UI.toast('ปั้มรับเรียบร้อย: ' + f.name + ' — กดบันทึกเพื่อบันทึกทับไฟล์เดิม');
  } else {
    stampedFile.value = f;
    UI.toast('ปั้มรับเรียบร้อย: ' + f.name);
  }
}

/**
 * ไฟล์ที่จะส่งจริง + ชื่อที่ตั้งไว้ (เรียงคู่กัน 1:1)
 *
 * ถ้ามีไฟล์ที่ปั้มแล้วแต่ยังไม่ได้ใส่ช่อง ให้ใส่ช่องว่างแรก
 * คืนเป็นคู่เพื่อกันชื่อกับไฟล์หลุดจากกัน (ต้องเรียงตรงกับลำดับที่ backend เก็บ)
 */
function collectEntries() {
  const out = [];
  let stampedPlaced = false;
  for (const r of fileRows.value) {
    if (stampedFile.value && !stampedPlaced && !r.file) {
      out.push({ file: stampedFile.value, name: '' });
      stampedPlaced = true;
      continue;
    }
    if (r.file) out.push({ file: r.file, name: String(r.name || '').trim() });
  }
  if (stampedFile.value && !stampedPlaced) out.push({ file: stampedFile.value, name: '' });
  return out;
}

/** ไฟล์ที่จะส่งจริง */
function collectFiles() {
  return collectEntries().map((e) => e.file);
}

/** ตั้งชื่อไฟล์ให้มีนามสกุลเหมือนต้นฉบับ (ชื่อที่ผู้ใช้ตั้งอาจไม่มีนามสกุล) */
function displayName(given, path) {
  const base = String(path || '').split('/').pop() || 'file';
  const ext = (base.match(/\.[A-Za-z0-9]+$/) || [''])[0];
  const name = String(given || '').trim();
  if (!name) return base;
  return /\.[A-Za-z0-9]+$/.test(name) ? name : name + ext;
}

/**
 * ดึงไฟล์แนบของหนังสือจากเซิร์ฟเวอร์กลับมาเป็น File object + ชื่อที่ผู้ใช้ตั้งไว้
 * (หน้าต่าง "ส่งไปรษณีย์ภายในเขต" รับได้ทั้ง File และ { file, givenName } — จึงต้องดาวน์โหลดมาก่อน)
 * ไฟล์ที่โหลดไม่ได้จะถูกข้าม ไม่ทำให้การบันทึก/ส่งต่อพัง
 */
async function loadAttachmentEntries(paths, names) {
  const out = [];
  const list = Array.isArray(paths) ? paths : [];
  for (let i = 0; i < list.length; i += 1) {
    const p = String(list[i] || '').trim();
    if (!p) continue;
    try {
      const res = await fetch('/uploads/' + UI.encodePath(p));
      if (!res.ok) continue;
      const blob = await res.blob();
      out.push({
        file: new File([blob], displayName(names[i], p), { type: blob.type || 'application/octet-stream' }),
        givenName: String(names[i] || '').trim(),
      });
    } catch (e) {
      /* ข้ามไฟล์ที่โหลดไม่ได้ */
    }
  }
  return out;
}

/* ---------- โหลดข้อมูล ---------- */
const saving = ref(false);

onMounted(async () => {
  // ค่าจาก record (ตอนแก้ไข)
  fromInput.value = d.value.from_org || '';
  docNo.value = d.value.doc_no || '';
  letterDate.value = d.value.letter_date || '';
  dateTH.value = d.value.date || UI.today();
  title.value = d.value.title || '';
  workgroup.value = d.value.workgroup || '';
  note.value = d.value.note || '';
  regNo.value = d.value.reg_no || '';

  // เลขหนังสือรับถัดไป — เฉพาะตอนสร้างใหม่ (กันรันทับเลขเดิมตอนแก้ไข/ลงทะเบียนซ้ำ)
  if (!regNo.value) regNo.value = await fetchNextRegNo();

  workgroups.value = await fetchWorkplaceGroups();
  schools.value = await fetchSchools();

  /*
   * "เรื่อง" ที่เคยพิมพ์ไว้ → แนะนำในช่องเรื่อง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
   *   ใช้ scope=all เพราะหนังสือที่นำมาลงทะเบียนรับส่วนใหญ่เป็นของโรงเรียน
   *   (scope=office จะตัดหนังสือที่โรงเรียนสร้างออก)
   */
  try {
    const s = await api.get('/doc-subjects?kind=documents&scope=all');
    subjectOptions.value = s.subjects || [];
  } catch {
    /* โหลดไม่ได้ = ไม่มีรายการแนะนำ */
  }

  // คำที่เคยพิมพ์ในช่อง "หนังสือจาก" และ "ชื่อไฟล์แนบ" (ผู้ใช้สั่ง 8 ธ.ค. 2569)
  try {
    const fh = await api.get('/doc-suggest?kind=from');
    fromHistory.value = fh.items || [];
  } catch {
    fromHistory.value = [];
  }
  try {
    const fn = await api.get('/doc-suggest?kind=filename');
    fileNameHistory.value = fn.items || [];
  } catch {
    fileNameHistory.value = [];
  }
  try {
    const nt = await api.get('/doc-suggest?kind=note');
    noteHistory.value = nt.items || [];
  } catch {
    noteHistory.value = [];
  }

  addFileRow();
});

/* ---------- บันทึก ---------- */
async function save() {
  if (saving.value) return;

  if (!fromInput.value.trim()) {
    UI.toast('กรุณาเลือกหน่วยงานต้นเรื่อง', 'error');
    return;
  }
  if (!title.value.trim()) {
    UI.toast('กรุณากรอกเรื่อง', 'error');
    return;
  }
  if (!dateTH.value) {
    UI.toast('กรุณาระบุวันที่', 'error');
    return;
  }

  saving.value = true;
  const editId = d.value.id || null;

  try {
    const fd = new FormData();

    /*
     * ตอนลงทะเบียนจากรายการเดิม (edit) ไม่ส่ง doc_type ทับ
     * → คงประเภทเดิมของหนังสือ (เช่น หนังสือส่งของสถานศึกษา ต้องยังเป็น outgoing ให้โรงเรียนเห็น)
     */
    if (!editId) fd.append('doc_type', 'incoming');

    /*
     * ไม่เขียน to_org ทับตอน edit
     * → คงค่าปลายทางเดิมของหนังสือ
     */
    if (!editId) fd.append('to_org', Auth.user.full_name + ' ' + Auth.user.workplace);

    fd.append('from_org', fromInput.value.trim());
    fd.append('title', title.value.trim());
    fd.append('date', dateTH.value);
    fd.append('doc_no', docNo.value.trim());
    fd.append('letter_date', letterDate.value);
    fd.append('reg_no', regNo.value.trim());
    fd.append('workgroup', workgroup.value);
    // ลงทะเบียนรับหนังสือ = ตั้งสถานะลงทะเบียนแล้ว (แสดงในแท็บทะเบียนหนังสือรับ)
    fd.append('is_registered', '1');
    fd.append('note', note.value.trim());

    const entries = collectEntries();
    const files = entries.map((e) => e.file);
    for (const f of files) fd.append('files', f);

    /*
     * ชื่อไฟล์ที่ตั้งเอง (ไม่บังคับ) — เก็บเป็น JSON array เรียงตามลำดับไฟล์
     *
     * ตอนแก้ไข (is_registered=1) backend เก็บไฟล์เดิมไว้ก่อน แล้วต่อท้ายด้วยไฟล์ใหม่
     * ช่องตั้งชื่อก็ต้องเรียงเดียวกัน ไม่งั้นชื่อจะไปตรงกับไฟล์ผิดตัว
     */
    const oldNames = editId ? oldFileRows.value.map((o) => String(o.name || '').trim()) : [];
    fd.append('file_names', JSON.stringify(oldNames.concat(entries.map((e) => e.name))));

    /*
     * ปั้มรับทับไฟล์เดิม (ผู้ใช้สั่ง 11 พ.ย. 2569)
     *   บอกเซิร์ฟเวอร์ว่าไฟล์ที่อัปโหลดครั้งนี้ "แทนที่" ไฟล์เดิม path ไหน
     *   → ไฟล์แนบไม่เพิ่มขึ้นเป็น 2 ฉบับ และลบไฟล์ต้นฉบับออกจากดิสก์ให้
     */
    if (stampReplacePath.value) fd.append('stamp_replace', stampReplacePath.value);

    /*
     * ลบไฟล์เดิมที่ผู้ใช้กด ✕ ในหน้าต่างนี้ (ผู้ใช้สั่ง 9 ธ.ค. 2569)
     *   ส่ง path ที่ต้องลบ → เซิร์ฟเวอร์ตัดออกจาก documents.file และลบไฟล์จริงหลังบันทึกสำเร็จ
     *   `file_names` ที่ส่งไปข้างบนมีเฉพาะไฟล์ที่เหลือ → index ตรงกันเสมอ
     */
    if (removedOld.value.length) fd.append('remove_files', JSON.stringify(removedOld.value));

    const res = editId ? await api.putForm('/documents/' + editId, fd) : await api.postForm('/documents', fd);
    UI.toast('บันทึกเรียบร้อย');

    /*
     * ลงทะเบียนรับหนังสือ → เปิดหน้าส่งไปรษณีย์ภายในเขตต่อทันที
     * แนบ "ไฟล์แนบทั้งหมดของหนังสือ" (ไฟล์เดิม + ที่ปั้ม/แนบใหม่) ไม่ใช่แค่ไฟล์ที่เพิ่งอัปโหลด
     * → ดาวน์โหลดกลับมาเป็น File object ก่อน เพราะหน้าส่งไปรษณีย์รับได้เฉพาะ File
     */
    const savedPaths = Array.isArray(res && res.files) ? res.files : [];
    const savedNames = parseFileNames(res && res.file_names);
    // เก็บทั้ง File + ชื่อที่ผู้ใช้ตั้งไว้ (ส่งเข้า openPostalForm เพื่อเติมช่อง "ตั้งชื่อไฟล์" ของเดิม)
    const allEntries = await loadAttachmentEntries(savedPaths, savedNames);
    emit('open-postal', {
      files: allEntries.length
        ? allEntries
        : entries.map((e) => ({ file: e.file, givenName: String(e.name || '').trim() })),
      /*
       * ส่งเลขที่หนังสือ/เลขหนังสือรับของต้นฉบับไปด้วย (ผู้ใช้แจ้ง 3 ธ.ค. 2569)
       *   → ใบส่งต่อที่สร้างจากหน้าส่งไปรษณีย์จะแสดงเลขรับเดียวกันในรายการของกลุ่ม
       *     (เดิมใบส่งต่อไม่มีเลขรับ กลุ่มจึงเห็น "-" ทั้งที่ต้นฉบับลงทะเบียนแล้ว)
       */
      prefill: {
        title: title.value,
        message: note.value,
        date: dateTH.value,
        doc_no: docNo.value,
        reg_no: regNo.value,
      },
    });
  } catch (e) {
    UI.toast(e.message || 'เกิดข้อผิดพลาด', 'error');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal title="▼ ลงทะเบียนรับหนังสือ" size="lg" footer @close="emit('close')">
    <div class="form-grid">
      <div class="form-group full">
        <label>เลขหนังสือรับ</label>
        <!-- ผู้ใช้สั่ง 26 พ.ย. 2569: พิมพ์เลขเองได้ (เดิมล็อกอ่านอย่างเดียว) -->
        <input
          id="if-reg-no"
          v-model="regNo"
          placeholder="เลขหนังสือรับ (ระบบเติมเลขถัดไปให้ — แก้ไขได้)"
          title="แก้ไขเลขหนังสือรับได้เอง — ครั้งถัดไประบบจะรันต่อจากเลขที่บันทึกไว้"
        />
        <div class="hint" style="margin-top: 6px; font-size: 12.5px; color: #64748b">
          ระบบเติมเลขถัดไปให้ — แก้ไขเองได้ และครั้งถัดไประบบจะรันต่อจากเลขที่บันทึกไว้
        </div>
      </div>

      <!-- ---------- หนังสือจาก ---------- -->
      <div class="form-group full">
        <label>หนังสือจาก<span class="req"> *</span></label>
        <div style="display: flex; gap: 8px; align-items: center; width: 100%">
          <div style="flex: 1; position: relative">
            <input
              v-model="fromInput"
              type="text"
              placeholder="พิมพ์ค้นหาชื่อสถานศึกษา..."
              autocomplete="off"
              :disabled="fromLocked"
              style="width: 100%; padding: 8px; box-sizing: border-box"
              @focus="onFromFocus"
              @input="onFromInput"
              @blur="fromListOpen = false"
            />
            <div
              v-if="fromListOpen"
              style="position: absolute; top: 100%; left: 0; right: 0; max-height: 200px; overflow-y: auto; background: #fff; border: 1px solid #ccc; border-radius: 4px; z-index: 1000"
            >
              <div
                v-for="(s, i) in schoolOptions"
                :key="i"
                style="padding: 8px; cursor: pointer; border-bottom: 1px solid #eee"
                @mousedown.prevent="pickFrom(s)"
                @mouseover="$event.target.style.background = '#f0f0f0'"
                @mouseout="$event.target.style.background = ''"
              >
                {{ s }}
              </div>
            </div>
          </div>

          <button
            v-if="!fromLocked"
            class="btn btn-primary"
            style="padding: 8px 16px; white-space: nowrap"
            @click="confirmFrom"
          >
            ✓ เลือก
          </button>
          <button
            v-else
            class="btn btn-outline"
            style="padding: 8px 16px; white-space: nowrap"
            @click="cancelFrom"
          >
            ✕ ยกเลิก
          </button>
        </div>
      </div>

      <div class="form-group full">
        <label>เลขที่หนังสือ</label>
        <input v-model="docNo" placeholder="เช่น ที่ ศธ 04114/001" />
      </div>

      <div class="form-group">
        <label>ลงวันที่</label>
        <ThaiDateField id="df-letter-date" v-model="letterDate" />
      </div>

      <div class="form-group">
        <label>วันที่รับ<span class="req"> *</span></label>
        <ThaiDateField id="df-date" v-model="dateTH" />
      </div>

      <div class="form-group full">
        <label>เรื่อง<span class="req"> *</span></label>
        <input
          id="if-title"
          v-model="title"
          list="if-subject-list"
          autocomplete="off"
          placeholder="เช่น ขอความอนุเคราะห์ข้อมูลบุคลากร"
        />
        <!-- เรื่องที่เคยพิมพ์ไว้ → พิมพ์บางส่วนแล้วเลือกได้ (ผู้ใช้สั่ง 4 ธ.ค. 2569) -->
        <datalist id="if-subject-list">
          <option v-for="s in subjectOptions" :key="s" :value="s"></option>
        </datalist>
      </div>

      <!-- ชื่อไฟล์แนบที่เคยตั้งไว้ → แนะนำในช่อง "ตั้งชื่อไฟล์" (ผู้ใช้สั่ง 8 ธ.ค. 2569) -->
      <datalist id="if-filename-list">
        <option v-for="n in fileNameHistory" :key="n" :value="n"></option>
      </datalist>
      <datalist id="if-note-list">
        <option v-for="v in noteHistory" :key="v" :value="v"></option>
      </datalist>

      <div class="form-group full">
        <label>กลุ่มปฏิบัติ</label>
        <select v-model="workgroup" style="width: 100%; padding: 8px; font-size: 14px">
          <option value="">-- เลือกกลุ่มปฏิบัติ --</option>
          <option v-for="g in workgroups" :key="g" :value="g">{{ g }}</option>
        </select>
      </div>

      <!-- ---------- แนบไฟล์ + ลงเลขหนังสือรับ ---------- -->
      <div class="form-group full">
        <label>แนบไฟล์</label>
        <div class="hint" style="margin-bottom: 4px">แต่ละไฟล์ต้องไม่เกิน 20 MB (สูงสุด 7 ไฟล์) — ตั้งชื่อไฟล์เองได้ (ถ้าเว้นว่างจะใช้ชื่อไฟล์จริง)</div>
        <div style="display: flex; flex-direction: column; gap: 4px">
          <!-- ไฟล์เดิม + ช่องตั้งชื่อ -->
          <div
            v-for="o in oldFileRows"
            :key="o.key"
            style="display: flex; align-items: center; gap: 6px; padding: 4px 0 4px 8px; background: #f0f9ff; border-radius: 4px; flex-wrap: wrap"
          >
            <a
              :href="'/uploads/' + UI.encodePath(o.path)"
              target="_blank"
              rel="noopener"
              style="color: #2563eb; text-decoration: underline; font-size: 13px"
              >{{ /\.(jpg|jpeg|png|gif|bmp|webp)$/i.test(o.path) ? '🖼️' : '📎' }}
              {{ o.name || String(o.path).split('/').pop() }}</a
            >
            <input
              v-model="o.name"
              type="text"
              list="if-filename-list"
              autocomplete="off"
              placeholder="ตั้งชื่อไฟล์ (ไม่บังคับ)"
              style="flex: 1; min-width: 160px; font-size: 12px; padding: 4px 8px"
            />
            <!-- ลบไฟล์เดิมออกจากเอกสาร (มีผลเมื่อกด "▽ บันทึก") — ผู้ใช้สั่ง 9 ธ.ค. 2569 -->
            <button
              type="button"
              class="btn btn-outline"
              style="padding: 4px 8px; font-size: 14px; cursor: pointer; color: #ef4444; border-color: #ef4444"
              title="ลบไฟล์นี้ออกจากเอกสาร (มีผลเมื่อกดบันทึก)"
              @click="removeOldFileRow(o)"
            >
              ✕
            </button>
          </div>

          <!-- ช่องไฟล์ใหม่ + ช่องตั้งชื่อ -->
          <div
            v-for="r in fileRows"
            :key="r.key"
            style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap"
          >
            <input
              type="file"
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
              style="flex: 1; min-width: 180px"
              @change="pickFile($event, r.key)"
            />
            <input
              v-model="r.name"
              type="text"
              list="if-filename-list"
              autocomplete="off"
              placeholder="ตั้งชื่อไฟล์ (ไม่บังคับ)"
              style="flex: 1; min-width: 160px; font-size: 12px; padding: 4px 8px"
            />
            <!-- ปุ่มลงเลขหนังสือรับ = อยู่ที่แถวไฟล์แรกเสมอ
                 ⚠️ เคยเป็นบั๊ก: ปุ่มนี้เขียนเป็น v-else-if ต่อจาก v-if="fileRows.length > 1"
                 คือเงื่อนไขเดียวกัน → พอมีไฟล์ 2 ช่องขึ้นไป ปุ่มนี้จะไม่มีวันโชว์
                 เพราะทุกแถวโดน v-if ของปุ่ม ✕ ครอบไว้แล้ว
                 ของเดิม (legacy) ปุ่มนี้เป็นพี่น้องของ input ไฟล์แรก ไม่มีเงื่อนไขซ่อน -->
            <button
              v-if="r.key === fileRows[0].key"
              type="button"
              class="btn btn-primary"
              style="padding: 4px 12px; font-size: 13px; white-space: nowrap"
              title="ลงเลขหนังสือรับลงในไฟล์แนบ"
              @click="openStamp"
            >
              ✎ ลงเลขหนังสือรับ
            </button>
            <!-- ปุ่มลบแถว — โชว์เมื่อมีมากกว่า 1 แถว -->
            <button
              v-if="fileRows.length > 1"
              type="button"
              class="btn btn-outline"
              style="padding: 4px 8px; font-size: 14px; cursor: pointer; color: #ef4444; border-color: #ef4444"
              @click="removeFileRow(r.key)"
            >
              ✕
            </button>
          </div>

          <button
            type="button"
            style="align-self: flex-start; background: #2563eb; color: #fff; border: none; border-radius: 4px; cursor: pointer; padding: 4px 10px; font-size: 16px; font-weight: bold; line-height: 1"
            title="เพิ่มไฟล์"
            @click="addFileRow()"
          >
            +
          </button>

          <span v-if="stampedFile" class="hint" style="font-size: 12px">
            ✓ ไฟล์ที่ปั้มแล้วจะถูกส่งพร้อมรายการนี้ ({{ stampedFile.name }})
          </span>
        </div>
      </div>

      <div class="form-group full">
        <label>หมายเหตุ</label>
        <input v-model="note" list="if-note-list" autocomplete="off" />
      </div>
    </div>

    <template #footer>
      <div style="display: flex; gap: 8px">
        <!-- ส่งกลับเพื่อแก้ไข — เฉพาะหนังสือที่ส่งมาจากสถานศึกษา -->
        <button
          v-if="showReturn"
          class="btn btn-sendback"
          title="ส่งหนังสือฉบับนี้กลับไปให้โรงเรียนแก้ไข (ยังไม่บันทึกฟอร์มนี้)"
          @click="emit('return-doc', d.id)"
        >
          ↩ ส่งกลับเพื่อแก้ไข
        </button>
        <button class="btn btn-outline" @click="emit('close')">ยกเลิก</button>
        <button class="btn btn-primary" :disabled="saving" @click="save">
          {{ saving ? 'กำลังบันทึก...' : '▽ บันทึก' }}
        </button>
      </div>
    </template>

    <!-- ---------- ตัวปั้มตรา ---------- -->
    <!-- default-text = "เลขหนังสือรับ" → เครื่องมือ Text ใช้เลขนี้ได้ทันที (ผู้ใช้สั่ง 4 ธ.ค. 2569) -->
    <DocumentsStampEditor
      v-if="stampFile"
      :file="stampFile"
      :default-text="regNo"
      @stamped="onStamped"
      @close="stampFile = null"
    />
  </AppModal>
</template>

<style scoped>
/* form-grid / form-group / req / hint มาจาก styles/theme.css */
</style>
