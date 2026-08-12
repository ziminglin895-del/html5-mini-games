// =====================================================================
// build/debug_poland.js — 一次性调试：德国闪击波兰为什么拖 8 个月拿不下
// 用法：node build/debug_poland.js
// =====================================================================
const fs = require('fs'), path = require('path'), vm = require('vm');
const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const store = {};
const sandbox = {
  window: { addEventListener() {}, removeEventListener() {} },
  document: { addEventListener() {} },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
  requestAnimationFrame() {},
  console,
  setTimeout,
};
sandbox.self = sandbox; sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);
for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js']) {
  vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
}
const { S, G, C, dayOf } = vm.runInContext('__exports = { S, G, C, dayOf };', ctx);
G.uiNewGame = () => {}; G.showSwitch = () => {}; G.modal = () => {};
G.seedWorld();
S.day = C.START_DAY; S.diff = 2;
S.pBonus = C.PLAYER_BONUS[1]; S.aiAgg = 1.0; S.aiProd = 1.0;
S.player = null;  // 纯 AI

// 快进到波兰战役前一天
const TARGET = dayOf(1939, 9, 1);
while (S.day < TARGET) {
  S.day++;
  G.productionDay(); G.combatDay();
  if (S.day % C.AI_TICK === 0) G.aiTurn();
  G.checkEvents();
}
const w = [...S.wars.values()].find(x => (x.a === '276' && x.b === '616') || (x.a === '616' && x.b === '276'));
if (!w) { console.log('无波兰战争！'); process.exit(0); }
const A = S.countries.get('276'), B = S.countries.get('616');
console.log(`开战首日：德 army=${A.army} ind=${A.ind.toFixed(1)} equip=${A.equip.toFixed(1)} supply=${A.supply.toFixed(1)} | 波 army=${B.army} ind=${B.ind}`);
console.log(`commit A=${(w.commitA || 0).toFixed(1)} B=${(w.commitB || 0).toFixed(1)} | line=${(w.line || 0).toFixed(3)}`);

for (let i = 0; i < 120; i++) {
  S.day++;
  G.productionDay(); G.combatDay();
  if (S.day % C.AI_TICK === 0) G.aiTurn();
  G.checkEvents();
  if (!S.wars.has(w.id)) { console.log(`第 ${i + 1} 天战争结束：${w.line.toFixed(3)}`); break; }
  if (i % 5 === 0) {
    const day = i + 1;
    console.log(`D${String(day).padStart(3)} 德army=${A.army.toFixed(0)} equip=${A.equip.toFixed(1)} sup=${A.supply.toFixed(1)} 波army=${B.army.toFixed(0)} line=${w.line.toFixed(3)} commitA=${w.commitA.toFixed(0)} commitB=${w.commitB.toFixed(0)} postA=${w.postureA} eA=${G.evalFront(A, w, 'a').toFixed(1)} eB=${G.evalFront(B, w, 'b').toFixed(1)}`);
  }
}
if (S.wars.has(w.id)) console.log(`120 天后仍在战：line=${w.line.toFixed(3)} 德army=${A.army.toFixed(0)} 波army=${B.army.toFixed(0)}`);
