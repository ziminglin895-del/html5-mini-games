// =====================================================================
// build/playtest.js — 无头玩家 playtest：让"自动玩家"真的打满一局
//
// 用法: node build/playtest.js [年数=8] [难度=2] [国家key=276] [策略]
//   策略: goal   = 目标猎人（优先打历史目标，打不过就憋兵）
//         aggro  = 扩张狂（打一切能打赢的邻国）
//         def    = 种田流（只防守不主动，靠事件推动）
//   例: node build/playtest.js 10 2 276 goal
//       node build/playtest.js 8 2 156 goal
//       node build/playtest.js 6 2 ita aggro
//
// 与 sim.js 共用同一份 src 逻辑，仅 stub DOM。确定性（无随机）。
// =====================================================================
const fs = require('fs'), path = require('path'), vm = require('vm');
const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

const sandbox = {
  window: { addEventListener() {}, removeEventListener() {} },
  document: { addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  requestAnimationFrame() {},
  console,
  setTimeout,
};
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);
for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js']) {
  vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
}
vm.runInContext('__exports = { S, G, C, GOALS, dayOf, fmtDate, warsOf, effOf };', ctx);
const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C, GOALS = ctx.__exports.GOALS;
const dayOf = ctx.__exports.dayOf, fmtDate = ctx.__exports.fmtDate;
const warsOf = ctx.__exports.warsOf, effOf = ctx.__exports.effOf;
G.uiNewGame = () => {}; G.save = () => {}; G.showSwitch = () => {};
// 事件弹窗：自动玩家=历史走向型玩家，一律自动「接受」——否则玩家选择事件（波兰战役/法国战役/
// 巴巴罗萨等）的 act() 永不执行，无头玩家线会跳过全部脚本战争，测试失真。拒绝路径由 test.js 断言 22 单独覆盖。
G.modal = (t, b, btns) => { if (btns && btns[0] && btns[0].f) btns[0].f(); };
// doPeace/doSurrender 定义在 ui.js（playtest 未加载），此处用引擎层 whitePeace 补齐
G.doPeace = wid => { const w = S.wars.get(wid); if (w) G.whitePeace(w, '双方达成和谈。'); };

// ---- 参数 ----
const years = +(process.argv[2] || 8);
const diff = +(process.argv[3] || 2);
const pKey = process.argv[4] || '276';
const strat = process.argv[5] || 'goal';

// ---- 开局 ----
G.seedWorld();
S.day = C.START_DAY; S.diff = diff;
S.aiAgg = [0.8, 1.0, 1.25][diff - 1];
S.aiProd = [1.0, 1.0, 1.12][diff - 1];
S.player = pKey; S.playerDead = false;
S.countries.get(pKey).isPlayer = true;   // 玩家加成必须显式给（newGame 里也是这么设的）
S.wars.clear(); S.warSeq = 0; S.news.length = 0; S.eventsDone.clear();
const pc = S.countries.get(pKey);
if (!pc) { console.error('国家不存在: ' + pKey); process.exit(1); }
pc.isPlayer = true;
S.pBonus = C.PLAYER_BONUS[diff - 1];
S.sel = pKey;

// ---- 自动玩家大脑（公共模块，test.js 共用；四线和恒 = 1 含 resv）----
const createAutoplayer = require('./autoplayer');
const auto = createAutoplayer({ S, G, C, GOALS, warsOf, effOf });
const goal = auto.goal;

// ---- 跑 ----
const end = dayOf(1936 + years, 1, 1);
const t0 = Date.now();
const log = [], warLog = []; const seen = new Set();
const MAJORS = [['276','德国'],['fra','法国'],['826','英国'],['sov','苏联'],['jap','日本'],['840','美国'],['ita','意大利'],['616','波兰'],['156','中国']];
const snap = () => {
  const parts = MAJORS.map(([k, name]) => { const c = S.countries.get(k); if (!c) return `${name}:✝`; return `${name}:${c.alive ? '🏭' + Math.floor(c.ind) + '💂' + Math.floor(c.army) : '✝'}`; }).join(' ');
  const alive = [...S.countries.values()].filter(c => c.alive);
  return `[${fmtDate(S.day)}] ${parts} | 活国${alive.length} 战争${S.wars.size}`;
};
let lastLog = S.day;
const ACT = 15;
while (S.day < end) {
  G.tick();
  if (S.day % ACT === 0 && !S.playerDead && pc.alive) { auto.autoPlan(strat); auto.autoAct(strat); }
  for (const n of S.news) if (!seen.has(n)) { seen.add(n); warLog.push(n); }
  if (S.day - lastLog >= 365) { lastLog = S.day; log.push(snap()); }
}
log.push(snap());

// ---- 结果 ----
const headline = `铁与火 playtest ${years}年 难度${diff} 玩家:${pc.name}(${pKey}) 策略:${strat}`;
console.log('\n' + '='.repeat(72));
console.log(headline);
console.log('='.repeat(72));
for (const line of log) console.log(line);
console.log('\n---- 战争/吞并/事件回放 ----');
for (const n of warLog) if (/🏆|征服了|宣战！|投降|参战|吞并|闪击|入侵|偷袭|登陆|爆发的/.test(n.text)) console.log(`  [${fmtDate(n.t)}] ${n.text}`);

console.log('\n---- 终局 ----');
const alive = [...S.countries.values()].filter(c => c.alive);
const empire = alive.slice().sort((a, b) => (b.ind * 3 + b.army) - (a.ind * 3 + a.army))[0];
console.log(`  世界霸主: ${empire ? empire.name + ` 🏭${Math.floor(empire.ind)} 💂${Math.floor(empire.army)} (占世界工业 ${(100 * empire.ind / alive.reduce((s, c) => s + c.ind, 0)).toFixed(1)}%)` : '无'}`);
console.log(`  存活国家: ${alive.length}/${S.countries.size}`);
if (!pc.alive) {
  console.log(`  玩家目标: ✝ ${pc.name} 已被征服`);
} else {
  const g = GOALS[pKey];
  if (g) {
    const done = g.targets.filter(t => (pc.conquered || []).includes(t));
    const left = g.targets.filter(t => !(pc.conquered || []).includes(t)).map(t => S.countries.get(t) ? S.countries.get(t).name : t);
    console.log(`  玩家目标: "${g.title}" ${done.length}/${g.targets.length} ${done.map(t => S.countries.get(t) ? S.countries.get(t).name : t).join('/')} 未达成:${left.join('/') || '无'} → ${done.length === g.targets.length ? '🎉 胜利!' : '未达成'}`);
  } else {
    console.log(`  沙盒模式: 无目标 | 🏭${Math.floor(pc.ind)} 💂${Math.floor(pc.army)}`);
  }
}
console.log(`  耗时: ${((Date.now() - t0) / 1000).toFixed(2)}s\n`);
