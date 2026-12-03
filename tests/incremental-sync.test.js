import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoSyncFingerprint,
  autoSyncCategoryFingerprints,
  autoSyncSelection,
  autoSyncSelectionForChanges,
  mergeChallenges,
  mergeSleepRecords,
  mergeTrainingRecords,
  mergeWeightRecords,
  pendingSyncCounts,
  saveSyncBaseline,
} from '../src/lib/cloud.js'
import { challengeLevels } from '../src/lib/challenge-catalog.js'
import { createAttempt } from '../src/lib/challenge-model.js'
import { dailyWeights } from '../src/lib/workout-model.js'

test('automatic sync is limited to incremental record categories', () => {
  assert.deepEqual(autoSyncSelection, {
    exerciseNames: false,
    plans: false,
    records: true,
    weights: true,
    sleep: true,
    sounds: false,
    challenges: true,
  })
})

test('automatic sync fingerprint ignores unrelated data and unfinished sleep', () => {
  const base = {
    plans: [{ id: 'plan-1', name: '基础' }],
    sounds: { set: 'triple' },
    records: [],
    weights: [],
    sleepRecords: [{ id: 'open', asleepAt: '2026-12-03T14:00:00.000Z' }],
    challenges: { version: 1, attempts: [] },
  }
  assert.equal(
    autoSyncFingerprint(base),
    autoSyncFingerprint({
      ...base,
      plans: [{ id: 'plan-1', name: '进阶' }],
      sounds: { set: 'double' },
    }),
  )
  assert.notEqual(
    autoSyncFingerprint(base),
    autoSyncFingerprint({
      ...base,
      sleepRecords: [
        {
          id: 'open',
          asleepAt: '2026-12-03T14:00:00.000Z',
          wakeAt: '2026-12-03T22:00:00.000Z',
        },
      ],
    }),
  )
})

test('automatic sync selection only includes categories changed since startup', () => {
  const baseline = {
    records: [],
    weights: [],
    sleepRecords: [],
    challenges: { version: 1, attempts: [] },
  }
  const current = { ...baseline, weights: [{ recordedAt: '2026-12-03T00:00:00.000Z', kg: 70 }] }
  assert.deepEqual(autoSyncSelectionForChanges(current, autoSyncCategoryFingerprints(baseline)), {
    exerciseNames: false,
    plans: false,
    records: false,
    weights: true,
    sleep: false,
    sounds: false,
    challenges: false,
  })
})

test('pending sync counts compare local data with the previous remote baseline', () => {
  const baseline = {
    exerciseNames: ['俯卧撑'],
    plans: [{ id: 'plan-1', name: '基础' }],
    records: [{ id: 'record-1', results: [{ completed: true }] }],
    weights: [{ recordedAt: '2026-11-13T08:00:00.000Z', kg: 70 }],
    sleepRecords: [],
    sounds: { set: 'triple' },
    challenges: { version: 1, attempts: [] },
  }
  const current = {
    exerciseNames: ['俯卧撑', '深蹲'],
    plans: [{ id: 'plan-1', name: '进阶' }],
    records: [
      { id: 'record-1', results: [{ completed: true }] },
      { id: 'record-2', results: [{ completed: true }] },
    ],
    weights: [
      { recordedAt: '2026-11-13T08:00:00.000Z', kg: 70 },
      { recordedAt: '2026-11-14T08:00:00.000Z', kg: 69.5 },
    ],
    sleepRecords: [],
    sounds: { set: 'double' },
    challenges: { version: 1, attempts: [] },
  }
  assert.deepEqual(pendingSyncCounts(current, baseline), {
    exerciseNames: 1,
    plans: 1,
    records: 1,
    weights: 1,
    sleep: 0,
    sounds: 1,
    challenges: 0,
  })
})

test('pending sync counts ignore remote baseline items deleted locally', () => {
  const baseline = {
    exerciseNames: ['俯卧撑'],
    plans: [{ id: 'plan-1', name: '基础' }],
    records: [{ id: 'record-1', results: [{ completed: true }] }],
    weights: [{ recordedAt: '2026-11-13T08:00:00.000Z', kg: 70 }],
    sleepRecords: [],
    sounds: { set: 'triple' },
    challenges: { version: 1, attempts: [] },
  }

  assert.deepEqual(
    pendingSyncCounts(
      {
        exerciseNames: [],
        plans: [],
        records: [],
        weights: [],
        sleepRecords: [],
        sounds: { set: 'triple' },
        challenges: { version: 1, attempts: [] },
      },
      baseline,
    ),
    {
      exerciseNames: 0,
      plans: 0,
      records: 0,
      weights: 0,
      sleep: 0,
      sounds: 0,
      challenges: 0,
    },
  )
})

test('pending sync counts treat equivalent training records with different ids as synced', () => {
  const record = {
    id: 'remote-record',
    startedAt: '2026-11-13T08:00:00.000Z',
    finishedAt: '2026-11-13T08:10:00.000Z',
    results: [{ completed: true }],
  }
  assert.equal(
    pendingSyncCounts({ records: [{ ...record, id: 'local-record' }] }, { records: [record] })
      .records,
    0,
  )
})

test('pending sync counts ignore persisted training-set helper ids', () => {
  const record = {
    id: 'record-1',
    startedAt: '2026-11-13T08:00:00.000Z',
    finishedAt: '2026-11-13T08:10:00.000Z',
    results: [{ sortOrder: 0, completed: true }],
  }
  assert.equal(
    pendingSyncCounts(
      { records: [{ ...record, results: [{ ...record.results[0], id: 'record-1:0' }] }] },
      { records: [record] },
    ).records,
    0,
  )
})

test('default sound settings do not create a pending sound item', () => {
  assert.equal(
    pendingSyncCounts(
      { sounds: { set: 'triple', rest: 'double', finish: 'victory', vibrate: false } },
      { sounds: {} },
    ).sounds,
    0,
  )
})

test('clearing local data does not count remote custom sounds as pending', () => {
  assert.equal(
    pendingSyncCounts(
      { sounds: { set: 'triple', rest: 'double', finish: 'victory', vibrate: false } },
      { sounds: { set: 'alarm', rest: 'bell', finish: 'rising', vibrate: true } },
    ).sounds,
    0,
  )
})

test('unfinished sleep records are excluded from pending sync', () => {
  assert.equal(
    pendingSyncCounts({ sleepRecords: [{ id: 'open', asleepAt: '2026-11-13T13:00:00.000Z' }] })
      .sleep,
    0,
  )
})

test('sleep timestamps with equivalent formats are not treated as pending changes', () => {
  const current = {
    sleepRecords: [
      {
        id: 'sleep-1',
        asleepAt: '2026-11-12T18:25:00.000Z',
        wakeAt: '2026-11-13T02:25:00.000Z',
      },
    ],
  }
  const baseline = {
    sleepRecords: [
      {
        id: 'sleep-1',
        asleepAt: '2026-11-12T18:25:00+00:00',
        wakeAt: '2026-11-13T02:25:00+00:00',
        note: '',
      },
    ],
  }
  assert.equal(pendingSyncCounts(current, baseline).sleep, 0)
})

test('completed download baseline clears merged sleep records from pending sync', () => {
  const previousStorage = globalThis.localStorage
  const values = new Map()
  globalThis.localStorage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
  }
  try {
    const merged = {
      sleepRecords: [
        {
          id: 'sleep-1',
          asleepAt: '2026-11-12T18:25:00.000Z',
          wakeAt: '2026-11-13T02:25:00.000Z',
        },
      ],
    }
    saveSyncBaseline(merged, { sleep: true })
    assert.equal(pendingSyncCounts(merged).sleep, 0)
  } finally {
    globalThis.localStorage = previousStorage
  }
})

test('incremental sync keeps local and remote training records', () => {
  const local = [
    { id: 'local', finishedAt: '2026-11-13T01:00:00.000Z', results: [{ completed: true }] },
  ]
  const remote = [
    { id: 'remote', finishedAt: '2026-11-13T02:00:00.000Z', results: [{ completed: true }] },
  ]
  assert.deepEqual(
    mergeTrainingRecords(local, remote).map((record) => record.id),
    ['local', 'remote'],
  )
})

test('incremental sync de-duplicates a locally uploaded training record', () => {
  const local = [
    { id: 'local-id', finishedAt: '2026-11-13T03:00:00.000Z', results: [{ completed: true }] },
  ]
  const remote = [
    {
      id: '00000000-0000-0000-0000-000000000001',
      finishedAt: '2026-11-13T03:00:00.000Z',
      results: [{ completed: true }],
    },
  ]
  assert.equal(mergeTrainingRecords(local, remote).length, 1)
})

test('multiple weights on the same day are averaged', () => {
  const morning = { id: 'morning', recordedAt: '2026-11-13T00:00:00.000Z', kg: 70 }
  const evening = { id: 'evening', recordedAt: '2026-11-13T08:00:00.000Z', kg: 69 }
  assert.deepEqual(dailyWeights([morning, evening]), [
    { ...evening, kg: 69.5, sampleCount: 2, kgTotal: 139 },
  ])
})

test('an existing daily average keeps its sample weight when a new record is added', () => {
  const existing = dailyWeights([
    { id: 'first', recordedAt: '2026-11-13T00:00:00.000Z', kg: 70 },
    { id: 'second', recordedAt: '2026-11-13T04:00:00.000Z', kg: 69 },
  ])[0]
  const latest = { id: 'third', recordedAt: '2026-11-13T08:00:00.000Z', kg: 68 }
  assert.equal(dailyWeights([existing, latest])[0].kg, 69)
})

test('weight sync does not count remote data already included in the local day twice', () => {
  const local = [
    { id: 'remote-copy', recordedAt: '2026-11-13T00:00:00.000Z', kg: 70 },
    { id: 'local', recordedAt: '2026-11-13T08:00:00.000Z', kg: 69 },
  ]
  const remote = [
    { id: 'remote-copy', recordedAt: '2026-11-13T00:00:00.000Z', kg: 70 },
    { id: 'remote-only-day', recordedAt: '2026-11-14T00:00:00.000Z', kg: 68.5 },
  ]
  assert.deepEqual(
    mergeWeightRecords(local, remote).map(({ kg, sampleCount }) => ({ kg, sampleCount })),
    [
      { kg: 69.5, sampleCount: 2 },
      { kg: 68.5, sampleCount: 1 },
    ],
  )
})

test('incremental sync merges sleep records and applies the newer version', () => {
  const local = [{ id: 'sleep-1', asleepAt: '2026-11-12T13:00:00.000Z' }]
  const remote = [
    { id: 'sleep-1', asleepAt: '2026-11-12T13:00:00.000Z', wakeAt: '2026-11-12T21:00:00.000Z' },
    { id: 'sleep-2', asleepAt: '2026-11-13T13:00:00.000Z' },
  ]
  assert.deepEqual(
    mergeSleepRecords(local, remote).map(({ id, asleepAt, wakeAt, note }) => ({
      id,
      asleepAt,
      wakeAt,
      note,
    })),
    [
      {
        id: 'sleep-1',
        asleepAt: '2026-11-12T13:00:00.000Z',
        wakeAt: '2026-11-12T21:00:00.000Z',
        note: '',
      },
      { id: 'sleep-2', asleepAt: '2026-11-13T13:00:00.000Z', wakeAt: undefined, note: '' },
    ],
  )
})

test('incremental sync unions challenge attempts by id', () => {
  const level = challengeLevels[0]
  const localAttempt = createAttempt(level, 'progression', [{ both: 1 }], true)
  const remoteAttempt = createAttempt(level, 'progression', [{ both: 2 }], true)
  const merged = mergeChallenges(
    { version: 1, attempts: [localAttempt] },
    { version: 1, attempts: [remoteAttempt] },
  )
  assert.deepEqual(
    new Set(merged.attempts.map((attempt) => attempt.id)),
    new Set([localAttempt.id, remoteAttempt.id]),
  )
})
