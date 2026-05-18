/**
 * Tests for @beaconhq/node
 *
 * Run with: node --test test.js
 */

'use strict'

const { test, describe, beforeEach } = require('node:test')
const assert = require('node:assert')

// Load Beacon from the package root
const Beacon = require('.')

// ── Helpers ────────────────────────────────────────────────────────────────────

/**
 * Create a mock transport that records requests.
 * Returns { mod, calls } where calls is an array of { options, body } objects.
 */
function makeMockTransport() {
  const calls = []
  const mod = {
    request(options, callback) {
      const chunks = []
      // Fake response
      const fakeRes = { resume() {} }
      if (callback) setImmediate(() => callback(fakeRes))

      return {
        on(event, fn) { return this },
        write(data) { chunks.push(data) },
        end() {
          calls.push({ options, body: JSON.parse(chunks.join('')) })
        },
        destroy() {},
      }
    },
  }
  return { mod, calls }
}

/**
 * Create a mock transport that errors on request.
 */
function makeErrorTransport() {
  const mod = {
    request(options, callback) {
      return {
        on(event, fn) {
          if (event === 'error') {
            setImmediate(() => fn(new Error('network error')))
          }
          return this
        },
        write() {},
        end() {},
        destroy() {},
      }
    },
  }
  return mod
}

/**
 * Wait for setImmediate-scheduled work to complete.
 */
function tick() {
  return new Promise(resolve => setImmediate(resolve))
}

// ── Reset before each test ─────────────────────────────────────────────────────

// We'll call Beacon.reset() at the start of each test manually since
// node:test doesn't have a global beforeEach across all describes.

// ── DSN Parsing ────────────────────────────────────────────────────────────────

describe('DSN parsing', () => {
  beforeEach(() => Beacon.reset())

  test('valid DSN builds correct ingest URL', () => {
    const url = Beacon._parseDsn('https://pub_abc123@api.beaconhq.dev/proj-uuid')
    assert.strictEqual(url.ingestUrl, 'https://api.beaconhq.dev/api/ingest?key=pub_abc123&project=proj-uuid')
  })

  test('http DSN is accepted and produces http ingest URL', () => {
    const result = Beacon._parseDsn('http://pub_key@localhost:8000/proj')
    assert.ok(result.ingestUrl.startsWith('http://localhost:8000/api/ingest'))
    assert.strictEqual(result.scheme, 'http')
  })

  test('invalid DSN throws', () => {
    assert.throws(() => Beacon._parseDsn('not-a-dsn'), /Invalid DSN/)
  })

  test('DSN missing @ sign throws', () => {
    assert.throws(() => Beacon._parseDsn('https://api.beaconhq.dev/proj'), /Invalid DSN/)
  })

  test('special chars in key are percent-encoded', () => {
    const result = Beacon._parseDsn('https://pub_a+b=c@api.beaconhq.dev/proj')
    assert.ok(result.ingestUrl.includes('key=pub_a%2Bb%3Dc'))
  })
})

// ── Init ───────────────────────────────────────────────────────────────────────

describe('init', () => {
  beforeEach(() => Beacon.reset())

  test('sets _initialized', () => {
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
    assert.strictEqual(Beacon._initialized, true)
  })

  test('sets release', () => {
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj', release: '1.2.3' })
    assert.strictEqual(Beacon._release, '1.2.3')
  })

  test('sets environment', () => {
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj', environment: 'staging' })
    assert.strictEqual(Beacon._environment, 'staging')
  })

  test('default environment is production', () => {
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
    assert.strictEqual(Beacon._environment, 'production')
  })

  test('installs uncaughtException process hook', () => {
    const countBefore = process.listenerCount('uncaughtException')
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
    assert.ok(process.listenerCount('uncaughtException') > countBefore)
  })

  test('installs unhandledRejection process hook', () => {
    const countBefore = process.listenerCount('unhandledRejection')
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
    assert.ok(process.listenerCount('unhandledRejection') > countBefore)
  })

  test('throws on invalid DSN', () => {
    assert.throws(() => Beacon.init({ dsn: 'bad-dsn' }), /Invalid DSN/)
    assert.strictEqual(Beacon._initialized, false)
  })

  test('re-init replaces previous hooks (listener count stays at +1)', () => {
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
    const countAfterFirst = process.listenerCount('uncaughtException')
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj2' })
    assert.strictEqual(process.listenerCount('uncaughtException'), countAfterFirst)
  })
})

// ── setUser ────────────────────────────────────────────────────────────────────

describe('setUser', () => {
  beforeEach(() => Beacon.reset())

  test('stores all fields', () => {
    Beacon.setUser({ id: '42', email: 'alice@example.com', name: 'Alice' })
    assert.deepStrictEqual(Beacon._user, { id: '42', email: 'alice@example.com', name: 'Alice' })
  })

  test('omits null fields', () => {
    Beacon.setUser({ email: 'alice@example.com', id: null })
    assert.ok(!('id' in Beacon._user))
    assert.strictEqual(Beacon._user.email, 'alice@example.com')
  })

  test('omits undefined fields', () => {
    Beacon.setUser({ name: 'Alice' })
    assert.ok(!('id' in Beacon._user))
    assert.ok(!('email' in Beacon._user))
    assert.strictEqual(Beacon._user.name, 'Alice')
  })

  test('calling with no args clears user', () => {
    Beacon.setUser({ id: '1', email: 'a@example.com' })
    Beacon.setUser({})
    assert.deepStrictEqual(Beacon._user, {})
  })

  test('replaces previous user', () => {
    Beacon.setUser({ id: '1', email: 'a@example.com' })
    Beacon.setUser({ id: '2' })
    assert.strictEqual(Beacon._user.id, '2')
    assert.ok(!('email' in Beacon._user))
  })
})

// ── setTag ─────────────────────────────────────────────────────────────────────

describe('setTag', () => {
  beforeEach(() => Beacon.reset())

  test('sets a tag', () => {
    Beacon.setTag('server', 'web-01')
    assert.strictEqual(Beacon._tags.server, 'web-01')
  })

  test('overwrites existing tag', () => {
    Beacon.setTag('server', 'web-01')
    Beacon.setTag('server', 'web-02')
    assert.strictEqual(Beacon._tags.server, 'web-02')
  })

  test('sets multiple tags', () => {
    Beacon.setTag('server', 'web-01')
    Beacon.setTag('region', 'us-east')
    assert.deepStrictEqual(Beacon._tags, { server: 'web-01', region: 'us-east' })
  })
})

// ── captureException ───────────────────────────────────────────────────────────

describe('captureException', () => {
  beforeEach(() => {
    Beacon.reset()
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj', release: '1.0', environment: 'test' })
  })

  test('is a no-op before init', () => {
    Beacon.reset() // un-init
    const captured = []
    Beacon._transport = {
      request() {
        captured.push(true)
        return { on() { return this }, write() {}, end() {}, destroy() {} }
      },
    }
    Beacon.captureException(new Error('oops'))
    assert.strictEqual(captured.length, 0)
  })

  test('sends payload with correct type/message/level', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    const err = new TypeError('bad type')
    Beacon.captureException(err)
    await tick()

    assert.strictEqual(calls.length, 1)
    const payload = calls[0].body
    assert.strictEqual(payload.type, 'TypeError')
    assert.strictEqual(payload.message, 'bad type')
    assert.strictEqual(payload.level, 'error')
    assert.strictEqual(payload.release, '1.0')
    assert.strictEqual(payload.environment, 'test')
    assert.strictEqual(payload.sdk_version, '1.0.0')
  })

  test('includes stack trace', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    const err = new Error('boom')
    Beacon.captureException(err)
    await tick()

    assert.ok(calls[0].body.stack.includes('Error'))
    assert.ok(calls[0].body.stack.includes('boom'))
  })

  test('includes user context in payload', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.setUser({ id: '99', email: 'bob@example.com', name: 'Bob' })
    Beacon.captureException(new Error('x'))
    await tick()

    const payload = calls[0].body
    assert.strictEqual(payload.user_id_ext, '99')
    assert.strictEqual(payload.user_email, 'bob@example.com')
    assert.strictEqual(payload.user_name, 'Bob')
  })

  test('includes tags in payload', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.setTag('server', 'web-01')
    Beacon.captureException(new Error('x'))
    await tick()

    assert.strictEqual(calls[0].body.tags.server, 'web-01')
  })

  test('passes extra to payload', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureException(new Error('x'), { request_id: 'abc' })
    await tick()

    assert.deepStrictEqual(calls[0].body.extra, { request_id: 'abc' })
  })

  test('user_id_ext etc are null when no user set', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureException(new Error('x'))
    await tick()

    const payload = calls[0].body
    assert.strictEqual(payload.user_id_ext, null)
    assert.strictEqual(payload.user_email, null)
    assert.strictEqual(payload.user_name, null)
  })
})

// ── captureMessage ─────────────────────────────────────────────────────────────

describe('captureMessage', () => {
  beforeEach(() => {
    Beacon.reset()
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
  })

  test('is a no-op before init', async () => {
    Beacon.reset()
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod
    Beacon.captureMessage('hello')
    await tick()
    assert.strictEqual(calls.length, 0)
  })

  test('sends payload with correct type and message', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('Something happened')
    await tick()

    assert.strictEqual(calls.length, 1)
    const payload = calls[0].body
    assert.strictEqual(payload.type, 'Message')
    assert.strictEqual(payload.message, 'Something happened')
  })

  test('defaults level to info', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('hello')
    await tick()

    assert.strictEqual(calls[0].body.level, 'info')
  })

  test('respects explicit level', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('Careful', 'warning')
    await tick()

    assert.strictEqual(calls[0].body.level, 'warning')
  })

  test('stack is empty string', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('hello')
    await tick()

    assert.strictEqual(calls[0].body.stack, '')
  })
})

// ── expressErrorHandler ────────────────────────────────────────────────────────

describe('expressErrorHandler', () => {
  beforeEach(() => {
    Beacon.reset()
    Beacon.init({ dsn: 'https://pub_key@api.beaconhq.dev/proj' })
  })

  test('returns a function', () => {
    const handler = Beacon.expressErrorHandler()
    assert.strictEqual(typeof handler, 'function')
  })

  test('returned middleware has 4 arguments (Express error handler signature)', () => {
    const handler = Beacon.expressErrorHandler()
    assert.strictEqual(handler.length, 4)
  })

  test('calls captureException with the error', async () => {
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    const handler = Beacon.expressErrorHandler()
    const err = new Error('Express error')
    const next = () => {}
    handler(err, {}, {}, next)
    await tick()

    assert.strictEqual(calls.length, 1)
    assert.strictEqual(calls[0].body.message, 'Express error')
    assert.strictEqual(calls[0].body.level, 'error')
  })

  test('calls next(err) after capturing', () => {
    const handler = Beacon.expressErrorHandler()
    const err = new Error('Express error')
    const nextCalls = []
    const next = (e) => nextCalls.push(e)
    handler(err, {}, {}, next)
    assert.strictEqual(nextCalls.length, 1)
    assert.strictEqual(nextCalls[0], err)
  })
})

// ── beforeSend ─────────────────────────────────────────────────────────────────

describe('beforeSend', () => {
  beforeEach(() => Beacon.reset())

  test('can drop event by returning null', async () => {
    Beacon.init({
      dsn: 'https://pub_key@api.beaconhq.dev/proj',
      beforeSend: () => null,
    })
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('dropped')
    await tick()

    assert.strictEqual(calls.length, 0)
  })

  test('can drop event by returning undefined', async () => {
    Beacon.init({
      dsn: 'https://pub_key@api.beaconhq.dev/proj',
      beforeSend: () => undefined,
    })
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('dropped')
    await tick()

    assert.strictEqual(calls.length, 0)
  })

  test('can modify event', async () => {
    Beacon.init({
      dsn: 'https://pub_key@api.beaconhq.dev/proj',
      beforeSend: (event) => { event.message = '[redacted]'; return event },
    })
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('secret')
    await tick()

    assert.strictEqual(calls[0].body.message, '[redacted]')
  })

  test('crashing hook does NOT drop event', async () => {
    Beacon.init({
      dsn: 'https://pub_key@api.beaconhq.dev/proj',
      beforeSend: () => { throw new Error('hook exploded') },
    })
    const { mod, calls } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('should still send')
    await tick()

    assert.strictEqual(calls.length, 1)
  })

  test('receives event with correct shape', async () => {
    const received = []
    Beacon.init({
      dsn: 'https://pub_key@api.beaconhq.dev/proj',
      beforeSend: (event) => { received.push(event); return event },
    })
    const { mod } = makeMockTransport()
    Beacon._transport = mod

    Beacon.captureMessage('hello')
    await tick()

    assert.strictEqual(received.length, 1)
    assert.strictEqual(received[0].message, 'hello')
  })
})
