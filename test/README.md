# Live2D Player 测试用例

## 自动测试

先运行 `npm ci` 和 `npm run build`。构建完成后，运行 `npm test` 检查后端与格式解析，运行 `npm run test:browser` 检查播放器。

- `browser.mjs` 覆盖打开模型、文件授权、场景控件和浏览器缓存。
- `motion-audio-browser.mjs` 覆盖台词与音频开关、全部或部分音频缺失、加载诊断和播放同步。可单独运行 `node test/motion-audio-browser.mjs`。
- `viewerex.test.mjs` 覆盖 ViewerEX 的备用音频路径、访问限制和保存时复用已下载的音频。可单独运行 `node --test test/viewerex.test.mjs`。

自动测试使用本地 SDK 样本和模拟接口。下面的在线用例用来复核真实模型与上游地址。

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
