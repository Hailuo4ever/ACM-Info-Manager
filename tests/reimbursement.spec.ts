import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from '../apps/server/src/app.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function expectFits(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
async function save(page: Page) {
  const modal = page.locator('.ant-modal[role=dialog]')
  await modal.getByRole('button', { name: '保存', exact: true }).click()
  await expect(modal).toBeHidden()
}
async function choose(page: Page, label: string, option: string) {
  const control = page
    .locator('.ant-select')
    .filter({ has: page.getByRole('combobox', { name: new RegExp(`^([*] )?${label}$`) }) })
  const multiple = await control.evaluate((el) => el.classList.contains('ant-select-multiple'))
  await control.click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: option })
    .click()
  if (multiple) await page.keyboard.press('Escape')
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
}
test('管理员建赛、编队、开放入口，队员手机交件，跨设备补件后管理员核定金额', async ({
  page,
  browser,
}, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-browser-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const other = await browser.newPage()
  const errors: Error[] = []
  for (const p of [page, mobile, other]) p.on('pageerror', (err) => errors.push(err))
  try {
    await other.setContent(
      '<h1>ACM Test</h1><p>Sample material 101.25</p><h2 style="break-before:page">Details</h2>',
    )
    const pdf = await other.pdf({ format: 'A5' })
    const image = { name: '付款截图.png', mimeType: 'image/png', buffer: await other.screenshot() }
    const example = (name: string) => ({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: pdf })
    await page.goto(url)
    await expect(page.getByRole('heading', { name: '管理员登录' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: testInfo.outputPath('login.png'), animations: 'disabled' })
    await button(page, '切换到深色').press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.reload()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(button(page, '切换到浅色')).toBeVisible()
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('login-dark.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await button(page, '切换到浅色').click()
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.locator('[type=password]').fill(password)
    await page.locator('button[type=submit]').click()
    const nav = page.getByRole('navigation')
    await expect(page.getByRole('heading', { name: '比赛管理' })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('empty.png'), animations: 'disabled' })
    await nav.getByText('社员管理').click()
    await button(page, '添加社员').click()
    await expect(page.locator('.ant-modal .ant-form-item-label label')).toHaveText([
      '姓名',
      '学院',
      '学号',
      '班级',
      'QQ号',
      '手机号',
    ])
    await page.getByLabel('姓名', { exact: true }).fill('测试队员')
    await page.getByLabel('学号', { exact: true }).fill('0001')
    await save(page)
    await nav.getByText('指导老师').click()
    await button(page, '添加指导老师').click()
    await page.getByLabel('姓名', { exact: true }).fill('测试老师')
    await save(page)
    await nav.getByText('比赛管理').click()
    await page.getByRole('button', { name: /新建比赛/ }).click()
    await page.getByLabel('比赛名称').fill('秋季程序设计校赛')
    await page.getByRole('combobox', { name: '主办单位' }).fill('示例竞赛组委会')
    await page.getByRole('combobox', { name: '竞赛级别' }).fill('省部级')
    await page.keyboard.press('Escape')
    await save(page)
    await expect(page.getByText(/示例竞赛组委会/)).toBeVisible()
    await expect(page.locator('.contest-facts')).toContainText('省部级')
    await page.getByRole('tab', { name: '参赛队伍' }).click()
    await button(page, '新建队伍').click()
    await page.getByLabel('队伍名称').fill('编译通过')
    await choose(page, '队员', '测试队员')
    await choose(page, '指导老师', '测试老师')
    await save(page)
    await page.getByRole('tab', { name: '收集入口' }).click()
    await page.getByLabel(/短地址/).fill('acm-autumn')
    for (const id of ['#expenses_mode', '#awards_mode']) {
      await page
        .locator('.ant-select')
        .filter({ has: page.locator(id) })
        .click()
      await page.locator('.ant-select-dropdown:visible [title="开放"]').click()
      await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
    }
    await button(page, '保存入口设置').click()
    await expect(page.getByText('打开收集页')).toHaveAttribute('href', url + '/s/acm-autumn')
    await expect(page.locator('canvas')).toBeVisible()
    await button(page, '切换到深色').click()
    await page.screenshot({ path: testInfo.outputPath('link.png'), fullPage: true, animations: 'disabled' })
    await button(page, '切换到浅色').click()
    await page.setViewportSize({ width: 390, height: 844 })
    await expectFits(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mobile.emulateMedia({ reducedMotion: 'reduce' })
    await mobile.goto(url + '/s/acm-autumn')
    await button(mobile, '切换到深色').tap()
    await choose(mobile, '我的队伍', '编译通过')
    await choose(mobile, '我的姓名', '测试队员')
    await mobile.screenshot({ path: testInfo.outputPath('entry-dark.png'), fullPage: true })
    await mobile.getByRole('button', { name: /提交报销材料/ }).click()
    await choose(mobile, '费用类别', '报名费')
    await mobile.getByLabel('申报金额（元）').fill('0')
    await button(mobile, '确认提交').tap()
    await expect(mobile.getByText('申报金额须大于零')).toBeVisible()
    await expect(mobile.getByText('请添加发票')).toBeVisible()
    await expect(mobile.getByText('请添加凭证')).toBeVisible()
    await mobile.getByLabel('申报金额（元）').fill('101.25')
    await mobile.getByLabel('上传发票').setInputFiles([example('发票一'), example('发票二')])
    await expect(mobile.getByText('发票二.pdf')).toBeVisible()
    await button(mobile, '移除发票一.pdf').tap()
    await expect(button(mobile, '发票一.pdf')).toHaveCount(0)
    await button(mobile, '撤销移除').tap()
    await expect(button(mobile, '发票一.pdf')).toBeVisible()
    await button(mobile, '返回').tap()
    await expect(mobile.getByRole('button', { name: /继续填写报销材料/ })).toBeVisible()
    await mobile.reload()
    await choose(mobile, '我的队伍', '编译通过')
    await choose(mobile, '我的姓名', '测试队员')
    await mobile.getByRole('button', { name: /继续填写报销材料/ }).tap()
    await button(mobile, '发票二.pdf').tap()
    const modal = mobile.getByRole('dialog')
    await expect(modal.locator('canvas')).toBeVisible()
    await button(mobile, '下一页').tap()
    await expect(modal.locator('canvas[aria-label*="第 2 页"]')).toBeVisible()
    await button(mobile, '放大').tap()
    await expect(modal.locator('canvas')).toHaveJSProperty('hidden', false)
    await expectFits(mobile)
    await modal.locator('.ant-modal-close').tap()
    await expect(mobile.getByLabel('申报金额（元）')).toHaveValue('101.25')
    await mobile.getByLabel('上传凭证').setInputFiles([example('付款凭证'), example('订单'), image])
    await expect(mobile.getByText('订单.pdf')).toBeVisible()
    await button(mobile, image.name).tap()
    await expect(modal.getByAltText(image.name)).toBeVisible()
    await modal.locator('.ant-modal-close').tap()
    expect(mobile.context().pages()).toHaveLength(1)
    await expectFits(mobile)
    await mobile.screenshot({ path: testInfo.outputPath('submission.png'), fullPage: true })
    await button(mobile, '确认提交').click()
    await expect(mobile.getByText('提交成功')).toBeVisible()
    const token = (await mobile.locator('.ant-typography').innerText()).match(/\/r\/[0-9a-f]{64}/)![0]
    await button(mobile, '继续提交下一组').click()
    await expect(mobile.getByRole('button', { name: /提交报销材料/ })).toBeVisible()
    await mobile.getByRole('button', { name: /提交获奖证书/ }).click()
    await choose(mobile, '获得奖项', '金奖')
    await mobile.getByLabel('获奖时间（选填）').fill('2026-11-02')
    await mobile.getByLabel('上传证书').setInputFiles(example('团队获奖'))
    await expect(mobile.getByText('团队获奖.pdf')).toBeVisible()
    await button(mobile, '确认提交').click()
    await expect(mobile.locator('.ant-typography')).toContainText(token)
    await other.goto(url + '/s/acm-autumn')
    await choose(other, '我的队伍', '编译通过')
    await choose(other, '我的姓名', '测试队员')
    await expect(other.getByText(/本机提交记录/)).toHaveCount(0)
    await button(page, '刷新').click()
    await page.getByRole('tab', { name: '报销材料' }).click()
    const preview = page.waitForResponse((response) => response.url().includes('/api/admin/files/'))
    await button(page, '查看核对').click()
    const response = await preview
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toMatch(/^application\/pdf/)
    await expect(page.getByTitle('PDF 原件')).toBeVisible()
    await expect(page.getByText('可信小计与申报差额')).toHaveCount(0)
    await button(page, '下一份附件').click()
    await expect(page.getByRole('button', { name: /发票二.pdf/ })).toHaveAttribute('aria-pressed', 'true')
    await button(page, '上一份附件').click()
    await page.getByText(image.name, { exact: true }).click()
    await expect(page.getByAltText(image.name)).toBeVisible()
    await page.getByText('发票二.pdf', { exact: true }).click()
    await expect(page.getByTitle('PDF 原件')).toBeVisible()
    await expect(page.getByRole('button', { name: /发票二.pdf/ })).toHaveAttribute('aria-pressed', 'true')
    expect(page.context().pages()).toHaveLength(1)
    await expect(page.getByText('发票与凭证文件相同，请核对凭证', { exact: true }).last()).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: testInfo.outputPath('review.png'), animations: 'disabled' })
    await button(page, '修正识别').click()
    await page.getByLabel('价税合计（元）').fill('60.00')
    await page.getByLabel('发票号码').fill('00012345')
    await save(page)
    await expect(page.getByText(/人工修正/)).toBeVisible()
    await button(page, '要求补件').click()
    await page.getByLabel('补件原因').fill('补充车票')
    await save(page)
    await other.goto(url + token)
    await button(other, '发票一.pdf').click()
    await expect(other.getByRole('dialog').getByTitle('PDF 原件')).toBeVisible()
    await other.keyboard.press('Escape')
    await expect(other.getByRole('dialog')).toHaveCount(0)
    expect(other.context().pages()).toHaveLength(1)
    await button(other, '追加补件').click()
    await other.getByLabel('上传凭证').setInputFiles(example('补交车票'))
    await expect(other.getByText('补交车票.pdf')).toBeVisible()
    await button(other, '返回').click()
    await button(other, '继续补件').click()
    await expect(other.getByText('补交车票.pdf')).toBeVisible()
    await button(other, '确认提交').click()
    await expect(other.getByText('补件已提交')).toBeVisible()
    await expect(other.getByText('待核对')).toHaveCount(2)
    await button(page, '刷新').click()
    await button(page, '查看核对').click()
    await expect(page.getByText('补交车票.pdf')).toBeVisible()
    await button(page, '追加附件').click()
    await page.getByLabel('上传凭证').setInputFiles(example('管理员添加'))
    await expect(page.getByText('管理员添加.pdf')).toBeVisible()
    await button(page, '保存附件').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await button(page, '查看核对').click()
    await expect(page.getByText('管理员添加.pdf')).toBeVisible()
    await page.getByLabel('核定金额（元）').fill('100.001')
    await button(page, '确认材料').click()
    await expect(page.getByLabel('核定金额（元）')).toBeFocused()
    await expect(page.getByText('请填写有效金额，最多两位小数')).toBeVisible()
    await page.getByLabel('核定金额（元）').fill('100.00')
    await button(page, '确认材料').click()
    await expect(page.getByRole('tabpanel', { name: '报销材料' }).getByText('已确认')).toBeVisible()
    await page.getByRole('tab', { name: '获奖证书' }).click()
    await button(page, '查看核对').click()
    await expect(page.getByText('团队获奖.pdf')).toBeVisible()
    await expect(page.getByLabel('获奖时间')).toHaveValue('2026-11-02')
    await page.getByRole('combobox', { name: '获奖等级' }).fill('一等奖')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: '获奖等级' })).toHaveValue('一等奖')
    await page.getByLabel('证书编号').fill('TEST-0001')
    await button(page, '确认材料').click()
    await expect(page.getByRole('tabpanel', { name: '获奖证书' }).getByText('已确认')).toBeVisible()
    await expect(page.getByRole('cell', { name: '一等奖' })).toBeVisible()
    await button(page, '编辑获奖信息').click()
    await page.getByLabel('统计备注（选填）').fill('团队获奖')
    await save(page)
    await expect(page.getByText('一等奖', { exact: true })).toBeVisible()
    await page.getByRole('tab', { name: '汇总与导出' }).click()
    await expect(page.getByRole('heading', { name: '¥100.00' })).toBeVisible()
    await button(page, '获奖统计').click()
    await expect(page.getByRole('table', { name: '学生获奖统计明细' }).getByRole('cell')).toHaveCount(14)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
    await page.getByRole('button', { name: /复制数据/ }).click()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied.split('\t')).toEqual([
      '1',
      '1',
      '测试队员',
      '0001',
      '秋季程序设计校赛',
      '示例竞赛组委会',
      '省部级',
      '一等奖',
      '测试老师',
      '',
      '',
      '',
      '2026.11.2',
      '团队获奖',
    ])
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: /导出 Excel/ }).click()
    expect((await download).suggestedFilename()).toMatch(/获奖统计\.xlsx$/)
    await page.setViewportSize({ width: 360, height: 800 })
    await expectFits(page)
    await expect(page.locator('.ant-message-notice')).toHaveCount(0)
    await page.screenshot({
      path: testInfo.outputPath('statistics-mobile.png'),
      animations: 'disabled',
      fullPage: true,
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goBack()
    for (const award of [false, true]) {
      const tab = award ? '获奖证书' : '报销材料'
      await page.getByRole('tab', { name: tab }).click()
      await button(page, '管理员代录').click()
      await choose(page, '选择参赛队伍', '编译通过')
      if (award) {
        await choose(page, '获奖对象', '测试老师')
        await choose(page, '获得奖项', '优秀指导教师')
        await page.getByLabel('上传证书').setInputFiles(example('老师证书'))
      } else {
        await choose(page, '费用类别', '报名费')
        await page.getByLabel('申报金额（元）').fill('27.50')
        await page.locator('.ant-modal-close').click()
        await button(page, '继续填写').click()
        await expect(page.getByLabel('申报金额（元）')).toHaveValue('27.50')
        await page.getByLabel('上传发票').setInputFiles(example('代录发票'))
        await expect(page.getByText('代录发票.pdf')).toBeVisible()
        await page.getByLabel('上传凭证').setInputFiles(example('代录凭证'))
      }
      await expect(page.getByText(award ? '老师证书.pdf' : '代录凭证.pdf')).toBeVisible()
      await button(page, '确认提交').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(
        page.getByRole('tabpanel', { name: tab }).getByText(award ? '测试老师' : '¥27.50', { exact: true }),
      ).toBeVisible()
    }
    await nav.getByText('比赛管理').click()
    await expect(page.getByText('秋季程序设计校赛')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('contests.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 360, height: 800 })
    await expectFits(page)
    await page.screenshot({
      path: testInfo.outputPath('contests-mobile.png'),
      animations: 'disabled',
      fullPage: true,
    })
    await page.getByRole('link', { name: /报销材料待核对 1/ }).click()
    await expect(button(page, '查看核对')).toHaveCount(1)
    await expect(page.getByText('¥27.50', { exact: true })).toBeVisible()
    await page.reload()
    await expect(button(page, '查看核对')).toHaveCount(1)
    await page.getByRole('tab', { name: '获奖证书' }).click()
    await expect(button(page, '查看核对')).toHaveCount(2)
    await page.goBack()
    await expect(button(page, '查看核对')).toHaveCount(1)
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await expectFits(page)
    }
    await page.getByLabel('搜索材料').fill('测试队员以外')
    await expect(page.getByText('没有符合筛选条件的材料')).toBeVisible()
    expect(decodeURIComponent(page.url())).not.toContain('测试队员')
    await button(page, '清除筛选').click()
    await expect(button(page, '查看核对')).toHaveCount(2)
    await button(page, '查看核对').last().click()
    await button(page, '重新核对').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await choose(page, '按核对状态筛选', '待核对')
    await button(page, '查看核对').first().click()
    await page.getByLabel('管理备注').fill('请财务复核')
    await button(page, '下一组').click()
    await button(page, '继续核对').click()
    await expect(page.getByLabel('管理备注')).toHaveValue('请财务复核')
    await button(page, '确认并查看下一组').click()
    await expect(page.getByText('管理员添加.pdf')).toBeVisible()
    await page.setViewportSize({ width: 360, height: 800 })
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('review-mobile.png'), animations: 'disabled' })
    await button(page, '确认材料').click()
    await expect(page.getByText('暂无待核对的报销材料')).toBeVisible()
    await nav.getByText('社员管理').click()
    await expectFits(page)
    await nav.getByText('系统设置').click()
    await expectFits(page)
    expect(errors).toEqual([])
  } finally {
    await mobile.close()
    await other.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
