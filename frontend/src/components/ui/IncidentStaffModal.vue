<script setup>
/**
 * IncidentStaffModal — กำหนดเจ้าหน้าที่ผู้ดูแลการแจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * เก็บที่ settings `incident_staff` = JSON array ของ user id
 *   · admin เท่านั้นที่บันทึกได้ (PUT /incident-staff)
 *   · ผู้ใช้ทั่วไปเปิดดูรายชื่อได้ (อ่านอย่างเดียว)
 */
import { ref, onMounted, computed } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import AppModal from './AppModal.vue';

const emit = defineEmits(['close', 'saved']);

const loading = ref(true);
const saving = ref(false);
const error = ref('');
/** ผู้ใช้ที่ยังใช้งานทั้งหมด (ใช้เลือก) */
const allUsers = ref([]);
/** รายชื่อที่บันทึกไว้ */
const selected = ref([]);
const isAdmin = computed(() => Auth.isAdmin());

function nameOf(u) {
  return `${u.title || ''}${u.first_name || u.full_name || ''} ${u.last_name || ''}`.replace(/\s+/g, ' ').trim();
}

onMounted(async () => {
  try {
    const [staffRes, usersRes] = await Promise.all([
      api.get('/incident-staff'),
      api.get('/users/active'),
    ]);
    selected.value = (staffRes.staff || []).map((s) => Number(s.id));
    // เอารายชื่อเจ้าหน้าที่สถานศึกษาออก — เหลือเฉพาะเจ้าหน้าที่ สพป. (ผู้ใช้สั่ง 30 พ.ย. 2569)
    allUsers.value = (usersRes.users || []).filter((u) => (u.user_group || 'office') !== 'school');
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

function toggle(id) {
  if (!isAdmin.value) return;
  const n = Number(id);
  const i = selected.value.indexOf(n);
  if (i >= 0) selected.value.splice(i, 1);
  else selected.value.push(n);
}

async function save() {
  if (!isAdmin.value || saving.value) return;
  saving.value = true;
  try {
    const res = await api.put('/incident-staff', { ids: selected.value });
    UI.toast(res.message || 'บันทึกเจ้าหน้าที่เรียบร้อย');
    emit('saved');
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal title="👤 กำหนดเจ้าหน้าที่ (แจ้งเหตุ)" size="xxl" footer @close="emit('close')">
    <p class="hint" style="margin-bottom: 10px">
      เจ้าหน้าที่ที่เลือกไว้จะแก้ไข/เปลี่ยนสถานะรายการแจ้งเหตุได้ทุกฉบับ
      {{ isAdmin ? '— ติ๊กเลือกได้หลายคน แล้วกด "บันทึก"' : '— ดูได้อย่างเดียว (เฉพาะผู้ดูแลระบบที่แก้ไขได้)' }}
    </p>

    <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
    <div v-else-if="error" class="empty-state"><span class="em">⚠️</span>{{ error }}</div>
    <div v-else class="table-wrap" style="max-height: 420px; overflow-y: auto">
      <table class="tbl">
        <thead>
          <tr>
            <th style="width: 60px">เลือก</th>
            <th style="text-align: left">ชื่อบุคลากร</th>
            <th style="text-align: left">ตำแหน่ง</th>
            <th style="text-align: left">สังกัด/กลุ่มงาน</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in allUsers" :key="u.id">
            <td style="text-align: center">
              <input
                :id="'inc-staff-' + u.id"
                type="checkbox"
                :checked="selected.includes(Number(u.id))"
                :disabled="!isAdmin"
                style="width: 16px; height: 16px; cursor: pointer"
                @change="toggle(u.id)"
              />
            </td>
            <td>{{ nameOf(u) }}</td>
            <td style="color: #6b7280; font-size: 12.5px">{{ u.position || '-' }}</td>
            <td style="color: #6b7280; font-size: 12.5px">{{ u.workplace || '-' }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="saving" @click="emit('close')">ปิด</button>
      <button v-if="isAdmin" class="btn btn-primary" :disabled="saving || loading" @click="save">
        {{ saving ? 'กำลังบันทึก…' : '▽ บันทึกเจ้าหน้าที่' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
