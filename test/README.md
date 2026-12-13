# Live2D Player 测试用例

## 自动测试

先运行 `npm ci` 和 `npm run build`。构建完成后，运行 `npm test` 检查后端与格式解析，运行 `npm run test:browser` 检查播放器。

### 浏览器

| 文件 | 覆盖范围 |
| --- | --- |
| `browser.mjs` | 打开模型、文件授权、鼠标与触摸操作、图形环境恢复 |
| `i18n-browser.mjs` | 浏览器语言、宿主语言切换、授权和保存界面 |
| `model-controls-browser.mjs` | 参数、部件点选、纹理图集与 UV、视图控制和 PNG 导出 |
| `scene-browser.mjs` | 重复导入、角色独立状态、对照预览、遮挡和场景导出 |
| `motion-browser.mjs` | 动作文件修复的浏览器回归、逐帧与区间播放、MotionSync |
| `asset-cache-browser.mjs` | 纹理缓存重验证、容量限制和淘汰 |
| `cubism2-browser.mjs` | 混合 Cubism 版本、旧版部件与 UV、远程保存。通过 `LIVE2D_CUBISM2_TEST_ROOT` 指定本地 Aite 模型目录 |
| `motion-audio-browser.mjs` | 台词与音频开关、全部或部分音频缺失、加载诊断和播放同步 |
| `model-check-browser.mjs` | 模型资源访问检查、深入检查、取消和诊断报告复制 |
| `tap-diagnostics-browser.mjs` | 判定区域命中、动作及音频结果、拖动处理和角色各自的点按记录 |
| `model-comparison-browser.mjs` | 模型差异、参数及部件定位、交换 A/B 顺序及手机布局 |
| `model-statistics-browser.mjs` | 模型几何统计、切换角色以及图集与部件定位。有本地 Aite 样本时也验证 Cubism 2 |
| `motion-curves-browser.mjs` | 动作曲线过滤、数值、跳转、切换角色和无曲线动作。有本地 Aite 样本时也验证 `.mtn` |
| `motion-file-browser.mjs` | 独立动作的直接打开、本地列表和网址入口、授权、事件跳转、逐帧取样及返回原场景 |
| `physics-config-browser.mjs` | 独立物理配置、模型内查看、参数筛选、分页、手机布局及缺失和损坏提示 |

单独运行某组时可直接执行对应文件，例如 `node test/motion-browser.mjs`。

工程查看器保留 `node test/editor-browser.mjs <示例解压目录>/hiyori_free` 入口，按时间轴、独立文档、Cubism 2 工程和工程绑定拆在 `editor/`。完整运行方式见仓库根 README。

### 后端

- `server.test.mjs` 覆盖逐用户授权、预览会话与资源读取。
- `model-manifest.test.mjs` 和 `model-companion.test.mjs` 分别覆盖清单解析与几何文件配套清单匹配。
- `model-check.test.mjs` 覆盖模型检查的权限、远程头信息检查和资源重新可读的情况。
- `tap-diagnostics.test.mjs` 覆盖本地动作组与语音文件不可用时保留原因。
- `model-comparison.test.mjs` 覆盖字段 ID 匹配、动作组顺序和纹理槽位差异。
- `model-statistics.test.mjs` 覆盖纹理内存估算、网格统计和遮罩组合计数。
- `motion-curves.test.mjs` 覆盖 Bézier、线性、两种阶跃及连续段的边界采样。
- `motion-file.test.mjs` 检查独立动作扩展名、读取限额和 Linux 文件列表。
- `physics-config.test.mjs` 检查 `.physics3.json` 的映射、粒子、缺省字段和 Linux 文件列表。
- `linux-files.test.mjs`、`project-access.test.mjs` 和 `remote-save.test.mjs` 分别覆盖 Linux 文件读取、工程访问与云端模型保存。
- `remote.test.mjs` 覆盖远程地址、请求限制和会话缓存。`viewerex.test.mjs` 覆盖备用音频、访问限制及保存时复用数据。
- `i18n.test.mjs` 和 `motion.test.mjs` 分别覆盖语言目录一致性与动作数据修复。

单独运行后端用例可用 `node --test test/viewerex.test.mjs`。两个 Linux 文件系统用例需要 Linux 或 WSL。

### 测试数据

后端用例用内联数据构造最小夹具，直接运行 `npm test` 即可，不需要 `.cache/`。遇到仅在真实模型上出现的问题，先提取能复现的字段、曲线或数据片段。提交摘取片段时，在用例旁注明来源与复现条件。完整模型、贴图和音频保存在仓库之外或被忽略的本地缓存。

浏览器渲染用例使用 `npm run build` 准备的 SDK 示例。Cubism 2 和编辑器的扩展用例通过本地路径提供完整样本。下面的在线用例用来复核真实模型与上游地址。

## 在线回归

在播放器中选择「打开网址」，粘贴链接指向的模型地址。

### Madierda · Cubism 2 / Live2DViewerEX

1. 打开「互动 → 模型行为」，确认「显示台词」和「播放动作音频」默认开启。
2. 在「播放」中选 `tap-j26`。画面应出现台词，同时播放语音。关闭任一开关，另一个应继续生效。
3. 将模型保存到本地后重新打开。该动作应保留语音和台词。模型的原语音路径返回 404，播放器会尝试同目录下 `voice/` 里的编号文件。

[Madierda 模型](https://raw.githubusercontent.com/Eikanya/Live2d-model/7e446cbd95ec352cdb0f73c079e4d075d7d528ac/%E6%9C%BA%E5%8A%A8%E6%88%98%E9%98%9F/madierda/model.model.json)

### 少女咖啡枪 `0113upd__l2d_356.u` · Cubism 3 动作

打开模型后，在「播放」里选 `Mgirl11_jingya`。动作应正常播放，播放进度应前进。这个样本用于复核动作元数据计数和曲线目标顺序的兼容性。

[少女咖啡枪模型](https://github.com/Eikanya/Live2d-model/raw/refs/heads/master/%E5%B0%91%E5%A5%B3%E5%92%96%E5%95%A1%E6%9E%AA%20girls%20cafe%20gun/0113upd__l2d_356.u/0113upd__l2d_356.u.model3.json)

### Aite · Cubism 2 旧式模型清单

打开 `model.json` 后，在「播放」里选 `dianji1`。模型应渲染并播放 `.mtn` 动作。这个样本也用于复核旧式文件名和清单中的尾随逗号。

[Aite 模型](https://raw.githubusercontent.com/Eikanya/Live2d-model/refs/heads/master/%E5%AE%9D%E7%9F%B3%E7%A0%94%E7%89%A9%E8%AF%AD/%E5%AE%9D%E7%9F%B3%E7%A0%94%E7%89%A9%E8%AF%AD/aite/model.json)

### Z23 `z23_hx` · 无判定框

打开模型后，检查「互动 → 模型行为」下的判定框开关。模型应正常展示，开关应禁用并给出原因。

[Z23 模型](https://azlassets.nagami.moe/CN/live2d/z23_hx/z23_hx.model3.json)

### Kasumi · 无清单的 Cubism 2 模型

在「打开模型 → 网址」输入下方链接。应显示角色，并在资源检查中列出 `texture_00.png` 和 `kasumi_school_summer.physics`。保存到本地后可通过生成的 `.model.json` 重新打开。

[Kasumi 模型](https://github.com/Eikanya/Live2d-model/raw/refs/heads/master/BanG%20Dream!/startapp/live2d/chara/001/001_school_summer/kasumi_school_summer.moc)

### 战舰少女 209_2 · 含注释的 Cubism 2 清单

从网址打开模型，确认画面和待机动作正常。手动播放 `GLASS_Off`，检查动作可用，资源检查应报告无效的音频引用 `test`，不应请求该占位文件。

[209_2 模型](https://github.com/Eikanya/Live2d-model/raw/refs/heads/master/%E6%88%98%E8%88%B0%E5%B0%91%E5%A5%B3/209_2/model.model.json)

### 约克城 II · 超大外围网格

从网址打开模型，默认取景应按导出画布展示角色。放大或拖动后点击「适应窗口」，应回到相同取景。

[约克城 II 模型](https://github.com/Eikanya/Live2d-model/raw/refs/heads/master/%E7%A2%A7%E8%93%9D%E8%88%AA%E7%BA%BF%20Azue%20Lane/Azue%20Lane(JP)/yuekechengII_3/yuekechengII_3.model3.json)
