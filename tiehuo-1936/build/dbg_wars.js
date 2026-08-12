// build/dbg_wars.js — 逐日调试一条战争（line/commit/姿态/兵力/补给/装备）
const fs = require('fs'), path = require('path'), vm = require('vm');
const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const sandbox = {
  window: { addEventListener() {}, removeEventListener() {} },
  document: { addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame() {}, console, setTimeout,
};
sandbox.self = sandbox; sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);
for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js']) {
  vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
}
vm.runInContext('__exports = { S, G, C, dayOf };', ctx);
const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C;
G.uiNewGame = () => {}; G.modal = () => {}; G.save = () => {}; G.showSwitch = () => {};

G.seedWorld();
S.day = C.START_DAY; S.diff = 2; S.pBonus = C.PLAYER_BONUS[1];
S.aiAgg = 1.0; S.aiProd = 1.0; S.player = null;
S.wars.clear(); S.warSeq = 0; S.news.length = 0; S.eventsDone.clear();
const A = S.countries.get('276'), B = S.countries.get('616');
console.log(`开局 德国 ind${A.ind} army${A.army} supply${A.supply.toFixed(1)} equip${A.equip.toFixed(1)} | 波兰 ind${B.ind} army${B.army} supply${B.supply.toFixed(1)} equip${B.equip.toFixed(1)}`);
G.declareWar('276', '616', true);
const w = [...S.wars.values()][0];
for (let i = 0; i < 360 && S.wars.has(w.id); i++) {
  G.tick();
  if (i % 7 === 0) {
    const sA = w.a === '276' ? 'A' : 'B', sB = sA === 'A' ? 'B' : 'A';
    console.log(`d${i} line=${w.line.toFixed(3)} cA=${w.commitA.toFixed(1)}/${w['posture' + sA]} cB=${w.commitB.toFixed(1)}/${w['posture' + sB]}`
      + ` readA=${w.readA.toFixed(2)}/readB=${w.readB.toFixed(2)}`
      + ` | 德 army=${A.army.toFixed(0)} sup=${A.supply.toFixed(0)} eq=${A.equip.toFixed(0)} | 波 army=${B.army.toFixed(0)} sup=${B.supply.toFixed(0)} eq=${B.equip.toFixed(0)}`);
  }
}
console.log(`结束 d=${S.day} 战争数=${S.wars.size} 德国army=${A.army.toFixed(0)} 波兰存活=${S.countries.get('616') ? S.countries.get('616').alive : false}`);
