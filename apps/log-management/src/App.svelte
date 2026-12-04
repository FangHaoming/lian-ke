<script>
  import { onMount } from 'svelte'
  import GlobalToast from '@lianke/ui/global-toast.svelte'
  import Select from '@lianke/ui/select.svelte'
  import { showToast } from '@lianke/ui/toast.js'
  import {
    assertAdmin,
    createReportShare,
    getReportByCode,
    getSharedReport,
    listReports,
    restoreSession,
    signIn,
    signOut,
    updateReportStatus,
  } from './lib/log-supabase.js'

  let currentSession = null
  let admin = null
  let loading = true
  let busy = false
  let error = ''
  let email = ''
  let password = ''
  let reports = []
  let selected = null
  let selectedEvent = null
  let eventTab = 'all'
  let storageTab = 'localStorage'
  let networkDetailTab = 'headers'
  let statusFilter = ''
  let searchFilter = ''
  let readOnlyShare =
    typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('share'))
  let shareBusy = false
  const basePath = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  const statusOptions = [
    { value: '', label: '全部状态' },
    { value: 'new', label: '新建' },
    { value: 'investigating', label: '排查中' },
    { value: 'resolved', label: '已解决' },
    { value: 'ignored', label: '忽略' },
  ]
  const statusLabels = Object.fromEntries(statusOptions.map((option) => [option.value, option.label]))

  function routeCode() {
    if (typeof window === 'undefined') return ''
    const pathname = basePath && window.location.pathname.startsWith(basePath)
      ? window.location.pathname.slice(basePath.length) || '/'
      : window.location.pathname
    const match = pathname.match(/^\/detail\/([^/]+)\/?$/)
    return match ? decodeURIComponent(match[1]) : ''
  }

  function routeShareToken() {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('share') || ''
  }

  function navigate(path) {
    window.history.pushState({}, '', `${basePath}${path}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  async function syncRoute() {
    const code = routeCode()
    if (!code) {
      selected = null
      selectedEvent = null
      return
    }
    const token = routeShareToken()
    if (token) {
      readOnlyShare = true
      await openSharedReport(token)
    } else {
      readOnlyShare = false
      await openReportByCode(code)
    }
  }

  onMount(async () => {
    const handlePopState = () => syncRoute()
    window.addEventListener('popstate', handlePopState)
    const shareToken = routeShareToken()
    if (shareToken && routeCode()) {
      readOnlyShare = true
      await syncRoute()
    } else {
      currentSession = await restoreSession()
    }
    if (currentSession && !readOnlyShare) {
      try {
        admin = await assertAdmin(currentSession)
        if (routeCode()) await syncRoute()
        else await refreshReports()
      } catch (reason) {
        error = reason.message
      }
    }
    loading = false
    return () => window.removeEventListener('popstate', handlePopState)
  })

  async function login() {
    busy = true
    error = ''
    try {
      currentSession = await signIn(email.trim(), password)
      admin = await assertAdmin(currentSession)
      password = ''
      await refreshReports()
    } catch (reason) {
      currentSession = null
      error = reason.message || '登录失败'
    } finally {
      busy = false
    }
  }

  async function refreshReports() {
    busy = true
    error = ''
    try {
      reports = await listReports({ status: statusFilter, search: searchFilter })
    } catch (reason) {
      error = reason.message || '报告加载失败'
    } finally {
      busy = false
    }
  }

  async function openReport(report) {
    navigate(`/detail/${encodeURIComponent(report.report_code)}`)
  }

  async function openReportByCode(code) {
    busy = true
    error = ''
    try {
      selected = await getReportByCode(code)
      selectedEvent = null
      eventTab = 'all'
    } catch (reason) {
      selected = null
      error = reason.message || '报告加载失败'
    } finally {
      busy = false
    }
  }

  async function openSharedReport(token) {
    busy = true
    error = ''
    try {
      selected = await getSharedReport(token)
      if (!selected) throw new Error('分享链接无效或已过期')
      selectedEvent = null
      eventTab = 'all'
    } catch (reason) {
      selected = null
      error = reason.message || '分享链接无效或已过期'
    } finally {
      busy = false
      loading = false
    }
  }

  async function shareReport() {
    if (!selected || readOnlyShare) return
    shareBusy = true
    try {
      const result = await createReportShare(selected.report_code)
      const link = new URL(
        `${basePath}/detail/${encodeURIComponent(selected.report_code)}`,
        window.location.origin,
      )
      link.searchParams.set('share', result.token)
      const shareLink = link.toString()
      try {
        await navigator.clipboard.writeText(shareLink)
        showToast('只读分享链接已复制，有效期 7 天', { type: 'success' })
      } catch {
        showToast(`链接已生成，请手动复制：${shareLink}`, { duration: 0 })
      }
    } catch (reason) {
      showToast(reason.message || '分享链接生成失败', { type: 'error' })
    } finally {
      shareBusy = false
    }
  }

  function backToList() {
    navigate('/')
  }

  async function changeStatus(status) {
    if (!selected) return
    busy = true
    try {
      await updateReportStatus(selected.id, status)
      selected = { ...selected, status }
      reports = reports.map((item) => (item.id === selected.id ? { ...item, status } : item))
    } catch (reason) {
      error = reason.message || '状态更新失败'
    } finally {
      busy = false
    }
  }

  function logout() {
    signOut()
    currentSession = null
    admin = null
    selected = null
    selectedEvent = null
    reports = []
    navigate('/')
  }

  function eventType(entry) {
    if (entry.event_type === 'network' || entry.scope === 'network') return 'network'
    return 'console'
  }

  $: filteredEvents = (selected?.logs || []).filter(
    (entry) => eventTab === 'all' || eventType(entry) === eventTab,
  )

  function eventCount(type) {
    return (selected?.logs || []).filter((entry) => eventType(entry) === type).length
  }

  function reportStorage() {
    return selected?.storage || selected?.context?.storage || {}
  }

  function storageCount() {
    return Object.values(reportStorage()).reduce(
      (total, values) => total + Object.keys(values || {}).length,
      0,
    )
  }

  function storageEntries(storageName) {
    return Object.entries(reportStorage()[storageName] || {})
  }

  function contextWithoutStorage() {
    const { storage, ...context } = selected?.context || {}
    return context
  }

  function selectEvent(entry) {
    selectedEvent = entry
    if (eventType(entry) === 'network') networkDetailTab = 'headers'
  }

  function switchEventTab(tab) {
    eventTab = tab
    selectedEvent = null
  }

  function formatValue(value) {
    if (value === null || value === undefined) return '—'
    if (typeof value === 'string') {
      try {
        return JSON.stringify(JSON.parse(value), null, 2)
      } catch {
        return value
      }
    }
    try {
      return JSON.stringify(value, null, 2)
    } catch {
      return String(value)
    }
  }

  function formatDateTime(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return '—'
    const pad = (part) => String(part).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }

  function formatStatus(value) {
    return statusLabels[value] || value || '未知'
  }

  function queryPayload(url) {
    try {
      const params = new URL(url, window.location.origin).searchParams
      const result = {}
      for (const [key, value] of params.entries()) {
        result[key] = key in result
          ? Array.isArray(result[key])
            ? [...result[key], value]
            : [result[key], value]
          : value
      }
      return Object.keys(result).length ? result : null
    } catch {
      return null
    }
  }

  function requestPayload(event) {
    return event.request_payload ?? queryPayload(event.request_url)
  }

  function displayRequestUrl(event) {
    if (!event?.request_url || !['GET', 'HEAD'].includes(event.request_method)) {
      return event?.request_url || ''
    }
    try {
      const url = new URL(event.request_url, window.location.origin)
      url.search = ''
      return url.toString()
    } catch {
      return event.request_url
    }
  }
</script>

{#if loading}
  <main class="center-page">
    <p>{readOnlyShare ? '正在加载分享内容……' : '正在检查登录状态……'}</p>
  </main>
{:else if !currentSession && !readOnlyShare}
  <main class="center-page">
    <form class="card login-card" on:submit|preventDefault={login}>
      <p class="eyebrow">LIANKE / LOGS</p>
      <h1>日志管理台</h1>
      <p class="muted">使用日志项目中的管理员账号登录。</p>
      <label>
        邮箱
        <input type="email" autocomplete="username" bind:value={email} required />
      </label>
      <label>
        密码
        <input type="password" autocomplete="current-password" bind:value={password} required />
      </label>
      {#if error}<p class="error">{error}</p>{/if}
      <button class="primary" disabled={busy}>{busy ? '登录中……' : '登录'}</button>
    </form>
  </main>
{:else if readOnlyShare && !selected}
  <main class="center-page">
    <section class="card share-error-card">
      <p class="eyebrow">LIANKE / LOGS</p>
      <h1>分享链接不可用</h1>
      <p class="muted">{error || '链接可能已过期或已被撤销。'}</p>
    </section>
  </main>
{:else}
  <main class="shell">
    <header class="topbar">
      <div>
        <p class="eyebrow">LIANKE / LOGS</p>
        <h1>问题报告</h1>
      </div>
      <div class="top-actions">
        {#if readOnlyShare}
          <span class="muted">只读分享</span>
        {:else}
          <span class="muted">{admin?.role || 'admin'}</span>
          <button class="secondary" on:click={logout}>退出</button>
        {/if}
      </div>
    </header>
    {#if error}<p class="error banner">{error}</p>{/if}
    {#if selected}
      <section class="card detail-card">
        <div class="detail-heading">
          {#if readOnlyShare}
            <span class="muted">只读分享</span>
          {:else}
            <button class="secondary" on:click={backToList}>← 返回列表</button>
          {/if}
          <div class="detail-heading-actions">
            <span class="code">{selected.report_code}</span>
            {#if !readOnlyShare}
              <button class="secondary" on:click={shareReport} disabled={shareBusy}>
                {shareBusy ? '生成中……' : '分享只读'}
              </button>
            {/if}
          </div>
        </div>
        <div class="detail-grid">
          <div>
            <span class="label">状态</span>
            {#if readOnlyShare}
              <span class={`status ${selected.status}`}>{formatStatus(selected.status)}</span>
            {:else}
              <Select
                options={statusOptions.slice(1)}
                label="报告状态"
                bind:value={selected.status}
                on:change={(event) => changeStatus(event.detail.value)}
              />
            {/if}
          </div>
          <div>
            <span class="label">时间</span>
            <strong>{formatDateTime(selected.created_at)}</strong>
          </div>
          <div>
            <span class="label">App 版本</span>
            <strong class="detail-value">{selected.app_version || 'unknown'}</strong>
          </div>
          <div class="commit-field">
            <span class="label">当前 Commit</span>
            <code class="commit-value">{selected.current_commit || 'unknown'}</code>
          </div>
          <div class="commit-field">
            <span class="label">更新 Commit</span>
            <code class="commit-value">{selected.update_commit || '—'}</code>
          </div>
          <div>
            <span class="label">平台</span>
            <strong>{selected.platform} / {selected.device}</strong>
          </div>
          <div>
            <span class="label">页面</span>
            <strong>{selected.page}</strong>
          </div>
        </div>
        <h2>用户描述</h2>
        <pre class="message">{selected.message}</pre>
        <h2>上下文</h2>
        <pre class="json">{JSON.stringify(contextWithoutStorage(), null, 2)}</pre>
        <div class="devtools">
          <div class="devtools-tabs">
            <button class:active={eventTab === 'all'} on:click={() => switchEventTab('all')}>
              全部（{selected.logs?.length || 0}）
            </button>
            <button
              class:active={eventTab === 'console'}
              on:click={() => switchEventTab('console')}
            >
              Console（{eventCount('console')}）
            </button>
            <button
              class:active={eventTab === 'network'}
              on:click={() => switchEventTab('network')}
            >
              Network（{eventCount('network')}）
            </button>
            <button
              class:active={eventTab === 'storage'}
              on:click={() => switchEventTab('storage')}
            >
              Storage（{storageCount()}）
            </button>
          </div>
          {#if eventTab === 'storage'}
            <div class="storage-content">
              <div class="storage-tabs">
                {#each ['localStorage', 'sessionStorage'] as storageName}
                  <button
                    class:active={storageTab === storageName}
                    on:click={() => (storageTab = storageName)}
                  >
                    {storageName}（{Object.keys(reportStorage()[storageName] || {}).length}）
                  </button>
                {/each}
              </div>
              <div class="storage-table">
                <div class="storage-table-head">
                  <span>Key</span>
                  <span>Value</span>
                </div>
                {#each storageEntries(storageTab) as [key, value]}
                  <div class="storage-row">
                    <code>{key}</code>
                    <span>{formatValue(value)}</span>
                  </div>
                {:else}
                  <div class="storage-empty">暂无数据</div>
                {/each}
              </div>
            </div>
          {:else}
            <div class="devtools-content">
              <div class="event-list">
                {#each filteredEvents as entry}
                  <button
                    class:selected={selectedEvent?.id === entry.id}
                    class={`event-row ${eventType(entry)}`}
                    on:click={() => selectEvent(entry)}
                  >
                    <time>{formatDateTime(entry.occurred_at)}</time>
                    {#if eventType(entry) === 'network'}
                      <b class={`level ${entry.level}`}>{entry.status_code ?? 'Error'}</b>
                      <span class="event-method">{entry.request_method || 'GET'}</span>
                      <strong>{displayRequestUrl(entry) || entry.message}</strong>
                      <small>{entry.duration_ms ?? '—'} ms</small>
                    {:else}
                      <b class={`level ${entry.level}`}>{entry.console_method || entry.level}</b>
                      <strong>{entry.message}</strong>
                    {/if}
                  </button>
                {:else}
                  <div class="empty">
                    暂无{eventTab === 'network'
                      ? '网络请求'
                      : eventTab === 'console'
                        ? '控制台日志'
                        : '日志'}
                  </div>
                {/each}
              </div>
              {#if selectedEvent}
                <aside class="event-detail" aria-label="日志详情">
                  {#if eventType(selectedEvent) === 'network'}
                    <div class="event-detail-title network-detail-title">
                      <div class="network-detail-meta">
                        <span
                          class={`status ${selectedEvent.status_code >= 400 ? 'ignored' : 'resolved'}`}
                        >
                          {selectedEvent.status_code ?? 'Error'}
                        </span>
                        <span class="network-detail-method">{selectedEvent.request_method}</span>
                      </div>
                      <strong>{displayRequestUrl(selectedEvent)}</strong>
                      <button
                        class="drawer-close"
                        type="button"
                        aria-label="关闭详情"
                        on:click={() => (selectedEvent = null)}
                      >
                        ×
                      </button>
                    </div>
                    <div class="detail-tabs">
                      <button
                        class:active={networkDetailTab === 'headers'}
                        on:click={() => (networkDetailTab = 'headers')}
                      >
                        Headers
                      </button>
                      <button
                        class:active={networkDetailTab === 'payload'}
                        on:click={() => (networkDetailTab = 'payload')}
                      >
                        Payload
                      </button>
                      <button
                        class:active={networkDetailTab === 'response'}
                        on:click={() => (networkDetailTab = 'response')}
                      >
                        Response
                      </button>
                      <button
                        class:active={networkDetailTab === 'timing'}
                        on:click={() => (networkDetailTab = 'timing')}
                      >
                        Timing
                      </button>
                    </div>
                    <div class="event-detail-content">
                      {#if networkDetailTab === 'headers'}
                        <h3>Request Headers</h3>
                        <pre class="json">{formatValue(selectedEvent.request_headers)}</pre>
                        <h3>Response Headers</h3>
                        <pre class="json">{formatValue(selectedEvent.response_headers)}</pre>
                      {:else if networkDetailTab === 'payload'}
                        <pre class="json">{formatValue(requestPayload(selectedEvent))}</pre>
                      {:else if networkDetailTab === 'response'}
                        <pre class="json">{formatValue(selectedEvent.response_body)}</pre>
                      {:else}
                        <pre class="json">{formatValue({
                            durationMs: selectedEvent.duration_ms,
                            status: selectedEvent.status_code,
                          })}</pre>
                      {/if}
                    </div>
                  {:else}
                    <div class="event-detail-title">
                      <strong>Console.{selectedEvent.console_method || selectedEvent.level}</strong>
                      <button
                        class="drawer-close"
                        type="button"
                        aria-label="关闭详情"
                        on:click={() => (selectedEvent = null)}
                      >
                        ×
                      </button>
                    </div>
                    <h3>输出内容</h3>
                    <pre class="json">{formatValue(
                        selectedEvent.console_args || selectedEvent.message,
                      )}</pre>
                    {#if selectedEvent.stack}<h3>调用栈</h3>
                      <pre class="json">{selectedEvent.stack}</pre>{/if}
                    {#if Object.keys(selectedEvent.metadata || {}).length}<h3>附加信息</h3>
                      <pre class="json">{formatValue(selectedEvent.metadata)}</pre>{/if}
                  {/if}
                </aside>
              {/if}
            </div>
          {/if}
        </div>
      </section>
    {:else}
      <section class="card">
        <div class="filters">
          <Select options={statusOptions} label="状态筛选" bind:value={statusFilter} />
          <input placeholder="编号或 Commit，如 LK-20261204 / 2251c50" bind:value={searchFilter} />
          <button class="primary" on:click={refreshReports} disabled={busy}>刷新</button>
        </div>
        <div class="table">
          <div class="table-head">
            <span>报告编号</span>
            <span>描述</span>
            <span>状态</span>
            <span>当前 Commit</span>
            <span>时间</span>
          </div>
          {#each reports as report}<button class="table-row" on:click={() => openReport(report)}>
              <span class="code">{report.report_code}</span>
              <span>{report.message}</span>
              <span class={`status ${report.status}`}>{formatStatus(report.status)}</span>
              <code class="table-commit">{report.current_commit || 'unknown'}</code>
              <span>{formatDateTime(report.created_at)}</span>
            </button>{:else}<div class="empty">暂无日志报告</div>{/each}
        </div>
      </section>
    {/if}
  </main>
{/if}

{#if !loading}
  <GlobalToast />
{/if}
