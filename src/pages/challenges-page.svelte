<script>
  import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
  import { challengeRoutes, stageLabels } from '../lib/challenge-catalog.js'
  import {
    appendAttempt,
    attemptSides,
    completionStage,
    createAttempt,
    evaluateAttempt,
    formatGoal,
    getRouteProgress,
    getTrainingStage,
    confirmTrainingEvaluation,
    rejectTrainingEvaluation,
    sideLabels,
  } from '../lib/challenge-model.js'
  import { date } from '../lib/workout-model.js'
  import { requestConfirm } from '../lib/confirm-dialog.js'
  import { appPath, isNativeRuntime } from '../lib/config.js'
  import ChallengeShareDialog from '../components/challenge-share-dialog.svelte'
  import ExerciseIcon from '../components/exercise-icon.svelte'

  export let data
  export let dirty = false
  const dispatch = createEventDispatcher()
  const defaultRoute = challengeRoutes[0]
  const defaultLevel = defaultRoute.levels[0]

  function selectionFromLocation() {
    if (typeof window === 'undefined') return { routeId: defaultRoute.id, levelId: defaultLevel.id }
    const params = new URLSearchParams(window.location.search)
    const selectedRoute = challengeRoutes.find((item) => item.id === params.get('route'))
    const selectedLevel = selectedRoute?.levels.find((item) => item.id === params.get('level'))
    return {
      routeId: selectedRoute?.id || defaultRoute.id,
      levelId: selectedLevel?.id || selectedRoute?.levels[0].id || defaultLevel.id,
    }
  }

  const initialSelection = selectionFromLocation()
  const initialHasExplicitLevel =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('level')
  let routeId = initialSelection.routeId
  let levelId = initialSelection.levelId
  let stage = 'progression'
  let rows = [{ both: '' }, { both: '' }, { both: '' }]
  let qualityConfirmed = false
  let note = ''
  let feedback = null
  let detailHeading
  let pendingLevel = null
  let shareRouteOverrideId = ''
  let shareLevelOverrideId = ''
  let shareOpen = false
  let quickStartOpen = false
  let quickStartLevelId = ''
  let quickStartLevelMenuOpen = false
  let floatingPosition = null
  let floatingDrag = null
  let suppressFloatingClick = false
  let floatingButton
  let celebration = false
  let celebrationTimer
  let celebrationCanvas
  let celebrationFrame
  let celebrationParticles = []
  const celebrationColors = ['#b7f36a', '#f8d66d', '#ff8b7b', '#8ed8ff', '#d2a8ff']

  $: attempts = Array.isArray(data?.challenges?.attempts) ? data.challenges.attempts : []
  $: summaries = challengeRoutes.map((route) => ({
    route,
    progress: getRouteProgress(route, attempts),
  }))
  $: route = challengeRoutes.find((item) => item.id === routeId)
  $: progress = summaries.find((item) => item.route.id === routeId).progress
  $: selected = progress.find((item) => item.level.id === levelId)
  $: level = selected.level
  $: quickStartLevel = selected?.unlocked
    ? level
    : progress.find((item) => item.unlocked)?.level || level
  $: quickStartTarget =
    progress.find((item) => item.unlocked && item.level.id === quickStartLevelId)?.level ||
    quickStartLevel
  $: stages = Object.keys(level.standards)
  $: allHistory = attempts.filter((item) => item.levelId === level.id).slice()
  $: history = allHistory
    .sort((a, b) => {
      const aPassed = recordPassed(a)
      const bPassed = recordPassed(b)
      if (aPassed !== bPassed) return Number(bPassed) - Number(aPassed)
      return Date.parse(b.recordedAt) - Date.parse(a.recordedAt)
    })
    .slice(0, 3)
  $: completedCount = summaries.reduce(
    (sum, item) => sum + item.progress.filter((p) => p.completed).length,
    0,
  )
  $: masterCount = summaries.filter((item) => item.progress[9].completed).length
  $: eliteCount = summaries.filter((item) => item.progress[9].achieved.elite).length
  $: pendingConfirmations = Array.isArray(attempts) ? findPendingConfirmations(attempts) : []
  $: pendingConfirmation = pendingConfirmations[0] || null
  $: shareRoute = challengeRoutes.find((item) => item.id === shareRouteOverrideId) || route
  $: shareProgress = summaries.find((item) => item.route.id === shareRoute.id)?.progress || progress
  $: latestPassedShareLevel = shareProgress.filter((item) => item.completed).at(-1)?.level
  $: shareLevel =
    shareProgress.find((item) => item.level.id === shareLevelOverrideId)?.level ||
    latestPassedShareLevel ||
    level
  $: shareSelected = shareProgress.find((item) => item.level.id === shareLevel.id) || selected
  $: sharePosterData = {
    routeId: shareRoute.id,
    levelId: shareLevel.id,
    routeName: shareRoute.name,
    routeCount: shareProgress.filter((item) => item.completed).length,
    routes: summaries.map(({ route: routeItem, progress: routeProgress }) => ({
      name: routeItem.name,
      count: routeProgress.filter((item) => item.completed).length,
    })),
    currentLevel: shareLevel.name,
    level: shareLevel,
    latestPassedLevel: latestPassedShareLevel,
    selected: shareSelected,
    stages,
    completedCount,
    masterCount,
    eliteCount,
    attempts,
  }
  $: sourceViewer = (page, nextRouteId = routeId, nextLevelId = levelId) => {
    const returnTo = isNativeRuntime()
      ? `${appPath()}?tab=challenges&route=${nextRouteId}&level=${nextLevelId}#challenge-path`
      : `${appPath('challenges')}?route=${nextRouteId}&level=${nextLevelId}#challenge-path`
    const action = challengeRoutes
      .flatMap((route) => route.levels)
      .find((level) => level.id === nextLevelId)?.name
    const params = new URLSearchParams({
      page: String(page),
      action: action || '',
      return: returnTo,
    })
    return isNativeRuntime() ? `${appPath()}#source?${params}` : `${appPath('source/')}?${params}`
  }
  $: dirty = false
  $: if (typeof window !== 'undefined' && routeId && levelId) {
    const params = new URLSearchParams(window.location.search)
    if (params.get('route') !== routeId || params.get('level') !== levelId) {
      updateSelectionUrl(routeId, levelId)
    }
  }

  function defaultStageFor(level) {
    const ownerRoute = challengeRoutes.find((item) =>
      item.levels.some((entry) => entry.id === level.id),
    )
    const state =
      ownerRoute &&
      getRouteProgress(ownerRoute, attempts).find((item) => item.level.id === level.id)
    return (
      Object.keys(level.standards).find((key) => !state?.achieved?.[key]) || completionStage(level)
    )
  }

  function resetDraft(nextLevel) {
    stage = defaultStageFor(nextLevel)
    rows = Array.from({ length: nextLevel.standards[stage].sets }, () =>
      Object.fromEntries(attemptSides(nextLevel).map((side) => [side, ''])),
    )
    qualityConfirmed = false
    note = ''
    feedback = null
  }
  async function applyLevel(nextRoute, nextLevel, manualLevelSelection = false) {
    routeId = nextRoute.id
    levelId = nextLevel.id
    shareLevelOverrideId = manualLevelSelection ? nextLevel.id : ''
    updateSelectionUrl(routeId, levelId)
    resetDraft(nextLevel)
    await tick()
    detailHeading?.focus({ preventScroll: true })
  }

  function updateSelectionUrl(nextRouteId, nextLevelId) {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    url.searchParams.set('route', nextRouteId)
    url.searchParams.set('level', nextLevelId)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }

  function syncSelectionFromUrl() {
    const next = selectionFromLocation()
    if (next.routeId === routeId && next.levelId === levelId) return
    const nextRoute = challengeRoutes.find((item) => item.id === next.routeId)
    const nextLevel = nextRoute.levels.find((item) => item.id === next.levelId)
    routeId = next.routeId
    levelId = next.levelId
    shareLevelOverrideId = ''
    resetDraft(nextLevel)
  }

  onMount(() => {
    const moveFloatingButton = (event) => {
      if (!floatingDrag) return
      const next = clampFloatingPosition(
        event.clientX - floatingDrag.offsetX,
        event.clientY - floatingDrag.offsetY,
      )
      if (Math.abs(next.x - floatingDrag.startX) > 4 || Math.abs(next.y - floatingDrag.startY) > 4)
        floatingDrag.moved = true
      floatingPosition = next
    }
    const finishFloatingDrag = () => {
      if (!floatingDrag) return
      const moved = floatingDrag.moved
      floatingDrag = null
      if (moved) {
        suppressFloatingClick = true
        setTimeout(() => (suppressFloatingClick = false), 0)
      }
    }
    const resizeFloatingButton = () => {
      if (!floatingPosition) return
      const next = clampFloatingPosition(floatingPosition.x, floatingPosition.y)
      if (next.x === floatingPosition.x && next.y === floatingPosition.y) return
      floatingPosition = next
    }
    window.addEventListener('pointermove', moveFloatingButton)
    window.addEventListener('pointerup', finishFloatingDrag)
    window.addEventListener('resize', resizeFloatingButton)
    const params = new URLSearchParams(window.location.search)
    if (!initialHasExplicitLevel) {
      const nextRoute =
        challengeRoutes.find((item) => item.id === params.get('route')) || defaultRoute
      const states = getRouteProgress(nextRoute, attempts)
      const current =
        states.find((item) => item.unlocked && !item.completed)?.level ||
        states[states.length - 1].level
      routeId = nextRoute.id
      levelId = current.id
      resetDraft(current)
    }
    updateSelectionUrl(routeId, levelId)
    const anchorId = window.location.hash.replace(/^#/, '')
    if (anchorId === 'challenge-path' || anchorId === 'challenge-history') {
      requestAnimationFrame(() =>
        document.getElementById(anchorId)?.scrollIntoView({ block: 'start' }),
      )
    }
    return () => {
      window.removeEventListener('pointermove', moveFloatingButton)
      window.removeEventListener('pointerup', finishFloatingDrag)
      window.removeEventListener('resize', resizeFloatingButton)
    }
  })

  onDestroy(() => {
    clearTimeout(celebrationTimer)
    cancelAnimationFrame(celebrationFrame)
  })

  function triggerCelebration() {
    clearTimeout(celebrationTimer)
    celebration = true
    tick().then(startCelebrationAnimation)
    celebrationTimer = setTimeout(() => (celebration = false), 3400)
  }

  function startCelebrationAnimation() {
    if (!celebrationCanvas) return
    cancelAnimationFrame(celebrationFrame)
    const canvas = celebrationCanvas
    const context = canvas.getContext('2d')
    const width = window.innerWidth
    const height = window.innerHeight
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = width * pixelRatio
    canvas.height = height * pixelRatio
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    celebrationParticles = []
    for (const side of [-1, 1]) {
      for (let index = 0; index < 32; index += 1) {
        const direction = side === -1 ? 1 : -1
        const launchSpeed = 11 + Math.random() * 8
        const launchAngle = (12 + Math.random() * 66) * (Math.PI / 180)
        celebrationParticles.push({
          x: side === -1 ? -12 : width + 12,
          y: height * (0.76 + (Math.random() - 0.5) * 0.18),
          width: 4 + Math.random() * 4,
          height: 7 + Math.random() * 7,
          vx: direction * launchSpeed * Math.cos(launchAngle),
          vy: -launchSpeed * Math.sin(launchAngle),
          gravity: 0.2 + Math.random() * 0.06,
          airResistance: 0.992 + Math.random() * 0.006,
          wind: (Math.random() - 0.5) * 0.018,
          rotation: Math.random() * Math.PI,
          spin: (Math.random() - 0.5) * 0.28,
          color: celebrationColors[index % celebrationColors.length],
          delay: Math.random() * 350,
        })
      }
    }
    const startedAt = performance.now()
    const render = (now) => {
      const elapsed = now - startedAt
      context.clearRect(0, 0, width, height)
      for (const particle of celebrationParticles) {
        const activeElapsed = elapsed - particle.delay
        if (activeElapsed < 0) continue
        particle.vx = particle.vx * particle.airResistance + particle.wind
        particle.vy = particle.vy * particle.airResistance + particle.gravity
        particle.x += particle.vx
        particle.y += particle.vy
        particle.rotation += particle.spin
        context.save()
        context.translate(particle.x, particle.y)
        context.rotate(particle.rotation)
        context.globalAlpha = Math.max(0, 1 - Math.max(0, activeElapsed - 2200) / 900)
        context.fillStyle = particle.color
        context.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height)
        context.restore()
      }
      if (elapsed < 3200) celebrationFrame = requestAnimationFrame(render)
    }
    celebrationFrame = requestAnimationFrame(render)
  }

  function clampFloatingPosition(x, y) {
    const width = floatingButton?.offsetWidth || 178
    const height = floatingButton?.offsetHeight || 48
    return {
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    }
  }

  function beginFloatingDrag(event) {
    if (event.button !== undefined && event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const position = floatingPosition || { x: rect.left, y: rect.top }
    floatingPosition = clampFloatingPosition(position.x, position.y)
    floatingDrag = {
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      startX: floatingPosition.x,
      startY: floatingPosition.y,
      moved: false,
    }
  }

  async function chooseLevel(nextRoute, nextLevel, manualLevelSelection = false) {
    if (nextLevel.id === levelId && nextRoute.id === routeId) {
      if (manualLevelSelection) shareLevelOverrideId = nextLevel.id
      return
    }
    if (dirty) {
      pendingLevel = { nextRoute, nextLevel, manualLevelSelection }
      requestConfirm({
        title: '放弃本次挑战填写？',
        message: '这次挑战成绩尚未保存，确定丢弃已填写内容吗？',
        confirmText: '放弃填写',
        destructive: true,
      }).then(({ confirmed }) => {
        if (confirmed) confirmLeaveDraft()
        else pendingLevel = null
      })
      return
    }
    await applyLevel(nextRoute, nextLevel, manualLevelSelection)
  }

  function openLevelSource(nextRoute, nextLevel) {
    window.location.href = sourceViewer(nextLevel.sourcePage, nextRoute.id, nextLevel.id)
  }
  async function confirmLeaveDraft() {
    const pending = pendingLevel
    pendingLevel = null
    if (pending)
      await applyLevel(pending.nextRoute, pending.nextLevel, pending.manualLevelSelection)
  }
  function requestRemoveLastGroup() {
    const last = rows[rows.length - 1]
    if (Object.values(last).every((value) => value === '' || value === undefined)) {
      rows = rows.slice(0, -1)
      return
    }
    requestConfirm({
      title: '移除最后一组成绩？',
      message: '这组成绩已经填写，移除后需要重新录入。',
      confirmText: '移除这一组',
      destructive: true,
    }).then(({ confirmed }) => {
      if (confirmed) confirmRemoveLastGroup()
    })
  }
  function confirmRemoveLastGroup() {
    rows = rows.slice(0, -1)
  }
  async function chooseRoute(nextRoute) {
    const states = getRouteProgress(nextRoute, attempts)
    const nextLevel =
      states.find((item) => item.unlocked && !item.completed)?.level || nextRoute.levels[9]
    await chooseLevel(nextRoute, nextLevel)
    if (dirty || typeof document === 'undefined') return
    await tick()
    document
      .getElementById('challenge-path')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  function chooseStage(nextStage) {
    stage = nextStage
    const needed = level.standards[stage].sets
    while (rows.length < needed) rows = [...rows, blankRow()]
    feedback = null
  }
  function blankRow() {
    return Object.fromEntries(attemptSides(level).map((side) => [side, '']))
  }
  function saveAttempt() {
    try {
      const attempt = createAttempt(level, stage, rows, qualityConfirmed, note)
      const next = appendAttempt(data.challenges, attempt)
      const result = evaluateAttempt(level, attempt, stage)
      const passed = evaluateAttempt(level, attempt).passed
      data = { ...data, challenges: next }
      resetDraft(level)
      feedback = {
        passed: result.passed,
        title: passed
          ? level.step === 10
            ? '最终技达成！本条路线已通关'
            : '本关通过，前序动作已同步标记为通过'
          : result.passed
            ? `${stageLabels[attempt.stage]}目标达成`
            : '成绩已保存，继续积累力量',
        messages: result.messages,
      }
    } catch (error) {
      feedback = { passed: false, title: error.message, messages: [] }
    }
  }
  function startQuickChallenge(
    targetLevel = level,
    targetStage = stage,
    targetRouteId = routeId,
    targetLevelId = levelId,
  ) {
    const goal = targetLevel.standards[targetStage]
    const item = {
      id: `challenge-${targetLevel.id}-${targetStage}`,
      name: targetLevel.name,
      sets: goal.sets,
      reps: targetLevel.mode === 'reps' ? goal.value : 0,
      duration: targetLevel.mode === 'time' ? goal.value : 40,
      weight: 0,
      mode: targetLevel.mode,
      challengeUnilateral: targetLevel.unilateral,
      rest: 60,
      timerMode: 'down',
      challengeStage: targetStage,
    }
    const detail = {
      items: [item],
      planName: `挑战 · ${targetLevel.name} · ${stageLabels[targetStage]}`,
      planId: 'challenge-quick',
      returnTo: 'challenges',
      returnSelection: { routeId: targetRouteId, levelId: targetLevelId },
    }
    dispatch('startChallengeTraining', detail)
  }

  function startFloatingChallenge() {
    if (suppressFloatingClick) return
    openQuickStartPicker()
  }

  function openQuickStartPicker() {
    quickStartLevelId = quickStartLevel.id
    quickStartOpen = true
  }

  function closeQuickStartPicker() {
    quickStartLevelMenuOpen = false
    quickStartOpen = false
  }

  function chooseQuickStartLevel(nextLevelId) {
    quickStartLevelId = nextLevelId
    quickStartLevelMenuOpen = false
  }

  function startSelectedQuickChallenge(nextStage) {
    quickStartLevelMenuOpen = false
    quickStartOpen = false
    if (quickStartTarget?.id) {
      const targetStage = quickStartTarget.standards[nextStage]
        ? nextStage
        : defaultStageFor(quickStartTarget)
      startQuickChallenge(quickStartTarget, targetStage, routeId, quickStartTarget.id)
      return
    }
  }
  async function confirmTrainingAttempt(attempt) {
    const { confirmed } = await requestConfirm({
      title: '确认计入本关？',
      message: '确认后将把这次训练成绩计入本关通关，动作质量确认后不可撤回。',
      confirmText: '确认计入',
    })
    if (!confirmed) return
    try {
      const matchedStage = trainingDataStage(attempt)
      data = { ...data, challenges: confirmTrainingEvaluation(data.challenges, attempt.id) }
      feedback = {
        passed: true,
        title:
          matchedStage === 'progression'
            ? '已确认训练数据，挑战正式达成'
            : `已确认训练数据，计入${stageLabels[matchedStage]}标准`,
        messages: [],
      }
      triggerCelebration()
      const currentIndex = route.levels.findIndex((item) => item.id === level.id)
      const nextLevel = route.levels[currentIndex + 1]
      if (matchedStage === 'progression' && nextLevel) {
        await new Promise((resolve) => setTimeout(resolve, 900))
        await chooseLevel(route, nextLevel)
      }
    } catch (error) {
      feedback = { passed: false, title: error.message, messages: [] }
    }
  }
  function requestRejectTrainingAttempt(attempt) {
    requestConfirm({
      title: '不计入这次训练判定？',
      message: '不计入本关通关，但原训练记录会保留。',
      confirmText: '不计入',
      destructive: true,
    }).then(({ confirmed }) => {
      if (!confirmed) return
      try {
        data = { ...data, challenges: rejectTrainingEvaluation(data.challenges, attempt.id) }
        feedback = { passed: false, title: '已不计入训练判定', messages: [] }
      } catch (error) {
        feedback = { passed: false, title: error.message, messages: [] }
      }
    })
  }
  function attemptDescription(attempt) {
    const unit = level.mode === 'time' ? '秒' : '次'
    if (isAutoEvaluation(attempt) && level.unilateral) {
      return attempt.rows
        .map((row, index) => `第 ${index + 1} 组：${row.left ?? row.right} ${unit}`)
        .join('；')
    }
    return attempt.rows
      .map(
        (row, index) =>
          `第 ${index + 1} 组：${attemptSides(level)
            .map((side) => `${level.unilateral ? sideLabels[side] : ''}${row[side]} ${unit}`)
            .join(' / ')}`,
      )
      .join('；')
  }
  function trainingDataPassed(attempt) {
    const stage = trainingDataStage(attempt)
    return Boolean(
      stage && evaluateAttempt(level, { ...attempt, qualityConfirmed: true }, stage).passed,
    )
  }
  function trainingDataStage(attempt) {
    return getAutoMatchStage(level, selected, attempt)
  }
  function getAutoMatchStage(targetLevel, targetProgress, attempt) {
    if (attempt.qualityConfirmed) return attempt.stage
    const achievedStages = Object.keys(targetLevel.standards).filter(
      (stage) => targetProgress?.achieved?.[stage] === true,
    )
    return getTrainingStage(targetLevel, attempt.rows, attempt.stage, achievedStages)
  }
  function isAutoEvaluation(attempt) {
    return ['training-record', 'quick-challenge'].includes(attempt.source?.type)
  }
  function findPendingConfirmations(challengeAttempts) {
    const pending = []
    for (const attempt of challengeAttempts) {
      if (!isAutoEvaluation(attempt) || attempt.qualityConfirmed) continue
      const ownerRoute = challengeRoutes.find((item) =>
        item.levels.some((entry) => entry.id === attempt.levelId),
      )
      const targetLevel = ownerRoute?.levels.find((entry) => entry.id === attempt.levelId)
      const targetProgress = ownerRoute
        ? getRouteProgress(ownerRoute, challengeAttempts).find(
            (item) => item.level.id === attempt.levelId,
          )
        : null
      if (ownerRoute && targetLevel && getAutoMatchStage(targetLevel, targetProgress, attempt)) {
        pending.push({ attempt, route: ownerRoute, level: targetLevel })
      }
    }
    return pending.sort(
      (a, b) => Date.parse(b.attempt.recordedAt) - Date.parse(a.attempt.recordedAt),
    )
  }
  async function openPendingConfirmation() {
    if (!pendingConfirmation) return
    await chooseLevel(pendingConfirmation.route, pendingConfirmation.level, true)
    await tick()
    document
      .getElementById('challenge-history')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  function recordPassed(attempt) {
    return (
      evaluateAttempt(level, attempt, attempt.stage).passed ||
      (isAutoEvaluation(attempt) && trainingDataPassed(attempt))
    )
  }
  function trainingDataMessage(attempt, result) {
    if (!isAutoEvaluation(attempt)) return result.messages.join(' ')
    const goal = level.standards[attempt.stage]
    const unit = level.mode === 'time' ? '秒' : '次'
    const missingSets = Math.max(0, goal.sets - attempt.rows.length)
    const lowSets = attempt.rows.filter((row) =>
      attemptSides(level).some((side) => row[side] < goal.value),
    ).length
    const messages = []
    if (missingSets)
      messages.push(
        `本次记录完成 ${attempt.rows.length}/${goal.sets} 组，还需完成 ${missingSets} 组，每组至少 ${goal.value} ${unit}。`,
      )
    if (lowSets) messages.push(`已有 ${lowSets} 组未达到标准，每组至少 ${goal.value} ${unit}。`)
    return messages.join(' ') || '训练数据已达到本关标准。'
  }
  function beforeUnload(event) {
    if (!dirty) return
    event.preventDefault()
    event.returnValue = ''
  }

  async function openSharePoster() {
    shareRouteOverrideId = routeId
    shareLevelOverrideId = shareLevel.id
    shareOpen = true
  }

  function closeSharePoster() {
    shareOpen = false
    shareRouteOverrideId = ''
    shareLevelOverrideId = ''
  }

  function selectShareTarget(event) {
    shareRouteOverrideId = event.detail.routeId || routeId
    shareLevelOverrideId = event.detail.levelId || ''
  }
</script>

<svelte:window on:beforeunload={beforeUnload} on:popstate={syncSelectionFromUrl} />

{#if celebration}
  <div class="challenge-celebration" aria-hidden="true">
    <canvas
      class="challenge-celebration-canvas"
      bind:this={celebrationCanvas}
      aria-hidden="true"
    ></canvas>
  </div>
{/if}

<section class="challenge-hero">
  <div>
    <span class="challenge-eyebrow">六艺十式 · 循序进阶</span>
    <h1>每一步，都算进步</h1>
    <p class="muted">从第一式出发，走向你的最终技。一次只挑战眼前这一关。</p>
  </div>
  <button type="button" class="btn primary challenge-share-button" on:click={openSharePoster}>
    分享我的进度 ↗
  </button>
</section>

<div class="challenge-metrics" aria-label="挑战成就">
  <div>
    <strong>
      {completedCount}
      <small>/ 60</small>
    </strong>
    <span>已通关</span>
  </div>
  <div>
    <strong>
      {masterCount}
      <small>/ 6</small>
    </strong>
    <span>最终技成就</span>
  </div>
  <div>
    <strong>
      {eliteCount}
      <small>/ 6</small>
    </strong>
    <span>精英成就</span>
  </div>
  <div>
    <strong>{attempts.length}</strong>
    <span>挑战记录</span>
  </div>
</div>

<div class="challenge-routes" aria-label="选择挑战路线">
  {#each summaries as { route: item, progress: states }}
    {@const count = states.filter((p) => p.completed).length}
    {@const next = states.find((p) => p.unlocked && !p.completed)}
    <button
      type="button"
      class="challenge-route"
      class:selected={routeId === item.id}
      aria-pressed={routeId === item.id}
      on:click={() => chooseRoute(item)}
    >
      <div class="challenge-route-top">
        <div class="challenge-route-heading">
          <span class="challenge-route-icon">
            <ExerciseIcon kind={item.id} step={next?.level.step || 1} size={60} />
          </span>
          <strong>{item.name}</strong>
        </div>
        <span class="challenge-route-count">
          {count}
          <small>/ 10</small>
        </span>
      </div>
      <span class="challenge-route-subtitle">{item.subtitle}</span>
      <div class="challenge-mini-progress" aria-hidden="true">
        <span style={`width:${count * 10}%`}></span>
      </div>
      <span class="challenge-route-next">
        {next ? `当前第 ${next.level.step} 关 · ${next.level.name}` : '最终技已达成 · 继续挑战精英'}
      </span>
    </button>
  {/each}
</div>

<div class="challenge-layout">
  <section id="challenge-path" class="panel challenge-path" aria-label={`${route.name}十关路线`}>
    <div class="row between challenge-section-heading">
      <h2>{route.name}</h2>
      <span class="badge">十式进阶</span>
    </div>
    <p id="challenge-source-hint" class="challenge-path-hint">双击关卡查看动作</p>
    <ol>
      {#each progress as state}
        <li>
          <button
            type="button"
            class="challenge-step"
            class:current={levelId === state.level.id}
            class:complete={state.completed}
            class:inferred={state.inferred}
            class:failed={!state.completed}
            aria-current={levelId === state.level.id ? 'step' : undefined}
            aria-describedby="challenge-source-hint"
            title={`双击查看《囚徒健身》第 ${state.level.sourcePage} 页`}
            on:click={() => chooseLevel(route, state.level, true)}
            on:dblclick={() => openLevelSource(route, state.level)}
          >
            <span class="challenge-step-number" aria-hidden="true">
              <span class="challenge-step-progress" aria-hidden="true">
                {#each ['beginner', 'intermediate', 'progression'] as progressStage}
                  <span class={`challenge-step-progress-segment ${progressStage}`}>
                    <span style={`height:${state.achieved[progressStage] ? 100 : 0}%`}></span>
                  </span>
                {/each}
              </span>
              {#if state.achieved.progression}
                <span class="challenge-step-check"></span>
              {:else}
                {String(state.level.step).padStart(2, '0')}
              {/if}
            </span>
            <span class="challenge-step-icon" aria-hidden="true">
              <ExerciseIcon kind={route.id} step={state.level.step} size={42} />
            </span>
            <span class="challenge-step-text">
              <strong>{state.level.name}</strong>
              <small>
                {state.completed ? '已达标' : '未通过'}
              </small>
            </span>
            {#if state.level.step === 10}<span class="challenge-master-label">最终技</span>{/if}
          </button>
        </li>
      {/each}
    </ol>
  </section>

  <div class="challenge-detail">
    <section class="panel">
      <div class="row between">
        <span class="challenge-eyebrow">
          {route.name} / 第 {String(level.step).padStart(2, '0')} 关
        </span>
        <span class="pill">
          {level.unilateral ? '左右侧分别达标' : level.mode === 'time' ? '连续保持' : '双侧动作'}
        </span>
      </div>
      <div class="challenge-level-heading">
        <span class="challenge-level-icon" aria-hidden="true">
          <ExerciseIcon kind={route.id} step={level.step} size={52} />
        </span>
        <h2 class="challenge-level-title" tabindex="-1" bind:this={detailHeading}>{level.name}</h2>
      </div>
      <p class="challenge-english">{level.englishName}</p>
      <div class="challenge-objective">
        <span>{level.step === 10 ? '最终技达成标准' : '本关通关标准'}</span>
        <strong>{formatGoal(level, completionStage(level))}</strong>
        <small>
          {level.step === 10
            ? '入门达标即获得最终技成就；精英成就独立展示。'
            : '同一次挑战逐组达标，并确认动作质量；每个动作都可独立挑战。'}
        </small>
      </div>
      <div class="challenge-standards" aria-label="三档达成标准">
        {#each stages as key}
          <div class:achieved={selected.achieved[key]}>
            <span>
              {stageLabels[key]}
              <span aria-label={selected.achieved[key] ? '已达成' : '未达成'}>
                {selected.achieved[key] ? '✓' : '○'}
              </span>
            </span>
            <strong>{formatGoal(level, key)}</strong>
          </div>
        {/each}
      </div>
      {#if selected.inferred}
        <p class="warning">
          当前动作因后续动作已达标而标记为通过。单独挑战并达标后，会切换为正常的已达成状态。
        </p>
      {/if}
      {#if level.id === 'cc-bridge-10'}
        <p class="notice">
          精英目标原文为 2 组×10–30 次。本应用以 2 组、每组至少 10 次授予精英成就，30
          次作为上限目标。
        </p>
      {/if}
      <a class="challenge-source" href={sourceViewer(level.sourcePage, routeId, levelId)}>
        在线查看《囚徒健身》原书 · 第 {level.sourcePage} 页 ↗
      </a>
      {#if selected.completedAt}<p class="muted small">
          首次达成：{date(selected.completedAt)}
        </p>{/if}
    </section>

    <section id="challenge-history" class="panel challenge-history">
      <div class="row between">
        <h2>本关挑战记录</h2>
        <span class="badge">
          {#if allHistory.length > history.length}
            显示 {history.length} / 共 {allHistory.length} 条
          {:else}{allHistory.length} 次尝试{/if}
        </span>
      </div>
      {#if !history.length}
        <p class="empty">还没有成绩。完成一次尝试，就是你的第一步。</p>
      {:else}
        {#each history as attempt (attempt.id)}
          {@const result = evaluateAttempt(level, attempt, attempt.stage)}
          {@const matchedAutoStage = isAutoEvaluation(attempt) ? trainingDataStage(attempt) : null}
          {@const matchedStage = matchedAutoStage || attempt.stage}
          {@const displayResult = matchedAutoStage
            ? evaluateAttempt(level, attempt, matchedAutoStage)
            : result}
          {@const autoPassed = isAutoEvaluation(attempt) ? trainingDataPassed(attempt) : false}
          <article class="challenge-record">
            <div class="row between challenge-record-heading">
              <strong>
                {stageLabels[matchedStage]} · {autoPassed && !attempt.qualityConfirmed
                  ? '已达标 · 待确认'
                  : displayResult.passed
                    ? '目标达成'
                    : displayResult.valid
                      ? '未达目标'
                      : '历史版本'}
              </strong>
              {#if attempt.source?.type === 'training-record' && !attempt.qualityConfirmed}
                <span class="challenge-training-pending-badge">训练记录</span>
              {/if}
            </div>
            <p class="muted small">
              {date(attempt.recordedAt)}
            </p>
            <p>{attemptDescription(attempt)}</p>
            {#if isAutoEvaluation(attempt)}
              <p class="notice small">
                {attempt.source?.type === 'quick-challenge' ? '快速挑战' : '训练记录'}：{autoPassed
                  ? attempt.qualityConfirmed
                    ? '已确认'
                    : '已自动判定达到本关标准'
                  : '未达到本次挑战标准'}
              </p>
              {#if autoPassed && !attempt.qualityConfirmed}
                <div class="challenge-record-actions">
                  <button
                    type="button"
                    class="btn tiny primary"
                    on:click={() => confirmTrainingAttempt(attempt)}
                  >
                    确认并计入通关
                  </button>
                  <button
                    type="button"
                    class="btn tiny ghost"
                    on:click={() => requestRejectTrainingAttempt(attempt)}
                  >
                    不计入
                  </button>
                </div>
              {/if}
            {/if}
            {#if !attempt.qualityConfirmed && !isAutoEvaluation(attempt)}
              <p class="muted small">未确认动作质量</p>
            {/if}
            {#if attempt.note && !isAutoEvaluation(attempt)}
              <p class="challenge-record-note">{attempt.note}</p>
            {/if}
            {#if !displayResult.passed && !(isAutoEvaluation(attempt) && autoPassed)}<p
                class="muted small"
              >
                {trainingDataMessage(attempt, result)}
              </p>{/if}
          </article>
        {/each}
      {/if}
    </section>
  </div>
</div>

<p class="challenge-footnote">
  成绩由你自行记录与确认，保存在当前浏览器，可在“设置/备份”导出
  JSON，也可通过“设置/备份”同步到云端。训练中如有疼痛或不适，请停止本次挑战。
</p>

{#if selected}
  {#if pendingConfirmations.length}
    <button
      type="button"
      class="challenge-floating-pending"
      aria-label={`前往确认${pendingConfirmations.length}条待确认记录`}
      on:click={openPendingConfirmation}
    >
      <span aria-hidden="true">✓</span>
      待确认
      <strong class="challenge-floating-pending-count">{pendingConfirmations.length}</strong>
    </button>
  {/if}
  <button
    type="button"
    class="challenge-floating-start"
    bind:this={floatingButton}
    style={floatingPosition
      ? `left:${floatingPosition.x}px;top:${floatingPosition.y}px;right:auto;bottom:auto;`
      : ''}
    aria-label="拖动或点击开始挑战"
    on:pointerdown={beginFloatingDrag}
    on:click={startFloatingChallenge}
  >
    <span aria-hidden="true">⚑</span>
    开始挑战
  </button>
{/if}

{#if quickStartOpen}
  <div class="challenge-start-backdrop" role="presentation" on:click|self={closeQuickStartPicker}>
    <section
      class="challenge-start-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="challenge-start-title"
    >
      <div class="row between">
        <div>
          <span class="challenge-eyebrow">QUICK CHALLENGE</span>
          <h2 id="challenge-start-title">选择挑战难度</h2>
        </div>
        <button
          type="button"
          class="btn tiny ghost"
          aria-label="关闭"
          on:click={closeQuickStartPicker}
        >
          ×
        </button>
      </div>
      <div class="challenge-start-current">
        <span class="challenge-start-current-icon" aria-hidden="true">
          <ExerciseIcon kind={route.id} step={quickStartTarget.step} size={50} />
        </span>
        <span class="challenge-start-current-copy">
          <button
            type="button"
            class="challenge-start-level-trigger"
            aria-haspopup="listbox"
            aria-expanded={quickStartLevelMenuOpen}
            on:click={() => (quickStartLevelMenuOpen = !quickStartLevelMenuOpen)}
          >
            <strong>{quickStartTarget.name}</strong>
            <span aria-hidden="true">⌄</span>
          </button>
          {#if quickStartLevelMenuOpen}
            <div class="challenge-start-level-menu" role="listbox" aria-label="选择挑战关卡">
              {#each progress as state}
                {#if state.unlocked}
                  <button
                    type="button"
                    role="option"
                    aria-selected={quickStartTarget.id === state.level.id}
                    class:active={quickStartTarget.id === state.level.id}
                    on:click={() => chooseQuickStartLevel(state.level.id)}
                  >
                    <span class="challenge-start-level-number">
                      {String(state.level.step).padStart(2, '0')}
                    </span>
                    <span>{state.level.name}</span>
                    {#if quickStartTarget.id === state.level.id}<span aria-hidden="true">
                        ✓
                      </span>{/if}
                  </button>
                {/if}
              {/each}
            </div>
          {/if}
          <span>{route.name} · 第 {String(quickStartTarget.step).padStart(2, '0')} 关</span>
        </span>
      </div>
      <a
        class="btn ghost challenge-start-source-button"
        href={sourceViewer(quickStartTarget.sourcePage, routeId, quickStartTarget.id)}
      >
        查看动作原文 · 第 {quickStartTarget.sourcePage} 页 ↗
      </a>
      <div class="challenge-start-options">
        {#each stages as key}
          <button type="button" on:click={() => startSelectedQuickChallenge(key)}>
            <strong>{stageLabels[key]}</strong>
            <span>
              {formatGoal(quickStartTarget, key)}
            </span>
          </button>
        {/each}
      </div>
    </section>
  </div>
{/if}

<ChallengeShareDialog
  open={shareOpen}
  posterData={sharePosterData}
  shareOptions={summaries.map(({ route: routeItem, progress: routeProgress }) => ({
    id: routeItem.id,
    name: routeItem.name,
    progress: routeProgress,
  }))}
  on:close={closeSharePoster}
  on:select={selectShareTarget}
/>
