<script setup>
/**
 * DocumentsOutgoingFormModal — ฟอร์มลงทะเบียนเลขหนังสือส่ง
 *
 * ย้ายจาก DocumentsView.openForm() สาขา outgoing (บรรทัด 801-928)
 *
 * เลขที่หนังสือต่างกันตามฝั่งผู้ส่ง:
 *   สพป.      ที่ ศธ 04110/[ว]N      (มีช่องติ๊ก "ว" สำหรับหนังสือที่มีหมายเลขวง/ฉบับ)
 *   สถานศึกษา ที่ ศธ 04110.N/N      (N = เลขที่กำหนดไว้ในระบบ)
 *
 * เปลี่ยนวันที่แล้วเลขรันจะเปลี่ยนตามปีของวันนั้น (เฉพาะตอนสร้างใหม่และผู้ใช้สำนักงาน)
 */
import { ref, computed, watch, onMounted } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import { fetchNextDocNo, fetchWorkplaceGroups, fetchOfficeStaff, parseOutgoingDocNo } from '../../lib/documents-form.js';
import { docFileSizeError, parseFiles } from '../../lib/documents.js';
import ThaiDateField from '../ui/ThaiDateField.vue';
import AppModal from '../ui/AppModal.vue';

const props = defineProps({
  /** record ที่กำลังแก้ไข (null = สร้างใหม่) */
  doc: { type: Object, default: null },
});

const emit = defineEmits(['close', 'saved']);

const d = computed(() => props.doc || {});
const u = computed(() => Auth.user || {});
const isSchoolUser = computed(() => u.value.user_group === 'school');

const modalTitle = computed(() =>
  d.value.id
    ? '✎ แก้ไขหนังสือราชการ'
    : isSchoolUser.value
      ? '▭ ลงทะเบียนเลขหนังสือส่งของสถานศึกษา'
      : '▭ ลงทะเบียนเลขหนังสือส่ง',
);

/* ---------- ค่าในฟอร์ม ---------- */
const noMain = ref('1'); // เลขรันหลัก
const noWor = ref(false); // ช่องติ๊ก "ว" (ฝั่ง สพป.)
const noSchool = ref('1'); // เลขรันของสถานศึกษา
const dateTH = ref(UI.today());
const fromOrg = ref('');
const toOrg = ref('');
const title = ref('');
const workgroup = ref('');
const assignee = ref('');
const note = ref('');

/** "เรื่อง" ที่เคยพิมพ์ไว้ → แนะนำในช่องเรื่อง (ผู้ใช้สั่ง 4 ธ.ค. 2569) */
const subjectOptions = ref([]);
/** คำที่เคยพิมพ์ในช่อง "ถึง" / "หมายเหตุ" → เก็บไว้แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569) */
const toHistory = ref([]);
const noteHistory = ref([]);

/** เลขที่หนังสือสถานศึกษาที่กำหนดไว้ในระบบ (readonly) */
const schoolPrefix = ref('');
const schoolPrefixLocked = computed(() => !!schoolPrefix.value);

/* ---------- ตัวเลือก ---------- */
const workgroups = ref([]);
const staffList = ref([]);

/* ---------- ไฟล์แนบ ---------- */
const fileRows = ref([]);
/** ไฟล์เดิมของหนังสือ (ตอนแก้ไข) พร้อมชื่อที่ผู้ใช้ตั้งไว้ — ผู้ใช้สั่ง 29 ธ.ค. 2569 */
const oldFileRows = ref([]);
/** path ของไฟล์เดิมที่ผู้ใช้กดลบ (ส่ง remove_files ตอนบันทึก) */
const removedOld = ref([]);
/** ชื่อไฟล์ที่เคยตั้งไว้ → แนะนำในช่อง "ตั้งชื่อไฟล์" */
const fileNameHistory = ref([]);
let seq = 1;

const MAX_FILES = 7;

/** ไฟล์เดิมที่ยังไม่ถูกลบ (คงลำดับเดิมไว้ → index ตรงกับ file_names) */
const keptOldFiles = computed(() =>
  oldFileRows.value.filter((o) => !removedOld.value.includes(o.path)),
);

/** อ่านชื่อไฟล์ที่ตั้งไว้เดิม (JSON array) */
function parseNames(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x || '')) : [];
  } catch {
    return [];
  }
}

function addFileRow(silent) {
  if (keptOldFiles.value.length + fileRows.value.length >= MAX_FILES) {
    if (!silent) UI.toast('แนบไฟล์ได้สูงสุด 7 ไฟล์', 'error');
    return false;
  }
  fileRows.value.push({ key: seq++, file: null, name: '', nameAuto: true });
  return true;
}

function removeFileRow(key) {
  fileRows.value = fileRows.value.filter((r) => r.key !== key);
}

/** กด ✕ ที่ไฟล์เดิม → ตัดออกจากรายการ (ลบจริงบนเซิร์ฟเวอร์เมื่อกดบันทึก) */
function removeOldFileRow(o) {
  if (!o || !o.path) return;
  if (!removedOld.value.includes(o.path)) removedOld.value.push(o.path);
}

/**
 * เลือกไฟล์แนบ → ตรวจขนาด "ต่อไฟล์" ไม่เกิน 20 MB (ผู้ใช้สั่ง 3 ธ.ค. 2569)
 *   ไฟล์ใหญ่เกิน → แจ้งเตือนและไม่รับไฟล์นั้น (กันการอัปโหลดที่ต้องรอแล้วล้มทีหลัง)
 *   + อ่านชื่อไฟล์จริง (รองรับภาษาไทย) มาเติมช่อง "ตั้งชื่อไฟล์" อัตโนมัติถ้ายังว่าง/ยังไม่แก้เอง
 *     (ผู้ใช้สั่ง 29 ธ.ค. 2569)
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
  if (!row) return;
  row.file = f;
  if (f && (!String(row.name || '').trim() || row.nameAuto)) {
    row.name = String(f.name || '').trim();
    row.nameAuto = true;
  }
}

/* ---------- โหลด ---------- */
const saving = ref(false);

onMounted(async () => {
  // ค่าจาก record
  toOrg.value = d.value.to_org || '';
  title.value = d.value.title || '';
  workgroup.value = d.value.workgroup || '';
  assignee.value = d.value.assignee ? String(d.value.assignee) : '';
  note.value = d.value.note || '';
  dateTH.value = d.value.date || UI.today();

  // ฝั่งสถานศึกษา: "จาก" ตามโรงเรียนของผู้ใช้
  fromOrg.value = isSchoolUser.value
    ? (u.value.current_school || u.value.workplace || '')
    : 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2';

  /*
   * เลขที่หนังสือ:
   *   · แก้ไขรายการ (มี id) → ใช้เลขเดิมในรายการ ไม่รันเลขใหม่ (ผู้ใช้สั่ง 23 ธ.ค. 2569)
   *   · สร้างใหม่ → ดึงเลขรันถัดไปจาก /next-doc-no
   */
  const isEdit = !!d.value.id;
  if (isEdit) {
    const parsedNo = parseOutgoingDocNo(d.value.doc_no);
    if (parsedNo) {
      noMain.value = parsedNo.noMain;
      noSchool.value = parsedNo.noSchool || '1';
      noWor.value = parsedNo.noWor;
    }
  } else {
    const next = await fetchNextDocNo('outgoing');
    noMain.value = next || '1';
    noSchool.value = next || '1';
  }

  if (!isSchoolUser.value) {
    workgroups.value = await fetchWorkplaceGroups();
    staffList.value = await fetchOfficeStaff();
  }

  // เลขที่หนังสือสถานศึกษา (ถ้าผู้ใช้เป็นเจ้าหน้าที่สถานศึกษา)
  if (isSchoolUser.value) {
    try {
      const px = await api.get('/document-staff/school-prefix');
      schoolPrefix.value = px.doc_prefix || '';
    } catch {
      schoolPrefix.value = '';
    }
    /*
     * ถ้าสารบัญสถานศึกษาตั้งเลขหนังสือไว้แล้ว (เช่น 0001) ให้ใช้ค่านั้นเป็นเลขหลักของหนังสือ
     *
     * เดิมโหลดแค่เลขรันจาก /next-doc-no ซึ่งเป็นจำนวนเต็มธรรมดา → 0001 กลายเป็น 1
     * แถวช่องนี้ถูกล็อกอ่านอย่างเดียว (schoolPrefixLocked) ผู้ใช้จึงแก้เองไม่ได้ด้วย
     * เทียบกับระบบเดิม: value: savedPrefix || nextNo
     */
    // แก้ไขรายการ → คงเลขเดิมที่แยกมาจาก doc_no (ไม่ทับด้วยเลขหลักที่ตั้งไว้)
    if (!isEdit && schoolPrefix.value) noMain.value = schoolPrefix.value;
  }

  // "เรื่อง" ที่เคยพิมพ์ไว้ → แนะนำในช่องเรื่อง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
  try {
    const s = await api.get('/doc-subjects?kind=documents&scope=' + (isSchoolUser.value ? 'school' : 'office'));
    subjectOptions.value = s.subjects || [];
  } catch {
    /* โหลดไม่ได้ = ไม่มีรายการแนะนำ */
  }
  // คำที่เคยพิมพ์ในช่อง "ถึง" / "หมายเหตุ" (ผู้ใช้สั่ง 15 ธ.ค. 2569)
  try { toHistory.value = (await api.get('/doc-suggest?kind=to')).items || []; } catch { toHistory.value = []; }
  try { noteHistory.value = (await api.get('/doc-suggest?kind=note')).items || []; } catch { noteHistory.value = []; }
  // ชื่อไฟล์แนบที่เคยตั้งไว้ → แนะนำในช่อง "ตั้งชื่อไฟล์" (ผู้ใช้สั่ง 29 ธ.ค. 2569)
  try { fileNameHistory.value = (await api.get('/doc-suggest?kind=filename')).items || []; } catch { fileNameHistory.value = []; }

  /*
   * แก้ไขรายการ → ดึงไฟล์แนบเดิม + ชื่อไฟล์ที่ตั้งไว้ของหนังสือนี้มาให้จัดการ
   *   (ดู/แก้ชื่อ/ลบไฟล์เดิม + เพิ่มไฟล์ใหม่) — ผู้ใช้สั่ง 29 ธ.ค. 2569
   *   ชื่อเก่าที่เป็น "????" (ข้อมูล latin1 เดิม) → เริ่มช่องว่างให้ตั้งชื่อใหม่ ไม่บันทึก "?" ซ้ำ
   */
  if (isEdit) {
    const paths = parseFiles(d.value.file);
    const names = parseNames(d.value.file_names);
    oldFileRows.value = paths.map((p, i) => {
      const raw = String(names[i] || '').trim();
      const broken = /\?/.test(raw) && !/[A-Za-zก-๙]/.test(raw);
      return {
        key: 'old-' + i,
        path: p,
        name: broken ? '' : raw,
        fallbackName: String(p || '').split('/').pop() || '',
      };
    });
  }

  addFileRow(true);
});

/**
 * เปลี่ยนวันที่ → ดึงเลขรันใหม่ตามปีของวันที่
 * (เฉพาะสร้างใหม่และผู้ใช้สำนักงาน เพราะสถานศึกษาใช้เลขที่ตั้งไว้แทน)
 */
watch(dateTH, async (iso) => {
  if (d.value.id || isSchoolUser.value) return;
  if (!iso) return;
  const next = await fetchNextDocNo('outgoing', iso);
  if (next) noMain.value = next;
});

/* ---------- เลขที่หนังสือเต็ม ---------- */
const fullDocNo = computed(() =>
  isSchoolUser.value
    ? 'ที่ ศธ 04110.' + (noMain.value.trim() || '1') + '/' + (noSchool.value.trim() || '1')
    : 'ที่ ศธ 04110/' + (noWor.value ? 'ว' : '') + (noMain.value.trim() || '1'),
);

/* ---------- บันทึก ---------- */
async function save() {
  if (saving.value) return;

  if (!title.value.trim()) {
    UI.toast('กรุณากรอกเรื่อง', 'error');
    return;
  }
  if (!dateTH.value) {
    UI.toast('กรุณาระบุวันที่', 'error');
    return;
  }

  saving.value = true;
  try {
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('sender_type', 'registered');
    fd.append('doc_no', fullDocNo.value);
    fd.append('date', dateTH.value);
    fd.append('title', title.value.trim());
    fd.append('from_org', fromOrg.value.trim());
    fd.append('to_org', toOrg.value.trim());
    fd.append('note', note.value.trim());
    fd.append('workgroup', workgroup.value);
    if (isSchoolUser.value) fd.append('assignee', assignee.value);

    /*
     * ไฟล์แนบ + ชื่อไฟล์ (ผู้ใช้สั่ง 29 ธ.ค. 2569):
     *   ตอนแก้ไข → ไฟล์เดิมที่เหลือ (keptOldFiles) อยู่ก่อนตามลำดับเดิม แล้วต่อด้วยไฟล์ใหม่
     *   file_names เรียง index เดียวกันเสมอ (ชื่อไทยเก็บ utf8mb4 ที่เซิร์ฟเวอร์)
     */
    const keptOld = keptOldFiles.value.map((o) => ({ path: o.path, name: String(o.name || '').trim() }));
    const newEntries = [];
    for (const r of fileRows.value) {
      if (!r.file) continue;
      newEntries.push({ file: r.file, name: String(r.name || '').trim() });
    }
    if (keptOld.length + newEntries.length > MAX_FILES) {
      UI.toast('แนบไฟล์ได้สูงสุด 7 ไฟล์', 'error');
      return;
    }
    for (const en of newEntries) fd.append('files', en.file);
    fd.append('file_names', JSON.stringify(keptOld.map((o) => o.name).concat(newEntries.map((e) => e.name))));
    if (d.value.id) {
      if (removedOld.value.length) fd.append('remove_files', JSON.stringify(removedOld.value));
      // ให้เซิร์ฟเวอร์เก็บไฟล์เดิมที่เหลือไว้ แล้วต่อท้ายด้วยไฟล์ใหม่ (ไม่แทนที่ทั้งหมด)
      fd.append('merge_files', '1');
    }

    if (d.value.id) await api.putForm('/documents/' + d.value.id, fd);
    else await api.postForm('/documents', fd);

    UI.toast('บันทึกเรียบร้อย');
    emit('saved');
  } catch (e) {
    /*
     * เซิร์ฟเวอร์กันเลขที่หนังสือส่งซ้ำ (409 + next = เลขถัดไปที่ว่าง):
     * ฟอร์มนี้อาจเปิดค้างไว้จนมีคนอื่นใช้เลขเดียวกันไปแล้ว → เปลี่ยนช่องเลขเป็นเลขถัดไปให้
     * แล้วให้ผู้ใช้ตรวจสอบเรื่อง/ผู้รับก่อนกดบันทึกอีกครั้ง (ไม่บันทึกซ้ำอัตโนมัติ)
     */
    if (e && e.status === 409 && e.data && e.data.next && !isSchoolUser.value) {
      noMain.value = String(e.data.next);
      UI.toast(e.message || 'เลขที่หนังสือถูกใช้ไปแล้ว — ระบบเปลี่ยนเป็นเลขถัดไปให้แล้ว กรุณากดบันทึกอีกครั้ง', 'error');
      return;
    }
    UI.toast(e.message || 'เกิดข้อผิดพลาด', 'error');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal :title="modalTitle" size="lg" footer @close="emit('close')">
    <div class="form-grid">
      <!-- ---------- เลขที่หนังสือ ---------- -->
      <div class="form-group full">
        <label>เลขที่หนังสือ<span class="req"> *</span></label>
        <div style="display: flex; align-items: center; gap: 4px; width: 100%">
          <template v-if="isSchoolUser">
            <span style="font-size: 14px; color: #334155; white-space: nowrap">ที่ ศธ 04110.</span>
            <input
              v-model="noMain"
              :readonly="schoolPrefixLocked"
              :style="{ width: '80px', textAlign: 'center', background: schoolPrefixLocked ? '#f0f0f0' : '#fff' }"
            />
            <span style="font-size: 14px; color: #334155; white-space: nowrap">/</span>
            <!-- ผู้ใช้สั่ง 26 พ.ย. 2569: ช่องเลขรันหลัง "/" พิมพ์แก้เองได้ (เดิม readonly) -->
            <input
              id="df-outgoing-no-school"
              v-model="noSchool"
              inputmode="numeric"
              placeholder="เช่น 1"
              title="แก้ไขเลขรันได้เอง"
              style="width: 60px; text-align: center"
            />
          </template>

          <template v-else>
            <span style="font-size: 14px; color: #334155; white-space: nowrap">ที่ ศธ 04110/</span>
            <input v-model="noWor" type="checkbox" style="width: 16px; height: 16px; cursor: pointer" />
            <span style="font-size: 14px; color: #334155; cursor: pointer" @click="noWor = !noWor">ว</span>
            <input v-model="noMain" style="width: 60px; text-align: center" />
          </template>
        </div>
      </div>

      <div class="form-group">
        <label>วันที่<span class="req"> *</span></label>
        <ThaiDateField id="df-outgoing-date" v-model="dateTH" />
      </div>

      <div class="form-group full">
        <label>จาก<span class="req"> *</span></label>
        <input v-model="fromOrg" readonly style="background: #f0f0f0" />
      </div>

      <div class="form-group full">
        <label>ถึง</label>
        <input v-model="toOrg" list="of-to-list" autocomplete="off" placeholder="เช่น โรงเรียนในสังกัด" />
      </div>
      <!-- คำที่เคยพิมพ์ในช่อง "ถึง" → แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569) -->
      <datalist id="of-to-list">
        <option v-for="v in toHistory" :key="v" :value="v"></option>
      </datalist>

      <div class="form-group full">
        <label>เรื่อง<span class="req"> *</span></label>
        <input
          id="of-title"
          v-model="title"
          list="of-subject-list"
          autocomplete="off"
          placeholder="เช่น ขอความอนุเคราะห์ข้อมูลบุคลากร"
        />
        <!-- เรื่องที่เคยพิมพ์ไว้ → พิมพ์บางส่วนแล้วเลือกได้ (ผู้ใช้สั่ง 4 ธ.ค. 2569) -->
        <datalist id="of-subject-list">
          <option v-for="s in subjectOptions" :key="s" :value="s"></option>
        </datalist>
      </div>

      <!-- ---------- กลุ่มปฏิบัติ + ผู้ปฏิบัติ (เฉพาะฝั่ง สพป.) ---------- -->
      <template v-if="!isSchoolUser">
        <div class="form-group">
          <label>กลุ่มปฏิบัติ</label>
          <select v-model="workgroup" style="width: 100%; padding: 8px; font-size: 14px">
            <option value="">-- เลือกกลุ่มปฏิบัติ --</option>
            <option v-for="g in workgroups" :key="g" :value="g">{{ g }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>บุคคลปฏิบัติ</label>
          <select v-model="assignee" style="width: 100%; padding: 8px; font-size: 14px">
            <option value="">-- เลือกบุคคลปฏิบัติ --</option>
            <option v-for="s in staffList" :key="s.id" :value="String(s.id)">
              {{ (s.title || '') + ' ' + (s.full_name || '') }}
            </option>
          </select>
        </div>
      </template>

      <div class="form-group full">
        <label>หมายเหตุ</label>
        <input v-model="note" list="of-note-list" autocomplete="off" />
      </div>
      <datalist id="of-note-list">
        <option v-for="v in noteHistory" :key="v" :value="v"></option>
      </datalist>

      <!-- ---------- แนบไฟล์ ---------- -->
      <div class="form-group full">
        <label>แนบไฟล์</label>
        <div class="hint" style="margin-bottom: 4px">แต่ละไฟล์ต้องไม่เกิน 20 MB (สูงสุด 7 ไฟล์) — ตั้งชื่อไฟล์เองได้ (ถ้าเว้นว่างจะใช้ชื่อไฟล์จริง)</div>
        <!-- ชื่อไฟล์แนบที่เคยตั้งไว้ → แนะนำในช่อง "ตั้งชื่อไฟล์" -->
        <datalist id="of-filename-list">
          <option v-for="n in fileNameHistory" :key="n" :value="n"></option>
        </datalist>
        <div style="display: flex; flex-direction: column; gap: 4px">
          <!-- ไฟล์เดิมของหนังสือ (ตอนแก้ไข): ดู/แก้ชื่อ/ลบได้ — มีผลเมื่อกดบันทึก -->
          <div
            v-for="o in keptOldFiles"
            :key="o.key"
            style="display: flex; align-items: center; gap: 6px; padding: 4px 0 4px 8px; background: #f0f9ff; border-radius: 4px; flex-wrap: wrap"
          >
            <a
              :href="'/uploads/' + UI.encodePath(o.path)"
              target="_blank"
              rel="noopener"
              style="color: #2563eb; text-decoration: underline; font-size: 13px"
            >{{ /\.(jpg|jpeg|png|gif|bmp|webp)$/i.test(o.path) ? '🖼️' : '📎' }} {{ o.name || o.fallbackName }}</a>
            <input
              v-model="o.name"
              type="text"
              list="of-filename-list"
              autocomplete="off"
              :placeholder="o.fallbackName || 'ตั้งชื่อไฟล์ (ไม่บังคับ)'"
              style="flex: 1; min-width: 160px; font-size: 12px; padding: 4px 8px"
            />
            <button
              type="button"
              style="background: #ef4444; color: #fff; border: none; border-radius: 4px; cursor: pointer; padding: 2px 6px; font-size: 12px; line-height: 1"
              title="ลบไฟล์นี้ออกจากเอกสาร (มีผลเมื่อกดบันทึก)"
              @click="removeOldFileRow(o)"
            >
              ✕
            </button>
          </div>

          <!-- ช่องไฟล์ใหม่ + ช่องตั้งชื่อ (อ่านชื่อไฟล์จริงรวมภาษาไทยมาเติมให้อัตโนมัติ) -->
          <div
            v-for="r in fileRows"
            :key="r.key"
            style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap"
          >
            <input
              type="file"
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
              style="font-size: 13px; flex: 1; min-width: 180px"
              @change="pickFile($event, r.key)"
            />
            <input
              v-model="r.name"
              type="text"
              list="of-filename-list"
              autocomplete="off"
              placeholder="ตั้งชื่อไฟล์ (ไม่บังคับ)"
              style="flex: 1; min-width: 160px; font-size: 12px; padding: 4px 8px"
              @input="r.nameAuto = false"
            />
            <button
              type="button"
              style="background: #ef4444; color: #fff; border: none; border-radius: 4px; cursor: pointer; padding: 2px 6px; font-size: 12px; line-height: 1"
              @click="removeFileRow(r.key)"
            >
              ✕
            </button>
          </div>

          <button
            type="button"
            style="align-self: flex-start; background: #2563eb; color: #fff; border: none; border-radius: 4px; cursor: pointer; padding: 4px 14px; font-size: 13px; margin-top: 4px"
            @click="addFileRow()"
          >
            เพิ่มไฟล์
          </button>
        </div>
      </div>
    </div>

    <template #footer>
      <div style="display: flex; gap: 8px">
        <button class="btn btn-outline" @click="emit('close')">ยกเลิก</button>
        <button class="btn btn-primary" :disabled="saving" @click="save">
          {{ saving ? 'กำลังบันทึก...' : '▽ บันทึก' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
/* form-grid / form-group / req มาจาก styles/theme.css */
</style>
