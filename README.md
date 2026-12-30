# お小遣い手帖

毎月のお小遣いの収支と、いまの残高が分かるサイト。

- 画面: `docs/`（GitHub Pages）
- サーバー: `worker/`（Cloudflare Worker ＋ D1）

**名前・金額・記録・専用リンクは、このリポジトリに入れない。** 記録は D1 に、リンクは PC の `worker/.links.txt` にだけある。

## 見える範囲

1人に1本の専用リンクがあり、サーバーがリンクの合言葉（ハッシュで照合）から人を決める。

| | 見られる | 直せる・消せる |
|---|---|---|
| 娘 | 自分の分だけ | 自分が入れた記録だけ |
| 親 | 2人とも | 全部。消した記録を戻す、名前・毎月の額・始めるときの残高・リンクの作り直しも |

## 記録の形

- `members`: `id`（parent / child1 / child2）、`role`、`name`、`opening_balance`、`allowance`、`token_hash`、`sort`
- `entries`: `id`、`member_id`、`date`（YYYY-MM-DD）、`kind`（in＝もらった / out＝つかった）、`amount`（円の整数）、`category`、`memo`、`created_by`、`created_at`、`updated_at`、`deleted_at`（消した印）

残高は保存しない。`opening_balance ＋ もらった合計 − つかった合計` で毎回計算する。
「今月分を渡した」は、その月に「お小遣い」の記録が無いときだけ1件入る。

## 毎月1日の自動のお小遣い

日本時間の毎月1日に、`members.allowance` の額を1人1件ずつ入れる（0なら入れない）。Worker の Cron（`wrangler.toml` の `[triggers]`）が 0:05〜8:05 に毎時 `giveMonthly` を呼ぶ。

- 番号を `auto-child1-2027-01` のように月ごとに決めておき、何度呼ばれても1件だけ。親が消したら、その月は入れ直さない
- その月にもう「お小遣い」の記録があれば入れない
- 額は1日の時点の設定。さかのぼって入れることはしない。1日に入らなかったときは「〇月分を渡した」で入れる

`memo` は画面では「内容」と呼ぶ。月ごとの一覧（`GET /api/months/:id`）は月別の合計だけを返し、月の終わりの残高は画面で計算する。

## 娘ごとのデザインとキャラ

- 上の子（child1）は薄紫と黒猫、下の子（child2）は薄ピンクとハムスター。色は `docs/style.css` の `.k1` / `.k2`、せりふは `docs/talk.js`
- 絵は Gemini で作った `docs/chara-1.webp` と `chara-2.webp`。動き（まばたき・呼吸・よろこび、猫だけ首かしげ）は `docs/chara.js` が1枚の絵から作る。目とコインの位置を数字で持っているので、絵を差しかえたら直す

### おしゃべり

- せりふは `docs/talk.js` の `LINES`（場面ごと）と `DAYS`（季節・行事）。1行に1つ書き、`/` で折り返す。1行は全角9文字・3行まで、`form…`・`year…` は1行20文字まで。足したら `worker` で `npm test` すると、長さと抜けが分かる
- 場面は、時間帯・曜日・月の満ち欠け・その月の収支・記録した分類など、画面に届いている記録だけから端末の中で選ぶ。せりふのために外へ送るものはない
- 名前を呼ぶのは、娘が自分の画面を開いたときだけ（6文字まで。「上の子」「下の子」のままなら呼ばない）
- 前に開いた日だけ、その端末の localStorage（`okozukai.seen.…`）に残す
- 「視差効果を減らす」の端末では、口の動き・1文字ずつの表示・ひとりごとを止める

## 最初の公開（PC の PowerShell）

```powershell
cd C:\yutaro\App
git clone https://github.com/ykdtmnhnddsbba-jj/okozukai-techo
cd okozukai-techo\worker
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

終わると、専用リンク3本が表示され、`worker\.links.txt` にも保存される。

## 更新

- `docs/`: push だけ。JS・CSS を変えたら `index.html` の `?v=` を上げる
- `worker/`: `cd C:\yutaro\App\okozukai-techo\worker; git pull --rebase --autostash; npx wrangler deploy`（`wrangler.toml` に PC だけの書き換えがあるので `--autostash` を付ける）

## 手元で確かめる

```
cd worker
npm install
npm test
npx wrangler d1 execute okozukai-techo --local --file=schema.sql
SITE=http://localhost:8080/ node make-links.mjs
npx wrangler d1 execute okozukai-techo --local --file=.seed.sql
npx wrangler dev --local
```

別の画面で `docs/` を `http://localhost:8080/` で開けるようにし、`.links.txt` のリンクを開く。
