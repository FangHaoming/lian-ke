<script>
  import { onMount } from 'svelte'
  import { defaults, normalizeActiveSession } from './lib/workout-model.js'
  import { loadDataAsync, saveData } from './lib/data.js'
  import {
    autoSyncFingerprint,
    autoSyncCategoryFingerprints,
    autoSyncSelectionForChanges,
    consumeAuthCallback,
    cloudSession,
    signOut,
    syncData,
  } from './lib/cloud.js'
  import AuthCallbackPage from './pages/auth-callback-page.svelte'
  import ChallengeSharePage from './pages/challenge-share-page.svelte'
  import DownloadPage from './pages/download-page.svelte'
  import SourceViewerPage from './pages/source-viewer-page.svelte'
  import GlobalDialog from './components/global-dialog.svelte'
  import GlobalToast from '@lianke/ui/global-toast.svelte'
  import PwaInstall from './components/pwa-install.svelte'
  import { requestConfirm } from './lib/confirm-dialog.js'
  import { appPath, appURL, basePath } from './lib/config.js'
  import {
    nativeTrainingAvailable,
    setNativeScreenAwake,
    updateNativeWebAssets,
  } from './lib/native-training.js'
  import { checkNativeAppUpdate } from './lib/native-update.js'
  import { openNativeExternalUrl } from './lib/native-training.js'
  import { autoUpdateManagedSchema } from './lib/cloud.js'
  import { openLogReportDialog } from './lib/log-report-dialog.js'

  function initialTabFromLocation() {
    if (typeof window === 'undefined') return 'train'
    restorePendingAssetRoute()
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    const hashPath = window.location.hash.replace(/^#\/?/, '').replace(/^\/+|\/+$/g, '')
    const queryTab = new URLSearchParams(window.location.search).get('tab') || ''
    return (
      {
        challenges: 'challenges',
        weight: 'weight',
        sleep: 'sleep',
        stats: 'stats',
        settings: 'settings',
      }[pathname] ||
      {
        challenges: 'challenges',
        weight: 'weight',
        sleep: 'sleep',
        stats: 'stats',
        settings: 'settings',
      }[queryTab] ||
      {
        challenges: 'challenges',
        weight: 'weight',
        sleep: 'sleep',
        stats: 'stats',
        settings: 'settings',
      }[hashPath] ||
      'train'
    )
  }

  function restorePendingAssetRoute() {
    const key = 'lianke_pending_asset_route'
    try {
      const savedURL = localStorage.getItem(key) || sessionStorage.getItem(key)
      if (!savedURL) return
      localStorage.removeItem(key)
      sessionStorage.removeItem(key)
      const target = new URL(savedURL, window.location.origin)
      if (target.origin !== window.location.origin) return
      const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
      const targetPath = `${target.pathname}${target.search}${target.hash}`
      if (currentPath !== targetPath) history.replaceState(history.state, '', targetPath)
    } catch {
      try {
        localStorage.removeItem(key)
        sessionStorage.removeItem(key)
      } catch {}
    }
  }

  let data = defaults()
  let tab = initialTabFromLocation()
  let ready = false
  let today = ''
  let session = null
  let review = null
  let quickItems = []
  let quickStartRequest = null
  let wakeLock = null
  let wakeLockPending = false
  let screenAwake = false
  let challengeDirty = false
  let authCallback = false
  let challengeShare = false
  let downloadPage = typeof window !== 'undefined' && isDownloadLocation()
  let sourceViewer = false
  let sourcePage = 1
  let sourceAction = ''
  let pageComponents = {}
  let pageLoading = {}
  let pageLoadErrors = {}
  let sidebarOpen = typeof window === 'undefined' ? true : window.innerWidth > 760
  let accountSession = cloudSession()
  let pendingTab = null
  let nativeUpdate = null
  let nativeUpdateOpening = false
  let nativeUpdateCheckBusy = false
  let pendingWebAssetUpdate = false
  let webAssetUpdateBusy = false
  let sessionPersistTimer
  let dataSaveTimer
  let autoSyncTimer
  let autoSyncBusy = false
  let autoSyncQueued = false
  let autoSyncFingerprintValue = ''
  let autoSyncBaseline = null
  const ACTIVE_SESSION_KEY = 'lianke_active_training_session'
  const AUTO_SYNC_DELAY = 1200

  function requestAutoSync(force = false, forcedSelection = {}) {
    if (!ready || typeof window === 'undefined') return
    const nextFingerprint = autoSyncFingerprint(data)
    if (!force && nextFingerprint === autoSyncFingerprintValue) return
    const selection = {
      ...autoSyncSelectionForChanges(data, autoSyncBaseline),
      ...forcedSelection,
    }
    if (!selection.records && !selection.weights && !selection.sleep && !selection.challenges) {
      autoSyncFingerprintValue = nextFingerprint
      return
    }
    autoSyncFingerprintValue = nextFingerprint
    clearTimeout(autoSyncTimer)
    autoSyncTimer = setTimeout(() => void runAutoSync(selection), AUTO_SYNC_DELAY)
  }

  async function runAutoSync(selection) {
    if (!cloudSession() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
    if (autoSyncBusy) {
      autoSyncQueued = true
      return
    }
    autoSyncBusy = true
    const snapshot = JSON.parse(JSON.stringify(data))
    try {
      await syncData('upload', snapshot, selection)
      autoSyncBaseline = autoSyncCategoryFingerprints(snapshot)
    } catch (error) {
      console.warn('Automatic incremental sync failed', error)
    } finally {
      autoSyncBusy = false
      if (autoSyncQueued) {
        autoSyncQueued = false
        requestAutoSync(true)
      }
    }
  }

  const seo = {
    train: {
      title: '练刻 · 训练计划与记录',
      description: '安排训练计划、记录训练数据，用练刻保持稳定训练。',
    },
    challenges: {
      title: '挑战闯关 · 练刻',
      description: '在练刻挑战闯关，按标准完成自重训练动作并记录进度。',
    },
    weight: {
      title: '体重记录 · 练刻',
      description: '在练刻记录体重变化，持续观察训练与身体状态。',
    },
    sleep: {
      title: '睡眠记录 · 练刻',
      description: '在练刻记录入睡时间、醒来时间和睡眠时长。',
    },
    stats: { title: '训练统计 · 练刻', description: '在练刻查看训练次数、时长和历史训练记录。' },
    settings: { title: '设置 · 练刻', description: '管理练刻的训练数据、账号和应用设置。' },
    source: {
      title: '囚徒健身 · 练刻',
      description: '查看《囚徒健身》六艺训练动作名称与原书页面。',
    },
    download: {
      title: '下载练刻 App · 练刻',
      description: '下载练刻 Android App，训练时在锁屏页面持续查看计时和训练进度。',
    },
  }

  $: currentSeo = downloadPage
    ? seo.download
    : sourceViewer
      ? {
          ...seo.source,
          title: sourceAction ? `囚徒健身 · ${sourceAction} · 练刻` : seo.source.title,
        }
      : challengeShare
        ? { title: '挑战分享 · 练刻', description: '查看练刻挑战进度分享，继续完成自重训练挑战。' }
        : seo[tab] || seo.train
  $: isPublicSeoPage =
    downloadPage || challengeShare || sourceViewer || tab === 'train' || tab === 'challenges'
  $: seoURL = appURL(
    downloadPage
      ? 'download'
      : challengeShare
        ? 'share'
        : sourceViewer
          ? 'source'
          : tab === 'train'
            ? ''
            : routes[tab],
  )
  $: headerVariant = challengeShare ? 'brand' : 'app'

  const routes = {
    train: '',
    challenges: 'challenges',
    weight: 'weight',
    sleep: 'sleep',
    stats: 'stats',
    settings: 'settings',
  }
  const routeTabs = Object.fromEntries(Object.entries(routes).map(([tabId, path]) => [path, tabId]))
  routeTabs.train = 'train'

  const pageLoaders = {
    train: () => import('./pages/train-page.svelte'),
    challenges: () => import('./pages/challenges-page.svelte'),
    weight: () => import('./pages/weight-page.svelte'),
    sleep: () => import('./pages/sleep-page.svelte'),
    stats: () => import('./pages/stats-page.svelte'),
    settings: () => import('./pages/settings-page.svelte'),
  }

  async function loadPageComponent(next) {
    if (pageComponents[next] || pageLoading[next] || !pageLoaders[next]) return
    pageLoading = { ...pageLoading, [next]: true }
    try {
      const module = await pageLoaders[next]()
      pageComponents = { ...pageComponents, [next]: module.default }
    } catch (cause) {
      pageLoadErrors = {
        ...pageLoadErrors,
        [next]: cause?.message || '页面加载失败',
      }
    } finally {
      pageLoading = { ...pageLoading, [next]: false }
    }
  }

  function routePath(next) {
    return appPath(routes[next] || routes.train)
  }

  function tabFromLocation() {
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    const hashPath = window.location.hash.replace(/^#\/?/, '').replace(/^\/+|\/+$/g, '')
    const queryTab = new URLSearchParams(window.location.search).get('tab') || ''
    return routes[queryTab] !== undefined
      ? queryTab
      : routeTabs[pathname] || routeTabs[hashPath] || 'train'
  }

  function isAuthCallbackLocation() {
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    return pathname === 'auth/callback' || pathname === 'supabase/callback'
  }

  function isSourceViewerLocation() {
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    return (
      pathname === 'source' ||
      window.location.hash.replace(/^#\/?/, '').split(/[?&]/, 1)[0] === 'source'
    )
  }

  function isChallengeShareLocation() {
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    return pathname === 'share'
  }

  function isDownloadLocation() {
    const pathname = window.location.pathname
      .replace(new RegExp(`^${basePath}`), '')
      .replace(/^\/+|\/+$/g, '')
    return pathname === 'download'
  }

  function sourcePageFromLocation() {
    const hash = window.location.hash.replace(/^#\/?source\??/, '')
    const params = new URLSearchParams(window.location.search || hash)
    const value = Number.parseInt(params.get('page') || '1', 10)
    return Number.isFinite(value) && value > 0 ? value : 1
  }

  function sourceActionFromLocation() {
    const hash = window.location.hash.replace(/^#\/?source\??/, '')
    return new URLSearchParams(window.location.search || hash).get('action')?.trim() || ''
  }

  function restoreGithubPagesRoute() {
    const key = 'lianke:github-pages-redirect'
    let redirect
    try {
      redirect = JSON.parse(sessionStorage.getItem(key) || 'null')
      sessionStorage.removeItem(key)
    } catch {
      sessionStorage.removeItem(key)
      return
    }
    if (!redirect?.pathname || !redirect.pathname.startsWith(`${basePath}/`)) return
    history.replaceState(
      history.state,
      '',
      `${redirect.pathname}${redirect.search || ''}${redirect.hash || ''}`,
    )
  }

  function switchTab(next) {
    const leavingDownloadPage = downloadPage
    downloadPage = false
    if (next === tab) {
      if (leavingDownloadPage) {
        history.pushState({ ...(history.state || {}), tab: next }, '', routePath(next))
      }
      return
    }
    if (tab === 'challenges' && challengeDirty) {
      pendingTab = next
      requestConfirm({
        title: '放弃本次挑战填写？',
        message: '这次挑战成绩尚未保存，确定丢弃已填写内容吗？',
        confirmText: '放弃填写',
        destructive: true,
      }).then(({ confirmed }) => {
        if (confirmed) confirmLeaveChallenge()
        else pendingTab = null
      })
      return
    }
    challengeDirty = false
    tab = next
    history.pushState({ ...(history.state || {}), tab: next }, '', routePath(next))
  }

  function confirmLeaveChallenge() {
    const next = pendingTab
    pendingTab = null
    if (!next || next === tab) return
    challengeDirty = false
    tab = next
    history.pushState({ ...(history.state || {}), tab: next }, '', routePath(next))
  }

  function openDeleteAccount() {
    switchTab('settings')
    setTimeout(() => window.dispatchEvent(new CustomEvent('open-delete-account')), 0)
    sidebarOpen = false
  }

  function openLogReport() {
    openLogReportDialog()
    if (window.innerWidth <= 760) sidebarOpen = false
  }

  function requestSignOut() {
    requestConfirm({
      title: '退出登录',
      message: '退出后本设备将清除当前登录状态，确定退出吗？',
      confirmText: '确认退出',
    }).then(({ confirmed }) => {
      if (confirmed) confirmSignOut()
    })
  }

  function confirmSignOut() {
    signOut()
    accountSession = null
    window.dispatchEvent(new CustomEvent('lianke-auth-change'))
  }

  function selectTab(next) {
    switchTab(next)
    if (window.innerWidth <= 760) sidebarOpen = false
  }

  function openTrainingFromNotification() {
    // A notification is an explicit request to return to the active workout;
    // bypass any in-app page state and expose the persisted training session.
    downloadPage = false
    challengeShare = false
    sourceViewer = false
    authCallback = false
    pendingTab = null
    challengeDirty = false
    delete window.__liankeOpenTrainingRequested
    tab = 'train'
    history.replaceState({ ...(history.state || {}), tab: 'train' }, '', routePath('train'))
    sidebarOpen = false
  }

  function openDownloadPage(event) {
    event?.preventDefault()
    if (downloadPage) return
    downloadPage = true
    history.pushState({ ...(history.state || {}), downloadPage: true }, '', appPath('download'))
    if (window.innerWidth <= 760) sidebarOpen = false
  }

  function startChallengeTraining(event) {
    const request = event.detail
    if (!request?.items?.length) return
    quickStartRequest = request
    tab = 'train'
    history.pushState({ ...(history.state || {}), tab: 'train' }, '', routePath('train'))
  }

  function returnToChallenge(event) {
    const selection = event.detail || {}
    tab = 'challenges'
    const params = new URLSearchParams()
    if (selection.routeId) params.set('route', selection.routeId)
    if (selection.levelId) params.set('level', selection.levelId)
    const query = params.toString()
    history.pushState(
      { ...(history.state || {}), tab: 'challenges' },
      '',
      `${routePath('challenges')}${query ? `?${query}` : ''}#challenge-history`,
    )
  }

  function persistActiveSession(value) {
    clearTimeout(sessionPersistTimer)
    if (!value) {
      localStorage.removeItem(ACTIVE_SESSION_KEY)
      return
    }
    sessionPersistTimer = setTimeout(() => {
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(value))
      } catch {}
    }, 300)
  }

  function restoreActiveSession() {
    try {
      const saved = JSON.parse(localStorage.getItem(ACTIVE_SESSION_KEY) || 'null')
      const restored = normalizeActiveSession(saved)
      if (restored) session = restored
      else if (saved) localStorage.removeItem(ACTIVE_SESSION_KEY)
    } catch {
      localStorage.removeItem(ACTIVE_SESSION_KEY)
    }
  }

  function syncWakeLock(active) {
    const nativeActive = active && document.visibilityState === 'visible'
    void setNativeScreenAwake(nativeActive)
    if (!active || document.visibilityState !== 'visible') {
      if (wakeLock) {
        const lock = wakeLock
        wakeLock = null
        screenAwake = false
        void lock.release().catch(() => {})
      }
      return
    }
    if (!navigator.wakeLock || wakeLock || wakeLockPending) return
    wakeLockPending = true
    navigator.wakeLock
      .request('screen')
      .then((lock) => {
        if (session && !session.paused && document.visibilityState === 'visible') {
          wakeLock = lock
          screenAwake = true
          lock.addEventListener('release', () => {
            if (wakeLock === lock) {
              wakeLock = null
              screenAwake = false
            }
          })
        } else void lock.release().catch(() => {})
      })
      .catch(() => {
        screenAwake = false
      })
      .finally(() => {
        wakeLockPending = false
      })
  }
  onMount(async () => {
    sidebarOpen = window.innerWidth > 760
    restoreGithubPagesRoute()
    data = await loadDataAsync()
    autoSyncBaseline = autoSyncCategoryFingerprints(data)
    restoreActiveSession()
    authCallback = isAuthCallbackLocation()
    challengeShare = isChallengeShareLocation()
    downloadPage = isDownloadLocation()
    sourceViewer = isSourceViewerLocation()
    sourcePage = sourcePageFromLocation()
    sourceAction = sourceActionFromLocation()
    if (!authCallback && !sourceViewer && !challengeShare && !downloadPage) {
      consumeAuthCallback()
      tab = tabFromLocation()
      const routeUrl = routePath(tab)
      const search = tab === 'challenges' ? window.location.search : ''
      history.replaceState(
        { ...(history.state || {}), tab },
        '',
        `${routeUrl}${search}${window.location.hash}`,
      )
    }
    today = new Date().toLocaleDateString('zh-CN', {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    })
    ready = true
    void updateWebAssetsWhenSafe()
    // Capacitor may finish attaching the native bridge just after the first
    // WebView mount. Retry once after startup so the initial check is not
    // silently skipped when the bridge is still warming up.
    setTimeout(() => void updateWebAssetsWhenSafe(), 1200)
    void checkNativeAppUpdateWhenVisible()
    const onPopState = () => {
      const nextIsAuthCallback = isAuthCallbackLocation()
      if (nextIsAuthCallback) {
        authCallback = true
        return
      }
      if (authCallback) authCallback = false
      const nextIsChallengeShare = isChallengeShareLocation()
      if (nextIsChallengeShare) {
        challengeShare = true
        return
      }
      if (challengeShare) challengeShare = false
      const nextIsDownload = isDownloadLocation()
      if (nextIsDownload) {
        downloadPage = true
        return
      }
      if (downloadPage) downloadPage = false
      const next = tabFromLocation()
      if (next === tab) return
      if (tab === 'challenges' && challengeDirty) {
        pendingTab = next
        requestConfirm({
          title: '放弃本次挑战填写？',
          message: '这次挑战成绩尚未保存，确定丢弃已填写内容吗？',
          confirmText: '放弃填写',
          destructive: true,
        }).then(({ confirmed }) => {
          if (confirmed) confirmLeaveChallenge()
          else {
            pendingTab = null
            history.pushState({ ...(history.state || {}), tab }, '', routePath(tab))
          }
        })
        history.pushState({ ...(history.state || {}), tab }, '', routePath(tab))
        return
      }
      challengeDirty = false
      tab = next
    }
    const onHashChange = () => {
      const nextSourceViewer = isSourceViewerLocation()
      if (nextSourceViewer) {
        sourceViewer = true
        sourcePage = sourcePageFromLocation()
        sourceAction = sourceActionFromLocation()
        return
      }
      if (sourceViewer) sourceViewer = false
    }
    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHashChange)
    window.addEventListener('lianke-open-training', openTrainingFromNotification)
    if (window.__liankeOpenTrainingRequested) openTrainingFromNotification()
    const onVisibilityChange = () => {
      syncWakeLock(Boolean(session && !session.paused))
      if (document.visibilityState === 'visible') {
        void updateWebAssetsWhenSafe()
        void checkNativeAppUpdateWhenVisible()
        requestAutoSync(true)
      } else if (pendingWebAssetUpdate && !session) {
        void updateWebAssetsWhenSafe()
      }
    }
    const onPageShow = () => {
      void updateWebAssetsWhenSafe()
      void checkNativeAppUpdateWhenVisible()
      requestAutoSync(true)
    }
    const onAuthChange = () => {
      accountSession = cloudSession()
      requestAutoSync(true)
    }
    const onOnline = () => requestAutoSync(true)
    const onSleepRecordCompleted = () => requestAutoSync(true, { sleep: true })
    const onOAuthCallback = () => {
      authCallback = Boolean(window.__liankeOAuthCallbackQuery)
    }
    const onRequestSignOut = () => requestSignOut()
    const onStartChallengeTraining = (event) => startChallengeTraining(event)
    const onReturnToChallenge = (event) => returnToChallenge(event)
    window.addEventListener('lianke-auth-change', onAuthChange)
    window.addEventListener('lianke-oauth-callback', onOAuthCallback)
    window.addEventListener('request-sign-out', onRequestSignOut)
    window.addEventListener('lianke-start-challenge-training', onStartChallengeTraining)
    window.addEventListener('lianke-return-to-challenges', onReturnToChallenge)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onOnline)
    window.addEventListener('lianke-sleep-record-completed', onSleepRecordCompleted)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('hashchange', onHashChange)
      window.removeEventListener('lianke-open-training', openTrainingFromNotification)
      window.removeEventListener('lianke-auth-change', onAuthChange)
      window.removeEventListener('lianke-oauth-callback', onOAuthCallback)
      window.removeEventListener('request-sign-out', onRequestSignOut)
      window.removeEventListener('lianke-start-challenge-training', onStartChallengeTraining)
      window.removeEventListener('lianke-return-to-challenges', onReturnToChallenge)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('lianke-sleep-record-completed', onSleepRecordCompleted)
      clearTimeout(autoSyncTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void setNativeScreenAwake(false)
      if (wakeLock) void wakeLock.release().catch(() => {})
    }
  })
  $: if (ready) {
    clearTimeout(dataSaveTimer)
    dataSaveTimer = setTimeout(() => void saveData(data), 150)
  }
  $: if (ready) {
    if (autoSyncFingerprint(data) !== autoSyncFingerprintValue) requestAutoSync()
  }
  $: if (ready) persistActiveSession(session)
  $: if (ready) syncWakeLock(Boolean(session && !session.paused))
  $: if (ready && !authCallback && !sourceViewer && !challengeShare && !downloadPage)
    void loadPageComponent(tab)

  $: if (
    ready &&
    pendingWebAssetUpdate &&
    !session &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden'
  )
    void updateWebAssetsWhenSafe()

  $: if (typeof window !== 'undefined') {
    window.__liankeTrainingActive = Boolean(session)
    window.dispatchEvent(new CustomEvent('lianke-training-state'))
  }

  async function openNativeUpdate() {
    if (!nativeUpdate?.apkUrl || nativeUpdateOpening) return
    nativeUpdateOpening = true
    await openNativeExternalUrl(nativeUpdate.apkUrl)
    nativeUpdateOpening = false
  }

  function dismissNativeUpdate() {
    nativeUpdate = null
  }

  async function checkNativeAppUpdateWhenVisible() {
    if (nativeUpdateCheckBusy) return
    nativeUpdateCheckBusy = true
    try {
      nativeUpdate = await checkNativeAppUpdate()
    } catch {
      // A temporary network failure should not interrupt app resume.
    } finally {
      nativeUpdateCheckBusy = false
    }
  }

  async function updateWebAssetsWhenSafe() {
    if (!nativeTrainingAvailable() || webAssetUpdateBusy) return
    if (session) {
      pendingWebAssetUpdate = true
      return
    }
    pendingWebAssetUpdate = false
    webAssetUpdateBusy = true
    try {
      // Keep the current route while the native WebView switches asset sets.
      // This means an update from /sleep stays on the sleep page.
      const result = await updateNativeWebAssets({ silentIfLatest: true, showProgressToast: true })
      if (result?.updated) {
        await autoUpdateManagedSchema().catch((error) => {
          console.warn('Automatic cloud schema update failed', error)
        })
      }
    } finally {
      webAssetUpdateBusy = false
    }
  }
</script>

<svelte:head>
  <title>{currentSeo.title}</title>
  <meta name="description" content={currentSeo.description} />
  <meta name="robots" content={isPublicSeoPage ? 'index,follow' : 'noindex,nofollow'} />
  <link rel="canonical" href={seoURL} />
  <meta property="og:title" content={currentSeo.title} />
  <meta property="og:description" content={currentSeo.description} />
  <meta property="og:url" content={seoURL} />
</svelte:head>

<div class:source-mode={sourceViewer} class:share-mode={challengeShare} class="app">
  {#if sourceViewer}
    <SourceViewerPage page={sourcePage} action={sourceAction} />
  {:else if authCallback}
    <div class="app-content">
      {#if ready}<AuthCallbackPage />{/if}
    </div>
  {:else}
    <aside
      class:collapsed={!sidebarOpen}
      class:share-sidebar-hidden={challengeShare}
      class="sidebar"
    >
      <button
        type="button"
        class="sidebar-brand"
        aria-label={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
        on:click={() => (sidebarOpen = !sidebarOpen)}
      >
        <span class="brand-icon-shell">
          <img class="brand-icon" src={appURL('fit-log-icon.png')} alt="练刻图标" />
        </span>
        {#if sidebarOpen}<span class="sidebar-brand-copy">
            <strong>
              练
              <span>刻</span>
            </strong>
            <small>FIT LOG</small>
          </span>{/if}
      </button>
      {#if sidebarOpen}<div class="sidebar-tagline">你的训练节奏、计划与进步</div>{/if}
      {#if sidebarOpen}
        {#if accountSession?.user?.email}
          <button type="button" class="sidebar-account" on:click={() => selectTab('settings')}>
            <span class="sidebar-account-label">当前账号</span>
            <strong>{accountSession.user.email}</strong>
          </button>
        {:else}
          <button
            class="sidebar-account sidebar-account-empty"
            on:click={() => selectTab('settings')}
          >
            <span class="sidebar-account-label">未登录</span>
            <strong>去设置登录账号</strong>
          </button>
        {/if}
      {/if}
      <nav class="sidebar-nav" aria-label="主导航">
        {#each [['train', '◉', '训练'], ['challenges', '⚑', '挑战闯关'], ['weight', '◒', '体重'], ['sleep', '☾', '睡眠'], ['stats', '▥', '数据分析'], ['settings', '⚙', '设置/备份']] as [id, icon, label]}
          <button
            class:active={!downloadPage && tab === id}
            class="sidebar-link"
            aria-label={label}
            title={sidebarOpen ? undefined : label}
            on:click={() => {
              selectTab(id)
            }}
          >
            <span aria-hidden="true">{icon}</span>
            {#if sidebarOpen}<span>{label}</span>{/if}
          </button>
        {/each}
      </nav>
      <div class="sidebar-bottom">
        <button
          class="sidebar-link sidebar-action sidebar-report-link"
          type="button"
          aria-label="上报问题日志"
          title={sidebarOpen ? undefined : '上报问题日志'}
          on:click={openLogReport}
        >
          <span aria-hidden="true">⚠</span>
          {#if sidebarOpen}<span>上报问题日志</span>{/if}
        </button>
        <a
          class="sidebar-link sidebar-action sidebar-download-link"
          href={appPath('download')}
          aria-label="下载 Android App"
          title={sidebarOpen ? undefined : '下载 Android App'}
          on:click={openDownloadPage}
        >
          <span aria-hidden="true">↓</span>
          {#if sidebarOpen}<span>下载 Android App</span>{/if}
        </a>
        {#if accountSession?.user?.email}
          <button
            class="sidebar-link sidebar-action"
            aria-label="退出登录"
            title={sidebarOpen ? undefined : '退出登录'}
            on:click={requestSignOut}
          >
            <span aria-hidden="true">↪</span>
            {#if sidebarOpen}<span>退出登录</span>{/if}
          </button>
          <button
            class="sidebar-link sidebar-action danger"
            aria-label="注销账号"
            title={sidebarOpen ? undefined : '注销账号'}
            on:click={openDeleteAccount}
          >
            <span aria-hidden="true">⌫</span>
            {#if sidebarOpen}<span>注销账号</span>{/if}
          </button>
        {/if}
        <button
          class="sidebar-collapse"
          aria-label={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
          on:click={() => (sidebarOpen = !sidebarOpen)}
        >
          {sidebarOpen ? '‹' : '›'}
        </button>
      </div>
    </aside>
    {#if sidebarOpen && !challengeShare}<button
        class="sidebar-backdrop"
        aria-label="收起导航"
        on:click={() => (sidebarOpen = false)}
      ></button>{/if}
    <main class="app-content">
      <header class:public-header={headerVariant === 'brand'} class="top">
        {#if headerVariant === 'brand'}
          <a class="public-header-brand" href={appPath('')} aria-label="返回练刻首页">
            <span class="public-header-icon-shell">
              <img src={appURL('fit-log-icon.png')} alt="" />
            </span>
            <span class="public-header-copy">
              <strong>
                练
                <span>刻</span>
              </strong>
              <small>FIT LOG</small>
            </span>
          </a>
        {:else}
          <div>
            <div class="brand-lockup">
              <button
                class="mobile-sidebar-toggle"
                aria-label="打开导航"
                on:click={() => (sidebarOpen = true)}
              >
                ☰
              </button>
              <div class="logo">
                练
                <span>刻</span>
                <small>FIT LOG</small>
              </div>
            </div>
            <div class="muted small brand-subtitle">你的训练节奏、计划与进步</div>
          </div>
          <span class="pill">{today}</span>
        {/if}
      </header>
      {#if downloadPage}
        <DownloadPage />
      {:else if challengeShare}
        <ChallengeSharePage />
      {:else if ready}
        {#if pageLoadErrors[tab]}
          <p class="page-error">{pageLoadErrors[tab]}</p>
        {:else if !pageComponents[tab]}
          <p class="page-loading">正在加载页面…</p>
        {:else if tab === 'train'}<svelte:component
            this={pageComponents.train}
            bind:data
            bind:session
            bind:review
            bind:quickItems
            bind:quickStartRequest
            {screenAwake}
          />
        {:else if tab === 'challenges'}<svelte:component
            this={pageComponents.challenges}
            bind:data
            bind:dirty={challengeDirty}
            on:startChallengeTraining={(event) => startChallengeTraining(event)}
          />
        {:else if tab === 'weight'}<svelte:component this={pageComponents.weight} bind:data />
        {:else if tab === 'sleep'}<svelte:component this={pageComponents.sleep} bind:data />
        {:else if tab === 'stats'}<svelte:component this={pageComponents.stats} bind:data />
        {:else}<svelte:component this={pageComponents.settings} bind:data />{/if}
      {/if}
    </main>
  {/if}
  <GlobalDialog />
  {#if ready && !authCallback && !sourceViewer && !challengeShare && !downloadPage}<PwaInstall
    />{/if}
  {#if nativeUpdate}
    <aside class="native-update-banner" aria-live="polite">
      <div>
        <strong>发现练刻新版本 v{nativeUpdate.latestVersion}</strong>
      </div>
      <button
        class="btn primary"
        type="button"
        on:click={openNativeUpdate}
        disabled={nativeUpdateOpening}
      >
        {nativeUpdateOpening ? '正在打开…' : '立即更新'}
      </button>
      <button
        class="native-update-dismiss"
        type="button"
        aria-label="关闭版本更新提示"
        on:click={dismissNativeUpdate}
      >
        ×
      </button>
    </aside>
  {/if}
  {#if !authCallback}<GlobalToast />{/if}
</div>
