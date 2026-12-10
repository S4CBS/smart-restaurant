export {};

const baseUrl = (process.env.TEST_URL || 'http://127.0.0.1:4180').replace(/\/$/, '');
const users = Number(process.env.LOAD_USERS || 100);
const rounds = Number(process.env.LOAD_ROUNDS || 5);

const start = new Date(Date.now() + 36 * 60 * 60_000).toISOString();
const end = new Date(Date.now() + 38 * 60 * 60_000).toISOString();
const endpoints = [
  `${baseUrl}/api/v1/layout/floors`,
  `${baseUrl}/api/v1/booking/availability?startTime=${encodeURIComponent(start)}&endTime=${encodeURIComponent(end)}&guests=2`,
];

const latencies: number[] = [];
let status5xx = 0;
let statusNonOk = 0;
let networkErrors = 0;

async function runUser(userIndex: number) {
  for (let r = 0; r < rounds; r++) {
    const url = endpoints[(userIndex + r) % endpoints.length];
    const t0 = performance.now();
    try {
      const res = await fetch(url);
      await res.arrayBuffer();
      latencies.push(performance.now() - t0);
      if (res.status >= 500) status5xx++;
      if (!res.ok) statusNonOk++;
    } catch {
      networkErrors++;
    }
  }
}

const wallStart = performance.now();
await Promise.all(Array.from({ length: users }, (_, i) => runUser(i)));
const wallMs = performance.now() - wallStart;

latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))] ?? 0;
const total = users * rounds;

console.log(JSON.stringify({
  baseUrl,
  concurrentUsers: users,
  roundsPerUser: rounds,
  totalRequests: total,
  completedRequests: latencies.length,
  networkErrors,
  status5xx,
  statusNonOk,
  errorRate5xxPct: Number(((status5xx / total) * 100).toFixed(3)),
  wallTimeMs: Number(wallMs.toFixed(1)),
  p50Ms: Number(pct(0.50).toFixed(2)),
  p95Ms: Number(pct(0.95).toFixed(2)),
  p99Ms: Number(pct(0.99).toFixed(2)),
  maxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(2)),
}, null, 2));

if (networkErrors > 0 || statusNonOk > 0 || status5xx / total >= 0.001 || pct(0.95) > 1500) {
  process.exitCode = 1;
}
