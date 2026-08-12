# 铁与火 1936 · 引擎接口契约（stage1 前线引擎版）

> 本文档是 stage2/3/4 唯一接口依据：改引擎先改本文档再改代码。
> 版本：stage1 完成时快照 + 防雪球四杠杆（SCHEMA=8，line 可退可进模型 + 训练队列 + 战争吞并消化）+ stage1.7 玩家吞大国时间门（`MAJOR_GATE` 史实门禁日约束玩家吞大国节奏）。与 `src/main.js`、`src/war.js`、`src/combat.js`、`src/config.js` 实装一致。
> 说明：stage2 会并行重写 events.js / ai.js / ui.js / tutorial.js，本文档的「兼容要求」章节是这些子系统的边界约束。

---

## 1. 核心模型（一句话）

`line ∈ [-1,1]` 是**可退可进的惯性战线**，不是单调进度累积器；每日推进 `dLine` 取决于当日双方有效战力比与深入惩罚，**补给/装备/战备是会被消耗、可再生的存量**，一方资源枯竭 → 有效战力塌缩 → line 回退。国家单元 = 整国（无省份），占领 = 整国翻色（吞并）。

三防振荡摩擦：
- **深入惩罚**：`drag = LINE_DRAG × sign(line) × line²`，推进越深阻力越大
- **战备惯性**：交战消耗战备（`read −= READ_DROP×intensity`），只有 hold/defend/retreat 姿态才恢复
- **补给深位非线性**：存量见底触发 `SUPPLY_COLLAPSE`（战力塌到 30%）慢速回推，不日频摆动

---

## 2. 全局状态 `S`（main.js）

新增/变更字段（其余沿用）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `S.playerPlan` | `{div,fact,res,resv}` | 玩家生产分配 4 线，**硬和 = 1**。默认 `{div:0.35, fact:0.3, res:0.25, resv:0.1}`。div=造师/fact=造厂/res=科研/resv=军需储备 |
| `S.eventChoices` | `{}` | 事件选择记录（stage2 事件系统用） |
| `S.powerHist` | `[{day, pow}]` | 玩家战力历史（预警用，取代旧 effHist；存 `G.powerOf` 快照） |
| `S.ipStock` | `number` | **兼容残留**：旧军费国库概念已删，引擎不再使用；`ui.js` 仍读，stage3 清 |
| `S.player` / `S.diff` / `S.pBonus` / `S.aiAgg` / `S.aiProd` | | 不变。`pBonus = C.PLAYER_BONUS[diff-1]`（**stage1.5 改 `[1.45,1.0,1.0]`：普通/困难无隐藏作弊，简单保留 +45% 指挥辅助并在 UI 明确披露**），`aiAgg/aiProd = [0.8/1.0/1.25]、[1.0/1.0/1.12][diff-1]` |

**已删除**：`S.effHist`（由 `S.powerHist` 取代）。

---

## 3. 国家运行时对象 `c`（seedWorld 装配）

`c = S.countries.get(key)`。静态几何/元数据来自 `WORLD_DATA`；运行时新增字段：

| 字段 | 初始值 | 说明 |
|---|---|---|
| `c.equip` | `c.ind × C.EQ_START` | 装备存量，上限 `ind×EQ_LIMIT`，会消耗、可再生产（resv 分流补充） |
| `c.supply` | `c.ind × C.SUPPLY_START` | 补给存量，上限 `ind×SUPPLY_LIMIT`，会消耗、可再生产 |
| `c.tl` | `0` | 后勤科技等级（0-3），`TECH_L[tl]` 倍率，越高补给耗越低 |
| `c.garrison` | `0` | 驻军 = `conquered×GARRISON_PER_CONQ`，**每日由 `G.availableOf` 重算**，锁死不可前线 |
| `c.neigh` | `[...new Set([...adj, ...rivals])]` | 运行时邻接；吞并继承 `[...W.neigh, ...L.neigh, ...L.adj]`；随存档保存，读档优先用 |
| `c.assimGain` | `0` | 待回升被吞产能（`productionDay` 按 `ASSIM_DAYS` 线性释放） |
| `c.training` | `0` | **训练中师数**（防雪球杠杆 1）：新编成的师不直接进 `army`，先进训练队列 `DIV_TRAIN_DAYS` 天（战时 `×TRAIN_WAR_MULT`）才转 `army` 可上前线。**不可上前线**（`availableOf` 不含 training），战损只烧 army |
| `c.trainingFloat` | `0` | 训练进度（0-1 浮点，满 1 师转 `army`） |
| `c.research` | `null` | `{type:'w'|'i'|'l', lvl, cost, done}` |
| `c.truceUntil` / `c.mobUntil` | `0` | **全局**休战截止日（仅吞并后 `TRUCE_DAYS` 设，防雪球）/ 动员截止日 |
| `c.truce` | `{}` | **per-pair 休战表**（stage1.6 加）：`{对手key: 截止日}`。有限和平/白和只写 per-pair，**不写全局 truceUntil**——和 A 停战不影响宣第三方，杜绝「宣战→立即和谈→全局免战」刷子 |
| `c.startArmy` / `c.startInd` | 元数据 | 和平/上限判断基准（史实格局） |
| `c.isPlayer` | `false` | 玩家标记（`newGame` 显式置 true） |

**修复**：`rivals` 读取已改为 `d.meta.rivals || []`（旧代码漏了 `|| []`，无 rivals 的国家会得到 `undefined`）。

---

## 4. 战争对象 `War`（`S.wars` Map：id → War）

`G.declareWar` / `G.scriptWar` 创建；**旧式 scriptWar 战争缺新字段，首次进入 `combatFrontDay` 时由 `G.normalizeWar` 补默认**。

| 字段 | 语义 |
|---|---|
| `w.id` / `w.a` / `w.b` | 战争号 / 攻方 key / 守方 key |
| `w.line` | **战线位置 `∈[-1,1]`**。>0 = a 推入 b；<0 = b 推入 a。负向可退（反推） |
| `w.commitA` / `w.commitB` | 双方投入师数。受 `Σcommit ≤ availableOf` 约束（`setFront` 与每日自纠降编都做） |
| `w.postureA` / `w.postureB` | `'attack'|'hold'|'defend'|'retreat'`，影响推进速度/损耗/战备恢复/战力 |
| `w.readA` / `w.readB` | 双方战备 `∈[0,1]`（×`readFactor = 0.4+0.6×read`） |
| `w.days` / `w.lastContact` | 已进行天数 / 最后有效接触日（|dLine|>0.0005 才刷新；90 天无接触 → 有限和平） |
| `w.aStart` / `w.bStart` | 开战时双方兵力（双方残和平判定用） |
| `w.surpriseSide` / `w.surpriseUntil` | 闪击突袭标记：`surpriseSide` 是被突袭方之外的一侧发起，`surpriseUntil` 窗口内守方战备被压制到 `SURPRISE_READ_START` 后按 `SURPRISE_RAMP` 天线性恢复 |
| `w.sea` | **海路战争标记**（stage1.5 加）：该对邻接来自 `SEA_ADJ` 战略海路（无陆地接壤）→ `declareWar`/`normalizeWar` 置 `true`。海路战争跨海损耗 ×`SEA_LOSS_MULT`、吞并体量门槛 ×`SEA_BODY_MULT`、有限和平休战 `SEA_TRUCE`（岛国战争防每 2 年重开） |
| `w.playerAgg` | **玩家主动宣战标记**（stage1.7 加）：`declareWar` 攻方是玩家 → `true`；`scriptWar`（脚本宣战）不设 → falsy。驱动「玩家吞大国时间门」（见 `settleFront`）——玩家主动宣战吞历史大国须过 `MAJOR_GATE` 史实门禁日；AI 走脚本线（无 playerAgg + bypass）不受影响 |
| `w.pA` / `w.pB` | **shim（stage3 删）**：`pA=max(0,line)`、`pB=max(0,-line)`。旧 ai.js/events.js/ui.js 读进度条用的兼容字段，每次 applyFront 同步 |

旧式 scriptWar（events.js 创建）字段：`{id, a, b, pA:0, pB:0, days:0, lastContact, aStart, bStart}`。事件可写 legacy 字段 `w.cap`（旧推进封顶，新引擎忽略）、`w.surprise`（旧数值倍率，normalizeWar 迁移为 `surpriseUntil` 标记）、`w.sovSurge/sovSurgeSide`（旧苏军反扑，新引擎忽略）。

---

## 5. 引擎方法 `G.*`（签名 + 语义）

### 5.1 战线引擎（war.js）—— 核心

| 方法 | 签名 | 语义 |
|---|---|---|
| `G.availableOf` | `(c) → number` | 可用师 = `max(0, army − garrison)`；**内部重算并写回 `c.garrison`** |
| `G.evalFront` | `(c, w, side) → number` | 单战线当日有效战力 e = `commit × TECH_W[tw] × TECH_L[tl] × readFactor(readOf) × equipFactor × supplyFactor × POSTURE_MULT[posture] × (isPlayer?pBonus:1)`。**只读，不改任何数值**。玩家吞大国节奏由 `settleFront` 时间门约束（不在战力上惩罚——战力惩罚 0.8 会卡死玩家、0.85 仍滚雪球，陡峭阈值无稳定中间值） |
| `G.powerOf` | `(c) → number` | 国家总战力 = 所有参与战线 e 之和。**和平期返回潜在战力估算**（按 `INITIAL_FRAC` 投入单战线、posture=hold），避免 AI/情报在和平期得到 0。这是对 spec 的刻意扩展，`effOf` 别名依赖它 |
| `G.mayDeclare` | `(ak, bk, coalition?) → bool` | 开战合法性：存活/邻接/无重复/战争上限（玩家 `PLAYER_WAR_CAP`=3，AI `AI_WAR_CAP`=2）/休战（coalition 豁免）/历史时机门 `MAJOR_GATE`（AI 攻历史目标早于门禁日不可，脚本与玩家宣战豁免） |
| `G.declareWar` | `(ak, bk, coalition?) → bool` | 合法则创建战争：`line:0`、**初始 commit = 扣除已投入其他战线的兵力**（`initCommitOf = min(max(0, availableOf−已投入), army×INITIAL_FRAC)`，多线开战总投入 ≤ 可用师，防超编 45 师开三线 54）、`posture='hold'`（攻）/`'defend'`（守）、`read:1`、`lastContact=day`、`aStart/bStart`、**`playerAgg`（攻方是玩家 → true，驱动玩家吞大国时间门；scriptWar 不设）**。**已投入累加必须 `|| 0` 兜底**：scriptWar 旧式战争首次 normalizeWar 时自身 commit 未赋值，裸累加 undefined → NaN → line 恒 0，整场战争推不动（德国 1940 被英吞、波兰拿不下的根因） |
| `G.setFront` | `(wid, side, patch:{posture?,commit?}) → bool` | 分兵/姿态调整。commit 受 `Σcommit ≤ availableOf` 约束（重分配）。**增兵绝不减兵**（至少保持当前，至多到可用余量）；**减兵允许归零**（次要战线完全撤出，修幽灵超编——不再 0.1 保底） |
| `G.combatFrontDay` | `()` | **每日战线结算（三遍 buffer）**：① 每日自纠降编（Σcommit 超可用师 → 按比例压缩，**允许降到 0**——兵力不足就撤线，防 3 师开 3 线幽灵超编）→ ② PASS1 快照计算 `frontDay` 写 buffer（**只读**）→ ③ PASS2 统一 `applyFront` → ④ PASS3 结算 `settleFront`（**按 `w.id` 排序遍历**，同日多线结算结果确定，不依赖 Map 插入序；被删除战争跳过） |
| `G.normalizeWar` | `(w)` | **防御性兼容**：旧式战争缺 `line/commit/posture/read` → 首次补默认（line=0、commit=min(availableOf,army×INITIAL_FRAC)、posture=defend、read=1）；迁移旧 `w.surprise` 数值 → `w.surpriseUntil` 标记；同步 pA/pB shim |
| `G.frontDay` | `(w) → buf|null` | 快照计算：`eA/eB`（evalFront）→ `ratio` → **占优方姿态决定战线方向**：`willing = POSTURE_PUSH[占优方姿态]`（attack 1.0 / hold 0.5 / defend 0.1 / retreat −1.0）→ `push = DAILY_PUSH×(ratio−1)×DEF_ADV×willing`；`retreat` 时 `push = min(push, −RETREAT_SPEED)` **强制回撤**；`drag = LINE_DRAG×sign(line)×line²` 仅 `willing>0`（推进方）生效 → `dLine = clamp(push−drag, ±MAX_DAILY)`。返回 `{id, eA, eB, dLine, intensity}`（`intensity = |dLine|×INTENSITY_K + BASE_ATTR`） |
| `G.applyFront` | `(buf)` | 统一写回：`days++`、`line = clamp(line+dLine, ±1)`；师损耗 `army −= commit×ATTR_×POSTURE_LOSS[posture]×intensity`（攻方 ATTR_A，守方 ATTR_D；**海路战争 `w.sea` 时 ATTR ×`SEA_LOSS_MULT`**）；装备耗 `equip −= commit×EQ_BURN×intensity`（守方 ×0.7）；补给耗 `supply −= commit×SUPPLY_BASE×(1+SUPPLY_DEPTH×max(0,推进深度))×(1/TECH_L[tl])`；战备 `read −= READ_DROP×intensity + RR(posture)`（attack 不恢复）；|dLine|>0.0005 刷新 lastContact；同步 pA/pB shim |
| `G.settleFront` | `(w)` | 结算：**玩家吞大国时间门（stage1.7）**——`w.playerAgg && 胜者是玩家 && 败者.startInd ≥ MAJOR_IND && S.day < MAJOR_GATE[败者key]` → limitedPeace「未到吞并历史时机」（玩家不能 1937 一口吞法——贴史实节奏，4/4 推到 1941-43；推进正常不卡死，到点即可吞；MAJOR_GATE 双向保护——英国 AI 门禁日（1940.5.10）前也宣不了玩家 → 玩家提前打法不被英国背刺）。通过后：`line≥1` → 体量比检查（`BODY_IND/BODY_ARMY`，**海路战争 ×`SEA_BODY_MULT`**）通过则 `annex`，否则 `limitedPeace`；`line≤−1` 对称；否则 `peaceCheck` |
| `G.peaceCheck` | `(w)` | 三条自动和平路径：① 失去接触 `NO_CONTACT_DAYS`(90) 天 → limitedPeace；② 双方兵力都 `< 起始×BOTH_WEAK_ARMY(0.3)` 且 `|line|<BOTH_WEAK_P(0.15)` → limitedPeace；③ 超 `FORCE_PEACE_DAYS`(500) 天 → 强制 limitedPeace |
| `G.limitedPeace` | `(w, reason?)` | 不吞并、删战争；`|line|≥LIM_PEACE_GAIN(0.3)` 时胜方按 `min(|line|×INDEMNITY,1)` 转移败方补给/装备存量（受上限约束）；双方 **per-pair 休战** `A.truce[b]=day+truce`（`LIM_TRUCE_DAYS`(90)，海路 `SEA_TRUCE`(180)）——**不写全局 truceUntil**；reason 写新闻 |
| `G.whitePeace` | `(w, reason?)` | 无赔款，双方 **per-pair 休战** `WHITE_TRUCE`(60)（不写全局 truceUntil） |
| `G.playerPeace` | `(wid) → bool` | **玩家主动议和（含全部门槛，stage1.6 加）**：① 开战未满 `MIN_PEACE_DAYS` 拒（弹窗「未满 N 天不能单方面议和」）；② 敌方有效战力 > 我方×`PEACE_REFUSE_RATIO` 拒（弹窗「敌方占优拒绝」）；通过则 `limitedPeace`。`frontPeace`/`doPeace`/`doSurrender`/`doRetreat` 的和平部分统一走它 |
| `G.aiSurrender` | `(key)` | AI 求和：任一线 key 侧 `line≤−0.7` → limitedPeace「主动求和」；`≤−0.9` → 体量比放行则吞并，否则 limitedPeace「战局崩溃宣布投降」 |
| `G.annexResources` | `(W, L, overF, warMode)` | **吞并资源结算公共函数**（combat.js，防雪球杠杆 2/3）：`warMode=true`（战争吞并）→ 工业立即 `L.ind×ASSIM_BASE(0.15)×overF`，余量入 `assimGain` 按 360 天释放；人口 `L.pop×POP_TAKE×overF`；装备/补给缴获缩水 `×LOOT_FRAC(0.25)`（破损军火）。`warMode=false`（和平吞并 scriptAnnex）→ **立即全收**（`ind/pop += L×overF`），无缴获 |
| `G.annex` | `(wk, lk, w)` | **战争吞并**：资源走 `G.annexResources(W,L,overFactorOf(W),true)`（工业 15% 立即 + 85% 消化、缴获 25%）；`polys` 拼接；`army×=ANNEX_ARMY(0.9)`；邻接继承；`conquered` 追加（含被吞者的属国）；结束败者所有战争；胜者休战 `TRUCE_DAYS`(180)；败者 `alive=false` + 移出 Map；玩家被吞 → 亡国流程 |

### 5.2 国家 / 生产 / 预警 / 存档（main.js）

| 方法 | 语义 |
|---|---|
| `G.seedWorld()` | 从 `WORLD_DATA` 装配国家（含 equip/supply/tl/garrison/neigh 初始值） |
| `G.newGame(playerKey, diff)` | 开局（置 isPlayer、pBonus、aiAgg/aiProd、清 wars/news/eventsDone，SCHEMA=8 存档） |
| `G.tick()` | 每日：`productionDay → combatDay → (每 AI_TICK 天) aiTurn → checkEvents`；玩家灭国弹窗、目标胜利判定、战力预警（powerHist）、每 180 天自动存档 |
| `G.productionDay()` | 日产出 `ip = ind×TECH_I[ti]×(isPlayer?1:aiProd)`；可分配 `base = ip×(1−CG_FLOOR)`；计划 = 玩家 `S.playerPlan` 或 AI `G.aiPlan(c)`（`plan.resv||0` 兜底）；各线 clamp `≤1`，**总超 1 才按比例压缩**（无静默归一化）；科研 `research.done += base×res`，完成时升 `tw/ti/tl` 并自动续研；**造师（训练队列）**：`armyFloat` 攒够 ≥1 且装备够（`×DIV_EQUIP_COST`）→ 立即扣装备、进 `training`（不直接进 army），每日 `trainingFloat += training/训练天数`（战时 `DIV_TRAIN_DAYS×TRAIN_WAR_MULT`，和平 `DIV_TRAIN_DAYS`），满 1 师转 `army`；容量上限 `min(pop×动员倍数, ind×EQ_LIMIT)` **含 training**（战时 `MAN_LIMIT_WAR`，`mobUntil` 续期）；造厂 `factFloat += base×fact/(FACTORY_COST_BASE + FACTORY_COST_GROWTH×max(0,ind−startInd))`（上限 `startInd×FACTORY_LIMIT`）；军需储备 `supply += sv×RESV_SPLIT[0]`、`equip += sv×RESV_SPLIT[1]`（上限约束）；驻军日耗 `supply −= GARRISON_SUPPLY×征服数` |
| `G.evalWarn()` / `G.nextThreatOf()` | 战力预警：① 任一线敌方净推进 ≥`WARN.EDGE`(0.7) → 亡国边缘（critical）；② 征服 ≥`WARN.CONQ`(3) 且 `garrison ≥ availableOf×WARN.DRAG`(0.7) → 补给告急；③ 近 `DROP_DAYS` 日战力跌 ≥`DROP` 且弱于威胁 → 战力缩水；④ ≥2 线且一线净负 >30% → 多线预警。`nextThreatOf`：目标模式取存活历史目标最弱者，沙盒取邻国最弱者 |
| `G.save()` / `G.load()` / `G.reset()` | **SCHEMA=8**；存档含 countries 全运行时字段（equip/supply/tl/garrison/neigh/**polys**——吞并后领土转移、**training/trainingFloat**——训练队列）、wars 全字段（line/commit/posture/read/surprise/pA/pB）、playerPlan/eventChoices/warSeq/events；读档优先用存档 `neigh`；**旧 schema 安全丢弃**；读档时存档外国家移出 Map（防复活） |

### 5.3 战斗指挥 / 亡国诊断（combat.js）

| 方法 | 语义 |
|---|---|
| `G.doFocus()` | **stub（stage3 重写）**：返回 false，新闻提示「集中兵力已移除——请用战线分兵与姿态管理」 |
| `G.doReserve()` | **stub（stage3 重写）**：同上 |
| `G.doRetreat(wid)` | 设玩家方 posture=`'retreat'` + `limitedPeace`（撤退止损脱离接触） |
| `G.diagnoseDeath(L, W, w, nFronts)` | 全中文亡国原因段落：战争天数、开战时/亡国兵力、补给枯竭、驻军过度扩张占比、撤退姿态、多线分摊、战力倍差、科技差、闪击突袭 |

### 5.4 兼容别名（main.js / 旧子系统用）

| 方法 | 语义 |
|---|---|
| `effOf(c)` | = `G.powerOf(c)`（旧 ui.js/ai.js 引用，stage3 后删） |
| `effInWar(c, wars)` | 参战战力：多线 `÷√战争数` 分摊 |
| `warsOf(key)` | 该国参与的全部战争数组 |

### 5.5 第三方（stage2 前仍由旧文件提供，勿在此改）

- `G.scriptWar(ak, bk)` — events.js：脚本宣战，绕过休战/战争数检查。创建**旧式战争**（无 line/commit/posture/read），由 `normalizeWar` 兜底
- `G.scriptAnnex(wk, lk, reason)` — events.js：脚本直接吞并
- `G.ensureResearch(c)` / `G.aiPlan(c) → {div,fact,res,resv}` — ai.js（四线和恒 = 1，含 resv）
- `G.aiTurn()` — ai.js：AI 宣战/求和/生产策略，每 `AI_TICK`(7) 天。**大国战争不介入**：目标（非制衡联盟 menace）已与另一大国（`startInd ≥ MAJOR_IND`）开战 → 跳过。史实合理性——1941 日本选南进不北进攻苏、美国 1944 诺曼底才开辟西线；脚本宣战与制衡联盟不受此限，避免「日本夹击苏联 58 天吞」「美国 1942 提前反推德国」
- **AI 常备军机制**（aiPlan 和平期）：常备目标 = `min(pop×MAN_LIMIT, organicInd×EQ_LIMIT)×READY_FRAC(0.7)`，其中 `organicInd = min(ind, startInd×FACTORY_LIMIT)`（自建工厂抬常备、吞并所得不抬——防苏联常备冻死也防日本吞并雪球顶格）；已足则 `div=0` 冻结扩军，战争动员（MAN_LIMIT_WAR）才是爆兵主力
- `G.checkEvents()` — events.js：脚本事件时间线
- `G.doPeace(wid)` / `G.doSurrender(wid)` — ui.js：包装 whitePeace / aiSurrender

---

## 6. 事件对象 schema（stage2 重写版：条件事件 + 玩家选择）

```js
{ id: '<kebab>', date: <游戏日>, title: <中文标题>, txt: <中文正文>,
  when: () => bool,                    // 世界状态守卫：false → 当天静默跳过（记 eventsDone，不弹窗不新闻）
  actor: ['<key>', ...],               // 决策方国家 key 列表
  choice: { prompt, accept, refuse },  // 玩家 ∈ actor 时弹双按钮；accept→act()，refuse→skipAct()
  act: () => void,                     // 历史走向动作
  skipAct: () => void }                // 拒绝后的偏离走向（默认无 = 纯新闻声明偏离）
```

`G.checkEvents()` 行为（进入处理条件：`S.day === ev.date && !S.eventsDone.has(ev.id)`）：

- `when()` 为 false → 直接 `S.eventsDone.add(ev.id)` **静默跳过**（不弹窗不新闻——吞波兰后无「波兰战役」幽灵事件、灭苏后无「巴巴罗萨」幽灵事件）
- `when()` 为 true：
  - `S.player ∈ ev.actor` 且玩家国家存活且有 `choice` → `G.modal(ev.title, ev.choice.prompt, [{t:accept, f:()=>{S.eventChoices[ev.id]='accept'; ev.act()}}, {t:refuse, f:()=>{S.eventChoices[ev.id]='refuse'; ev.skipAct&&ev.skipAct()}}])`；随后 add eventsDone
  - 否则 → `news('📜 '+title+'：'+txt, true)` + `ev.act()`；add eventsDone
- `G.modal` 是 ui 层函数（浏览器弹窗；sim 里 stub 为 no-op），事件代码只负责传按钮与回调
- `S.eventChoices` 随 SCHEMA 8 存档（key = 事件 id，value = `'accept' | 'refuse'`）；事件只写不读

脚本动作约束：
- `G.scriptWar(ak, bk)` 保留签名：绕过休战/战争数检查，创建**旧式战争**（无 line/commit/posture/read），由 `normalizeWar` 首次进入时补默认
- 闪击突袭用**新机制**：写 `w.surpriseSide = <攻方key>` + `w.surpriseUntil = S.day + C.SURPRISE_RAMP`（窗口内被突袭方战备压到 `SURPRISE_READ_START` 后按 `SURPRISE_RAMP` 天线性恢复）。**不要写旧的 `w.surprise` 数值**（`w.cap`/`w.sovSurge*` 新引擎忽略）
- `G.scriptAnnex(wk, lk, reason)` 保留签名（**和平吞并**）：走 `G.annexResources(W,L,overF,false)` **立即全收**（工业/人口完整继承，无消化、无缴获——德奥合并/慕尼黑史实线不受战争吞并惩罚），`polys` 拼接、邻接继承、`conquered` 追加（与 combat/annex 同逻辑）；玩家被吞走亡国流程

---

## 7. 配置常量 `C`（config.js）

### 新增（本阶段核心）

| 常量 | 值 | 说明 |
|---|---|---|
| `CG_FLOOR` | 0.12 | 消费品地板（不可分配） |
| `RESV_SPLIT` | [0.5,0.5] | 军需储备：补给/装备各半 |
| `FACTORY_COST_BASE` / `GROWTH` | 150 / 8 | 造厂边际成本 |
| `EQ_LIMIT` / `SUPPLY_LIMIT` | 5 / 10 | 装备/补给存量上限（×ind） |
| `EQ_START` / `SUPPLY_START` | 0.6 / 0.5 | 初始存量（×ind） |
| `TECH_W` / `TECH_I` / `TECH_L` | [1,1.12,1.25,1.4,1.6] / [1,1.08,1.17,1.27] / [1,1.1,1.22,1.35] | 武器/工业/后勤科技倍率 |
| `RESEARCH` | {w:{max:4,costs:[3000,4500,6500,9000]}, i:{max:3,costs:[2500,4000,6000]}, l:{max:3,costs:[2500,4000,6000]}} | 科研字典（总成本 48000 IP） |
| `DAILY_PUSH` / `LINE_DRAG` / `MAX_DAILY` / `DEF_ADV` | 0.02 / 0.03 / 0.06 / 0.9 | 日推进基数 / 深入惩罚 / 单日封顶 / 守方优势 |
| `INTENSITY_K` / `BASE_ATTR` | 1.5 / 0.012 | 战线强度 / 基本损耗底数 |
| `ATTR_A` / `ATTR_D` | 0.05 / 0.035 | 攻守方日损耗（吞并战争代价：打一场吞并损失兵力——防打完还有余力连战） |
| `EQ_BURN` | 0.10 | 装备耗 |
| `SUPPLY_BASE` / `SUPPLY_DEPTH` / `SUPPLY_COLLAPSE` / `SUPPLY_PER_DIV` | 0.05 / 1.8 / 0.3 / 1.2 | 补给耗基数 / 深入成本 / 见底塌缩 / 充足阈值 |
| `EQ_PER_DIV` / `EQUIP_COLLAPSE` | 1.5 / 0.6 | 装备充足阈值 / 见底塌缩 |
| `READ_DROP` / `READ_RECOVER_HOLD/DEFEND/RETREAT` | 0.02 / 0.015 / 0.025 / 0.03 | 战备消耗与恢复 |
| `SURPRISE_READ_START` / `SURPRISE_RAMP` | 0.6 / 130 | 闪击守方战备压制起点 / 恢复天数 |
| `LIM_TRUCE_DAYS` / `LIM_PEACE_GAIN` / `INDEMNITY` | 90 / 0.3 / 0.3 | 有限和平休战 / 赔款门槛 / 赔款比例 |
| `MIN_PEACE_DAYS` / `PEACE_REFUSE_RATIO` | 14 / 1.3 | **玩家主动议和门槛**（stage1.6 加）：开战未满 14 天不可单方面和谈（防「宣战→立即和平」刷子）；敌方有效战力 > 我方×1.3 时拒绝求和（劣势求和是战争风险，不能靠按钮规避） |
| `WHITE_TRUCE` / `TRUCE_DAYS` | 60 / 180 | 白和休战 / 吞并休战 |
| `NO_CONTACT_DAYS` / `BOTH_WEAK_ARMY` / `BOTH_WEAK_P` / `FORCE_PEACE_DAYS` | 90 / 0.3 / 0.15 / 500 | 三条自动和平路径阈值 |
| `GARRISON_PER_CONQ` / `GARRISON_SUPPLY` | 3 / 0.8 | 驻军锁师 / 驻军日耗（防雪球杠杆 4：占领成本上升——每征服 1 国锁 3 师不可前线、驻军补给更贵） |
| `INITIAL_FRAC` | 0.4 | 开战初始投入比例 |
| `POSTURE_PUSH` / `RETREAT_SPEED` | `{attack:1, hold:0.5, defend:0.1, retreat:-1}` / 0.02 | 姿态 → 推进意愿（占优方姿态决定战线方向；retreat 强制回撤，且 `push=min(push,−RETREAT_SPEED)`） |
| `POSTURE_LOSS` / `POSTURE_MULT` | `{attack:1.3, hold:1, defend:0.8, retreat:0.5}` / `{attack:1, hold:1, defend:1.05, retreat:0.8}` | 姿态 → 损耗 / 战力 |
| `SEA_LOSS_MULT` / `SEA_BODY_MULT` / `SEA_TRUCE` | 1.3 / 1.5 / 180 | 海路战争：损耗系数 / 吞并体量门槛乘数 / 有限和平休战 |
| `BODY_IND` / `BODY_ARMY` | 2 / 2 | 体量比吞并限制 |
| `ASSIM_BASE` / `ASSIM_DAYS` / `ASSIM_RECOVER_BASE` / `ASSIM_RECOVER_DECAY` / `ASSIM_MIN_RECOVER` | 0.15 / 720 / 0.85 / 0.04 / 0.35 | **战争吞并产能消化**（防雪球杠杆 2）：立即 15%，余 85% 按 `ASSIM_DAYS`（24 个月）线性释放。`ASSIM_RECOVER_DECAY 0.02→0.04`/国：帝国越大每块新领土消化越慢。**和平吞并（scriptAnnex）走全收路径，不走此表** |
| `LOOT_FRAC` | 0.25 | **战争吞并装备/补给缴获**（防雪球杠杆 3）：胜方缴获败方残余存量 ×0.25（破损军火）；和平吞并无缴获 |
| `DIV_TRAIN_DAYS` / `TRAIN_WAR_MULT` | 90 / 2 | **训练队列**（防雪球杠杆 1）：新编成师训练 3 个月（90 天）才可上前线；**连续战争疲劳**——战时训练 6 个月（180 天）。**90 而非 120**：训练过长会削 AI 德国 1941 兵力（巴巴罗萨 334 vs 苏联 521 打不赢），玩家提前横扫靠玩家吞大国时间门而非训练天数 |
| `ANNEX_ARMY` / `POP_TAKE` / `OVERSPREAD` | 0.9 / 0.3 / 0.10 | 吞并损耗 / 人口转化（战争吞并 30%，和平吞并全收）/ **征服回报递减 0.05→0.10**（帝国越大每块新领土价值越低） |
| `MAN_LIMIT` / `MAN_LIMIT_WAR` / `MOB_DURATION` / `FACTORY_LIMIT` / `DIV_COST` | 5 / 8 / 400 / 5 / 100 | 人力/工厂上限、动员、造师成本（stage1.5 DIV_COST 40→100：造师贵 2.5 倍，平时扩军/战时爆兵都要掂量） |
| `DIV_EQUIP_COST` | 1 | **造师消耗装备**（stage1.6）：每编成 1 新师消耗 1 装备；装备不足训练暂停（装备是硬约束——战争损耗烧穿装备后无法爆兵） |
| `MAJOR_IND` | 50 | 大国定义：startInd ≥ 50 → 历史大国。AI 机会主义猎杀非宿敌大国 → 大惩罚（防日本吞英/苏/美的雪球；德国打大国走脚本事件不受限）。**玩家吞大国时间门（stage1.7）**：玩家主动宣战吞 `startInd ≥ 50` 大国 → 须过 `MAJOR_GATE[败者key]` 史实门禁日（法/英 1940.5.10、苏 1941.6.22），未到 → `settleFront` limitedPeace「未到吞并历史时机」。玩家推进正常（战力无惩罚），到点即可吞——4/4 节奏实测 1942（吞法 1940.6/吞苏 1941.10/吞英 1942.6）；AI 走 scriptWar/scriptAnnex（无 playerAgg + bypass）豁免。玩家吞小国（波兰 45 < 50）不受限 |
| `AI_PEACE_LOSS` | 0.35 | AI 大劣势主动求和阈值（ai.js 引用） |
| `WARN` | {EDGE:0.7, CONQ:3, DRAG:0.7, DROP_DAYS:30, DROP:0.2, MARGIN:1.5} | 预警（EDGE 用 line，CONQ/DRAG 用驻军语义） |

### 已删除（引擎不再用，调用方 stage2/3 清理）

`FOCUS_MULT`、`FOCUS_COST`、`FOCUS_DURATION`、`RESERVE_*`、`WAR_OP_CD`、`IP_START`、`GARRISON`、`GARRISON_QUAD`、`CAP`、`DAILY_BASE`、旧 `FACTORY_COST`、`SURPRISE_DAYS`（→`SURPRISE_RAMP`）

### Legacy（events.js 仍引用，stage2 重写 events.js 后删）

`CAP_SLOW`、`SURPRISE_DAYS`、`BARBAROSSA_SURPRISE`、`SOV_SURGE`、`SOV_SURGE_RAMP`、`HARD_WAR`、`COALITION_CONQ`、`COALITION_SHARE`（后两者 ai.js 引用）

---

## 8. 关键不变量（stage2/3/4 不得破坏）

1. **经济预算硬和**：玩家 `playerPlan` 4 线 = 1；引擎只做防呆 clamp（各线 ≤1、总超 1 才压缩），**无静默归一化**
2. **三遍 buffer 结算**：`combatFrontDay` = 快照计算（只读）→ 统一 apply → 结算。**结算循环里绝不就地改双方数值**
3. **line 可逆**：`line` 是资源消耗的滞后镜像，不是单调进度。`MAX_DAILY` 单日封顶；`LINE_DRAG×line²` 深入惩罚
4. **资源驱动**：equip/supply/read 是消耗性存量，全力进攻必然烧穿补给；战略纵深决定推进距离
5. **和平机制**：无接触 90 天 / 双方残 / 超 500 天强制 → limitedPeace；休战 180（吞并）/90（有限）/60（白和）
6. **防雪球**：单日封顶 `MAX_DAILY`、体量比 `BODY_IND/ARMY`、**战争吞并消化**（15% 立即 + 85% 按 `ASSIM_DAYS` 释放）、**训练队列**（新师训练成军不可瞬间上前线）、**缴获缩水** `LOOT_FRAC`、**占领成本**（驻军锁师 3/国 + 补给 0.8/国）、人力 `min(pop×动员, ind×EQ_LIMIT)` 含 training、造厂边际成本递增、`OVERSPREAD` 征服回报递减。**和平吞并（scriptAnnex）立即全收，不受战争吞并惩罚**——惩罚精准打在快速战争征服上，史实外交线（德奥/慕尼黑）安全
7. **存档 SCHEMA=8**：不匹配安全丢弃；动态邻接 `neigh` 随存档保存；吞并领土转移靠 `polys` 随存档保存；**训练队列 `training/trainingFloat` 随存档保存**
8. **旧战争兼容**：任何来自 events.js 的旧式战争（无 line/commit/posture/read）必须能在 `normalizeWar` 下补默认运行

---

## 9. stage2/3/4 兼容要求

### stage2（events.js / ai.js 重写）
- events.js：`scriptWar`/`scriptAnnex` 保留签名；事件 `act` 可写 `w.surpriseSide` + `w.surprise`（迁移后为守方战备压制窗口）；删 legacy 常量引用
- ai.js：`G.aiPlan` 返回 `{div,fact,res,resv}`（四线和恒 = 1；常备军机制见 5.5）；宣战请走 `G.declareWar(ak,bk)`；求和走 `G.aiSurrender(key)`；战力判断用 `effOf`（=powerOf）或 `G.evalFront`

### stage3（ui.js / tutorial.js 重写）
- **`S.ipStock`、`C.FOCUS_*`、`C.RESERVE_*`、`C.WAR_OP_CD` 已删/已停用**：战备按钮改接线 `G.setFront(wid, side, {posture, commit})`（战线分兵 + 姿态管理），生产面板 4 线 `S.playerPlan`，军需储备条接 `resv`
- 战报进度条改读 `w.line`（不再有 pA/pB 之外的单调条；pA/pB shim 在 ui.js 重写后删）
- `effOf`/`effInWar` 兼容别名在 ui.js 改完 g 后删
- 预警文本已全部改 powerOf/line 语义（`S.warn` 字段结构不变）

### 通用
- 任何新 UI 显示战力用 `G.powerOf(c)`，不要自行遍历 commit/装备
- `S.playerPlan` 只由玩家面板写；引擎生产读它，不写它
