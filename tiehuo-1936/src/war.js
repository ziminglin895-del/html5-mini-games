// =====================================================================
// src/war.js — 前线引擎：可退可进的惯性战线 + 资源消耗驱动的战争结算
//
// 战争模型：War = {a, b, line, commitA/B, postureA/B, readA/B, ...}
//   line ∈ [-1,1]：>0 = A 推入 B，<0 = B 推入 A。
//   line 不是单调进度累积器，而是资源消耗的滞后镜像——
//   推进方补给/战备见底时，有效战力塌缩，敌方日推进转正，line 回退。
//   防振荡三摩擦：深入惩罚（LINE_DRAG×line²）、战备惯性、补给深位非线性超支。
//   每日结算走三遍 buffer（快照计算 → 统一 apply → 结算），根治同日多线顺序依赖。
// =====================================================================

// ======== 系数函数 ========
// 战备每日恢复量（attack 不恢复；待机/守势/撤退才恢复）
const RR = p => ({ attack: 0, hold: C.READ_RECOVER_HOLD, defend: C.READ_RECOVER_DEFEND, retreat: C.READ_RECOVER_RETREAT }[p] || 0);
// 海路战争判定：SEA_ADJ（gen_data 注入 data.js）里的邻接对 = 战略海路无陆地接壤
const SEA_PAIR = (typeof SEA_ADJ !== 'undefined' ? SEA_ADJ : []).reduce((m, [a, b]) => { m.add(a + '|' + b); return m; }, new Set());
function isSeaPair(a, b) { return SEA_PAIR.has(a + '|' + b) || SEA_PAIR.has(b + '|' + a); }
function readFactor(read) { return 0.4 + 0.6 * read; }
// 补给系数：存量 > 0 按 SUPPLY_PER_DIV 阈值线性；见底触发 SUPPLY_COLLAPSE（慢速回推而非日频摆动）
function supplyFactor(c, commit) {
  if (commit <= 0) return 1;
  return c.supply > 0 ? Math.min(1, c.supply / (commit * C.SUPPLY_PER_DIV)) : C.SUPPLY_COLLAPSE;
}
// 装备系数：阈值比补给宽（装备是战略纵深，通常非日常硬约束）
function equipFactor(c, commit) {
  if (commit <= 0) return 1;
  return c.equip > 0 ? Math.min(1, c.equip / (commit * C.EQ_PER_DIV)) : C.EQUIP_COLLAPSE;
}
// 战备值：闪击突袭时，被突袭一方 read 从 SURPRISE_READ_START 按 SURPRISE_RAMP 天线性恢复
function readOf(w, side) {
  let read = w['read' + (side === 'a' ? 'A' : 'B')];
  // surpriseSide 存的是"发起突袭方"的国家 key（如 '276'），被压制的是另一方（其 key ≠ surpriseSide）
  if (w.surpriseUntil > S.day && w.surpriseSide && w.surpriseSide !== w[side]) {
    const frac = Math.min(1, w.days / C.SURPRISE_RAMP);
    read = Math.min(read, C.SURPRISE_READ_START + (1 - C.SURPRISE_READ_START) * frac);
  }
  return read;
}

// ======== 国家军力 ========
// 可用师 = 总兵力 − 驻军（驻军 = 征服数×GARRISON_PER_CONQ，锁死不可前线）
G.availableOf = function (c) {
  if (!c) return 0;
  const gar = (c.conquered || []).length * C.GARRISON_PER_CONQ;
  c.garrison = gar;   // 显式化驻军（每日重算）
  return Math.max(0, c.army - gar);
};

// 单战线有效战力 e（当日 commit/read/equip/supply 快照计算，只读不改）
G.evalFront = function (c, w, side) {
  const commit = w['commit' + (side === 'a' ? 'A' : 'B')] || 0;
  if (commit <= 0 || !c.alive) return 0;
  return commit
    * C.TECH_W[c.tw] * C.TECH_L[c.tl]
    * readFactor(readOf(w, side))
    * equipFactor(c, commit)
    * supplyFactor(c, commit)
    * C.POSTURE_MULT[w['posture' + (side === 'a' ? 'A' : 'B')]]
    * (c.isPlayer ? S.pBonus : 1);
};

// 国家总战力：所有参与战线 e 之和（AI/intel/预警用）。
// 和平期（无战线）返回潜在战力估算（按 INITIAL_FRAC 投入唯一战线），避免 AI/intel 在和平期得到 0。
G.powerOf = function (c) {
  if (!c || !c.alive) return 0;
  const ws = warsOf(c.key);
  if (!ws.length) {
    const commit = Math.min(G.availableOf(c), c.army * C.INITIAL_FRAC);
    if (commit <= 0) return 0;
    return commit * C.TECH_W[c.tw] * C.TECH_L[c.tl]
      * readFactor(1) * equipFactor(c, commit) * supplyFactor(c, commit)
      * C.POSTURE_MULT.hold * (c.isPlayer ? S.pBonus : 1);
  }
  let s = 0;
  for (const w of ws) s += G.evalFront(c, w, w.a === c.key ? 'a' : 'b');
  return s;
};

// ======== 开战合法性 ========
G.mayDeclare = function (ak, bk, coalition) {
  const A = S.countries.get(ak), B = S.countries.get(bk);
  if (!A || !B || !A.alive || !B.alive || ak === bk) return false;
  if (!A.neigh.includes(bk)) return false;                                       // 邻接
  // 双方休战（制衡联盟例外）：全局休战（仅吞并后）+ per-pair 休战表（有限和平/白和）。per-pair 只挡同一对手——
  // 和 A 停战不影响宣 B，杜绝「宣战→立即和谈→全局免战」刷子
  const tA = (A.truce || {})[bk] || 0, tB = (B.truce || {})[ak] || 0;
  if (!coalition && (S.day < (A.truceUntil || 0) || S.day < (B.truceUntil || 0) || S.day < tA || S.day < tB)) return false;
  // 历史时机门（软化）：只护"AI 在史实日前不动玩家"（bk 是玩家才硬挡）；非玩家史实目标由 aiTurn 评分惩罚约束
  if (!coalition && bk === S.player && S.day < (MAJOR_GATE[bk] || 0)) return false;
  if (warsOf(ak).length >= (A.isPlayer ? C.PLAYER_WAR_CAP : C.AI_WAR_CAP)) return false;          // 战争上限
  for (const w of S.wars.values()) if ((w.a === ak && w.b === bk) || (w.a === bk && w.b === ak)) return false;  // 无重复
  return true;
};

// 初始投入师数 = 扣除该国已投入其他战线的兵力后再取 INITIAL_FRAC。
// 多线开战总投入 ≤ 可用师（防 45 师开三线每线 18 共 54 超编——超编会连锁引发 setFront 增兵反降）
function initCommitOf(c) {
  if (!c || !c.alive) return 0;
  const avail = G.availableOf(c);
  let used = 0;
  // || 0 防 scriptWar 旧式战争（首次 normalizeWar 时自身 commit 未赋值，若累加 undefined → NaN → line 永远 0）
  for (const w of warsOf(c.key)) used += (w.a === c.key ? w.commitA : w.commitB) || 0;
  return Math.max(0, Math.min(avail - used, c.army * C.INITIAL_FRAC));
}

G.declareWar = function (ak, bk, coalition) {
  if (!G.mayDeclare(ak, bk, coalition)) return false;
  const A = S.countries.get(ak), B = S.countries.get(bk);
  const w = {
    id: ++S.warSeq, a: ak, b: bk,
    line: 0,
    commitA: initCommitOf(A),
    commitB: initCommitOf(B),
    postureA: 'hold', postureB: 'defend',
    readA: 1, readB: 1,
    days: 0, lastContact: S.day,
    aStart: A.army, bStart: B.army,
    surpriseSide: '', surpriseUntil: 0,
    sea: isSeaPair(ak, bk),
    playerAgg: !!A.isPlayer,   // 玩家主动宣战标记（scriptWar 不设）——打大国受吞并时间门约束
  };
  S.wars.set(w.id, w);
  news(`⚔ ${A.name} 对 ${B.name} 宣战！`, true);
  if (ak === S.player || bk === S.player) G.modal('战争爆发', `${A.name} 对 ${B.name} 宣战！\n\n${bk === S.player ? '你被攻击了！' : '战火点燃。'}`, [{ t: '知道了', f: () => {} }]);
  S.uiDirty = true;
  return true;
};

// 战线分兵/姿态调整：side = 'a'|'b'，patch = {posture?, commit?}
// commit 受 Σcommit ≤ 可用师 约束。方向拆开（stage1.6）：
//   增兵（patch.commit > 当前）绝不减兵——至少保持当前，至多到可用余量（avail − 其他战线投入）；
//   减兵（patch.commit < 当前）才允许减少。保证任意时刻总投入 ≤ 可用师。
G.setFront = function (wid, side, patch) {
  const w = S.wars.get(wid);
  if (!w) return false;
  const s = side === 'a' ? 'A' : 'B';
  if (patch.posture && ['attack', 'hold', 'defend', 'retreat'].includes(patch.posture)) w['posture' + s] = patch.posture;
  if (patch.commit !== undefined) {
    const c = S.countries.get(w[side]);
    if (c) {
      const cur = w['commit' + s] || 0;
      let committed = 0;
      for (const ww of warsOf(c.key)) committed += ww.a === c.key ? ww.commitA : ww.commitB;
      const avail = G.availableOf(c);
      if (patch.commit > cur) {
        const others = Math.max(0, committed - cur);       // 本战线之外的投入
        const room = Math.max(0, avail - others);          // 增兵可用余量
        w['commit' + s] = Math.max(cur, Math.min(room, patch.commit));
      } else {
        // 减兵允许归零：极低兵力时次要战线可完全撤出（避免 0.1 保底造成的幽灵超编 Σcommit>avail）
        w['commit' + s] = Math.max(0, Math.min(cur, patch.commit));
      }
    }
  }
  S.uiDirty = true;
  return true;
};

// ======== 每日战线结算（三遍 buffer） ========
G.combatFrontDay = function () {
  // 每日自纠降编：Σcommit 超可用师 → 按比例压缩（兵力萎缩时自动收缩前线；允许降到 0——兵力不足就撤线，
  // 不再 0.1 保底——那会在极低兵力多线时造成幽灵超编 Σ0.1×线数 > 可用师）
  for (const c of S.countries.values()) {
    if (!c.alive) continue;
    const avail = G.availableOf(c);
    let tot = 0;
    for (const w of warsOf(c.key)) tot += w.a === c.key ? w.commitA : w.commitB;
    if (tot > avail && tot > 0) {
      const k = avail / tot;
      for (const w of warsOf(c.key)) {
        if (w.a === c.key) w.commitA = Math.max(0, w.commitA * k);
        else w.commitB = Math.max(0, w.commitB * k);
      }
    }
  }
  // PASS1：快照计算（只读国家/战争数值，结果写 buffer，不就地改任何数值）
  const bufs = [];
  for (const w of S.wars.values()) {
    G.normalizeWar(w);
    const buf = G.frontDay(w);
    if (buf) bufs.push(buf);
  }
  // PASS2：统一 apply
  for (const buf of bufs) G.applyFront(buf);
  // PASS3：结算（吞并/和平/投降）——按 w.id 排序遍历，保证同一天多线结算结果确定（不依赖 Map 插入序）；
  // 吞并会删掉败者所有战争，已删的跳过
  for (const w of [...S.wars.values()].sort((a, b) => a.id - b.id)) {
    if (!S.wars.has(w.id)) continue;
    G.settleFront(w);
  }
};

// 防御性兼容：旧式 war 对象（events.js scriptWar 创建）缺新字段 → 首次遇到时补默认
G.normalizeWar = function (w) {
  if (w.line === undefined) {
    w.line = 0;
    const A = S.countries.get(w.a), B = S.countries.get(w.b);
    w.commitA = A ? initCommitOf(A) : 0;
    w.commitB = B ? initCommitOf(B) : 0;
    w.postureA = 'hold'; w.postureB = 'defend';
    w.readA = 1; w.readB = 1;
    w.surpriseSide = w.surpriseSide || '';
    w.surpriseUntil = w.surpriseUntil || 0;
    w.sea = isSeaPair(w.a, w.b);
  }
  if (w.sea === undefined) w.sea = isSeaPair(w.a, w.b);   // 旧式战争/存档补 sea
  // 旧式闪击字段（w.surprise 数值倍率）→ 新式 surpriseUntil 标记（守方战备压制窗口）
  if (w.surprise && !w.surpriseUntil && w.surpriseSide) w.surpriseUntil = S.day + C.SURPRISE_RAMP;
  if (w.commitA === undefined) w.commitA = 0;
  if (w.commitB === undefined) w.commitB = 0;
  w.pA = Math.max(0, w.line); w.pB = Math.max(0, -w.line);   // shim（stage3 删）
};

// 单战线快照计算：只读，返回增量 buffer
G.frontDay = function (w) {
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  if (!A || !B || !A.alive || !B.alive) return null;
  const eA = G.evalFront(A, w, 'a');
  const eB = G.evalFront(B, w, 'b');
  const ratio = eB > 0 ? eA / eB : (eA > 0 ? 99 : 1);
  // 姿态决定战线方向：占优方姿态的「推进意愿」willing 乘推进幅度。
  //   attack 1.0 全力推 / hold 0.5 缓慢推 / defend 0.1 几乎不推（守势不主动攻城）/ retreat −1.0 强制回撤。
  //   retreat 时即使战力远占优也回撤——撤退姿态是「让地保兵」，不是「慢速进攻」（P0-1 修复）。
  const off = ratio >= 1 ? w.postureA : w.postureB;
  const willing = C.POSTURE_PUSH[off];
  let push = C.DAILY_PUSH * (ratio - 1) * C.DEF_ADV * willing;
  if (off === 'retreat') push = Math.min(push, -C.RETREAT_SPEED);   // 撤退至少以 RETREAT_SPEED 速率回撤
  // 深入惩罚：仅推进方（willing>0）生效——越深入阻力越大；回撤方无深入阻力（越退越顺）
  const drag = C.LINE_DRAG * Math.sign(w.line) * w.line * w.line * (willing > 0 ? 1 : 0);
  // 战争节奏标量 WAR_PACE：只放慢推进时钟，不改 push/drag 平衡点（2:1 仍能推到底吞并，只是决出更久）
  const dLine = Math.max(-C.MAX_DAILY, Math.min(C.MAX_DAILY, (push - drag) * C.WAR_PACE));
  return { id: w.id, eA, eB, dLine, intensity: Math.abs(dLine) * C.INTENSITY_K + C.BASE_ATTR };
};

// 统一 apply：把 buffer 增量写入国家/战争数值
G.applyFront = function (buf) {
  const w = S.wars.get(buf.id);
  if (!w) return;
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  if (!A || !B || !A.alive || !B.alive) return;
  w.days++;
  w.line = Math.max(-1, Math.min(1, w.line + buf.dLine));
  const inten = buf.intensity;
  const cA = w.commitA || 0, cB = w.commitB || 0;
  // 师损耗（按投入师数 × 损耗率 × 姿态损耗系数；推进方耗大、撤退方保全；海路战争跨海补给难 ×SEA_LOSS_MULT）
  A.army = Math.max(0.1, A.army - cA * C.ATTR_A * inten * C.POSTURE_LOSS[w.postureA] * (w.sea ? C.SEA_LOSS_MULT : 1));
  B.army = Math.max(0.1, B.army - cB * C.ATTR_D * inten * C.POSTURE_LOSS[w.postureB] * (w.sea ? C.SEA_LOSS_MULT : 1));
  // 装备耗
  A.equip = Math.max(0, A.equip - cA * C.EQ_BURN * inten);
  B.equip = Math.max(0, B.equip - cB * C.EQ_BURN * inten * 0.7);
  // 补给耗：推进侧付深入成本（×max(0,line)），后勤科技降耗（×1/TECH_L）
  const la = 1 / (C.TECH_L[A.tl] || 1), lb = 1 / (C.TECH_L[B.tl] || 1);
  A.supply = Math.max(0, A.supply - cA * C.SUPPLY_BASE * (1 + C.SUPPLY_DEPTH * Math.max(0, w.line)) * la);
  B.supply = Math.max(0, B.supply - cB * C.SUPPLY_BASE * (1 + C.SUPPLY_DEPTH * Math.max(0, -w.line)) * lb);
  // 战备：交战耗 + 姿态恢复（attack 不恢复）
  w.readA = Math.max(0, Math.min(1, w.readA - C.READ_DROP * inten + RR(w.postureA)));
  w.readB = Math.max(0, Math.min(1, w.readB - C.READ_DROP * inten + RR(w.postureB)));
  // 接触更新（无有效位移的僵持不算接触）
  if (Math.abs(buf.dLine) > 0.0005) w.lastContact = S.day;
  // shim：pA/pB（stage3 删，保留为旧 ai.js/events.js/ui.js 兼容）
  w.pA = Math.max(0, w.line);
  w.pB = Math.max(0, -w.line);
};

// 结算：吞并判定 + 和平路径
G.settleFront = function (w) {
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  if (!A || !B) { S.wars.delete(w.id); return; }
  // 玩家吞大国时间门（stage1.7 不对称防雪球）：玩家主动宣战吞 startInd≥50 历史大国 → 须过 MAJOR_GATE 史实门禁日
  // （玩家不能 1937 一口吞法——贴史实节奏，4/4 推到 1941-43；推进正常不卡死，到点即可吞）。
  // MAJOR_GATE 双向保护：英国 AI 门禁日（1940.5.10）前也宣不了玩家 → 玩家提前打法不会被英国背刺。
  // AI 走 scriptWar/scriptAnnex（无 playerAgg + bypass）豁免，德国吞法/巴巴罗萨不受影响。玩家吞小国（startInd<50）不受限。
  if (w.playerAgg && A.isPlayer && (B.startInd || 0) >= C.MAJOR_IND && S.day < (MAJOR_GATE[B.key] || 0)) {
    G.limitedPeace(w, `${A.name} 虽占上风，但尚未到吞并 ${B.name} 的历史时机，被迫接受有限和平。`);
    return;
  }
  // 吞并判定：|line| ≥ 1 → 体量比检查（被吞方太大则吞不下 → 有限和平；海路战争门槛 ×SEA_BODY_MULT，防跨海滚雪球一口吞）
  const bi = C.BODY_IND * (w.sea ? C.SEA_BODY_MULT : 1), ba = C.BODY_ARMY * (w.sea ? C.SEA_BODY_MULT : 1);
  if (w.line >= 1) {
    if (B.ind > A.ind * bi || B.army > A.army * ba) G.limitedPeace(w, `${A.name} 无法一口吞下强大的 ${B.name}，被迫有限议和。`);
    else G.annex(w.a, w.b, w);
    return;
  }
  if (w.line <= -1) {
    if (A.ind > B.ind * bi || A.army > B.army * ba) G.limitedPeace(w, `${B.name} 无法一口吞下强大的 ${A.name}，被迫有限议和。`);
    else G.annex(w.b, w.a, w);
    return;
  }
  G.peaceCheck(w);
};

// ======== 和平 ========
// 有限和平：不吞并、删战争；|line|≥LIM_PEACE_GAIN 时胜方按败方存量转移赔款；双方休战 LIM_TRUCE_DAYS
G.limitedPeace = function (w, reason) {
  if (!S.wars.has(w.id)) return;
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  const wk = w.line >= C.LIM_PEACE_GAIN ? w.a : (w.line <= -C.LIM_PEACE_GAIN ? w.b : '');
  const lk = wk === w.a ? w.b : (wk === w.b ? w.a : '');
  const W = wk ? S.countries.get(wk) : null, L = lk ? S.countries.get(lk) : null;
  if (W && L && W !== L) {
    const frac = Math.min(1, Math.abs(w.line) * C.INDEMNITY);
    const s = (L.supply || 0) * frac, e = (L.equip || 0) * frac;
    L.supply = Math.max(0, (L.supply || 0) - s);
    L.equip = Math.max(0, (L.equip || 0) - e);
    W.supply = Math.min((W.supply || 0) + s, W.ind * C.SUPPLY_LIMIT);
    W.equip = Math.min((W.equip || 0) + e, W.ind * C.EQ_LIMIT);
    news(`${W.name} 与 ${L.name} 达成有限和平，${L.name} 割让部分军需物资。`, true);
  }
  // 海路战争休战更长（SEA_TRUCE 180）：岛国间有限和平后不急着重开，防每 2 年占槽位死循环
  const truce = w.sea ? C.SEA_TRUCE : C.LIM_TRUCE_DAYS;
  // per-pair 休战（stage1.6）：只挡这对对手，不写全局 truceUntil——和 A 停战不影响宣 B
  if (A) { const t = Object.assign({}, A.truce || {}, { [w.b]: S.day + truce }); A.truce = t; }
  if (B) { const t = Object.assign({}, B.truce || {}, { [w.a]: S.day + truce }); B.truce = t; }
  S.wars.delete(w.id);
  if (G.sue) G.sue.delete(w.id);
  if (reason) news(reason, true);
  S.uiDirty = true;
};

// 白和：无赔款，休战 WHITE_TRUCE（per-pair：只挡这对对手，不写全局 truceUntil）
G.whitePeace = function (w, reason) {
  if (!S.wars.has(w.id)) return;
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  if (A) { const t = Object.assign({}, A.truce || {}, { [w.b]: S.day + C.WHITE_TRUCE }); A.truce = t; }
  if (B) { const t = Object.assign({}, B.truce || {}, { [w.a]: S.day + C.WHITE_TRUCE }); B.truce = t; }
  S.wars.delete(w.id);
  if (G.sue) G.sue.delete(w.id);
  if (reason) news(reason, true);
  S.uiDirty = true;
};

// 玩家主动议和（stage1.6）：带接受条件，杜绝「开战当天无条件退出」。
//  ① 开战未满 MIN_PEACE_DAYS 天 → 拒绝（弹窗说明，防「宣战→立即议和」刷子）
//  ② 敌方有效战力 > 我方×PEACE_REFUSE_RATIO → 拒绝（劣势求和是战争风险，不能靠按钮规避）
//  通过 → limitedPeace（per-pair 休战，只挡该对手）。
//  frontPeace / doPeace / doSurrender / doRetreat 的和平部分统一走这里。
G.playerPeace = function (wid) {
  const w = S.wars.get(wid);
  const me = S.countries.get(S.player);
  if (!w || !me || !me.alive) return false;
  if (w.a !== S.player && w.b !== S.player) return false;
  if (w.days < C.MIN_PEACE_DAYS) {
    G.modal('无法议和', `开战未满 ${C.MIN_PEACE_DAYS} 天，不能单方面议和。\n${w.a === S.player ? S.countries.get(w.b).name : S.countries.get(w.a).name} 不会接受一份毫无诚意的和平。`, [{ t: '知道了', f: () => {} }]);
    return false;
  }
  const mySide = w.a === S.player ? 'a' : 'b';
  const enSide = mySide === 'a' ? 'b' : 'a';
  const eMe = G.evalFront(me, w, mySide);
  const eEn = G.evalFront(S.countries.get(w[enSide]), w, enSide);
  if (eEn > eMe * C.PEACE_REFUSE_RATIO) {
    G.modal('对方拒绝', `${S.countries.get(w[enSide]).name} 占据明显优势，拒绝议和。\n战局不利时求和是战争风险——先靠撤退稳住战线，或等战局扭转。`, [{ t: '知道了', f: () => {} }]);
    return false;
  }
  G.limitedPeace(w, '你主动议和。');
  return true;
};

// AI 求和：任一战线 key 侧 line ≤ -0.7 → 有限和平；≤ -0.9 → 投降（体量比放行则吞并，否则有限和平）
// 防「-0.7 抢先于 -0.9」相位锁：-0.7 求和需连续两轮 AI 检查确认（G.sue 记标记）。
// 战线仍在快速崩溃 → 继续等（让 -0.9 触发吞并，德国能真正征服波兰/法国/苏联）；
// 战线已稳定在劣势区（推进 < SUE_STABLE_FALL/tick）→ 第二轮确认求和。状态放 G.sue Map。
G.sue = new Map();
G.aiSurrender = function (key) {
  for (const w of warsOf(key)) {
    const kline = w.a === key ? w.line : -w.line;   // <0 = 敌方推进
    const s = w.a === key ? 'A' : 'B';
    const L = S.countries.get(key);
    if (!L || !L.alive) continue;
    const st = G.sue.get(w.id) || {};
    if (kline <= -0.9) {
      st[s] = false;
      const winner = w.a === key ? w.b : w.a;
      const W = S.countries.get(winner);
      if (W && !(L.ind > W.ind * C.BODY_IND || L.army > W.army * C.BODY_ARMY)) G.annex(winner, key, w);
      else G.limitedPeace(w, `${L.name} 战局崩溃，宣布投降。`);
    } else if (kline <= -0.7) {
      const mark = st[s];
      if (mark && typeof mark.line === 'number') {
        // 已标记过：看仍在快速恶化还是稳定劣势。仍在崩 → 更新标记继续等；稳定 → 求和
        const fall = mark.line - kline;              // 正 = 敌方继续推进
        if (fall < C.SUE_STABLE_FALL) { st[s] = false; G.limitedPeace(w, `${L.name} 战局不利，主动求和。`); }
        else st[s] = { line: kline };
      } else {
        st[s] = { line: kline };                     // 首次进入求和区：记录起点，等下一轮
      }
    } else {
      st[s] = false;                                 // 战线回稳/反击 → 撤销求和
    }
    G.sue.set(w.id, st);
  }
};
