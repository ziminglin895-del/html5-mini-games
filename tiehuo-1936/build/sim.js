// =====================================================================
// build/sim.js — 无头平衡仿真：Node 跑纯 AI 世界，验证数值与历史大方向
//
// 用法：node build/sim.js [年数=10] [难度=2] [玩家key=无(纯AI)]
//   例：node build/sim.js 12 3 sov     ← 12年 困难 玩家苏联
//        node build/sim.js 5 1         ← 5年 简单 纯AI
//
// 游戏逻辑与浏览器版共用同一份 src 代码，只是 stub 掉 DOM：
//   vm 沙箱注入 window/localStorage/document 空壳 → 跑 main/combat/ai/events
//   游戏无随机数（确定性），同参数永远产出同一世界线 → 调参即对比世界线
// =====================================================================

const fs = require('fs'), path = require('path'), vm = require('vm');

const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

// ---- 沙箱：浏览器 API 空壳 ----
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
// const 声明在 vm 脚本作用域里，需显式导出到沙箱全局
vm.runInContext('__exports = { S, G, C, GOALS, dayOf, fmtDate, EVENTS, warsOf, effOf };', ctx);
const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C;
const GOALS = ctx.__exports.GOALS;
const dayOf = ctx.__exports.dayOf, fmtDate = ctx.__exports.fmtDate, EVENTS = ctx.__exports.EVENTS;
const warsOf = ctx.__exports.warsOf, effOf = ctx.__exports.effOf;
// 仿真不需要 DOM 弹窗
G.uiNewGame = () => {};
// 玩家模式：自动「接受」历史事件（否则玩家选择事件的 act() 永不执行，脚本战争被跳过，玩家线失真）
G.modal = (t, b, btns) => { if (btns && btns[0] && btns[0].f) btns[0].f(); };
G.save = () => {};
G.showSwitch = () => {};

// ---- 参数 ----
const years = +(process.argv[2] || 10);
const diff = +(process.argv[3] || 2);
const playerKey = process.argv[4] || null;

// 观察的强国（key → 中文名）
const MAJORS = [['276','德国'],['fra','法国'],['826','英国'],['sov','苏联'],['jap','日本'],
                ['840','美国'],['ita','意大利'],['616','波兰'],['156','中国']];

// ---- 快照 ----
function snap(day) {
  const parts = MAJORS.map(([k, name]) => {
    const c = S.countries.get(k);
    if (!c) return `${name}:✝`;
    return `${name}:${c.alive ? '🏭' + Math.floor(c.ind) + '💂' + Math.floor(c.army) : '✝'}`;
  }).join(' ');
  const alive = [...S.countries.values()].filter(c => c.alive);
  const top = alive.slice().sort((a, b) => b.ind - a.ind)[0];
  const topA = alive.slice().sort((a, b) => b.army - a.army)[0];
  return `[${fmtDate(day)}] ${parts} | 活国${alive.length} 战争${S.wars.size} | 最强工业:${top ? top.name + Math.floor(top.ind) : '-'} 最强兵力:${topA ? topA.name + Math.floor(topA.army) : '-'}`;
}

// ---- 跑 ----
G.seedWorld();
S.day = C.START_DAY;
S.diff = diff;
S.aiAgg = [0.8, 1.0, 1.25][diff - 1];
S.aiProd = [1.0, 1.0, 1.12][diff - 1];
S.player = playerKey;
S.playerDead = false;
S.wars.clear(); S.warSeq = 0; S.news.length = 0; S.eventsDone.clear();
if (playerKey) {
  const pc = S.countries.get(playerKey);
  if (!pc) { console.error('玩家国家不存在: ' + playerKey); process.exit(1); }
  pc.isPlayer = true;
  S.pBonus = C.PLAYER_BONUS[diff - 1];
  S.sel = playerKey;
}

const playerName = playerKey && S.countries.get(playerKey) ? S.countries.get(playerKey).name : null;
const end = dayOf(1936 + years, 1, 1);
const t0 = Date.now();
const log = [];
const warLog = [];   // 全部战争/吞并新闻（S.news 只留 40 条，按对象去重捕获防截断）
const seen = new Set();
// 玩家模式接公共自动玩家大脑（与 playtest/test 共用）：否则玩家永不宣战、姿态恒 hold、line 在深处停滞
const auto = playerKey ? require('./autoplayer')({ S, G, C, GOALS, warsOf, effOf }) : null;
const strat = process.argv[5] || 'goal';
let lastLog = S.day;
log.push(snap(S.day));
while (S.day < end) {
  G.tick();
  if (auto && S.day % C.AI_TICK === 0 && !S.playerDead && S.countries.get(playerKey).alive) {
    auto.autoPlan(strat);
    auto.autoAct(strat);
    // 可选生产分配覆盖（模拟不同打法）在 autoPlan 之后生效
    if (process.env.PLAN) {
      const [d, f, r] = process.env.PLAN.split(',').map(Number);
      S.playerPlan = { div: d, fact: f, res: r };
    }
  }
  for (const n of S.news) if (!seen.has(n)) { seen.add(n); warLog.push(n); }
  if (S.day - lastLog >= 180) { lastLog = S.day; log.push(snap(S.day)); }
}
const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
log.push(snap(S.day));

// ---- 结果 ----
const headline = `铁与火1936 平衡仿真 ${years}年 难度${diff}${playerName ? ' 玩家:' + playerName : ' 纯AI'}`;
console.log('\n' + '='.repeat(72));
console.log(headline);
console.log('='.repeat(72));
for (const line of log) console.log(line);

// ---- 吞并轨迹（战争/吞并/事件，跳过科技噪音） ----
console.log('\n---- 战争/吞并/事件回放 ----');
for (const n of warLog) if (/🏆|征服了|宣战！|投降|参战|吞并|闪击|入侵|偷袭|登陆|爆发的/.test(n.text)) console.log(`  [${fmtDate(n.t)}] ${n.text}`);

// ---- 终局判定 ----
console.log('\n---- 终局 ----');
const alive = [...S.countries.values()].filter(c => c.alive);
const empire = alive.slice().sort((a, b) => (b.ind * 3 + b.army) - (a.ind * 3 + a.army))[0];
console.log(`  世界霸主: ${empire ? empire.name + ` 🏭${Math.floor(empire.ind)} 💂${Math.floor(empire.army)} 👥${Math.floor(empire.pop)} (占世界工业 ${(100 * empire.ind / alive.reduce((s, c) => s + c.ind, 0)).toFixed(1)}%)` : '无'}`);
console.log(`  存活国家: ${alive.length}/${S.countries.size}  累计宣战: ${S.warSeq}`);
const eventsFired = S.eventsDone.size;
console.log(`  事件触发: ${eventsFired}/${EVENTS.length}`);
// 玩家目标判定（目标模式）
if (playerKey) {
  const pc = S.countries.get(playerKey);
  if (!pc || !pc.alive) {
    console.log(`  玩家目标: ✝ ${playerName} 已被征服（playerDead=${S.playerDead}）`);
  } else {
    const g = GOALS[playerKey];
    if (g) {
      const done = g.targets.filter(t => (pc.conquered || []).includes(t));
      const left = g.targets.filter(t => !(pc.conquered || []).includes(t)).map(t => S.countries.get(t) ? S.countries.get(t).name : t);
      console.log(`  玩家目标: "${g.title}" ${done.length}/${g.targets.length}（${done.join('/') || '无'}）未达成:${left.join('/') || '无'} → ${done.length === g.targets.length ? '🎉 胜利达成!' : '未达成'}`);
    } else {
      console.log(`  沙盒模式: ${playerName} 无目标`);
    }
  }
}
console.log(`  耗时: ${elapsed}s\n`);
