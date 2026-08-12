// =====================================================================
// build/debug_penalty.js — 诊断玩家德国 4/4 节奏（惩罚标定用）
// 逐年打印：玩家兵力/training/cap vs 法国/英国/苏联兵力 + 宣战动作
// 用法: node build/debug_penalty.js [年数=8] [难度=2]
// =====================================================================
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
vm.runInContext('__exports = { S, G, C, GOALS, dayOf, fmtDate, warsOf, effOf };', ctx);
const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C, GOALS = ctx.__exports.GOALS;
const dayOf = ctx.__exports.dayOf, fmtDate = ctx.__exports.fmtDate;
const warsOf = ctx.__exports.warsOf, effOf = ctx.__exports.effOf;
G.uiNewGame = () => {}; G.save = () => {}; G.showSwitch = () => {};
G.modal = (t, b, btns) => { if (btns && btns[0] && btns[0].f) btns[0].f(); };
G.doPeace = wid => { const w = S.wars.get(wid); if (w) G.whitePeace(w, '双方达成和谈。'); };

const years = +(process.argv[2] || 8);
const diff = +(process.argv[3] || 2);
const pKey = process.argv[4] || '276';
G.seedWorld();
S.day = C.START_DAY; S.diff = diff;
S.aiAgg = [0.8, 1.0, 1.25][diff - 1];
S.aiProd = [1.0, 1.0, 1.12][diff - 1];
S.player = pKey; S.playerDead = false;
S.countries.get(pKey).isPlayer = true;
S.wars.clear(); S.warSeq = 0; S.news.length = 0; S.eventsDone.clear();
const pc = S.countries.get(pKey);
S.pBonus = C.PLAYER_BONUS[diff - 1]; S.sel = pKey;

const createAutoplayer = require('./autoplayer');
const auto = createAutoplayer({ S, G, C, GOALS, warsOf, effOf });
const goal = auto.goal;

const end = dayOf(1936 + years, 1, 1);
const warLog = []; const seen = new Set();
const TARGETS = [['616', '波兰'], ['fra', '法国'], ['826', '英国'], ['sov', '苏联']];
const report = (tag) => {
  const parts = TARGETS.map(([k, name]) => {
    const c = S.countries.get(k);
    if (!c) return `${name}:✝`;
    const cap = Math.min(c.pop * (warsOf(k).length ? C.MAN_LIMIT_WAR : C.MAN_LIMIT), c.ind * C.EQ_LIMIT);
    return `${name}:💂${Math.floor(c.army)}/cap${Math.floor(cap)}${pc.conquered.includes(k) ? '✓' : ''}`;
  }).join(' ');
  const myCap = Math.min(pc.pop * (warsOf(pc.key).length ? C.MAN_LIMIT_WAR : C.MAN_LIMIT), pc.ind * C.EQ_LIMIT);
  console.log(`  [${fmtDate(S.day)}]${tag} 德:💂${Math.floor(pc.army)}+训${Math.floor(pc.training || 0)} cap${Math.floor(myCap)} 🏭${Math.floor(pc.ind)} | ${parts}`);
};
let lastR = S.day;
const ACT = 15;
report('开局');
while (S.day < end) {
  G.tick();
  if (S.day % ACT === 0 && !S.playerDead && pc.alive) { auto.autoPlan('goal'); auto.autoAct('goal'); }
  for (const n of S.news) if (!seen.has(n)) { seen.add(n); warLog.push(n); }
  if (S.day - lastR >= 365) { lastR = S.day; report(''); }
  if (pc.conquered.length >= 4 && !['logdone'] .includes(pc.conquered.length)) { /* noop */ }
}
report('终局');
console.log('\n---- 回放 ----');
for (const n of warLog) if (/🏆|征服了|宣战！|投降|闪击|入侵|偷袭/.test(n.text)) console.log(`  [${fmtDate(n.t)}] ${n.text}`);
const done = goal ? goal.targets.filter(t => (pc.conquered || []).includes(t)).length : 0;
console.log(`\n玩家 4/4: ${done}/${goal ? goal.targets.length : 0} | ${pc.alive ? '存活' : '✝ 已被征服'}`);
