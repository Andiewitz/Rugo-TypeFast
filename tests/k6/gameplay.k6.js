import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend, Counter } from 'k6/metrics'

const users = new SharedArray('isolated sessions', () => JSON.parse(open(__ENV.FIXTURES)))
const base = 'http://127.0.0.1:15800/v1'
const warmup = Number(__ENV.WARMUP || 30)
const duration = Number(__ENV.SECONDS_RUN || 180)
const standing = __ENV.LEAGUE_VIEW === 'standing'
const delay = new Trend('gameplay_ms', true)
const errors = new Rate('gameplay_errors')
const requests = new Counter('gameplay_requests')
const correct = new Rate('gameplay_correct')
export const options = {
  scenarios: { lessons: {
    executor: 'constant-vus', vus: users.length, duration: (warmup + duration) + 's', gracefulStop: '0s',
  } },
  noCookiesReset: true,
  summaryTrendStats: ['avg', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    gameplay_ms: ['p(95)<500', 'p(99)<1000'], gameplay_errors: ['rate<0.01'],
    gameplay_correct: ['rate>0.99'],
  },
}
export function setup() { return Date.now() }
let token
function request(start, path, valid, payload) {
  const headers = { 'X-Lab-User': String(__VU), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  const response = http.request(payload ? 'POST' : 'GET', base + path,
    payload ? JSON.stringify(payload) : null, { headers, timeout: '5s', redirects: 0 })
  let ok = false
  if (response.status === 200) {
    try { ok = !!valid(response.json()) } catch { /* bad response counts as a failed check */ }
  }
  check(response, { [path]: () => ok })
  const elapsed = (Date.now() - start) / 1000
  if (elapsed >= warmup && elapsed < warmup + duration) {
    const tags = { route: path }
    requests.add(1, tags)
    delay.add(response.timings.duration, tags)
    errors.add(response.status !== 200, tags)
    correct.add(ok, tags)
  }
}
export default function (start) {
  if (__ITER === 0) {
    const session = users[__VU - 1]
    token = session.Access
    http.cookieJar().set(base + '/auth/refresh', 'rugo_refresh', session.Refresh, {path: '/v1/auth'})
    sleep(Math.random() * Math.min(warmup, 30))
  }
  if (__ITER % 10 === 0) request(start, '/auth/refresh', body => {
    if (body.access_token) token = body.access_token
    return body.access_token
  }, {})
  request(start, '/courses/typing-v4/lessons/c1l1', b => b.rounds.length === 10)
  sleep(22 + Math.random() * 8)
  request(start, '/progress/completions', b => b.xp_awarded === (__ITER === 0 ? 20 : 0), {
    level_key: 'c1l1', stars: 2, seconds: 26, wpm: 35, completion_id: crypto.randomUUID(),
  })
  request(start, '/progress', b => b.today.lessons === __ITER + 1 && b.today.xp === 20)
  request(start, standing ? '/leagues/daily?view=standing' : '/leagues/daily', b =>
    b.me.handle === 'lab' + __VU && b.me.lessons === __ITER + 1 && b.me.rank > 0 &&
    (!standing || b.entries.length === 0))
  if (__ITER % 3 === 0) request(start, '/profile', b => b.handle === 'lab' + __VU && !b.stats.unavailable && b.stats.lessons === __ITER + 1)
  sleep(4)
}
export function handleSummary({metrics: m}) {
  return {stdout: JSON.stringify({ learners: users.length, seconds: duration, leagueView: standing ? 'standing' : 'board',
    requests: m.gameplay_requests.values.count, ms: m.gameplay_ms.values,
    errors: m.gameplay_errors.values.rate, correct: m.gameplay_correct.values.rate }) + '\n'}
}
