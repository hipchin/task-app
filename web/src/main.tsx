import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import App from './App'
import { dehydrateOptions, persister, PERSIST_BUSTER, PERSIST_MAX_AGE, queryClient } from './lib/queryClient'
import { ToastProvider } from './components/Toast'
import './index.css'
import { markStartup, startStartupTiming } from './lib/startupTiming'

startStartupTiming()

const root = document.getElementById('root')
if (!root) throw new Error('#root not found')

createRoot(root).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{ persister, maxAge: PERSIST_MAX_AGE, buster: PERSIST_BUSTER, dehydrateOptions }}
      onSuccess={() => markStartup('restored')}
    >
      <ToastProvider>
        <App />
      </ToastProvider>
    </PersistQueryClientProvider>
  </StrictMode>,
)
