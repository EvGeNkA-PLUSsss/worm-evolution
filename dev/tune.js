/* Р‘С‹СЃС‚СЂС‹Р№ В«СЃСѓС…РѕР№ РїСЂРѕРіРѕРЅВ» СЌРІРѕР»СЋС†РёРё Р±РµР· Р±СЂР°СѓР·РµСЂР°:
   РїСЂРѕРІРµСЂСЏРµРј, С‡С‚Рѕ С‡РµСЂРІСЏРєРё РґРµР№СЃС‚РІРёС‚РµР»СЊРЅРѕ СѓС‡Р°С‚СЃСЏ РїРѕР»Р·С‚Рё. */
const W = require('../core.js');

const GROUND = 400;
const rng = W.makeRng(20241202);
const evo = new W.Evolution({ rng: rng, popSize: 32 });

const GENS = Number(process.argv[2] || 60);
const t0 = Date.now();
let prev = null;

for (let g = 1; g <= GENS; g++) {
  const fits = [];
  for (let i = 0; i < evo.population.length; i++) {
    const c = new W.Creature(evo.population[i], 200, GROUND);
    for (let s = 0; s < W.CFG.episodeSteps; s++) c.step();
    fits.push(c.fitness);
  }
  const st = evo.nextGeneration(fits);
  if (g <= 10 || g % 10 === 0) {
    console.log(
      'gen ' + String(g).padStart(3) +
      '  best ' + st.best.toFixed(1).padStart(8) +
      ' px  mean ' + st.mean.toFixed(1).padStart(8) + ' px'
    );
  }
  prev = st;
}

const rec = evo.bestEver;
const c = new W.Creature(rec.genome, 200, GROUND);
for (let s = 0; s < W.CFG.episodeSteps; s++) c.step();
const secs = W.CFG.episodeSteps / 60;

console.log('\nвЂ” СЂРµРєРѕСЂРґСЃРјРµРЅ, РїРѕРєРѕР»РµРЅРёРµ ' + rec.generation + ' вЂ”');
console.log('С„РёС‚РЅРµСЃ:        ', rec.fitness.toFixed(1), 'px');
console.log('РїСѓС‚СЊ С†РµРЅС‚СЂР°:   ', (c.meanX() - c.meanStart).toFixed(1), 'px =',
  ((c.meanX() - c.meanStart) / W.CFG.bodyLength).toFixed(1), 'РґР»РёРЅ С‚РµР»Р°');
console.log('СЃРєРѕСЂРѕСЃС‚СЊ:      ', ((c.meanX() - c.meanStart) / secs).toFixed(1), 'px/СЃРµРє');
console.log('С‡Р°СЃС‚РѕС‚Р°:       ', W.geneFreq(rec.genome).toFixed(2), 'Р“С†');
console.log('РІРѕР»РЅР°:         ', W.geneWave(rec.genome).toFixed(2), 'СЂР°Рґ/СЃРµРіРјРµРЅС‚');
console.log('РєРѕРЅС‚Р°РєС‚:       ', (100 * c.contactSteps / c.steps).toFixed(0), '% РІСЂРµРјРµРЅРё РЅР° Р·РµРјР»Рµ');
const amps = [];
for (let i = 0; i < W.CFG.segments; i++) amps.push(W.geneAmp(rec.genome, i).toFixed(2));
console.log('Р°РјРїР»РёС‚СѓРґС‹:     ', amps.join(' '));
console.log('РІСЂРµРјСЏ РїСЂРѕРіРѕРЅР°: ', ((Date.now() - t0) / 1000).toFixed(1), 'СЃРµРє');
