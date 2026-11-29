import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const folder = '.preview-results';
await mkdir(folder, { recursive: true });
const measurements = [];
const checks = [];
const baseline = 'http://127.0.0.1:4816';
const redesign = 'http://127.0.0.1:4817';
const viewports = [
  { label: 'desktop', width: 1440, height: 1000 },
  { label: 'tablet', width: 768, height: 1024 },
  { label: 'mobile', width: 390, height: 844 },
  { label: 'small-phone', width: 320, height: 740 },
];

for (const url of [baseline, redesign]) {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await fetch(url).then((reply) => reply.ok).catch(() => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const browser = await chromium.launch();
try {
  for (const { label, width, height } of viewports) {
    for (const [name, url] of [['before', baseline], ['after', redesign]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      const crashes = [];
      page.on('pageerror', (error) => crashes.push(error.message));
      await page.goto(url);
      await page.locator('main .kpi').first().waitFor();
      await page.locator('#cTrend').evaluate((canvas) => {
        const chart = window.Chart.getChart(canvas);
        chart.stop();
        chart.update('none');
      });
      await page.screenshot({ path: folder + '/' + label + '-' + name + '-overview.png', animations: 'disabled' });
      for (const tab of ['overview', 'campaigns', 'pipeline', 'brands', 'tasks', 'plan', 'data']) {
        await page.locator('[data-tab="' + tab + '"]').click();
        await page.locator('main h1').waitFor();
        const record = await page.evaluate(() => ({
          title: document.querySelector('main h1').textContent,
          viewport: document.documentElement.clientWidth,
          page: document.documentElement.scrollWidth,
          width: Math.round(document.querySelector('#toggleChat').getBoundingClientRect().right),
          brandRight: Math.round(document.querySelector('.brand').getBoundingClientRect().right),
          copilotLeft: Math.round(document.querySelector('#toggleChat').getBoundingClientRect().left),
        }));
        measurements.push({ label, name, ...record });
        if (name === 'after') {
          assert.ok(record.page <= record.viewport + 1, label + ' ' + tab + ' overflows: ' + JSON.stringify(record));
          assert.ok(record.width <= record.viewport, 'Copilot trigger clipped');
          if (width <= 600) assert.ok(record.brandRight < record.copilotLeft, 'Brand overlaps Copilot');
          assert.equal(await page.locator('[data-tab="' + tab + '"]').getAttribute('aria-current'), 'page');
        }
        if (['desktop', 'mobile'].includes(label) && ['campaigns', 'pipeline'].includes(tab)) {
          await page.screenshot({ path: folder + '/' + label + '-' + name + '-' + tab + '.png', animations: 'disabled' });
        }
      }
      await page.locator('[data-tab="overview"]').click();
      await page.locator('#toggleChat').click();
      if (name === 'after') {
        assert.equal(await page.locator('#chat').evaluate((dialog) => dialog.open), true);
        await page.getByText('Suggested questions', { exact: true }).click();
        assert.ok(await page.getByRole('button', { name: 'How are we tracking vs target?' }).isVisible());
      }
      if (['desktop', 'mobile'].includes(label)) {
        await page.screenshot({ path: folder + '/' + label + '-' + name + '-copilot.png', animations: 'disabled' });
      }
      if (name === 'after') {
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#chat').evaluate((dialog) => dialog.open), false);
        assert.equal(await page.locator(':focus').getAttribute('id'), 'toggleChat');
        assert.deepEqual(crashes, [], label + ': browser script errors');
      }
      await page.close();
    }
  }
  checks.push('All seven views fit 320, 390, 768 and 1440 px. Copilot opens, expands suggestions, closes with Escape, and returns focus.');

  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(redesign);
  await page.locator('main .kpi').first().waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').textContent(), 'Skip to dashboard');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator(':focus').getAttribute('id'), 'main');
  await page.getByText('View weekly figures', { exact: true }).click();
  assert.ok(await page.getByRole('columnheader', { name: 'Week of' }).isVisible());
  await page.getByText('Show 9 more signals', { exact: true }).click();
  assert.ok(await page.getByText('18 qualified brands have no opportunity', { exact: false }).last().isVisible());
  await page.locator('#asOf').fill('2025-03-15');
  assert.equal(await page.locator('#asOf').inputValue(), '2025-03-15');
  await page.getByRole('button', { name: 'Latest' }).click();
  assert.equal(await page.locator('#asOf').inputValue(), '2025-04-20');
  checks.push('Skip link, weekly chart data, additional signals and historical date controls work.');

  await page.locator('[data-tab="campaigns"]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.campaign-summary th').count(), 8);
  await page.getByText('View full campaign metrics').click();
  assert.equal(await page.locator('.campaign-full th').count(), 21);
  await page.locator('.campaign-summary').getByRole('button', { name: 'Brand Discovery Email', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.getByRole('dialog').getByRole('heading', { name: /Brand Discovery Email/ }).isVisible());
  await page.getByRole('button', { name: 'Edit campaign', exact: true }).click();
  await page.getByLabel('Budget (₹)', { exact: true }).fill('50000');
  await page.getByLabel('Spend to date (₹)', { exact: true }).fill('10000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('heading', { name: 'Sponsorship overview' }).waitFor();
  await page.locator('[data-tab="campaigns"]').click();
  await page.locator('.campaign-summary').getByRole('button', { name: 'Edit Brand Discovery Email' }).click();
  assert.equal(await page.getByLabel('Budget (₹)', { exact: true }).inputValue(), '50000');
  await page.keyboard.press('Escape');
  checks.push('Campaign summary and full metrics, keyboard details, labeled forms and saved edits after reload work.');

  await page.locator('[data-tab="pipeline"]').click();
  await page.getByLabel('Stage', { exact: true }).selectOption('partner_confirmed');
  assert.equal(await page.locator('main tbody tr').count(), 24);
  await page.locator('[data-tab="brands"]').click();
  await page.getByRole('searchbox', { name: 'Search brands' }).fill('ZZ-no-brand');
  await page.getByText('No brands match these filters.').waitFor();
  await page.getByRole('searchbox', { name: 'Search brands' }).fill('');
  await page.locator('[data-tab="tasks"]').click();
  await page.getByRole('button', { name: /New task/ }).click();
  await page.getByLabel('Title', { exact: true }).fill('QA follow-up');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('QA follow-up', { exact: true }).waitFor();
  await page.locator('[data-tab="plan"]').click();
  await page.getByRole('button', { name: 'Stretch' }).click();
  assert.ok(await page.getByRole('heading', { name: 'Streams (stretch)' }).isVisible());
  await page.locator('[data-tab="data"]').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Campaign funnel CSV' }).click();
  assert.match((await download).suggestedFilename(), /^funnels_.*\.csv$/);
  checks.push('Pipeline filter, brand search and empty state, task creation, planning scenario toggle and CSV export work.');

  await page.route('**/api/chat', async (route) => {
    assert.equal(route.request().method(), 'POST');
    const body = route.request().postDataJSON();
    assert.equal(body.messages.at(-1).content, 'How are we tracking vs target?');
    await route.fulfill({ json: {
      reply: '**Confirmed partnerships:** 24 of 28.',
      as_of: '2025-04-20',
      tool_trace: [{ tool: 'get_summary', args: {}, summary: 'Dashboard KPIs' }],
      pending_actions: [{ id: 'qa-copilot', action: 'create_task', summary: 'Follow up with warm leads', payload: {title:'Follow up with warm leads', owner_name:'Riya Kapoor', priority:'medium', status:'todo'} }],
    } });
  });
  await page.locator('#toggleChat').click();
  await page.getByText('Suggested questions', { exact: true }).click();
  await page.getByRole('button', { name: 'How are we tracking vs target?' }).click();
  await page.getByText('24 of 28.', { exact: false }).last().waitFor();
  await page.getByText('Data used: 1 tool call', { exact: false }).click();
  assert.ok(await page.getByText('Dashboard KPIs', { exact: false }).isVisible());
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByText('confirmed & saved', { exact: true }).waitFor();
  await page.screenshot({ path: folder + '/desktop-after-copilot-response.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.locator('[data-tab="tasks"]').click();
  assert.ok(await page.getByText('Follow up with warm leads', { exact: true }).isVisible());
  checks.push('Copilot sends the expected POST, renders an answer and tool trace, and saves a confirmed proposal. Model response simulated.');

  console.log(checks.join('\n'));
  await page.close();
} finally {
  await writeFile(folder + '/checks.txt', checks.join('\n') + '\n\n' + JSON.stringify(measurements, null, 2));
  await browser.close();
}