// =====================================================================
// src/ai.js — AI：4 线生产 + 前线指挥 + 软化宣战时机（stage2 重写）
//
// 分层：
//   G.ensureResearch — 三线科研队列（武器→工业→后勤），玩家与 AI 共用
//   G.aiPlan         — 每日生产分配 {div, fact, res, resv}，4 线硬和 = 1
//   G.aiFront        — 每 AI_TICK 天前线指挥：敌我战力评估 → 姿态/分兵，保留 15% 后备
//   G.aiTurn         — 每 AI_TICK 天宣战/求和：评分制（时机/势力范围/制衡），合法性走 mayDeclare
// =====================================================================

// ======== 三线科研队列 ========
// 自动排科研（玩家和 AI 共用）：武器（打人）→ 工业（产能）→ 后勤（撑补给），与玩家决策呼应
G.ensureResearch = function (c) {
  if (c.research || !c.alive) return;
  if (c.tw < C.RESEARCH.w.max) c.research = { type: 'w', lvl: c.tw + 1, cost: C.RESEARCH.w.costs[c.tw], done: 0 };
  else if (c.ti < C.RESEARCH.i.max) c.research = { type: 'i', lvl: c.ti + 1, cost: C.RESEARCH.i.costs[c.ti], done: 0 };
  else if (c.tl < C.RESEARCH.l.max) c.research = { type: 'l', lvl: c.tl + 1, cost: C.RESEARCH.l.costs[c.tl], done: 0 };
};

// ======== 每日生产分配 ========
// 4 线硬和 = 1：div 造师 / fact 造厂 / res 科研 / resv 军需储备（补给+装备回补，必须占额度）。
// 战时：重兵 + 科研 + 军需，造厂几乎停；agg 高 → div 更高、储备更薄。
// 和平期：扩军造厂滚雪球；弱国（ind 低）偏 div/resv 保命，强国偏 fact/res 增长。
// 兵满厂满 → 全科研 + 少量军需。所有分支四线和恒 = 1。
G.aiPlan = function (c) {
  G.ensureResearch(c);
  const atWar = warsOf(c.key).length > 0;
  const mob = atWar;                                 // 战时动员（人力上限 ×8）
  // 扩军上限含 training（训练中的师也占人力/装备容量）——否则 AI 造师进训练队列后 army 不涨，永远「未满」持续暴兵
  const capped = (c.army + (c.training || 0)) >= Math.min(c.pop * (mob ? C.MAN_LIMIT_WAR : C.MAN_LIMIT), c.ind * C.EQ_LIMIT) * 0.9;
  const factCapped = c.ind >= c.startInd * C.FACTORY_LIMIT * 0.9;
  let div, fact, res, resv;
  if (atWar) {
    // 战时：重兵 + 军需保底；agg 高 → 更激进扩军、储备更薄（stage1.5 resv 0.17→0.22：消耗放大后 AI 也要囤军需）
    div = 0.50 + Math.max(-0.05, Math.min(0.05, (c.agg - 0.5) * 0.12));   // 0.45–0.55
    resv = 0.22 - (div - 0.50);                                            // 补平
    res = 0.21; fact = 0.07;
    if (capped) { div = 0.10; res = 0.35; resv = 0.48; fact = 0.07; }     // 兵满 → 全力囤军需回补
  } else if (capped && factCapped) {
    // 兵满厂满 → 全科研 + 少量军需
    div = 0.05; fact = 0.05; res = 0.80; resv = 0.10;
  } else if (capped) {
    // 兵满厂未满 → 全力造厂，科研保底
    div = 0.05; fact = 0.68; res = 0.20; resv = 0.07;
  } else {
    // 和平期：AI 维持「常备军 = 和平上限 70%」而非顶满——平时保有七成军力足够防偷袭且可被吞并，
    // 但真正爆兵靠战争动员（MAN_LIMIT_WAR ×8 → 德国 1939 打波兰 2.5:1 能吞、巴巴罗萨不秒杀苏联）。
    // 常备军基准用「有机工业」= min(当前ind, startInd×FACTORY_LIMIT)：
    //   - 自建工厂（≤1.5×startInd）抬常备军——苏联和平期把工厂从 100 建到 150，常备军跟到 525，巴巴罗萨不再被秒杀
    //   - 吞并所得（>1.5×startInd）不抬常备军——日本吞中国/澳大利亚后 ind 343，但和平期常备只按 75 算 262 师，
    //     防止征服滚雪球把常备军顶到美国之上（实测 0.7×当前ind 版本：日本 78 天吞美，世界反霸权联盟被拆）
    //   - 防军备竞赛不靠压低常备，靠「已足即 div=0」冻结 + 战时动员才解锁爆兵——顶格军在战争开始前毫无意义
    const organicInd = Math.min(c.ind, c.startInd * C.FACTORY_LIMIT);
    const peaceCap = Math.min(c.pop * C.MAN_LIMIT, organicInd * C.EQ_LIMIT);
    const readyTarget = peaceCap * C.READY_FRAC;
    if (c.army + (c.training || 0) >= readyTarget) {
      // 常备已足 → 扩军归零（战争开打才动员爆兵），全力科研 + 造厂滚雪球 + 囤军需
      div = 0;
      fact = c.agg > 0.5 ? 0.34 : 0.44;
      res = c.agg > 0.5 ? 0.54 : 0.44;
      resv = 0.12;
    } else if (c.ind < 20) {
      // 弱国：没本钱铺科技/工厂，先扩军保命 + 囤军需防偷袭
      div = 0.40; fact = 0.20; res = 0.20; resv = 0.20;
    } else {
      // 强国未足常备：扩军 + 造厂滚雪球，科研跟进（agg 高 → 扩军优先）
      const ag = c.agg > 0.5;
      div = ag ? 0.30 : 0.20; fact = ag ? 0.38 : 0.45; res = ag ? 0.22 : 0.25; resv = 0.10;
    }
  }
  return { div, fact, res, resv };
};

// ======== 前线指挥（每 AI_TICK 天对所有参战 AI 国） ========
// 对每条战线：当日有效战力 eMe vs eEn → 定姿态与期望投入 → setFront 写回。
//   占优且已推入敌境 → attack + 1.3 倍投入；势均 → hold 保持；劣势 → defend；
//   我方 line ≤ −0.6（严重失守）→ retreat 保全（求和由 aiSurrender 兜底）。
// 约束：Σcommit ≤ 可用师×0.85（保留 15% 国民后备）；单线最低 1（防战线裸崩）。
G.aiFront = function (c) {
  if (!c.alive) return;
  const ws = warsOf(c.key);
  if (!ws.length) return;
  const cap = G.availableOf(c) * 0.85;
  const plan = [];                                    // {wid, side, posture, commit}
  for (const w of ws) {
    const side = w.a === c.key ? 'a' : 'b';
    const os = side === 'a' ? 'b' : 'a';
    const en = S.countries.get(w[os]);
    if (!en || !en.alive) continue;
    const cur = w['commit' + (side === 'a' ? 'A' : 'B')] || 0;
    const eMe = G.evalFront(c, w, side), eEn = G.evalFront(en, w, os);
    const myLine = side === 'a' ? w.line : -w.line;
    let posture = 'hold', commit = cur;
    if (eMe > eEn * 1.3 && myLine > 0) {
      posture = 'attack'; commit = cur * 1.3;
    } else if (eMe < eEn * 0.7) {
      posture = 'defend';
      if (myLine <= -0.6) { posture = 'retreat'; commit = cur * 0.6; }   // 撤守保全
    }
    plan.push({ wid: w.id, side, posture, commit: Math.max(1, commit) });
  }
  // 总投入超上限 → 按超出部分等比压缩，单线保底 1
  let tot = 0;
  for (const p of plan) tot += p.commit;
  const n = plan.length;
  if (tot > cap && n > 0) {
    const k = cap - n > 0 ? (cap - n) / Math.max(1e-6, tot - n) : 0;
    for (const p of plan) p.commit = Math.max(1, 1 + k * (p.commit - 1));
  }
  for (const p of plan) G.setFront(p.wid, p.side, { posture: p.posture, commit: p.commit });
};

// 战力比封顶：强国 vs 弱邻时裸比值可达数百，会淹没一切时机/阵营惩罚。
// 原则：战力比是「能不能打」的门槛而非「打谁」的理由——封顶 3.5，让战略项（宿敌/敌意/时机/制衡）主导选目标。
const RATIO_CAP = 3.5;
// 历史时机惩罚（软化 HIST_AGGR）：史实日前打史实目标/提前参战 → 大惩罚，极端情形仍可偏离
const GATE_PEN = 14;     // 目标侧（史实目标）——史实开战日前打史实目标强劝退（soft 门禁，制衡联盟可部分对冲）
const AGG_GATE_PEN = 18; // 攻方侧（史实参战日）——史实参战日前基本不可主动宣战（soft 门禁，非硬 continue）
// 大国欺凌弱国惩罚：目标工业远低于我（非宿敌/非历史目标）→ 战略无价值 + 国际观感差，劝退非史实吞邻
const BULLY_PEN = 8;
const BULLY_RATIO = 0.25;

// ======== 每 AI_TICK 天 AI 策略：前线指挥 + 求和 + 宣战 ========
// 宣战评分制（全可见信息、非作弊）：战力比 + 宿敌 + 意识形态敌意 + 侵略性
//   − 近期对手（防有限和平→休战→再宣同一目标的死循环）
//   − 历史时机惩罚（软化 HIST_AGGR：目标侧 + 攻方侧，用 MAJOR_GATE 表，不硬 continue）
//   − 玩家势力范围 − 大国目标保护 − 同阵营不互殴 + 制衡联盟
// 合法性统一走 G.mayDeclare（邻接/休战/战争数/重复），本文件不重复实现。
G.aiTurn = function () {
  // 前线指挥 + 求和：任何时候都跑（被攻击/参战要立即响应防线与求和，不依赖宣战门槛）
  for (const c of S.countries.values()) {
    if (!c.alive || c.isPlayer) continue;
    G.aiFront(c);
    G.aiSurrender(c.key);
  }
  if (S.day < 300) return;                    // 1936 年底前 AI 不主动宣战（脚本事件决定大方向）
  let worldInd = 0;
  for (const c of S.countries.values()) if (c.alive) worldInd += c.ind;
  for (const c of S.countries.values()) {
    if (!c.alive || c.isPlayer) continue;
    // 记录刚结束的战争对手：war.js 的 aiSurrender 在 line≤−0.7 即有限和平（不吞并），
    // 若 AI 休战后重复宣同一目标 → 同目标无限循环。记入 c.avoid 强制 AI 轮换新目标。
    const ws = warsOf(c.key);
    const now = {};
    for (const w of ws) now[w.id] = w.a === c.key ? w.b : w.a;
    if (c.lastWars) {
      for (const id in c.lastWars) {
        const o = c.lastWars[id];
        if (now[id] === undefined) {
          const t = S.countries.get(o);
          if (t && t.alive) {
            c.avoid = c.avoid || {};
            c.avoid[o] = Math.max(c.avoid[o] || 0, S.day + 240);   // 240 天内不再主动宣同一对手
          }
        }
      }
    }
    c.lastWars = now;
    if (!c.alive) continue;                    // 求和被吞并 → 本 tick 不再宣战
    // 宣战战略门槛（合法性由 mayDeclare 判）
    if (c.agg <= 0.15) continue;                            // 侵略性太低不主动打
    if (warsOf(c.key).length > 0) continue;                 // 已在打仗 → 不主动开新战（防战中去吞弱邻滚雪球）
    if ((c.conquered || []).length >= C.AI_CONQ_CAP) continue;   // 征服饱和（防 AI 吞光世界）
    if (S.day < (c.truceUntil || 0)) continue;              // 自身休战中
    let best = null, bestScore = 0, bestCoalition = false;
    const pg = GOALS[S.player];                // 玩家历史目标（AI 尊重但非硬 skip）
    const eC = G.powerOf(c);
    for (const tk of c.neigh) {
      const t = S.countries.get(tk);
      if (!t || !t.alive || t.key === c.key) continue;
      if (warsOf(tk).length >= C.AI_WAR_CAP) continue;      // 目标已多线 → 机会主义
      // 制衡联盟：他国已成霸权 → 大幅加分 + 无视休战（先于休战判断）
      const menace = !t.isPlayer && ((t.conquered || []).length >= C.COALITION_CONQ || (t.ind > worldInd * C.COALITION_SHARE));
      // 大国战争不介入（制衡联盟除外）：目标已与另一大国开战 → 不随意趁火打劫。
      // 史实合理性——1941 日本选南进不北进攻苏、美国 1944 诺曼底才开辟西线（脚本事件驱动）：
      // AI 不主动跳入已在进行的大国战争，避免「日本夹击苏联让巴巴罗萨 58 天吞」/「美国 1942 提前反推德国」。
      // 脚本宣战（scriptWar）与制衡联盟不受此限——历史大势与世界反霸权由机制驱动。
      if (!menace) {
        const atMajorWar = warsOf(tk).some(w => {
          const o = w.a === tk ? w.b : w.a;
          const oc = S.countries.get(o);
          return oc && oc.alive && o !== c.key && (oc.startInd || 0) >= C.MAJOR_IND;
        });
        if (atMajorWar) continue;
      }
      if (S.day < (t.truceUntil || 0) && !menace) continue; // 休战尊重
      // per-pair 休战（stage1.6）：有限和平/白和只挡这一对对手，不写全局 truceUntil
      if (S.day < ((c.truce || {})[tk] || 0)) continue;             // 我方与该对手休战
      if (S.day < ((t.truce || {})[c.key] || 0) && !menace) continue; // 对手与我方休战
      let score = Math.min(RATIO_CAP, eC / Math.max(1, G.powerOf(t)));   // 战力比（封顶）
      score += c.rivals.includes(tk) ? 2.5 : 0;             // 宿敌优先
      score += (IDEO_HOSTILE[c.ideo][t.ideo] || 0) * S.aiAgg;   // 意识形态敌意
      score += c.agg * 2;                                   // 侵略性
      // 近期打过同一目标（有限和平后）→ 大惩罚，逼 AI 开拓新目标
      if (c.avoid && c.avoid[tk] > S.day) score -= 100;
      if (S.day < (MAJOR_GATE[tk] || 0)) score -= GATE_PEN;       // 目标侧（史实目标）
      if (S.day < (MAJOR_GATE[c.key] || 0)) score -= AGG_GATE_PEN; // 攻方侧（史实参战日）
      // 欺凌弱国减分：非宿敌非史实目标且起步工业远低于我 → 征服战略价值低 + 国际观感差（防 AI 1936-38 吞小国滚雪球）
      // 用 startInd（结构性体量）而非当前 ind：小国自己造厂增速快，当前工业比会被自身增长抹掉（德国 1938 吞比利时的根因）
      if (t.startInd < c.startInd * BULLY_RATIO && !c.rivals.includes(tk) && !(pg && pg.targets.includes(tk))) score -= BULLY_PEN;
      // 势力范围惩罚：玩家目标国留给玩家（非硬 skip——AI 实在没别处可打仍可染指，玩家可征服吞并者继承目标）
      if (pg && pg.targets.includes(tk)) score -= 8;
      // 大国目标保护：避免 AI 无脑吞大国破坏历史主线。
      // startInd ≥ MAJOR_IND（结构体量，不受造厂增长影响）且非宿敌 → −12 强劝退；
      // 制衡联盟（menace）豁免——世界反霸权就是要打大国。德国打法国/苏联等走脚本事件（scriptWar），不经此评分。
      if (t.startInd >= C.MAJOR_IND && !c.rivals.includes(tk) && !menace) score -= 12;
      // 同意识形态不互殴（硬约束，制衡联盟也尊重阵营）：轴心内部不乱咬、民主/共产阵营不自相残杀。
      // 史实线不受影响：苏德是 comm-fasc、英美法 vs 德意日是 demo-fasc，均跨阵营。
      if (c.ideo === t.ideo && !c.rivals.includes(tk)) continue;
      if (menace) score += 12;                              // 制衡联盟大幅加分
      if (score > bestScore) { bestScore = score; best = tk; bestCoalition = menace; }
      if (G.__dbg) console.log(S.day, c.name, '候选', t.name, 'score', score.toFixed(1));
    }
    if (G.__dbg && best) console.log('  → 选', best, bestScore.toFixed(1));
    if (best && G.mayDeclare(c.key, best, bestCoalition)) G.declareWar(c.key, best, bestCoalition);
  }
};
