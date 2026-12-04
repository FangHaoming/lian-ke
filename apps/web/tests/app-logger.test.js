import assert from 'node:assert/strict'
import test from 'node:test'
import { createLogger, normalizeError, redact } from '../src/lib/app-logger.js'

test('logger keeps a bounded sanitized ring buffer', () => {
  const logger = createLogger({ appVersion: 'test', maxEntries: 2 })
  logger.info('auth', 'signed in', { email: 'user@example.com', password: 'secret' })
  logger.warn('network', 'slow request', { authorization: 'Bearer secret', durationMs: 1000 })
  logger.event('page', 'settings_opened')
  const snapshot = logger.snapshot()
  assert.equal(snapshot.entries.length, 2)
  assert.equal(snapshot.entries[0].message, 'slow request')
  assert.equal(snapshot.entries[0].metadata.authorization, '[REDACTED]')
})

test('redact handles nested metadata and errors without throwing', () => {
  const error = new Error('boom')
  const result = redact({ nested: { token: 'abc' }, error })
  assert.equal(result.nested.token, '[REDACTED]')
  assert.equal(result.error.name, 'Error')
  assert.equal(normalizeError(error).message, 'boom')
})
