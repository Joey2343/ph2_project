<script setup>
/**
 * DocumentsForwardModal — "↪ ส่งต่อ" หนังสือจากรายการ "หนังสือรับภายในเขต"
 *
 * ผู้ใช้สั่ง 6 ธ.ค. 2569:
 *   · กดปุ่ม "ส่งต่อ" ในรายการหนังสือรับภายในเขต
 *   · หน้าต่างแสดงรายละเอียดหนังสือ + ไฟล์แนบของต้นฉบับ
 *   · เลือกได้ว่าจะส่งต่อให้ใคร (เจ้าหน้าที่ สพป. หลายคน)
 *   · กดส่งต่อ → สร้าง "ใบส่งต่อภายใน" (is_dispatch = 1) ที่มีผู้รับตามที่เลือก
 *     หนังสือจะไปอยู่ที่ "หนังสือรับภายในเขต" ของผู้รับ + Telegram แจ้งเตือน
 *
 * ใช้ POST /documents ชุดเดียวกับหน้าต่าง "✉ ส่งไปรณีย์ภายในเขต"
 *   (เซิร์ฟเวอร์สร้าง document_recipients ตามชื่อใน to_org + แจ้ง Telegram ให้เอง)
 */
import { ref, computed, onMounted } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import { parseFiles, fileDisplayName } from '../../lib/documents.js';
import AppModal from '../ui/AppModal.vue';

const props = defineProps({
  doc: { type: Object, required: true },
});
const emit = defineEmits(['close', 'forwarded']);

const staff = ref([]);
const loading = ref(true);
const search = ref('');
const picked = ref([]); // ชื่อที่ใช้ใน to_org: "<คำนำหน้า> <ชื่อ-นามสกุล>"
const saving = ref(false);
const fileBusy = ref(false);

/** ไฟล์แนบของต้นฉบับ */
const attachments = computed(() => {
  const paths = parseFiles(props.doc.file);
  const names = parseFiles(props.doc.file_names);
  return paths.map((p, i) => ({ path: p, name: fileDisplayName(names[i], p) }));
});

onMounted(async () => {
  try {
    const d = await api.get('/office-staff');
    staff.value = d.staff || [];
  } catch (e) {
    staff.value = [];
  } finally {
    loading.value = false;
  }
});

/** ชื่อที่ใช้ส่ง (รูปแบบเดียวกับหน้าส่งไปรณีย์: "<คำนำหน้า> <ชื่อ-นามสกุล>") */
function nameOf(u) {
  return `${u.title || ''} ${u.full_name || ''}`.trim();
}

const myId = computed(() => Number(Auth.user?.id) || 0);

const options = computed(() => {
  const q = search.value.trim().toLowerCase();
  return staff.value
    .filter((u) => Number(u.id) !== myId.value)
    .filter((u) => {
      if (!q) return true;
      return `${u.title || ''} ${u.full_name || ''} ${u.position || ''} ${u.workplace || ''}`.toLowerCase().includes(q);
    });
});

function isPicked(u) {
  return picked.value.includes(nameOf(u));
}

function toggle(u) {
  const n = nameOf(u);
  const i = picked.value.indexOf(n);
  if (i === -1) picked.value.push(n);
  else picked.value.splice(i, 1);
}

/** ดึงไฟล์ต้นฉบับมาแนบกับใบส่งต่อ (ไม่เกิน 7 ไฟล์ตามที่เซิร์ฟเวอร์รับ) */
async function loadAttachmentsAsFiles() {
  const out = [];
  for (const f of attachments.value.slice(0, 7)) {
    try {
      const res = await fetch('/uploads/' + UI.encodePath(f.path));
      if (!res.ok) continue;
      const blob = await res.blob();
      const name = f.name || String(f.path).split('/').pop();
      out.push(new File([blob], name, { type: blob.type || 'application/octet-stream' }));
    } catch (e) {
      /* ข้ามไฟล์ที่โหลดไม่ได้ — ไม่ให้ทั้งใบส่งต่อล้ม */
    }
  }
  return out;
}

async function submit() {
  if (!picked.value.length) return UI.toast('กรุณาเลือกอย่างน้อย 1 คนที่จะส่งต่อ', 'error');
  if (saving.value) return;
  saving.value = true;
  try {
    const u = Auth.user || {};
    const fd = new FormData();
    fd.append('doc_type', 'outgoing');
    fd.append('title', String(props.doc.title || '').trim());
    // ใบส่งต่ออ้างเลขเดิมของต้นฉบับ (ให้ผู้รับเห็นเลขเดียวกับหนังสือรับ)
    fd.append('doc_no', String(props.doc.doc_no || '').trim());
    if (props.doc.reg_no) fd.append('reg_no', String(props.doc.reg_no));
    fd.append('from_org', `${u.title || ''} ${u.full_name || ''} ${u.workplace || ''}`.trim());
    fd.append('workgroup', u.workplace || '');
    fd.append('to_org', picked.value.join(', '));
    fd.append('date', UI.today());
    fd.append('body_text', String(props.doc.body_text || ''));
    fd.append('note', String(props.doc.note || ''));
    fd.append('sender_type', 'office');
    fd.append('is_dispatch', '1');

    if (attachments.value.length) {
      fileBusy.value = true;
      const files = await loadAttachmentsAsFiles();
      fileBusy.value = false;
      for (const f of files) fd.append('files', f);
    }

    const res = await api.postForm('/documents', fd);
    UI.toast(res.message || 'ส่งต่อหนังสือเรียบร้อย');
    emit('forwarded');
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    saving.value = false;
    fileBusy.value = false;
  }
}
</script>

<template>
  <AppModal title="↪ ส่งต่อหนังสือ (ไปรณีย์ภายในเขต)" size="lg" footer @close="emit('close')">
    <div class="fwd-doc">
      <div class="fwd-row">
        <div class="fwd-label">เลขที่หนังสือ</div>
        <div>{{ doc.doc_no || '-' }}</div>
      </div>
      <div class="fwd-row">
        <div class="fwd-label">เลขหนังสือรับ</div>
        <div>{{ doc.reg_no || '-' }}</div>
      </div>
      <div class="fwd-row">
        <div class="fwd-label">วันที่</div>
        <div>{{ UI.date(doc.date) }}</div>
      </div>
      <div class="fwd-row">
        <div class="fwd-label">จาก</div>
        <div>{{ doc.from_org || '-' }}</div>
      </div>
      <div class="fwd-row">
        <div class="fwd-label">เรื่อง</div>
        <div style="font-weight: 600">{{ doc.title || '-' }}</div>
      </div>
      <div v-if="doc.body_text" class="fwd-row">
        <div class="fwd-label">ข้อความ</div>
        <div class="fwd-body">{{ doc.body_text }}</div>
      </div>
      <div class="fwd-row">
        <div class="fwd-label">ไฟล์แนบ</div>
        <div>
          <div v-if="!attachments.length" class="hint">- ไม่มีไฟล์แนบ -</div>
          <div v-for="(f, i) in attachments" :key="'f' + i" class="fwd-file">
            <a :href="'/uploads/' + UI.encodePath(f.path)" target="_blank" rel="noopener noreferrer">
              📄 {{ f.name }}
            </a>
          </div>
          <div v-if="attachments.length" class="hint" style="margin-top: 4px">
            ไฟล์แนบจะถูกแนบไปกับใบส่งต่อด้วย ({{ Math.min(attachments.length, 7) }} ไฟล์)
          </div>
        </div>
      </div>
    </div>

    <div class="fwd-pick-head">
      <span>เลือกผู้รับที่จะส่งต่อ <b id="fwd-count">{{ picked.length }}</b> คน</span>
      <input
        id="fwd-search"
        v-model="search"
        type="text"
        placeholder="⊕ ค้นหาชื่อ / ตำแหน่ง / กลุ่มงาน"
        class="fwd-search"
      />
    </div>

    <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดรายชื่อ...</div>
    <div v-else class="fwd-list">
      <label v-for="u in options" :key="u.id" class="fwd-item">
        <input
          type="checkbox"
          :id="'fwd-pick-' + u.id"
          :checked="isPicked(u)"
          @change="toggle(u)"
        />
        <span class="fwd-name">{{ nameOf(u) }}</span>
        <span class="fwd-sub">{{ u.position || '' }}{{ u.position && u.workplace ? ' · ' : '' }}{{ u.workplace || '' }}</span>
      </label>
      <div v-if="!options.length" class="hint" style="padding: 10px">ไม่พบรายชื่อที่ค้นหา</div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="saving" @click="emit('close')">ยกเลิก</button>
      <button id="fwd-submit" class="btn btn-primary" :disabled="saving || !picked.length" @click="submit">
        {{ saving ? (fileBusy ? 'กำลังแนบไฟล์…' : 'กำลังส่งต่อ…') : '↪ ส่งต่อ' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
.fwd-doc {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 10px 12px;
  background: #f8fafc;
  margin-bottom: 12px;
}
.fwd-row {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 6px;
  font-size: 14px;
  padding: 3px 0;
}
.fwd-label {
  color: #64748b;
  font-weight: 600;
}
.fwd-body {
  white-space: pre-wrap;
  line-height: 1.5;
  max-height: 120px;
  overflow-y: auto;
}
.fwd-file {
  font-size: 13.5px;
  margin-bottom: 2px;
}
.fwd-pick-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 14.5px;
  font-weight: 600;
  margin-bottom: 8px;
}
.fwd-search {
  flex: 1 1 240px;
  min-width: 200px;
  padding: 7px 10px;
  font-size: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
}
.fwd-list {
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}
.fwd-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid #f1f5f9;
  cursor: pointer;
  font-size: 14px;
  line-height: 1.4;
}
.fwd-item:hover {
  background: #eff6ff;
}
.fwd-item input {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
}
.fwd-name {
  font-weight: 600;
  white-space: nowrap;
}
.fwd-sub {
  color: #64748b;
  font-size: 12.5px;
}
@media (max-width: 700px) {
  .fwd-row {
    grid-template-columns: 1fr;
    gap: 2px;
  }
  .fwd-label {
    font-size: 12.5px;
  }
}
</style>
