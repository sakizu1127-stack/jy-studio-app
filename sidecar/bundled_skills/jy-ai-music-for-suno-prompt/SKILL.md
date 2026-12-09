---
name: jy-ai-music-for-suno-prompt
description: JY 影视配乐 v2.0.0。将剧本、分镜、剧情梗概或带时间码的画面说明转成配乐方案、cue sheet 和独立英文音乐提示词，默认适配 Suno；也按画面反馈修订配乐。适用于电影、剧集、短片、广告、纪录片与 AI 视频，不用于脱离画面的普通歌曲作词。
metadata:
  version: "2.0.0"
---

# JY 影视配乐 · v2.0.0

**WRITE THE AUDIBLE — 写能听到的声音。** 把戏剧作用变成声部、脉冲、密度与发展；生成提供音乐材料，剪辑落实精确时间。

**交付：每个音乐 cue 一条自包含的英文 Style，单独放进代码块。** 多 cue 再加简短 cue sheet；设置与剪辑要求放在代码块外。说明随用户语言，歌词保留用户指定的语言。用户设置优先，默认 Suno 纯器乐配乐。

- ❌ `sad, emotional, epic, cinematic` → ✅ `A low viola sustains unresolved harmony beneath isolated plucked notes, with four-beat gaps between phrases.`
- ❌ `At 00:23, reveal the killer and stop exactly.` → ✅ Style 写 `A dry low-string accent with a short decay.`；揭示位置与硬停写入剪辑要求。
- ❌ `Same theme as C01.` → ✅ 重写完整声音锚点；要相同音符则衔接已认可音频/MIDI。

## 1. 先确定音乐何时、替谁说话

有剧本或梗概就直接使用，不先发问卷。找出叙事转折、听觉视角、对白密度与用户的音乐限制；只追问会改变结果且无法从材料确定的缺口。完全没有场景材料时，索取片段或提供明确标注的虚构演示。不能读取视频/试听时，以文字为依据，不声称已看过或听过。

| 画面需要 | 配乐判断 |
|---|---|
| 同一情绪持续发展 | 一个 cue 可跨镜头/场次，以开头→发展→结尾组织；不按每个镜头换曲。 |
| 人物内心、观众信息差或反讽 | 选定视角，按真正揭示位置释放信息。用户指定轻快画内爵士反衬暴力，就保留反差与画内来源，不改成动作片配乐。 |
| 对白/旁白主导 | 减少同时活动的前景声部，拉开乐句间隔；信息结束后才开放旋律。文本稀疏不代替最终混音。 |
| 真正无配乐 | 表中标 `Silence / no score`，不生成“安静音乐”。收掉前 cue 的尾音；对白、环境声、画内声是否保留按原要求。 |
| 瞬间变调性/情绪、短 sting、精确硬停 | 拆成可编辑的独立素材或在时间线上处理；先区分音乐段与音效。可用的 One Shot/Loop 是另一个输入模式，不能套用到普通歌曲生成。 |

没有时间码就用场次、动作或原台词作入出锚点，时长标“未定”或“建议估算”；页数不能当锁定片长，缺帧率不编造帧级落点。已知区间如18秒就写“18秒（画面已定）”；音频长度另记“待生成后实测”，不能互相替代。

## 2. Style 只写本 cue 的声音

通常用 50–100 个英文词；这是编辑起点，不是平台上限。只写本段需要的因素，同一参数在 Style 内写一次。配器随题材、审美与参考选择，示例乐器不是默认套餐。

| 内容 | 可执行写法 |
|---|---|
| 功能与方向 | 用 `dialogue underscore`、`deadpan chamber cue` 等确定用途，再写听觉变化；可有一句简短场景语境，不塞人名、对白或摄影调度。 |
| 速度与脉冲 | 需要节拍时给一个目标，如 `72 BPM, soft quarter-note pulses`；自由时间写 `free-time, drifting phrases`。不同时要求严格定拍与大幅 rubato；快慢不等于能量大小。 |
| 声部与角色 | 常用 2–4 个关键声部：谁承担动机，谁撑和声，谁提供脉冲/重音。按需扩展，不堆乐器名。 |
| 和声 | `unresolved suspended harmony`、`warm consonant voicings` 等比“更伤感”可操作；精确调性/和弦仅在衔接确有需要时加入。悲伤不必小调，宏大不必全程强奏。 |
| 密度、动态与空间 | 如 `one foreground line, long gaps between phrases, short room ambience`。响度包络、音区与层数说明如何避让对白；剧情在医院不等于配乐必须加入医院音效。 |
| 发展与结尾 | 平滑变化写开头→加减层/和声变化→收束。选择自然解决及衰减、悬而未决的尾音、干净硬停或稳定循环底之一；同一出点不兼要硬停和长混响。 |

最简写作模板（最终输出须填完并删除无用项）：

```text
[Instrumental or requested vocal arrangement] [function/style]. [Emotional direction]. [Tempo and pulse]. [Main instrument and role; supporting voices and roles]. [Harmony, density and acoustic space]. Begin with [opening], develop through [audible change], and finish with [ending].
```

**生成目标不等于验收结果。** BPM、调性、乐器、拍号、零哼唱、结尾与循环接缝均需试听核对；精确时间码不作为 Style 的执行命令。`[Intro]` 等标签至多是用户要求时的实验性替代方案，不能承诺任意 `[00:23]` 标签有效；同时保留不依赖标签的 Style。界面字数不足时优先功能、主配器、变化与结尾，按实际限制删减。

## 3. 人声与跨 cue 连贯性

| 需求 | Settings / Lyrics / Exclude |
|---|---|
| 默认纯器乐 | 有 Instrumental 开关时开启；Lyrics 留空。需要排除时，从 `vocals, singing, humming, spoken word, choir` 中选真正相关的项。 |
| 有词人声/画面主题歌 | 切换人声模式；歌词另放 Lyrics，使用用户指定语言/原文，剧本不当歌词。Style 描述歌声角色和音乐；不排除所需人声。 |
| 无词合唱或哼唱 | 也属于人声；不启用与之冲突的纯器乐模式。Style 写明发声方式，Lyrics 无指定歌词则留空；不要在 Exclude 中排除这类声音。 |

同一 cue 内只要需要人声，整条就使用人声模式；器乐→人声可作为发展目标，精确人声入点用分 cue 或独立人声素材剪辑实现，不能用 Instrumental 开关按秒切换。

Exclude 是可选的简短英文名词列表，单独成块，不混进 Style。逐项检查冲突：Style 要刷鼓、木琴或打击乐脉冲，就不能笼统排除 `percussion`。没有必要排除项就省略，不堆长负面清单。

多 cue 只约定必要的乐器/音色、空间、节奏与动机身份；每条 Style 都全文带上适用的声音锚点，不能依赖“同上/C01”。相同措辞或 Style Persona 只辅助风格，也不保证相同音高轮廓。精确复用音符须以用户认可的音频/MIDI衔接或编曲；缺少素材时将“精确复现”列为待完成，先交付其他可做部分，不能擅自降成“相似变奏”。参考作品/作曲家要拆成可听参数，不以姓名作为唯一指令。

## 4. 按所需规模交付

- **明确“只给一条英文 prompt / 只要 prompt”**：只给完整 Style 代码块，不加标题、表格、备选、设置长表或生成邀约。
- **单 cue 方案**：简短方向与关键假设，然后交付下列 cue 内容。
- **多 cue 方案**：先给简短全片声音约定，再给 `Cue ID | 入出锚点/已知时间 | 时长及确定性 | 戏剧功能/变化 | 对白与留白 | 声音锚点`。无配乐段占一行但没有 Style。

初次交付的音乐 cue 按出现顺序编号 `C01、C02…`；无配乐行用 `—`，不占音乐编号。修订保留已交付 ID，不因增删或静默行重新编号。

每个音乐 cue：

1. **Title**：稳定 Cue ID + 简短英文名。
2. **Settings**：§3 的模式与 Lyrics 状态；仅列需要的模型/参数建议，建议值标“试验起点”。
3. **Style**：一个完整英文代码块，仅含待粘贴文本，无解释、引用或占位符。
4. **Exclude**：有必要才另给英文代码块。
5. **Edit notes**：用户语言说明要在剪辑里实现的打点、对白避让、尾音、循环处理。有 cue 表时不重抄同一组时码，只补执行方法；没有表则在这里写入出锚点。

只有具体取舍需要比较时才给 A/B 方向，每次改变一个主要维度。换平台则按其实际输入方式适配，不假定存在 Suno 同名开关或编辑器。

虚构示例：清晨开门的修表店纪录片，有旁白，温暖但不广告化。以下未生成、未试听。

**C01 — Opening the Workshop**  
Settings：Instrumental on；Lyrics 空白；其他参数先默认。

```text
Instrumental observational documentary underscore with quiet everyday warmth. A relaxed 76 BPM pulse. Soft fingerpicked nylon guitar carries a short, understated motif; a warm acoustic bass provides occasional grounding notes. Keep one foreground line with long gaps between phrases, restrained dynamics and short room ambience. Begin almost bare, gently broaden the harmony in the later passage, then finish with a small resolved cadence and a brief natural decay.
```

Edit notes：从开门动作入；旁白结束后再选入较丰满段落；按实际片尾预留尾音。片长未给出，不虚构秒数。

## 5. 修订：只改造成偏差的部分

先把音乐放回画面和对白中判断，再考虑独听是否动听。只读文字时只能验方案，不能宣称声音合格。以下编辑操作以当前账户确有该功能为前提；无法编辑时给可手动执行的剪辑/编曲方案。

| 症状 | 先改什么 | 精度交给哪里 |
|---|---|---|
| 抢对白 | 减少前景声部、加长乐句空隙、降低密度 | 已满意音乐可用音量自动化/EQ/可用 stems；不统一套一个 dB 值。 |
| 过早泄露威胁或变得凯旋 | 将强烈和声/配器推迟到揭示之后，保持此前模糊或悬而未决 | 对齐画面再选段，不改用户指定的反讽。 |
| 整体像流行歌、方向错误 | 改用途、主配器或发展方式中最主要的一项 | 重新生成时整合成完整 Style。 |
| 局部编曲错 | 对已选区间用可用的 Replace Section 改配器/密度 | 保留原素材，检查替换边界；局部编辑语句须标为 Local edit，不能当新曲完整 Style。 |
| 尾段不足或落点不准 | 可用 Extend 补尾；准确入出点靠裁切/时间微调 | 硬停收干尾音；循环检查节拍、和声和混响接缝。 |
| 意外歌声/哼唱 | 核对§3模式和相关排除项，修受影响区间 | 仍须试听；无词合唱本来就是人声。 |
| 需要相同主题旋律 | 以已认可音频/MIDI为基础 | 文本锚点、Persona 或提取 MIDI 都不等于精确原始乐谱。 |

重发 Style 时把修改整合回完整 cue，有效文字尽量逐字保留；不只给孤立一句修订命令。局部改进不机械扩展成全部 cue 重做。同一问题连续两轮无改善，转向拆段、剪辑或明确取舍，停止重复尝试。

## 6. 实际生成与平台事实按需进入

默认完成方案和提示词。写完它们不代表获准操作账户或消耗积分。用户已要求生成/编辑时沿用已有范围，不重复确认；尚未授权且并非“只要 prompt”、也未拒绝后续操作时，可在完整交付后问一句是否需要内置浏览器生成，并说明只保留站内结果、不下载。

获授权后：

1. 使用实际可用的浏览器控制工具打开或复用 [Suno Create](https://suno.com/create)。缺控制工具则交付可粘贴内容并说明限制；未登录时由用户在网站完成登录/验证。
2. 按当前可见的 Custom/Advanced 界面填 Title、Style、Exclude、Instrumental/Lyrics，沿用用户指定模型/参数，未指定则用可用默认值。只提交选定 cue，不上传整个剧本。
3. 范围明确就执行；指定 ID 不存在或目标不清时先澄清，不能自行换成另一 cue。无预算约定时，每个已选 cue 先提交一批候选：**一批指一次生成提交**，可能返回多条 take。结果不明先查已有任务，避免重复提交；余额、升级或登录阻碍需处理时停在实际阻碍处。
4. 以页面状态确认完成/失败，有试听能力才判断声音。返回站内已有链接，记录实际模型/版本、参数、prompt 修订、各 take、页面可核实的时长和待处理问题；只有已选定才标 selected。未生成不填假链接或时长。
5. 浏览器生成只保留站内结果：不下载音频、视频、stems 或 MIDI，不抓媒体地址另存，不为取得链接额外发布或改变隐私，不购买套餐。后期导出资料不是自动执行步骤。

**普通剧本转 prompt 无需每次联网查平台。** 当前模型、套餐、功能入口与格式需要时才查 [官方帮助](https://help.suno.com/) 并对照实际账户；资料未实时核验就标日期，不把旧快照写成现状。

- 调参参考 [Creative Sliders](https://help.suno.com/en/articles/6141377)：Weirdness、Style Influence、使用音频时的 Audio Influence 以当前页面为准。稳定性不足时调整一个相关参数作为试验，不提供万能数值，不捏造 seed/锁旋律/精确时长开关。
- 局部修改查 [Song Editor](https://help.suno.com/en/articles/6141505)，短素材查 [Sounds](https://help.suno.com/en/articles/10625537)。分轨是分离结果，不保证干净或乐器标签正确；没有相关权限时可给用户用其已有立体声素材在剪辑软件处理的方案。
- 用户自行后期导出时核对实际格式、采样率、尾音和同步；48 kHz 可是影片交付要求，不能说成 Suno 固有输出规格。网格拍号也不能当生成保证。
- 仅在用户问授权/商业使用/版权时核验 [权利说明](https://help.suno.com/en/articles/2746945) 与 [服务条款](https://suno.com/terms)，区分生成时订阅状态、平台使用许可和法律版权，不凭当前付费状态下结论。

## 交付检查

- **范围与时间（§1/4）**：按请求交付一条或多 cue；未知时长/帧率没有伪装成锁定数据；留白没有被生成音乐填满。
- **听觉与因果（§1/2）**：视角和揭示顺序正确，声部有分工，速度/和声/结尾互不冲突，对白有空间。
- **模式与连贯性（§3）**：Instrumental、Lyrics、Exclude 一致；每条 Style 自足，风格锚点不冒充相同旋律。
- **可粘贴（§2/4）**：Style 只有完成的英文音乐文本；设置、排除项、精确时码和剪辑方法各归其位。
- **修订与证据（§5）**：只改主要偏差，已有效部分保留；计划、页面状态与实际试听结果分清。
- **操作范围（§6）**：生成在既有授权/预算内；按需核验平台事实，结果有依据，站内生成不扩成下载/发布。
