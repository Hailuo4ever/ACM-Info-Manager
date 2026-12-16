import { Routes, Route, NavLink, Navigate } from 'react-router-dom'
import { LogoutOutlined, ReloadOutlined } from '@ant-design/icons'
import { useIsFetching } from '@tanstack/react-query'
import type { User } from '@club/shared'
import { api, client, report } from './api'
import { Brand, ThemeButton } from './appearance'
import { DirectoryPage } from './Directory'
import { TeamsPage } from './Teams'
import { ContestList } from './ContestIndex'
import { ContestPage } from './Contests'
import { AwardStatistics } from './AwardStatistics'
import { Settings } from './Settings'

const pages = [
  ['/contests', '比赛管理'],
  ['/teams', '队伍管理'],
  ['/members', '社员管理'],
  ['/teachers', '指导老师'],
  ['/settings', '系统设置'],
]

export default function Workspace({ user }: { user: User }) {
  const isFetching = useIsFetching()
  async function logout() {
    try {
      await api('auth/logout', {})
      location.replace('/login')
    } catch (error) {
      report(error)
    }
  }
  return (
    <div className="workspace">
      <header className="masthead">
        <Brand />
        <nav aria-label="主导航">
          {pages.map(([path, title]) => (
            <NavLink key={path} to={path}>
              {title}
            </NavLink>
          ))}
        </nav>
        <div className="tools">
          <button
            className="tool-button"
            aria-label="刷新"
            title="刷新"
            onClick={() => client.invalidateQueries()}
          >
            <ReloadOutlined spin={!!isFetching} />
          </button>
          <ThemeButton />
          <button
            className="tool-button logout"
            aria-label="退出登录"
            title={`${user.login} · 退出登录`}
            onClick={logout}
          >
            <span>{user.login}</span>
            <LogoutOutlined />
          </button>
        </div>
      </header>
      <main className="content frame">
        <Routes>
          <Route path="/contests" element={<ContestList />} />
          <Route path="/contests/statistics" element={<AwardStatistics />} />
          <Route path="/contests/:id" element={<ContestPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/members" element={<DirectoryPage key="members" kind="members" />} />
          <Route path="/teachers" element={<DirectoryPage key="teachers" kind="teachers" />} />
          <Route path="/settings" element={<Settings user={user} />} />
          <Route path="*" element={<Navigate replace to="/contests" />} />
        </Routes>
      </main>
    </div>
  )
}
