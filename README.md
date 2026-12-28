# webstring-agent-sdk

Zero-dependency Node.js / TypeScript SDK (dual CommonJS + ESM) for integrating any Node.js service (`wa_gateway`, `whatsapp_gpib_imm`, `bahari_receipt_printing`, etc.) with **Webstring**.

Matches Webstring's exact server contract:
- `POST /api/agents/heartbeat` (`X-Agent-Key` header)
- `POST /api/agents/event` (`X-Agent-Key` header)

## Installation

### From GitHub (after pushing this repo)
```bash
npm install git+https://github.com/<your-username>/webstring-agent-sdk.git
```

### Local development (sibling repo)
```bash
npm install file:../webstring-agent-sdk
```

## Standard Environment Variables

| Variable | Fallback | Default | Description |
|---|---|---|---|
| `WEBSTRING_URL` | — | *(disabled)* | Base URL of your Webstring server |
| `WEBSTRING_AGENT_KEY` | — | *(disabled)* | Matches Webstring `AGENT_API_KEY` |
| `WEBSTRING_NODE_ID` | `NODE_ID` | `<appName>-<hostname>` | Unique node ID |
| `WEBSTRING_NODE_NAME` | `NODE_NAME` | `<appName> (<hostname>)` | Display name in Webstring |
| `WEBSTRING_HEARTBEAT_INTERVAL_MS` | `HEARTBEAT_INTERVAL_MS` | `20000` | Heartbeat interval in ms (min `5000`) |

If `WEBSTRING_URL` or `WEBSTRING_AGENT_KEY` is empty, the SDK is a silent no-op.

---

## Usage Examples

### 1. `whatsapp_gpib_imm` (CommonJS)
```js
const { createWebstringAgent } = require('webstring-agent-sdk');
const pkg = require('./package.json');

const webstring = createWebstringAgent({
  appName: 'whatsapp-gpib-imm',
  appVersion: pkg.version,
  initialHealthStatus: 'stopped',
});

webstring.start();

// On WhatsApp connection state change:
webstring.setHealthStatus('connected');
// or on disconnect:
webstring.setHealthStatus('disconnected', 'Connection lost');

// On graceful shutdown:
await webstring.stop({ flush: true, timeoutMs: 1000 });
```

### 2. `bahari_receipt_printing` (CommonJS + Printer Checks + Events)
```js
const { createWebstringAgent, checkPrinters } = require('webstring-agent-sdk');

const stats = { totalPrints: 0, failedPrints: 0, lastPrintAt: null, lastPrintError: '' };

const webstring = createWebstringAgent({
  appName: 'bahari_receipt_printing',
  appVersion: '0.1.0',
  initialDelayMs: 1500,
  getAppStatus: () => ({ ...stats, healthStatus: 'online' }),
  getPrinters: () =>
    checkPrinters([
      { slot: 'first_printer', label: 'First Printer', path: process.env.FIRST_PRINTER || '' },
      { slot: 'second_printer', label: 'Second Printer', path: process.env.SECOND_PRINTER || '' },
      { slot: 'main_printer', label: 'Main Printer', path: process.env.MAIN_PRINTER || '' },
    ]),
});

webstring.start();

// Expose on GET /health:
app.get('/health', async (_req, res) => res.json(await webstring.getSnapshot()));

// Report print failure immediately:
await webstring.reportEvent({
  type: 'PRINT_FAILED',
  severity: 'high',
  title: 'Print Failed',
  description: errorMessage,
  details: { printer, devicePath, error: errorMessage },
});
```

### 3. `wa_gateway` (NestJS / TypeScript)
See `apps/api/src/modules/webstring/webstring.service.ts` in `wa_gateway`.
