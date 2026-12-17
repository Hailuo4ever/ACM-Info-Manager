import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, type Location } from 'react-router-dom'

const Ready = createContext<(() => void) | undefined>(undefined)
export const ExitingView = createContext<Location | undefined>(undefined)

// The outer query determines readiness. Nested dialogs and background refreshes
// must not start another transition.
export function ViewReady({ children }: { children: ReactNode }) {
  const ready = useContext(Ready)
  useLayoutEffect(() => ready?.(), [ready])
  return <Ready value={undefined}>{children}</Ready>
}

type View = { key: string; location: Location }

export function useViewTransition(key: string) {
  const location = useLocation()
  const parentExit = useContext(ExitingView)
  const [shown, setShown] = useState<View>()
  const [leaving, setLeaving] = useState<View>()
  const incoming = useRef<HTMLDivElement>(null)
  const outgoing = useRef<HTMLDivElement>(null)
  const interruptedHeight = useRef<number>(undefined)
  const pending = shown?.key !== key
  const previous = pending ? shown : leaving

  function ready() {
    if (pending) setLeaving(shown)
    setShown({ key, location })
  }

  useLayoutEffect(() => {
    const from = outgoing.current
    const to = incoming.current
    if (!leaving) return
    const holder = to?.offsetParent
    if (!from || !to || !holder || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLeaving(undefined)
      return
    }
    // Only the incoming layer contributes to layout. Keep borders and fractional
    // pixels, and resume from the visible height if another switch interrupted us.
    const end = holder.getBoundingClientRect().height
    const start =
      interruptedHeight.current ??
      end + from.getBoundingClientRect().height - to.getBoundingClientRect().height
    interruptedHeight.current = undefined
    const height = holder.animate([{ height: start + 'px' }, { height: end + 'px' }], {
      duration: 260,
      easing: 'cubic-bezier(.2,.75,.2,1)',
    })
    function finish() {
      height.cancel()
      setLeaving(undefined)
    }
    height.onfinish = finish
    window.addEventListener('resize', finish)
    return () => {
      window.removeEventListener('resize', finish)
      height.onfinish = null
      if (height.playState === 'running') interruptedHeight.current = holder.getBoundingClientRect().height
      height.cancel()
    }
  }, [leaving])

  function layer(name: string, children: ReactNode, className = '') {
    const active = name === key
    const phase = !previous ? '' : pending ? (active ? 'waiting' : 'held') : active ? 'enter' : 'exit'
    return (
      <div
        key={name}
        ref={active ? incoming : outgoing}
        className={`${className} view-layer ${phase}`}
        inert={!active}
        aria-busy={active && pending}
      >
        <ExitingView value={active ? parentExit : previous?.location}>
          <Ready value={active && (pending || shown.location !== location) ? ready : undefined}>
            {children}
          </Ready>
        </ExitingView>
      </div>
    )
  }
  return { previous, layer }
}
