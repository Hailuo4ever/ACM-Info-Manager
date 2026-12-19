import { test, expect, type Locator, type Page } from '@playwright/test'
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
async function choose(page: Page, label: string, option: string, scope: Page | Locator = page) {
  const control = scope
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
test('切回登录页保留账号密码，日期和截止时间限制四位年份', async ({ browser }) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-login-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const page = await browser.newPage({ locale: 'zh-CN' })
  try {
    await page.goto(url + '/login')
    const account = page.getByLabel('账号', { exact: true })
    const secret = page.locator('[type=password]')
    await account.fill('admin')
    await secret.fill(password)
    const session = page.waitForResponse('**/api/admin/session')
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await session
    await expect(account).toHaveValue('admin')
    await expect(secret).toHaveValue(password)
    await page.locator('button[type=submit]').click()
    await button(page, '新建比赛').click()
    await expect(page.getByRole('dialog')).not.toContainText('报销类别')
    await expect(page.getByRole('dialog')).toContainText('奖项预设')
    await page.getByLabel('比赛名称').fill('校赛')
    const date = page.locator('input[type=date]')
    await date.fill('2024-08-09')
    await date.focus()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('20265')
    await expect(date).toHaveValue(/^2026-/)
    await date.fill('12345-08-09')
    await expect(date).toHaveValue(/^2026-/)
    await save(page)
    await page.getByRole('tab', { name: '收集入口' }).click()
    const deadlines = page.locator('input[type=datetime-local]')
    await expect(deadlines).toHaveCount(2)
    for (const deadline of await deadlines.all()) {
      await expect(deadline).toHaveAttribute('max', '9999-12-31T23:59')
      await deadline.fill('2026-12-31T10:05')
      await expect(deadline).toHaveValue('2026-12-31T10:05')
      await deadline.fill('20265-01-01T10:20')
      await expect(deadline).toHaveValue('2026-12-31T10:05')
    }
  } finally {
    await page.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('相同队名按成员区分、批量报名按队选老师、比赛可同时选择多个分组', async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-rosters-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  const nav = page.getByRole('navigation')
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`${url}/api/admin/${path}`, { headers: { 'x-club': '1' }, data })
    expect(res.ok(), path).toBe(true)
    return res.json()
  }
  try {
    await page.goto(url)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.locator('[type=password]').fill(password)
    await page.locator('button[type=submit]').click()
    await expect(nav).toBeVisible()
    const { id: a } = await post('members/save', { name: '林一', number: '2026001' })
    const { id: b } = await post('members/save', { name: '周二', number: '2026002' })
    const { id: c } = await post('members/save', { name: '陈三', number: '2026003' })
    await post('members/save', { name: '张四', number: '2026004' })
    await post('teachers/save', { name: '赵老师' })
    await post('teachers/save', { name: '王老师' })
    await post('teams', { name: '同名队', people: [a, b] })
    await post('teams', { name: '同名队', people: [c] })
    await post('teams', { name: '临时队', people: [c] })
    const { id: tag } = await post('contest-tags', { name: '邀请赛', color: 'green' })
    await post('contests', { name: '另一场比赛', tagIds: [tag] })
    await nav.getByText('队伍管理').click()
    await page.getByLabel('搜索队伍').fill('2026001 周二')
    await expect(page.getByRole('row').filter({ hasText: '同名队' })).toHaveCount(1)
    await button(page, '复制新建').click()
    await page.getByLabel('队伍名称').fill('同阵容新队名')
    await save(page)
    await expect(button(page, '同阵容新队名')).toBeVisible()
    const copied = page.getByRole('row').filter({ hasText: '同阵容新队名' })
    await copied.getByText('同阵容新队名', { exact: true }).click()
    await button(page, '编辑队伍').click()
    await choose(page, '队员', '张四')
    await save(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.ant-drawer-content')).toBeHidden()
    await expect(copied).toContainText('张四')
    await nav.getByText('比赛管理').click()
    await page.getByRole('button', { name: /新建比赛/ }).click()
    const contestName = page.getByRole('dialog', { name: '新建比赛' }).getByLabel('比赛名称')
    await contestName.fill('沈阳程序设计赛')
    await choose(page, '比赛分组', '邀请赛')
    await page.locator('.contest-tag-field').getByText('管理分组').click()
    await button(page, '新建分组').click()
    await page.getByLabel('分组名称').fill('东北赛区')
    await page.getByRole('radio', { name: '紫色' }).check()
    const editor = page.getByRole('dialog', { name: '新建分组' })
    await editor.getByText('保存', { exact: true }).click()
    await expect(editor).toBeHidden()
    const tags = page.getByRole('dialog', { name: '比赛分组' })
    await expect(tags).toContainText('东北赛区')
    const orderSaved = page.waitForResponse('**/api/admin/contest-tags/reorder')
    await button(page, '拖动分组 东北赛区').dragTo(button(page, '拖动分组 邀请赛'))
    expect((await orderSaved).ok()).toBe(true)
    await expect(tags.locator('.tag-management-row .ant-tag')).toHaveText(['东北赛区', '邀请赛'])
    await expect(tags.locator('.tag-management-list')).toHaveAttribute('aria-busy', 'false')
    await page.keyboard.press('Escape')
    await expect(tags).toBeHidden()
    await expect(page.locator('.contest-tag-field')).toContainText('东北赛区')
    await expect(contestName).toHaveValue('沈阳程序设计赛')
    await save(page)
    await expect(page.locator('.contest-tags .ant-tag')).toHaveText(['东北赛区', '邀请赛'])
    await page.reload()
    await expect(page.locator('.contest-tags .ant-tag')).toHaveText(['东北赛区', '邀请赛'])
    const contest = new URL(page.url()).pathname.split('/').at(-1)
    await page.getByRole('tab', { name: '参赛名单' }).click()
    await button(page, '添加参赛队伍').click()
    await choose(page, '参赛队伍', '同名队　陈三')
    await choose(page, '参赛队伍', '同名队　林一')
    const forms = page.locator('.entry-team')
    await expect(forms).toHaveCount(2)
    await expect(forms.first()).toContainText('陈三')
    await expect(page.getByLabel('本场队名')).toHaveCount(0)
    for (const [member, teacher] of [
      ['林一', '赵老师'],
      ['陈三', '王老师'],
    ]) {
      await forms.filter({ hasText: member }).locator('.ant-select').click()
      await page.locator('.ant-select-dropdown:visible').getByText(teacher, { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
    }
    await page.screenshot({ path: testInfo.outputPath('team-signup.png') })
    await save(page)
    await expect(page.locator('.team-card').filter({ hasText: '陈三' })).toContainText('王老师')
    await expect(page.locator('.team-card').filter({ hasText: '林一' })).toContainText('赵老师')
    const teamCard = page.locator('.team-card').filter({ hasText: '陈三' })
    for (const [name, option] of [
      ['临时队', '临时队'],
      ['同名队', '同名队 · 陈三'],
    ]) {
      await teamCard.getByText('编辑参赛信息').click()
      await choose(page, '更换参赛队伍', option)
      await save(page)
      await expect(teamCard).toContainText(name)
      await expect(teamCard).toContainText('王老师')
    }
    await page.locator('.team-card').filter({ hasText: '林一' }).getByText('编辑参赛信息').click()
    await expect(page.getByRole('dialog').getByLabel('本场队名')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toContainText('赵老师')
    await save(page)
    await nav.getByText('比赛管理').click()
    await expect(page.locator('.meeting')).toHaveCount(2)
    await button(page, '筛选分组 东北赛区').click()
    await button(page, '筛选分组 邀请赛').click()
    await expect(page.locator('.meeting')).toHaveCount(1)
    await page.setViewportSize({ width: 360, height: 780 })
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('tag-filter.png'), fullPage: true })
    await page.setViewportSize({ width: 1280, height: 850 })
    await nav.getByText('社员管理').click()
    await button(page, '林一').click()
    await button(page, '标记退役').click()
    await expect(button(page, '恢复现役')).toBeVisible()
    await page.keyboard.press('Escape')
    await choose(page, '人员状态', '退役')
    await expect(button(page, '周二')).toHaveCount(0)
    await nav.getByText('队伍管理').click()
    const correction = page.getByRole('row').filter({ hasText: '陈三' }).filter({ hasText: '同名队' })
    await expect(correction.getByText('更正', { exact: true })).toHaveCount(0)
    await expect(correction.getByText('删除', { exact: true })).toHaveCount(1)
    await correction.getByText('同名队', { exact: true }).click()
    await button(page, '更正队伍').click()
    const form = page.getByRole('dialog', { name: '更正队伍' })
    await expect(form).toContainText('沈阳程序设计赛')
    await expect(form).toContainText('未交件')
    await choose(page, '队员', '张四')
    await button(page, '确认更正').click()
    await expect(form).toContainText('请填写此项')
    await form.getByLabel('更正原因').fill('原名单漏填张四')
    await button(page, '确认更正').click()
    await expect(form).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.locator('.ant-drawer-content')).toBeHidden()
    await expect(correction).toContainText('张四')
    const retired = page.getByRole('row').filter({ hasText: '林一（退役）' }).filter({ hasText: '同名队' })
    await retired.getByText('同名队', { exact: true }).click()
    await expect(page.locator('.ant-drawer-content')).toContainText('沈阳程序设计赛')
    await expect(page.locator('.ant-drawer-content')).toContainText('赵老师')
    await post(`contests/${contest}/collection`, {
      slug: 'same-name',
      expenses: { mode: '开放' },
      awards: { mode: '开放' },
    })
    await page.goto(url + '/s/same-name')
    await page.setViewportSize({ width: 360, height: 780 })
    await choose(page, '我的队伍', '同名队 · 林一、周二')
    await choose(page, '我的姓名', '周二')
    await expectFits(page)
    await page.getByRole('button', { name: /提交获奖证书/ }).click()
    await choose(page, '获得奖项', '金奖')
    await page
      .getByLabel('上传证书')
      .setInputFiles({ name: '原证书.pdf', mimeType: 'application/pdf', buffer: await page.pdf() })
    await expect(page.getByText(/^证书_[a-z0-9]{10}.pdf$/)).toBeVisible()
    await button(page, '确认提交').click()
    await expect(page.getByText('提交成功')).toBeVisible()
    const receipt = (await page.locator('.ant-typography').innerText()).match(/\/r\/[0-9a-f]{64}/)![0]
    await page.goto(url + '/teams')
    await page.getByLabel('搜索队伍').fill('同名队 林一')
    await button(page, '同名队').click()
    await button(page, '更正队伍').click()
    await expect(form).toContainText('名单锁定')
    await expect(form.getByRole('combobox')).toHaveCount(0)
    await form.getByLabel('队伍名称').fill('一次通过')
    await form.getByLabel('更正原因').fill('报名时队名录错')
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('team-correction.png'), animations: 'disabled' })
    await button(page, '确认更正').click()
    await expect(form).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.locator('.ant-drawer-content')).toBeHidden()
    await page.getByLabel('搜索队伍').clear()
    await expect(button(page, '一次通过')).toBeVisible()
    await page.goto(url + receipt)
    await expect(page.getByText(/_一次通过_全队_金奖_M/)).toBeVisible()
    await page.goto(url + '/teams')
    await page.getByLabel('搜索队伍').fill('一次通过')
    await button(page, '删除').click()
    const confirmation = page.getByRole('dialog', { name: /删除队伍「一次通过」/ })
    await expect(confirmation).toContainText('1 个文件')
    await expect(confirmation).toContainText('个人材料')
    await button(page, '取消').click({ trial: true })
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('delete-team.png'), animations: 'disabled' })
    await button(page, '取消').click()
    await expect(confirmation).toBeHidden()
    await expect(button(page, '一次通过')).toBeVisible()
    await button(page, '删除').click()
    await button(page, '确认删除').click()
    await expect(page.getByText('没有符合条件的队伍')).toBeVisible()
    await page.reload()
    await expect(button(page, '同名队')).toBeVisible()
    await expect(button(page, '一次通过')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('社员和老师卡片仅显示常用资料，详情可编辑并保存', async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-directory-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  try {
    await page.goto(url)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.locator('[type=password]').fill(password)
    await page.locator('button[type=submit]').click()
    await expect(page.getByRole('navigation')).toBeVisible()
    for (const kind of ['members', 'teachers']) {
      const teacher = kind === 'teachers'
      const name = teacher ? '周老师' : '陈一'
      const number = teacher ? 'T0103' : '2026001'
      const field = teacher ? '学历' : '班级'
      const value = teacher ? '博士' : '计算机2601'
      const phone = '13900000001'
      for (const data of [
        { name, number, college: '计算机科学与技术学院', phone },
        { name: teacher ? '吴老师' : '张二' },
        { name: teacher ? '陈老师' : '林三', number: '003', college: '数学学院' },
      ]) {
        const res = await page.request.post(`${url}/api/admin/${kind}/save`, {
          headers: { 'x-club': '1' },
          data,
        })
        expect(res.ok()).toBe(true)
      }
      await page.setViewportSize({ width: teacher ? 360 : 1280, height: 800 })
      await page.goto(url + '/' + kind)
      await expect(page.getByRole('article')).toHaveCount(3)
      const card = page.getByRole('article', { name, exact: true })
      await expect(card).toContainText(number)
      await expect(card).toContainText('计算机科学与技术学院')
      await expect(page.getByText(/待补资料|未填写|编辑档案|13900000001/)).toHaveCount(0)
      await expectFits(page)
      await card.getByRole('button', { name: '详细信息' }).click()
      const drawer = page.locator('.ant-drawer-content')
      await expect(drawer).toContainText(phone)
      await expectFits(page)
      await button(page, '编辑档案').click({ trial: true })
      await page.screenshot({ path: testInfo.outputPath(kind + '-details.png'), animations: 'disabled' })
      await button(page, '编辑档案').click()
      await page.getByLabel(field, { exact: true }).fill(value)
      await save(page)
      await expect(drawer).toContainText(value)
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await page.reload()
      await expect(card).toContainText(value)
      await page.screenshot({
        path: testInfo.outputPath(kind + '.png'),
        fullPage: true,
        animations: 'disabled',
      })
      await page.getByPlaceholder(/搜索姓名、学院/).fill(number)
      await expect(page.getByRole('article')).toHaveCount(1)
    }
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('管理员建赛、编队、开放入口，队员手机交件，跨设备补件后管理员核定金额', async ({
  page,
  browser,
}, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-browser-'))
  const password = randomUUID()
  const app = await build(dir, password, false, async () => {
    throw new TypeError('识别暂不可用')
  })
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
    await expect(page.getByRole('heading', { name: '审核中心' })).toBeVisible()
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
    await nav.getByText('队伍管理').click()
    await button(page, '新建队伍').click()
    await page.getByLabel('队伍名称').fill('编译通过')
    await choose(page, '队员', '测试队员')
    await expect(page.getByRole('dialog').getByLabel('指导老师')).toHaveCount(0)
    await save(page)
    await expect(button(page, '编译通过')).toBeVisible()
    await expectFits(page)
    await nav.getByText('比赛管理').click()
    await page.getByRole('button', { name: /新建比赛/ }).click()
    await page.getByLabel('比赛名称').fill('秋季程序设计校赛')
    await page.getByRole('combobox', { name: '主办单位' }).fill('示例竞赛组委会')
    await page.getByRole('combobox', { name: '竞赛级别' }).fill('省部级')
    await page.keyboard.press('Escape')
    await save(page)
    await expect(page.getByText(/示例竞赛组委会/)).toBeVisible()
    await expect(page.locator('.contest-facts')).toContainText('省部级')
    await page.getByLabel('上传比赛附件').setInputFiles(example('邀请函'))
    await expect(page).toHaveURL(/\/contests\/[0-9a-z]{16}$/)
    const serial = new URL(page.url()).pathname.split('/').at(-1)!
    await page.getByRole('button', { name: /^[0-9a-z]{16}_比赛附件_[a-z0-9]{10}\.pdf$/ }).click()
    await expect(page.getByRole('dialog').getByTitle('PDF 原件')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('tab', { name: '参赛名单' }).click()
    await button(page, '添加参赛队伍').click()
    await choose(page, '参赛队伍', '编译通过')
    await choose(page, '指导老师', '测试老师')
    await save(page)
    await expect(page.getByRole('heading', { name: '编译通过' })).toBeVisible()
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
    await mobile.route('**/api/public/s/acm-autumn', (route) => route.abort('failed'), { times: 1 })
    await mobile.goto(url + '/s/acm-autumn')
    await button(mobile, '重新加载').tap()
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
    await expect(mobile.getByText('请添加付款截图')).toBeVisible()
    await mobile.getByLabel('申报金额（元）').fill('101.25')
    await mobile.getByLabel('上传发票').setInputFiles([example('发票一'), example('发票二')])
    const staged = mobile.getByRole('button', { name: /^发票_[0-9a-z]{10}\.pdf$/ })
    await expect(staged).toHaveCount(2)
    const [firstInvoice, secondInvoice] = await staged.allInnerTexts()
    expect(firstInvoice).not.toBe(secondInvoice)
    await expect(button(mobile, '重试识别')).toBeVisible()
    await expect(mobile.getByLabel('补充说明（必填）')).toBeVisible()
    await button(mobile, '移除' + firstInvoice).tap()
    await expect(button(mobile, firstInvoice)).toHaveCount(0)
    await button(mobile, '撤销移除').tap()
    await expect(button(mobile, firstInvoice)).toBeVisible()
    await button(mobile, '返回').tap()
    await expect(mobile.getByRole('button', { name: /继续填写报销材料/ })).toBeVisible()
    await mobile.reload()
    await choose(mobile, '我的队伍', '编译通过')
    await choose(mobile, '我的姓名', '测试队员')
    await mobile.getByRole('button', { name: /继续填写报销材料/ }).tap()
    await button(mobile, secondInvoice).tap()
    const modal = mobile.getByRole('dialog')
    await expect(modal.locator('canvas')).toBeVisible()
    await button(mobile, '下一页').tap()
    await expect(modal.locator('canvas[aria-label*="第 2 页"]')).toBeVisible()
    await button(mobile, '放大').tap()
    await expect(modal.locator('canvas')).toHaveJSProperty('hidden', false)
    await expectFits(mobile)
    await modal.locator('.ant-modal-close').tap()
    await expect(mobile.getByLabel('申报金额（元）')).toHaveValue('101.25')
    await mobile.getByLabel('上传付款截图').setInputFiles([example('付款凭证'), example('订单'), image])
    await expect(mobile.getByRole('button', { name: /^付款截图_[a-z0-9]{10}\.pdf$/ })).toHaveCount(2)
    const stagedImage = /^付款截图_[a-z0-9]{10}\.png$/
    await mobile.getByRole('button', { name: stagedImage }).tap()
    await expect(modal.getByAltText(stagedImage)).toBeVisible()
    await modal.locator('.ant-modal-close').tap()
    expect(mobile.context().pages()).toHaveLength(1)
    await expectFits(mobile)
    await button(mobile, '确认提交').tap()
    await expect(mobile.getByText('请填写补充说明，说明识别差异和实际情况')).toBeVisible()
    const explanation = '两张报名费发票合计 101.25 元，支付凭证附订单明细。'
    await mobile.getByLabel('补充说明（必填）').fill(explanation)
    await mobile.screenshot({ path: testInfo.outputPath('submission.png'), fullPage: true })
    const expenseResponse = mobile.waitForResponse('**/api/public/s/acm-autumn/expenses')
    await button(mobile, '确认提交').click()
    await expect(mobile.getByText('提交成功')).toBeVisible()
    const expenseId = (await (await expenseResponse).json()).id
    expect(expenseId).toMatch(/^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{16}$/)
    const expenseName = `${serial}_编译通过_测试队员_报名费_M${expenseId}_`
    const supplementName = expenseName + '付款截图04.pdf'
    const appendedName = expenseName + '付款截图05.pdf'
    const token = (await mobile.locator('.ant-typography').innerText()).match(/\/r\/[0-9a-f]{64}/)![0]
    await button(mobile, '继续提交下一组').click()
    await expect(mobile.getByRole('button', { name: /提交报销材料/ })).toBeVisible()
    await mobile.getByRole('button', { name: /提交获奖证书/ }).click()
    await choose(mobile, '获得奖项', '金奖')
    await mobile.getByLabel('获奖时间（选填）').fill('2026-11-02')
    await mobile.getByLabel('上传证书').setInputFiles(example('团队获奖'))
    await expect(mobile.getByText(/^证书_[a-z0-9]{10}\.pdf$/)).toBeVisible()
    const awardResponse = mobile.waitForResponse('**/api/public/s/acm-autumn/awards')
    await button(mobile, '确认提交').click()
    const awardId = (await (await awardResponse).json()).id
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
    await expect(page.getByText('队员补充说明', { exact: true })).toBeVisible()
    await expect(page.getByText(explanation)).toBeVisible()
    await expect(page.getByTitle('PDF 原件')).toBeVisible()
    await expect(page.getByText('可信小计与申报差额')).toHaveCount(0)
    await button(page, '下一份附件').click()
    await expect(page.getByRole('button', { name: /发票02\.pdf$/ })).toHaveAttribute('aria-pressed', 'true')
    await button(page, '上一份附件').click()
    await page.getByText(expenseName + '付款截图03.png', { exact: true }).click()
    await expect(page.getByAltText(expenseName + '付款截图03.png')).toBeVisible()
    await page.getByText(expenseName + '发票02.pdf', { exact: true }).click()
    await expect(page.getByTitle('PDF 原件')).toBeVisible()
    await expect(page.getByRole('button', { name: /发票02\.pdf$/ })).toHaveAttribute('aria-pressed', 'true')
    expect(page.context().pages()).toHaveLength(1)
    await expect(
      page.getByText('发票与付款截图文件相同，请核对付款截图', { exact: true }).last(),
    ).toBeVisible()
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
    await other.route(
      '**/api/public/receipts/open',
      (route) => route.fulfill({ status: 503, json: { message: '暂时离线' } }),
      { times: 1 },
    )
    await other.goto(url + token)
    await button(other, '重新加载').click()
    await button(other, expenseName + '发票01.pdf').click()
    await expect(other.getByRole('dialog').getByTitle('PDF 原件')).toBeVisible()
    await other.keyboard.press('Escape')
    await expect(other.getByRole('dialog')).toHaveCount(0)
    expect(other.context().pages()).toHaveLength(1)
    await button(other, '追加补件').click()
    await other.getByLabel('上传付款截图').setInputFiles(example('补交车票'))
    await expect(other.getByText(/^付款截图_[a-z0-9]{10}\.pdf$/)).toBeVisible()
    await button(other, '返回').click()
    await button(other, '继续补件').click()
    await expect(other.getByText(/^付款截图_[a-z0-9]{10}\.pdf$/)).toBeVisible()
    await other.getByLabel('补充说明（必填）').fill('本次补件与之前的发票为同一份文件。')
    await button(other, '提交补件').click()
    await expect(other.getByText('补件已提交')).toBeVisible()
    await expect(other.getByText('待核对')).toHaveCount(2)
    await button(page, '刷新').click()
    await button(page, '查看核对').click()
    await expect(page.getByText(supplementName, { exact: true })).toBeVisible()
    await button(page, '追加附件').click()
    await page.getByLabel('上传付款截图').setInputFiles(example('管理员添加'))
    await expect(page.getByText(/^付款截图_[0-9a-z]{10}\.pdf$/)).toBeVisible()
    await button(page, '保存附件').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await button(page, '查看核对').click()
    await expect(page.getByText(appendedName, { exact: true })).toBeVisible()
    await page.getByLabel('核定金额（元）').fill('100.001')
    await button(page, '确认材料').click()
    await expect(page.getByLabel('核定金额（元）')).toBeFocused()
    await expect(page.getByText('请填写有效金额，最多两位小数')).toBeVisible()
    await page.getByLabel('核定金额（元）').fill('100.00')
    await button(page, '确认材料').click()
    await expect(page.getByRole('tabpanel', { name: '报销材料' }).getByText('已确认')).toBeVisible()
    await page.getByRole('tab', { name: '获奖证书' }).click()
    await button(page, '查看核对').click()
    await expect(
      page.getByText(`${serial}_编译通过_全队_金奖_M${awardId}_证书01.pdf`, { exact: true }),
    ).toBeVisible()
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
    await expect(page.getByRole('table', { name: '学生获奖统计明细' }).getByRole('cell')).toHaveCount(7)
    await button(page, '查看完整明细').click()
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
        await expect(page.getByText(/^发票_[0-9a-z]{10}\.pdf$/)).toBeVisible()
        await page.getByLabel('上传付款截图').setInputFiles(example('代录凭证'))
      }
      await expect(
        page.getByText(award ? /^证书_[0-9a-z]{10}\.pdf$/ : /^付款截图_[0-9a-z]{10}\.pdf$/),
      ).toBeVisible()
      await button(page, '确认提交').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(
        page.getByRole('tabpanel', { name: tab }).getByText(award ? '测试老师' : '¥27.50', { exact: true }),
      ).toBeVisible()
    }
    await nav.getByText('比赛管理').click()
    await expect(page.locator('.meeting').getByText('秋季程序设计校赛')).toBeVisible()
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
    await expect(page.getByText(appendedName, { exact: true })).toBeVisible()
    await page.setViewportSize({ width: 360, height: 800 })
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('review-mobile.png'), animations: 'disabled' })
    await button(page, '确认材料').click()
    await expect(page.getByText('暂无待核对的报销材料')).toBeVisible()
    await nav.getByText('社员管理').click()
    await expectFits(page)
    await nav.getByText('系统设置').click()
    await page.getByRole('tab', { name: '存储管理' }).click()
    await expect(page.getByRole('heading', { name: '存储管理' })).toBeVisible()
    await page.getByLabel('搜索文件').fill(supplementName)
    await page.getByRole('checkbox', { name: '选择 ' + supplementName }).check()
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('storage-mobile.png'), fullPage: true })
    await button(page, '删除所选').click()
    await expect(page.getByRole('dialog')).toContainText(supplementName)
    await button(page, '取消').click()
    await page.setViewportSize({ width: 1280, height: 900 })
    await button(page, '删除所选').click()
    await button(page, '确认删除').click()
    await expect(page.getByText('没有符合条件的文件')).toBeVisible()
    await page.getByLabel('搜索文件').clear()
    await expectFits(page)
    await page.screenshot({
      path: testInfo.outputPath('storage.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await other.reload()
    await expect(other.getByText(supplementName + ' · 原件已清理')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await mobile.close()
    await other.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('多份报销分别选类别，打车费补齐行程单后共用一张回执', async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-expenses-'))
  const password = randomUUID()
  const app = await build(dir, password, false, async () => ({ invoices: [], missed: [] }))
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  async function post(path: string, data: object) {
    const response = await page.request.post(url + '/api/' + path, { headers: { 'x-club': '1' }, data })
    expect(response.ok(), path).toBe(true)
    return response.json()
  }
  try {
    await post('auth/login', { login: 'admin', password })
    const { id: member } = await post('admin/members/save', { name: '林一' })
    const { id } = await post('admin/contests', { name: '高校算法赛', solo: true })
    await post(`admin/contests/${id}/registrations`, { members: [member] })
    await post(`admin/contests/${id}/collection`, {
      slug: 'expenses',
      expenses: { mode: '开放' },
      awards: {},
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url + '/s/expenses')
    await choose(page, '我的姓名', '林一')
    await page.getByRole('button', { name: /提交报销材料/ }).click()
    const groups = page.locator('.expense-group')
    const first = groups.first()
    const second = groups.nth(1)
    await choose(page, '费用类别', '报名费', first)
    await first.getByLabel('申报金额（元）').fill('150')
    await expect(first.getByLabel('上传行程单')).toHaveCount(0)
    await page.getByRole('button', { name: /再添加一份/ }).click()
    await expect(second).toContainText('选择类别')
    await choose(page, '费用类别', '打车费', second)
    await second.getByLabel('申报金额（元）').fill('32.50')
    await expect(page.locator('.expense-controls')).toContainText('¥182.50')
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('two-expenses.png'), fullPage: true })
    const pdf = await page.pdf()
    async function upload(group: Locator, kind: string) {
      const input = group.getByLabel('上传' + kind)
      await input.setInputFiles({ name: kind + '.pdf', mimeType: 'application/pdf', buffer: pdf })
      await expect(group.getByRole('button', { name: new RegExp('^' + kind + '_') })).toBeVisible()
      await expect(input).toBeEnabled()
    }
    for (const group of [first, second]) {
      await upload(group, '发票')
      await upload(group, '付款截图')
      await group.getByLabel('补充说明（必填）').fill('测试附件，金额已人工核对')
    }
    await button(page, '确认提交').click()
    await expect(second.getByText('请添加行程单')).toBeVisible()
    await expect(first.getByRole('alert')).toHaveCount(0)
    await upload(second, '行程单')
    await button(page, '确认提交').click()
    await expect(page.getByText(/已提交 2 份报销材料/)).toBeVisible()
    await page.getByRole('link', { name: /查看我的提交记录/ }).click()
    await expect(page.getByText('待核对')).toHaveCount(2)
    const taxi = page.locator('.ant-card').filter({ hasText: '打车费' })
    await expect(taxi).toContainText('¥32.50')
    await expect(taxi).toContainText('行程单01.pdf')
    await expect(page.locator('.ant-card').filter({ hasText: '报名费' })).toContainText('¥150.00')
    await expectFits(page)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('个人赛直接报名、手机提交个人证书，确认删除后回执和文件一起失效', async ({
  page,
  browser,
}, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-individual-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const mobile = await browser.newPage({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  })
  const errors: Error[] = []
  for (const p of [page, mobile]) p.on('pageerror', (err) => errors.push(err))
  try {
    await page.goto(url)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.locator('[type=password]').fill(password)
    await page.locator('button[type=submit]').click()
    const nav = page.getByRole('navigation')
    await nav.getByText('社员管理').click()
    for (const name of ['林一', '周二']) {
      await button(page, '添加社员').click()
      await page.getByLabel('姓名', { exact: true }).fill(name)
      await save(page)
    }
    await nav.getByText('比赛管理').click()
    await page.getByRole('button', { name: /新建比赛/ }).click()
    await page.getByLabel('比赛名称').fill('个人程序设计赛')
    await page.getByRole('checkbox', { name: '个人赛' }).check()
    await save(page)
    await page.getByRole('tab', { name: '参赛名单' }).click()
    await button(page, '添加参赛人').click()
    await choose(page, '参赛人', '林一')
    await choose(page, '参赛人', '周二')
    await save(page)
    await expect(page.getByRole('heading', { name: '林一' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '周二' })).toBeVisible()
    await expect(page.getByText('团队证书')).toHaveCount(0)
    await page.setViewportSize({ width: 320, height: 780 })
    await expectFits(page)
    await page.screenshot({ path: testInfo.outputPath('individuals.png'), fullPage: true })
    await page.setViewportSize({ width: 1280, height: 850 })
    await page.getByRole('tab', { name: '收集入口' }).click()
    await page.getByLabel(/短地址/).fill('solo-final')
    await page
      .locator('.ant-select')
      .filter({ has: page.locator('#awards_mode') })
      .click()
    await page.locator('.ant-select-dropdown:visible [title="开放"]').click()
    await button(page, '保存入口设置').click()
    await expect(page.getByText('打开收集页')).toHaveAttribute('href', url + '/s/solo-final')
    await mobile.emulateMedia({ reducedMotion: 'reduce' })
    await mobile.goto(url + '/s/solo-final')
    await choose(mobile, '我的姓名', '林一')
    await expect(mobile.getByLabel('我的队伍')).toHaveCount(0)
    await expectFits(mobile)
    await mobile.screenshot({ path: testInfo.outputPath('individual-entry.png'), fullPage: true })
    await mobile.getByRole('button', { name: /提交获奖证书/ }).click()
    await expect(mobile.getByLabel('获奖对象')).toHaveCount(0)
    await choose(mobile, '获得奖项', '金奖')
    await mobile
      .getByLabel('上传证书')
      .setInputFiles({ name: '测试证书.pdf', mimeType: 'application/pdf', buffer: await page.pdf() })
    await expect(mobile.getByText(/^证书_[a-z0-9]{10}\.pdf$/)).toBeVisible()
    await button(mobile, '确认提交').click()
    await mobile.getByRole('link', { name: /查看我的提交记录/ }).click()
    await expect(mobile.getByText(/林一　私密回执/)).toBeVisible()
    await expect(mobile.getByText(/_林一_金奖_M[0-9a-z]{16}_证书01/)).toBeVisible()
    await page.getByRole('tab', { name: '获奖证书' }).click()
    await expect(page.getByRole('columnheader', { name: '队伍' })).toHaveCount(0)
    await expect(button(page, '查看核对')).toBeVisible()
    await button(page, '删除比赛').click()
    const modal = page.getByRole('dialog')
    await expect(modal).toContainText('2 条参赛记录、1 组材料、1 张回执')
    await expect(modal).toContainText('1 个文件')
    await page.screenshot({ path: testInfo.outputPath('delete-contest.png'), animations: 'disabled' })
    await modal.getByRole('button', { name: '取消' }).click()
    await expect(modal).toBeHidden()
    await button(page, '删除比赛').click()
    await button(page, '永久删除比赛及文件').click()
    await expect(page).toHaveURL(url + '/contests')
    await expect(page.getByRole('heading', { name: '比赛管理' })).toBeVisible()
    await expect(page.getByText('个人程序设计赛', { exact: true })).toHaveCount(0)
    await mobile.reload()
    await expect(mobile.getByText('回执已失效或本机未保存')).toBeVisible()
    await mobile.goto(url + '/s/solo-final')
    await expect(mobile.getByText('收集链接已失效')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await mobile.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
