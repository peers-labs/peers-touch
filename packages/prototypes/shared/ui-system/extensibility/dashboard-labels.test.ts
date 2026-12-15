import { describe, expect, it } from 'vitest';

import { DASHBOARD_LABELS, dashboardLabels } from './dashboard-labels';

describe('dashboardLabels', () => {
  it('selects Chinese for zh locales and English otherwise', () => {
    expect(dashboardLabels('zh-CN')).toBe(DASHBOARD_LABELS['zh-CN']);
    expect(dashboardLabels('zh')).toBe(DASHBOARD_LABELS['zh-CN']);
    expect(dashboardLabels('en')).toBe(DASHBOARD_LABELS.en);
    expect(dashboardLabels(undefined)).toBe(DASHBOARD_LABELS.en);
  });

  it('provides every label key in both locales', () => {
    const enKeys = Object.keys(DASHBOARD_LABELS.en).sort();
    const zhKeys = Object.keys(DASHBOARD_LABELS['zh-CN']).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of enKeys) {
      expect(DASHBOARD_LABELS.en[key as keyof typeof DASHBOARD_LABELS.en].length).toBeGreaterThan(0);
      expect(DASHBOARD_LABELS['zh-CN'][key as keyof typeof DASHBOARD_LABELS['zh-CN']].length).toBeGreaterThan(0);
    }
  });
});
