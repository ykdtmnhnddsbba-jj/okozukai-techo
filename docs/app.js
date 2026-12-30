'use strict';
const API = window.OKOZUKAI_API;
const KEY = 'okozukai.token';
const CATS = {
  out: ['おやつ', '文ぼう具', '本', 'しゅみ', '友だちと', '臨時の支出', 'その他'],
  in: ['お小遣い', '臨時収入', 'お年玉', 'おてつだい', 'プレゼント', 'その他'],
};
const app = document.getElementById('app');
const $ = (s, root = app) => root.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const yen = (n) => (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('ja-JP');
const signed = (e) => (e.kind === 'in' ? '＋' : '−') + e.amount.toLocaleString('ja-JP');
const monthName = (m) => `${m.slice(0, 4)}年${+m.slice(5)}月`;
const moveMonth = (m, d) => {
  const n = +m.slice(0, 4) * 12 + +m.slice(5) - 1 + d;
  return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String(n % 12 + 1).padStart(2, '0')}`;
};

// ---- リンクの合言葉。URLに残すので、ホーム画面に追加してもそのまま開ける ----
const store = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 保存できない端末ではURLだけを使う */ } },
};
const hashToken = () => (location.hash.match(/^#t=([\w-]+)$/) || [])[1];
let token = hashToken() || store.get();
if (token) {
  store.set(token);
  if (!hashToken()) history.replaceState(null, '', location.pathname + '#t=' + token);
}
addEventListener('hashchange', () => { if (hashToken() && hashToken() !== token) location.reload(); });

class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
async function api(method, path, data) {
  let r;
  try {
    r = await fetch(API + '/api/' + path, {
      method, signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token, ...(data && { 'Content-Type': 'application/json' }) },
      body: data && JSON.stringify(data),
    });
  } catch { throw new ApiError('つながらなかったよ。電波をたしかめて、もう一度ためしてね', 0); }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(b.error || 'うまくいかなかったよ。もう一度ためしてね', r.status);
  return b;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.textContent = ''; }, 4000);
}
function ask(msg, yes) {
  const d = document.getElementById('ask');
  $('p', d).textContent = msg;
  $('.main', d).textContent = yes;
  d.returnValue = 'no';
  d.showModal();
  return new Promise((done) => {
    d.querySelectorAll('button').forEach((b) => { b.onclick = () => d.close(b.value); });
    d.onclose = () => done(d.returnValue === 'yes');
  });
}
// 二度押しを防ぎながら実行し、失敗したらボタンを戻す
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { fail(e); } finally { btn.disabled = false; }
}
function fail(e) {
  if (e.status === 401) return stop();
  if (!(e instanceof ApiError)) console.error(e);
  const place = $('.err');
  const msg = e instanceof ApiError ? e.message : 'うまくいかなかったよ。もう一度ためしてね';
  if (place) { toast(''); place.textContent = msg; place.hidden = false; } else toast(msg);
}

// ---- 娘ごとのデザイン（色は style.css の .k1 / .k2）とキャラ。せりふは talk.js ----
const KIDS = {
  child1: { n: 1, color: '#d9cdf0' },
  child2: { n: 2, color: '#ffd9e3' },
};
const chara = (id, cls = '') => `<canvas class="chara ${cls}" data-n="${KIDS[id].n}" width="500" height="660" aria-hidden="true"></canvas>`;
let cheer = null; // 記録した直後だけ、その記録を入れておく（キャラがよろこぶ）
// 前に開いてから何日たったか。はじめてなら undefined
function gapDays(id, today) {
  try {
    const key = 'okozukai.seen.' + id;
    const old = localStorage.getItem(key);
    localStorage.setItem(key, today);
    return old ? Math.round((Date.parse(today) - Date.parse(old)) / 86400000) : undefined;
  } catch { return undefined; }
}
function dress(id) {
  const k = KIDS[id];
  document.body.className = k ? 'kid k' + k.n : '';
  document.querySelector('meta[name=theme-color]').content = k ? k.color : '#ffd84d';
  // 娘のリンクをホーム画面に追加したとき、自分のキャラのアイコンになるように
  if (me?.role === 'child' && k) document.querySelectorAll('link[rel~=icon], link[rel=apple-touch-icon]').forEach((l) => { l.href = `icon-${k.n}.png`; });
}
const big = (n) => `<span class="big${Math.abs(n) >= 100000 ? ' long' : ''}">${yen(n)}<small>円</small></span>`;
const arrow = (d) => `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="${d < 0 ? 'M15 5L8 12L15 19' : 'M9 5L16 12L9 19'}"/></svg>`;

// ---- 画面の移動（スマホの「戻る」でも前の画面に戻る） ----
let me;
let shown = 0;
const home = () => (me.role === 'parent' ? { view: 'family' } : { view: 'book', id: me.id });
function go(state, replace) {
  history[replace ? 'replaceState' : 'pushState'](state, '', location.href);
  return show(state);
}
addEventListener('popstate', (e) => { if (me) show(e.state?.view ? e.state : home()); });

async function show(state) {
  const turn = ++shown;
  const draw = { family, book, year, form, settings }[state.view];
  try {
    const done = await draw(state);
    if (turn !== shown) return; // 読みこみ中に別の画面へ移った
    dress(state.view === 'family' ? null : state.id);
    if (state.view === 'family') document.body.className = 'parent-home';
    app.innerHTML = done.html;
    scrollTo(0, 0);
    done.wire?.();
    Chara.start();
  } catch (e) {
    if (turn !== shown) return;
    if (e.status === 401) return stop();
    if (!(e instanceof ApiError)) console.error(e);
    app.innerHTML = `<div class="stop"><h1>開けなかったよ</h1><p>${esc(e instanceof ApiError ? e.message : 'もう一度ためしてね')}</p><button class="main">もう一度</button></div>`;
    $('button').onclick = () => show(state);
  }
}
function stop() {
  shown++;
  store.set(null);
  dress(null);
  app.innerHTML = '<div class="stop"><h1>このリンクでは開けないよ</h1><p>親からもらった、いちばん新しいリンクで開いてね。ホーム画面のアイコンから開いたときは、アイコンも作り直してね。</p></div>';
}

// ---- 親のホーム ----
async function family() {
  cheer = null;
  me = await api('GET', 'me');
  const month = me.today.slice(0, 7);
  const m = +month.slice(5);
  const card = (k) => `<section class="card c${KIDS[k.id].n}">
    <button class="open" data-book="${esc(k.id)}"><div class="purse-row"><div>${esc(k.name)} ›${big(k.balance)}</div>${chara(k.id, 'small')}</div></button>
    ${['上の子', '下の子'].includes(k.name) ? '<button class="line" data-settings>名前を入れる</button>' : ''}
    <div class="mini"><span>もらった <b class="in">${yen(k.income)}円</b></span><span>つかった <b class="out">${yen(k.spent)}円</b></span></div>
    ${k.allowanceGiven ? `<div class="done">${m}月分 ${yen(k.allowanceGiven)}円は入れてあるよ</div>`
    : k.allowance ? `<button class="main" data-give="${esc(k.id)}">${m}月分 ${yen(k.allowance)}円を渡した</button>`
      : '<button class="line" data-settings>毎月の額を決める</button>'}
    <div class="pair"><button class="line" data-add="${esc(k.id)}" aria-label="${esc(k.name)}の記録をする">記録する</button><button class="line" data-year="${esc(k.id)}" aria-label="${esc(k.name)}の月ごとの一覧">月ごと</button></div></section>`;
  return {
    html: `<header><h1>2人のお小遣い</h1>${monthName(month)}</header>
      <div class="body">${me.children.map(card).join('')}</div>
      <div class="foot"><div class="pair"><button class="line" data-settings>名前・設定</button><button class="line" id="csv">CSVで保存</button></div></div>`,
    wire() {
      app.querySelectorAll('[data-book]').forEach((b) => { b.onclick = () => go({ view: 'book', id: b.dataset.book }); });
      app.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => go({ view: 'form', id: b.dataset.add }); });
      app.querySelectorAll('[data-year]').forEach((b) => { b.onclick = () => go({ view: 'year', id: b.dataset.year }); });
      app.querySelectorAll('[data-settings]').forEach((b) => { b.onclick = () => go({ view: 'settings' }); });
      app.querySelectorAll('[data-give]').forEach((b) => {
        b.onclick = () => busy(b, async () => {
          const r = await api('POST', `members/${b.dataset.give}/allowance`);
          toast(r.added ? '記録したよ' : '今月分はもう入っているよ');
          await show({ view: 'family' });
        });
      });
      $('#csv').onclick = (ev) => busy(ev.currentTarget, saveCsv);
    },
  };
}

async function saveCsv() {
  const { children } = await api('GET', 'export');
  // 表計算ソフトが式として動かさないよう、記号で始まる文字には ' をつける
  const cell = (v) => `"${String(typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
  const rows = [['名前', '日付', '種類', '金額', '分類', '内容', '入れた人', '残高']];
  for (const k of children) {
    let left = k.openingBalance;
    rows.push([k.name, '', '始めるときの残高', '', '', '', '', left]);
    for (const e of k.entries) {
      left += e.kind === 'in' ? e.amount : -e.amount;
      rows.push([k.name, e.date, e.kind === 'in' ? 'もらった' : 'つかった', e.amount, e.category, e.memo, e.auto ? '自動' : e.byParent ? '親' : '本人', left]);
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `okozukai-${me.today}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---- 1人分のお財布 ----
async function book(state) {
  const month = state.month || me.today.slice(0, 7);
  const b = await api('GET', `book/${encodeURIComponent(state.id)}?month=${month}`);
  me.today = b.today; // 日付が変わっても開きっぱなしで使えるように
  const parent = me.role === 'parent';
  const row = (e, tag) => `<li><${tag} class="row" ${tag === 'button' ? `data-id="${esc(e.id)}"` : ''}><time datetime="${e.date}">${+e.date.slice(8)}日</time><span>${esc(e.memo || e.category)}<small>${[e.memo ? esc(e.category) : '', e.auto ? '自動で入った' : e.byParent ? '親が入れた' : ''].filter(Boolean).join('・')}</small></span><b class="${e.kind}">${signed(e)}</b></${tag}></li>`;
  return {
    html: `<header class="hero">${parent ? '<button class="text" id="back">‹ 2人の画面へ</button>' : ''}
        <div class="purse-row"><div><b>${esc(b.name)}のおさいふ</b><div>いま あるお金</div><h1 aria-label="${yen(b.balance)}円">${big(b.balance)}</h1></div>
        <button class="stage" id="chara" aria-label="キャラとおしゃべり"><span class="say"></span>${chara(b.id)}</button></div></header>
      <div class="body"><div class="months"><button id="prev" aria-label="前の月">${arrow(-1)}</button><span>${monthName(month)}</span><button id="next" aria-label="次の月" ${month >= me.today.slice(0, 7) ? 'disabled' : ''}>${arrow(1)}</button></div>
        <div class="sums"><div>もらった<b class="in">${yen(b.income)}円</b></div><div>つかった<b class="out">${yen(b.spent)}円</b></div></div>
        <p class="note">月の始め ${yen(b.start)}円 → 月の終わり ${yen(b.start + b.income - b.spent)}円</p>
        <button class="line" id="year">月ごとの一覧・グラフ</button>
        ${b.entries.length ? `<ul class="list">${b.entries.map((e) => row(e, e.editable ? 'button' : 'div')).join('')}</ul>` : '<p class="note">この月の記録は、まだないよ。</p>'}
        ${byCategory(b.entries)}
        ${b.deleted?.length ? `<details><summary>消した記録 ${b.deleted.length}件（押すと戻せる）</summary><ul class="list">${b.deleted.map((e) => row(e, 'button')).join('')}</ul></details>` : ''}
      </div><div class="foot"><button class="main" id="add">記録する</button></div>`,
    wire() {
      const n = KIDS[b.id].n;
      const say = $('.say');
      const cv = $('canvas');
      // 娘が自分で名前を見たときだけ、名前を呼ぶ
      const seen = Talk.look(b, { known: CATS.out, name: parent || ['上の子', '下の子'].includes(b.name) ? '' : b.name });
      const chat = () => Talk.say(say, Talk.chat(n, seen), cv);
      const gap = parent ? undefined : gapDays(b.id, b.today);
      if (cheer) Chara.joy(cv);
      Talk.say(say, cheer ? Talk.saved(n, cheer) : Talk.hello(n, seen, gap), cv);
      cheer = null;
      Talk.keep(say, chat);
      $('#chara').onclick = () => {
        Chara.joy(cv);
        Talk.say(say, Talk.tap(n, seen), cv);
        Talk.keep(say, chat);
      };
      const move = (d) => go({ ...state, month: moveMonth(month, d) }, true);
      $('#prev').onclick = () => move(-1);
      $('#next').onclick = () => move(1);
      if (parent) $('#back').onclick = () => go({ view: 'family' });
      $('#year').onclick = () => go({ view: 'year', id: b.id, year: month.slice(0, 4) });
      $('#add').onclick = () => go({ view: 'form', id: b.id, month });
      app.querySelectorAll('.body > .list [data-id]').forEach((r) => {
        r.onclick = () => go({ view: 'form', id: b.id, month, entry: b.entries.find((e) => e.id === r.dataset.id) });
      });
      app.querySelectorAll('details [data-id]').forEach((r) => {
        r.onclick = () => busy(r, async () => {
          if (!await ask('この記録を元に戻す？', '戻す')) return;
          await api('POST', `entries/${r.dataset.id}/restore`);
          await show(state);
        });
      });
    },
  };
}

// その月に何につかったか（多い順の横棒）
function byCategory(entries) {
  const sum = new Map();
  for (const e of entries) if (e.kind === 'out') sum.set(e.category, (sum.get(e.category) || 0) + e.amount);
  if (!sum.size) return '';
  const rows = [...sum].sort((a, b) => b[1] - a[1]);
  return `<section class="chart"><h2>何につかった？</h2><ul class="bars">${rows.map(([c, n]) => `<li><span>${esc(c)}</span><i style="--w:${n / rows[0][1]}"></i><b>${yen(n)}円</b></li>`).join('')}</ul></section>`;
}

// ---- 月ごとの一覧とグラフ ----
// 目もりは 1・2・5 の区切りのよい数にする
function ticks(lo, hi) {
  const raw = Math.max(hi - lo, 100) / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((k) => k * p >= raw) * p;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
  return out;
}
const W = 340;
const H = 170;
const L = 50;
function frame(lo, hi) {
  const t = ticks(lo, hi);
  const y = (v) => H - 24 - (v - t[0]) / (t[t.length - 1] - t[0]) * (H - 34);
  const slot = (W - L) / 12;
  return {
    y, x: (i) => L + slot * (i + 0.5),
    back: t.map((v) => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? 'zero' : 'grid'}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${yen(v)}</text>`).join('')
      + Array.from({ length: 12 }, (_, i) => `<text x="${L + slot * (i + 0.5)}" y="${H - 6}" text-anchor="middle">${i + 1}</text>`).join(''),
    hits: (rows) => rows.map((r) => `<rect class="hit" data-m="${r.month}" x="${L + slot * r.i}" y="0" width="${slot}" height="${H}"/>`).join(''),
  };
}
// 上だけ角を丸めた棒
const bar = (x, w, top, base, cls) => {
  const h = base - top;
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `<path class="${cls}" d="M${x} ${base}V${top + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${base}Z"/>`;
};
function flowChart(rows) {
  const f = frame(0, Math.max(...rows.map((r) => Math.max(r.income, r.spent))));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="月ごとの、もらった金額とつかった金額の棒グラフ。数字は下の表にあります">${f.back}
    ${rows.map((r) => bar(f.x(r.i) - 10, 9, f.y(r.income), f.y(0), 'b-in') + bar(f.x(r.i) + 1, 9, f.y(r.spent), f.y(0), 'b-out')).join('')}${f.hits(rows)}</svg>`;
}
function balanceChart(rows) {
  const v = rows.map((r) => r.balance);
  const f = frame(Math.min(0, ...v), Math.max(0, ...v));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="月の終わりの残高の折れ線グラフ。数字は下の表にあります">${f.back}
    <polyline points="${rows.map((r) => `${f.x(r.i)},${f.y(r.balance)}`).join(' ')}"/>
    ${rows.map((r) => `<circle cx="${f.x(r.i)}" cy="${f.y(r.balance)}" r="4"/>`).join('')}${f.hits(rows)}</svg>`;
}

async function year(state) {
  const d = await api('GET', `months/${encodeURIComponent(state.id)}`);
  me.today = d.today;
  const now = d.today.slice(0, 7);
  const first = d.months[0]?.month || now;
  const y = state.year || now.slice(0, 4);
  // 記録のない月も0円として、最初の記録の月から今月まで並べる
  const all = [];
  let left = d.openingBalance;
  for (let m = first; m <= now; m = moveMonth(m, 1)) {
    const { income = 0, spent = 0 } = d.months.find((r) => r.month === m) || {};
    left += income - spent;
    all.push({ month: m, i: +m.slice(5) - 1, income, spent, balance: left });
  }
  const rows = all.filter((r) => r.month.startsWith(y));
  const total = (k) => rows.reduce((s, r) => s + r[k], 0);
  const read = (r) => `<b>${r.i + 1}月</b><span><i class="sw b-in"></i>もらった ${yen(r.income)}円</span><span><i class="sw b-out"></i>つかった ${yen(r.spent)}円</span><span><i class="sw b-left"></i>残高 ${yen(r.balance)}円</span>`;
  return {
    html: `<header class="bar"><h1>${esc(d.name)}<span class="nb">の月ごと</span></h1>${chara(d.id, 'mini')}<button class="text" id="cancel">もどる</button></header><div class="body"><p class="say wide" aria-hidden="true"></p>
      <div class="months"><button id="prev" aria-label="前の年" ${y <= first.slice(0, 4) ? 'disabled' : ''}>${arrow(-1)}</button><span>${+y}年</span><button id="next" aria-label="次の年" ${y >= now.slice(0, 4) ? 'disabled' : ''}>${arrow(1)}</button></div>
      ${rows.length ? `
      <section class="chart"><h2>もらった・つかった（円）</h2><p class="keys"><span><i class="sw b-in"></i>もらった</span><span><i class="sw b-out"></i>つかった</span></p>${flowChart(rows)}</section>
      <section class="chart"><h2>月の終わりの残高（円）</h2>${balanceChart(rows)}</section>
      <p class="read" role="status"></p>
      <table><thead><tr><th>月</th><th>もらった</th><th>つかった</th><th>残高</th></tr></thead>
        <tbody>${[...rows].reverse().map((r) => `<tr data-m="${r.month}"><th scope="row"><button aria-label="${r.i + 1}月の明細を見る">${r.i + 1}月 ›</button></th><td>${yen(r.income)}</td><td>${yen(r.spent)}</td><td>${yen(r.balance)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">合計</th><td>${yen(total('income'))}</td><td>${yen(total('spent'))}</td><td></td></tr></tfoot></table>
      <p class="note">月を押すと、その月の明細が見られるよ。</p>` : '<p class="note">この年の記録は、まだないよ。</p>'}</div>`,
    wire() {
      const move = (n) => go({ ...state, year: String(+y + n).padStart(4, '0') }, true);
      $('#prev').onclick = () => move(-1);
      $('#next').onclick = () => move(1);
      $('#cancel').onclick = () => history.back();
      const talk = (key, v) => Talk.say($('.say'), Talk.one(KIDS[d.id].n, key, v), $('canvas'));
      talk('yearOpen');
      if (!rows.length) return;
      // グラフの月をさわると、その月の数字を出す
      let on;
      const pick = (m) => {
        if (m === on) return;
        const r = rows.find((x) => x.month === m);
        if (on) talk(!r.income && !r.spent ? 'yearNone' : r.income > r.spent ? 'yearSaved' : r.income < r.spent ? 'yearOver' : 'yearEven', { 月: r.i + 1 });
        on = m;
        app.querySelectorAll('.hit').forEach((h) => h.classList.toggle('on', h.dataset.m === m));
        $('.read').innerHTML = read(r);
      };
      pick(rows[rows.length - 1].month);
      app.querySelectorAll('.hit').forEach((h) => { h.onclick = h.onpointerenter = () => pick(h.dataset.m); });
      app.querySelectorAll('tbody tr').forEach((r) => { r.onclick = () => go({ view: 'book', id: d.id, month: r.dataset.m }); });
    },
  };
}

// ---- 記録する・直す ----
async function form(state) {
  const old = state.entry;
  const b = await api('GET', `book/${encodeURIComponent(state.id)}`);
  me.today = b.today;
  const base = b.balance - (old ? (old.kind === 'in' ? old.amount : -old.amount) : 0);
  const id = old?.id || crypto.randomUUID(); // 送り直しても同じ記録になるよう、番号は画面を開いたときに決める
  return {
    html: `<header class="bar"><h1>${old ? '記録を直す' : '記録する'}</h1>${chara(state.id, 'mini')}<button class="text" id="cancel">やめる</button></header>
      <form novalidate><div class="body"><p class="say wide" aria-hidden="true"></p>
        ${me.role === 'parent' ? `<p class="note">${esc(b.name)}の記録</p>` : ''}
        <div class="kind" role="radiogroup" aria-label="もらった・つかった"><label><input type="radio" name="kind" value="in">もらった</label><label><input type="radio" name="kind" value="out">つかった</label></div>
        <div><label for="amount">いくら？</label><div class="yen"><input id="amount" inputmode="numeric" autocomplete="off" maxlength="9" placeholder="0" value="${old ? old.amount : ''}">円</div></div>
        <fieldset><legend>何に？</legend><div class="chips"></div></fieldset>
        <div><label for="date">いつ？</label><input class="field" id="date" type="date" max="${me.today}" value="${old ? old.date : me.today}"></div>
        <div><label for="memo">内容（なくてもOK）</label><input class="field" id="memo" maxlength="100" autocomplete="off" placeholder="例：まんが、ケーキ" value="${esc(old ? old.memo : '')}"></div>
        <div class="left"><span>記録すると、のこりは</span><b></b></div>
        ${old ? '<button type="button" class="line" id="del">この記録を消す</button>' : ''}
      </div><div class="foot"><p class="err" role="alert" hidden></p><button class="main" id="save">${old ? 'これで直す' : 'これで記録する'}</button></div></form>`,
    wire() {
      const f = $('form');
      const kind = () => f.elements.kind.value;
      // 全角の数字や「,」「円」が入っても読めるようにする
      const amount = () => {
        const s = $('#amount').value.normalize('NFKC').replace(/[,\s円¥]/g, '');
        return /^\d+$/.test(s) ? +s : NaN;
      };
      const after = () => base + (kind() === 'in' ? 1 : -1) * (amount() || 0);
      const update = () => {
        $('.left b').textContent = yen(after()) + '円';
        $('.left').classList.toggle('minus', after() < 0);
      };
      const chips = () => {
        const cats = [...CATS[kind()]];
        if (old && old.kind === kind() && !cats.includes(old.category)) cats.push(old.category);
        $('legend').textContent = kind() === 'in' ? '何で？' : '何に？';
        $('.chips').innerHTML = cats.map((c) => `<label><input type="radio" name="category" value="${esc(c)}" ${old?.kind === kind() && old.category === c ? 'checked' : ''}>${esc(c)}</label>`).join('');
      };
      f.elements.kind.value = old ? old.kind : 'out';
      chips();
      update();
      // 選んだものや金額に、キャラが返事をする
      let told = '';
      const talk = (key, v) => {
        const what = key + (v?.分類 || '');
        if (what === told) return;
        told = what;
        Talk.say($('.say'), Talk.one(KIDS[state.id].n, key, v), $('canvas'));
      };
      let wait;
      const aboutAmount = () => {
        if (!f.isConnected || !(amount() > 0)) return;
        if (kind() === 'out' && after() < 0) talk('formMinus');
        else if (amount() >= 3000) talk(kind() === 'in' ? 'formBigIn' : 'formBig');
      };
      talk(old ? 'formEdit' : 'formNew');
      f.oninput = (ev) => {
        const { name, value, id: from } = ev.target;
        if (name === 'kind') { chips(); talk(value === 'in' ? 'formIn' : 'formOut'); }
        if (name === 'category') talk('formCat', { 分類: value });
        clearTimeout(wait);
        if (from === 'amount') wait = setTimeout(aboutAmount, 800); // 打ち終わるのを待つ
        $('.err').hidden = true;
        update();
      };
      $('#cancel').onclick = () => history.back();
      f.onsubmit = (ev) => {
        ev.preventDefault();
        busy($('#save'), async () => {
          if (!(amount() > 0)) throw new ApiError('いくらか、数字で入れてね');
          if (amount() > 1000000) throw new ApiError('金額は1,000,000円までにしてね');
          const category = f.elements.category.value;
          if (!category) throw new ApiError(`「${$('legend').textContent}」を選んでね`);
          const data = { id, member: state.id, date: $('#date').value, kind: kind(), amount: amount(), category, memo: $('#memo').value };
          if (kind() === 'out' && after() < 0 && !await ask(`残高がマイナス（${yen(after())}円）になるよ。\nこのまま記録する？`, '記録する')) return;
          await api(old ? 'PUT' : 'POST', old ? 'entries/' + id : 'entries', data);
          toast(old ? '直したよ' : '記録したよ');
          cheer = { edit: !!old, kind: data.kind, category };
          history.back();
        });
      };
      if (old) {
        $('#del').onclick = (ev) => busy(ev.currentTarget, async () => {
          if (!await ask(`${old.memo || old.category} ${signed(old)}円を消す？`, '消す')) return;
          await api('DELETE', 'entries/' + id);
          toast('消したよ');
          history.back();
        });
      } else $('#amount').focus();
    },
  };
}

// ---- 親の設定 ----
async function settings() {
  me = await api('GET', 'me');
  return {
    html: `<header class="bar"><h1>名前・<span class="nb">毎月の額・</span><span class="nb">リンク</span></h1><button class="text" id="cancel">もどる</button></header><div class="body">
      ${me.children.map((k) => `<form class="k" data-id="${esc(k.id)}" novalidate><section class="setting"><h2>${esc(k.name)}</h2>
        <div><label for="n-${esc(k.id)}">名前</label><input class="field" id="n-${esc(k.id)}" name="name" maxlength="20" autocomplete="off" value="${esc(k.name)}"></div>
        <div><label for="a-${esc(k.id)}">毎月のお小遣い（円）</label><input class="field" id="a-${esc(k.id)}" name="allowance" inputmode="numeric" autocomplete="off" value="${k.allowance}"><p class="note">毎月1日に、この額が自動で入るよ。0円にすると入らない。</p></div>
        <div><label for="o-${esc(k.id)}">始めるときの残高（円）</label><input class="field" id="o-${esc(k.id)}" name="opening" inputmode="numeric" autocomplete="off" value="${k.openingBalance}"></div>
        <button class="main">保存する</button>
        <button type="button" class="line" data-link>リンクを作り直す</button><div class="new" hidden></div></section></form>`).join('')}
      <p class="note">リンクをなくしたときや、ほかの人に知られたときは作り直してね。前のリンクは使えなくなるよ。</p></div>`,
    wire() {
      $('#cancel').onclick = () => history.back();
      app.querySelectorAll('.k').forEach((f) => {
        const num = (n) => {
          const s = f.elements[n].value.normalize('NFKC').replace(/[,\s円¥]/g, '');
          if (!/^\d{1,7}$/.test(s) || +s > 1000000) throw new ApiError('金額は0〜1,000,000の数字で入れてね');
          return +s;
        };
        f.onsubmit = (ev) => {
          ev.preventDefault();
          busy(f.querySelector('.main'), async () => {
            await api('PUT', 'members/' + f.dataset.id, { name: f.elements.name.value, allowance: num('allowance'), openingBalance: num('opening') });
            f.querySelector('h2').textContent = f.elements.name.value.trim();
            toast('保存したよ');
          });
        };
        f.querySelector('[data-link]').onclick = (ev) => busy(ev.currentTarget, async () => {
          if (!await ask(`${f.querySelector('h2').textContent}のリンクを作り直す？\n今のリンクは使えなくなるよ。`, '作り直す')) return;
          const r = await api('POST', `members/${f.dataset.id}/link`);
          const url = `${location.origin}${location.pathname}?openExternalBrowser=1#t=${r.token}`;
          const box = f.querySelector('.new');
          box.hidden = false;
          box.innerHTML = '<p class="note">新しいリンク（今だけ表示。コピーして本人に送ってね）</p><p class="link"></p><button type="button" class="main">コピーする</button>';
          box.querySelector('.link').textContent = url;
          box.querySelector('button').onclick = () => navigator.clipboard.writeText(url).then(() => toast('コピーしたよ'), () => toast('上のリンクを長押ししてコピーしてね'));
        });
      });
    },
  };
}

// ---- 始まり ----
async function start() {
  if (!token) return stop();
  try {
    me = await api('GET', 'me');
  } catch (e) {
    if (e.status === 401) return stop();
    app.innerHTML = `<div class="stop"><h1>開けなかったよ</h1><p>${esc(e.message)}</p><button class="main">もう一度</button></div>`;
    $('button').onclick = start;
    return;
  }
  await go(home(), true);
}
start();
