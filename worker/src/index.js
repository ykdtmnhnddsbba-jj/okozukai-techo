// お小遣い手帖のサーバー。リンクの合言葉で人を決め、その人が見てよい分だけを返す。
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};
const MAX = 1000000;
const ALLOWANCE = 'お小遣い';
const AUTO = 'auto'; // 自動で入れた記録の created_by

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
}

// 日本時間の今日（YYYY-MM-DD）
export const todayJst = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

function checkMonth(s) {
  if (s === null) return todayJst().slice(0, 7);
  if (!isDate(s + '-01')) throw bad('月の形が正しくないよ');
  return s;
}

function text(v, max, label) {
  if (typeof v !== 'string') throw bad(`${label}を入れてね`);
  const t = v.trim();
  if ([...t].length > max) throw bad(`${label}は${max}文字までにしてね`);
  return t;
}

function whole(v, min, label) {
  if (!Number.isInteger(v) || v < min || v > MAX) throw bad(`${label}は${min}〜${MAX.toLocaleString('ja-JP')}の数字で入れてね`);
  return v;
}

function readEntry(b) {
  if (!isDate(b.date)) throw bad('日付を入れてね');
  if (b.date > todayJst()) throw bad('先の日付は入れられないよ');
  if (b.kind !== 'in' && b.kind !== 'out') throw bad('「もらった」か「つかった」を選んでね');
  const category = text(b.category, 20, '何に');
  if (!category) throw bad('何にを選んでね');
  return { date: b.date, kind: b.kind, amount: whole(b.amount, 1, '金額'), category, memo: text(b.memo ?? '', 100, 'メモ') };
}

async function body(req) {
  let b;
  try { b = await req.json(); } catch { b = null; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('送られた内容が読めなかったよ');
  return b;
}

async function findChild(db, me, id) {
  // 娘は自分以外を指定できない。もう1人がいるかどうかも返さない
  if (me.role !== 'parent' && id !== me.id) throw new HttpError(403, 'この記録は見られないよ');
  const m = await db.prepare("SELECT * FROM members WHERE id = ? AND role = 'child'").bind(id).first();
  if (!m) throw new HttpError(404, '見つからないよ');
  return m;
}

async function summary(db, m, month) {
  const from = month + '-01';
  const to = month + '-31';
  const s = await db.prepare(`SELECT
      COALESCE(SUM(CASE kind WHEN 'in' THEN amount ELSE -amount END), 0) AS total,
      COALESCE(SUM(CASE WHEN date < ?2 THEN (CASE kind WHEN 'in' THEN amount ELSE -amount END) ELSE 0 END), 0) AS before,
      COALESCE(SUM(CASE WHEN date BETWEEN ?2 AND ?3 AND kind = 'in' THEN amount ELSE 0 END), 0) AS income,
      COALESCE(SUM(CASE WHEN date BETWEEN ?2 AND ?3 AND kind = 'out' THEN amount ELSE 0 END), 0) AS spent,
      COALESCE(SUM(CASE WHEN date BETWEEN ?2 AND ?3 AND kind = 'in' AND category = ?4 THEN amount ELSE 0 END), 0) AS allowanceGiven
    FROM entries WHERE member_id = ?1 AND deleted_at IS NULL`).bind(m.id, from, to, ALLOWANCE).first();
  return {
    id: m.id, name: m.name, allowance: m.allowance, openingBalance: m.opening_balance,
    balance: m.opening_balance + s.total,
    month, start: m.opening_balance + s.before, income: s.income, spent: s.spent, allowanceGiven: s.allowanceGiven,
  };
}

const publicEntry = (e, me) => ({
  id: e.id, date: e.date, kind: e.kind, amount: e.amount, category: e.category, memo: e.memo,
  byParent: e.created_by !== e.member_id,
  auto: e.created_by === AUTO,
  editable: me.role === 'parent' || e.created_by === me.id,
});

async function book(db, me, id, month) {
  const m = await findChild(db, me, id);
  const rows = async (cond) => (await db.prepare(
    `SELECT * FROM entries WHERE member_id = ? AND date BETWEEN ? AND ? AND deleted_at IS ${cond} ORDER BY date DESC, created_at DESC`,
  ).bind(id, month + '-01', month + '-31').all()).results.map((e) => publicEntry(e, me));
  const out = { today: todayJst(), ...(await summary(db, m, month)), entries: await rows('NULL') };
  if (me.role === 'parent') out.deleted = await rows('NOT NULL');
  return out;
}

async function findEntry(db, me, id) {
  const e = await db.prepare('SELECT * FROM entries WHERE id = ?').bind(id).first();
  if (!e || (me.role !== 'parent' && e.member_id !== me.id)) throw new HttpError(404, '記録が見つからないよ');
  if (!publicEntry(e, me).editable) throw new HttpError(403, '親が入れた記録は、親だけが直せるよ');
  return e;
}

// 毎月1日（日本時間）に、設定された額のお小遣いを1人1件入れる。wrangler.toml の時刻に、1日の朝まで何度か呼ばれる。
// 番号を月ごとに決めておき、2回目以降や、親が消したあとには入れ直さない。その月にもう渡してあるときも入れない
export async function giveMonthly(db, at = Date.now()) {
  const today = todayJst(at);
  if (!today.endsWith('-01')) return 0;
  const month = today.slice(0, 7);
  const r = await db.prepare(`INSERT OR IGNORE INTO entries
    (id, member_id, date, kind, amount, category, memo, created_by, created_at, updated_at)
    SELECT ?1 || '-' || m.id || '-' || ?2, m.id, ?3, 'in', m.allowance, ?4, '', ?1, ?5, ?5 FROM members m
    WHERE m.role = 'child' AND m.allowance > 0
      AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.member_id = m.id AND e.kind = 'in' AND e.category = ?4
        AND e.date BETWEEN ?3 AND ?2 || '-31' AND e.deleted_at IS NULL)`)
    .bind(AUTO, month, today, ALLOWANCE, new Date(at).toISOString()).run();
  return r.meta.changes;
}

const parentOnly = (me) => { if (me.role !== 'parent') throw new HttpError(403, '親だけができることだよ'); };

async function route(req, env) {
  const db = env.DB;
  const url = new URL(req.url);
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const me = token && await db.prepare('SELECT * FROM members WHERE token_hash = ?').bind(await sha256(token)).first();
  if (!me) throw new HttpError(401, 'このリンクでは開けないよ');

  const [, api, kind, id, action] = url.pathname.split('/');
  if (api !== 'api') throw new HttpError(404, '見つからないよ');
  const at = `${req.method} ${kind}${id ? '/:id' : ''}${action ? '/' + action : ''}`;
  const now = new Date().toISOString();

  switch (at) {
    case 'GET me': {
      const month = checkMonth(url.searchParams.get('month'));
      const base = { role: me.role, today: todayJst() };
      if (me.role === 'child') return { ...base, id: me.id };
      const kids = (await db.prepare("SELECT * FROM members WHERE role = 'child' ORDER BY sort").all()).results;
      return { ...base, children: await Promise.all(kids.map((k) => summary(db, k, month))) };
    }
    case 'GET book/:id':
      return book(db, me, id, checkMonth(url.searchParams.get('month')));
    case 'GET months/:id': {
      // 月ごとの合計。残高は画面側で、始めるときの残高から順に足し引きする
      const m = await findChild(db, me, id);
      const { results } = await db.prepare(`SELECT substr(date, 1, 7) AS month,
          SUM(CASE kind WHEN 'in' THEN amount ELSE 0 END) AS income,
          SUM(CASE kind WHEN 'out' THEN amount ELSE 0 END) AS spent
        FROM entries WHERE member_id = ? AND deleted_at IS NULL GROUP BY 1 ORDER BY 1`).bind(m.id).all();
      return { today: todayJst(), id: m.id, name: m.name, openingBalance: m.opening_balance, months: results };
    }

    case 'POST entries': {
      const b = await body(req);
      const m = await findChild(db, me, b.member);
      const e = readEntry(b);
      if (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/.test(b.id)) throw bad('記録の番号が正しくないよ');
      // 同じ番号の送り直しは1件として扱う（電波が悪いときの二重登録を防ぐ）
      await db.prepare(`INSERT OR IGNORE INTO entries
        (id, member_id, date, kind, amount, category, memo, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(b.id, m.id, e.date, e.kind, e.amount, e.category, e.memo, me.id, now, now).run();
      const saved = await db.prepare('SELECT member_id, created_by FROM entries WHERE id = ?').bind(b.id).first();
      if (!saved || saved.member_id !== m.id || saved.created_by !== me.id) throw new HttpError(409, '保存できなかったよ。もう一度入れてね');
      return { ok: true };
    }
    case 'PUT entries/:id': {
      const old = await findEntry(db, me, id);
      if (old.deleted_at) throw new HttpError(404, '消した記録は直せないよ');
      const e = readEntry(await body(req));
      await db.prepare('UPDATE entries SET date = ?, kind = ?, amount = ?, category = ?, memo = ?, updated_at = ? WHERE id = ?')
        .bind(e.date, e.kind, e.amount, e.category, e.memo, now, id).run();
      return { ok: true };
    }
    case 'DELETE entries/:id':
      await findEntry(db, me, id);
      await db.prepare('UPDATE entries SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').bind(now, now, id).run();
      return { ok: true };
    case 'POST entries/:id/restore':
      parentOnly(me);
      await findEntry(db, me, id);
      await db.prepare('UPDATE entries SET deleted_at = NULL, updated_at = ? WHERE id = ?').bind(now, id).run();
      return { ok: true };

    case 'POST members/:id/allowance': {
      parentOnly(me);
      const m = await findChild(db, me, id);
      if (!m.allowance) throw bad('先に毎月の額を決めてね');
      const today = todayJst();
      const month = today.slice(0, 7);
      // 1つの文で「まだ無ければ入れる」。2回押しても1件だけになる
      const r = await db.prepare(`INSERT INTO entries
        (id, member_id, date, kind, amount, category, memo, created_by, created_at, updated_at)
        SELECT ?1, ?2, ?3, 'in', ?4, ?5, '', ?6, ?7, ?7
        WHERE NOT EXISTS (SELECT 1 FROM entries WHERE member_id = ?2 AND kind = 'in' AND category = ?5
          AND date BETWEEN ?8 AND ?9 AND deleted_at IS NULL)`)
        .bind(crypto.randomUUID(), m.id, today, m.allowance, ALLOWANCE, me.id, now, month + '-01', month + '-31').run();
      return { ok: true, added: r.meta.changes === 1 };
    }
    case 'PUT members/:id': {
      parentOnly(me);
      await findChild(db, me, id);
      const b = await body(req);
      const name = text(b.name, 20, '名前');
      if (!name) throw bad('名前を入れてね');
      await db.prepare('UPDATE members SET name = ?, opening_balance = ?, allowance = ? WHERE id = ?')
        .bind(name, whole(b.openingBalance, 0, '始めるときの残高'), whole(b.allowance, 0, '毎月の額'), id).run();
      return { ok: true };
    }
    case 'POST members/:id/link': {
      parentOnly(me);
      await findChild(db, me, id);
      const t = newToken();
      await db.prepare('UPDATE members SET token_hash = ? WHERE id = ?').bind(await sha256(t), id).run();
      return { token: t };
    }
    case 'GET export': {
      parentOnly(me);
      const kids = (await db.prepare("SELECT id, name, opening_balance FROM members WHERE role = 'child' ORDER BY sort").all()).results;
      const rows = (await db.prepare('SELECT * FROM entries WHERE deleted_at IS NULL ORDER BY date, created_at').all()).results;
      return {
        children: kids.map((k) => ({
          name: k.name, openingBalance: k.opening_balance,
          entries: rows.filter((e) => e.member_id === k.id).map((e) => publicEntry(e, me)),
        })),
      };
    }
  }
  throw new HttpError(404, '見つからないよ');
}

export default {
  async scheduled(event, env) {
    await giveMonthly(env.DB, event.scheduledTime);
  },
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      return json(await route(req, env));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'サーバーでエラーが起きたよ。少し待ってからもう一度ためしてね' }, 500);
    }
  },
};
