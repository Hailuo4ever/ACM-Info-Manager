import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { ConfigProvider, message, theme, type ThemeConfig } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { GithubOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons'
import { icpNumber, repository } from '../../../package.json'

const ThemeContext = createContext({ dark: false, toggle: () => {} })
message.config({ maxCount: 1 })
const preference = 'acm-theme'
const paper = '#f7f3e8'
const ink = '#191917'
const red = '#ee3924'
const gold = '#ffbd31'
const colors = {
  paper: {
    wall: '#dedcd3',
    dots: '#b9b8af',
    panel: paper,
    copy: ink,
    inset: '#e5e1d6',
    muted: '#65625b',
    line: '#a09d96',
    accent: '#b52615',
  },
  dark: {
    wall: '#191918',
    dots: '#41413f',
    panel: '#272726',
    copy: paper,
    inset: '#40403e',
    muted: '#bdb9af',
    line: '#656460',
    accent: '#ff7867',
  },
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
function subscribeMotion(listener: () => void) {
  reducedMotion.addEventListener('change', listener)
  return () => reducedMotion.removeEventListener('change', listener)
}
function design(dark: boolean, reduceMotion: boolean): ThemeConfig {
  const { panel, copy, muted, line, inset, accent } = dark ? colors.dark : colors.paper
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      motion: !reduceMotion,
      fontFamily: 'Inter, "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
      fontFamilyCode: '"Space Grotesk", monospace',
      borderRadius: 0,
      controlHeight: 40,
      controlHeightLG: 46,
      controlHeightSM: 30,
      colorPrimary: red,
      colorPrimaryHover: '#ff513b',
      colorPrimaryActive: '#e3341f',
      colorPrimaryText: accent,
      colorLink: copy,
      colorLinkHover: accent,
      colorLinkActive: accent,
      colorError: accent,
      colorText: copy,
      colorTextHeading: copy,
      colorTextSecondary: muted,
      colorTextTertiary: muted,
      colorTextPlaceholder: muted,
      colorBgBase: panel,
      colorBgContainer: panel,
      colorBgElevated: panel,
      colorBorder: line,
      colorBorderSecondary: line,
      colorSplit: line,
      colorFillAlter: inset,
      colorBgTextHover: inset,
      colorPrimaryBg: inset,
      colorPrimaryBgHover: inset,
      colorBgMask: 'rgba(20,20,18,.48)',
      boxShadow: 'none',
      boxShadowSecondary: `4px 4px 0 ${copy}`,
      controlOutline: red,
      controlOutlineWidth: 1,
    },
    components: {
      Button: {
        fontWeight: 600,
        primaryColor: '#080807',
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
        defaultBorderColor: copy,
        defaultHoverBg: inset,
        defaultHoverBorderColor: copy,
        defaultHoverColor: copy,
        defaultActiveColor: copy,
        defaultActiveBorderColor: copy,
      },
      Card: { headerHeight: 58, headerFontSize: 18 },
      Table: {
        headerBg: inset,
        headerColor: copy,
        rowHoverBg: inset,
        borderColor: line,
        headerSplitColor: line,
      },
      Tabs: {
        horizontalItemGutter: 0,
        horizontalItemPadding: '14px 20px',
        itemColor: copy,
        itemSelectedColor: panel,
        itemHoverColor: copy,
        itemActiveColor: panel,
        inkBarColor: copy,
      },
      Select: {
        optionSelectedBg: copy,
        optionSelectedColor: panel,
        optionActiveBg: inset,
        multipleItemBg: inset,
      },
      Segmented: {
        trackBg: panel,
        trackPadding: 0,
        itemSelectedBg: copy,
        itemSelectedColor: panel,
        itemColor: copy,
      },
      Input: { activeShadow: `0 0 0 1px ${red}`, activeBorderColor: red, hoverBorderColor: copy },
      Modal: { titleFontSize: 20 },
      Checkbox: { colorPrimary: ink, colorPrimaryHover: red, colorWhite: paper },
      Progress: { defaultColor: red, remainingColor: inset },
    },
  }
}

export function Appearance({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(() => localStorage.getItem(preference) === 'dark')
  const mode = dark ? 'dark' : 'paper'
  const reduceMotion = useSyncExternalStore(subscribeMotion, () => reducedMotion.matches)
  const config = useMemo(() => design(dark, reduceMotion), [dark, reduceMotion])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = mode
    for (const [name, value] of Object.entries({ ...colors[mode], paper, red, ink, gold })) {
      root.style.setProperty('--' + name, value)
    }
    ConfigProvider.config({
      holderRender: (node) => (
        <ConfigProvider locale={zhCN} theme={config}>
          {node}
        </ConfigProvider>
      ),
    })
  }, [mode, config])
  function toggle() {
    localStorage.setItem(preference, dark ? 'paper' : 'dark')
    setDark(!dark)
  }
  return (
    <ThemeContext.Provider value={{ dark, toggle }}>
      <ConfigProvider
        locale={zhCN}
        button={{ autoInsertSpace: false }}
        theme={config}
        wave={{ disabled: true }}
      >
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  )
}

export function ThemeButton() {
  const { dark, toggle } = useContext(ThemeContext)
  const title = dark ? '切换到浅色' : '切换到深色'
  return (
    <button type="button" className="tool-button" aria-label={title} title={title} onClick={toggle}>
      {dark ? <SunOutlined /> : <MoonOutlined />}
    </button>
  )
}
export function Brand({ label = '信息管理系统' }: { label?: string }) {
  return (
    <div className="brand">
      <img src="/club-mark.svg" width="86" height="49" alt="" />
      <div className="brand-title">TGU-ACM {label && <span>{label}</span>}</div>
    </div>
  )
}

export function Footer() {
  return (
    <footer className="site-footer">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
        {icpNumber}
      </a>
      <a href={repository} target="_blank" rel="noopener noreferrer">
        <GithubOutlined /> GitHub
      </a>
    </footer>
  )
}
