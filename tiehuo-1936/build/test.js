// =====================================================================
// build/test.js — 验收硬断言（plan 验收测试 1-10）
// 用法：node build/test.js
// 每个测试独立 vm 上下文（防状态污染）；断言失败 → 报错 + 非零退出。
// 游戏确定性（无随机），同代码必然全绿或全红——失败即 bug 或需调 config。
// =====================================================================

const fs = require('fs'), path = require('path'), vm = require('vm');
const readSrc = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const createAutoplayer = require('./autoplayer');

// ---- 测试框架 ----
let passed = 0, failed = 0;
function ok(cond, name, detail) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name} ${detail ? '—— ' + detail : ''}`); }
}

// 独立 vm 上下文：真实 localStorage（测存档往返）、静默 console
function fresh(opts = {}) {
  const store = {};
  const sandbox = {
    window: { addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {} },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = v; },
      removeItem: k => { delete store[k]; },
    },
    requestAnimationFrame() {},
    console: { log() {}, error() {}, warn() {} },
    setTimeout,
  };
  sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const f of ['config.js', 'data.js', 'main.js', 'war.js', 'combat.js', 'ai.js', 'events.js']) {
    vm.runInContext(readSrc(f), ctx, { filename: 'src/' + f });
  }
  vm.runInContext('__exports = { S, G, C, GOALS, MAJOR_GATE, dayOf, fmtDate, warsOf, SAVE_KEY, SEA_ADJ };', ctx);
  const S = ctx.__exports.S, G = ctx.__exports.G, C = ctx.__exports.C;
  const GOALS = ctx.__exports.GOALS, MAJOR_GATE = ctx.__exports.MAJOR_GATE;
  const dayOf = ctx.__exports.dayOf, warsOf = ctx.__exports.warsOf, SAVE_KEY = ctx.__exports.SAVE_KEY;
  const fmtDate = ctx.__exports.fmtDate;
  const SEA_ADJ = ctx.__exports.SEA_ADJ;
  G.seedWorld();
  S.day = C.START_DAY; S.diff = 2;
  S.pBonus = C.PLAYER_BONUS[1]; S.aiAgg = 1.0; S.aiProd = 1.0;
  S.player = null; S.playerDead = false; S.victoryShown = false;
  S.wars.clear(); S.warSeq = 0; S.news.length = 0; S.eventsDone.clear(); S.powerHist = [];
  G.uiNewGame = () => {};   // ui.js 未加载，桩掉（G.save 用 main.js 真实现，测存档往返）
  G.showSwitch = () => {};
  G.modal = opts.modal || (() => {});
  return { S, G, C, GOALS, MAJOR_GATE, dayOf, fmtDate, warsOf, SAVE_KEY, SEA_ADJ, store };
}

// 存档投影快照（排除运行时字段：powerHist/warn/uiDirty/hitDirty/sel/isPlayer/garrison）
function snapS(S) {
  const cs = [...S.countries.values()].map(c => ({
    key: c.key, ind: c.ind, army: c.army, pop: c.pop, tw: c.tw, ti: c.ti, tl: c.tl, alive: c.alive,
    assimGain: c.assimGain, truceUntil: c.truceUntil, truce: c.truce, mobUntil: c.mobUntil, research: c.research,
    armyFloat: c.armyFloat, factFloat: c.factFloat, indFloat: c.indFloat,
    startArmy: c.startArmy, startInd: c.startInd, conquered: c.conquered,
    neigh: [...(c.neigh || [])].sort(), equip: c.equip, supply: c.supply,
    training: c.training || 0, trainingFloat: c.trainingFloat || 0,
  })).sort((a, b) => (a.key < b.key ? -1 : 1));
  const ws = [...S.wars.values()].map(w => ({
    id: w.id, a: w.a, b: w.b, line: w.line, commitA: w.commitA, commitB: w.commitB,
    postureA: w.postureA, postureB: w.postureB, readA: w.readA, readB: w.readB,
    days: w.days, lastContact: w.lastContact, aStart: w.aStart, bStart: w.bStart,
    surpriseSide: w.surpriseSide, surpriseUntil: w.surpriseUntil,
  })).sort((a, b) => a.id - b.id);
  return JSON.stringify({
    day: S.day, diff: S.diff, warSeq: S.warSeq,
    playerPlan: S.playerPlan, eventChoices: S.eventChoices,
    countries: cs, wars: ws,
  });
}

// 跑 N 天（tick 循环）
const runDays = (S, G, days) => { for (let i = 0; i < days; i++) G.tick(); };

// =====================================================================
// 测试 1：存档往返等价（newGame→跑→save→reset→load→深比较）
// =====================================================================
{
  console.log('\n[1] 存档往返等价');
  const { S, G, C, store, SAVE_KEY } = fresh();
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  runDays(S, G, 200);                    // 200 天：research/生产浮点/邻接全都在动
  // 强制一场战争跑 10 天，让 war 全字段（line/commit/read/lastContact）变化
  G.declareWar('276', '616', true);
  runDays(S, G, 10);
  const before = snapS(S);
  G.save();
  const savedStr = store[SAVE_KEY];
  ok(savedStr && savedStr.length > 100, 'save 写入 localStorage');
  // 破坏内存再 load（验证 load 从存档恢复，而非内存残留）
  S.day = 999999; S.playerPlan = { div: 1, fact: 0, res: 0, resv: 0 };
  S.wars.clear();
  const loaded = G.load();
  ok(loaded === true, 'load 返回 true');
  const after = snapS(S);
  ok(before === after, 'save→load 全量深比较一致',
    `before ${before.length} 字符 / after ${after.length} 字符${before === after ? '' : '\n  前后差异：' + diffPreview(before, after)}`);
}

function diffPreview(a, b) {
  const i = firstDiff(a, b);
  return `位置${i}: 前「${a.slice(Math.max(0, i - 40), i + 40)}」 后「${b.slice(Math.max(0, i - 40), i + 40)}」`;
}
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
}

// =====================================================================
// 测试 2：预算恒等（4 线和恒 = 1，引擎不静默缩放、不改玩家计划）
// =====================================================================
{
  console.log('\n[2] 预算恒等');
  const { S, G } = fresh();
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  const plan0 = JSON.stringify(S.playerPlan);
  let bad = 0;
  for (let i = 0; i < 30; i++) {
    G.tick();
    for (const c of S.countries.values()) {
      if (!c.alive) continue;
      const p = G.aiPlan(c);
      if (Math.abs(p.div + p.fact + p.res + p.resv - 1) > 1e-6) bad++;
    }
    const pp = S.playerPlan;
    if (Math.abs(pp.div + pp.fact + pp.res + pp.resv - 1) > 1e-6) bad++;
  }
  ok(bad === 0, '30 天内所有活国 aiPlan 与 playerPlan 四线和 = 1', bad ? `${bad} 次越界` : '');
  ok(JSON.stringify(S.playerPlan) === plan0, '引擎不改写玩家生产计划');
  // 防呆：塞一个总超 1 的破计划，引擎不崩、不产生 NaN
  S.playerPlan = { div: 0.5, fact: 0.5, res: 0.5, resv: 0.5 };
  G.tick();
  const c = S.countries.get('276');
  ok(Number.isFinite(c.ind) && Number.isFinite(c.army), '破计划不产生 NaN');
  S.playerPlan = { div: 0.35, fact: 0.3, res: 0.25, resv: 0.1 };
}

// =====================================================================
// 测试 3：战线回推（反单调硬门）——推到 0.5 → 打空补给+压低战备 → 60 天内回退
// =====================================================================
{
  console.log('\n[3] 战线回推（反单调硬门）');
  const { S, G, C } = fresh();
  const A = S.countries.get('276'), B = S.countries.get('616');
  G.declareWar('276', '616', true);
  const w = [...S.wars.values()][0];
  // 推到 line ≥ 0.5（德国 80/45 vs 波兰 30/12，应占优）
  let guard = 0;
  while (w.line < 0.5 && guard < 250 && S.wars.has(w.id)) { G.tick(); guard++; }
  ok(w.line >= 0.5, '德国推进到 line≥0.5', `line=${w.line.toFixed(3)} (${guard} 天)`);
  if (w.line >= 0.5) {
    const startLine = w.line;
    // 打空德国补给 + 压低战备（每日零化，模拟补给线崩溃）
    let minLine = w.line;
    let ended = false;
    for (let i = 0; i < 60 && S.wars.has(w.id); i++) {
      G.tick();
      if (!S.wars.has(w.id)) { ended = true; break; }
      A.supply = 0; w.readA = Math.min(w.readA, 0.2);
      minLine = Math.min(minLine, w.line);
    }
    ok(minLine < startLine * 0.9, '补给崩溃后战线回退', `start=${startLine.toFixed(3)} → min=${minLine.toFixed(3)}${ended ? '（战争已结束）' : ''}`);
  }
}

// =====================================================================
// 测试 4：战争时长（2:1 投入 → 快速决出不死锁）
// =====================================================================
{
  console.log('\n[4] 战争时长（2:1 碾压快速决出）');
  const { S, G } = fresh();
  G.declareWar('276', '616', true);   // 德国 vs 波兰：~2.7:1 有效战力
  const start = S.day;
  let days = 0;
  while (S.wars.size > 0 && days < 500) { G.tick(); days++; }
  const winner = S.countries.get('616');
  ok(S.wars.size === 0, '战争在 500 天内决出', S.wars.size ? `仍剩 ${S.wars.size} 场` : '');
  ok(days >= 30 && days <= 120, `2:1 碾压 30–120 天决出（实际 ${days} 天）`, days < 30 ? '太快（秒杀无战争感）' : (days > 120 ? '太慢/死锁' : ''));
  ok(!winner, '波兰被德国征服（胜利方正确）');
}

// =====================================================================
// 测试 5：事件守卫（吞目标后无幽灵事件 / 灭苏后无巴巴罗萨 / 拒绝慕尼黑→捷克存活）
// =====================================================================
{
  console.log('\n[5] 事件守卫');
  // 5a 吞波兰 → 1939.9.1 无「波兰战役」战争、事件记入 eventsDone
  {
    const { S, G, dayOf, warsOf } = fresh();
    S.day = dayOf(1939, 6, 1);
    G.scriptAnnex('276', '616');
    for (let i = 0; i < 120; i++) G.tick();   // 越过 1939.9.1
    const atWar = warsOf('276').some(w => w.a === '616' || w.b === '616');
    ok(!atWar, '吞波兰后无 276-616 战争', atWar ? '仍存在战争' : '');
    ok(S.eventsDone.has('poland'), '波兰战役事件记入 eventsDone（静默跳过）');
    // 德国应能正常继承波兰邻接（动态邻接）：吞波后邻苏联
    const g = S.countries.get('276');
    ok(g && g.neigh.includes('sov'), '吞波兰后德国邻接含苏联（动态邻接生效）');
  }
  // 5b 灭苏联 → 无巴巴罗萨
  {
    const { S, G, dayOf, warsOf } = fresh();
    S.day = dayOf(1941, 5, 1);
    G.scriptAnnex('276', 'sov');
    for (let i = 0; i < 60; i++) G.tick();     // 越过 1941.6.22
    const atWar = warsOf('276').some(w => w.a === 'sov' || w.b === 'sov');
    ok(!atWar, '灭苏后无巴巴罗萨战争');
    ok(S.eventsDone.has('barbarossa'), '巴巴罗萨事件静默跳过并记入');
  }
  // 5c 玩家德国拒绝慕尼黑 → 捷克存活且开战（非吞并）
  {
    const { S, G } = fresh({ modal: (t, b, btns) => { btns[btns.length - 1].f(); } });
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    for (let i = 0; i < 1004; i++) G.tick();   // 到慕尼黑日（day 1003）
    const cze = S.countries.get('cze');
    const atWar = [...S.wars.values()].some(w => (w.a === '276' && w.b === 'cze') || (w.a === 'cze' && w.b === '276'));
    ok(cze && cze.alive, '拒绝慕尼黑 → 捷克存活', cze ? '' : '捷克已被吞并');
    ok(atWar, '拒绝慕尼黑 → 德国对捷克宣战', atWar ? '' : '未宣战（事件未按偏离走）');
    ok(S.eventChoices['munich'] === 'refuse', '拒绝选择记录进 S.eventChoices');
  }
}

// =====================================================================
// 测试 6：地理合法（逐日采样，终点往往无活跃战争）
// =====================================================================
{
  console.log('\n[6] 地理合法');
  const { S, G } = fresh();
  let bad = 0, total = 0;
  for (let i = 0; i < 1095; i++) {        // 3 年逐日采样
    G.tick();
    for (const w of S.wars.values()) {
      total++;
      const A = S.countries.get(w.a), B = S.countries.get(w.b);
      if (!A || !B || !A.neigh.includes(w.b)) bad++;
    }
  }
  ok(bad === 0, `全部战争双方邻接（${total} 场采样）`, bad ? `${bad} 场非法` : '');
}

// =====================================================================
// 测试 7：科技数年（Σcosts /(majorIP×0.88×0.3) ≥ 1000 天）
// =====================================================================
{
  console.log('\n[7] 科技数年');
  const { C } = fresh();
  const total = C.RESEARCH.w.costs.reduce((a, b) => a + b, 0)
    + C.RESEARCH.i.costs.reduce((a, b) => a + b, 0)
    + C.RESEARCH.l.costs.reduce((a, b) => a + b, 0);
  const days = total / (80 * 0.88 * 0.3);
  ok(days >= 1000, `科研总成本需 ≥1000 天点满（实际 ${Math.round(days)} 天，总成本 ${total} IP）`);
}

// =====================================================================
// 测试 8：工业增速（3 年无征服 → 主要国家 ind 增长 ≤ 60%）
// =====================================================================
{
  console.log('\n[8] 工业增速 ≤60%/3年');
  const { S, G } = fresh();
  runDays(S, G, 1095);
  const MAJORS = ['276', 'fra', '826', 'sov', '840', 'jap'];
  let bad = 0, checked = 0;
  for (const k of MAJORS) {
    const c = S.countries.get(k);
    if (!c || !c.alive) continue;
    if ((c.conquered || []).length > 0) continue;   // 有征服不算「有机增长」
    checked++;
    const grow = (c.ind - c.startInd) / c.startInd;
    if (grow > 0.60) { bad++; console.log(`    ${c.name} 增长 ${(grow * 100).toFixed(0)}%（超标）`); }
  }
  ok(bad === 0, `无征服主要国 3 年工业增长 ≤60%（检查 ${checked} 国）`, bad ? `${bad} 国超标` : '');
}

// =====================================================================
// 测试 9：休战可见（吞并 180 / 有限和平 90 / 白和 60）
// =====================================================================
{
  console.log('\n[9] 休战可见');
  // 吞并 → 180
  {
    const { S, G, C } = fresh();
    G.declareWar('276', '616', true);
    runDays(S, G, 5);
    G.annex('276', '616', [...S.wars.values()][0]);
    const g = S.countries.get('276');
    ok(g.truceUntil === S.day + C.TRUCE_DAYS, `吞并休战 ${C.TRUCE_DAYS} 天`, `truceUntil=${g.truceUntil} day=${S.day}`);
  }
  // 有限和平 → 90 天 per-pair 休战（不写全局 truceUntil）
  {
    const { S, G, C } = fresh();
    G.declareWar('276', 'fra', true);
    runDays(S, G, 5);
    G.limitedPeace([...S.wars.values()][0], '测试');
    const g = S.countries.get('276'), f = S.countries.get('fra');
    ok(g.truce && g.truce['fra'] === S.day + C.LIM_TRUCE_DAYS && f.truce && f.truce['276'] === S.day + C.LIM_TRUCE_DAYS,
      `有限和平休战 ${C.LIM_TRUCE_DAYS} 天（per-pair 双方）`, `g.truce.fra=${g.truce && g.truce['fra']} f.truce.276=${f.truce && f.truce['276']} day=${S.day}`);
    ok(!g.truceUntil, '有限和平不写全局 truceUntil（和 A 停战不影响宣 B）');
  }
  // 白和 → 60 天 per-pair
  {
    const { S, G, C } = fresh();
    G.declareWar('jap', '156', true);
    runDays(S, G, 5);
    G.whitePeace([...S.wars.values()][0], '测试');
    const j = S.countries.get('jap'), c = S.countries.get('156');
    ok(j.truce && j.truce['156'] === S.day + C.WHITE_TRUCE && c.truce && c.truce['jap'] === S.day + C.WHITE_TRUCE,
      `白和休战 ${C.WHITE_TRUCE} 天（per-pair 双方）`);
  }
}

// =====================================================================
// 测试 10：目标继承（第三国吞目标国 → 玩家征服第三国 → 目标入账）
// =====================================================================
{
  console.log('\n[10] 目标继承');
  const { S, G, GOALS } = fresh();
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  const targets = GOALS['276'].targets;
  const fra = targets.find(t => t === 'fra');
  ok(!!fra, '德国历史目标含法国');
  if (fra) {
    G.scriptAnnex('616', 'fra');            // 波兰吞法国
    G.declareWar('276', '616', true);       // 玩家德国征伐波兰
    G.annex('276', '616', [...S.wars.values()][0]);
    const g = S.countries.get('276');
    ok(g.conquered.includes('fra'), '玩家征服波兰后继承被吞目标（法国入账）',
      `conquered=${JSON.stringify(g.conquered)}`);
  }
}

// =====================================================================
// 测试 11：姿态方向性（P0-1 硬门：撤退必须回撤、守势几乎不推）
// 构造：德国 vs 波兰，占优方德国固定四种姿态各跑 60 天，比较 line 净变化
// =====================================================================
{
  console.log('\n[11] 姿态方向性（attack/hold/defend/retreat）');
  function posture60(posture) {
    const { S, G } = fresh();
    S.countries.get('276').isPlayer = true;   // 隔离 AI，纯姿态对比
    S.countries.get('616').isPlayer = true;
    G.declareWar('276', '616', true);
    const w = [...S.wars.values()][0];
    w.postureA = posture;
    const l0 = w.line;
    for (let i = 0; i < 60 && S.wars.has(w.id); i++) G.tick();
    return { dLine: w.line - l0 };
  }
  const a = posture60('attack'), h = posture60('hold'), d = posture60('defend'), r = posture60('retreat');
  ok(a.dLine > 0.4, `attack 全力推进（60 天 +${a.dLine.toFixed(2)}）`);
  ok(h.dLine > 0.1 && h.dLine < a.dLine * 0.8, `hold 缓慢推进但慢于 attack（hold ${h.dLine.toFixed(2)} vs attack ${a.dLine.toFixed(2)}）`);
  ok(Math.abs(d.dLine) < 0.15, `defend 几乎不推进（60 天 ${d.dLine.toFixed(2)}）——守势不能主动拿正常攻城进度`);
  ok(r.dLine < -0.2, `retreat 强制回撤（60 天 ${r.dLine.toFixed(2)}）——P0-1 反向硬门：战力占优也回撤`);
  // 撤退保兵 + 战备恢复（隔离生产，纯损耗对比）
  function lossRun(posture) {
    const { S, G } = fresh();
    S.countries.get('276').isPlayer = true;
    S.countries.get('616').isPlayer = true;
    S.playerPlan = { div: 0, fact: 0, res: 0, resv: 1 };   // 隔离生产，只看损耗
    G.declareWar('276', '616', true);
    const w = [...S.wars.values()][0];
    const A = S.countries.get('276');
    w.postureA = posture; w.readA = 0.5; w.commitA = 45;
    const a0 = A.army, r0 = w.readA;
    for (let i = 0; i < 60 && S.wars.has(w.id); i++) G.tick();
    return { dArmy: A.army - a0, dRead: w.readA - r0 };
  }
  const att = lossRun('attack'), ret = lossRun('retreat');
  ok(ret.dRead > 0.2, `撤退中战备恢复（+${ret.dRead.toFixed(2)}；attack 为 ${att.dRead.toFixed(2)}，攻不恢复）`);
  ok(ret.dArmy > att.dArmy + 3, `撤退兵力损耗远低于进攻（退 ${ret.dArmy.toFixed(1)} 师 vs 攻 ${att.dArmy.toFixed(1)} 师）`);
}

// =====================================================================
// 测试 12：军需约束（P0-2 修复：补给是硬约束，军队不高速膨胀）
// 构造：德国吞波法后 300 师攻苏联（苏联经济挡一口吞），玩家式 10% 军需生产
// 校准结论：合理经济下生产覆盖损耗（120 天 +7%），不再出现旧 bug 的爆炸式增长
// =====================================================================
{
  console.log('\n[12] 军需约束（补给硬约束 + 军队不膨胀）');
  const { S, G, C } = fresh();
  G.scriptAnnex('276', '616');            // 吞波兰（继承苏联邻接）
  G.scriptAnnex('276', 'fra');            // 吞法国（历史线）
  const A = S.countries.get('276'), B = S.countries.get('sov');
  A.army = 300; A.startArmy = 300;
  B.army = 200; B.startArmy = 200;
  B.ind = 280; B.startInd = 280;          // 苏联经济 > 德国×2 → 德国一口吞不下
  A.supply = A.ind * C.SUPPLY_LIMIT; A.equip = A.ind * C.EQ_LIMIT;
  B.supply = B.ind * C.SUPPLY_LIMIT; B.equip = B.ind * C.EQ_LIMIT;
  G.aiPlan = () => ({ div: 0.35, fact: 0.3, res: 0.25, resv: 0.1 });   // 玩家式 10% 军需
  G.declareWar('276', 'sov', true);
  const w = [...S.wars.values()][0];
  const sup0 = A.supply, army0 = A.army;
  for (let i = 0; i < 120 && S.wars.has(w.id); i++) G.tick();
  const supDrop = (sup0 - A.supply) / sup0;
  // 断言 0.15 而非 0.5：WAR_PACE=0.3 放慢推进后，1.5:1 优势 120 天推不深（深入惩罚兜底），补给温和净降 21%——
  // 净降已证明「消耗 > 军需产出回补」（补给是硬约束，不能无限打）；0.5 是旧引擎快速推进时代的阈值。加大兵力会推到底 limitedPeace（赔款补回补给）反而测不出。
  ok(supDrop > 0.15, `大规模进攻烧穿补给：120 天补给存量 ${sup0.toFixed(0)} → ${A.supply.toFixed(0)}（下降 ${(supDrop * 100).toFixed(0)}%，消耗 > 军需产出回补）`);
  const grow = (A.army - army0) / army0;
  ok(grow < 0.15, `战时军队不高速膨胀：120 天净增 ${(grow * 100).toFixed(0)}%（旧 bug 266 天 +273% 爆炸）`, grow < 0 ? '净负' : '');
}

// =====================================================================
// 测试 13：难度披露（P0-3 修复：普通/困难无隐藏作弊，简单保留 +45% 并展示）
// =====================================================================
{
  console.log('\n[13] 难度披露（普通无作弊 / 简单保留 +45%）');
  const { S, G, C } = fresh();
  G.newGame('276', 2);
  ok(S.pBonus === 1, '普通难度玩家倍率 = 1（无隐藏作弊）', `实际 ${S.pBonus}`);
  G.newGame('276', 3);
  ok(S.pBonus === 1, '困难难度玩家倍率 = 1（靠 aiAgg/aiProd 区分）', `实际 ${S.pBonus}`);
  G.newGame('276', 1);
  ok(S.pBonus === 1.45, '简单难度保留 +45% 指挥辅助（UI 披露）', `实际 ${S.pBonus}`);
  ok(C.PLAYER_BONUS[0] === 1.45 && C.PLAYER_BONUS[1] === 1 && C.PLAYER_BONUS[2] === 1,
    'PLAYER_BONUS = [1.45, 1.0, 1.0]（只有简单有加成）');
}

// =====================================================================
// 测试 14-17：世界线稳健性（P1-3）
// 公共辅助：跑 N 年世界（纯 AI 或自动玩家介入），记录所有宣战对
// =====================================================================
function runWorld(years, opts = {}) {
  const f = fresh();
  const { S, G, C, GOALS, warsOf, dayOf } = f;
  const dec = [];
  const rw = G.declareWar, sw = G.scriptWar;
  G.declareWar = function (ak, bk, ...r) { const ok = rw.call(this, ak, bk, ...r); if (ok) dec.push([ak, bk]); return ok; };
  G.scriptWar = function (ak, bk, ...r) { const w = sw.call(this, ak, bk, ...r); if (w) dec.push([ak, bk]); return w; };
  let auto = null;
  if (opts.player) {
    S.player = opts.player;
    S.countries.get(opts.player).isPlayer = true;
    S.pBonus = C.PLAYER_BONUS[1];
    auto = createAutoplayer({ S, G, C, GOALS, warsOf, effOf: c => G.powerOf(c) });
  }
  const end = dayOf(1936 + years, 1, 1);
  while (S.day < end) {
    G.tick();
    if (auto && S.day % 15 === 0) {
      const pc = S.countries.get(opts.player);
      if (pc && pc.alive) { auto.autoPlan(opts.strat); auto.autoAct(opts.strat); }
    }
  }
  return { S, G, C, GOALS, warsOf, SEA_ADJ: f.SEA_ADJ, dec };
}

// 测试 14：同阵营不互殴（纯 AI 线 + 玩家介入线都检查）
{
  console.log('\n[14] 同阵营不互殴');
  function checkCamp(label, res) {
    let bad = 0, total = 0;
    for (const [a, b] of res.dec) {
      const A = res.S.countries.get(a), B = res.S.countries.get(b);
      if (!A || !B) continue;
      total++;
      if (A.ideo === B.ideo && !(A.rivals || []).includes(b) && !(B.rivals || []).includes(a)) bad++;
    }
    ok(bad === 0, `${label}：无同阵营互殴（检查 ${total} 场宣战）`, bad ? `${bad} 场同阵营` : '');
  }
  checkCamp('纯 AI 8 年', runWorld(8));
  checkCamp('玩家德国线 8 年', runWorld(8, { player: '276', strat: 'goal' }));
}

// 测试 15：日本不轻易吞美（跨海体量门槛 SEA_BODY_MULT 1.5 → 需 3:1 体量，美国工业压不住）
{
  console.log('\n[15] 日本不吞美（跨海体量门槛）');
  function japNoUSA(label, res) {
    const jap = res.S.countries.get('jap');
    const took = jap && jap.conquered && jap.conquered.includes('840');
    ok(!took, `${label}：日本未吞并美国`, took ? '日本征服了美国' : '');
  }
  japNoUSA('纯 AI 10 年', runWorld(10));
  japNoUSA('玩家德国线 8 年', runWorld(8, { player: '276', strat: 'goal' }));
}

// 测试 16：岛国战争不占槽位（海路战争有界重开，avoid 240 天 + SEA_TRUCE 180 生效）
{
  console.log('\n[16] 岛国战争有界（防无限重开）');
  const res = runWorld(10);
  const seaPairs = new Set(res.SEA_ADJ.map(p => p[0] + '|' + p[1]));
  const counts = {};
  for (const [a, b] of res.dec) {
    if (seaPairs.has(a + '|' + b) || seaPairs.has(b + '|' + a)) {
      const k = [a, b].sort().join('-');
      counts[k] = (counts[k] || 0) + 1;
    }
  }
  const vals = Object.values(counts);
  const max = vals.length ? Math.max(...vals) : 0;
  ok(max <= 4, `岛国战争有界：${vals.length} 对海路战争，单对最多 ${max} 次（avoid 240 天 + 海路休战 180 天生效，10 年单对 ≤4 次即有界非无限）`, `${JSON.stringify(counts)}`);
}

// 测试 17：玩家介入线不崩（德/中/日/美各 4 年：无 NaN、预算恒等、无异常复活）
{
  console.log('\n[17] 玩家介入线不崩（德/中/日/美）');
  for (const [pk, name] of [['276', '德国'], ['156', '中国'], ['jap', '日本'], ['840', '美国']]) {
    const res = runWorld(4, { player: pk, strat: 'goal' });
    const S = res.S;
    let nan = 0;
    for (const c of S.countries.values()) {
      if (![c.ind, c.army, c.pop, c.equip, c.supply, c.armyFloat, c.factFloat].every(Number.isFinite)) nan++;
    }
    ok(nan === 0, `${name}(${pk}) 4 年无 NaN`);
    const pp = S.playerPlan;
    ok(Math.abs(pp.div + pp.fact + pp.res + pp.resv - 1) < 1e-9, `${name} 四线预算恒 = 1（${pp.div}/${pp.fact}/${pp.res}/${pp.resv}）`, `和 = ${(pp.div + pp.fact + pp.res + pp.resv).toFixed(3)}`);
  }
}

// =====================================================================
// 测试 18：多线超编 + 增兵不降（P0-2 硬门：任意时刻总投入 ≤ 可用师）
// =====================================================================
{
  console.log('\n[18] 多线超编 + 增兵不降');
  const { S, G } = fresh();
  const A = S.countries.get('276');
  A.army = 45; A.startArmy = 45; A.conquered = [];   // 45 师德国，无驻军 → 可用师 45
  A.isPlayer = true;                                  // 战争上限 3（PLAYER_WAR_CAP）
  G.declareWar('276', '616', true);                   // 波兰
  G.declareWar('276', 'fra', true);                   // 法国
  G.declareWar('276', '826', true);                   // 英国
  const ws = [...S.wars.values()];
  const tot = ws.reduce((s, w) => s + w.commitA, 0);
  ok(tot <= G.availableOf(A), `三线总投入 ${tot} ≤ 可用师 ${G.availableOf(A)}（不超编）`, tot > G.availableOf(A) ? '超编' : '');
  ok(ws[2].commitA < ws[0].commitA, `后续战线自动扣减已投入：三线投入 ${ws.map(w => w.commitA).join('/')}（45 师开三线不超编）`, ws[2].commitA >= ws[0].commitA ? '未扣减' : '');
  // 增兵绝不减兵：无余量时保持当前
  const w1 = ws[0];
  const c0 = w1.commitA;
  G.setFront(w1.id, 'a', { commit: c0 + 10 });
  ok(w1.commitA >= c0, `增兵绝不减兵（当前 ${c0} 师，增兵后 ${w1.commitA} 师）`);
  // 分兵腾出余量后增兵才真正生效
  G.setFront(ws[1].id, 'a', { commit: 5 });
  const c1 = w1.commitA;
  G.setFront(w1.id, 'a', { commit: c1 + 10 });
  ok(w1.commitA > c1, `分兵腾出余量后增兵有效（${c1} → ${w1.commitA} 师）`);
}

// =====================================================================
// 测试 19：玩家议和门槛（P0-1 硬门：开战当天不可议和 / 敌方占优拒绝）
// =====================================================================
{
  console.log('\n[19] 玩家议和门槛（不能开战当天退出）');
  // 开战当天（未满 MIN_PEACE_DAYS）→ 拒绝
  {
    const { S, G, C } = fresh();
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    G.declareWar('276', '616', true);
    const w = [...S.wars.values()][0];
    G.playerPeace(w.id);
    ok(S.wars.has(w.id), '开战第 0 天 playerPeace 被拒绝（未满 ' + C.MIN_PEACE_DAYS + ' 天）', S.wars.has(w.id) ? '' : '战争被删除');
  }
  // 超过天数门槛但敌方占优（>1.3×）→ 拒绝
  {
    const { S, G, C } = fresh();
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    const A = S.countries.get('276'), B = S.countries.get('616');
    A.army = 5; B.army = 60;          // 敌方碾压
    G.declareWar('276', '616', true);
    const w = [...S.wars.values()][0];
    w.days = 20;                       // 人为满足天数门槛
    G.playerPeace(w.id);
    ok(S.wars.has(w.id), '敌方占优时 playerPeace 被拒绝（eEn > eMe×' + C.PEACE_REFUSE_RATIO + '）', S.wars.has(w.id) ? '' : '劣势战争被删（刷子）');
  }
}

// =====================================================================
// 测试 20：per-pair 休战（P0-3 硬门：和 A 停战不影响宣 B，但挡同一对手）
// =====================================================================
{
  console.log('\n[20] per-pair 休战（停战不产生全局免战）');
  const { S, G, C } = fresh();
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  const A = S.countries.get('276');
  G.declareWar('276', '616', true);
  const w1 = [...S.wars.values()][0];
  w1.days = 20;                        // 满足议和门槛
  G.playerPeace(w1.id);
  ok(!S.wars.has(w1.id), 'playerPeace 通过（敌方不强）→ 战争结束');
  ok(A.truce && A.truce['616'] > S.day, '德国与波兰 per-pair 休战写入');
  ok(!A.truceUntil, '不写全局 truceUntil（和 A 停战不影响宣 B）');
  ok(!G.mayDeclare('276', '616', false), '休战期不能对波兰再宣战（per-pair 挡同一对手）');
  ok(G.mayDeclare('276', 'fra', false), '休战期仍可对法国宣战（per-pair 只挡波兰）');
}

// =====================================================================
// 测试 21：装备约束造师（P1-5：缺装备训练暂停，编成消耗装备）
// =====================================================================
{
  console.log('\n[21] 装备约束造师（缺装备训练暂停）');
  const { S, G, C } = fresh();
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  const A = S.countries.get('276');
  A.army = 10; A.equip = 0;            // 无装备
  S.playerPlan = { div: 1, fact: 0, res: 0, resv: 0 };
  runDays(S, G, 30);
  ok(A.army === 10, '装备为 0 → 训练完全暂停（30 天兵力不变）', `army=${A.army}`);
  // 补上装备 → 编成恢复且消耗装备；但新师先进训练队列（DIV_TRAIN_DAYS），不能瞬间成军（防雪球核心）
  A.equip = 10;
  runDays(S, G, 30);
  ok(A.army > 10, '装备补充后恢复编成', `army=${A.army}`);
  ok(A.equip < 10, '编成消耗装备（equip=${A.equip.toFixed(1)}，DIV_EQUIP_COST=${C.DIV_EQUIP_COST}/师）');
  ok(A.army <= 10 + C.DIV_EQUIP_COST * (10 / C.DIV_EQUIP_COST) + 1, '新增师数 ≤ 装备支撑上限（装备耗尽即暂停）');
  // 训练队列：补装的装备先进 training 不是瞬间变 army——30 天净增 ≤ 仍在训练的师数 + 容差
  const net = A.army - 10;
  ok((A.training || 0) > 0, `补装编成进入训练队列（training=${(A.training || 0).toFixed(1)} 师，非瞬间成军）`);
  ok(net <= (A.training || 0) + 2, `训练未完成前不能全部上前线：30 天净增 ${net.toFixed(1)} 师 ≤ 仍在训练 ${(A.training || 0).toFixed(1)} 师（补装不瞬间爆发）`,
    `net=${net.toFixed(1)} training=${(A.training || 0).toFixed(1)}`);
}

// =====================================================================
// 测试 22：历史事件玩家选择 + 代价（P1-6：拒绝巴巴罗萨 = 无战争 + 动荡 + 苏联扩军）
// =====================================================================
{
  console.log('\n[22] 历史事件玩家选择 + 代价');
  // 拒绝路径
  {
    const { S, G, C, dayOf, warsOf } = fresh();
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    const sov = S.countries.get('sov'), sov0 = sov.army;
    let captured = null;
    G.modal = (t, b, btns) => { captured = btns; };
    S.day = dayOf(1941, 6, 22);
    G.checkEvents();
    ok(captured && captured.length === 2, '巴巴罗萨事件给玩家弹选择（接受/拒绝）');
    if (captured) {
      captured[1].f();   // 拒绝 → skipAct
      ok(!warsOf('276').some(w => w.a === 'sov' || w.b === 'sov'), '拒绝巴巴罗萨 → 德国未对苏开战');
      ok(S.unrest && S.unrest.until > S.day && S.unrest.mult < 1, '拒绝 → 国内动荡（生产受损 180 天）');
      ok(sov.army === sov0 + 15, '拒绝 → 苏联趁隙扩军 +15 师', `sov.army=${sov.army}`);
    }
  }
  // 接受路径
  {
    const { S, G, dayOf, warsOf } = fresh();
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    let captured = null;
    G.modal = (t, b, btns) => { captured = btns; };
    S.day = dayOf(1941, 6, 22);
    G.checkEvents();
    if (captured) captured[0].f();   // 接受 → act
    ok(warsOf('276').some(w => w.a === 'sov' || w.b === 'sov'), '接受巴巴罗萨 → 德国对苏开战');
  }
}

// =====================================================================
// 测试 23：训练队列（新师训练成军 + 战时训练更慢）
// =====================================================================
{
  console.log('\n[23] 训练队列（新师训练成军）');
  const { S, G, C } = fresh();
  const A = S.countries.get('276');
  A.army = 45; A.equip = 500; A.conquered = [];
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  S.playerPlan = { div: 1, fact: 0, res: 0, resv: 0 };   // 全力造师
  runDays(S, G, C.DIV_TRAIN_DAYS);
  const t0 = A.training || 0, g0 = A.army - 45;
  ok(t0 > 0 || g0 > 0, `造师进入训练队列并开始成型（training=${t0.toFixed(1)} 成型=${g0.toFixed(1)}）`);
  runDays(S, G, C.DIV_TRAIN_DAYS * 2);
  ok(A.army > 45 + g0, `训练队列持续转化为现役师（${A.army} 师）`);
  // 战时训练慢：同装备同产能，开战后 60 天成型 < 和平 60 天成型
  const B = S.countries.get('276');
  const peaceDaily = (B.army - 45 - g0) / (C.DIV_TRAIN_DAYS * 2) * C.DIV_TRAIN_DAYS;   // 和平日均成型折 60 天
  const a1 = B.army;
  B.equip = 500;
  G.declareWar('276', '616', true);
  runDays(S, G, 60);
  const war60 = B.army - a1;
  ok(war60 < peaceDaily, `战时动员训练更慢：60 天成型 ${war60.toFixed(1)} 师 < 和平 60 天 ${peaceDaily.toFixed(1)}（TRAIN_WAR_MULT=${C.TRAIN_WAR_MULT} 连续战争疲劳）`);
}

// =====================================================================
// 测试 24：幽灵超编（极低兵力多线不超编，减兵允许归零）
// =====================================================================
{
  console.log('\n[24] 幽灵超编（极低兵力多线）');
  const { S, G } = fresh();
  const A = S.countries.get('276');
  A.army = 3; A.startArmy = 3; A.conquered = []; A.equip = 50;
  A.isPlayer = true;
  G.declareWar('276', '616', true);
  G.declareWar('276', 'fra', true);
  G.declareWar('276', '826', true);
  let tot = 0;
  for (const w of S.wars.values()) tot += w.commitA;
  ok(tot <= G.availableOf(A), `3 师开 3 线总投入 ${tot.toFixed(2)} ≤ 可用 ${G.availableOf(A)}（不超编）`, tot > G.availableOf(A) ? '幽灵超编' : '');
  const w0 = [...S.wars.values()][0];
  G.setFront(w0.id, 'a', { commit: 0 });
  ok(w0.commitA === 0, '减兵允许归零（次要战线完全撤出，无 0.1 保底）');
  runDays(S, G, 20);
  let tot2 = 0;
  for (const w of S.wars.values()) tot2 += w.commitA;
  ok(tot2 <= G.availableOf(A) + 0.001, `损耗降编后总投入 ${tot2.toFixed(2)} ≤ 可用 ${G.availableOf(A)}（降编可归零）`, tot2 > G.availableOf(A) + 0.001 ? '幽灵超编仍存在' : '');
}

// =====================================================================
// 测试 25：结算确定性 + per-pair 休战读档等价
// =====================================================================
{
  console.log('\n[25] 结算确定性 + 休战读档等价');
  // 25a 多线同降：波兰同被德/苏打到吞并线，同一天结算 → 两次运行结果一致（PASS3 按 w.id 排序）
  {
    const run = () => {
      const { S, G } = fresh();
      G.declareWar('276', '616', true);
      G.declareWar('sov', '616', true);
      for (const w of S.wars.values()) w.line = 0.99;   // 两条都推到吞并线
      let guard = 0;
      while (S.wars.size > 0 && guard < 30) { G.tick(); guard++; }
      return { left: S.wars.size, polandAlive: !!(S.countries.get('616')) };
    };
    const r1 = run(), r2 = run();
    ok(!r1.polandAlive, '同天双线结算 → 波兰被吞（涉及败者的战争全清除）');
    ok(r1.left === r2.left, `两次运行战争数一致（确定性，按 id 排序结算）：${r1.left}`);
  }
  // 25b per-pair 休战表读档往返：有限和平产生休战表 → save → 破坏内存 → load → 休战表一致
  {
    const { S, G, store, SAVE_KEY } = fresh();
    S.player = '276';
    S.countries.get('276').isPlayer = true;
    G.declareWar('276', '616', true);
    const w1 = [...S.wars.values()][0];
    w1.days = 20;
    G.limitedPeace(w1, '测试');   // 产生 276-616 per-pair 休战表
    const before = JSON.stringify(S.countries.get('276').truce);
    G.save();
    S.countries.get('276').truce = {};   // 破坏内存休战表
    G.load();
    const after = JSON.stringify(S.countries.get('276').truce);
    ok(before === after, `per-pair 休战表读档往返一致（${before}）`, `before=${before} after=${after}`);
  }
}

// =====================================================================
// 测试 26：征服节奏护栏（玩家德国 1939 前不能横扫西欧）
// =====================================================================
{
  console.log('\n[26] 征服节奏护栏（玩家德国 4/4 须 1941-43 完成）');
  const f = fresh({ modal: (t, b, btns) => { if (btns && btns[0] && btns[0].f) btns[0].f(); } });   // 玩家=历史走向型（自动 accept，走脚本线，同 playtest）
  const { S, G, C, GOALS, warsOf, dayOf, fmtDate } = f;
  S.player = '276';
  S.countries.get('276').isPlayer = true;
  S.pBonus = C.PLAYER_BONUS[1];
  const auto = createAutoplayer({ S, G, C, GOALS, warsOf, effOf: c => G.powerOf(c) });
  const annexDays = {};
  const origAnnex = G.annex;
  G.annex = function (wk, lk, w) { if (wk === '276') annexDays[lk] = S.day; return origAnnex.call(this, wk, lk, w); };
  const end = dayOf(1941, 6, 22);
  let guard = 0;
  let fraAlive1939 = false;
  while (S.day < end && guard < 2400) {
    G.tick();
    if (S.day === dayOf(1939, 9, 1)) { const fc = S.countries.get('fra'); fraAlive1939 = !!(fc && fc.alive); }
    if (S.day % 15 === 0) {
      const pc = S.countries.get('276');
      if (pc && pc.alive) { auto.autoPlan('goal'); auto.autoAct('goal'); }
    }
    guard++;
  }
  ok(fraAlive1939, '1939.9.1 时法国仍存活（护栏）', fraAlive1939 ? '法国仍存活' : '法国已被吞并');
  ok(!annexDays['fra'] || annexDays['fra'] >= dayOf(1940, 5, 10), `吞法 ≥ 1940.5.10（实际 ${annexDays['fra'] !== undefined ? fmtDate(annexDays['fra']) : '未吞'}）`);
  ok(!annexDays['sov'] || annexDays['sov'] >= dayOf(1941, 6, 22), `吞苏 ≥ 1941.6.22（实际 ${annexDays['sov'] !== undefined ? fmtDate(annexDays['sov']) : '未吞'}）`);
  const order = Object.entries(annexDays).sort((a, b) => a[1] - b[1]);
  console.log('    吞并节奏：' + (order.length ? order.map(([k, d]) => `${k}@${fmtDate(d)}`).join(' ') : '（未吞任何目标）'));
}

// =====================================================================
// 汇总
// =====================================================================
console.log(`\n${'='.repeat(48)}`);
console.log(`结果：${passed} 通过 / ${failed} 失败`);
console.log(`${'='.repeat(48)}\n`);
process.exit(failed > 0 ? 1 : 0);
