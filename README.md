# @beaconhq/node

Error tracking for Node.js applications — a lightweight, zero-dependency SDK for [Beacon](https://beaconhq.dev).

## Installation

```bash
npm install @beaconhq/node
```

## Quick Start

```js
const Beacon = require('@beaconhq/node')

Beacon.init({ dsn: 'https://pub_KEY@api.beaconhq.dev/PROJECT_ID' })
```

Get your DSN from the **Installation** page in the Beacon dashboard.

## Usage

### Capture exceptions

```js
try {
  riskyOperation()
} catch (err) {
  Beacon.captureException(err)
}
```

### Capture messages

```js
Beacon.captureMessage('Something noteworthy happened')
Beacon.captureMessage('Disk space low', 'warning')
Beacon.captureMessage('Payment failed', 'error')
```

### Identify users

```js
Beacon.setUser({ id: '42', email: 'user@example.com', name: 'Alice' })
```

Call `setUser` after login and the user context will attach to every subsequent event.

### Add tags

```js
Beacon.setTag('server', 'web-01')
Beacon.setTag('region', 'us-east')
```

Tags appear on every event captured after they are set.

### Filter or enrich events with `beforeSend`

```js
Beacon.init({
  dsn: 'https://pub_KEY@api.beaconhq.dev/PROJECT_ID',
  beforeSend(event) {
    // Drop info-level events entirely
    if (event.level === 'info') return null
    // Redact sensitive fields
    event.message = event.message.replace(secret, '[REDACTED]')
    return event
  },
})
```

Return `null` or `undefined` to drop the event, or return the (optionally modified) event object to send it.

### Release and environment

```js
Beacon.init({
  dsn: 'https://pub_KEY@api.beaconhq.dev/PROJECT_ID',
  release: '2.4.1',
  environment: 'production',
})
```

### Express error handler

```js
const express = require('express')
const Beacon = require('@beaconhq/node')

const app = express()

Beacon.init({ dsn: process.env.BEACON_DSN })

// ... your routes ...

// Must be the last middleware registered
app.use(Beacon.expressErrorHandler())
```

The handler captures the error with Beacon and then calls `next(err)` to forward it to any subsequent Express error handlers.

## Unhandled Errors

`Beacon.init()` automatically attaches listeners for `uncaughtException` and `unhandledRejection` to capture errors before the process terminates. No additional configuration required.

## TypeScript

Types are bundled — no `@types/` package needed.

```ts
import Beacon from '@beaconhq/node'
// or
import { Beacon, BeaconOptions, BeaconEvent } from '@beaconhq/node'

Beacon.init({ dsn: process.env.BEACON_DSN! })
```

## License

MIT
