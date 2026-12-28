import fs from 'node:fs';
import net from 'node:net';
import type { PrinterConfig, PrinterStatus } from './types.js';

function parseTcpTarget(devicePath: string): { host: string; port: number } | null {
  if (devicePath.startsWith('tcp://')) {
    try {
      const parsed = new URL(devicePath);
      const port = parseInt(parsed.port || '9100', 10);
      if (parsed.hostname && Number.isFinite(port)) {
        return { host: parsed.hostname, port };
      }
    } catch {
      return null;
    }
  }

  const match = devicePath.match(/^([a-zA-Z0-9.-]+):(\d{1,5})$/);
  if (match) {
    return { host: match[1], port: parseInt(match[2], 10) };
  }
  return null;
}

function checkTcpPort(
  host: string,
  port: number,
  timeoutMs = 2000,
): Promise<{ connected: boolean; writable: boolean; error: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (connected: boolean, error = '') => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ connected, writable: connected, error });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true, ''));
    socket.on('timeout', () =>
      finish(false, `TCP timeout connecting to ${host}:${port}`),
    );
    socket.on('error', (err) => finish(false, err.message));
    socket.connect(port, host);
  });
}

export async function checkSinglePrinter(
  printer: PrinterConfig,
  tcpTimeoutMs = 2000,
): Promise<PrinterStatus> {
  const devicePath = (printer.path || '').trim();
  const label = (printer.label || printer.slot).trim();

  const tcpTarget = parseTcpTarget(devicePath);
  if (tcpTarget) {
    const res = await checkTcpPort(tcpTarget.host, tcpTarget.port, tcpTimeoutMs);
    return {
      slot: printer.slot,
      label,
      path: devicePath,
      connected: res.connected,
      writable: res.writable,
      error: res.error,
    };
  }

  try {
    await fs.promises.access(devicePath, fs.constants.F_OK | fs.constants.W_OK);
    return {
      slot: printer.slot,
      label,
      path: devicePath,
      connected: true,
      writable: true,
      error: '',
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const msg =
      code === 'ENOENT'
        ? 'Device path not found (printer off or unplugged)'
        : (err as Error)?.message || 'Printer unavailable';
    return {
      slot: printer.slot,
      label,
      path: devicePath,
      connected: false,
      writable: false,
      error: msg,
    };
  }
}

export async function checkPrinters(
  printers: PrinterConfig[],
  tcpTimeoutMs = 2000,
): Promise<PrinterStatus[]> {
  const configured = printers.filter((p) => Boolean(p.slot?.trim() && p.path?.trim()));
  return Promise.all(
    configured.map((p) => checkSinglePrinter(p, tcpTimeoutMs)),
  );
}
