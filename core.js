/* ============================================================
   Червячная эволюция — физика и генетика (без DOM).
   Работает и в браузере (window.Worms), и в Node (require).
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Worms = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ── настройки мира ────────────────────────────────────────────
     Единицы — «пиксели» и шаги симуляции (60 шагов = 1 секунда). */
  const CFG = {
    segments: 8,        // сегментов у червя, точек = segments + 1
    gravity: 0.5,       // ускорение свободного падения за шаг
    damping: 0.996,     // потеря скорости за шаг (сопротивление воздуха)
    iterations: 8,      // итераций решателя связей
    bodyLength: 170,    // суммарная длина тела (одинаковая у всех — честная гонка)
    // Храповое трение: как щетинки дождевого червя. Когда точка скользит
    // НАЗАД (к хвосту) — цепляемся, когда ВПЕРЁД — проскальзываем.
    gripForward: 0.985, // доля скорости, сохраняемая при скольжении вперёд
    gripBackward: 0.12, // ...и при скольжении назад (мало = сильное трение)
    maxSpeed: 14,       // предел скорости, чтобы физику не «взрывало»
    airDamp: 0.93,      // сопротивление воздуха: в полёте гасим скольжение
    episodeSteps: 620,  // длительность забега одного поколения
    popSize: 24,
    eliteCount: 3,      // сколько лучших переходит в следующее поколение без изменений
    mutationRate: 0.16,
    mutationSigma: 0.28,
    freshBlood: 0.08,   // шанс родить случайного червя для разнообразия
    segMin: 8,
    segMax: 30,
    ampMax: 0.42,       // насколько сильно может сжиматься мышца
    bendAmpMax: 0.5,    // размах изгиба в суставе (радианы)
    bendBaseMax: 0.4,   // постоянная «осанка» сустава
    bendStiffness: 0.07,// мягкость изгиба: 0 — тряпка, 1 — жёсткий каркас
    maxUpSpeed: 7,      // предел вертикального импульса, чтобы не улетали
    freqMin: 0.45,
    freqMax: 2.6,
    waveMax: 1.7
  };

  const TAU = Math.PI * 2;
  const G_PER_SEG = 5;
  const GENE_COUNT = G_PER_SEG * CFG.segments + 2;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  /* Детерминированный генератор случайных чисел (xorshift32) —
     чтобы прогоны можно было воспроизводить. */
  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  /* ── геном ──────────────────────────────────────────────────────
     На каждый сегмент пять генов в диапазоне [-1, 1]:
       g[5i+0] — относительная длина сегмента
       g[5i+1] — амплитуда продольной мышцы (сжатие/растяжение)
       g[5i+2] — фаза этой мышцы
       g[5i+3] — амплитуда изгиба в суставе
       g[5i+4] — постоянный изгиб сустава (осанка)
     Плюс два глобальных гена:
       g[5n+0] — частота сокращений
       g[5n+1] — фазовый сдвиг вдоль тела (та самая «волна») */
  function randomGenome(rng) {
    const r = rng || Math.random;
    const g = new Float32Array(GENE_COUNT);
    for (let i = 0; i < GENE_COUNT; i++) {
      const k = i % G_PER_SEG;
      g[i] = (k === 0 || k === 2 || k === 4) ? r() * 1.2 - 0.6 : r() * 2 - 1;
    }
    return g;
  }

  function geneWeight(g, i) {
    return clamp(1 + 0.9 * clamp(g[i * G_PER_SEG], -1, 1), 0.15, 3);
  }
  /* Длины сегментов, нормированные под одинаковую суммарную длину тела:
     эволюция подбирает пропорции, но не может «отрастить» тело длиннее. */
  function bodyProportions(g) {
    const w = new Float32Array(CFG.segments);
    let sum = 0;
    for (let i = 0; i < CFG.segments; i++) { w[i] = geneWeight(g, i); sum += w[i]; }
    const k = CFG.bodyLength / sum;
    for (let i = 0; i < CFG.segments; i++) w[i] *= k;
    return w;
  }
  function geneAmp(g, i) {
    return CFG.ampMax * clamp(g[i * G_PER_SEG + 1], -1, 1);
  }
  function genePhase(g, i) {
    return Math.PI * clamp(g[i * G_PER_SEG + 2], -1.4, 1.4);
  }
  function geneBendAmp(g, i) {
    return CFG.bendAmpMax * clamp(g[i * G_PER_SEG + 3], -1, 1);
  }
  function geneBendBase(g, i) {
    return CFG.bendBaseMax * clamp(g[i * G_PER_SEG + 4], -1, 1);
  }
  function geneFreq(g) {
    const base = CFG.segments * G_PER_SEG;
    return CFG.freqMin + (CFG.freqMax - CFG.freqMin) * (0.5 + 0.5 * clamp(g[base], -1, 1));
  }
  function geneWave(g) {
    const base = CFG.segments * G_PER_SEG;
    return CFG.waveMax * clamp(g[base + 1], -1, 1);
  }

  function mutate(g, rng) {
    const out = new Float32Array(g);
    for (let i = 0; i < out.length; i++) {
      if (rng() < CFG.mutationRate) {
        const burst = rng() < 0.15 ? 3 : 1;
        out[i] += (rng() * 2 - 1) * CFG.mutationSigma * burst;
      }
      out[i] = clamp(out[i], -1.4, 1.4);
    }
    return out;
  }

  function crossover(a, b, rng) {
    const out = new Float32Array(a.length);
    for (let i = 0; i < out.length; i++) out[i] = rng() < 0.5 ? a[i] : b[i];
    return out;
  }

  /* ── червяк ─────────────────────────────────────────────────── */
  function solveRod(a, b, target) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    const diff = ((d - target) / d) * 0.5;
    a.x += dx * diff; a.y += dy * diff;
    b.x -= dx * diff; b.y -= dy * diff;
  }

  /* Изгибный сустав: доворачиваем два соседних сегмента к целевому углу
     так, чтобы червь мог выгибаться дугой, а не оставаться палкой. */
  function solveAngle(a, b, c, target, stiffness) {
    const ux = a.x - b.x, uy = a.y - b.y;
    const vx = c.x - b.x, vy = c.y - b.y;
    const cur = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    let d = target - cur;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    d *= stiffness * 0.5;
    const cs = Math.cos(d), sn = Math.sin(d);
    a.x = b.x + ux * cs + uy * sn;
    a.y = b.y - ux * sn + uy * cs;
    c.x = b.x + vx * cs - vy * sn;
    c.y = b.y + vx * sn + vy * cs;
  }

  class Creature {
    constructor(genome, startX, groundY) {
      this.genome = genome;
      this.groundY = groundY;
      this.stepIndex = 0;
      this.fitness = 0;
      this.maxReach = 0;
      this.contactSteps = 0;
      this.steps = 0;
      this.dead = false;
      this.lens = new Float32Array(CFG.segments);
      this.bend = new Float32Array(Math.max(0, CFG.segments - 1));
      this.base = bodyProportions(genome);
      this.points = [];
      this.hue = genomeHue(genome);

      let x = startX;
      const y = groundY - 4;
      for (let i = 0; i <= CFG.segments; i++) {
        this.points.push({ x: x, y: y, px: x, py: y });
        if (i < CFG.segments) x += this.base[i];
      }
      this.startX = startX;
      this.meanStart = this.meanX();
    }

    meanX() {
      let s = 0;
      for (let i = 0; i < this.points.length; i++) s += this.points[i].x;
      return s / this.points.length;
    }

    step() {
      if (this.dead) return;
      const pts = this.points;
      const g = this.genome;
      const t = this.stepIndex++;

      /* мышцы: продольные сокращения и изгибы суставов.
         У каждой своя фаза, плюс общая бегущая волна вдоль тела. */
      const omega = TAU * geneFreq(g) / 60;
      const wave = geneWave(g);
      const base = this.base;
      for (let i = 0; i < CFG.segments; i++) {
        const s = Math.sin(omega * t + genePhase(g, i) + wave * i);
        this.lens[i] = base[i] * (1 + geneAmp(g, i) * s);
      }
      for (let j = 0; j < this.bend.length; j++) {
        const s = Math.sin(omega * t + genePhase(g, j) + wave * j + Math.PI / 2);
        this.bend[j] = clamp(geneBendBase(g, j) + geneBendAmp(g, j) * s, -1.15, 1.15);
      }

      /* интеграция Верле: позиция + неявная скорость */
      const damp = CFG.damping, grav = CFG.gravity, maxV = CFG.maxSpeed;
      const maxUp = CFG.maxUpSpeed, air = CFG.airDamp;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const airborne = p.y < this.groundY - 1.5;
        let vx = (p.x - p.px) * damp;
        let vy = (p.y - p.py) * damp;
        if (airborne) { vx *= air; vy *= air; }   // в полёте крыльев нет
        if (vx > maxV) vx = maxV; else if (vx < -maxV) vx = -maxV;
        if (vy > maxV) vy = maxV; else if (vy < -maxUp) vy = -maxUp;
        p.px = p.x; p.py = p.y;
        p.x += vx;
        p.y += vy + grav;
      }

      /* жёсткие связи + изгибы + земля */
      for (let k = 0; k < CFG.iterations; k++) {
        for (let i = 0; i < CFG.segments; i++) solveRod(pts[i], pts[i + 1], this.lens[i]);
        for (let j = 0; j < this.bend.length; j++) {
          solveAngle(pts[j], pts[j + 1], pts[j + 2], this.bend[j], CFG.bendStiffness);
        }
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (p.y > this.groundY) p.y = this.groundY;
        }
      }

      /* Храповое трение. У каждой точки на земле берём тангенс тела
         (вдоль спины, к голове) и гасим скорость асимметрично:
         скольжение назад душится сильно, вперёд — почти свободно.
         Именно это превращает «дёрганья» в направленное движение. */
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        if (p.y < this.groundY - 0.01) continue;

        let tx, ty;
        if (i === 0) { tx = pts[1].x - p.x; ty = pts[1].y - p.y; }
        else if (i === n - 1) { tx = p.x - pts[n - 2].x; ty = p.y - pts[n - 2].y; }
        else { tx = pts[i + 1].x - pts[i - 1].x; ty = pts[i + 1].y - pts[i - 1].y; }
        const tl = Math.sqrt(tx * tx + ty * ty) || 1;
        tx /= tl; ty /= tl;

        const vx = p.x - p.px;
        const vy = p.y - p.py;
        const along = vx * tx + vy * ty;          // скорость вдоль тела
        const keep = along > 0 ? CFG.gripForward : CFG.gripBackward;
        const vAlong = along * keep;
        const nvx = tx * vAlong;                  // горизонтальная часть после трения

        p.px = p.x - nvx;
        p.py = p.y;                               // по вертикали — в землю не продавливаемся
      }

      /* приз — пройденный центром путь, но с поправкой на контакт с землёй:
         червь, который просто улетает, получает мало. */
      let meanX = 0, maxX = -Infinity, touching = false;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        meanX += p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y >= this.groundY - 1.2) touching = true;
      }
      meanX /= pts.length;
      if (!isFinite(meanX)) { this.dead = true; this.fitness = -1e6; return; }
      if (touching) this.contactSteps++;
      this.steps++;

      this.maxReach = Math.max(this.maxReach, maxX - this.meanStart);
      const contactRatio = this.contactSteps / this.steps;
      this.fitness = (meanX - this.meanStart) * (0.55 + 0.45 * contactRatio);
    }

    /* угол наклона головы — для глаз и отрисовки */
    headAngle() {
      const n = this.points.length;
      const a = this.points[n - 2], b = this.points[n - 1];
      return Math.atan2(b.y - a.y, b.x - a.x);
    }
  }

  function genomeHue(g) {
    let h = 0;
    for (let i = 0; i < g.length; i++) h = (h * 31 + Math.round(g[i] * 1000)) | 0;
    return ((h % 360) + 360) % 360;
  }

  /* ── эволюция ───────────────────────────────────────────────── */
  class Evolution {
    constructor(opts) {
      opts = opts || {};
      this.rng = opts.rng || Math.random;
      this.popSize = opts.popSize || CFG.popSize;
      this.generation = 1;
      this.history = [];
      this.bestEver = { genome: null, fitness: -Infinity, generation: 0 };
      this.lastStats = { best: 0, mean: 0 };
      this.init();
    }

    init() {
      this.population = [];
      for (let i = 0; i < this.popSize; i++) this.population.push(randomGenome(this.rng));
    }

    tournament(fitness) {
      const pop = this.population;
      let bi = (this.rng() * pop.length) | 0;
      for (let k = 0; k < 2; k++) {
        const i = (this.rng() * pop.length) | 0;
        if (fitness[i] > fitness[bi]) bi = i;
      }
      return pop[bi];
    }

    /* fitness — массив в том же порядке, что и population */
    nextGeneration(fitness) {
      const n = this.population.length;
      const order = [];
      for (let i = 0; i < n; i++) order.push(i);
      order.sort((a, b) => fitness[b] - fitness[a]);

      const best = fitness[order[0]];
      let sum = 0;
      for (let i = 0; i < n; i++) sum += fitness[i];
      const mean = sum / n;

      this.history.push({ gen: this.generation, best: best, mean: mean });
      if (this.history.length > 400) this.history.shift();

      if (best > this.bestEver.fitness) {
        this.bestEver = {
          genome: new Float32Array(this.population[order[0]]),
          fitness: best,
          generation: this.generation
        };
      }

      const next = [];
      const elite = Math.min(CFG.eliteCount, n);
      for (let e = 0; e < elite; e++) next.push(new Float32Array(this.population[order[e]]));

      while (next.length < n) {
        if (this.rng() < CFG.freshBlood) {
          next.push(randomGenome(this.rng));
          continue;
        }
        const p1 = this.tournament(fitness);
        const child = this.rng() < 0.6 ? crossover(p1, this.tournament(fitness), this.rng) : p1;
        next.push(mutate(child, this.rng));
      }

      this.population = next;
      this.lastStats = { best: best, mean: mean };
      this.generation++;
      return this.lastStats;
    }
  }

  /* Прогон одного генома с нуля — для проверок и «забега рекордсмена». */
  function evaluate(genome, steps, groundY) {
    const c = new Creature(genome, 200, groundY === undefined ? 400 : groundY);
    const total = steps || CFG.episodeSteps;
    for (let i = 0; i < total; i++) c.step();
    return c;
  }

  return {
    CFG: CFG,
    GENE_COUNT: GENE_COUNT,
    Creature: Creature,
    Evolution: Evolution,
    randomGenome: randomGenome,
    genomeHue: genomeHue,
    mutate: mutate,
    crossover: crossover,
    makeRng: makeRng,
    evaluate: evaluate,
    geneLen: geneWeight,
    bodyProportions: bodyProportions,
    geneAmp: geneAmp,
    geneBendAmp: geneBendAmp,
    geneBendBase: geneBendBase,
    geneFreq: geneFreq,
    geneWave: geneWave
  };
});
