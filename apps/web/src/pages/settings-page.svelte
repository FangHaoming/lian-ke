<script>
  import { onMount } from 'svelte'
  import { defaults, completedRecords } from '../lib/workout-model.js'
  import { normalizeChallenges } from '../lib/challenge-model.js'
  import { requestPersistentStorage } from '../lib/data.js'
  import initSql from '../lib/init.sql?raw'
  import { playSound } from '../lib/sound.js'
  import Select from '@lianke/ui/select.svelte'
  import ToggleSwitch from '../components/toggle-switch.svelte'
  import CheckboxGroup from '../components/checkbox-group.svelte'
  import ConfirmDialogInput from '../components/confirm-dialog-input.svelte'
  import PwaInstall from '../components/pwa-install.svelte'
  import { requestConfirm } from '../lib/confirm-dialog.js'
  import { soundOptions } from '../lib/select-options.js'
  import { showToast } from '../lib/toast.js'
  import LogReportDialog from '../components/log-report-dialog.svelte'
  import { buildLogReport, submitLogReport } from '../lib/log-report.js'
  import { developerOptionsEnabled, setDeveloperOptions } from '../lib/mobile-debug.js'
  import {
    cloudConfig,
    cloudSession,
    signOut,
    deleteAccount,
    deleteRemoteData,
    saveCloudConfig,
    authenticate,
    syncData,
    loadSyncBaseline,
    saveSyncBaseline,
    pendingSyncCounts,
    loadSyncSelection,
    saveSyncSelection,
    connectSupabase,
    disconnectSupabase,
    supabaseManagementSession,
    listSupabaseProjects,
    getSupabaseProjectPublishableKey,
    configureSupabaseAuth,
    initializeSupabaseProject,
    DATA_SCHEMA_VERSION,
    supabaseProjectRef,
    loadProjectCloudConfig,
    saveProjectCloudConfig,
  } from '../lib/cloud.js'
  export let data
  let developerOptions = developerOptionsEnabled()
  let developerOptionsBusy = false
  let logReportOpen = false
  let logReportBusy = false
  let logReportError = ''
  let logReportCode = ''

  async function toggleDeveloperOptions() {
    developerOptionsBusy = true
    try {
      await setDeveloperOptions(developerOptions)
      showToast(developerOptions ? '移动端调试已开启' : '移动端调试已关闭', { type: 'success' })
    } catch (error) {
      developerOptions = false
      showToast('移动端调试启动失败，请重试', { type: 'error' })
      console.error('移动端调试启动失败', error)
    } finally {
      developerOptionsBusy = false
    }
  }
  let config = cloudConfig()
  let session = cloudSession()
  let email = '',
    password = '',
    status = '',
    statusType = 'info',
    busy = false
  let deletePassword = ''
  let deletePasswordError = ''
  let managementSession = supabaseManagementSession()
  let managementProjects = []
  let selectedProjectRef = ''
  let managementProjectsLoadError = false
  let managementAuthExpired = false
  const PROJECTS_KEY = 'lianke_supabase_projects'
  const SELECTED_PROJECT_KEY = 'lianke_supabase_selected_project'
  const INITIALIZED_PROJECT_KEY = 'lianke_supabase_initialized_project'
  let syncSelection = loadSyncSelection()
  let syncBaseline = loadSyncBaseline()
  function setStatus(message, type = 'info', duration = 2800, options = {}) {
    status = message
    statusType = type
    showToast(message, { type, duration, ...options })
  }
  function deletePasswordMessage(error) {
    const message = String(error?.message || '').toLowerCase()
    if (message.includes('invalid login credentials') || message.includes('invalid password'))
      return '当前密码不正确，请重新输入。'
    if (message.includes('email not confirmed')) return '账号邮箱尚未验证，请先完成邮箱验证。'
    return '密码验证失败，请检查密码后重试。'
  }
  function authErrorMessage(error, action) {
    const code = String(error?.code || '').toLowerCase()
    const message = String(error?.message || '').toLowerCase()
    if (['invalid_credentials', 'invalid_grant'].includes(code))
      return '邮箱或密码不正确，请检查后重试。'
    if (code === 'email_not_confirmed') return '账号邮箱尚未验证，请先完成邮箱验证。'
    if (['email_exists', 'user_already_registered'].includes(code))
      return '该邮箱已注册，请直接登录。'
    if (message.includes('invalid login credentials') || message.includes('invalid password'))
      return '邮箱或密码不正确，请检查后重试。'
    if (message.includes('email not confirmed')) return '账号邮箱尚未验证，请先完成邮箱验证。'
    if (message.includes('user already registered')) return '该邮箱已注册，请直接登录。'
    return action === 'signup'
      ? '注册失败，请检查填写的信息后重试。'
      : '登录失败，请检查账号信息后重试。'
  }
  const syncOptions = [
    { value: 'exerciseNames', label: '动作' },
    { value: 'plans', label: '训练计划' },
    { value: 'records', label: '训练记录' },
    { value: 'weights', label: '体重' },
    { value: 'sleep', label: '睡眠' },
    { value: 'sounds', label: '提示音' },
    { value: 'challenges', label: '挑战成绩' },
  ]
  $: syncPreview = buildSyncPreview(data, syncSelection, syncBaseline)
  $: allSyncSelected =
    syncOptions.length > 0 && syncOptions.every((option) => syncSelection[option.value])

  function loadCachedManagedProjects() {
    try {
      managementProjects = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]')
      if (!Array.isArray(managementProjects)) managementProjects = []
      if (managementProjects.length === 0) {
        const configuredURL = String(config?.url || '')
        const projectRef = configuredURL.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i)?.[1]
        if (projectRef) managementProjects = [{ ref: projectRef, name: projectRef }]
      }
      if (managementProjects.length === 0) {
        const initialized = JSON.parse(localStorage.getItem(INITIALIZED_PROJECT_KEY) || 'null')
        if (initialized?.ref) managementProjects = [{ ref: initialized.ref, name: initialized.ref }]
      }
      if (managementProjects.length === 0) {
        const selectedRef = localStorage.getItem(SELECTED_PROJECT_KEY) || ''
        if (selectedRef) managementProjects = [{ ref: selectedRef, name: selectedRef }]
      }
      selectedProjectRef =
        localStorage.getItem(SELECTED_PROJECT_KEY) || managementProjects[0]?.ref || ''
    } catch {
      managementProjects = []
      selectedProjectRef = ''
    }
  }

  function buildSyncPreview(currentData, selection, baseline) {
    const counts = pendingSyncCounts(currentData, baseline)
    return syncOptions
      .filter((option) => selection[option.value])
      .map((option) => ({ ...option, count: counts[option.value] }))
  }
  onMount(() => {
    const onAuthChange = () => (session = cloudSession())
    const onOpenDeleteAccount = () => requestDeleteAccount()
    window.addEventListener('lianke-auth-change', onAuthChange)
    window.addEventListener('open-delete-account', onOpenDeleteAccount)
    loadCachedManagedProjects()
    restoreProjectConfig()
    if (hasMatchingProjectConfig()) saveProjectCloudConfig(selectedProjectRef, config)
    if (!hasMatchingProjectConfig() && session) {
      signOut()
      session = null
      notifyAuthChange()
    }
    if (managementSession) {
      loadManagedProjects({ autoInitialize: true })
    }
    return () => {
      window.removeEventListener('lianke-auth-change', onAuthChange)
      window.removeEventListener('open-delete-account', onOpenDeleteAccount)
    }
  })
  function notifyAuthChange() {
    window.dispatchEvent(new CustomEvent('lianke-auth-change'))
  }

  function hasMatchingProjectConfig() {
    return !selectedProjectRef || supabaseProjectRef(config?.url) === selectedProjectRef
  }

  function restoreProjectConfig() {
    const cachedConfig = loadProjectCloudConfig(selectedProjectRef)
    if (!cachedConfig) return false
    config = { ...config, ...cachedConfig }
    saveCloudConfig(config)
    return true
  }

  async function connectManagedSupabase() {
    try {
      managementAuthExpired = false
      setStatus('正在打开云端连接……', 'info', 0, { closable: true })
      await connectSupabase()
    } catch (error) {
      setStatus(error.message, 'error')
    }
  }
  async function loadManagedProjects({ autoInitialize = false } = {}) {
    if (!autoInitialize) setStatus('正在刷新数据空间……', 'info', 0)
    try {
      managementProjects = await listSupabaseProjects()
      managementProjectsLoadError = false
      managementAuthExpired = false
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(managementProjects))
      const savedProjectRef = localStorage.getItem(SELECTED_PROJECT_KEY)
      selectedProjectRef =
        managementProjects.find((project) => project.ref === savedProjectRef)?.ref ||
        managementProjects[0]?.ref ||
        ''
      localStorage.setItem(SELECTED_PROJECT_KEY, selectedProjectRef)
      const hasCachedConfig = restoreProjectConfig()
      let initialized = null
      try {
        initialized = JSON.parse(localStorage.getItem(INITIALIZED_PROJECT_KEY) || 'null')
      } catch {
        initialized = null
      }
      if (
        autoInitialize &&
        managementProjects.length > 0 &&
        !hasCachedConfig &&
        (!initialized ||
          initialized.ref !== selectedProjectRef ||
          initialized.version !== DATA_SCHEMA_VERSION)
      ) {
        await initializeManagedProject()
      }
      if (!autoInitialize) setStatus('数据空间刷新成功', 'success')
    } catch (error) {
      managementProjectsLoadError = true
      managementAuthExpired = error?.code === 'SUPABASE_MANAGEMENT_UNAUTHORIZED'
      // Keep the last successful project list so the user can continue using
      // the cached project while the management API is temporarily unavailable.
      loadCachedManagedProjects()
      restoreProjectConfig()
      setStatus(error.message, 'error')
    }
  }
  async function initializeManagedProject() {
    if (!selectedProjectRef) return
    busy = true
    setStatus('正在设置云端同步，请稍候……', 'info', 0)
    try {
      localStorage.setItem(SELECTED_PROJECT_KEY, selectedProjectRef)
      await configureSupabaseAuth(selectedProjectRef)
      await initializeSupabaseProject(selectedProjectRef, initSql)
      const anonKey = await getSupabaseProjectPublishableKey(selectedProjectRef)
      config = { ...config, url: `https://${selectedProjectRef}.supabase.co`, anonKey }
      saveCloudConfig(config)
      saveProjectCloudConfig(selectedProjectRef, config)
      localStorage.setItem(
        INITIALIZED_PROJECT_KEY,
        JSON.stringify({ ref: selectedProjectRef, version: DATA_SCHEMA_VERSION }),
      )
      setStatus('云端已准备就绪', 'success')
      return true
    } catch (error) {
      managementAuthExpired = error?.code === 'SUPABASE_MANAGEMENT_UNAUTHORIZED'
      setStatus(error.message, 'error')
      return false
    } finally {
      busy = false
    }
  }
  async function handleProjectChange(event) {
    selectedProjectRef = event.detail.value
    localStorage.setItem(SELECTED_PROJECT_KEY, selectedProjectRef)
    signOut()
    session = null
    notifyAuthChange()
    if (restoreProjectConfig()) {
      setStatus('数据空间已切换，请重新登录', 'success')
      return
    }
    const initialized = await initializeManagedProject()
    if (!initialized) return
    setStatus('数据空间已切换，请重新登录', 'success')
  }
  function disconnectManagedSupabase() {
    disconnectSupabase()
    signOut()
    session = null
    notifyAuthChange()
    managementSession = null
    managementProjects = []
    selectedProjectRef = ''
    localStorage.removeItem(PROJECTS_KEY)
    localStorage.removeItem(SELECTED_PROJECT_KEY)
    localStorage.removeItem(INITIALIZED_PROJECT_KEY)
    setStatus('已断开云端连接')
  }

  function reconnectManagedSupabase() {
    disconnectSupabase()
    managementSession = null
    managementAuthExpired = false
    void connectManagedSupabase()
  }
  async function auth(action) {
    try {
      if (!hasMatchingProjectConfig()) {
        throw Error('当前数据空间没有可用的本地配置，请点击“刷新数据空间”按钮完成初始化后再登录。')
      }
      await authenticate(action, email.trim(), password)
      session = cloudSession()
      notifyAuthChange()
      if (action === 'signup') {
        setStatus('注册成功，请检查邮箱', 'success')
        return
      }
      await requestPersistentStorage()
      setStatus('登录成功', 'success')
    } catch (error) {
      setStatus(authErrorMessage(error, action), 'error')
    }
  }
  function requestDeleteAccount() {
    deletePassword = ''
    deletePasswordError = ''
    openDeleteAccountDialog()
  }
  function requestDeleteRemoteData() {
    if (!session?.user?.email || busy) return
    const selectedOptions = syncOptions.filter((option) => syncSelection[option.value])
    if (!selectedOptions.length) {
      setStatus('请至少选择一项要删除的远端数据', 'error')
      return
    }
    deletePassword = ''
    deletePasswordError = ''
    openDeleteRemoteDataDialog(selectedOptions)
  }
  function openDeleteRemoteDataDialog(selectedOptions) {
    requestConfirm({
      title: '删除远端数据',
      children: ConfirmDialogInput,
      childrenProps: {
        message: `本次将删除：${selectedOptions.map((option) => option.label).join('、')}。\n未选中的数据和当前设备的本地数据不会受影响。此操作不可撤销。`,
        input: {
          label: '当前密码',
          type: 'password',
          autocomplete: 'current-password',
          placeholder: '输入当前账号密码',
          value: deletePassword,
          disabled: busy,
          onInput: (value) => (deletePassword = value),
          error: deletePasswordError,
        },
      },
      confirmText: busy ? '验证中……' : deletePasswordError ? '重新验证' : '确认删除远端数据',
      destructive: true,
    }).then(({ confirmed }) => {
      if (confirmed) confirmDeleteRemoteData(selectedOptions)
    })
  }
  async function confirmDeleteRemoteData(selectedOptions) {
    if (!session?.user?.email || busy) return
    if (!deletePassword) {
      deletePasswordError = '请输入当前账号密码'
      openDeleteRemoteDataDialog(selectedOptions)
      return
    }
    busy = true
    deletePasswordError = ''
    setStatus('正在验证密码……')
    try {
      await authenticate('signin', session.user.email, deletePassword)
    } catch (error) {
      deletePasswordError = deletePasswordMessage(error)
      deletePassword = ''
      busy = false
      openDeleteRemoteDataDialog(selectedOptions)
      return
    }
    setStatus('正在删除远端数据……')
    try {
      await deleteRemoteData(
        Object.fromEntries(selectedOptions.map((option) => [option.value, true])),
      )
      setStatus('当前账号的远端数据已删除，本地数据未改变', 'success')
    } catch (error) {
      setStatus(`删除远端数据失败：${error.message}`, 'error')
    } finally {
      busy = false
      deletePassword = ''
    }
  }
  function openDeleteAccountDialog() {
    requestConfirm({
      title: '注销账号',
      children: ConfirmDialogInput,
      childrenProps: {
        input: {
          label: '当前密码',
          type: 'password',
          autocomplete: 'current-password',
          placeholder: '输入当前账号密码',
          value: deletePassword,
          disabled: busy,
          onInput: (value) => (deletePassword = value),
          error: deletePasswordError,
        },
      },
      confirmText: busy ? '处理中……' : deletePasswordError ? '重新验证' : '确认注销',
      destructive: true,
    }).then(({ confirmed }) => {
      if (confirmed) confirmDeleteAccount()
    })
  }
  async function confirmDeleteAccount() {
    if (!session?.user?.email) return
    if (!deletePassword) {
      deletePasswordError = '请输入当前账号密码'
      openDeleteAccountDialog()
      return
    }
    busy = true
    deletePasswordError = ''
    setStatus('正在注销账号……')
    try {
      await authenticate('signin', session.user.email, deletePassword)
      await deleteAccount()
      session = null
      notifyAuthChange()
      email = ''
      password = ''
      deletePassword = ''
      setStatus('账号已注销', 'success')
    } catch (error) {
      deletePasswordError = deletePasswordMessage(error)
      deletePassword = ''
      busy = false
      openDeleteAccountDialog()
    } finally {
      busy = false
    }
  }
  async function sync(direction) {
    if (busy) return
    busy = true
    setStatus('正在同步……', 'info', 0)
    try {
      const result = await syncData(direction, data, syncSelection)
      if (direction === 'download') {
        data = result
      }
      if (direction === 'download' || direction === 'upload') {
        saveSyncBaseline(direction === 'download' ? result : data, syncSelection)
        syncBaseline = loadSyncBaseline()
      }
      await requestPersistentStorage()
      setStatus(syncStatus(direction, result), 'success')
    } catch (error) {
      setStatus(`同步失败：${error.message}`, 'error')
    } finally {
      busy = false
    }
  }
  function requestSync(direction) {
    const selectedOptions = syncOptions.filter((option) => syncSelection[option.value])
    if (!selectedOptions.length) {
      setStatus('请至少选择一项同步内容', 'error')
      return
    }
    requestConfirm({
      title: '确认同步',
      message:
        direction === 'upload'
          ? `将把本地新增或变更的数据合并到当前账号的云端。\n同步内容：${selectedOptions.map((option) => option.label).join('、')}`
          : `将把当前账号云端新增或变更的数据合并到本地。\n同步内容：${selectedOptions.map((option) => option.label).join('、')}`,
      confirmText: '确认同步',
    }).then(({ confirmed }) => {
      if (confirmed) sync(direction)
    })
  }
  function updateSyncSelection(event) {
    syncSelection = Object.fromEntries(
      syncOptions.map((option) => [option.value, event.detail.includes(option.value)]),
    )
    saveSyncSelection(syncSelection)
  }
  function toggleAllSyncSelection() {
    updateSyncSelection({
      detail: allSyncSelected ? [] : syncOptions.map((option) => option.value),
    })
  }
  function syncStatus(direction, result) {
    const details = []
    if (direction === 'upload') {
      if (syncSelection.plans) details.push(`${result.plans} 个计划`)
      if (syncSelection.records) details.push(`训练记录新增/更新 ${result.records} 条`)
      if (syncSelection.weights) details.push(`体重新增/更新 ${result.weights} 条`)
      if (syncSelection.sleep) details.push(`睡眠新增/更新 ${result.sleep} 条`)
      if (syncSelection.exerciseNames) details.push(`${result.names} 个动作`)
      if (syncSelection.sounds) details.push('提示音')
      if (syncSelection.challenges) details.push(`挑战成绩新增/更新 ${result.challenges} 条`)
      return `本地同步到远端成功：${details.join('；')}已同步`
    }
    if (syncSelection.plans) details.push(`${result.plans.length} 个计划`)
    if (syncSelection.records) details.push(`${result.records.length} 条记录`)
    if (syncSelection.weights) details.push(`${result.weights.length} 条体重记录（合并后）`)
    if (syncSelection.sleep) details.push(`${result.sleepRecords.length} 条睡眠记录`)
    if (syncSelection.exerciseNames) details.push(`${result.exerciseNames.length} 个动作`)
    if (syncSelection.sounds) details.push('提示音')
    if (syncSelection.challenges) details.push(`${result.challenges.attempts.length} 条挑战成绩`)
    return `远端增量合并到本地成功：${details.join('、')}`
  }
  function exportData() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `练刻-训练备份-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function importData(event) {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      if (!Array.isArray(parsed.plans) || !Array.isArray(parsed.records))
        throw Error('备份文件结构不正确')
      const challenges = normalizeChallenges(parsed.challenges, { strict: true })
      if (confirm('导入将覆盖当前全部本地数据（包括挑战成绩），是否继续？')) {
        data = { ...defaults(), ...parsed, records: completedRecords(parsed.records), challenges }
        setStatus('导入成功', 'success')
      }
    } catch (error) {
      setStatus(`导入失败：${error.message}`, 'error')
    }
    event.currentTarget.value = ''
  }
  function clearLocalData() {
    const base = defaults()
    data = {
      ...base,
      plans: [],
      records: [],
      selected: null,
      exerciseNames: [],
    }
    setStatus('本地数据已清空', 'success')
  }
  function openLogReport() {
    logReportError = ''
    logReportCode = ''
    logReportOpen = true
  }
  function closeLogReport() {
    if (logReportBusy) return
    logReportOpen = false
  }
  async function submitCurrentLogReport(event) {
    logReportBusy = true
    logReportError = ''
    try {
      const report = await buildLogReport(event.detail.message)
      const result = await submitLogReport(report)
      logReportCode = result.reportCode
      showToast('日志上报成功', { type: 'success' })
    } catch (error) {
      logReportError = error?.message || '日志上报失败，请稍后重试。'
    } finally {
      logReportBusy = false
    }
  }
</script>

<header class="settings-heading">
  <h1>设置与备份</h1>
  <p class="muted">先用本地功能开始训练；需要多设备同步时，再配置云端账号。</p>
</header>

<section class="panel settings-advanced-body">
  <section class="settings-advanced-section supabase-managed-setup">
    <div class="row between settings-panel-heading">
      <h3>开启云端同步</h3>
      {#if managementSession}
        <button class="btn tiny" type="button" on:click={disconnectManagedSupabase}>断开</button>
      {/if}
    </div>
    <p class="muted small">连接后可在不同设备间同步训练数据，设置过程会自动完成。</p>
    {#if !managementSession}
      <button class="btn primary" type="button" on:click={connectManagedSupabase}>连接云端</button>
    {:else}
      <div class="row supabase-project-actions">
        {#if managementProjects.length || managementProjectsLoadError}
          {#if managementProjects.length}
            <label class="supabase-project-picker">
              <span>数据空间</span>
              <Select
                label="数据空间"
                options={managementProjects.map((project) => ({
                  value: project.ref,
                  label: project.name || project.ref,
                }))}
                value={selectedProjectRef}
                on:change={handleProjectChange}
              />
            </label>
            {#if managementProjectsLoadError}
              <span class="supabase-project-status" role="status" aria-live="polite">
                <span class="supabase-project-status-icon" aria-hidden="true">!</span>
                <span>
                  <strong>数据空间列表暂时无法更新</strong>
                  <small>当前选中的数据空间仍可使用，点击“刷新数据空间”重试</small>
                </span>
              </span>
            {/if}
          {:else}
            <span class="muted small">数据空间加载失败，请重试。</span>
          {/if}
          <button class="btn" type="button" disabled={busy} on:click={() => loadManagedProjects()}>
            刷新数据空间
          </button>
          {#if managementAuthExpired}
            <button
              class="btn primary"
              type="button"
              disabled={busy}
              on:click={reconnectManagedSupabase}
            >
              重新连接云端
            </button>
          {:else if managementProjects.length}
            <button
              class="btn primary"
              type="button"
              disabled={busy}
              on:click={initializeManagedProject}
            >
              重新设置同步
            </button>
          {/if}
        {/if}
      </div>
    {/if}
  </section>
</section>
<section class="panel cloud-account-card">
  <div class="cloud-account-heading">
    <div>
      <h3>云端账号</h3>
      <p class="muted small">登录云端账号，在不同设备间同步训练数据。</p>
    </div>
  </div>

  {#if session?.user?.email}
    <div class="cloud-signed-in">
      <span class="muted small">已登录账号</span>
      <strong>{session.user.email}</strong>
    </div>
    <div class="cloud-auth-actions cloud-account-actions">
      <button
        type="button"
        class="btn cloud-sign-out"
        on:click={() => {
          window.dispatchEvent(new CustomEvent('request-sign-out'))
        }}
      >
        退出登录
      </button>
      <button
        type="button"
        class="btn red cloud-delete-account"
        disabled={busy}
        on:click={requestDeleteAccount}
      >
        注销账号
      </button>
    </div>
  {:else}
    <div class="cloud-auth-fields">
      <label class="field">
        邮箱
        <input
          type="email"
          autocomplete="email"
          placeholder="name@example.com"
          bind:value={email}
        />
      </label>
      <label class="field">
        密码
        <input
          type="password"
          autocomplete="current-password"
          placeholder="输入密码"
          bind:value={password}
        />
      </label>
    </div>

    <div class="cloud-auth-actions">
      <button type="button" class="btn primary" on:click={() => auth('signin')}>登录</button>
      <button type="button" class="btn ghost" on:click={() => auth('signup')}>注册账号</button>
    </div>
  {/if}
  <div class="cloud-divider"></div>

  <div class="cloud-sync-heading">
    <div>
      <h3>数据同步</h3>
      <p class="muted small">选择本次需要同步或删除的数据；选择会保存在本机。</p>
    </div>
    {#if busy}<span class="cloud-syncing">同步中</span>{/if}
  </div>
  <CheckboxGroup
    options={syncOptions}
    value={syncOptions
      .filter((option) => syncSelection[option.value])
      .map((option) => option.value)}
    legend="同步内容"
    actionChecked={allSyncSelected}
    disabled={busy}
    on:change={updateSyncSelection}
    on:action={toggleAllSyncSelection}
  />
  {#if syncPreview.length}
    <div class="cloud-sync-preview" aria-live="polite">
      <div class="cloud-sync-preview-heading">
        <strong>本地待同步数据</strong>
        <small>
          {syncBaseline ? '与上次远端同步后的数据对比' : '尚无远端基线，暂按本地数据统计'}
        </small>
      </div>
      <div class="cloud-sync-preview-list">
        {#each syncPreview as item}
          <span>
            <b>{item.count}</b>
            条{item.label}
          </span>
        {/each}
      </div>
    </div>
  {/if}
  <div class="cloud-sync-actions">
    <button
      type="button"
      class="cloud-sync-button"
      disabled={busy}
      on:click={() => requestSync('upload')}
    >
      <span class="cloud-sync-icon" aria-hidden="true">↑</span>
      <span>
        <strong>本地同步到远端</strong>
        <small>仅合并本地新增或变更的数据</small>
      </span>
    </button>
    <button
      type="button"
      class="cloud-sync-button"
      disabled={busy}
      on:click={() => requestSync('download')}
    >
      <span class="cloud-sync-icon" aria-hidden="true">↓</span>
      <span>
        <strong>远端同步到本地</strong>
        <small>仅合并云端新增或变更的数据</small>
      </span>
    </button>
  </div>
  <div class="cloud-remote-danger-zone">
    <button
      type="button"
      class="btn red cloud-delete-remote"
      disabled={busy}
      on:click={requestDeleteRemoteData}
    >
      删除远端数据
    </button>
    <small>仅删除当前登录账号的云端数据，不影响本地数据和账号。</small>
  </div>
</section>
<section class="panel">
  <h3>独立提示音</h3>
  {#each [['set', '每组训练结束'], ['rest', '休息结束'], ['finish', '全部训练完成']] as [key, label]}<div
      class="field sound-setting"
      style="margin:12px 0"
    >
      <span>{label}</span>
      <div class="sound-setting-controls">
        <Select
          {label}
          options={soundOptions}
          bind:value={data.sounds[key]}
          on:change={() => (data = data)}
        />
        <button class="btn tiny" type="button" on:click={() => playSound(data.sounds[key])}>
          试听 ▶
        </button>
      </div>
    </div>{/each}
  <ToggleSwitch
    label="倒数结束震动"
    description="倒计时归零时，与提示音同时触发设备震动。"
    separated
    bind:checked={data.sounds.vibrate}
    on:change={() => (data = data)}
  />
</section>
<section class="panel">
  <h3>本地数据</h3>
  <p class="muted">
    计划、记录、体重、睡眠和挑战成绩保存在当前浏览器，也可通过“导出 JSON 备份”保存。建议定期备份。
  </p>
  <div class="row">
    <button class="btn primary" on:click={exportData}>导出 JSON 备份</button>
    <label class="btn">
      导入 JSON 备份
      <input type="file" accept="application/json,.json" hidden on:change={importData} />
    </label>
    <button
      class="btn red"
      on:click={() => {
        if (confirm('确定清空全部本地数据吗？')) clearLocalData()
      }}
    >
      清空全部数据
    </button>
  </div>
</section>
<PwaInstall mode="settings" />
<section class="panel">
  <h3>问题反馈</h3>
  <p class="muted small">遇到异常时，一键提交最近日志，帮助排查 App 问题。</p>
  <button class="btn primary" type="button" on:click={openLogReport}>上报问题日志</button>
</section>
<section class="panel">
  <ToggleSwitch
    label="开发人员选项"
    description="开启 vConsole，查看日志、网络请求和本地存储；仅在当前设备保存此设置。"
    bind:checked={developerOptions}
    disabled={developerOptionsBusy}
    on:change={toggleDeveloperOptions}
  />
</section>
<LogReportDialog
  open={logReportOpen}
  busy={logReportBusy}
  error={logReportError}
  reportCode={logReportCode}
  on:submit={submitCurrentLogReport}
  on:close={closeLogReport}
/>
