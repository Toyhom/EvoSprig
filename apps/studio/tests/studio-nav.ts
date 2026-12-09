import type { Page } from '@playwright/test';

const SECONDARY = new Set(['Resources', 'Memory', 'Versions', 'Spec', 'Python', '资源', '记忆', '版本', '规格']);

export async function openView(page: Page, name: string) {
  if (SECONDARY.has(name)) {
    const trigger = page.locator('.more-views-trigger');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    await page.locator('.more-views-menu').getByRole('menuitem', { name, exact: true }).click();
  } else {
    await page.locator('.tabs').getByRole('button', { name, exact: true }).click();
  }
}

export async function openImproveConfig(page: Page) {
  const toggle = page.locator('.opt-config-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}
