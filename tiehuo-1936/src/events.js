// =====================================================================
// src/events.js — 脚本事件时间线（stage2 重写）：条件事件 + 玩家选择
//
// 事件 schema：
//   { id: '<kebab>', date: <游戏日>, title: <中文标题>, txt: <中文正文>,
//     when: () => bool,                    // 世界状态守卫：false → 当天静默跳过（记 eventsDone，不弹窗不新闻）
//     actor: ['<key>', ...],               // 决策方国家 key 列表
//     choice: { prompt, accept, refuse },  // 玩家 ∈ actor 时弹双按钮；accept→act()，refuse→skipAct()
//     act: () => void,                     // 历史走向动作
//     skipAct: () => void }                // 拒绝后的偏离走向（默认无 = 纯新闻声明偏离）
//
// 二战大方向由事件驱动（历史线路），其余世界由 AI 自由演化。
// 吞并/死亡/已开战 → when 守卫静默跳过，不产生幽灵事件。
// =====================================================================

// 两国是否已处于战争中（任意方向）
const atWar = (X, Y) => [...S.wars.values()].some(w => (w.a === X && w.b === Y) || (w.a === Y && w.b === X));

// ======== 脚本动作 ========
// 脚本宣战（绕过休战/战争数检查，创建旧式战争，normalizeWar 自动补默认）
G.scriptWar = function (ak, bk) {
  const A = S.countries.get(ak), B = S.countries.get(bk);
  if (!A || !B || !A.alive || !B.alive) return false;
  for (const w of S.wars.values()) if ((w.a === ak && w.b === bk) || (w.a === bk && w.b === ak)) return false;
  const w = { id: ++S.warSeq, a: ak, b: bk, pA: 0, pB: 0, days: 0, lastContact: S.day, aStart: A.army, bStart: B.army, surpriseSide: '', surpriseUntil: 0 };
  S.wars.set(w.id, w);
  news(`⚔ ${A.name} 对 ${B.name} 宣战！`, true);
  S.uiDirty = true;
  return w;
};

// 脚本直接吞并（德奥合并类）；reason 可选，玩家被吞时写入亡国原因
// 和平吞并（外交继承）：产能与人口立即全收（不走战争吞并的消化/缴获惩罚——历史上奥地利/捷克工业无损并入，
// 防雪球惩罚精准打在「快速战争征服」上，德国史实线不受拖累）
G.scriptAnnex = function (wk, lk, reason) {
  const W = S.countries.get(wk), L = S.countries.get(lk);
  if (!W || !L || !W.alive || !L.alive) return;
  G.annexResources(W, L, 1 / (1 + C.OVERSPREAD * (W.conquered || []).length), false);
  W.polys = W.polys.concat(L.polys);
  W.neigh = [...new Set([...W.neigh, ...L.neigh, ...L.adj])];
  W.conquered = [...(W.conquered || []), lk, ...(L.conquered || [])];
  L.alive = false;
  S.countries.delete(lk);
  S.hitDirty = true;
  // 玩家被脚本吞并（德奥合并类）→ 亡国，写入原因
  if (lk === S.player) {
    S.playerDead = true;
    S.deathInfo = { day: S.day, aggressorName: W.name, warDays: 0, reason: reason || `${W.name} 通过历史事件吞并了你的国家。` };
  }
  news(`🇦🇹 ${W.name} 吞并了 ${L.name}。`, true);
  S.uiDirty = true;
};

// ======== 闪击突袭（新机制） ========
// 写 w.surpriseSide = <攻方key> + w.surpriseUntil = 当前日 + SURPRISE_RAMP，
// war.js readOf 在窗口内把被突袭方战备压到 SURPRISE_READ_START 后线性恢复（守方被打个措手不及）。
const surprise = w => { w.surpriseSide = w.a; w.surpriseUntil = S.day + C.SURPRISE_RAMP; };

// 拒绝历史战争路径的国内代价（stage1.6）：主战派不满 → 玩家产出受损 180 天（-10%）。
// 非历史走向不是免费沙盒——每个「克制」都有可验证的机械代价。
const refuseCost = () => { S.unrest = { until: S.day + 180, mult: 0.9 }; };

// ======== 事件表 ========
// country key：德国 276 / 奥地利 040 / 波兰 616 / 法国 fra / 英国 826 / 苏联 sov / 日本 jap /
//              美国 840 / 意大利 ita / 中国 156 / 捷克斯洛伐克 cze / 英属印度 bri / 菲律宾 608 / 印度尼西亚 360 / 希腊 300 / 埃及 818
const EVENTS = [
  // 1 莱茵兰重新军事化：纯新闻声明（无游戏状态变化），德国玩家也走新闻分支（无 choice）
  { id: 'rhineland', date: dayOf(1936, 3, 7), title: '莱茵兰重新军事化',
    txt: '德国军队进驻莱茵非军事区。凡尔赛体系的枷锁开始松动，欧洲上空阴云密布。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive),
    actor: ['276'], act: () => {} },

  // 2 七七事变：日本闪击中国（守方战备被压制）
  { id: 'jul7', date: dayOf(1937, 7, 7), title: '七七事变',
    txt: '日本制造卢沟桥事变，全面侵华战争爆发。中华民族到了最危险的时候。',
    when: () => !!(S.countries.get('jap') && S.countries.get('jap').alive)
             && !!(S.countries.get('156') && S.countries.get('156').alive)
             && !atWar('jap', '156'),
    actor: ['jap'],
    act: () => { const w = G.scriptWar('jap', '156'); if (w) surprise(w); },
    skipAct: () => news('日本暂缓侵华，中日仍处紧绷对峙。', true) },

  // 3 德奥合并：德国和平吞并奥地利
  { id: 'anschluss', date: dayOf(1938, 3, 12), title: '德奥合并',
    txt: '德国吞并奥地利，中欧版图剧变。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('040') && S.countries.get('040').alive),
    actor: ['276'],
    act: () => G.scriptAnnex('276', '040', '1938年3月12日德奥合并——奥地利并入德意志帝国，国家被和平吞并。'),
    skipAct: () => news('奥地利拒绝并入德国，德奥关系紧张。', true) },

  // 4 慕尼黑协定：真实选择——接受=外交吞并捷克斯洛伐克；拒绝=德国对捷宣战（英法不再绥靖，捷克斯洛伐克存续）
  { id: 'munich', date: dayOf(1938, 9, 30), title: '慕尼黑协定',
    txt: '英法奉行绥靖政策，捷克斯洛伐克苏台德地区被割让给德国。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('cze') && S.countries.get('cze').alive)
             && !atWar('276', 'cze'),
    actor: ['276', '826', 'fra'],
    choice: {
      prompt: '英法奉行绥靖政策，将捷克斯洛伐克拱手让给德国。\n\n接受：德国和平吞并捷克斯洛伐克。\n拒绝：英法不再绥靖，德国将直接对捷克斯洛伐克宣战。',
      accept: '接受', refuse: '拒绝',
    },
    act: () => G.scriptAnnex('276', 'cze', '慕尼黑协定——英法绥靖，捷克斯洛伐克并入德国。'),
    skipAct: () => { news('英法拒绝慕尼黑协定，德国对捷克斯洛伐克宣战。', true); G.scriptWar('276', 'cze'); } },

  // 5 波兰战役：德国闪击波兰，二战爆发（玩家德国可选择克制——国内动荡 + 放弃东欧）
  { id: 'poland', date: dayOf(1939, 9, 1), title: '波兰战役',
    txt: '德国闪击波兰，第二次世界大战爆发！英法对德宣战但按兵不动——静坐战开始。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('616') && S.countries.get('616').alive)
             && !atWar('276', '616'),
    actor: ['276'],
    choice: {
      prompt: '是否闪击波兰？\n\n进攻：发动闪击战吞并波兰——东欧尽收囊中，但战争的车轮就此转动。\n克制：暂缓入侵——放弃波兰，主战派不满、国内动荡，生产受损 180 天。',
      accept: '闪击波兰', refuse: '暂缓入侵',
    },
    act: () => G.scriptWar('276', '616'),
    skipAct: () => { refuseCost(); news('德国放弃入侵波兰——主战派不满，国内动荡，生产受损。', true); } },

  // 6 法国战役：德国闪击法国；意大利趁火打劫；英国参战（scriptWar 自带存活检查，死国自动跳过）
  { id: 'fall_gelb', date: dayOf(1940, 5, 10), title: '法国战役',
    txt: '德军绕过马奇诺防线，对法国发动闪电战；意大利趁火打劫，英国正式参战。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('fra') && S.countries.get('fra').alive)
             && !atWar('276', 'fra'),
    actor: ['276'],
    choice: {
      prompt: '是否发动法国战役？\n\n进攻：绕过马奇诺防线闪击法国——意大利趁火打劫，英国参战。\n克制：暂缓西线——西线暂稳，但放弃攻取法国，主战派不满、国内动荡，生产受损 180 天。',
      accept: '闪击法国', refuse: '暂缓西线',
    },
    act: () => { G.scriptWar('276', 'fra'); G.scriptWar('ita', 'fra'); G.scriptWar('826', '276'); },
    skipAct: () => { refuseCost(); news('德国暂缓西线攻势——主战派不满，国内动荡，生产受损。', true); } },

  // 7 巴巴罗萨行动：德国闪击苏联（玩家德国可选择维持和平——苏联趁隙扩军 + 国内动荡）
  { id: 'barbarossa', date: dayOf(1941, 6, 22), title: '巴巴罗萨行动',
    txt: '德国撕毁《苏德互不侵犯条约》，入侵苏联。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('sov') && S.countries.get('sov').alive)
             && !atWar('276', 'sov'),
    actor: ['276'],
    choice: {
      prompt: '是否发动巴巴罗萨行动？\n\n进攻：撕毁《苏德互不侵犯条约》闪击苏联——苏联迎来最黑暗的时刻。\n克制：维持与苏联的和平——苏联利用窗口扩充军备（+15 师），主战派不满、国内动荡，生产受损 180 天。',
      accept: '闪击苏联', refuse: '维持和平',
    },
    act: () => { const w = G.scriptWar('276', 'sov'); if (w) surprise(w); },
    skipAct: () => { const sov = S.countries.get('sov'); if (sov && sov.alive) sov.army += 15; refuseCost(); news('德国维持与苏联和平——苏联趁隙扩军 15 师，主战派不满、国内动荡。', true); } },

  // 8 珍珠港事件：日本偷袭美国，同时南进英属印度（bri 死则跳过；玩家日本可暂缓——美国工业趁隙增长）
  { id: 'pearl', date: dayOf(1941, 12, 7), title: '珍珠港事件',
    txt: '日本偷袭珍珠港，同时南进英属印度（马六甲方向），太平洋战争爆发。',
    when: () => !!(S.countries.get('jap') && S.countries.get('jap').alive)
             && !!(S.countries.get('840') && S.countries.get('840').alive)
             && !atWar('jap', '840'),
    actor: ['jap'],
    choice: {
      prompt: '是否偷袭珍珠港？\n\n进攻：偷袭美国并南进英属印度——太平洋战争爆发，但也把美国拖入战争。\n克制：暂缓南进——美国工业趁隙增长（+5 工厂），海军派不满、国内动荡，生产受损 180 天。',
      accept: '偷袭美国', refuse: '暂缓南进',
    },
    act: () => { G.scriptWar('jap', '840'); G.scriptWar('jap', 'bri'); },
    skipAct: () => { const us = S.countries.get('840'); if (us && us.alive) us.ind += 5; refuseCost(); news('日本暂缓南进——美国工业趁隙增长，海军派不满、国内动荡。', true); } },

  // 9 诺曼底登陆：盟军开辟第二战场（若美国已在对德作战则跳过登陆事件）
  { id: 'overlord', date: dayOf(1944, 6, 6), title: '诺曼底登陆',
    txt: '盟军开辟第二战场，纳粹德国的覆灭进入倒计时。',
    when: () => !!(S.countries.get('276') && S.countries.get('276').alive)
             && !!(S.countries.get('840') && S.countries.get('840').alive)
             && !atWar('840', '276'),
    actor: ['840', '826'],
    act: () => { if (S.countries.get('840') && S.countries.get('840').alive) G.scriptWar('840', '276'); if (S.countries.get('826') && S.countries.get('826').alive) G.scriptWar('826', '276'); },
    skipAct: () => news('盟军暂缓登陆西欧。', true) },
];

// ======== 每日事件检查 ========
// 逐事件：S.day === ev.date 且未触发 → 进入处理。
// when() 为 false → 静默跳过（记 eventsDone，不弹窗不新闻——吞波兰后无「波兰战役」幽灵事件）。
// when() 为 true：玩家 ∈ actor 且存活且有 choice → 弹双按钮（接受→act / 拒绝→skipAct）；
//                 否则 → 新闻 + act()。
G.checkEvents = function () {
  for (const ev of EVENTS) {
    if (S.day !== ev.date || S.eventsDone.has(ev.id)) continue;
    if (!ev.when()) { S.eventsDone.add(ev.id); continue; }
    const pc = S.countries.get(S.player);
    if (pc && pc.alive && ev.choice && ev.actor.includes(S.player)) {
      // 玩家决策：接受走历史走向 act，拒绝走偏离 skipAct；选择记录进 S.eventChoices（随存档）
      G.modal(ev.title, ev.choice.prompt, [
        { t: ev.choice.accept, f: () => { S.eventChoices[ev.id] = 'accept'; ev.act(); } },
        { t: ev.choice.refuse, f: () => { S.eventChoices[ev.id] = 'refuse'; ev.skipAct && ev.skipAct(); } },
      ]);
      S.eventsDone.add(ev.id);
    } else {
      news(`📜 ${ev.title}：${ev.txt}`, true);
      ev.act();
      S.eventsDone.add(ev.id);
    }
  }
};
