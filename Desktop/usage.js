// Keep normalization and pricing in sync with TokenBarCore.swift. Only numeric
// usage and model IDs leave the scanner; never send transcripts to the UI.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { providers } = require('../Sources/TokenBarCore/Resources/model-pricing.json');

const number = value => Number.isFinite(value) ? Math.max(0, value) : 0;
const id = value => typeof value === 'string' && value ? value : 'unknown';

function providerID(value) {
  const name = id(value).trim().toLowerCase();
  if (['amazon bedrock', 'amazon_bedrock', 'aws-bedrock', 'bedrock', 'bedrock-mantle'].includes(name)) return 'amazon-bedrock';
  return ['open ai', 'open_ai'].includes(name) ? 'openai' : name;
}

function* candidates(name, separators) {
  while (name) {
    yield name;
    const index = Math.max(...[...separators].map(c => name.lastIndexOf(c)));
    if (index < 0) break;
    name = name.slice(0, index);
  }
}

function* routingSuffixes(model) {
  yield model;
  for (let i = 0; i < model.length - 1; i++) {
    if (model[i] === '/' || model[i] === '.') yield model.slice(i + 1);
  }
}

function price({ provider, model, input, output, reasoning, read, write }) {
  // Try routing suffixes before dropping a mode such as -fast.
  for (const base of candidates(model, '-')) {
    for (const suffix of routingSuffixes(base)) {
      for (const name of candidates(provider, '-_/')) {
        const models = providers[name]?.models;
        if (!models || !Object.hasOwn(models, suffix)) continue;
        const rates = models[suffix];
        const tier = rates.tiers?.filter(t => t.tier.type === 'context' && input + read + write > t.tier.size)
          .sort((a, b) => b.tier.size - a.tier.size)[0];
        const r = tier ? { ...rates, ...tier } : rates;
        if ((read && r.cache_read == null) || (write && r.cache_write == null)) continue;
        const cost = (input * r.input + Math.max(0, output - reasoning) * r.output +
          reasoning * (r.reasoning ?? r.output) + read * (r.cache_read ?? 0) + write * (r.cache_write ?? 0)) / 1e6;
        return { cost, approximate: name !== provider || suffix !== model };
      }
    }
  }
  return { cost: 0, approximate: true };
}

function event(time, provider, model, input, output, read, write, reasoning = 0) {
  const usage = { time, provider: providerID(provider), model: id(model), input: number(input),
    output: number(output), read: number(read), write: number(write), reasoning: number(reasoning) };
  return Object.assign(usage, price(usage));
}

function parse(line) {
  try { return JSON.parse(line); } catch { return null; } // Partially written lines are common.
}

function parseLog(tool, file) {
  const entries = [];
  let model, previous;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const d = parse(line);
    if (!d) continue;
    const payload = d.payload;
    if (tool === 'Codex' && d.type === 'turn_context' && payload?.model) model = payload.model;
    const time = Date.parse(d.timestamp);
    if (!Number.isFinite(time)) continue;
    const msg = d.message, u = msg?.usage;
    if (tool === 'Claude Code' && d.type === 'assistant' && u && msg.model && msg.model !== '<synthetic>') {
      const cc = u.cache_creation;
      const write = cc ? number(cc.ephemeral_5m_input_tokens) + number(cc.ephemeral_1h_input_tokens) : u.cache_creation_input_tokens;
      const e = event(time, 'anthropic', msg.model, u.input_tokens, u.output_tokens, u.cache_read_input_tokens, write);
      e.key = JSON.stringify([d.sessionId || path.basename(file), d.requestId ?? d.uuid ?? d.timestamp, msg.id]);
      entries.push(e);
    } else if (tool === 'pi' && d.type === 'message' && msg?.role === 'assistant' && u) {
      entries.push(event(time, msg.provider, msg.model, u.input, u.output, u.cacheRead, u.cacheWrite));
    } else if (tool === 'Codex' && d.type === 'event_msg' && payload?.type === 'token_count') {
      const total = payload.info?.total_token_usage, last = payload.info?.last_token_usage;
      if (!total) continue;
      const delta = key => last ? number(last[key]) : Math.max(0, number(total[key]) - number(previous?.[key]));
      const input = delta('input_tokens');
      const read = Math.min(input, delta('cached_input_tokens'));
      const write = Math.min(input - read, delta('cache_write_input_tokens'));
      entries.push(event(time, 'openai', model, input - read - write, delta('output_tokens'), read, write,
        delta('reasoning_output_tokens')));
      previous = total;
    }
  }
  return entries;
}

function openCode(file, start, add) {
  if (!fs.existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    const v2 = tables.has('session_v2') && tables.has('session_message');
    const queries = [];
    // Migrated sessions retain their old rows. Forks inherit earlier messages.
    if (tables.has('message')) queries.push(`SELECT time_created, data, NULL AS kind FROM message WHERE time_created >= ?
      ${v2 ? 'AND NOT EXISTS (SELECT 1 FROM session_v2 s WHERE s.id = message.session_id)' : ''}`);
    if (v2) queries.push(`SELECT m.time_created, m.data, m.type AS kind FROM session_message m
      JOIN session_v2 s ON s.id = m.session_id WHERE m.time_created >= ?
      AND (s.fork_session_id IS NULL OR m.time_created >= s.time_created)`);
    for (const sql of queries) {
      for (const row of db.prepare(sql).iterate(start)) {
        const d = parse(row.data), t = d?.tokens;
        if (!t || (row.kind == null ? d.role !== 'assistant' : !['assistant', 'compaction'].includes(row.kind))) continue;
        const m = row.kind == null ? d : d.model;
        add('OpenCode', event(number(d.time?.created) || row.time_created, m?.providerID, row.kind == null ? m?.modelID : m?.id,
          t.input, number(t.output) + number(t.reasoning), t.cache?.read, t.cache?.write, t.reasoning));
      }
    }
  } finally { db.close(); }
}

function periodRange(period, rolling, now) {
  const year = now.getFullYear(), month = now.getMonth(), day = now.getDate();
  const date = (m, d) => new Date(year, m, d);
  let start = date(month, day), count = 24;
  if (period === 'week') {
    const first = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).getWeekInfo().firstDay;
    start = date(month, day - (rolling ? 6 : (now.getDay() - first + 7) % 7));
    count = 7;
  } else if (period === 'month') {
    start = date(month, rolling ? day - 29 : 1);
    count = rolling ? 30 : date(month + 1, 0).getDate();
  } else if (period === 'year') {
    start = date(rolling ? month - 11 : 0, 1);
    count = 12;
  }
  const buckets = Array.from({ length: count }, (_, i) => {
    const label = new Date(start);
    if (period === 'year') label.setMonth(label.getMonth() + i);
    else if (period !== 'day') label.setDate(label.getDate() + i);
    return { label: period === 'day' ? `${i}:00` : label.toLocaleDateString(undefined,
      period === 'year' ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' }), cost: 0 };
  });
  const ordinal = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  function index(d) {
    if (period === 'day') return d.getHours();
    if (period === 'year') return (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth();
    return ordinal(d) - ordinal(start);
  }
  return { start: +start, buckets, index };
}

function* logs(root, errors) {
  let files;
  try { files = fs.readdirSync(root, { withFileTypes: true }); }
  catch (e) { if (e.code !== 'ENOENT') errors.add('Unreadable history'); return; }
  for (const f of files) {
    const file = path.join(root, f.name);
    if (f.isDirectory()) yield* logs(file, errors);
    else if (f.isFile() && f.name.endsWith('.jsonl')) yield file;
  }
}

const cache = new Map();
function scan(home, period, rolling = false, now = new Date()) {
  const { start, buckets, index } = periodRange(period, rolling, now);
  const errors = new Set(), live = new Set(), claude = new Map(), models = new Map();
  const empty = () => ({ input: 0, output: 0, read: 0, write: 0, cost: 0, approximate: false });
  const total = empty();
  function add(tool, e) {
    if (e.time < start || e.time > now) return;
    const name = `${e.provider}/${e.model}`, key = `${tool}/${name}`;
    if (!models.has(key)) models.set(key, { tool, name, ...empty() });
    for (const row of [total, models.get(key)]) {
      for (const k of ['input', 'output', 'read', 'write', 'cost']) row[k] += e[k];
      row.approximate ||= e.approximate;
    }
    buckets[index(new Date(e.time))].cost += e.cost;
  }
  for (const [tool, dir] of [['Claude Code', '.claude/projects'], ['Codex', '.codex/sessions'], ['pi', '.pi/agent/sessions']]) {
    for (const file of logs(path.join(home, dir), errors)) {
      try {
        const { mtimeMs, size } = fs.statSync(file);
        if (mtimeMs < start) continue;
        live.add(file);
        const old = cache.get(file);
        if (old?.mtimeMs !== mtimeMs || old.size !== size) cache.set(file, { mtimeMs, size, entries: parseLog(tool, file) });
        for (const e of cache.get(file).entries) {
          if (e.key) claude.set(e.key, e);
          else add(tool, e);
        }
      } catch { errors.add(`Unreadable ${tool} log`); }
    }
  }
  for (const file of cache.keys()) if (!live.has(file)) cache.delete(file);
  for (const e of claude.values()) add('Claude Code', e);
  try { openCode(path.join(home, '.local/share/opencode/opencode.db'), start, add); }
  catch { errors.add('Cannot read OpenCode database'); }
  return { total, buckets, models: [...models.values()].sort((a, b) => b.cost - a.cost), errors: [...errors] };
}

module.exports = { scan };
