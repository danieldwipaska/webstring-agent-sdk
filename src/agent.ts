import os from 'node:os';
import { createSystemMetricsCollector } from './system-metrics.js';
import type {
  AgentEventInput,
  AgentLogger,
  AppHealthStatus,
  AppSnapshot,
  HeartbeatSnapshot,
  PostResult,
  StopOptions,
  WebstringAgent,
  WebstringAgentOptions,
} from './types.js';

const DOWN_APP_STATES = new Set([
  'disconnected',
  'error',
  'failed',
  'crashed',
  'offline',
  'expired',
  'logged_out',
  'stopped',
  'qr_ready',
  'pairing_code',
  'unhealthy',
  'timeout',
  'degraded',
  'warning',
]);

function sanitizeNodeId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 64);
}

export function createWebstringAgent(
  options: WebstringAgentOptions,
): WebstringAgent {
  const logger: AgentLogger = options.logger || {
    log: (msg) => console.log(msg),
    warn: (msg) => console.warn(msg),
  };

  const collectSystem = createSystemMetricsCollector();
  const requestTimeoutMs = Math.max(1000, options.requestTimeoutMs ?? 8000);

  let currentHealthStatus: AppHealthStatus = options.initialHealthStatus ?? 'online';
  let currentLastError = '';
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatInFlight: Promise<PostResult> | null = null;
  let heartbeatRequested = false;
  let stoppingOverride: { status: AppHealthStatus; reason: string } | null = null;

  function resolveConfig() {
    const baseUrl = (options.url ?? process.env.WEBSTRING_URL ?? '')
      .trim()
      .replace(/\/+$/, '');
    const agentKey = (options.agentKey ?? process.env.WEBSTRING_AGENT_KEY ?? '').trim();

    const rawNodeId =
      options.nodeId ??
      process.env.WEBSTRING_NODE_ID ??
      process.env.NODE_ID ??
      `${options.appName}-${os.hostname()}`;
    const nodeId = sanitizeNodeId(rawNodeId) || sanitizeNodeId(options.appName) || 'node';

    const rawName =
      options.nodeName ??
      process.env.WEBSTRING_NODE_NAME ??
      process.env.NODE_NAME ??
      `${options.appName} (${os.hostname()})`;
    const name = rawName.trim().slice(0, 80) || nodeId;

    const rawInterval =
      options.intervalMs ??
      parseInt(
        process.env.WEBSTRING_HEARTBEAT_INTERVAL_MS ||
          process.env.HEARTBEAT_INTERVAL_MS ||
          '20000',
        10,
      );
    const intervalMs = Math.max(
      5000,
      Number.isFinite(rawInterval) ? rawInterval : 20000,
    );

    return { baseUrl, agentKey, nodeId, name, intervalMs };
  }

  function isEnabled(): boolean {
    const { baseUrl, agentKey } = resolveConfig();
    return Boolean(baseUrl && agentKey);
  }

  async function post(path: 'heartbeat' | 'event', payload: unknown): Promise<PostResult> {
    const { baseUrl, agentKey } = resolveConfig();
    if (!baseUrl || !agentKey) {
      return { ok: false, skipped: true };
    }

    try {
      const response = await fetch(`${baseUrl}/api/agents/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-agent-key': agentKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        logger.warn(
          `[Webstring] ${path} failed: HTTP ${response.status} ${body.slice(0, 200)}`,
        );
        return { ok: false, status: response.status };
      }

      return { ok: true, status: response.status };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(`[Webstring] ${path} request failed: ${message}`);
      return { ok: false, error: message };
    }
  }

  async function getSnapshot(): Promise<HeartbeatSnapshot> {
    const { nodeId, name } = resolveConfig();
    const [dynamicApp, printers] = await Promise.all([
      options.getAppStatus ? Promise.resolve(options.getAppStatus()) : Promise.resolve({}),
      options.getPrinters ? Promise.resolve(options.getPrinters()) : Promise.resolve([]),
    ]);

    const app: AppSnapshot = {
      name: options.appName,
      version: options.appVersion ?? '1.0.0',
      uptimeSeconds: Math.floor(process.uptime()),
      healthStatus: currentHealthStatus,
      lastError: currentLastError,
      ...dynamicApp,
    };

    if (stoppingOverride) {
      app.healthStatus = stoppingOverride.status;
      app.lastError = app.lastError || stoppingOverride.reason;
    }

    const normalizedHealth = String(app.healthStatus || 'unknown').toLowerCase();
    const anyPrinterDown = printers.some((p) => !p.connected);
    const isDegraded = anyPrinterDown || DOWN_APP_STATES.has(normalizedHealth);

    return {
      nodeId,
      name,
      status: isDegraded ? 'degraded' : 'online',
      system: collectSystem(),
      app,
      printers,
    };
  }

  async function sendHeartbeat(): Promise<PostResult> {
    if (!isEnabled()) {
      return { ok: false, skipped: true };
    }

    if (heartbeatInFlight) {
      heartbeatRequested = true;
      return heartbeatInFlight;
    }

    const run = (async () => {
      try {
        const snapshot = await getSnapshot();
        return await post('heartbeat', snapshot);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`[Webstring] Snapshot error: ${message}`);
        return { ok: false, error: message };
      } finally {
        heartbeatInFlight = null;
        if (heartbeatRequested) {
          heartbeatRequested = false;
          void sendHeartbeat();
        }
      }
    })();

    heartbeatInFlight = run;
    return run;
  }

  function start(): void {
    stoppingOverride = null;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }

    const { baseUrl, agentKey, nodeId, intervalMs } = resolveConfig();
    if (!baseUrl || !agentKey) {
      logger.log(
        '[Webstring] Heartbeat disabled (WEBSTRING_URL or WEBSTRING_AGENT_KEY not set).',
      );
      return;
    }

    const delay = Math.max(0, options.initialDelayMs ?? 0);
    if (delay === 0) {
      void sendHeartbeat();
    } else {
      initialTimer = setTimeout(() => {
        initialTimer = null;
        void sendHeartbeat();
      }, delay);
      initialTimer.unref?.();
    }

    heartbeatTimer = setInterval(() => {
      void sendHeartbeat();
    }, intervalMs);
    heartbeatTimer.unref?.();

    logger.log(
      `[Webstring] Heartbeat active -> ${baseUrl} every ${intervalMs}ms (nodeId: ${nodeId})`,
    );
  }

  async function stop(stopOpts: StopOptions = {}): Promise<void> {
    const {
      flush = true,
      timeoutMs = 1500,
      status = 'stopped',
      reason = 'Service shutting down',
    } = stopOpts;

    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    if (!flush || !isEnabled()) return;

    stoppingOverride = {
      status: String(status || 'stopped').trim().toLowerCase() as AppHealthStatus,
      reason: String(reason || '').slice(0, 500),
    };

    try {
      const flushShutdown = async () => {
        const snapshot = await getSnapshot();
        return post('heartbeat', snapshot);
      };
      await Promise.race([
        flushShutdown(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    } catch {
      // Never block graceful shutdown
    } finally {
      stoppingOverride = null;
    }
  }

  function setHealthStatus(status: AppHealthStatus, lastError = ''): void {
    const normalized = String(status || 'unknown').trim().toLowerCase() as AppHealthStatus;
    const trimmedError = String(lastError || '').slice(0, 500);

    if (currentHealthStatus === normalized && currentLastError === trimmedError) {
      return;
    }

    currentHealthStatus = normalized;
    currentLastError = trimmedError;
    if (isEnabled()) {
      void sendHeartbeat();
    }
  }

  async function reportEvent(event: AgentEventInput): Promise<PostResult> {
    const { nodeId, name } = resolveConfig();
    return post('event', {
      nodeId,
      name,
      type: String(event.type || 'SYSTEM_ERROR').trim().slice(0, 48),
      severity: event.severity ?? 'high',
      title: String(event.title || `Event on ${name}`).trim().slice(0, 200),
      description: String(event.description || '').trim().slice(0, 1000),
      details: event.details ?? {},
    });
  }

  return {
    isEnabled,
    start,
    stop,
    sendHeartbeat,
    setHealthStatus,
    reportEvent,
    getSnapshot,
  };
}
