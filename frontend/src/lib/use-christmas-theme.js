import { ref, onMounted, onBeforeUnmount } from 'vue';
import { isChristmasThemeActive } from './christmas-theme.js';

/**
 * composable ตรวจว่าธีมคริสต์มาสเปิดอยู่หรือไม่
 * อัปเดตทุก 30 วินาที → ถ้าเลย 4 ม.ค. 2570 23:59:59 ระหว่างเปิดหน้าไว้ ธีมจะหายไปเอง
 */
export function useChristmasTheme() {
  const christmasActive = ref(isChristmasThemeActive());
  let timer = null;

  onMounted(() => {
    christmasActive.value = isChristmasThemeActive();
    timer = setInterval(() => {
      christmasActive.value = isChristmasThemeActive();
    }, 30000);
  });

  onBeforeUnmount(() => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  });

  return { christmasActive };
}
