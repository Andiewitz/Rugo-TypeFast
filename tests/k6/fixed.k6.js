// Only the loopback lab supplies these synthetic identities. One iteration
// represents one arrival at the API after the learner has finished typing.
import http from 'k6/http'
import exec from 'k6/execution'
import { SharedArray } from 'k6/data'
import { Counter, Rate, Trend } from 'k6/metrics'

const people = new SharedArray('lab sessions', () => JSON.parse(open(__ENV.FIXTURES)))
const rate = Number(__ENV.CYCLES_PER_SECOND)
const workers = Number(__ENV.FIXED_WORKERS || Math.min(384, Math.max(32, 3 * rate)))
const warmup = Number(__ENV.WARMUP)
const duration = Number(__ENV.SECONDS_RUN)
if (!Number.isInteger(rate) || rate < 1 || rate > 1000 || people.length !== 30 * rate ||
    !Number.isInteger(workers) || workers < 32 || workers > 384 ||
    !Number.isInteger(warmup) || warmup < 0 || !Number.isInteger(duration) ||
    duration < 3 || duration + warmup > 1800) {
  throw Error('Use the fixed-arrival lab with 30 accounts per cycle/second')
}
const offered = (warmup + duration) * rate
const routes = ['lesson', 'save', 'progress', 'standing', 'profile']
const starts = new Counter('cycle_starts')
const done = new Counter('cycle_finishes')
const valid = new Rate('checks_valid')
const errors = new Rate('request_errors')
const delays = new Trend('request_ms', true)
const cycle = new Trend('cycle_ms', true)
const timings = Object.fromEntries(routes.map(r => [r, new Trend(r + '_ms', true)]))
const bad = Object.fromEntries(routes.map(r => [r, new Rate(r + '_bad')]))
const latency = ['p(95)<500', 'p(99)<1000']
const thresholds = {
  request_ms: latency, request_errors: ['rate<0.01'], checks_valid: ['rate>0.99'],
  dropped_iterations: ['count==0'],
  cycle_starts: ['count==' + offered], cycle_finishes: ['count==' + offered],
}
for (const name of routes) {
  thresholds[name + '_ms'] = latency
  thresholds[name + '_bad'] = ['rate<0.01']
}
export const options = {
  scenarios: { gameplay: {
    executor: 'constant-arrival-rate', rate, timeUnit: '1s',
    duration: (warmup + duration) + 's', gracefulStop: '30s',
    preAllocatedVUs: workers,
  } },
  summaryTrendStats: ['avg', 'p(95)', 'p(99)', 'max'],
  thresholds,
}

export default function () {
  const n = exec.scenario.iterationInTest
  // A scheduler can emit a tick on the end boundary. Never send that
  // extra clear. Missed ticks remain failures in the run summary.
  if (n >= offered) return
  starts.add(1)
  const id = n % people.length + 1
  const lap = Math.floor(n / people.length)
  const measured = n >= rate * warmup
  const headers = {
    'X-Lab-User': String(id), Authorization: 'Bearer ' + people[id - 1].Access,
    'Content-Type': 'application/json',
  }
  function request(name, path, check, body) {
    const reply = http.request(body ? 'POST' : 'GET', 'http://127.0.0.1:15800/v1/' + path,
      body ? JSON.stringify(body) : null, { headers, timeout: '5s', redirects: 0 })
    if (!measured) return
    let ok = false
    if (reply.status === 200) {
      try { ok = Boolean(check(reply.json())) } catch { /* count malformed data */ }
    }
    errors.add(reply.status !== 200)
    valid.add(ok)
    delays.add(reply.timings.duration)
    timings[name].add(reply.timings.duration)
    bad[name].add(!ok)
  }

  const start = Date.now()
  request('lesson', 'courses/typing-v4/lessons/c1l1', b => b.rounds.length === 10)
  request('save', 'progress/completions', b => b.xp_awarded === (lap === 0 ? 20 : 0), {
    level_key: 'c1l1', stars: 2, seconds: 26, wpm: 35,
    completion_id: '00000000-0000-4000-8000-' + String(n + 1).padStart(12, '0'),
  })
  request('progress', 'progress', b => b.today.lessons === lap + 1 && b.today.xp === 20)
  request('standing', 'leagues/daily?view=standing', b =>
    b.me.handle === 'lab' + id && b.me.lessons === lap + 1 && b.me.rank > 0 && b.entries.length === 0)
  if (n % 3 === lap % 3) {
    request('profile', 'profile', b => b.handle === 'lab' + id && !b.stats.unavailable && b.stats.lessons === lap + 1)
  }
  if (measured) cycle.add(Date.now() - start)
  done.add(1)
}

export function handleSummary({ metrics: m }) {
  const values = name => m[name] ? m[name].values : {}
  const byRoute = Object.fromEntries(routes.map(name => [name, {
    ...values(name + '_ms'), invalid: values(name + '_bad').rate,
  }]))
  return {stdout: JSON.stringify({
    rate, workers, duration, warmup, offered, accounts: people.length,
    started: values('cycle_starts').count || 0, finished: values('cycle_finishes').count || 0,
    dropped: values('dropped_iterations').count || 0,
    errors: values('request_errors').rate, valid: values('checks_valid').rate,
    ms: values('request_ms'), cycle: values('cycle_ms'), byRoute,
  }) + '\n'}
}
