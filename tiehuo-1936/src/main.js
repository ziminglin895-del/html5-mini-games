// =====================================================================
// src/main.js — S 全局状态 + G 引擎（时间/生产/科研/存档/主循环/装配）
// =====================================================================

// ======== 全局状态 S ========
const S = {
  day: C.START_DAY,          // 游戏日（1936-01-01 = 0）
  speedIdx: 2,               // 0=暂停 1=1× 2=3× 3=8×
  paused: false,
  player: null,              // 玩家国家 key
  diff: 2,                   // 难度 1/2/3
  pBonus: C.PLAYER_BONUS[1],
  aiAgg: 1.0,                // 难度修正 AI 侵略性
  aiProd: 1.0,               // 难度修正 AI 产能
  playerDead: false,         // 玩家被灭 → 换国
  victoryShown: false,       // 目标胜利已弹出
  playerPlan: { div: 0.35, fact: 0.3, res: 0.25, resv: 0.1 },  // 玩家生产分配 4 线（div/fact/res/resv，和应=1）
  eventChoices: {},          // 事件选择记录（stage2 事件系统用）
  unrest: null,              // 国内动荡（拒绝历史战争路径的代价）：{until, mult}，产出受损
  ipStock: 0,                // 兼容残留：旧军费国库概念已删（war.js 不用），ui.js 仍读，stage3 清
  deathInfo: null,           // 亡国原因 {day, aggressorName, warDays, reason}
  warn: { text: '', critical: false },  // 顶部预警条（evalWarn 写入，ui 渲染）
  powerHist: [],             // 玩家战力历史（预警：持续缩水检测；存 powerOf 快照）
  lastWarnText: '',          // 上次预警文本（去重用）
  eventsDone: new Set(),     // 已触发的事件日
  countries: new Map(),      // key → 运行时国家对象
  wars: new Map(),           // id → War
  warSeq: 0,
  news: [],                  // {t, text, major}
  sel: null,                 // 当前选中国家 key
  uiDirty: true,             // 需要重绘 UI 面板
  hitDirty: true,            // 需要重建点击命中画布
  over: false,               // 结束弹窗已显示
  running: false,
};

// ======== 引擎对象 G ========
const G = {};

// ======== 工具 ========
const $ = id => document.getElementById(id);
const MONTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_CN = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

// 游戏日 → {y, m, d}（忽略闰年，1936 年内足够用）
function dateOf(day) {
  let y = 1936, d = day;
  while (d >= 365) { d -= 365; y++; }
  let m = 0;
  while (m < 11 && d >= MONTHS[m]) { d -= MONTHS[m]; m++; }
  return { y, m: m + 1, d: d + 1 };
}
function dayOf(y, m, d) { return (y - 1936) * 365 + MONTHS.slice(0, m - 1).reduce((a, b) => a + b, 0) + d - 1; }
function fmtDate(day) { const { y, m, d } = dateOf(day); return `${y}.${m}.${d}`; }
function fmtDateFull(day) { const { y, m, d } = dateOf(day); return `${y} 年 ${MONTH_CN[m - 1]} ${d} 日`; }

// 历史时机门：AI 在历史开战日前不可攻主角（防 AI 提前吞主角毁掉时间线）。
// 脚本宣战(scriptWar)与制衡联盟(coalition)无视此门（历史大势和世界反霸权不受时机约束）；玩家宣战也不受此门限制（自由改写历史）。
const MAJOR_GATE = {
  '276': dayOf(1939, 9, 1),   // 德国：波兰战役（德国每次脚本事件都是侵略方，攻方门禁须覆盖到首个脚本战争日，防 1938-39 提前吞捷克/小国毁慕尼黑-波兰主线；脚本宣战 bypass 此门）
  '040': dayOf(1938, 3, 12),   // 奥地利：德奥合并
  '156': dayOf(1937, 7, 7),    // 中国：七七事变
  'jap': dayOf(1937, 7, 7),    // 日本：侵华战争
  '616': dayOf(1939, 9, 1),    // 波兰：波兰战役
  'fra': dayOf(1940, 5, 10),   // 法国：法国战役
  '826': dayOf(1940, 5, 10),   // 英国：法国战役
  'ita': dayOf(1940, 5, 10),   // 意大利：法国战役
  'sov': dayOf(1941, 6, 22),   // 苏联：巴巴罗萨
  '840': dayOf(1941, 12, 7),   // 美国：珍珠港
  'bri': dayOf(1941, 12, 7),   // 英属印度：日本南进
};

// 新闻
function news(text, major) {
  S.news.push({ t: S.day, text, major: !!major });
  if (S.news.length > 40) S.news.shift();
}

// 国家在打几场战争
function warsOf(key) {
  const r = [];
  for (const w of S.wars.values()) if (w.a === key || w.b === key) r.push(w);
  return r;
}

// 战斗力兼容别名（ai.js/旧 ui.js 引用，stage2 重写后删）：→ G.powerOf（战线 e 之和）
function effOf(c) { return G.powerOf(c); }
// 参战时的战斗力（多线分摊：÷√战争数；传 wars 列表则只算这些战线）
function effInWar(c, wars) {
  const list = (wars && wars.length) ? wars : warsOf(c.key);
  let s = 0;
  for (const w of list) {
    const side = w.a === c.key ? 'a' : (w.b === c.key ? 'b' : null);
    if (side) s += G.evalFront(c, w, side);
  }
  return s / Math.pow(Math.max(1, list.length), 0.5);
}

// ======== 开局装配 ========
// 从 WORLD_DATA 构建基础国家地图（静态几何 + 初始值），newGame/load 共用
G.seedWorld = function () {
  S.countries.clear();
  for (const d of WORLD_DATA.countries) {
    const c = {
      key: d.key, name: d.name, centroid: d.centroid, polys: d.polys, adj: d.adj, rivals: d.meta.rivals || [],
      ideo: d.meta.ideo || 'demo', leader: d.meta.leader || '',
      ind: d.meta.ind, army: d.meta.army, pop: d.meta.pop,
      tw: d.meta.tw || 0, ti: d.meta.ti || 0, tl: 0,
      agg: d.meta.agg !== undefined ? d.meta.agg : 0.1,
      // 军事存量（可消耗、可再生的资源：装备/补给，战备在 War 上）
      equip: d.meta.ind * C.EQ_START,        // 装备存量 = 起步工业 × EQ_START（上限 ind×EQ_LIMIT）
      supply: d.meta.ind * C.SUPPLY_START,   // 补给存量 = 起步工业 × SUPPLY_START（上限 ind×SUPPLY_LIMIT）
      garrison: 0,                           // 驻军（= conquered×GARRISON_PER_CONQ，锁死不可前线，G.availableOf 重算）
      training: 0,                           // 训练中师数（新编成的师训练 DIV_TRAIN_DAYS 天才可上前线——防吞并缴获/爆兵瞬间成军）
      trainingFloat: 0,                      // 训练进度（0-1 浮点，满 1 师转 army）
      // 运行时
      alive: true,
      indFloat: 0, armyFloat: 0, factFloat: 0,
      assimGain: 0,                // 待回升的被吞产能（线性释放）
      conquered: [],               // 已征服的国家 key（目标模式判定 + 继承）
      research: null,              // {type, lvl, cost, done}
      truceUntil: 0,
      truce: {},                       // per-pair 休战表（stage1.6）：{对手key: 截止日}，随存档保存
      mobUntil: 0,                 // 动员截止日（停战后仍保持战时上限到该日）
      startArmy: d.meta.army,      // 和平判断用的起点兵力
      startInd: d.meta.ind,        // 工厂上限基准（史实工业格局）
      isPlayer: false,
    };
    c.neigh = [...new Set([...c.adj, ...c.rivals])];
    S.countries.set(c.key, c);
  }
};

G.newGame = function (playerKey, diff) {
  G.seedWorld();
  S.player = playerKey;
  S.diff = diff;
  S.pBonus = C.PLAYER_BONUS[diff - 1];
  S.aiAgg = [0.8, 1.0, 1.25][diff - 1];
  S.aiProd = [1.0, 1.0, 1.12][diff - 1];
  S.playerDead = false;
  S.playerPlan = { div: 0.35, fact: 0.3, res: 0.25, resv: 0.1 };
  S.eventChoices = {};
  S.ipStock = 0;
  S.deathInfo = null;
  S.warn = { text: '', critical: false };
  S.powerHist = [];
  S.lastWarnText = '';
  S.wars.clear();
  S.news.length = 0;
  S.eventsDone.clear();
  S.over = false;
  S.countries.get(playerKey).isPlayer = true;
  S.day = C.START_DAY;
  S.sel = playerKey;
  S.paused = false;
  S.speedIdx = 2;
  S.uiDirty = S.hitDirty = true;
  news(`1936 年 1 月 1 日，${S.countries.get(playerKey).name} 的元首 ${S.countries.get(playerKey).leader} 登上历史舞台。`, true);
  G.uiNewGame();
  G.save();
};

// ======== 每日结算 ========
G.tick = function () {
  S.day++;
  G.productionDay();   // 生产/科研/assim 回升/军需储备/驻军补给
  G.combatDay();       // 战斗（三遍 buffer）+ 和平判定
  if (S.day % C.AI_TICK === 0) G.aiTurn();   // AI 策略
  G.checkEvents();     // 脚本事件时间线
  S.uiDirty = true;
  // 玩家被灭
  if (S.playerDead && !S.over) {
    S.over = true;
    const d = S.deathInfo;
    const body = d ? `${d.aggressorName} 在 ${fmtDateFull(d.day)} 攻陷了你的国家。\n\n战况：${d.reason}\n\n你可以选择邻国或征服者继续这个世界。` : `你的国家已被征服。\n\n你可以选择邻国或征服者继续这个世界。`;
    G.modal('国破家亡', body, [{ t: '换国续玩', f: () => G.showSwitch() }, { t: '返回开始页', f: () => location.reload() }]);
  }
  // 目标模式：达成历史目标 → 胜利
  const pc = S.countries.get(S.player);
  if (pc && pc.alive && !S.victoryShown) {
    const g = GOALS[S.player];
    if (g && g.targets.every(t => pc.conquered.includes(t))) {
      S.victoryShown = true;
      G.modal('🎉 胜利', `${pc.name} 达成历史目标「${g.title}」！\n\n${fmtDateFull(S.day)}，${pc.name} 征服了所有宿敌，改写了历史走向。`, [{ t: '继续游戏', f: () => {} }, { t: '返回开始页', f: () => location.reload() }], 10);
    }
  }
  // 战力预警：记录玩家战力历史并评估预警（玩家存活时）
  if (pc && pc.alive && !S.playerDead) {
    S.powerHist.push({ day: S.day, pow: G.powerOf(pc) });
    while (S.powerHist.length > 0 && S.powerHist[0].day <= S.day - C.WARN.DROP_DAYS) S.powerHist.shift();
    G.evalWarn();
  } else {
    S.powerHist = [];
  }
  if (S.day % 180 === 0) G.save();   // 每 180 天自动存档
};
window.addEventListener('beforeunload', () => { if (S.player) G.save(); });

// ======== 生产（新经济模型） ========
// 日产出 ip = 工业 × 工业科技 × 难度；消费品地板 CG_FLOOR 固定不可分配；
// 可分配预算 = ip×(1−CG_FLOOR)，4 条线硬和 100%：div 造师 / fact 造厂 / res 科研 / resv 军需储备。
// 无静默归一化：只做防呆 clamp（各线∈[0,1]；总超 1 时按比例压缩，纯防御，正常合约下不触发）。
G.productionDay = function () {
  let worldInd = 0;
  for (const c of S.countries.values()) if (c.alive) worldInd += c.ind;
  for (const c of S.countries.values()) {
    if (!c.alive) continue;
    // 霸权疲劳：帝国越大，被占领土产能回升越慢（帝国过度扩张的代价，防一家独大滚到底）
    const share = worldInd > 0 ? c.ind / worldInd : 0;
    const fatigue = share > 0.45 ? 0.35 : (share > 0.3 ? 0.6 : 1);
    // 被吞产能线性回升
    if (c.assimGain > 0) {
      const g = c.assimGain / C.ASSIM_DAYS * fatigue;
      c.ind += g; c.assimGain -= g;
    }
    const ip = c.ind * C.TECH_I[c.ti] * (c.isPlayer ? 1 : S.aiProd);
    // 国内动荡（拒绝历史战争路径的代价，stage1.6）：玩家产出受损
    const unrest = c.isPlayer && S.unrest && S.unrest.until > S.day ? S.unrest.mult : 1;
    const base = ip * (1 - C.CG_FLOOR) * unrest;
    // 生产分配：玩家用 4 线 S.playerPlan；AI 用 G.aiPlan（stage2 前返回 3 字段，resv 缺省 0 兜底）
    // 玩家科研也自动排队（武器→工业→后勤，与 AI 同逻辑）——休闲玩家不会因忘点「开始研究」而科研停摆
    if (c.isPlayer) G.ensureResearch(c);
    const plan = c.isPlayer ? S.playerPlan : G.aiPlan(c);
    let div = Math.min(1, plan.div || 0), fact = Math.min(1, plan.fact || 0);
    let res = Math.min(1, plan.res || 0), resv = Math.min(1, plan.resv || 0);
    let tot = div + fact + res + resv;
    if (tot > 1) { div /= tot; fact /= tot; res /= tot; resv /= tot; }   // 防呆 clamp：总超 1 才压缩
    // 科研
    if (c.research) {
      c.research.done += base * res;
      if (c.research.done >= c.research.cost) {
        const R = C.RESEARCH[c.research.type];
        if (c.research.type === 'w') c.tw = c.research.lvl;
        else if (c.research.type === 'i') c.ti = c.research.lvl;
        else if (c.research.type === 'l') c.tl = c.research.lvl;
        news(`${c.name} 完成 ${R.name} ${['I', 'II', 'III', 'IV'][c.research.lvl - 1] || c.research.lvl}。`, c.isPlayer);
        c.research = c.research.lvl < R.max ? { type: c.research.type, lvl: c.research.lvl + 1, cost: R.costs[c.research.lvl], done: 0 } : null;
      }
    }
    // 造师（上限 = min(人口×动员倍数, 工业×装备系数)：缺人缺装备都不能扩军；战时人口可动员到 ×8）
    // 编成分两段（防雪球核心）：armyFloat 攒师 → 消耗装备进 training（训练中，不可上前线）→ 每日推进转 army。
    //   训练中占人力上限（防绕过 cap）；战争损耗只烧 army（前线），training 是后方新兵不受损。
    //   stage1.6 装备硬约束：编成进训练队列即消耗装备（DIV_EQUIP_COST/师）——装备不足训练暂停，战争损耗烧穿装备后无法爆兵。
    //   训练成型时间 DIV_TRAIN_DAYS；战时连续动员新兵质量差 → 训练 ×TRAIN_WAR_MULT（连续战争疲劳）。
    if (warsOf(c.key).length > 0) c.mobUntil = S.day + C.MOB_DURATION;   // 在战每一天都在续动员
    const mob = warsOf(c.key).length > 0 || S.day < (c.mobUntil || 0);
    const man = mob ? C.MAN_LIMIT_WAR : C.MAN_LIMIT;
    const armCap = Math.min(c.pop * man, c.ind * C.EQ_LIMIT);
    if (c.armyFloat >= 1) {
      const n = Math.floor(c.armyFloat);
      const aff = Math.max(0, Math.floor((c.equip || 0) / C.DIV_EQUIP_COST));   // 现装备能供给的新师数
      const take = Math.min(n, aff, Math.max(0, armCap - c.army - (c.training || 0)));
      if (take > 0) {
        c.training = (c.training || 0) + take;       // 进训练队列（不直接编成——防装备到账瞬间爆兵）
        c.equip = Math.max(0, c.equip - take * C.DIV_EQUIP_COST);
        c.armyFloat -= take;
      }
    }
    if (c.army + (c.training || 0) < armCap) c.armyFloat += base * div / C.DIV_COST;
    // 训练推进：每日按成型天数线性推进，满 1 师转 army（战时动员新兵训练更久 = 连续战争疲劳）
    if ((c.training || 0) > 0) {
      const tdays = warsOf(c.key).length > 0 ? C.DIV_TRAIN_DAYS * C.TRAIN_WAR_MULT : C.DIV_TRAIN_DAYS;
      c.trainingFloat = (c.trainingFloat || 0) + c.training / tdays;
      const done = Math.floor(c.trainingFloat);
      if (done > 0) {
        const real = Math.min(done, c.training);
        c.training -= real;
        c.trainingFloat -= real;
        c.army += real;
      }
    }
    // 造厂（边际成本随超出起步工业递增；上限 = 起步工业 × FACTORY_LIMIT；吞并 assimGain 不占此上限）
    const cap = c.startInd * C.FACTORY_LIMIT;
    if (c.ind < cap) {
      const fCost = C.FACTORY_COST_BASE + C.FACTORY_COST_GROWTH * Math.max(0, c.ind - c.startInd);
      c.factFloat += base * fact / fCost;
    }
    if (c.factFloat >= 1) {
      const n = Math.min(Math.floor(c.factFloat), Math.max(0, cap - c.ind));
      if (n > 0) { c.ind += n; c.factFloat -= n; } else c.factFloat = 0;
    }
    // 军需储备：按 RESV_SPLIT 分流进补给/装备存量（受存量上限约束）
    const sv = base * resv;
    c.supply = Math.min(c.ind * C.SUPPLY_LIMIT, c.supply + sv * C.RESV_SPLIT[0]);
    c.equip = Math.min(c.ind * C.EQ_LIMIT, c.equip + sv * C.RESV_SPLIT[1]);
    // 驻军每日补给耗 × 征服数
    const nC = (c.conquered || []).length;
    if (nC > 0) c.supply = Math.max(0, c.supply - C.GARRISON_SUPPLY * nC);
  }
};

// ======== 战力预警 ========
// 下一威胁：目标模式取"仍存活的历史目标中最弱的一个"；沙盒取存活邻国中最弱的；无则 null
G.nextThreatOf = function () {
  const pc = S.countries.get(S.player);
  if (!pc || !pc.alive) return null;
  const g = GOALS[S.player];
  let best = null;
  const pool = g ? g.targets : pc.neigh;
  for (const tk of pool) {
    const t = S.countries.get(tk);
    if (t && t.alive && (!best || effOf(t) < effOf(best))) best = t;
  }
  return best;
};

// 战力预警（powerOf 版）：写入 S.warn（文本+是否紧急），由 ui 层渲染顶部红条。不中则清空。
G.evalWarn = function () {
  const pc = S.countries.get(S.player);
  if (!pc || !pc.alive || S.playerDead) { S.warn = { text: '', critical: false }; return; }
  const wars = warsOf(pc.key);
  // ① 亡国边缘：任一线敌方净推进 ≥ EDGE（读 w.line，可退可进）
  for (const w of wars) {
    const kline = w.a === S.player ? w.line : -w.line;
    if (kline <= -C.WARN.EDGE) {
      const en = S.countries.get(w.a === S.player ? w.b : w.a);
      S.warn = { text: `⚠ 亡国边缘：${en ? en.name : '敌方'} 推进已达 ${Math.floor(-kline * 100)}%，再不议和就要亡国！`, critical: true };
      return;
    }
  }
  const n = (pc.conquered || []).length;
  const gar = n * C.GARRISON_PER_CONQ;
  const avail = G.availableOf(pc);
  const threat = G.nextThreatOf();
  const eNow = G.powerOf(pc);
  const eThr = threat ? G.powerOf(threat) : 0;
  const weak = !!(threat && eNow < eThr * C.WARN.MARGIN);
  // ② 驻军占用过高 / 补给告急：征服过 CONQ 国且驻军 ≥ 可用师 ×DRAG → 三档文案
  if (n >= C.WARN.CONQ && gar > 0 && avail > 0 && gar >= avail * C.WARN.DRAG) {
    const pct = Math.round(gar / pc.army * 100);
    let text;
    if (weak) text = `⚠ 补给告急：${n} 国驻军占用了 ${pct}% 兵力，你已弱于 ${threat.name}——收缩战线/有限和平！`;
    else text = `⚠ 补给告急：${n} 国驻军占用了 ${pct}% 兵力——收缩战线/有限和平/升后勤科技！`;
    S.warn = { text, critical: weak };
    return;
  }
  // ③ 持续缩水：近 DROP_DAYS 日战力跌 ≥DROP 且已弱于威胁
  if (S.powerHist.length >= 2) {
    const first = S.powerHist[0].pow;
    const drop = (first - S.powerHist[S.powerHist.length - 1].pow) / Math.max(1, first);
    if (drop >= C.WARN.DROP && weak) {
      S.warn = { text: `⚠ 战力告急：战力持续缩水（近 ${C.WARN.DROP_DAYS} 日 −${Math.round(drop * 100)}%）——你已弱于 ${threat.name}，先休整！`, critical: true };
      return;
    }
  }
  // ④ 多线作战：≥2 场且至少一线净负超 30%，战力已弱于威胁
  if (wars.length >= 2) {
    const losing = wars.some(w => (w.a === S.player ? w.line : -w.line) < -0.3);
    if (losing && weak) {
      const names = wars.map(w => (S.countries.get(w.a === S.player ? w.b : w.a) || { name: '?' }).name).join('、');
      S.warn = { text: `⚠ 多线作战：同时与 ${names} 开战，资源与兵力被分摊——考虑对弱线议和！`, critical: false };
      return;
    }
  }
  S.warn = { text: '', critical: false };
};

// ======== 存档（SCHEMA 8） ========
const SAVE_KEY = 'tyh1936_save_v1';
const SCHEMA = 8;
G.save = function () {
  try {
    const cdata = [...S.countries.values()].map(c => {
      const o = {
        key: c.key, ind: c.ind, army: c.army, pop: c.pop, tw: c.tw, ti: c.ti, tl: c.tl || 0,
        alive: c.alive, assimGain: c.assimGain, truceUntil: c.truceUntil, truce: c.truce, mobUntil: c.mobUntil,
        research: c.research, armyFloat: c.armyFloat, factFloat: c.factFloat, indFloat: c.indFloat,
        startArmy: c.startArmy, startInd: c.startInd, conquered: c.conquered,
        neigh: c.neigh,                 // 动态邻接（吞并继承后的结果，读档优先用）
        equip: c.equip, supply: c.supply, garrison: c.garrison,
        training: c.training || 0, trainingFloat: c.trainingFloat || 0,
      };
      if (c.alive) o.polys = c.polys;   // 吞并后领土转移必须随存档保存
      return o;
    });
    const save = {
      schema: SCHEMA, day: S.day, speedIdx: S.speedIdx, paused: S.paused,
      player: S.player, diff: S.diff, playerDead: S.playerDead, victoryShown: S.victoryShown,
      warSeq: S.warSeq,
      playerPlan: S.playerPlan, eventChoices: S.eventChoices || {}, unrest: S.unrest,
      wars: [...S.wars.values()].map(w => ({
        id: w.id, a: w.a, b: w.b, line: w.line,
        commitA: w.commitA, commitB: w.commitB,
        postureA: w.postureA, postureB: w.postureB,
        readA: w.readA, readB: w.readB,
        days: w.days, lastContact: w.lastContact, aStart: w.aStart, bStart: w.bStart,
        surpriseSide: w.surpriseSide || '', surpriseUntil: w.surpriseUntil || 0,
        playerAgg: w.playerAgg || false,   // 玩家主动宣战标记（读档保留吞并时间门判定；旧存档缺省 false = scriptWar 不受门限）
        pA: w.pA || 0, pB: w.pB || 0,   // shim 一并存（stage3 删）
      })),
      deathInfo: S.deathInfo || undefined,
      events: [...S.eventsDone],
      countries: cdata,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch (e) { /* 存储不可用则忽略 */ }
};

G.load = function () {
  let raw = null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { return false; }
  if (!raw) return false;
  try {
    const save = JSON.parse(raw);
    if (save.schema !== SCHEMA) { localStorage.removeItem(SAVE_KEY); return false; }
    if (S.countries.size === 0) G.seedWorld();
    S.day = save.day; S.speedIdx = save.speedIdx; S.paused = save.paused;
    S.ipStock = save.ipStock || 0;   // 兼容残留
    S.playerPlan = save.playerPlan || { div: 0.35, fact: 0.3, res: 0.25, resv: 0.1 };
    S.eventChoices = save.eventChoices || {};
    S.unrest = save.unrest || null;
    S.deathInfo = save.deathInfo || null;
    S.warn = { text: '', critical: false };
    S.powerHist = [];
    S.player = save.player; S.diff = save.diff; S.playerDead = save.playerDead; S.victoryShown = !!save.victoryShown;
    S.pBonus = C.PLAYER_BONUS[save.diff - 1];
    S.aiAgg = [0.8, 1.0, 1.25][save.diff - 1];
    S.aiProd = [1.0, 1.0, 1.12][save.diff - 1];
    S.warSeq = save.warSeq; S.eventsDone = new Set(save.events || []);
    S.wars.clear();
    for (const w of save.wars) S.wars.set(w.id, w);
    for (const c of save.countries) {
      const t = S.countries.get(c.key);
      if (!t) continue;
      Object.assign(t, c);
      // 动态邻接优先用存档（不再只用 adj+rivals 重建）
      t.neigh = (c.neigh && c.neigh.length) ? [...c.neigh] : [...new Set([...t.adj, ...t.rivals])];
      // 新字段兜底
      if (t.equip === undefined) t.equip = t.ind * C.EQ_START;
      if (t.supply === undefined) t.supply = t.ind * C.SUPPLY_START;
      if (t.tl === undefined) t.tl = 0;
      if (t.garrison === undefined) t.garrison = (t.conquered || []).length * C.GARRISON_PER_CONQ;
      if (t.training === undefined) t.training = 0;
      if (t.trainingFloat === undefined) t.trainingFloat = 0;
      t.isPlayer = (t.key === S.player);
    }
    // 存档里不存在的国家 = 已被征服/吞并 → 从地图移除（防读档复活）
    const savedKeys = new Set(save.countries.map(c => c.key));
    for (const k of [...S.countries.keys()]) if (!savedKeys.has(k)) S.countries.delete(k);
    S.sel = S.player;
    S.uiDirty = S.hitDirty = true;
    news('存档已读取。', true);
    // 玩家国家已亡（存档时被灭未换国）→ 读档后自动进入换国续玩
    if (S.playerDead || !S.countries.get(S.player)) {
      S.playerDead = true;
      setTimeout(() => G.showSwitch(), 50);
    }
    return true;
  } catch (e) { return false; }
};

G.reset = function () { localStorage.removeItem(SAVE_KEY); };

// ======== 主循环 ========
let lastT = 0, acc = 0;
function frame(t) {
  requestAnimationFrame(frame);
  if (!G.started) return;
  const dt = Math.min(100, t - lastT || 16);
  lastT = t;
  if (S.player && !S.paused && S.speedIdx > 0) {   // 未选国不推进时间
    acc += dt / 1000 * C.SPEEDS[S.speedIdx];   // dt 是毫秒 → 转成秒（SPEEDS 单位 = 天/秒）
    while (acc >= 1) { acc -= 1; G.tick(); }
  }
  G.render(t);
}
