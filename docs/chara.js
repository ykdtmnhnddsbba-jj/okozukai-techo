'use strict';
// キャラの動き。1枚の絵をキャンバスに描き、まばたき・首かしげ・呼吸をその場で作る。
// 「視差効果を減らす」を設定しているスマホでは、動かさずに絵だけを出す。
const Chara = (() => {
  const W = 500, H = 660, TOP = 20; // 絵（高さ640）のまわりに、動くための余白をとる
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const load = (n) => { const i = new Image(); i.src = `chara-${n}.webp`; return i; };
  const pics = { 1: load(1), 2: load(2) };
  const spec = {
    1: { neck: 300, sway: 13, swayTime: 6.5, breath: 5, breathTime: 4.2, blinkEvery: 5200, blinkTime: 420 },
    2: { neck: 320, sway: 0, swayTime: 1, breath: 6, breathTime: 2.8, blinkEvery: 3000, blinkTime: 220 },
  };
  const pose = document.createElement('canvas');
  pose.width = W; pose.height = H;
  const pc = pose.getContext('2d');
  const joyUntil = new WeakMap();
  const talking = new WeakMap(); // 話し始めと終わりの時刻
  let raf = 0, last = 0;

  // 上の子の猫: まぶたが重たそうに下りる
  function catEyes(shut, glow) {
    for (const m of [1, -1]) {
      pc.save();
      pc.translate(m === 1 ? 150 : 283, 0);
      pc.scale(m, 1);
      if (glow > 0) {
        const g = pc.createRadialGradient(0, 205, 4, 0, 205, 58);
        g.addColorStop(0, `rgba(196,140,255,${.75 * glow})`);
        g.addColorStop(1, 'rgba(160,90,255,0)');
        pc.globalCompositeOperation = 'lighter';
        pc.fillStyle = g;
        pc.fillRect(-60, 145, 120, 120);
        pc.globalCompositeOperation = 'source-over';
      }
      if (shut > 0) {
        // 上まぶたの線（外側が高い）から、下まぶたの弧まで閉じていく
        const low = 1 - shut;
        pc.beginPath();
        pc.moveTo(-32, 184);
        pc.lineTo(33, 206);
        pc.quadraticCurveTo(22, 224 - 18 * low, 0, 224 - 30 * low);
        pc.quadraticCurveTo(-24, 222 - 34 * low, -32, 184);
        pc.fillStyle = '#383738';
        pc.fill();
        pc.beginPath();
        pc.moveTo(-32, 190 + 8 * shut);
        pc.quadraticCurveTo(-6, 196 + 30 * shut, 32, 207 + 2 * shut);
        pc.strokeStyle = '#0d0c10';
        pc.lineWidth = 6;
        pc.lineCap = 'round';
        pc.stroke();
      }
      pc.restore();
    }
  }
  // 下の子のハムスター: 目をつぶると、にっこりの弓形になる
  function hamEyes(shut) {
    if (shut <= 0) return;
    for (const x of [150, 324.5]) {
      pc.save();
      pc.beginPath();
      pc.ellipse(x, 193, 34, 35, 0, 0, 7);
      pc.clip();
      const g = pc.createLinearGradient(0, 158, 0, 228);
      g.addColorStop(0, '#fdf0d9');
      g.addColorStop(1, '#fcf6e8');
      pc.fillStyle = g;
      pc.fillRect(x - 40, 155, 80, 78 * shut);
      pc.restore();
      pc.beginPath();
      const y = 166 + 36 * shut;
      pc.moveTo(x - 27, y);
      pc.quadraticCurveTo(x, y - 34 * shut, x + 27, y);
      pc.strokeStyle = '#5b3a2e';
      pc.lineWidth = 7;
      pc.lineCap = 'round';
      pc.stroke();
    }
  }
  // 話しているときの口。open は 0（閉じる）〜1（開く）
  function catMouth(open) {
    if (open < .12) return;
    pc.beginPath();
    pc.moveTo(204, 256);
    pc.lineTo(215, 249);
    pc.lineTo(226, 256);
    pc.quadraticCurveTo(224, 257 + 13 * open, 215, 257 + 13 * open);
    pc.quadraticCurveTo(206, 257 + 13 * open, 204, 256);
    pc.fillStyle = '#8d3f5c';
    pc.fill();
    pc.strokeStyle = '#0d0c10';
    pc.lineWidth = 2.5;
    pc.lineJoin = 'round';
    pc.stroke();
  }
  // ハムスターは、もともと開いている口の下半分を縮めて閉じる
  function hamMouth(pic, open) {
    const k = .3 + .7 * open;
    pc.drawImage(pic, 204, 301, 66, 1, 204, 266, 66, 35);
    pc.drawImage(pic, 204, 266, 66, 34, 204, 266, 66, 34 * k);
  }
  // コインを光がすべる
  function shine(x, y, r, p) {
    if (p <= 0 || p >= 1) return;
    pc.save();
    pc.beginPath();
    pc.arc(x, y, r, 0, 7);
    pc.clip();
    pc.translate(x - r * 1.8 + p * r * 3.6, y);
    pc.rotate(.45);
    pc.fillStyle = 'rgba(255,255,255,.6)';
    pc.fillRect(-r * .22, -r * 2, r * .3, r * 4);
    pc.fillRect(r * .2, -r * 2, r * .1, r * 4);
    pc.restore();
  }

  function paint(cv, now) {
    const n = +cv.dataset.n, pic = pics[n], s = spec[n], c = cv.getContext('2d');
    if (!pic.complete || !pic.naturalWidth) return;
    const move = !still.matches, t = now / 1000, joy = Math.max(0, (joyUntil.get(cv) || 0) - now);
    const x0 = (W - pic.naturalWidth) / 2;
    let shut = 0;
    if (move) {
      const b = now % s.blinkEvery;
      if (b < s.blinkTime) shut = Math.sin(Math.PI * b / s.blinkTime);
    }
    const w = talking.get(cv);
    const speak = move && w && now < w.end;
    // 一定の速さだと機械のように見えるので、2つの波を重ねる
    const open = speak ? Math.abs(Math.sin((now - w.start) / 95) * (.65 + .35 * Math.sin((now - w.start) / 260))) : 0;
    pc.clearRect(0, 0, W, H);
    pc.save();
    pc.translate(x0, TOP);
    pc.drawImage(pic, 0, 0);
    if (n === 1) {
      catEyes(joy ? 0 : shut, move ? Math.min(1, joy / 500) : 0);
      if (speak) catMouth(open);
      if (move) shine(217, 435, 80, joy ? 1 - (joy % 700) / 700 : (now % 6000) / 1100);
    } else {
      hamEyes(joy && move ? 1 : shut);
      if (speak) hamMouth(pic, open);
      if (move) shine(299, 350, 27, (now % 3800) / 700);
    }
    pc.restore();
    c.clearRect(0, 0, W, H);
    if (!move) return c.drawImage(pose, 0, 0);
    // 足もとは止めたまま、上にいくほど大きくずらす（首から上は首かしげ）
    const breath = Math.sin(t * 2 * Math.PI / s.breathTime) * s.breath;
    const sway = Math.sin(t * 2 * Math.PI / s.swayTime) * s.sway;
    const step = 2, neck = s.neck + TOP;
    for (let y = 0; y < H; y += step) {
      const body = Math.max(0, 1 - y / 600), up = Math.max(0, 1 - y / neck);
      c.drawImage(pose, 0, y, W, step, sway * (up * up * (3 - 2 * up) + body * .15), y - breath * Math.min(1, body * 1.6), W, step + 1);
    }
  }
  function frame(now) {
    const all = document.querySelectorAll('canvas.chara');
    raf = all.length && !still.matches ? requestAnimationFrame(frame) : 0;
    if (now - last < 30) return;
    last = now;
    all.forEach((cv) => paint(cv, now));
  }
  function start() {
    if (still.matches) document.querySelectorAll('canvas.chara').forEach((cv) => paint(cv, 0));
    else if (!raf) raf = requestAnimationFrame(frame);
  }
  Object.values(pics).forEach((p) => p.addEventListener('load', start));
  still.addEventListener('change', start);

  // さわったとき・記録したときのよろこび。猫は目が光って小さくうなずき、ハムスターははねる
  function joy(cv) {
    if (still.matches) return;
    const n = +cv.dataset.n;
    joyUntil.set(cv, performance.now() + 1400);
    cv.animate(n === 1
      ? [{ transform: 'none' }, { transform: 'translateY(-7px)', offset: .3 }, { transform: 'scale(1.03,.96)', offset: .6 }, { transform: 'none' }]
      : [{ transform: 'none' }, { transform: 'scale(1.1,.86)', offset: .12 }, { transform: 'translateY(-26px) scale(.95,1.06)', offset: .3 }, { transform: 'scale(1.1,.88)', offset: .48 }, { transform: 'translateY(-13px)', offset: .66 }, { transform: 'scale(1.05,.95)', offset: .84 }, { transform: 'none' }],
    { duration: n === 1 ? 900 : 1100, easing: 'ease-in-out' });
    for (let i = 0; i < 6; i++) {
      const d = document.createElement('i');
      d.className = 'coin';
      cv.parentNode.append(d);
      const x = (i - 2.5) * 22, up = 60 + (i * 37) % 45;
      d.animate([
        { transform: 'translate(0,0) scale(.4) rotateY(0)', opacity: 1 },
        { transform: `translate(${x * .7}px,${-up}px) rotateY(360deg)`, opacity: 1, offset: .45, easing: 'ease-in' },
        { transform: `translate(${x}px,40px) rotateY(900deg)`, opacity: 0 },
      ], { duration: 900 + i * 60, easing: 'ease-out' }).onfinish = () => d.remove();
    }
  }
  function talk(cv, ms) {
    const now = performance.now();
    talking.set(cv, { start: now, end: now + ms });
  }
  return { start, joy, talk };
})();
