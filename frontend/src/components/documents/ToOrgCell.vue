<script setup>
/**
 * ToOrgCell — แสดงคอลัมน์ "ถึง" ของหนังสือราชการ
 *
 * ผู้ใช้สั่ง 4 ธ.ค. 2569:
 *   ถ้ามีผู้รับ/ปลายทางมากกว่า 3 รายการ ให้ย่อเหลือ 3 รายการ + "…"
 *   และคลิกเพื่อ "ดูทั้งหมด" / "ย่อกลับ" ได้
 *
 * ค่าใน to_org เป็นข้อความคั่นด้วยจุลภาค เช่น
 *   "54020001 โรงเรียน ก, 54020002 โรงเรียน ข, ..." หรือ "ทุกคน (103 คน)"
 */
import { computed, ref } from 'vue';

const props = defineProps({
  text: { type: String, default: '' },
});

/** จำนวนรายการที่แสดงตอนย่อ */
const COLLAPSED = 3;

const expanded = ref(false);

const items = computed(() =>
  String(props.text || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const needToggle = computed(() => items.value.length > COLLAPSED);

const shown = computed(() =>
  expanded.value || !needToggle.value ? items.value : items.value.slice(0, COLLAPSED),
);

function toggle() {
  expanded.value = !expanded.value;
}
</script>

<template>
  <span v-if="!items.length" class="hint">-</span>
  <span v-else class="to-cell">
    {{ shown.join(', ') }}<template v-if="needToggle && !expanded"> …</template>
    <button v-if="needToggle" type="button" class="to-toggle" :title="expanded ? 'ย่อกลับ' : 'ดูทั้งหมด'" @click="toggle">
      {{ expanded ? 'ย่อกลับ' : 'ดูทั้งหมด' }}
    </button>
  </span>
</template>

<style scoped>
.to-cell {
  display: inline;
  line-height: 1.5;
}
.to-toggle {
  margin-left: 6px;
  padding: 0;
  border: none;
  background: none;
  color: #2563eb;
  font-size: 12.5px;
  text-decoration: underline;
  cursor: pointer;
  white-space: nowrap;
}
.to-toggle:hover {
  color: #1d4ed8;
}
</style>
