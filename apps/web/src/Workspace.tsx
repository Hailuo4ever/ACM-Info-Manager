import { useEffect, useState, type ReactNode } from 'react'
import { Routes, Route, Link, Navigate, useLocation, useNavigate, type Location } from 'react-router-dom'
import {
  AppstoreOutlined,
  BarChartOutlined,
  BookOutlined,
  IdcardOutlined,
  LogoutOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  TeamOutlined,
  TrophyOutlined,
} from '@ant-design/icons'
import { Empty, Input, Modal } from 'antd'
import { useIsFetching } from '@tanstack/react-query'
import type { SearchIndex, User } from '@club/shared'
import { api, client, report } from './api'
import { Brand, ThemeButton } from './appearance'
import { AdminData } from './admin-ui'
import { DirectoryPage } from './Directory'
import { TeamsPage } from './Teams'
import { ContestList } from './ContestIndex'
import { ContestPage } from './Contests'
import { AwardStatistics } from './AwardStatistics'
import { Settings } from './Settings'
import { Dashboard } from './Dashboard'
import { useViewTransition } from './ViewTransition'
import './workspace.css'

const sections = [
  {
    title: '工作区',
    pages: [
      ['/', '审核中心', <AppstoreOutlined aria-hidden />],
      ['/contests', '比赛管理', <TrophyOutlined />],
    ],
  },
  {
    title: '社团档案',
    pages: [
      ['/teams', '队伍管理', <TeamOutlined />],
      ['/members', '社员管理', <IdcardOutlined />],
      ['/teachers', '指导老师', <BookOutlined />],
    ],
  },
  {
    title: '数据与设置',
    pages: [
      ['/contests/statistics', '获奖统计', <BarChartOutlined />],
      ['/settings', '系统设置', <SettingOutlined />],
    ],
  },
] satisfies { title: string; pages: [string, string, ReactNode][] }[]
const pages = sections.flatMap((section) => section.pages)

function SearchResults({ data, close }: { data: SearchIndex; close: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const nav = useNavigate()
  const people = new Map(data.people.map((p) => [p.id, p.name]))
  const words = query.trim().toLowerCase().split(/\s+/)
  const results = [
    ...data.contests.map((c) => ({
      label: '比赛',
      name: c.name,
      detail: c.start || c.id,
      id: c.id,
      path: '/contests/' + c.id,
    })),
    ...data.teams.map((t) => ({
      label: '队伍',
      name: t.name,
      detail: t.people.map((id) => people.get(id)).join('、'),
      id: t.id,
      path: '/teams?id=' + t.id,
    })),
    ...data.people.map((p) => ({
      label: p.kind === 'members' ? '社员' : '指导老师',
      name: p.name,
      detail: p.number,
      id: p.id,
      path: '/' + p.kind + '?id=' + p.id,
    })),
  ].filter((r) => words.every((w) => [r.name, r.detail, r.id].some((t) => t?.toLowerCase().includes(w))))
  const current = Math.min(active, results.length - 1)
  return (
    <>
      <Input
        autoFocus
        allowClear
        prefix={<SearchOutlined />}
        size="large"
        placeholder="搜索比赛、队伍或姓名"
        aria-label="搜索比赛、队伍或姓名"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !results.length) return
          if (event.key === 'Enter') {
            close()
            nav(results[current].path, { state: { fromSearch: true } })
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
            setActive(next)
            document.getElementById('search-result-' + next)?.scrollIntoView({ block: 'nearest' })
          }
        }}
      />
      <div className="search-results">
        {results.length === 0 && <Empty description="没有找到匹配的比赛或档案" />}
        {results.map((r, i) => (
          <Link
            id={'search-result-' + i}
            key={r.path}
            to={r.path}
            state={{ fromSearch: true }}
            onClick={close}
            className={current === i ? 'highlight' : ''}
          >
            <span>{r.label}</span>
            <b>{r.name}</b>
            <small>{r.detail}</small>
          </Link>
        ))}
      </div>
    </>
  )
}

function GlobalSearch() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        const modalOpen = [...document.querySelectorAll('[role=dialog]')].some(
          (el) => el.getClientRects().length,
        )
        if (!modalOpen) setOpen(true)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return (
    <>
      <button
        className="search-launch"
        onClick={() => setOpen(true)}
        aria-label="全局搜索"
        aria-keyshortcuts="Control+k Meta+k"
      >
        <SearchOutlined />
        <span>搜索比赛、队伍或姓名</span>
        <kbd>Ctrl K</kbd>
      </button>
      <Modal title="全局搜索" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <AdminData<SearchIndex> path="search-index">
          {(data) => <SearchResults data={data} close={() => setOpen(false)} />}
        </AdminData>
      </Modal>
    </>
  )
}

export default function Workspace({ user }: { user: User }) {
  const isFetching = useIsFetching()
  const location = useLocation()
  const { pathname, search } = location
  const page = pathname === '/contests/statistics' ? pathname + search : pathname
  const [current, title] = pages.find(([path]) => pathname === path) ?? pages[1]
  const { previous, layer } = useViewTransition(page)
  async function logout() {
    try {
      await api('auth/logout', {})
      window.location.replace('/login')
    } catch (error) {
      report(error)
    }
  }
  function routes(key: string, route: Location) {
    return layer(
      key,
      <Routes location={route}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/contests" element={<ContestList />} />
        <Route path="/contests/statistics" element={<AwardStatistics />} />
        <Route path="/contests/:id" element={<ContestPage />} />
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/members" element={<DirectoryPage key="members" kind="members" />} />
        <Route path="/teachers" element={<DirectoryPage key="teachers" kind="teachers" />} />
        <Route path="/settings" element={<Settings user={user} />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>,
      'content',
    )
  }
  return (
    <div className="workspace frame">
      <aside className="sidebar">
        <div className="sidebar-inner">
          <Link to="/" className="side-logo">
            <Brand label="" />
          </Link>
          <nav aria-label="主导航">
            {sections.map(({ title, pages }) => (
              <div key={title}>
                <small>{title}</small>
                {pages.map(([path, label, icon]) => (
                  <Link key={path} to={path} aria-current={current === path ? 'page' : undefined}>
                    {icon}
                    {label}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="side-account">
            <div>
              <strong>{user.login}</strong>
              <small>{user.root ? '主管理员' : '管理员'}</small>
            </div>
            <button aria-label="退出登录" title={user.login + ' · 退出登录'} onClick={logout}>
              <LogoutOutlined />
            </button>
          </div>
        </div>
      </aside>
      <div className="work-area">
        <header className="work-header">
          <div>
            <Link to="/">工作台</Link>
            <span>/</span>
            <Link to={current}>{title}</Link>
          </div>
          <div className="tools">
            <GlobalSearch />
            <button
              className="tool-button"
              aria-label="刷新"
              title="刷新"
              onClick={() => client.invalidateQueries()}
            >
              <ReloadOutlined spin={!!isFetching} />
            </button>
            <ThemeButton />
          </div>
        </header>
        <main className="view-switch">
          {previous && routes(previous.key, previous.location)}
          {routes(page, location)}
        </main>
      </div>
    </div>
  )
}
