import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker, { giveMonthly, sha256, todayJst } from '../src/index.js';

// D1 と同じ呼び方で使える、テスト用のメモリ上のDB
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare };
}

async function setup() {
  const DB = d1();
  for (const [id, role, sort] of [['parent', 'parent', 0], ['child1', 'child', 1], ['child2', 'child', 2]]) {
    await DB.prepare('INSERT INTO members (id, role, name, sort, token_hash) VALUES (?,?,?,?,?)').bind(id, role, id, sort, await sha256('tok-' + id)).run();
  }
  const call = async (who, method, path, data) => {
    const r = await worker.fetch(new Request('https://x' + path, {
      method, headers: { Authorization: 'Bearer ' + (who.startsWith('raw:') ? who.slice(4) : 'tok-' + who) }, body: data && JSON.stringify(data),
    }), { DB });
    return { status: r.status, body: await r.json() };
  };
  call.db = DB;
  return call;
}
const entry = (member, o = {}) => ({ id: crypto.randomUUID(), member, date: '2026-01-10', kind: 'out', amount: 100, category: '本', memo: '', ...o });

test('合言葉がないと何も見られない', async () => {
  const call = await setup();
  for (const p of ['/api/me', '/api/book/child1', '/api/export']) assert.equal((await call('raw:nazo', 'GET', p)).status, 401);
  assert.equal((await call('raw:', 'GET', '/api/me')).status, 401);
});

test('娘はもう1人の記録を見る・入れる・直す・消すができない', async () => {
  const call = await setup();
  const e = entry('child2', { memo: 'ひみつのメモ' });
  assert.equal((await call('child2', 'POST', '/api/entries', e)).status, 200);
  const tries = [
    await call('child1', 'GET', '/api/me'),
    await call('child1', 'GET', '/api/book/child2'),
    await call('child1', 'GET', '/api/book/parent'),
    await call('child1', 'POST', '/api/entries', entry('child2')),
    await call('child1', 'POST', '/api/entries', { ...e, member: 'child1' }),
    await call('child1', 'PUT', '/api/entries/' + e.id, e),
    await call('child1', 'DELETE', '/api/entries/' + e.id),
    await call('child1', 'GET', '/api/export'),
  ];
  assert.deepEqual(tries.map((t) => t.status), [200, 403, 403, 403, 409, 404, 404, 403]);
  for (const t of tries) assert.doesNotMatch(JSON.stringify(t.body), /ひみつ|child2/);
  assert.equal((await call('child2', 'GET', '/api/book/child2?month=2026-01')).body.entries.length, 1);
});

test('親だけの操作は娘にはできない', async () => {
  const call = await setup();
  const tries = [
    await call('child1', 'PUT', '/api/members/child1', { name: 'x', openingBalance: 9, allowance: 9 }),
    await call('child1', 'POST', '/api/members/child1/allowance'),
    await call('child1', 'POST', '/api/members/child1/link'),
    await call('child1', 'POST', '/api/entries/x/restore'),
  ];
  assert.deepEqual(tries.map((t) => t.status), [403, 403, 403, 403]);
});

test('残高と月の収支は記録から計算される（月と年をまたぐ）', async () => {
  const call = await setup();
  await call('parent', 'PUT', '/api/members/child1', { name: 'A', openingBalance: 1000, allowance: 3000 });
  for (const o of [
    { date: '2025-12-31', kind: 'in', amount: 500 }, { date: '2026-01-01', kind: 'in', amount: 3000 },
    { date: '2026-01-31', amount: 700 }, { date: '2026-02-01', amount: 50 },
  ]) assert.equal((await call('child1', 'POST', '/api/entries', entry('child1', o))).status, 200);
  const pick = ({ start, income, spent, balance }) => [start, income, spent, balance];
  const at = async (m) => pick((await call('child1', 'GET', '/api/book/child1?month=' + m)).body);
  assert.deepEqual(await at('2025-12'), [1000, 500, 0, 3750]);
  assert.deepEqual(await at('2026-01'), [1500, 3000, 700, 3750]);
  assert.deepEqual(await at('2026-02'), [3800, 0, 50, 3750]);
  const kids = (await call('parent', 'GET', '/api/me?month=2026-01')).body.children;
  assert.deepEqual(kids.map(pick), [[1500, 3000, 700, 3750], [0, 0, 0, 0]]);
});

test('同じ記録を送り直しても1件、お小遣いは2回押しても1回', async () => {
  const call = await setup();
  const e = entry('child1');
  await call('child1', 'POST', '/api/entries', e);
  assert.equal((await call('child1', 'POST', '/api/entries', e)).status, 200);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, -100);
  assert.equal((await call('parent', 'POST', '/api/members/child1/allowance')).status, 400);
  await call('parent', 'PUT', '/api/members/child1', { name: 'A', openingBalance: 0, allowance: 3000 });
  assert.equal((await call('parent', 'POST', '/api/members/child1/allowance')).body.added, true);
  assert.equal((await call('parent', 'POST', '/api/members/child1/allowance')).body.added, false);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, 2900);
});

test('娘は親が入れた記録を直せない。消した記録は親が戻せる', async () => {
  const call = await setup();
  const p = entry('child1', { amount: 1000, kind: 'in' });
  const c = entry('child1', { amount: 300 });
  await call('parent', 'POST', '/api/entries', p);
  await call('child1', 'POST', '/api/entries', c);
  assert.equal((await call('child1', 'PUT', '/api/entries/' + p.id, p)).status, 403);
  assert.equal((await call('child1', 'DELETE', '/api/entries/' + p.id)).status, 403);
  assert.equal((await call('child1', 'PUT', '/api/entries/' + c.id, { ...c, amount: 400 })).status, 200);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, 600);
  await call('child1', 'DELETE', '/api/entries/' + c.id);
  const kid = (await call('child1', 'GET', '/api/book/child1?month=2026-01')).body;
  assert.equal(kid.balance, 1000);
  assert.equal('deleted' in kid, false);
  assert.equal((await call('parent', 'GET', '/api/book/child1?month=2026-01')).body.deleted.length, 1);
  await call('parent', 'POST', `/api/entries/${c.id}/restore`);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, 600);
});

test('おかしな入力は保存しない', async () => {
  const call = await setup();
  const tomorrow = todayJst(Date.now() + 86400000);
  for (const o of [{ amount: 0 }, { amount: -5 }, { amount: 1.5 }, { amount: '100' }, { amount: 1000001 }, { date: '2026-02-30' },
    { date: tomorrow }, { kind: 'x' }, { category: ' ' }, { memo: 'あ'.repeat(101) }, { id: 'x' }]) {
    assert.equal((await call('child1', 'POST', '/api/entries', entry('child1', o))).status, 400, JSON.stringify(o));
  }
  assert.equal((await call('child1', 'GET', '/api/book/child1?month=2026-13')).status, 400);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, 0);
});

test('リンクを作り直すと、前のリンクは使えない', async () => {
  const call = await setup();
  const { token } = (await call('parent', 'POST', '/api/members/child1/link')).body;
  assert.equal((await call('child1', 'GET', '/api/me')).status, 401);
  assert.equal((await call('raw:' + token, 'GET', '/api/me')).body.id, 'child1');
});

test('月ごとの合計。娘はもう1人の分を見られない', async () => {
  const call = await setup();
  await call('parent', 'PUT', '/api/members/child1', { name: 'A', openingBalance: 1000, allowance: 0 });
  const del = entry('child1', { date: '2026-03-01', amount: 999 });
  for (const e of [entry('child1', { date: '2025-12-31', kind: 'in', amount: 500, category: '臨時収入' }), entry('child1', { date: '2026-01-31', amount: 70, category: '臨時の支出' }),
    entry('child1', { date: '2026-01-01', kind: 'in', amount: 300 }), entry('child2', { date: '2026-01-05', amount: 5 }), del]) {
    assert.equal((await call('parent', 'POST', '/api/entries', e)).status, 200);
  }
  await call('parent', 'DELETE', '/api/entries/' + del.id);
  const r = await call('child1', 'GET', '/api/months/child1');
  assert.equal(r.body.openingBalance, 1000);
  assert.deepEqual(r.body.months.map((m) => [m.month, m.income, m.spent]), [['2025-12', 500, 0], ['2026-01', 300, 70]]);
  assert.equal((await call('child1', 'GET', '/api/months/child2')).status, 403);
});

test('毎月1日に、設定された額が1人1件だけ自動で入る', async () => {
  const call = await setup();
  const set = (id, allowance) => call('parent', 'PUT', '/api/members/' + id, { name: id, openingBalance: 0, allowance });
  const run = (t) => worker.scheduled({ scheduledTime: Date.parse(t) }, { DB: call.db });
  const jan = async (id) => (await call('parent', 'GET', `/api/book/${id}?month=2026-01`)).body;
  await set('child1', 3000);
  await set('child2', 1500);
  await run('2025-12-31T14:59:00Z'); // 日本時間 12/31 23:59
  assert.equal((await jan('child1')).balance, 0);
  await run('2025-12-31T15:05:00Z'); // 日本時間 1/1 0:05
  await run('2025-12-31T16:05:00Z');
  assert.deepEqual([(await jan('child1')).entries.length, (await jan('child1')).balance, (await jan('child2')).balance], [1, 3000, 1500]);
  const e = (await call('child1', 'GET', '/api/book/child1?month=2026-01')).body.entries[0];
  assert.deepEqual([e.date, e.category, e.auto, e.editable], ['2026-01-01', 'お小遣い', true, false]);
  // 親が消したら、同じ月には入れ直さない
  assert.equal((await call('parent', 'DELETE', '/api/entries/' + e.id)).status, 200);
  await run('2025-12-31T17:05:00Z');
  assert.equal((await jan('child1')).balance, 0);
  // 額を変えると次の月から変わり、0なら入らない
  await set('child1', 0);
  await set('child2', 2000);
  await run('2026-01-31T15:05:00Z');
  assert.deepEqual([(await jan('child1')).balance, (await jan('child2')).balance], [0, 3500]);
});

test('その月にもう渡してあれば自動では入らず、自動で入ったあとは手でも二重に入らない', async () => {
  const call = await setup();
  await call('parent', 'PUT', '/api/members/child1', { name: 'A', openingBalance: 0, allowance: 3000 });
  const first = todayJst().slice(0, 7) + '-01';
  const at = Date.parse(first + 'T00:05:00+09:00');
  await call('parent', 'POST', '/api/members/child1/allowance');
  assert.equal(await giveMonthly(call.db, at), 0);
  assert.equal((await call('child1', 'GET', '/api/book/child1')).body.balance, 3000);

  const other = await setup();
  await other('parent', 'PUT', '/api/members/child1', { name: 'A', openingBalance: 0, allowance: 3000 });
  assert.equal(await giveMonthly(other.db, at), 1);
  assert.equal((await other('parent', 'POST', '/api/members/child1/allowance')).body.added, false);
  assert.equal((await other('child1', 'GET', '/api/book/child1')).body.balance, 3000);
});
