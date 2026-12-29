export type AppHealthStatus =
  | 'connected'
  | 'online'
  | 'healthy'
  | 'ready'
  | 'degraded'
  | 'disconnected'
  | 'error'
  | 'stopped'
  | 'expired'
  | 'logged_out'
  | 'qr_ready'
  | 'unknown'
  | (string & {});

export type EventSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface SystemMetrics {
  cpuLoad: number;
  cpuTempC: number | null;
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryPercentage: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskPercentage: number;
  uptimeSeconds: number;
  hostname: string;
  platform: string;
  arch: string;
}

export interface PrinterConfig {
  slot: string;
  label?: string;
  path: string;
}

export interface PrinterStatus {
  slot: string;
  label: string;
  path: string;
  connected: boolean;
  writable: boolean;
  error: string;
}

export interface AppSnapshot {
  name: string;
  version: string;
  uptimeSeconds: number;
  healthStatus: AppHealthStatus;
  lastError: string;
  metrics?: Record<string, string | number | boolean>;
  totalPrints?: number;
  failedPrints?: number;
  lastPrintAt?: string | null;
  lastPrintError?: string;
}

export interface HeartbeatSnapshot {
  nodeId: string;
  name: string;
  status: 'online' | 'degraded';
  system: SystemMetrics;
  app: AppSnapshot;
  printers: PrinterStatus[];
}

export interface AgentEventInput {
  type: string;
  severity?: EventSeverity;
  title: string;
  description: string;
  details?: Record<string, unknown>;
}

export interface AgentLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
}

export interface WebstringAgentOptions {
  /** Base URL of the Webstring server. Defaults to process.env.WEBSTRING_URL */
  url?: string;
  /** Shared secret matching Webstring AGENT_API_KEY. Defaults to process.env.WEBSTRING_AGENT_KEY */
  agentKey?: string;
  /** Unique node identifier. Defaults to WEBSTRING_NODE_ID || NODE_ID || "<appName>-<hostname>" */
  nodeId?: string;
  /** Human-readable node label. Defaults to WEBSTRING_NODE_NAME || NODE_NAME || "<appName> (<hostname>)" */
  nodeName?: string;
  /** Application name reported in app.name */
  appName: string;
  /** Application version reported in app.version */
  appVersion?: string;
  /** Initial application health status (default: 'online') */
  initialHealthStatus?: AppHealthStatus;
  /** Heartbeat interval in ms (min 5000). Defaults to WEBSTRING_HEARTBEAT_INTERVAL_MS || HEARTBEAT_INTERVAL_MS || 20000 */
  intervalMs?: number;
  /** Delay before first heartbeat after start() in ms (default: 0) */
  initialDelayMs?: number;
  /** HTTP request timeout in ms (default: 8000) */
  requestTimeoutMs?: number;
  /** Optional dynamic callback to supply live app health / counters on every heartbeat */
  getAppStatus?: () => Promise<Partial<AppSnapshot>> | Partial<AppSnapshot>;
  /** Optional dynamic callback to supply peripheral/printer status on every heartbeat */
  getPrinters?: () => Promise<PrinterStatus[]> | PrinterStatus[];
  /** Custom logger (defaults to console) */
  logger?: AgentLogger;
}

export interface PostResult {
  ok: boolean;
  skipped?: boolean;
  status?: number;
  error?: string;
}

export interface StopOptions {
  flush?: boolean;
  timeoutMs?: number;
  /** Health status to report in the final shutdown heartbeat (default: 'stopped') */
  status?: AppHealthStatus;
  /** Optional shutdown reason / lastError fallback when stopping */
  reason?: string;
}

export interface WebstringAgent {
  isEnabled(): boolean;
  start(): void;
  stop(options?: StopOptions): Promise<void>;
  sendHeartbeat(): Promise<PostResult>;
  setHealthStatus(status: AppHealthStatus, lastError?: string): void;
  reportEvent(event: AgentEventInput): Promise<PostResult>;
  getSnapshot(): Promise<HeartbeatSnapshot>;
}
