<script setup>
/**
 * DocumentsFilesModal — หน้าต่างแสดงไฟล์แนบทั้งหมดของหนังสือ 1 ฉบับ
 *
 * ผู้ใช้สั่ง 3 ธ.ค. 2569: ในรายการทุกแท็บของหน้าหนังสือราชการ
 * คอลัมน์ "ไฟล์" ให้แสดงเป็นไอค่อนเอกสาร และเมื่อคลิกให้เปิดหน้าต่างนี้
 * เพื่อดูไฟล์แนบทุกไฟล์ของเอกสารนั้น (ไม่ใช่เปิดไฟล์แรกทันที)
 */
import { computed } from 'vue';
import { UI } from '../../ui/ui.js';
import { parseFiles } from '../../lib/documents.js';
import AppModal from '../ui/AppModal.vue';

const props = defineProps({
  /** รายการหนังสือ (ต้องมี id, title, file, file_names) */
  doc: { type: Object, required: true },
});

const emit = defineEmits(['close']);

/** ไฟล์แนบทั้งหมด — คอลัมน์ file เป็น path เดี่ยวหรือ JSON array */
const files = computed(() => parseFiles(props.doc && props.doc.file));

/** ชื่อไฟล์ที่ผู้ใช้ตั้งเอง (JSON array เรียงตาม index ของ file) */
const names = computed(() => {
  const raw = props.doc && props.doc.file_names;
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x || '')) : [];
  } catch {
    return [];
  }
});

const isImage = (p) => /\.(png|jpe?g|gif|webp)$/i.test(String(p));
const baseName = (p) => String(p || '').split('/').pop();

/**
 * ชื่อที่แสดง: ชื่อที่ผู้ใช้ตั้งไว้ ถ้าว่างหรือเป็น "?" ล้วน (ข้อมูลเก่า charset ผิด)
 *   → ใช้ชื่อไฟล์จริงบนดิสก์
 */
function label(p, i) {
  const custom = String(names.value[i] || '').trim();
  if (custom && /^\?+$/.test(custom)) return baseName(p);
  return custom || baseName(p);
}

const href = (p) => '/uploads/' + UI.encodePath(p);

const subject = computed(() => String((props.doc && props.doc.title) || '-'));
</script>

<template>
  <AppModal :title="`📎 ไฟล์แนบ (${files.length} ไฟล์)`" size="lg" footer @close="emit('close')">
    <div class="form-group full" style="margin-bottom: 10px">
      <label>เรื่อง</label>
      <div style="font-weight: 600">{{ subject }}</div>
    </div>

    <div v-if="!files.length" class="empty-state">
      <span class="em">📎</span>หนังสือฉบับนี้ไม่มีไฟล์แนบ
    </div>

    <div v-else class="file-list">
      <a
        v-for="(f, i) in files"
        :key="i"
        :href="href(f)"
        target="_blank"
        rel="noopener"
        class="file-item"
        :title="'เปิดไฟล์: ' + label(f, i)"
      >
        <span class="file-icon">{{ isImage(f) ? '🖼️' : '📄' }}</span>
        <span class="file-name">{{ label(f, i) }}</span>
        <span class="file-open">เปิด</span>
      </a>
    </div>

    <template #footer>
      <button class="btn btn-outline" @click="emit('close')">ปิด</button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด — เพิ่มเฉพาะรายการไฟล์ */
.file-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 52vh;
  overflow-y: auto;
}
.file-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--border, #e2e8f0);
  border-radius: 8px;
  background: #fff;
  text-decoration: none;
  color: #1e40af;
}
.file-item:hover {
  background: #eff6ff;
  border-color: #93c5fd;
}
.file-icon {
  font-size: 18px;
  line-height: 1;
}
.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
}
.file-open {
  font-size: 12.5px;
  color: #2563eb;
  text-decoration: underline;
  white-space: nowrap;
}
</style>
