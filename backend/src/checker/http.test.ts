import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResolvedHttpMonitor } from '../config/monitors';
import { runHttpCheck } from './http';

let server: http.Server;
let baseUrl = '';
let receivedUserAgent = '';

function makeMonitor(overrides: Partial<ResolvedHttpMonitor>): ResolvedHttpMonitor {
  return {
    id: 'test-http',
    name: 'Test HTTP',
    group: 'Test',
    kind: 'http',
    url: `${baseUrl}/ok`,
    method: 'GET',
    intervalSeconds: 60,
    timeoutMs: 2000,
    public: true,
    enabled: true,
    paused: false,
    failureThreshold: 3,
    recoveryThreshold: 2,
    degradedThreshold: 2,
    ...overrides,
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    receivedUserAgent = req.headers['user-agent'] ?? '';
    switch (req.url) {
      case '/ok':
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok\n');
        break;
      case '/unauth':
        res.writeHead(401, { 'content-type': 'text/plain' });
        res.end('Unauthorized');
        break;
      case '/fail':
        res.writeHead(503, { 'content-type': 'text/plain' });
        res.end('Unavailable');
        break;
      case '/slow':
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200);
            res.end('finally');
          }
        }, 1000);
        break;
      case '/json-ok':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'charon' }));
        break;
      case '/json-degraded':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'degraded' }));
        break;
      case '/json-down':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'down' }));
        break;
      case '/json-invalid':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{not valid json');
        break;
      case '/redirect-same':
        res.writeHead(302, { location: '/ok' });
        res.end();
        break;
      case '/redirect-cross':
        res.writeHead(302, { location: 'https://evil.example.com/landing' });
        res.end();
        break;
      default:
        res.writeHead(404);
        res.end('Not Found');
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('runHttpCheck', () => {
  const opts = { publicUrl: 'https://status.yudistira.dev' };

  it('succeeds on 2xx and sends the Atlas User-Agent', async () => {
    const res = await runHttpCheck(makeMonitor({ url: `${baseUrl}/ok` }), opts);
    expect(res.state).toBe('up');
    expect(res.statusCode).toBe(200);
    expect(res.error).toBeNull();
    expect(receivedUserAgent).toBe('Atlas/1.0 (+https://status.yudistira.dev)');
  });

  it('accepts custom expectedStatus lists such as [200, 401]', async () => {
    const res = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/unauth`, expectedStatus: [200, 401] }),
      opts,
    );
    expect(res.state).toBe('up');
    expect(res.statusCode).toBe(401);
  });

  it('fails on unexpected status codes', async () => {
    const res = await runHttpCheck(makeMonitor({ url: `${baseUrl}/fail` }), opts);
    expect(res.state).toBe('down');
    expect(res.statusCode).toBe(503);
    expect(res.error).toBe('Unexpected HTTP 503');
  });

  it('times out using AbortController', async () => {
    const res = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/slow`, timeoutMs: 120 }),
      opts,
    );
    expect(res.state).toBe('down');
    expect(res.statusCode).toBeNull();
    expect(res.error).toBe('Request timed out');
  });

  it('handles connection refused cleanly without leaking internal address', async () => {
    // Bind and immediately close a port to get a guaranteed refused port
    const temp = http.createServer();
    await new Promise<void>((r) => temp.listen(0, '127.0.0.1', () => r()));
    const closedPort = (temp.address() as AddressInfo).port;
    await new Promise<void>((r) => temp.close(() => r()));

    const res = await runHttpCheck(
      makeMonitor({ url: `http://127.0.0.1:${closedPort}/health` }),
      opts,
    );
    expect(res.state).toBe('down');
    expect(res.statusCode).toBeNull();
    expect(res.error).not.toContain(String(closedPort));
  });

  it('checks bodyContains match and miss', async () => {
    const ok = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/ok`, bodyContains: 'ok' }),
      opts,
    );
    expect(ok.state).toBe('up');

    const miss = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/ok`, bodyContains: 'missing-keyword' }),
      opts,
    );
    expect(miss.state).toBe('down');
    expect(miss.error).toBe('Response missing expected text');
  });

  it('evaluates jsonStatusField for ok, degraded, other, and invalid JSON', async () => {
    const ok = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/json-ok`, jsonStatusField: 'status' }),
      opts,
    );
    expect(ok.state).toBe('up');

    const degraded = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/json-degraded`, jsonStatusField: 'status' }),
      opts,
    );
    expect(degraded.state).toBe('degraded');
    expect(degraded.error).toBe('Service reported degraded');

    const down = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/json-down`, jsonStatusField: 'status' }),
      opts,
    );
    expect(down.state).toBe('down');

    const invalid = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/json-invalid`, jsonStatusField: 'status' }),
      opts,
    );
    expect(invalid.state).toBe('down');
    expect(invalid.error).toBe('Invalid JSON response');
  });

  it('allows same-host redirects and refuses cross-host redirects', async () => {
    const same = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/redirect-same`, bodyContains: 'ok' }),
      opts,
    );
    expect(same.state).toBe('up');

    const cross = await runHttpCheck(
      makeMonitor({ url: `${baseUrl}/redirect-cross` }),
      opts,
    );
    expect(cross.state).toBe('down');
    expect(cross.error).toBe('Cross-host redirect blocked');
  });
});
