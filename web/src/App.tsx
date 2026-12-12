import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from './lib/auth'
import { useOnline } from './lib/online'
import { isTabRoute, parseRoute, useHash } from './lib/router'
import { useRealtimeSync } from './lib/realtime'
import { ListScreen } from './features/tasks/ListScreen'
import { TaskDetail } from './features/tasks/TaskDetail'
import { RoutineDay } from './features/routines/RoutineDay'
import { RoutinesScreen } from './features/routines/RoutinesScreen'
import { RoutineEdit } from './features/routines/RoutineEdit'
import { SettingsScreen } from './features/settings/SettingsScreen'
import { LoginScreen } from './features/settings/LoginScreen'
import { UpdatePrompt } from './components/UpdatePrompt'
import { TabBar } from './components/TabBar'
import { ConsentScreen } from './features/connect/ConsentScreen'
import { markStartup } from './lib/startupTiming'
import { hideSplash } from './lib/splash'

export default function App() {
  const auth = useAuth()
  const online = useOnline()

  // 起動の計測：最初の描画が画面に出た時点。起動の演出もここで消す
  useEffect(() => {
    requestAnimationFrame(() => {
      markStartup('render')
      hideSplash()
    })
  }, [])

  return (
    <>
      {!online ? (
        <div className="offline-banner" role="status">
          オフライン（閲覧のみ）
        </div>
      ) : null}
      {auth.status === 'loading' ? null : auth.status === 'signedOut' ? (
        <LoginScreen />
      ) : isConsentPath() ? (
        <ConsentScreen />
      ) : (
        <SignedIn userId={auth.session.user.id} email={auth.session.user.email ?? ''} />
      )}
      <UpdatePrompt />
    </>
  )
}

/** OAuth の同意画面（…/task-app/oauth/consent?authorization_id=…）。ハッシュではなく実際のパスで来る */
function isConsentPath(): boolean {
  return /\/oauth\/consent\/?$/.test(location.pathname)
}

function SignedIn({ userId, email }: { userId: string; email: string }) {
  const hash = useHash()
  const route = parseRoute(hash)
  const qc = useQueryClient()
  useRealtimeSync(userId)

  // 別のユーザーでログインし直したときに前のキャッシュを見せない
  useEffect(() => {
    try {
      const prev = localStorage.getItem('task-app:user')
      if (prev && prev !== userId) qc.clear()
      localStorage.setItem('task-app:user', userId)
    } catch {
      // 保存できなくても動作に影響しない
    }
  }, [qc, userId])

  // 画面遷移したら先頭へ（一覧へ戻るときはブラウザがスクロール位置を復元する）
  useEffect(() => {
    if (route.name !== 'list') window.scrollTo({ top: 0 })
  }, [route.name])

  return (
    <>
    <main className={`app${isTabRoute(route) ? ' app-tabbed' : ''}`}>
      {route.name === 'list' ? <ListScreen /> : null}
      {route.name === 'task' ? <TaskDetail id={route.id} /> : null}
      {route.name === 'routineDay' ? <RoutineDay routineId={route.routineId} date={route.date} /> : null}
      {route.name === 'routines' ? <RoutinesScreen /> : null}
      {route.name === 'routineEdit' ? <RoutineEdit id={route.id} /> : null}
      {route.name === 'settings' ? <SettingsScreen email={email} /> : null}
    </main>
    {isTabRoute(route) ? <TabBar current={route.name} /> : null}
    </>
  )
}
