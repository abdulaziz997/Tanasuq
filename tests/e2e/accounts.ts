/** Fixed test accounts for the isolated E2E database only (test-results/*.db). Not the demo accounts. */
export const E2E_ACCOUNTS = {
  admin: { username: 'e2e.admin', password: 'E2e-admin-pass-1', display_name: 'مسؤول الاختبار', role: 'admin' as const, agency: null },
  water: { username: 'e2e.water', password: 'E2e-water-pass-1', display_name: 'ممثل المياه (اختبار)', role: 'user' as const, agency: 'جهة المياه' },
  lighting: { username: 'e2e.lighting', password: 'E2e-light-pass-1', display_name: 'ممثل الإنارة (اختبار)', role: 'user' as const, agency: 'جهة الإنارة' },
};
