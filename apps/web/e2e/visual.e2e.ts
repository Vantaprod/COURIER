import { test, expect } from '@playwright/test';

const ROUTES = [
  { name: 'home', path: '/' },
  { name: 'services', path: '/services' },
  { name: 'business', path: '/business' },
  { name: 'riders', path: '/riders' },
  { name: 'support', path: '/support' },
  { name: 'track', path: '/track' },
  { name: 'delivery-new', path: '/delivery/new' },
  { name: 'dispatch', path: '/dispatch' },
];

for (const route of ROUTES) {
  test(`${route.name} matches baseline`, async ({ page }) => {
    await page.goto(route.path, { waitUntil: 'load' });
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    await expect(page).toHaveScreenshot(`${route.name}.png`, {
      fullPage: true,
      animations: 'disabled',
    });
  });
}
