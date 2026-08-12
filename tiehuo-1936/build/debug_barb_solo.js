// =====================================================================
// build/debug_barb_solo.js — 诊断：巴巴罗萨决出天数（日本夹击 vs 单线）
// 用法：node build/debug_barb_solo.js
// 两个情景各跑一次，打印德国吞苏联/战争结束的日期与天数。
// =====================================================================
const fs = require('fs'), path = require('path'), vm = require('vm');
const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
function fmt(day) { const d = new Date(1936, 0, 1 + day); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; }

function run(japAgg) {
  const store = {};
  const sandbox = {
    window: { addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {} },
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
    requestAnimationFrame() {}, console, setTimeout,
  };
  sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js'])
    vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
  const { S, G, C, dayOf } = vm.runInContext('__exports = { S, G, C, dayOf };', ctx);
  G.uiNewGame = () => {}; G.showSwitch = () => {}; G.modal = () => {};
  G.seedWorld();
  S.day = C.START_DAY; S.diff = 2;
  S.pBonus = C.PLAYER_BONUS[1]; S.aiAgg = 1.0; S.aiProd = 1.0;
  S.player = null;
  S.countries.get('jap').agg = japAgg;

  let barbStart = null, outcome = null;
  while (S.day < dayOf(1944, 1, 1)) {
    S.day++;
    G.productionDay(); G.combatDay();
    if (S.day % C.AI_TICK === 0) G.aiTurn();
    G.checkEvents();
    if (!barbStart) {
      for (const w of S.wars.values()) if (w.a === '276' && w.b === 'sov') { barbStart = { day: S.day, id: w.id }; break; }
    } else if (!outcome) {
      const w = S.wars.get(barbStart.id);
      if (!w) {
        // 战争结束但没吞并（白和/投降/limited）——找原因
        const sov = S.countries.get('sov');
        const ger = S.countries.get('276');
        outcome = sov && sov.alive ? '战争结束(未吞并)' : `德国吞并苏联(第 ${S.day - barbStart.day} 天)`;
        console.log(`  [${fmt(barbStart.day)}] 巴巴罗萨开战 → [${fmt(S.day)}] ${outcome}`);
        return;
      }
    }
  }
  if (barbStart && !outcome) {
    const sov = S.countries.get('sov');
    outcome = sov && sov.alive ? '1944 年前未决出' : `德国吞并苏联(第 ${S.day - barbStart.day} 天)`;
    console.log(`  [${fmt(barbStart.day)}] 巴巴罗萨开战 → [${fmt(S.day)}] ${outcome}`);
  } else if (!barbStart) console.log('  巴巴罗萨从未开战');
}

console.log('[情景 A] 日本正常（可能夹击苏联）');
run(1.0);
console.log('[情景 B] 日本不宣战（agg=0.05，德国单线对苏）');
run(0.05);
