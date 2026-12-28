// 専用リンク3本を作る。リンクは .links.txt、照合用のハッシュは .seed.sql に書く（どちらも GitHub には入れない）
//   node make-links.mjs           最初の3本を作る（.links.txt があれば何もしない）
//   node make-links.mjs parent    親のリンクだけ作り直す
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';

const SITE = process.env.SITE || 'https://ykdtmnhnddsbba-jj.github.io/okozukai-techo/';
const LINKS = new URL('.links.txt', import.meta.url);
const SEED = new URL('.seed.sql', import.meta.url);
const people = [
  ['parent', 'parent', '親', 0],
  ['child1', 'child', '上の子', 1],
  ['child2', 'child', '下の子', 2],
];
const only = process.argv[2];
if (only && only !== 'parent') throw new Error('作り直せるのは parent だけ（娘のリンクは親の画面で作り直す）');

if (!only && existsSync(LINKS)) {
  console.log('.links.txt があるので、新しいリンクは作らない');
} else {
  const lines = [];
  const sql = [];
  for (const [id, role, name, sort] of people.filter((p) => !only || p[0] === only)) {
    const token = randomBytes(24).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    lines.push(`${name}用: ${SITE}?openExternalBrowser=1#t=${token}`);
    sql.push(`INSERT INTO members (id, role, name, sort, token_hash) VALUES ('${id}', '${role}', '${name}', ${sort}, '${hash}') ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash;`);
  }
  writeFileSync(SEED, sql.join('\n') + '\n');
  if (only) appendFileSync(LINKS, '（作り直し。前の親用リンクは使えない）\n' + lines.join('\n') + '\n');
  else writeFileSync(LINKS, lines.join('\n') + '\n');
  console.log('リンクを作った');
}
