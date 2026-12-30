# 计费模板与高级媒体计费规则注册表

最后核对日期：2026-09-30。

本文件是计费功能的人工可读兼容合同。机器可读的完整合同位于
`extensions/frontend/model-prices/billing-template-registry.ts`。模板的代码结构、组件名称和
表达式写法以后可以重构，但本文件登记的业务能力、字段、编辑方式、展示方式和真实结算能力
不得在同步 upstream、解决冲突或重构时被删除。

## 登记与检查制度

新增、修改或删除任何计费模板时，必须在同一个提交中完成以下工作：

1. 在机器注册表中登记稳定 `key`、名称、用途、条件字段、价格字段、单位、编辑布局、管理端展示、
   客户端展示、运行时结算和兼容约束。
2. 更新本文件对应条目。模板可以改名，但稳定 `key` 不得复用；已有数据库数据仍引用旧结构时，
   不得直接删除旧 key 或旧表达式的解析能力。
3. 表达式模板必须加入 `PLATFORM_BILLING_PRESET_GROUPS`；高级媒体模板必须加入
   `BILLING_TEMPLATE_KEYS` 和 `createUsageRuleTemplate`。
4. 添加或更新回归测试，至少覆盖模板载入、可视化编辑、序列化、真实表达式执行、管理端展示、
   客户端展示，以及旧数据兼容。
5. 执行 `./scripts/assemble-extensions.sh`、`./scripts/verify-core-compatibility.sh` 和相关 Vitest/Go 测试。

自动检查会比较“实际模板 key”和“注册表 key”，并确认注册表里的每个 key 都登记在本文档。
因此只增加代码但不登记、只登记但不实现，都会导致同步或 CI 检查失败。

## 已记录的显示字段错误与防回归规则

2026 年 9 月新增 Gemini Flash Lite 管理员友好模板时，曾出现以下问题：

- 横向价格表把“文本/图片/视频/音频共用输入”显示成含义不明确的 `Unified input`，用户无法确认具体包含哪些模态。
- 音频拆分模板的表达式使用 `ai_cr`（音频缓存输入），但价格表错误读取了 `createCache`（缓存写入），导致“音频缓存输入”已经保存且参与计费，客户端和管理端却看不到。
- 两个新模板的表头、字段映射和国际化翻译没有作为同一项能力同时验收，容易出现编辑器能保存、实际能计费、列表却不显示的分叉。

以后新增或修改模板必须遵守：

1. 每个表达式变量必须建立唯一的显示字段映射。`cr` 是缓存读取，`cc/cc1h` 是缓存写入，`ai_cr` 是音频缓存输入，不能互相替代；字段名、表头和比较基线必须使用同一个 `PriceBlock` 字段。
2. 表头必须写出具体模态。共享输入要明确列出实际覆盖的模态（例如“文本/图片/视频输入”或“文本/图片/视频/音频输入”），禁止新增含义不清的 `Unified input` 等泛化标签。
3. 一个模板如果在管理端和客户端采用横向表格显示，必须在同一个渲染器、同一套字段顺序和同一套非零价格规则下显示；不得只修改编辑器而遗漏列表渲染。
4. 每个新增模板至少添加一个渲染回归测试，断言具体模态表头、全部缓存字段（包括音频缓存）和错误字段不会出现；同时覆盖表达式解析出的字段与真实计费变量一致。
5. 新增显示文案必须同步加入 `en.json`、`zh.json` 和 `zh-TW.json`，避免中文界面回退到英文或直接显示内部变量名。
6. 高级媒体规则删除最后一个无条件档位后，必须自动把新的最后档提升为无条件兜底档并清空其
   `conditions`；厂商原价和实际价格必须共同生效，删除中间档位不能改变原有兜底档。
7. 只有一个可见档位且通用名称为 `base` 时，管理端和客户端均不得显示 `base`；存在多个档位或
   名称具有业务含义时仍应保留名称。
8. “计价模式、折扣、加额”等摘要全部为空时，不得渲染空摘要行、固定最小高度或空标题外边距；
   价格表应和同一行的模型名称、厂商、标签内容顶部对齐。普通表达式和高级媒体规则必须共用
   这一约束，单档位 GPT-Live 时长、按图片张数等规则不得保留空的摘要占位容器。
9. 管理端和客户端必须复用公共价格渲染器、相同的字段顺序、档位归一化和非零价格规则。新增模板
   不得只验证编辑与保存，还必须验证两个页面的最终显示。
10. 新增价格字段必须同步登记 i18n。包括 `Cache write (1h) price` 在内的标签不得在中文页面回退
    为英文；已支持的每一种语言都应有明确翻译。
11. 厂商原价使用高级媒体计费规则时，“一键同步原厂价格”必须同步模板类型和完整 `usageRuleSet`，
    实际价格页仍应选中高级媒体计费规则，不能降级成计费表达式。所有档位、条件、收费字段、单位、
    除数和价格都必须深拷贝，不能只复制生成后的表达式字符串。
12. 高级媒体价格表只显示“计价档位”和“单价”，不显示逐档“折扣”或内部“匹配条件”列；整体
    优惠/加额继续使用摘要标签。管理端和客户端不得显示 `field = value` 等内部条件表达式。
13. 客户端模型价格页导出 PDF 必须使用 A4 横向打印布局，打印时取消 `min-width: 1080px` 和外层
    横向裁剪，完整保留模型名称、厂商、标签、厂商原价和实际价格五列。两种价格列宽度必须一致，
    嵌套价格明细允许换行但不能被截断或落在打印页面之外。

本次错误的固定回归断言位于
`extensions/frontend/model-prices/price-renderer.test.tsx` 的
`renders Gemini easy templates with modality-specific horizontal headers` 测试中；任何后续模板重构、上游同步或显示方式调整都不得删除或降低该断言。

这次档位删除和单档位布局问题的固定回归断言位于：

- `extensions/frontend/admin-pages/model-prices/usage-rule-builder.test.ts` 的
  `promotes the preceding video tier to a condition-free fallback`；
- `extensions/frontend/model-prices/price-renderer.test.tsx` 的
  `hides a single base tier and does not reserve an empty summary row`。
  `does not reserve an empty summary row above a single advanced-media price`。
  `hides discount and match-condition columns from advanced pricing tables`。
- `extensions/frontend/admin-pages/model-prices/runtime-pricing-editor.test.ts` 的
  `keeps an output-video usage rule as advanced pricing and copies all rule data`。

新增或重构模板时，应复用这些行为并增加同等强度的测试，不能复制一套缺少兜底档修复、`base`
抑制或顶部对齐规则的新编辑器/渲染器。

## 通用数据与结算约定

### 表达式计费变量

| 变量 | 含义 | 常用单位 |
| --- | --- | --- |
| `p` | 文本输入 Token | 每百万 Token |
| `c` | 文本输出 Token | 每百万 Token |
| `len` | 用于分档的输入长度 | Token |
| `cr` | 缓存读取 Token | 每百万 Token |
| `cc` / `cc1h` | 缓存写入 Token | 每百万 Token |
| `img` / `img_o` | 图片输入/输出 Token | 每百万图片 Token |
| `ai` / `ao` | 音频输入/输出 Token | 每百万音频 Token |
| `vid` / `vid_o` | 视频输入/输出 Token | 每百万视频 Token |
| `aud_s` | 音频时长 | 秒 |
| `param(path)` | 请求体字段 | 按字段类型判断 |
| `u(field)` | 高级媒体规则产生的 usage 数值 | 由收费项单位决定 |

表达式价格以系统内部美元基准存储；编辑器根据“定价货币”换算输入和显示。列表根据模型的
显示币种再次换算，并统一保留三位小数。零价字段不在客户端价格表显示，但仍可作为免费分支
保留在表达式中。

### 管理端与客户端共同约定

- 厂商原价和实际价格使用同一套模板解析与展示结构。
- 实际价格编辑区保留厂商原价、差值、优惠或加额提示；客户端不显示差值，加额不显示折扣标签。
- 客户端和管理端列表不得显示原始表达式、内部变量或匹配条件，例如 `param(...)`、`u(...)`。
- 思考/非思考属于同一输入档位时合并为一行；共享输入价格只显示一次。
- 表格只显示非零价格；旧数据包含不同图片/视频价格时不能为追求合并布局而丢弃其中一个值。
- 保存实际价格后必须写入 new-api 的运行时计费配置，不能只保存平台展示数据。

### 分段档位的动态兼容约束

- 所有按输入长度、数量、时间或其他连续条件分段的模板，档位数量都必须是动态的，不能把
  3 档当成数据结构上限。管理员可以在兜底档前增加档位，也可以删除已有档位；删除后仍必须
  保留至少一个可执行档位和最后一个无条件兜底档。
- 新增档位默认复制相邻档位的价格作为可编辑起点，并生成新的条件和稳定节点 ID；管理员可以
  修改条件上限、档位名称、输入价格以及思考/非思考输出价格。`128K`、`256K`、`1M` 等只
  是示例值，不能写死为模板能力。
- 已保存的三档、四档或更多档位表达式都必须继续被解析、编辑、序列化和真实执行。修改条件
  上限时，只能自动更新由系统生成的数字范围名称；管理员手动修改过的名称不得被覆盖。
- 通用表达式编辑器和共享输入/思考输出专用编辑器都必须提供“增加计价档位”操作；高级媒体
  计费规则使用同样的动态档位约束。任何新增模板或重构都要补充“增加、删除、修改上限、
  保存后执行”回归测试。

## 表达式模板注册表

### 分段与思考模板

| 稳定 key / 名称 | 功能和字段 | 编辑布局 | 管理端与客户端显示 | 真实结算和兼容要求 |
| --- | --- | --- | --- | --- |
| `input-length-tiers`<br>Input token range pricing | 按 `len` 分档；价格字段 `p`、`c` | 通用条件树；档位名称、长度上限、输入价、输出价可编辑 | 每个 Token 档位一行，只显示可读档位和价格 | 选择首个命中档位后按实际 `p/c` 结算；128K/256K 只是示例，不得固化 |
| `qwen-thinking-output`<br>Qwen input range and thinking output prices | 条件 `len`、`param(enable_thinking)`；价格 `p`、`c` | 每个长度档包含思考和非思考分支 | 同一长度档位合并一行，输出拆为非思考和思考两列 | 先按长度、再按请求思考开关结算；允许把开关字段改成渠道真实字段 |
| `shared-input-thinking-output`<br>Shared input + thinking output prices | 一个共享 `p`，两个分支 `c` | 专用三价格编辑器：共享输入、非思考输出、思考输出 | 单行显示，输入价格不重复 | 两分支结算都必须包含共享输入价 |
| `two-range-thinking-output`<br>Two input ranges + thinking output prices | 两个 `len` 档位；每档 `p/c` 与思考开关 | 通用可视化分支编辑器 | 每档一行，输出分成两个模式 | 最后一档为兜底；模型超上下文由上游处理，不在 core 增加模板专用拦截 |
| `three-range-thinking-output`<br>Three input ranges + thinking/non-thinking output prices | 多长度档位；每个分支各自有 `p/c` | 成对分支编辑器；档位上限、名称、价格可修改，档位可删除 | 列为 Token 范围、输入价格、非思考输出、思考输出 | 旧表达式必须持续可解析、显示和编辑 |
| `three-range-shared-input-thinking-output`<br>Three input ranges + shared input, thinking/non-thinking output prices | 每档只设置一次 `p`，思考/非思考分别设置 `c` | 专用表格；档位名称、上限、共享输入和两种输出；支持删档；上限显示 K/M 换算 | 每档一行，共享输入一列，两个输出子列 | `p` 必须序列化进两个分支的共享价格；至少保留一个档位；内部模式标签由编辑器维护 |

### 多模态模板

管理端入口：`模型价格管理 → 编辑模型 → 厂商原价/实际价格 → 计费表达式 → 平台多模态`。`平台多模态` 必须默认可见，不能再次隐藏到“更多模板…”中；其中 Realtime 模板提供文本、图片、音频三行完整的 Input / Cached input / Output 价格语义。

| 稳定 key / 名称 | 功能和字段 | 编辑布局 | 管理端与客户端显示 | 真实结算和兼容要求 |
| --- | --- | --- | --- | --- |
| `text-image-audio-split`<br>Text/image/audio split pricing | `p/c/img/img_o/ai/ao` 分别计价 | 通用 Token 价格字段网格 | 竖向显示所有非零模态价格 | 所有模态 usage 分别乘价求和；前后端及 Go 映射必须保留 |
| `realtime-modality-cache-pricing`<br>Realtime text/image/audio + cached input pricing | 文本 `p/cr/c`、图片 `img/img_cr/img_o`、音频 `ai/ai_cr/ao` 分别计价 | 九字段管理员友好价格表；三个模态均可填写 Input / Cached input / Output | 按文本、图片、音频分别显示非零价格 | 仅在上游提供 `cached_tokens_details` 模态明细时拆分图片和音频缓存；拆分后会从普通输入与聚合缓存中扣除，避免重复计费；旧八字段表达式继续兼容 |
| `gemini-flash-lite-unified-cache-pricing`<br>Gemini Flash Lite unified multimodal + cached input pricing | 文本/图片/视频/音频输入 `p/img/vid/ai` 共用同一默认单价，缓存读取 `cr`、输出 `c` 单独计价 | 六字段管理员友好价格表：统一多模态输入、Cached input、输出 | 按统一多模态输入、缓存读取、输出逐项显示非零价格；隐藏表达式源码 | 真实使用 `p/img/vid/ai/cr/c` Token 结算；默认值可修改；截图中的缓存存储“每小时”价格当前没有独立存储时长 usage，不能用 `cc1h` 冒充 |
| `gemini-flash-lite-audio-cache-pricing`<br>Gemini Flash Lite shared text/image/video + separate audio/cache pricing | 文本/图片/视频输入 `p/img/vid`、音频输入 `ai`、聚合缓存读取 `cr`、音频缓存读取 `ai_cr`、输出 `c` 分别计价 | 七字段管理员友好价格表：共享输入、音频输入、两类 Cached input、输出 | 按共享文本/图片/视频、音频、缓存读取、输出分组显示非零价格；隐藏内部变量 | 真实使用 `p/img/vid/ai/cr/ai_cr/c` Token 结算；默认值可修改；截图中的缓存存储“每小时”价格需等待 core 提供独立存储时长 usage 后再支持 |
| `gemini-flash-lite-unified-cache-pricing-simple`<br>Gemini Flash Lite easy setup: unified input + cached input + output | 统一输入、Cached input、输出三项价格；统一输入自动写入 `p/img/vid/ai` | 三项直接填写表格，不要求手写表达式 | 统一多模态输入、缓存读取、输出各显示一项 | 新增管理员友好模板，不覆盖原 Gemini 模板；真实按 `p/img/vid/ai/cr/c` 结算 |
| `gemini-flash-lite-audio-cache-pricing-simple`<br>Gemini Flash Lite easy setup: shared input + separate audio/cache | 共享文本/图片/视频输入、音频输入、两类 Cached input、输出五项价格 | 五项直接填写表格，共享输入只填写一次 | 共享输入、音频输入、缓存读取、输出分组显示 | 新增管理员友好模板，不覆盖原 Gemini 模板；真实按 `p/img/vid/ai/cr/ai_cr/c` 结算 |
| `gemini-omni-shared-input-text-video-output-simple`<br>Gemini Omni easy setup: shared multimodal input + text/video output | 文本/图片/视频/音频共享输入 `p/img/vid/ai`、文本输出 `c`、视频输出 `vid_o` | 三项直接填写，共享输入只填写一次 | 单行三列：共享输入、文本输出、视频输出 | 按实际模态 Token 结算；默认价格可修改，不绑定模型名 |
| `gemini-image-shared-input-text-image-output-simple`<br>Gemini image easy setup: shared text/image input + text/image output | 文本/图片共享输入 `p/img`、文本输出 `c`、图片输出 `img_o` | 三项直接填写，共享输入只填写一次 | 单行三列：共享输入、文本输出、图片输出 | 按实际 Token 结算；Google Search 另走现有工具附加费 |
| `gemini-image-text-image-video-input-output-simple`<br>Gemini image easy setup: shared text/image/video input + text/thinking and image output | 文本/图片/视频共享输入 `p/img/vid`、文本及思考输出 `c`、图片输出 `img_o` | 三项直接填写，共享输入只填写一次 | 单行三列：共享输入、文本/思考输出、图片输出 | 按实际模态 Token 结算；图片的每张换算价格仅作说明，不能与 `img_o` Token 价格重复收费 |
| `gemini-4-live-token-pricing`<br>Gemini 4 Live token pricing | 文本 `p`、图片/视频 `img/vid`、音频 `ai` 输入，文本 `c`、音频 `ao` 输出 | 五项直接填写；图片/视频输入只填写一次；不设置 session time/standby 分钟价格 | 单行五列：输入在前、输出在后；不显示表达式源码 | 使用 Gemini 4 Live 实际模态 Token usage 结算；会话时长和 standby 必须有独立 seconds meter，不能把分钟价格填入 Token 单价 |
| `gemini-native-audio-text-media-input-output-simple`<br>Gemini Native Audio easy setup: text/media input + text/audio output | 文本输入 `p`、音频/视频共享输入 `ai/vid`、文本输出 `c`、音频输出 `ao` | 四项直接填写，音频/视频输入只填写一次 | 单行四列：两个输入价格在前，两个输出价格在后 | 按实际模态 Token 结算，不使用音频/视频时长或请求次数替代 Token |
| `gemini-robotics-unified-cache-pricing-simple`<br>Gemini Robotics easy setup: unified input + cached input + output | 文本/图片/视频/音频共享输入 `p/img/vid/ai`、缓存读取 `cr`、输出 `c` | 三项直接填写，不实现日期价格分支 | 单行三列：统一输入、Cached input、输出 | 使用管理员选择的单一最终价格真实结算；缓存存储小时费等待独立 usage，Google Search 走工具附加费 |
| `gemini-tts-text-cache-audio-output-simple`<br>Gemini TTS easy setup: text input + cached input + audio output | 文本输入 `p`、缓存读取 `cr`、音频输出 `ao` | 三项直接填写；不实现日期分阶段 | 单行三列：文本输入、Cached input、音频输出 | 使用单一最终价格真实结算；管理员可填写各阶段中的最大值；缓存存储小时费等待独立 usage |
| `gemini-multimodal-embedding-input-simple`<br>Gemini Embedding easy setup: multimodal input only | 文本 `p`、图片 `img`、音频 `ai`、视频 `vid` 输入，无输出费 | 四项输入价格直接填写 | 单行四列显示具体输入模态 | 按实际输入 Token 结算，无输出项 |
| `image-modality-cache-pricing`<br>Image model text/image/cache input + image output pricing | `p/cr/img/img_cr/img_o` 分别计价 | 五字段管理员友好价格表 | 输入价格在前、图片输出在后 | 按实际图像模型 usage 结算，不覆盖旧模板 |
| `audio-image-input-text-audio-output`<br>Audio/image input + text/audio output pricing | 音频输入 `ai`、图片输入 `img`、文本输出 `c`、音频输出 `ao` | 可视化四字段编辑器；截图中的价格仅为示例，可自由修改 | 管理端和客户端均为单行横向表格，顺序为输入音频、输入图片、输出文本、输出音频 | 使用现有 `ai/img/c/ao` 变量真实结算；不需要新增 Go usage 变量；不显示原始表达式 |
| `audio-image-input-text-audio-output-simple`<br>Simple audio/image input + text/audio output pricing | 管理员只填写音频输入 `ai`、图片输入 `img`、文本输出 `c`、音频输出 `ao` | 直接显示四个价格输入框，不打开表达式条件菜单 | 管理端和客户端均为单行四列表格，输入在前、输出在后 | 与旧模板使用相同 `ai/img/c/ao` 真实结算语义，仅提供管理员友好的编辑入口 |
| `text-audio-input-text-audio-output-simple`<br>Simple text/audio input + text/audio output pricing | 管理员只填写文本输入 `p`、音频输入 `ai`、文本输出 `c`、音频输出 `ao` | 直接显示四个价格输入框，不打开表达式条件菜单 | 管理端和客户端均为单行四列表格，输入在前、输出在后 | 使用现有 `p/ai/c/ao` 变量分别按实际 Token 数量结算；每百万 Token 单位；不覆盖旧模板 |
| `unified-multimodal-input-audio-output`<br>Unified text/image/video input + separate audio pricing | `p/c/img/vid/ai/ao`；按 `ao > 0` 分输出模式 | 文本输出与文本+音频输出两个可视化分支 | 显示可读输出模式，不显示 `ao` 条件 | `vid`、`ao` 必须参与真实结算 |
| `shared-text-image-input-audio-output-modes`<br>Shared text/image/video input + audio input + multimodal/audio output pricing | 文本/图片/视频共享输入价格（保存到 `p/img/vid`）、音频输入 `ai`、多模态文本输出 `c`、文本+音频输出 `ao` | 专用四字段可视化编辑器；共享输入只填写一次，输出按两种模式分别填写 | 管理端和客户端均为单行四列表格，输入在前、输出在后；不显示表达式源码 | 使用 `p/img/vid/ai/c/ao` 真实结算；`ao > 0` 的请求使用仅音频输出分支；不得删除共享输入标签和双写语义 |
| `shared-text-image-audio-output-modes`<br>Shared text/image input + audio input + multimodal/audio output pricing | 文本/图片共享输入价格（保存到 `p/img`）、音频输入 `ai`、多模态文本输出 `c`、文本+音频输出 `ao` | 专用四字段可视化编辑器；共享输入只填写一次，输出按两种模式分别填写 | 管理端和客户端均为单行四列表格，输入在前、输出在后；不显示表达式源码 | 使用 `p/img/ai/c/ao` 真实结算；`ao > 0` 的请求使用仅音频输出分支；与旧的含视频模板独立兼容 |
| `shared-text-image-video-audio-output-simple`<br>Simple shared text/image/video input + audio input + output pricing | 管理员只填写 `p/img/vid` 共享输入、`ai` 音频输入、`c` 文本输出、`ao` 文本+音频输出 | 直接显示四个价格输入框；不打开表达式条件菜单 | 管理端和客户端均为单行四列表格，输入在前、输出在后 | 与含视频共享模板使用同一表达式语义和真实结算；仅是管理员友好别名 |
| `shared-text-image-audio-output-simple`<br>Simple shared text/image input + audio input + output pricing | 管理员只填写 `p/img` 共享输入、`ai` 音频输入、`c` 文本输出、`ao` 文本+音频输出 | 直接显示四个价格输入框；不打开表达式条件菜单 | 管理端和客户端均为单行四列表格，输入在前、输出在后 | 与不含视频共享模板使用同一表达式语义和真实结算；仅是管理员友好别名 |

#### Gemini / Google 截图计费方式选择

- Gemini Omni 的“文本/图片/视频/音频共享输入 + 文本输出 + 视频输出”：选择 `gemini-omni-shared-input-text-video-output-simple`。
- Gemini 图片模型的“文本/图片共享输入 + 文本输出 + 图片输出”：选择 `gemini-image-shared-input-text-image-output-simple`。Google Search grounding 不填入此表达式，继续使用系统已有的 `google_search` / `gemini_google_search_call` 工具附加费。
- Gemini Native Audio 的“文本输入 + 音频/视频输入 + 文本输出 + 音频输出”：选择 `gemini-native-audio-text-media-input-output-simple`，音频/视频共享输入价格只填写一次。
- Gemini 4 Live 的“文本、图片/视频、音频输入 + 文本/音频输出”：选择 `gemini-4-live-token-pricing`，填写官方每百万 Token 价格（文本输入 0.75、图片/视频输入 1、音频输入 3、文本输出 4.5、音频输出 12）；不要把 `$ / 分钟` 的 session time 或 standby 价格填到 Token 字段。
- Gemini 图片模型的“文本/图片/视频共享输入 + 文本/思考输出 + 图片输出”：选择 `gemini-image-text-image-video-input-output-simple`。如果官方价格按日期分阶段，只填写最终采用的单一价格；图片的每张换算价不另行收费。
- Gemini Robotics 的“文本/图片/视频/音频统一输入 + Cached input + 输出”：选择 `gemini-robotics-unified-cache-pricing-simple`。若官方按日期分阶段，管理员直接填写最终采用的单一价格；按用户要求可以填写阶段中的最大值。
- Gemini TTS 的“文本输入 + Cached input + 音频输出”：选择 `gemini-tts-text-cache-audio-output-simple`。若官方价格按日期分阶段，系统不建立日期分支，管理员直接填写最终采用的一个价格（例如选择较大的阶段价格）。缓存存储“每小时”费用在 core 提供独立存储时长 usage 前不应伪造。
- Gemini Flash 的共享输入、独立音频输入与两类 Cached input：继续选择 `gemini-flash-lite-audio-cache-pricing-simple`。
- Gemini Embedding 的文本、图片、音频、视频四种输入且没有输出费：选择 `gemini-multimodal-embedding-input-simple`。
- Veo 按输出视频时长和分辨率收费：继续选择“高级媒体计费规则”中的视频模板，条件使用输出分辨率，计量字段使用输出秒数；Standard、Fast、Lite 等不同模型分别保存自己的规则，无需新增表达式模板。
| `omni-output-modes`<br>Qwen3 Omni three output prices | 文本 `p`、音频 `ai`、图片 `img`、视频 `vid` 分别输入；纯文本 `c`、多模态文本 `c`、文本+音频 `ao` 三种输出 | 保留原模板，图片和视频输入可以分别编辑 | 单行六列分组表；旧图片/视频价格不同时在同一单元格分两行 | 先结算输入，再按 `ao` 和是否有多模态输入选择输出分支；旧 key 和标签不得删除 |
| `omni-shared-media-input-output-modes`<br>Qwen3 Omni shared image/video input + three output prices | 文本、音频、图片/视频共享输入；三种输出 | 专用六列表格；图片/视频只填一次，自动同时写入 `img`、`vid` | 与原 Omni 模板相同的单行六列表格 | 必须保持 img/vid 双写、shared marker 识别及真实计费；不能覆盖原模板 |
| `live-translation-multimodal`<br>Live translation multimodal token pricing | `p/c/img/ai/ao` | 通用 Token 字段网格 | 只显示非零模态价格 | 各模态 usage 分别结算；零价字段允许存在但不展示 |
| `audio-input-audio-output-token-pricing`<br>Audio input + audio output token pricing | 音频输入 `ai`、音频输出 `ao` | 管理员友好双字段表格，只填写两个每 1M Token 价格 | 输入、输出同一行显示 | Gemini 输入 `AUDIO` 模态映射到 `ai`，输出 `AUDIO` 模态映射到 `ao`；按真实 Token 结算，不使用分钟或连接时长 |
| `audio-input-text-output-token-pricing`<br>Audio input + text output token pricing | 音频输入 `ai`、文本输出 `c` | 管理员友好双字段表格，只填写两个每 1M Token 价格 | 输入、输出同一行显示 | Gemini 输入 `AUDIO` 模态映射到 `ai`，输出文本及 thinking token 计入 `c`；按真实 Token 结算，不使用音频秒数 |
| `audio-transcription-per-second`<br>Audio transcription per second | `aud_s` | 音频时长价格字段，单位紧邻输入框 | 显示按秒价格，不显示内部变量名 | 前端变量、Go 编译绑定、运行时绑定和结算 usage 映射都必须保留 |

## 高级媒体计费规则注册表

高级媒体计费规则与按 Token、按次、按表达式并列。规则数据结构是：

- `UsageRuleSet.version = 1`；`execution` 为 `request` 或 `task`。
- 每个档位包含可编辑名称、零到多个匹配条件和至少一个收费项。
- 除最后一档外，每档必须有条件；最后一档必须是无条件兜底。
- 条件运算符包括 `=、!=、<、≤、>、≥`。布尔值使用启用/禁用下拉；分辨率使用数字加
  `DPI/K/P` 单位下拉；schema 枚举使用下拉，减少错误输入。
- 收费项由 meter、单位、价格组成。可选单位包括次、张、个、音色、字符、千字符、万字符、百万字符、
  秒、分钟、小时、百万 Token、计费点；系统用 `divisor` 换算后生成 `u(field)` 结算表达式。
- 档位、条件和收费项均可增删；价格不得为负数。厂商原价和实际价格都使用该编辑器，并显示
  厂商价格、差值、优惠或加额后的预览。

| 稳定 key / 名称 | 默认条件字段 | 默认收费字段和单位 | 默认布局与用途 | 真实结算和兼容要求 |
| --- | --- | --- | --- | --- |
| `image`<br>Output image resolution (1K/2K) | `resolution_tier` | `input_images`、`output_images` / 张 | 默认提供 1K、2K 和可编辑兜底档；每档同时设置输入参考图和输出图片单价 | Alibaba Qwen-Image-3.0 将 `output_image_type`/请求尺寸映射为 `resolution_tier`，将 `input_image_count`/`image_count` 映射为 `input_images`/`output_images`；数字 + DPI/K/P 仅是编辑器输入方式，档位名称和数量可修改，不能把 1K/2K 写死为唯一档位 |
| `imageResolutionQuality`<br>Image input plus resolution and quality output matrix | `resolution_tier`、`quality` | `input_images`、`output_images` / 张 | 共享输入参考图价格只填写一次；分辨率、质量、输出图片价逐行配置，可增删组合 | 同步图片请求使用真实 `resolution_tier/quality/input_images/output_images` 结算；必须使用 `unmatchedPolicy=reject`，未配置组合拒绝而不能套错价格；按字段语义识别以兼容旧数据和模板改名 |
| `outputImageCount`<br>Generated output images per image | 无 | `image_count` / 张 | 单档位统一设置每张生成图片价格 | request 模式直接使用 core 的图片数量；task 模式仅在插件显式声明 `image_count` 时允许选择，按请求数量预扣、按实际成功输出图片数结算；不得退化为按请求次数计费 |
| `musicPerSong`<br>Music generation per song/request | 无 | `request` / 次 | 单档位只填写每首歌曲/每次请求价格 | 仅用于一个同步请求固定生成一首歌曲的渠道；若一次可生成多首歌曲，必须增加真实 `song_count` usage，不能把请求数冒充歌曲数 |
| `boolean`<br>Boolean request option | `prompt_extend` | `request` / 次 | 开启条件档 + 关闭兜底档 | 布尔值必须使用启用/禁用下拉，可换成其他 schema 布尔字段 |
| `volume`<br>Generated image quantity tiers | 普通图片接口 `image_count`；异步任务 `output_images` | 对应图片数量 / 张 | 多个数量区间阶梯价 | 阈值和档位数可编辑；普通图片接口必须按原生 `image_count` 真实结算，旧 `output_images` 数据继续兼容 |
| `video`<br>Output video resolution and duration | `resolution` | `seconds` / 秒、分钟、小时 | 按视频输出分辨率设置时长价 | 明确分辨率属于输出视频；按真实秒数和 divisor 结算 |
| `videoAudio`<br>Video resolution, duration and audio switch | `resolution`、`audio` | `seconds` / 秒、分钟、小时 | 分辨率与有声/无声组合档位 | 同档所有条件同时匹配；有声档应在无声兜底前 |
| `videoMode`<br>Video output mode and duration | `mode` | `seconds` / 秒、分钟、小时 | 标准/专业等模式的时长价格 | `wan-std` 只是示例，允许新增任意模式 |
| `imageVideo`<br>Input image and output video | `mode`、`resolution` | `input_images` / 张；`seconds` / 时长 | 输入图片与输出视频混合计价 | 界面和显示必须明确输入/输出方向 |
| `mediaInputVideo`<br>Image/video input plus video resolution output | `resolution` | `input_images` / 张；`input_video_seconds`、`seconds` / 秒、分钟、小时 | 共享输入图片价和输入视频价只填一次；逐行配置输出分辨率和输出视频时长价 | 仅当任务插件真实上报 `input_images/input_video_seconds/seconds/resolution` 时全链路生效；必须使用 `unmatchedPolicy=reject`，没有完整 usage schema 时不得宣称已支持 |
| `audioSeconds`<br>Audio duration pricing | 无 | `seconds` / 秒、分钟、小时 | 音频、音乐、语音时长价 | 单位紧邻“音频时长计费”显示 |
| `liveSessionSeconds`<br>GPT-Live session connection duration pricing | 无 | `live_session_seconds` / 秒、分钟、小时 | GPT-Live WebSocket 会话连接时长价 | 仅用于 OpenAI Realtime；该字段属于服务端同步请求 usage 白名单，不要求 task plugin usage schema；服务端以 `time.Since(StartTime).Seconds()` 注入真实小数秒，不向上取整，不复用上传音频 `aud_s` 或媒体任务 `seconds`；连接前 60 秒只作余额预留，断开时按真实时长结算 |
| `ttsCharacters`<br>Text-to-speech per 10K characters | 无 | `tts_input_characters`、`tts_output_characters` / 字符、千字符、万字符 | 同档录入 TTS 输入和输出字符价；默认档位明确为“按万字符计费” | 输出允许为 0 或非零；客户端不显示内部变量名；不得产生重复音频输入价格 |
| `voiceCount`<br>Voice enrollment count | 无 | `count` / 音色、个 | 音色注册或声音复刻数量价 | 客户端使用业务名称“音色数量”，不显示 `count` |
| `taskMatrix`<br>Task type and output specification matrix | `task_type`、`output_spec` | `request` / 次 | 任务类型 × 输出规格组合矩阵 | 优先使用 usage schema 枚举；默认 3D 组合只是示例 |
| `blank`<br>Blank rule | 自定义 | 默认 `request` / 次，可改为 schema 数值字段 | 从空白档位创建任意规则 | 必须保持“最后一档无条件、前置档有条件、价格非负”的校验 |

## 本轮 Gemini / Lyria 价格表使用说明

- Gemini Native Audio 选择 `gemini-native-audio-text-media-input-output-simple`：只填写文本输入、音频/视频共享输入、文本输出、音频输出四个价格。
- Gemini 2.5 Flash Image 选择 `gemini-image-shared-input-text-image-output-simple`：官方 `$0.039 / image` 是 `$30 / 1M image output tokens` 按 1290 Token 换算的展示值；系统应填写图片输出 Token 价格，不能再叠加按张收费。
- Lyria 3.5 一次请求固定生成一首歌时选择高级媒体规则 `musicPerSong`，填写每首歌曲/每次请求价格；默认示例值可修改。
- Gemini Robotics 选择 `gemini-robotics-unified-cache-pricing-simple`：填写统一多模态输入、Cached input、输出三个最终价格。
- 官方价格如果按日期分阶段，模板不写日期判断，管理员直接填写实际采用的单一价格；可按用户要求填写各阶段中的最大值。
- Robotics 的缓存存储每小时价格目前没有独立可靠 usage，不能使用缓存读取字段冒充；Google Search grounding 继续由系统已有工具附加费结算。

## 编辑器布局合同

高级媒体规则卡片必须保留以下层次，具体 CSS 和组件可以更换：

1. 顶部显示“高级媒体计费规则”、用途说明、计费模板下拉和同步/异步结算提示。
2. 每个档位顶部包含可编辑档位名称、档位序号或兜底标识、删除档位操作。
3. 非兜底档显示“全部条件同时匹配”区域：字段下拉、运算符下拉、值编辑器和删除条件操作。
4. “本档收费项”区域包含收费字段下拉、单位下拉、价格输入、厂商原价/差值和删除收费项操作。
5. 支持添加条件、添加收费项、添加档位；至少保留一个档位和每档一个收费项。
6. 模板选择后立即载入内容，不要求再点击“载入模板”。厂商原价与实际价格间的一键同步必须
   同步模板、币种、档位、条件、收费字段、单位和价格，而不是只复制数值。

## 存储、展示与真实计费链路

1. 编辑器把高级媒体规则保存为 `PriceBlock.usageRuleSet`，同时用 `usageRuleSetExpression` 生成
   可执行表达式；表达式按规则顺序构造条件链，最后一档作为兜底。
2. 同步请求使用请求体字段和解析得到的 usage；异步任务使用渠道 `billing_usage_schema` 提供的
   字段。只有渠道能够上报的 meter 才能可靠进行真实结算。
3. 表达式模板和高级媒体规则保存实际价格时，必须通过 new-api 运行时价格 API 写入真实计费配置；
   平台数据库中的厂商价格、描述、备注和展示结构不能代替运行时价格。
4. 管理端模型价格列表和客户端模型价格页面都通过公共价格渲染器显示；不得出现“编辑器能保存，
   但列表无法显示”或“列表能显示，但实际结算仍用旧价格”的分叉。

## 原厂价格比较的稳定性合同

“实际价格”输入框旁的原厂价格和差值属于跨模板兼容能力，不得依赖某个模板当前的数组布局。
完整问题记录、根因、禁止回退项和测试矩阵见
[`vendor-price-sync-regression.md`](vendor-price-sync-regression.md)。
历史上反复出现“原厂价格已保存但提示未设置”，根因是比较逻辑只读取第一个价格块、要求档位
名称完全相同，或按高级媒体规则的数组下标匹配。后续实现和上游同步必须遵守：

1. 普通、按次和表达式价格必须扫描全部 `PriceSpec.blocks`；每个表达式块必须独立解析，禁止把
   多个完整表达式直接拼接后解析。
2. 表达式价格必须优先按可视化规则的稳定结构路径和变量（如 `p`、`c`、`aud_s`、`fixed`）
   精确匹配，不能只依赖可修改且可能重复的档位名称，也不能使用会随价格文本长度变化的源码
   位置。结构路径不可用时再按规范化后的档位名称匹配；档位改名后，仅当该变量在全部原厂价格
   中只有一个唯一数值时才允许回退。存在多个不同价格时必须提示无法确定，禁止猜测并显示错误
   价格。
3. 高级媒体计费规则禁止按 `rules[ruleIndex]` 配对。必须按结算方式、条件字段/运算符/值、档位
   名称以及收费项的 meter/unit 语义匹配；增删、改名或重排档位后仍应找到正确原厂价格。
4. 高级规则无法精确匹配时，也只能在相同 meter/unit 具有唯一价格时安全回退；多个候选价格
   必须保持“原厂价格未设置/无法确定”，不能拿其他档位的价格进行比较。
5. 保存表达式时，`baseExpression` 是该块的权威原厂价格来源；同一块遗留的规范化字段不得覆盖
   表达式中的价格。有效的 `usageRuleSet` 可以位于任意价格块，不能只读取第一个块。
6. 修改比较算法时必须保留回归测试：非首块价格、多表达式块、档位改名、同名档位按结构路径
   区分、多个候选拒绝猜测、高级规则重排、跨 request/task 拒绝比较。兼容性脚本失败时不得
   通过删除测试绕过。
7. `note` 只有通过表达式编译后才可作为表达式。来源网址、说明文字和其他元数据必须回退读取
   当前价格块的结构化字段，不能因为 `note` 非空就跳过 `input/output/cache`。
8. 公共比较组件必须用 `fieldKey` 接收变量名。禁止把变量名直接放进 React 保留属性 `key`，
   因为 React 不会将该属性传入组件。
9. 所有专用可视化模板（包括 Omni、共享输入思考输出及动态多档位编辑器）的每一个价格输入框
   都必须接入 `PricingFieldAddon`，并提供变量、档位名称和稳定 `scopeId`。
10. 一键同步后的比较基线必须根据真正载入编辑器的草稿重新生成；旧格式价格、仅 `note` 表达式、
    模板转换后的表达式都必须立即显示原厂价格和差价。

## 2026-09-30：Seedance、Seedream、3D 与批量多模态 Token 模板

本轮图片中的计费能力登记如下。截图价格只能作为录入参考，模板中的初始分辨率、阈值、规格名称和
示例金额都不是固定业务限制；管理员可在编辑器中修改或增加组合。

| 稳定 key | 适用结构 | 管理员填写方式 | 管理端与客户端显示 | 真实计费路径与兼容要求 |
|---|---|---|---|---|
| `batch-multimodal-token-tiers` | 按输入长度分档，每档分别设置文本输入、音频输入、文本缓存、音频缓存和输出 Token 价格 | 使用表达式可视化编辑器维护档位上限、名称及五项价格；默认 32K/128K/256K 仅为可编辑示例 | 一个紧凑表格，每个 Token 档位一行，五类价格分列；不显示表达式源码 | 使用 `p/ai/cr/ai_cr/c` 和真实模态 Token 结算；旧表达式和修改后的档位继续可视化解析 |
| `seedanceVideoTokens` | Seedance 按输出分辨率和是否有参考视频选择计费 Token 单价 | 专用矩阵直接填写“分辨率 × 无/有参考视频”的每百万 Token 价格，可增删组合；默认不生成“其他视频组合”兜底档 | 同一分辨率合并一行，无参考视频、有参考视频分别为两列；只显示真实配置的组合 | Doubao 任务插件提供 `tokens/resolution/video_input`；提交时预估、完成后按上游真实 billing Token 结算；规则保存 `unmatchedPolicy=reject`，未匹配的分辨率/参考视频组合在后端拒绝，不按 0 元或默认档位放行 |
| `threeDOutputTokens` | Seed3D/Hyper3D 按任务输出 Token 计价 | 单一管理员友好价格框，只填写每 1M `completion_tokens` 的价格 | 单行显示“3D 模型输出”及 Token 单价，不显示内部规则表达式 | Doubao 任务插件提交时按 30,000 Token 预扣，任务完成后读取真实 `usage.completion_tokens`（缺失时回退 `total_tokens`）结算；模型别名和带日期的官方模型 ID 都必须继续选择此 usage profile |
| `seedreamPixelScene` | Seedream 输入图片按张，输出按 261 万像素阈值分档，并区分单图生成和图层拆分 | 每个生成场景一行，直接填写输入图片、输出 ≤261 万像素、输出 >261 万像素三项价格 | 生成场景一行三价的紧凑表格 | 使用 `input_images/images_up_to_1_5k/images_above_1_5k/layer_decomposition`；历史字段名 `1_5k` 不代表界面阈值，真实插件阈值为 2,610,000 像素 |
| `threeDArtifact` | 按成功输出的 3D 产物规格计费，例如标准/高清、白模/纹理模型 | 专用矩阵直接填写产物名称、`output_spec` 和每次成功输出价格，可增删规格 | 产物规格、生成类型、贴图类型、单价组成紧凑表格 | 任务插件必须提供 `output_spec`；按首个匹配规格的 `request` 价格结算，未声明字段时禁止保存 |

`doubao-seed3d-2.0` 和 `Hyper3d-Gen2` 不选择 `threeDArtifact`。这两个模型的白模、纹理、PBR 等产物类型不是不同价格档，成功输出一次统一记 30,000 个 `completion_tokens`。应选择“高级媒体计费规则”，再选择模板 `3D generation output token pricing`（稳定 key：`threeDOutputTokens`），定价货币选择人民币（CNY），然后填写：

- `doubao-seed3d-2.0`：每 1M 输出 Token 填 `80`，即 `30,000 / 1,000,000 × 80 = 2.40 元/次`。
- `Hyper3d-Gen2`：每 1M 输出 Token 填 `60`，即 `30,000 / 1,000,000 × 60 = 1.80 元/次`。

提交时系统用 30,000 Token 做预扣估算，任务成功后再读取上游真实 `usage.completion_tokens` 结算（缺失时回退 `usage.total_tokens`）；输入价格不参与计费。以后若上游改变实际 Token 数量，不需要修改模板结构。

### Seedance 显式组合与未匹配处理

Seedance 的分辨率 × 参考视频矩阵是显式组合定价：模板只生成管理员实际配置的组合，不再自动添加“其他视频组合”或无条件默认档位。结构化规则保存 `unmatchedPolicy: "reject"`，表达式末尾使用内部哨兵档位；后端遇到该哨兵会返回“没有匹配的价格档位”错误，从而在预扣阶段拒绝请求。

删除 Seedance 的最后一个档位时，不会把倒数第二个档位改成无条件兜底；新增档位也直接追加到显式组合矩阵。历史仍带无条件兜底档位的数据继续按旧 fallback 逻辑兼容，其他模板的最后无条件档位行为不变。

“按输出图片张数计费”（`outputImageCount`）在 request 模式下使用 core 原生 `image_count`；在 task 模式下，只有任务插件的 usage schema 明确声明 `image_count` 时才能选择。插件必须在提交阶段上报预计图片数，并在完成阶段按实际成功输出图片数覆盖结算。Doubao Seedream 图片模型（包括 `doubao-seedream-4-5-251128`、`doubao-seedream-4-0-250828` 和 `doubao-seedream-4-0-20260415`）提供该字段，因此可以选择此模板并真实按张计费；未提供该字段的任务插件继续禁用。厂商原价编辑器只录入原厂价格，不显示“原厂价格未设置”；该提示只在实际价格与厂商原价进行比较时显示。

防回归要求：

1. 三个高级媒体模板的专用编辑器必须同时用于厂商原价和实际价格；一键同步原厂价格时必须保留
   模板类型、完整 `usageRuleSet`、单位、分辨率/规格和值，不能降级成普通表达式。
2. 实际价格设置优惠或加额后，编辑器和管理端列表中的差值必须按优惠/加额后的最终价格计算；
   客户端不显示原厂差值。
3. 四个模板的管理端与客户端共同复用 `PriceRenderer` 的紧凑表格，不显示 `u(...)`、内部字段名、
   条件表达式或模板实现名称。
4. `images_up_to_1_5k` 和 `images_above_1_5k` 是历史稳定字段，后续不能只因命名不理想而改名；
   如需迁移必须同时兼容旧数据库数据。界面始终按真实 261 万像素阈值说明。
5. 同步 upstream 或重构时不得删除上述稳定 key、语义检测、专用矩阵、分组展示、真实计费字段映射、
   i18n、合同条目和回归测试。实现可以替换，但相同数据重新打开后必须可编辑、可保存、可结算、可展示。

## 上游同步后的必检项目

```bash
./scripts/assemble-extensions.sh
./scripts/verify-core-compatibility.sh
cd core/new-api/web
BUN_TMPDIR=/data/new-api-tmp bun run typecheck
BUN_TMPDIR=/data/new-api-tmp bunx vitest run \
  src/platform/model-prices/price-renderer.test.tsx \
  src/platform/admin-pages/model-prices/runtime-pricing-editor.test.ts \
  src/platform/admin-pages/model-prices/usage-rule-builder.test.ts \
  src/features/system-settings/models/__tests__/visual-billing-editor.test.tsx
```

涉及 Go 表达式变量或 usage 映射时还要执行：

```bash
cd core/new-api
GOCACHE=/tmp/new-api-go-cache go test ./pkg/billingexpr ./service
```

检查失败时不得提交新的 core 子模块指针。禁止通过删除注册表条目、降低断言或跳过测试来“解决”
上游同步冲突；应恢复对应能力，或者在确认产品不再需要后进行有数据库迁移和兼容方案的显式变更。
