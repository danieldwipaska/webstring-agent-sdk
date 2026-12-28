import os from 'node:os';
import fs from 'node:fs';
import type { SystemMetrics } from './types.js';

interface CpuSample {
  idle: number;
  total: number;
}

function takeCpuSample(): CpuSample {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function readCpuTemperatureC(): number | null {
  const thermalPaths = [
    '/sys/class/thermal/thermal_zone0/temp',
    '/sys/class/thermal/thermal_zone1/temp',
  ];

  for (const filePath of thermalPaths) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8').trim();
      const val = Number(raw);
      if (Number.isFinite(val) && val > 0) {
        return Math.round((val > 1000 ? val / 1000 : val) * 10) / 10;
      }
    } catch {
      // Sensor absent (e.g. macOS, container, or VM without thermal_zone)
    }
  }
  return null;
}

function getMemoryStats() {
  const totalBytes = os.totalmem();

  // On Linux, /proc/meminfo MemAvailable reflects reclaimable page cache accurately
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const matchTotal = meminfo.match(/^MemTotal:\s+(\d+)\s+kB/m);
    const matchAvail = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (matchTotal && matchAvail) {
      const totalKb = Number(matchTotal[1]);
      const availKb = Number(matchAvail[1]);
      if (Number.isFinite(totalKb) && Number.isFinite(availKb) && totalKb > 0) {
        const usedKb = Math.max(0, totalKb - availKb);
        return {
          memoryTotalMb: Math.round(totalKb / 1024),
          memoryUsedMb: Math.round(usedKb / 1024),
          memoryPercentage: Math.round((usedKb / totalKb) * 1000) / 10,
        };
      }
    }
  } catch {
    // Fallback to os.totalmem / os.freemem
  }

  const usedBytes = Math.max(0, totalBytes - os.freemem());
  const memoryTotalMb = Math.round(totalBytes / (1024 * 1024));
  const memoryUsedMb = Math.round(usedBytes / (1024 * 1024));
  return {
    memoryTotalMb,
    memoryUsedMb,
    memoryPercentage:
      totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
  };
}

function getDiskStats() {
  if (typeof fs.statfsSync !== 'function') {
    return { diskUsedGb: 0, diskTotalGb: 0, diskPercentage: 0 };
  }

  try {
    const stat = fs.statfsSync('/');
    const blockSize = stat.bsize || 4096;
    const totalBytes = stat.blocks * blockSize;
    const freeBytes = stat.bavail * blockSize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const gb = 1024 ** 3;
    return {
      diskUsedGb: Math.round((usedBytes / gb) * 10) / 10,
      diskTotalGb: Math.round((totalBytes / gb) * 10) / 10,
      diskPercentage:
        totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
    };
  } catch {
    return { diskUsedGb: 0, diskTotalGb: 0, diskPercentage: 0 };
  }
}

export function createSystemMetricsCollector(): () => SystemMetrics {
  let prevSample: CpuSample | null = takeCpuSample();

  return () => {
    const current = takeCpuSample();
    let cpuLoad = 0;
    if (prevSample) {
      const totalDelta = current.total - prevSample.total;
      const idleDelta = current.idle - prevSample.idle;
      if (totalDelta > 0) {
        cpuLoad = Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10;
      }
    }
    prevSample = current;

    const mem = getMemoryStats();
    const disk = getDiskStats();

    return {
      cpuLoad: Math.max(0, Math.min(100, cpuLoad)),
      cpuTempC: readCpuTemperatureC(),
      ...mem,
      ...disk,
      uptimeSeconds: Math.floor(os.uptime()),
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
    };
  };
}

const defaultCollector = createSystemMetricsCollector();

export function collectSystemMetrics(): SystemMetrics {
  return defaultCollector();
}
