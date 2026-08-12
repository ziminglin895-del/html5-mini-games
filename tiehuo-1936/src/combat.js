// =====================================================================
// src/combat.js — 战争结算动作：吞并、和平路径、姿态指令、亡国诊断
// （每日战线推进在 war.js：combatFrontDay 三遍 buffer；本文件只做结算动作）
// =====================================================================

// 每日战斗结算 → 委托 war.js 的战线引擎
G.combatDay = function () {
  G.combatFrontDay();
};

// ======== 和平机制（line 版，三条自动路径，防死锁） ========
G.peaceCheck = function (w) {
  const A = S.countries.get(w.a), B = S.countries.get(w.b);
  if (!A || !B) { S.wars.delete(w.id); return; }
  // ① 失去接触 90 天（|dLine| 长期低于阈值，无有效位移）→ 有限和平
  if (S.day - w.lastContact >= C.NO_CONTACT_DAYS) {
    G.limitedPeace(w, `${A.name} 与 ${B.name} 战线失去接触，双方停战。`);
    return;
  }
  // ② 双方都残（兵力 < 起始 30% 且 |line| < 0.15）→ 有限和平
  if (Math.abs(w.line) < C.BOTH_WEAK_P && A.army < w.aStart * C.BOTH_WEAK_ARMY && B.army < w.bStart * C.BOTH_WEAK_ARMY) {
    G.limitedPeace(w, `${A.name} 与 ${B.name} 均精疲力竭，双方停战。`);
    return;
  }
  // ③ 超 500 天 → 强制有限和平
  if (w.days > C.FORCE_PEACE_DAYS) {
    G.limitedPeace(w, `${A.name} 与 ${B.name} 的战争超过 ${C.FORCE_PEACE_DAYS} 天，国际社会强制调停。`);
  }
};

// ======== 吞并 ========
// 回升比例：帝国越大，被吞产能回升越少（过度扩张，抵抗/低效吞掉一部分产能）
function recoverFracOf(W) {
  return Math.max(C.ASSIM_MIN_RECOVER, C.ASSIM_RECOVER_BASE - C.ASSIM_RECOVER_DECAY * (W.conquered || []).length);
}
// 征服回报递减：每个新征服的产能按 1/(1+OVERSPREAD×征服数) 缩水（帝国越大，每块新领土价值越低）
function overFactorOf(W) {
  return 1 / (1 + C.OVERSPREAD * (W.conquered || []).length);
}
// 吞并资源结算（G.annex 战争吞并与 scriptAnnex 和平吞并共用）：
//   warMode=true 战争吞并：ASSIM_BASE 立即到账 + 其余进 assimGain 360 天消化（越吞越多回升越少），
//     人口转 30%（战争伤亡），装备/补给缴获 LOOT_FRAC（打完仗缴获的是破损军火，受存量上限约束）
//   warMode=false 和平吞并（德奥合并/慕尼黑类外交）：产能与人口立即全收（完整继承），无军火缴获
//   overF 已含 OVERSPREAD 递减
G.annexResources = function (W, L, overF, warMode) {
  if (warMode) {
    W.ind += L.ind * C.ASSIM_BASE * overF;
    W.assimGain += L.ind * (1 - C.ASSIM_BASE) * recoverFracOf(W) * overF;
    W.pop += L.pop * C.POP_TAKE * overF;
    W.equip = Math.min(W.ind * C.EQ_LIMIT, (W.equip || 0) + (L.equip || 0) * C.LOOT_FRAC);
    W.supply = Math.min(W.ind * C.SUPPLY_LIMIT, (W.supply || 0) + (L.supply || 0) * C.LOOT_FRAC);
  } else {
    W.ind += L.ind * overF;
    W.pop += L.pop * overF;
  }
};
G.annex = function (wk, lk, w) {
  const nFronts = warsOf(lk).length;   // 亡国时该国战争总数（玩家死因诊断用）
  const W = S.countries.get(wk), L = S.countries.get(lk);
  if (!W || !L) return;
  // 战争吞并：15% 产能立即到账、85% 进 assimGain 消化；人口转 30%；装备/补给缴获 25%
  G.annexResources(W, L, overFactorOf(W), true);
  W.polys = W.polys.concat(L.polys);
  W.army *= C.ANNEX_ARMY;
  // 继承被吞者的邻国关系（征服者能继续宣战对方的邻国，避免"吞完即断线"）
  W.neigh = [...new Set([...W.neigh, ...L.neigh, ...L.adj])];
  // 被吞者（及其先前征服的属国）计入征服记录（目标模式判定）
  W.conquered = [...(W.conquered || []), lk, ...(L.conquered || [])];
  // 结束所有涉及败者的战争
  for (const [id, ww] of [...S.wars]) {
    if (ww.a === lk || ww.b === lk) { S.wars.delete(id); if (G.sue) G.sue.delete(id); }
  }
  // 吞并方强制休战 180 天（防雪球 + 防复仇连打）
  W.truceUntil = Math.max(W.truceUntil || 0, S.day + C.TRUCE_DAYS);
  L.alive = false;
  S.countries.delete(lk);
  S.hitDirty = true;
  // 驻军显式化（G.availableOf 按新 conquered 每日重算 garrison）
  news(`🏆 ${W.name} 征服了 ${L.name}！`, true);
  if (lk === S.player) {
    S.playerDead = true;
    S.deathInfo = { day: S.day, aggressorName: W.name, warDays: w.days, reason: G.diagnoseDeath(L, W, w, nFronts) };
  } else if (wk === S.player) {
    G.modal('征服胜利', `${W.name} 攻陷了 ${L.name}。\n\n${L.name} 已从地图上消失，其产能将逐步并入你的工业。`, [{ t: '继续', f: () => {} }]);
  }
  S.uiDirty = true;
};

// ======== 战斗指挥（玩家指令） ========
// 集中兵力已移除：战线分兵 + 姿态管理取代（ui.js stage3 重写前的空桩）
G.doFocus = function () {
  news('集中兵力已移除——请用战线分兵与姿态管理。', true);
  return false;
};

// 后备动员已移除：军需储备(resv)取代（ui.js stage3 重写前的空桩）
G.doReserve = function () {
  news('后备动员已移除——请用战线分兵与姿态管理。', true);
  return false;
};

// 撤退止损（stage1.6）：设为撤退姿态——战线持续回撤、战备快速恢复、损耗保全，
// 但不再「一键停战」：战争继续，直到玩家走 playerPeace（受 MIN_PEACE_DAYS/敌方占优门槛）、
// 失去接触 90 天自动有限和平、或战线回落到 ±1 被结算（可能有限和平/被吞）。
// 撤退有失地与持续消耗的代价，不能靠按钮瞬间退出战争。
G.doRetreat = function (wid) {
  const w = S.wars.get(wid);
  if (!w || (w.a !== S.player && w.b !== S.player)) return false;
  const P = S.countries.get(S.player), en = S.countries.get(w.a === S.player ? w.b : w.a);
  if (!P || !en) return false;
  w['posture' + (w.a === S.player ? 'A' : 'B')] = 'retreat';
  news(`${P.name} 在 ${en.name} 战线开始撤退——让地保兵，战线将持续回撤。`, true);
  S.uiDirty = true;
  return true;
};

// ======== 玩家亡国原因诊断（产出 S.deathInfo.reason 的全中文段落） ========
G.diagnoseDeath = function (L, W, w, nFronts) {
  const ps = [];
  ps.push('这场战争持续了 ' + w.days + ' 天');
  if (w.a === L.key) ps.push('由你主动发动');
  const sA = w.a === L.key ? w.aStart : w.bStart;
  ps.push('开战时你拥军 ' + Math.floor(sA) + ' 师，亡国时仅剩 ' + Math.floor(L.army) + ' 师');
  // 补给枯竭
  if ((L.supply || 0) <= 0) ps.push('补给线已枯竭，前线师团弹尽粮绝，战力塌缩');
  // 过度扩张：驻军占可用师比例高
  const n = (L.conquered || []).length;
  const gar = n * C.GARRISON_PER_CONQ;
  if (gar > 0 && L.army > 0) {
    const frac = gar / L.army;
    if (frac >= 0.4) ps.push('你征服 ' + n + ' 国的驻军占用了 ' + Math.floor(frac * 100) + '% 的兵力，前线无师可用');
    else ps.push('你此前征服 ' + n + ' 国，驻军拖累与多线补给压垮了后勤');
  } else if (n >= C.WARN.CONQ) {
    ps.push('你此前征服 ' + n + ' 国，过度扩张的补给与驻军负担拖累了你');
  }
  // 战线放弃
  if (w.postureA === 'retreat' || w.postureB === 'retreat') ps.push('你曾在战线选择撤退姿态，战备与士气低迷');
  // 多线
  if (nFronts >= 2) ps.push('同时开 ' + nFronts + ' 场战争，资源与兵力被多线分摊');
  const eM = G.powerOf(L), eW = G.powerOf(W);
  if (eW > eM * 1.3) ps.push('对方有效战力是你的 ' + (eW / Math.max(1, eM)).toFixed(1) + ' 倍');
  if (W.tw > L.tw) ps.push('对方武器科技高 ' + (W.tw - L.tw) + ' 级');
  if (w.surpriseSide && w.surpriseSide !== L.key) ps.push('对方发动闪击突袭，你的战备被打了个措手不及');
  return ps.join('，') + '。';
};
