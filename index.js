/**
 * Beacon SDK — error tracking for Node.js
 * https://beaconhq.dev
 *
 * Usage:
 *   const Beacon = require('@beaconhq/node')
 *
 *   Beacon.init({ dsn: 'https://pub_KEY@api.beaconhq.dev/PROJECT_ID' })
 *
 *   // Capture a caught exception
 *   try {
 *     risky()
 *   } catch (err) {
 *     Beacon.captureException(err)
 *   }
 *
 *   // Capture a message
 *   Beacon.captureMessage('Something happened', 'warning')
 *
 *   // Identify the current user
 *   Beacon.setUser({ id: '42', email: 'user@example.com', name: 'Alice' })
 *
 *   // Attach tags to every event
 *   Beacon.setTag('server', 'web-01')
 *
 *   // Express error handler (must be last middleware)
 *   app.use(Beacon.expressErrorHandler())
 *
 * DSN format: https://pub_KEY@host/projectId
 */

'use strict'

const https = require('https')
const http = require('http')
const url = require('url')

// ── Singleton state ────────────────────────────────────────────────────────────

let _ingestUrl = null
let _release = null
let _environment = 'production'
let _sdkVersion = '1.0.0'
let _initialized = false
let _user = {}
let _tags = {}
let _beforeSend = null

// Transport seam — can be swapped in tests
let _httpModule = null  // set during init based on DSN scheme

// Process listener references so we can remove them on reset
let _uncaughtExceptionHandler = null
let _unhandledRejectionHandler = null

// ── DSN parsing ────────────────────────────────────────────────────────────────

function _parseDsn(dsn) {
  const m = dsn.match(/^(https?):\/\/([^@]+)@([^/]+)\/(.+)$/)
  if (!m) {
    throw new Error(`[Beacon] Invalid DSN: ${dsn}`)
  }
  const scheme = m[1]
  const key = encodeURIComponent(m[2])
  const host = m[3]
  const projectId = encodeURIComponent(m[4])
  return {
    ingestUrl: `${scheme}://${host}/api/ingest?key=${key}&project=${projectId}`,
    scheme,
  }
}

// ── Payload builder ────────────────────────────────────────────────────────────

function _buildPayload(type, message, level, stack, extra) {
  const user = Object.assign({}, _user)
  const tags = Object.assign({}, _tags)
  return {
    type,
    message,
    level,
    stack,
    release: _release,
    environment: _environment,
    sdk_version: _sdkVersion,
    user_id_ext: user.id !== undefined ? user.id : null,
    user_email: user.email !== undefined ? user.email : null,
    user_name: user.name !== undefined ? user.name : null,
    tags,
    extra: extra || {},
  }
}

// ── Fire-and-forget HTTP transport ─────────────────────────────────────────────

function _send(payload) {
  if (!_ingestUrl) return

  // before_send hook — return null/undefined to drop, return event to send
  if (_beforeSend != null) {
    try {
      payload = _beforeSend(payload)
    } catch (e) {
      // bad beforeSend should never silence the event — keep original payload
      // (payload is already whatever it was before the failed call)
    }
  }
  if (payload == null) return

  const body = JSON.stringify(payload)
  const parsedUrl = url.parse(_ingestUrl)

  const options = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port,
    path: parsedUrl.path,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    },
    timeout: 5000,
  }

  // Use test seam if provided, otherwise real module
  const mod = Beacon._transport || _httpModule || https

  setImmediate(() => {
    try {
      const req = mod.request(options, (res) => {
        // drain response so socket is released
        res.resume()
      })
      req.on('error', () => {}) // never throw
      req.on('timeout', () => { req.destroy() })
      req.write(body)
      req.end()
    } catch (e) {
      // Never let Beacon crash the host app
    }
  })
}

// ── Process hooks ──────────────────────────────────────────────────────────────

function _installProcessHooks() {
  // Remove any previously installed handlers (e.g. after re-init)
  if (_uncaughtExceptionHandler) {
    process.removeListener('uncaughtException', _uncaughtExceptionHandler)
  }
  if (_unhandledRejectionHandler) {
    process.removeListener('unhandledRejection', _unhandledRejectionHandler)
  }

  _uncaughtExceptionHandler = function beaconUncaughtException(err) {
    _send(_buildPayload(
      (err && err.constructor && err.constructor.name) || 'Error',
      (err && err.message) || String(err),
      'fatal',
      (err && err.stack) || ''
    ))
    // Remove our handler and re-throw so Node's default behavior (exit) proceeds
    process.removeListener('uncaughtException', _uncaughtExceptionHandler)
    throw err
  }

  _unhandledRejectionHandler = function beaconUnhandledRejection(reason) {
    const err = reason instanceof Error ? reason : new Error(String(reason))
    _send(_buildPayload(
      (err.constructor && err.constructor.name) || 'UnhandledRejection',
      err.message || String(reason),
      'error',
      err.stack || ''
    ))
    // Let Node's default unhandledRejection behavior continue
  }

  process.on('uncaughtException', _uncaughtExceptionHandler)
  process.on('unhandledRejection', _unhandledRejectionHandler)
}

// ── Public API ─────────────────────────────────────────────────────────────────

const Beacon = {
  // Test seam — swap transport in tests
  _transport: null,

  /**
   * Initialize the SDK. Call once at startup before any captures.
   *
   * @param {object} opts
   * @param {string} opts.dsn         Your project DSN from the Installation page.
   * @param {string} [opts.release]   App version string — ties errors to a release.
   * @param {string} [opts.environment='production']  Deployment environment.
   * @param {Function} [opts.beforeSend]  Optional fn(event) -> event | null. Return
   *                                       null to drop, return event to send.
   */
  init({ dsn, release = null, environment = 'production', beforeSend = null } = {}) {
    const parsed = _parseDsn(dsn)
    _ingestUrl = parsed.ingestUrl
    _httpModule = parsed.scheme === 'http' ? http : https
    _release = release
    _environment = environment
    _beforeSend = beforeSend
    _initialized = true
    _installProcessHooks()
  },

  /**
   * Set the current user context. Attaches to every subsequent event.
   * Pass an empty object or omit fields to clear them.
   *
   * @param {object} [opts]
   * @param {string} [opts.id]
   * @param {string} [opts.email]
   * @param {string} [opts.name]
   */
  setUser({ id, email, name } = {}) {
    _user = {}
    if (id != null) _user.id = id
    if (email != null) _user.email = email
    if (name != null) _user.name = name
  },

  /**
   * Set a global tag that attaches to every subsequent event.
   *
   * @param {string} key
   * @param {string} value
   */
  setTag(key, value) {
    _tags[key] = value
  },

  /**
   * Capture a caught exception with its stack trace.
   *
   * @param {Error} err
   * @param {object} [extra]
   */
  captureException(err, extra) {
    if (!_initialized) return
    const type = (err && err.constructor && err.constructor.name) || 'Error'
    const message = (err && err.message) || String(err)
    const stack = (err && err.stack) || ''
    _send(_buildPayload(type, message, 'error', stack, extra))
  },

  /**
   * Capture a plain message at the given level.
   *
   * @param {string} message
   * @param {string} [level='info']
   * @param {object} [extra]
   */
  captureMessage(message, level = 'info', extra) {
    if (!_initialized) return
    _send(_buildPayload('Message', message, level, '', extra))
  },

  /**
   * Returns an Express 4-argument error middleware that captures exceptions
   * and forwards them to the next handler.
   *
   * Usage: app.use(Beacon.expressErrorHandler())  // must be last
   *
   * @returns {Function}
   */
  expressErrorHandler() {
    return function beaconExpressErrorHandler(err, req, res, next) {
      Beacon.captureException(err)
      next(err)
    }
  },

  // ── Internal helpers exposed for testing ────────────────────────────────────

  /** @internal Reset all singleton state (for tests). */
  reset() {
    _ingestUrl = null
    _release = null
    _environment = 'production'
    _initialized = false
    _user = {}
    _tags = {}
    _beforeSend = null
    _httpModule = null
    Beacon._transport = null

    if (_uncaughtExceptionHandler) {
      process.removeListener('uncaughtException', _uncaughtExceptionHandler)
      _uncaughtExceptionHandler = null
    }
    if (_unhandledRejectionHandler) {
      process.removeListener('unhandledRejection', _unhandledRejectionHandler)
      _unhandledRejectionHandler = null
    }
  },

  /** @internal Expose internal _send for testing. */
  _send,

  /** @internal Expose _buildPayload for testing. */
  _buildPayload,

  /** @internal Expose _parseDsn for testing. */
  _parseDsn,

  /** @internal Access internal state for assertions. */
  get _initialized() { return _initialized },
  get _ingestUrl() { return _ingestUrl },
  get _release() { return _release },
  get _environment() { return _environment },
  get _user() { return _user },
  get _tags() { return _tags },
  get _beforeSend() { return _beforeSend },
}

// CommonJS export
module.exports = Beacon

// Global assignment for CDN-like usage
if (typeof global !== 'undefined') {
  global.Beacon = Beacon
}
