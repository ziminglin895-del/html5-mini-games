// =====================================================================
// build/autoplayer.js — 公共自动玩家大脑（playtest.js 与 test.js 共用）
//
// 工厂：createAutoplayer({ S, G, C, GOALS, warsOf, effOf }) → { autoAct, autoPlan, winnableRatio, goalLeft, goal }
// 每调用方（playtest/test）各自传入自己的 vm 上下文，避免跨上下文状态污染。
// 生产分配一律四线和恒 = 1（含 resv 军需储备——缺 resv 会导致玩家补给/装备崩盘）。
// =====================================================================
module.exports = function createAutoplayer(ctx) {
  const { S, G, C, GOALS, warsOf, effOf } = ctx;
  const pc = S.countries.get(S.player);
  const goal = GOALS[S.player];
  const goalLeft = () => goal ? goal.targets.filter(t => !(pc.conquered || []).includes(t)) : [];

  // 和平求和包装（ui.js 的 G.doPeace 未加载时用引擎层 whitePeace 补齐）
  const doPeace = G.doPeace || (wid => { const w = S.wars.get(wid); if (w) G.whitePeace(w, '双方达成和谈。'); });

  // 目标敌我战力比（>1 = 我方占优）
  function winnableRatio(tk) {
    const t = S.countries.get(tk);
    if (!t || !t.alive) return 9;
    return effOf(pc) / Math.max(0.1, effOf(t));
  }
  // 判断一个目标：现在打还是憋兵
  function assessTarget(tk) {
    const t = S.countries.get(tk);
    if (!t || !t.alive) return { verdict: 'gone', ratio: 9 };
    const ratio = winnableRatio(tk);
    const atWar = warsOf(pc.key).length;
    if (ratio > 1.6 && atWar < C.PLAYER_WAR_CAP) return { verdict: 'attack', ratio };
    if (ratio > 0.9) return { verdict: 'wait', ratio };
    return { verdict: 'hopeless', ratio };
  }

  // 每 ACT 天评估一次行动
  function autoAct(strat) {
    const atWar = warsOf(pc.key);
    // 生产分配由 autoPlan(strat) 负责（def/aggro/劣势/近满各有策略）；这里若再覆盖 G.aiPlan
    // 会把 autoPlan 的策略分支全冲掉 → def 与 goal 产出完全一致。不再覆盖。
    // 前线指挥：复用 AI 的 aiFront（占优→attack 升级 commit / 均势→hold / 劣势→defend / 失守→retreat）。
    // 模拟「会进攻的合格玩家」——否则姿态永远 hold、commit 停在初始 40%，line 在深处停滞永远吞不了目标。
    if (G.aiFront) G.aiFront(pc);
    // 0) 战局崩溃就求和（净进度 -60% 或被打到 0.5）
    for (const w of atWar) {
      const their = w.a === pc.key ? w.pB : w.pA;
      const my = w.a === pc.key ? w.pA : w.pB;
      if (their - my > 0.6) { doPeace(w.id); return; }
    }
    // 已有战线且非求和区 → 专注打完当前战争，不开新线（防多线兵力摊薄——巴巴罗萨打苏联时
    // 主动宣英国会让两线都吞不了）。合格玩家会先吞完一线再开下一线。
    if (atWar.length > 0) return;
    // 休战 → 等
    if (S.day < (pc.truceUntil || 0)) return;

    // 1) 目标猎人：按目标顺序找能打的
    if (goal && strat !== 'aggro') {
      for (const tk of goalLeft()) {
        const t = S.countries.get(tk);
        if (!t || !t.alive) continue;
        if (!pc.neigh.includes(tk)) continue;
        if (S.day < (t.truceUntil || 0) || S.day < ((t.truce || {})[pc.key] || 0) || S.day < ((pc.truce || {})[tk] || 0)) continue;
        const a = assessTarget(tk);
        if (a.verdict === 'attack') { G.declareWar(pc.key, tk); return; }
        if (a.verdict === 'wait') { return; }   // 憋兵等目标，不乱打
      }
      // 目标不是邻国：找一条"通往目标的路"（打目标邻国/宿敌的邻国）
      const reach = goalLeft().filter(t => !pc.neigh.includes(t));
      if (reach.length) {
        for (const tk of pc.neigh) {
          const t = S.countries.get(tk);
          if (!t || !t.alive) continue;
          if (S.day < (t.truceUntil || 0) || S.day < ((t.truce || {})[pc.key] || 0) || S.day < ((pc.truce || {})[tk] || 0)) continue;
          const bridgesTo = goalLeft().some(g => (S.countries.get(g) || {}).neigh?.includes(tk));
          if (bridgesTo && winnableRatio(tk) > 1.8) { G.declareWar(pc.key, tk); return; }
        }
      }
      return; // goal 模式不乱打
    }

    // 2) 扩张狂 / 沙盒：打最容易赢的邻国（瘦的、弱的）
    if (strat === 'aggro' || !goal) {
      let best = null, bestRatio = 0;
      for (const tk of pc.neigh) {
        const t = S.countries.get(tk);
        if (!t || !t.alive) continue;
        if (S.day < (t.truceUntil || 0) || S.day < ((t.truce || {})[pc.key] || 0) || S.day < ((pc.truce || {})[tk] || 0)) continue;
        if (warsOf(tk).some(w => w.a === pc.key || w.b === pc.key)) continue;
        const r = winnableRatio(tk);
        if (r > 1.8 && r > bestRatio) { bestRatio = r; best = tk; }
      }
      if (best) G.declareWar(pc.key, best);
    }
  }

  // 自动生产（四线和恒 = 1，战时保证军需储备 resv ≥ 0.15）
  function autoPlan(strat) {
    const atWar = warsOf(pc.key).length > 0;
    const armCap = Math.min(pc.pop * C.MAN_LIMIT, pc.ind * C.EQ_LIMIT);
    const nearFull = (pc.army + (pc.training || 0)) >= armCap * 0.9;   // 训练中的师也占容量，防造师进队列后永远「未满」
    const needWar = goal && goalLeft().length && strat !== 'def' && !atWar && winnableRatio(goalLeft()[0]) < 2;
    if (atWar || needWar) {
      const ratio = goalLeft().length ? winnableRatio(goalLeft()[0]) : 1;
      if (atWar && ratio < 1.4) S.playerPlan = { div: 0.6, fact: 0.05, res: 0.2, resv: 0.15 };   // 劣势憋兵 + 囤军需
      else S.playerPlan = { div: 0.5, fact: 0.1, res: 0.2, resv: 0.2 };                        // 战时爆兵 + 军需储备
    } else if (nearFull) S.playerPlan = { div: 0.1, fact: 0.45, res: 0.35, resv: 0.1 };         // 满了造厂科研
    else if (strat === 'def') S.playerPlan = { div: 0.2, fact: 0.45, res: 0.25, resv: 0.1 };
    else S.playerPlan = { div: 0.3, fact: 0.4, res: 0.2, resv: 0.1 };                           // 备战
  }

  return { autoAct, autoPlan, winnableRatio, assessTarget, goalLeft, goal };
};
