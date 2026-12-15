import '@ant-design/v5-patch-for-react-19'
import { lazy, Suspense, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Outlet, Routes, Route, useLocation } from 'react-router-dom'
import { Appearance, Footer } from './appearance'
import { client } from './api'
import { DeferredPage, PageLoading } from './ui'
import './style.css'
import Admin from './Admin'

const Collection = lazy(() => import('./Collection'))

function ScrollToTop() {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

createRoot(document.getElementById('root')!).render(
  <Appearance>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <ScrollToTop />
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route
              element={
                <DeferredPage>
                  <Outlet />
                </DeferredPage>
              }
            >
              <Route path="/s/:slug" element={<Collection />} />
              <Route path="/r/:token" element={<Collection receipt />} />
              <Route path="/receipts/:id" element={<Collection receipt />} />
            </Route>
            <Route path="*" element={<Admin />} />
          </Routes>
        </Suspense>
        <Footer />
      </BrowserRouter>
    </QueryClientProvider>
  </Appearance>,
)
