const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { scan } = require('../../Desktop/usage');
const { providers } = require('../../Sources/TokenBarCore/Resources/model-pricing.json');

const now = new Date(2025, 0, 2, 12);
const timestamp = now.toISOString();
const yesterday = new Date(2025, 0, 1, 22).toISOString();
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'token-bar-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}
function log(home, dir, rows) {
  const folder = path.join(home, dir, 'nested');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'session.jsonl');
  fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n{');
  return file;
}

test('Claude streaming deduplication, cache accounting, daily buckets and cache invalidation', t => {
  const home = fixture(t);
  const message = output => ({ timestamp, type: 'assistant', sessionId: 'a', requestId: 'r',
    message: { id: 'm', model: 'claude-sonnet-4-5', usage: { input_tokens: 1, output_tokens: output,
      cache_read_input_tokens: 4, cache_creation: { ephemeral_5m_input_tokens: 2, ephemeral_1h_input_tokens: 1 } } } });
  const file = log(home, '.claude/projects', [message(1), message(5)]);
  const result = scan(home, 'day', false, now);
  const r = providers.anthropic.models['claude-sonnet-4-5'];
  const cost = (r.input + r.output * 5 + 4 * r.cache_read + 3 * r.cache_write) / 1e6;
  assert.deepEqual(result.total, { input: 1, output: 5, read: 4, write: 3, cost, approximate: false });
  assert.equal(result.buckets[12].cost, cost);
  log(home, '.claude/projects', [message(101)]);
  assert.equal(scan(home, 'day', false, now).total.output, 101);
  fs.unlinkSync(file);
  assert.equal(scan(home, 'day', false, now).models.length, 0);
});

test('Codex deltas include the previous day baseline, last usage wins, cache is not double billed', t => {
  const home = fixture(t);
  const count = (time, input, last) => ({ timestamp: time, type: 'event_msg', payload: { type: 'token_count',
    info: { total_token_usage: { input_tokens: input }, last_token_usage: last } } });
  log(home, '.codex/sessions', [
    { type: 'turn_context', timestamp: yesterday, payload: { model: 'gpt-4o' } },
    count(yesterday, 100), count(timestamp, 103), count(timestamp, 200,
      { input_tokens: 5, cached_input_tokens: 4, output_tokens: 3, reasoning_output_tokens: 2 })
  ]);
  const r = providers.openai.models['gpt-4o'];
  const cost = (4 * r.input + 4 * r.cache_read + r.output + 2 * (r.reasoning ?? r.output)) / 1e6;
  const { total } = scan(home, 'day', false, now);
  assert.equal(total.input, 4);
  assert.equal(total.output, 3);
  assert.equal(total.read, 4);
  assert.ok(Math.abs(total.cost - cost) < 1e-12);
});

test('pi rolling periods cross years; namespace fallback and unknown prices are marked', t => {
  const home = fixture(t);
  const msg = (time, model) => ({ type: 'message', timestamp: time, message: { role: 'assistant',
    model, provider: 'openai-custom', usage: { input: 1e6, cost: { total: 12345 } } } });
  log(home, '.pi/agent/sessions', [msg(new Date(2024, 11, 31).toISOString(), 'router/gpt-4o'), msg(timestamp, 'not-catalogued')]);
  for (const [period, length] of [['week', 7], ['month', 30], ['year', 12]]) {
    const { total, buckets } = scan(home, period, true, now);
    assert.equal(buckets.length, length);
    assert.equal(total.input, 2e6);
    assert.equal(total.cost, providers.openai.models['gpt-4o'].input);
    assert.equal(total.approximate, true);
  }
  const { total } = scan(home, 'year', false, now);
  assert.equal(total.cost, 0);
  assert.equal(total.input, 1e6);
});

test('OpenCode combines V1 and V2 without double counting migrations or fork history', t => {
  const home = fixture(t);
  const dir = path.join(home, '.local/share/opencode');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'opencode.db'));
  db.exec(`CREATE TABLE message(session_id, time_created, data);
    CREATE TABLE session_message(session_id, time_created, type, data);
    CREATE TABLE session_v2(id, fork_session_id, time_created);`);
  const tokens = { input: 1, output: 2, reasoning: 3, cache: { read: 6 } };
  for (const session of ['old', 'new']) db.prepare('INSERT INTO message VALUES (?, ?, ?)').run(session, +now,
    JSON.stringify({ role: 'assistant', providerID: 'openai', modelID: 'gpt-4o', tokens }));
  db.prepare('INSERT INTO session_v2 VALUES (?, ?, ?)').run('new', 'parent', +now);
  for (const time of [+now - 1, +now]) db.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?)').run('new', time,
    'compaction', JSON.stringify({ model: { providerID: 'openai', id: 'gpt-4o' }, tokens }));
  db.close();
  const { total, models, errors } = scan(home, 'day', false, now);
  assert.deepEqual(errors, []);
  assert.equal(models.length, 1);
  assert.equal(total.input, 2);
  assert.equal(total.output, 10);
  assert.equal(total.read, 12);
});
