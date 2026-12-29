import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createWebstringAgent } from '../dist/esm/index.js';

function startMockServer() {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({
        url: req.url,
        method: req.method,
        agentKey: req.headers['x-agent-key'],
        body: JSON.parse(body || '{}'),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        received,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

describe('webstring-agent-sdk', () => {
  it('sends heartbeat and event with X-Agent-Key matching Webstring server contract', async () => {
    const mock = await startMockServer();
    try {
      const agent = createWebstringAgent({
        url: mock.url,
        agentKey: 'test-secret-key',
        nodeId: 'wa-gateway-test',
        nodeName: 'WA Gateway Test',
        appName: 'wa-gateway',
        appVersion: '1.0.0',
        initialHealthStatus: 'connected',
        logger: { log: () => {}, warn: () => {} },
      });

      assert.equal(agent.isEnabled(), true);

      const hbRes = await agent.sendHeartbeat();
      assert.equal(hbRes.ok, true);

      const evRes = await agent.reportEvent({
        type: 'SESSION_DISCONNECTED',
        severity: 'high',
        title: 'WhatsApp Session Disconnected',
        description: 'Session wa-primary dropped',
        details: { sessionId: 'wa-primary' },
      });
      assert.equal(evRes.ok, true);

      assert.equal(mock.received.length, 2);
      assert.equal(mock.received[0].url, '/api/agents/heartbeat');
      assert.equal(mock.received[0].agentKey, 'test-secret-key');
      assert.equal(mock.received[0].body.nodeId, 'wa-gateway-test');
      assert.equal(mock.received[0].body.app.healthStatus, 'connected');
      assert.equal(typeof mock.received[0].body.system.memoryTotalMb, 'number');

      assert.equal(mock.received[1].url, '/api/agents/event');
      assert.equal(mock.received[1].body.type, 'SESSION_DISCONNECTED');
      assert.equal(mock.received[1].body.details.sessionId, 'wa-primary');
    } finally {
      await mock.close();
    }
  });

  it('flushes stopped status on stop() even when getAppStatus returns online', async () => {
    const mock = await startMockServer();
    try {
      const agent = createWebstringAgent({
        url: mock.url,
        agentKey: 'test-secret-key',
        nodeId: 'stop-test',
        appName: 'wa-gateway',
        getAppStatus: () => ({ healthStatus: 'online', lastError: '' }),
        logger: { log: () => {}, warn: () => {} },
      });

      await agent.stop({ flush: true, reason: 'Restarting service' });
      assert.equal(mock.received.length, 1);
      assert.equal(mock.received[0].body.status, 'degraded');
      assert.equal(mock.received[0].body.app.healthStatus, 'stopped');
      assert.equal(mock.received[0].body.app.lastError, 'Restarting service');
    } finally {
      await mock.close();
    }
  });

  it('skips cleanly when url or agentKey is missing', async () => {
    const agent = createWebstringAgent({
      url: '',
      agentKey: '',
      appName: 'disabled-app',
      logger: { log: () => {}, warn: () => {} },
    });

    assert.equal(agent.isEnabled(), false);
    const res = await agent.sendHeartbeat();
    assert.equal(res.skipped, true);
  });
});
