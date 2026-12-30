// キャラのせりふが、ふきだしに収まるか・抜けがないか・様子に合うかを確かめる
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const docs = new URL('../../docs/', import.meta.url);
const read = (f) => readFileSync(new URL(f, docs), 'utf8');
const Talk = vm.runInNewContext(read('talk.js') + '\nTalk');
const CATS = vm.runInNewContext(read('app.js').match(/const CATS = (\{[\s\S]*?\n\});/)[1].replace(/^/, '(') + ')');
// いちばん長くなる値
const LONG = { 月: 12, 日数: 30, 件: 88, 差: '30,000', 目標: '200,000', 分類: '臨時の支出', 名前: 'あいうえおか' };
const fill = (s) => s.replace(/\{(.+?)\}/g, (_, k) => { assert.ok(k in LONG, `知らない名前 {${k}}`); return LONG[k]; });
const width = (s) => [...s].reduce((n, c) => n + (/[ -~]/.test(c) ? 0.6 : 1), 0);
const each = (n, fn) => {
  const { byCat, ...rest } = Talk.LINES[n];
  for (const [k, list] of Object.entries(rest)) list.forEach((s) => fn(s, k));
  for (const kind of ['in', 'out']) for (const [c, list] of Object.entries(byCat[kind])) list.forEach((s) => fn(s, c));
  Talk.DAYS.forEach((d) => d[n].forEach((s) => fn(s, String(d.from))));
};

test('せりふは、ふきだしに収まる', () => {
  const bad = [];
  for (const n of [1, 2]) each(n, (s, key) => {
    const lines = fill(s).split('\n');
    const wide = /^(form|year)/.test(key);
    if (lines.length > (wide ? 1 : 3) || lines.some((l) => !l || width(l) > (wide ? 21 : 9.6))) bad.push(`${n} ${key}: ${lines.join('/')}`);
  });
  assert.deepEqual(bad, []);
});

test('2人とも同じ場面のせりふを持ち、全部の分類に返事がある', () => {
  assert.deepEqual(Object.keys(Talk.LINES[1]), Object.keys(Talk.LINES[2]));
  for (const n of [1, 2]) for (const kind of ['in', 'out']) {
    assert.deepEqual(Object.keys(Talk.LINES[n].byCat[kind]), [...CATS[kind]]);
  }
});

const book = (o) => ({ today: '2026-12-30', month: '2026-12', balance: 2000, income: 2000, spent: 500, entries: [], ...o });
const e = (day, kind, amount, category) => ({ date: `2026-12-${day}`, kind, amount, category });
const has = (b, o) => { const s = Talk.look(b, { known: [...CATS.out], now: Date.parse('2026-12-30T03:00:00Z'), ...o }); return s; };

test('お金の様子を読みとる', () => {
  assert.ok(has(book()).about.includes('none'));
  assert.ok(has(book({ balance: -10 })).about.includes('minus'));
  assert.ok(has(book({ spent: 3000, entries: [e('30', 'out', 3000, '本')] })).about.includes('over'));
  assert.ok(has(book({ spent: 0, entries: [e('29', 'in', 2000, 'お小遣い')] })).about.join().includes('allSaved,allowance'));
  const s = has(book({ balance: 2900, entries: [e('20', 'out', 400, '本'), e('19', 'out', 100, 'おやつ')] }));
  assert.equal(s.v.分類, '本');
  assert.equal(s.v.日数, 10);
  assert.equal(s.v.差, '100');
  assert.equal(s.v.目標, '3,000');
  // 同じ額で並んだら「一番」とは言わない
  assert.ok(!has(book({ entries: [e('20', 'out', 100, '本'), e('19', 'out', 100, 'おやつ')] })).about.includes('top'));
});

test('前の月には、今日の話をしない', () => {
  const s = has(book({ month: '2026-11' }));
  assert.deepEqual([...s.about], ['past']);
  assert.equal(s.when.length + s.days.length, 0);
});

test('時間・行事・月の満ち欠け', () => {
  assert.deepEqual([3, 4, 10, 16, 19, 22].map(Talk.timeOf), ['late', 'morning', 'day', 'evening', 'night', 'late']);
  assert.ok(has(book()).when.includes('day')); // 日本時間の正午
  assert.ok(has(book({ today: '2027-01-01', month: '2027-01' })).days.length >= 2);
  // 2026-12-24 1:28 UTC が満月
  assert.ok(Math.abs(Talk.moonAge(Date.parse('2026-12-24T01:28:00Z')) - 14.77) < 1);
});

test('どの場面でも、うめ残しのないせりふが出る', () => {
  const some = [book(), book({ month: '2026-10' }), book({ balance: 950, entries: [e('02', 'out', 400, '本')] }), book({ today: '2027-01-01', month: '2027-01' })];
  for (const n of [1, 2]) for (const b of some) for (let i = 0; i < 400; i++) {
    const s = has(b, { name: i % 2 ? 'あお' : '' });
    for (const t of [Talk.hello(n, s, [undefined, 0, 1, 9][i % 4]), Talk.chat(n, s), Talk.tap(n, s), Talk.saved(n, { kind: 'out', category: '昔の分類' })]) {
      assert.ok(t && !/[{}]|undefined|^\s*$/.test(t), t);
    }
  }
});
