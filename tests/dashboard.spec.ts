import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from '../apps/server/src/app.ts'
import { localTime, randomId, type LineupData } from '../packages/shared/src/index.ts'

test('审核中心按比赛筛选并直达核对，搜索、快捷入口和深浅主题均可用', async ({ page, browser }) => {
  const dir = mkdtempSync(join(tmpdir(), 'acm-desk-'))
  const password = randomUUID()
  const app = await build(dir, password)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const admin = url + '/api/admin/'
  const headers = { 'x-club': '1' }
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  async function post(path: string, data: object) {
    const res = await page.request.post(admin + path, { headers, data })
    expect(res.ok(), await res.text()).toBe(true)
    return res.json()
  }
  async function shot(name: string) {
    await page.evaluate(() => document.fonts.ready)
    await page.mouse.move(0, 0)
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await expect(page.locator('.view-layer[inert]')).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true)
    await page.screenshot({ path: join('preview', name + '.png'), animations: 'disabled', fullPage: true })
  }
  const nav = page.getByRole('navigation')
  const heading = (name: string) => page.getByRole('heading', { name, exact: true })
  const tab = (name: string) => page.getByRole('tab', { name, exact: true })
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const size = (width: number) => page.setViewportSize({ width, height: width < 600 ? 844 : 980 })
  try {
    await size(1440)
    await page.goto(url)
    await expect(heading('管理员登录')).toBeVisible()
    await shot('B08-login')
    expect((await page.request.get(admin + 'pending', { headers })).status()).toBe(401)
    expect((await page.request.get(admin + 'search-index', { headers })).status()).toBe(401)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.locator('[type=password]').fill(password)
    await page.locator('button[type=submit]').click()
    await expect(heading('审核中心')).toBeVisible()
    await expect(page.getByText('暂无待核对的报销材料')).toBeVisible()
    const teacher = await post('teachers/save', { name: '陈明远' })
    const teams: { id: string; version: number; teachers: string[] }[] = []
    const leaders: string[] = []
    const names = ['不如打表', '边界之外', '今天不罚时', '一遍通过']
    for (const [index, group] of [
      '林一帆 沈星遥 周亦然',
      '赵子安 宋雨晴 徐浩',
      '江舒 李哲 陈乐',
      '杨晨 张欣 王小宁',
    ].entries()) {
      const people = []
      for (const name of group.split(' ')) {
        const { id } = await post('members/save', {
          name,
          number: String(20260021 + 3 * index + people.length),
          college: '计算机科学与技术学院',
          className: '计算机 2601 班',
        })
        people.push(id)
      }
      leaders.push(people[0])
      teams.push({ ...(await post('teams', { name: names[index], people })), teachers: [teacher.id] })
    }
    const sample = await browser.newPage()

    const date = (offset: number) => localTime(Date.now() + offset * 86400000).slice(0, 10)
    const contests = []
    for (const [i, name] of [
      'ICPC 亚洲区域赛 · 天津站',
      'CCPC 大学生程序设计竞赛 · 济南站',
      '校程序设计新生赛',
    ].entries()) {
      const { id } = await post('contests', {
        name,
        start: date(-6 - 7 * i),
        location: ['天津', '济南', '天津'][i],
        level: '省部级',
        organizer: '示例竞赛组委会',
      })
      const path = 'contests/' + id
      contests.push(path)
      await post(path + '/registrations', { teams })
      if (i === 2) continue
      await post(path + '/collection', {
        slug: 'demo-' + i,
        expenses: { mode: '开放', deadline: date(1 + 2 * i) + 'T22:00' },
        awards: { mode: '开放', deadline: date(6 + i) + 'T18:00' },
      })
      const lineup: LineupData = await (
        await page.request.get(admin + path + '/registrations', { headers })
      ).json()
      async function add(index: number, category: string, cents: number, confirmed = false) {
        const batch = randomId()
        const files = []
        for (const kind of cents ? ['发票', '凭证'] : ['证书']) {
          // Keep sample originals recognizable as test documents even in fullscreen.
          await sample.setContent(`<style>
            body { margin:30px; border:5px double #ad7937; color:#523920; font:18px/1.8 "Microsoft YaHei"; text-align:center; padding:38px 20px }
            h1 {font-size:32px; letter-spacing:5px; margin:14px 0} b {display:block; font-size:25px}
            small {color:#a13926; letter-spacing:3px}
          </style>
          <small>TGU-ACM　/　演示样张</small>
          <h1>${cents ? category + kind : '获奖证书'}</h1>
          <p>${name}</p><p>${names[index]}</p>
          <b>${cents ? '¥' + (cents / 100).toFixed(2) : category}</b>
          <p>${date(-6 - 7 * i)}</p>
          <small>仅用于界面测试</small>`)
          const pdf = await sample.pdf({ format: 'A5', landscape: true })
          const res = await page.request.post(admin + path + '/uploads?batch=' + batch, {
            headers,
            multipart: {
              file: { name: kind + '.pdf', mimeType: 'application/pdf', buffer: pdf },
            },
          })
          expect(res.ok(), await res.text()).toBe(true)
          files.push({ ...(await res.json()), kind })
        }
        const registration = lineup.registrations.find((r) => r.name === names[index])!.id
        const { id } = await post(path + (cents ? '/expenses' : '/awards'), {
          batch,
          registration,
          submitter: leaders[index],
          owner: cents ? leaders[index] : null,
          awardDate: cents ? '' : date(-6 - 7 * i),
          category,
          cents,
          files,
        })
        if (confirmed)
          await post('items/' + id + '/review', {
            version: 1,
            status: '已确认',
            ...(cents ? { approved: cents } : {}),
          })
      }
      await add(0, '金奖', 0)
      await add(1, '银奖', 0, true)
      await add(0, '住宿费', 26800, true)
      await add(2, '报名费', 60000, true)
      await add(3, '铁路交通费', 16450, true)
      await add(2, '报名费', 60000)
      await add(1, '铁路交通费', 16450)
      await add(0, '住宿费', 26800)
      for (const row of lineup.registrations) {
        if (row.kind === 'team')
          await post(path + '/progress', {
            registration: row.id,
            waived: row.people.slice(1, i === 0 ? 3 : 2),
            progress: row.name === names[1] ? '已收齐' : '收集中',
          })
      }
    }
    await sample.close()
    async function reviewShot(name: string) {
      await expect(page.locator('.evidence-sheet canvas')).toBeVisible()
      await page
        .locator('.review-drawer')
        .screenshot({ path: join('preview', name + '.png'), animations: 'disabled' })
    }
    await page.reload()
    await expect(heading('审核中心')).toBeVisible()
    await expect(page.locator('.desk-queue tbody tr')).toHaveCount(3)
    await shot('B01-dashboard')
    await btn('切换到深色').click()
    await shot('B01-dashboard-dark')
    await btn('切换到浅色').click()
    await size(360)
    await shot('B01-dashboard-mobile')
    await size(1440)
    await page.getByRole('button', { name: /查看全部/ }).click()
    await expect(page.locator('.desk-queue tbody tr')).toHaveCount(6)
    await page.locator('.queue-controls .ant-select').click()
    await page.locator('.ant-select-item-option-content').filter({ hasText: '天津站' }).click()
    await expect(page.locator('.desk-queue tbody tr')).toHaveCount(3)
    await page
      .locator('.queue-controls')
      .getByText(/获奖证书/)
      .click()
    await expect(page.locator('.desk-queue tbody tr')).toHaveCount(1)
    await page.getByRole('link', { name: /核对 林一帆/ }).click()
    await expect(page.locator('.review-queue button[aria-current=true]')).toContainText('林一帆')
    await reviewShot('B05-award-queue')
    await expect(page).toHaveURL(new RegExp(contests[0] + '[?]tab=awards.*review='))
    await btn('关闭核对').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await nav.getByText('审核中心').click()
    await page.getByText('开始核对').click()
    await expect(page.locator('.review-queue button')).toHaveCount(3)
    await expect(page.getByLabel('核定金额（元）')).toBeVisible()
    await reviewShot('B04-expense-queue')
    await btn('放大').click()
    await expect(page.locator('.evidence-sheet canvas')).toHaveAttribute('style', /125%/)
    await btn('缩小').click()
    await btn('关闭核对').click()
    await nav.getByText('审核中心').click()
    await page.getByRole('link', { name: '新建队伍' }).click()
    await expect(page.getByRole('dialog', { name: '新建队伍' })).toBeVisible()
    await btn('取消').click()
    await nav.getByText('审核中心').click()
    await page.getByRole('link', { name: '导入社员' }).click()
    await expect(page.getByRole('dialog', { name: '导入社员' })).toBeVisible()
    await page.getByRole('dialog').locator('.ant-modal-close').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByPlaceholder(/搜索姓名、学院/).fill('其他社员')
    await page.keyboard.press('Control+k')
    const search = page.getByRole('dialog').getByRole('textbox')
    await search.fill('林一帆')
    await page.locator('.search-results').getByText('林一帆', { exact: true }).click()
    await expect(heading('林一帆')).toBeVisible()
    await expect(page.locator('.archive-info')).toContainText('天津站')
    await shot('B06-members')
    await nav.getByText('队伍管理').click()
    await expect(page.locator('.archive-info')).toContainText('天津站')
    await shot('B06-teams')
    await nav.getByText('指导老师').click()
    await expect(page.locator('.archive-info')).toContainText('天津站')
    await shot('B06-teachers')
    await nav.getByText('比赛管理').click()
    await expect(page.locator('.meeting')).toHaveCount(3)
    await shot('B02-contests')
    await page.locator('.contest-preview').getByText('参赛名单').click()
    await expect(page.locator('.team-card')).toHaveCount(4)
    await shot('B03-lineup')
    await tab('汇总与导出').click()
    await expect(page.locator('.finance-total')).toContainText('1,032.50')
    await shot('B07-export')
    await nav.getByText('获奖统计').click()
    await expect(page.locator('.award-table tbody tr')).toHaveCount(6)
    await shot('B07-statistics')
    await nav.getByText('系统设置').click()
    await page.getByLabel('学校抬头').fill('天津工业大学')
    await tab('管理员账号').click()
    await expect(heading('管理员账号')).toBeVisible()
    await tab('发票核对').click()
    await expect(page.getByLabel('学校抬头')).toHaveValue('天津工业大学')
    await btn('切换到深色').click()
    await shot('B08-settings')
    await btn('切换到浅色').click()
    await size(390)
    await page.goto(url + '/s/demo-0')
    async function choose(label: string, name: string) {
      await page
        .locator('.ant-select')
        .filter({ has: page.getByRole('combobox', { name: label }) })
        .click()
      await page
        .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
        .filter({ hasText: name })
        .click()
    }
    await choose('我的队伍', '不如打表')
    await choose('我的姓名', '林一帆')
    await expect(page.getByRole('button', { name: /提交报销材料/ })).toBeEnabled()
    await shot('B09-entry')
    await page.getByRole('button', { name: /提交报销材料/ }).click()
    await choose('费用类别', '打车费')
    await choose('费用归属', '全队公共')
    await page.getByLabel('申报金额（元）').fill('42.00')
    await shot('B09-expenses')
    expect(errors).toEqual([])
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
