// build/debug_barb.js — 巴巴罗萨逐日调试：打印战力比/进度/兵力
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
for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js'])
  vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
vm.runInContext('__exports = { S, G, C, GOALS, dayOf, fmtDate, warsOf, effOf, effInWar };', ctx);
const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C;
const warsOf = ctx.__exports.warsOf, effOf = ctx.__exports.effOf, effInWar = ctx.__exports.effInWar;
G.uiNewGame = () => {}; G.modal = () => {}; G.save = () => {}; G.showSwitch = () => {};
G.doPeace = wid => { const w = S.wars.get(wid); if (w) G.whitePeace(w, '双方达成和谈。'); };

const years = +(process.argv[2] || 8), diff = +(process.argv[3] || 2), pKey = process.argv[4] || '276';
G.seedWorld(); S.day = C.START_DAY; S.diff = diff;
S.aiAgg = [0.8, 1.0, 1.25][diff - 1]; S.aiProd = [1.0, 1.0, 1.12][diff - 1];
S.player = pKey; S.playerDead = false;
S.countries.get(pKey).isPlayer = true;   // 玩家加成必须显式给
S.pBonus = C.PLAYER_BONUS[diff - 1]; S.sel = pKey;

// 复刻 goal 模式的自动玩家：憋兵为主（纯看战争本身，不干扰）
const _wp = G.whitePeace.bind(G), _ax = G.annex.bind(G);
G.whitePeace = function (w, reason) { if (w.a === '276' && w.b === 'sov') console.log(`[战争结束] 白和 day${w.days}: ${reason} (pA=${w.pA.toFixed(2)} pB=${w.pB.toFixed(2)})`); return _wp(w, reason); };
G.annex = function (wk, lk, w) { if ((wk === '276' && lk === 'sov') || (wk === 'sov' && lk === '276')) console.log(`[战争结束] 吞并 day${w.days}: ${wk} 吃掉 ${lk}`); return _ax(wk, lk, w); };
function autoAct() {
  const atWar = warsOf(pc.key);
  // 生产/科研跟 AI 同策略
  S.playerPlan = G.aiPlan(pc);
  for (const w of atWar) {
    const their = w.a === pc.key ? w.pB : w.pA;
    const my = w.a === pc.key ? w.pA : w.pB;
    if (their - my > 0.6) { G.doPeace(w.id); return; }
  }
  if (atWar.length >= C.PLAYER_WAR_CAP || S.day < (pc.truceUntil || 0)) return;
  // 只补造厂造兵，不主动宣战（目标由脚本事件驱动）
  S.playerPlan = S.day % 30 < 25 ? { div: 0.7, fact: 0.2, res: 0.1 } : S.playerPlan;
}
const pc = S.countries.get(S.player);

let barbStart = null;
while (S.day < C.START_DAY + (years || 8) * 365) {
  S.day++;
  if (S.day % 7 === 0) G.aiTurn();
  G.checkEvents();
  G.productionDay();
  G.combatDay();
  G.aiSurrenderAll && G.aiSurrenderAll();
  // 每 7 天玩家生产决策（sim 的自动玩家）
  if (S.day % 15 === 0) autoAct();
  // 找到巴巴罗萨战争
  if (!barbStart) {
    for (const w of S.wars.values()) if (w.a === '276' && w.b === 'sov') { barbStart = w.id; break; }
  }
  if (barbStart) {
    const w = S.wars.get(barbStart);
    if (!w) break;
    if (w.days <= 200 && w.days % 20 === 0) {
      const A = S.countries.get('276'), B = S.countries.get('sov');
      const eA = effInWar(A, [w]), eB = effInWar(B, [w]);
      console.log(`day${w.days} 德军${Math.floor(A.army)} 苏军${Math.floor(B.army)} eA=${eA.toFixed(0)} eB=${eB.toFixed(0)} eA/eB=${(eA / eB).toFixed(3)} pA=${w.pA.toFixed(3)} pB=${w.pB.toFixed(3)}`);
    }
  }
}
console.log('== 结束 ==');
for (const w of S.wars.values()) if (w.a === '276' && w.b === 'sov') console.log('战争仍在，pA=' + w.pA.toFixed(2) + ' pB=' + w.pB.toFixed(2));
const g = S.countries.get('276'), u = S.countries.get('sov');
console.log(`德国 ${g ? g.name : '死亡'} 工业${g ? g.ind : '-'} 兵${g ? Math.floor(g.army) : '-'} | 苏联 ${u ? '存活 工业' + u.ind + ' 兵' + Math.floor(u.army) : '死亡'} | 德国征服: ${g ? (g.conquered || []).join(',') : '-'}`);
