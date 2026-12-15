# Live2D Player

在飞牛 NAS 上预览 Live2D 模型、播放动作和表情，也可以把多个角色摆在同一画面里，导出一张场景截图。

## 界面截图

![桌面版的双角色场景](docs/screenshots/03-desktop-scene.png)

<details>
<summary>更多桌面截图（2 张）</summary>

![桌面版模型预览](docs/screenshots/01-desktop-overview.png)

![桌面版深色主题与动作列表](docs/screenshots/02-desktop-motion.png)

</details>

<details>
<summary>手机截图（3 张）</summary>

<img src="docs/screenshots/04-phone-overview.png" width="225" alt="手机版模型预览">
<img src="docs/screenshots/05-phone-motion.png" width="225" alt="手机版播放面板与动作进度条">
<img src="docs/screenshots/06-phone-interaction.png" width="225" alt="手机版互动设置">

</details>

<details>
<summary>平板截图（2 张）</summary>

![平板版画面与构图设置](docs/screenshots/07-tablet-composition.png)

![平板版模型参数面板](docs/screenshots/08-tablet-parameters.png)

</details>

[查看 8 张原尺寸截图](docs/screenshots/)

截图使用桃濑日和 Free 示例。解压后打开 `hiyori_free/runtime/hiyori_free_t08.model3.json`。

[下载桃濑日和简体中文版 ZIP](https://cubism.live2d.com/sample-data/bin/hiyori/hiyori_zh-Hans.zip?event=sampledata_download&data_name=hiyori&lang=zh-Hans)

素材由 Live2D Inc. 持有著作权，依其使用条款用于展示。

截图由本项目作者独立制作。[示例模型使用条件](https://www.live2d.com/en/learn/sample/model-terms/)

## 安装

使用 fnOS `1.2.0401` 或更新版本，并通过支持 WebGL 2 的浏览器访问。

1. 在飞牛应用中心安装 Bun（应用包名 `bunjs`，版本 `1.3.9` 起）。

2. 在应用中心选「手动安装」，上传 `appstore.live2d.player.<版本>.all.fpk`。

3. 从飞牛桌面打开 Live2D Player。

启动时优先探测 Bun。探测失败时，依次尝试应用中心安装的 Node.js 22、24 和 26。

从源码生成 FPK 的步骤见[构建与测试](#构建与测试)。

播放器界面和应用中心简介支持简体中文、繁体中文、英语、德语、法语、朝鲜语、俄语、西班牙语、意大利语和日语。

在系统桌面打开时，播放器跟随界面语言，切换语言时保留当前场景。

独立打开时使用浏览器语言，无法匹配时显示英语。

## 打开模型

请选择模型的 JSON 清单，并保留它与几何、PNG 纹理及动作等配套文件的原有相对位置。

| Cubism 版本 | 模型清单 | 模型与动作 |
| --- | --- | --- |
| 3–5 | `*.model3.json` | `.moc3`、`.motion3.json` |
| 2 | `model.json`、`*.model.json`、`*.model2.json` | `.moc`、`.mtn` |

安装包内置 Cubism 2.1 Web 运行时。播放器兼容含注释、尾逗号和 Windows 相对路径的模型清单。带字节序标记的 UTF-16 清单可以直接读取。UTF-8 解码失败时会尝试 GB18030 和 Shift-JIS，自动判断可能有误。

也可以直接打开 `.moc3` 文件或网址。播放器会使用同目录下同名的 `.model3.json`，并检查该清单是否引用选中的文件。

直接打开旧版 `.moc` 时，播放器会查找同目录中匹配的 `.model.json`、`.model2.json`、同名 `.json` 或 `model.json`。

找不到清单时，播放器会查找同名分辨率目录中的连续编号纹理，例如 `demo.2048/texture_00.png`。本地目录只有一个模型时，还会查找通用纹理目录、动作和表情。网址导入仅探测常见文件名。

应用内文件列表和网址支持 `.moc.bytes` 与 `.moc3.bytes`。文件内容须为原始模型数据。

清单中的部分纹理缺失或解码失败时，播放器会保留图集编号，以透明图占位。可在资源检查中查看原因。全部纹理不可用时无法预览。

可以直接打开 `.cmo3` 模型工程。播放器会在同目录及 `runtime/` 内查找同名导出模型，并根据同目录 `.can3` 中的模型引用自动绑定和播放匹配的轨道。

角色使用主预览区，动画时间轴在舞台下方。缺少可用的导出模型时，播放器用 `.cmo3` 内嵌的纹理和网格在舞台上绘制静态预览。

打开 Cubism 2.1 的 `.cmox` 工程时，播放器会在同目录和 `runtime/` 中查找配套的导出模型，并自动播放同目录 `.canx` 中引用该工程的轨道。例如，`wanko_touch.cmox` 可使用 `runtime/wanko.model.json` 播放 `wanko_motions.canx`。

缺少可匹配的导出模型时，`.cmox` 工程会在主预览区显示静态角色，并保留内嵌纹理和部件列表。

打开 `.can3` 动画工程可以查看场景、模型轨道、参数曲线和关键帧，并播放或拖动时间轴。

直接打开 `.can3` 或 `.canx` 时，播放器优先使用已打开的配套角色。如果动画只引用一个模型，也能从同目录或 `runtime/` 加载可用的导出模型并播放。已有场景时，新加载的角色会追加到场景中。关闭时间轴后，模型恢复原先的播放状态。

找不到可用导出时，模型工程仍显示静态预览，并在下方保留可读取的配套动画时间轴。单独打开无配套模型的动画工程或模板时，时间轴和参数曲线显示在主预览区。

Cubism 2.1 的 `.canx` 工程也可查看场景、模型轨道和关键帧。数值参数在关键帧间采用线性采样，部件显示轨道采用阶跃采样。

打开 `.paramctrl3.json` 可以在主预览区展开查看参数控制器的原始字段和值。

打开 `.cmp3` 部件工程可以在主预览区查看内嵌网格。有网格时，参数的默认值和范围显示在舞台下方。

在已有模型的情况下，关闭独立工程预览会返回之前的场景。

打开 `.ctmp3` 动画模板可以查看数值关键帧，并在参数匹配的当前模型上预览。模板时间轴以 30 FPS 预览。

从文件管理器、应用内文件列表或 HTTP/HTTPS 网址直接打开 `.motion3.json` 或 `.mtn`，可以在主预览区播放曲线、查看各时刻的原始值，并跳转到 `.motion3.json` 中记录的事件。需要在角色上播放时，使用播放面板里的「打开动作文件」。

直接打开 `.physics3.json` 可在主预览区查看重力、风力和各物理组的输入输出、权重、输入标准化范围与粒子链。也可在模型的「互动」面板点击「查看物理配置」，检查当前模型已加载的配置。物理组支持按名称、组 ID 或关联参数 ID 搜索。

### 查看配套文件

可直接打开并搜索以下配置。

- 表情 `.exp3.json`、`.exp.json`。已打开同代模型且有匹配参数时，点击预览可试用表情。
- 姿势 `.pose3.json`、`.pose.json` 和旧版物理 `.physics.json`、`.physics`。
- 显示信息 `.cdi3.json`、网格用户数据 `.userdata3.json` 和口型同步配置 `.motionsync3.json`。
- VTube Studio 配置 `.vtube.json`。仅查看字段，不执行快捷键和外部操作。

旧版模型清单声明了 `trigger` 时，点击或滑动命中对应判定区可播放关联动作和台词。滑动需要开启滑动手势。

### 从飞牛文件管理器打开

右键点击模型清单，选择「打开方式 → Live2D Player」。

首次打开时，点击「授权模型所在目录」并确认。

实测飞牛文件管理器把 `*.model3.json` 归为 `.json`，因此普通 JSON 也会显示播放器入口。

### 从播放器浏览 NAS 目录

选择「打开模型 → NAS 文件 → 选择 NAS 目录」。

授权后可进入子目录，再选择模型。已授权的目录可以直接选用。

### 从网址打开

1. 点击「打开模型 → 网址」。
2. 粘贴可直接下载的 HTTP 或 HTTPS 模型描述文件地址。
3. 点击「打开网址」。

网址模型由 NAS 下载。

「允许访问此内网站点」默认关闭。管理员可以为本次预览开启该开关。

访问范围限于所填地址的协议、主机和端口。

选中从网址打开的角色后，点击「保存到本地」，再选择 NAS 上有写入权限的目录。播放器会在所选目录中创建模型子目录，保存模型清单和配套资源。已有同名目录时会创建带编号的新目录。

浏览器支持 gzip 时，播放器会压缩较大的 `.moc3` 和 JSON 模型资源。PNG 纹理和音频按原文件传输。

播放器在浏览器里缓存最多 128 MiB、512 个模型资源。同一资源只保留一份，再次使用前会向服务器校验权限和文件版本。空间不足时优先淘汰最久未使用的资源。

## 摆场景和截图

1. 打开第一个角色，点击「追加模型」加入其他角色。

   同一模型可以多次加入，例如 `Mao` 和 `Mao (2)`。

   每个场景最多可放置 8 个角色。

2. 点击画布上的角色或底栏里的名字选中它。

   拖动角色摆放位置，用滚轮或双指缩放。

   角色重叠时，可以用底栏的上下箭头调整图层。

3. 打开「控制面板」，分别设置每个角色的动作、表情和姿势。

   想定格在某个动作瞬间，可以拖动该角色的播放进度。

4. 点击底栏的「场景截图」，将所有可见角色导出为一张 PNG。

   需要透明底图时，在「控制面板 → 画面 → 背景」选择「透明」。

| 控制面板 | 可调整的内容 |
| --- | --- |
| 播放 | 动作、表情、时间轴、循环、速度和随动作提供的音频 |
| 画面 | 旋转、翻转、不透明度、背景、全屏和 PNG 导出 |
| 互动 | 视线跟随、点按触发、点击判定框、眨眼、呼吸、姿势和物理效果 |
| 模型 | 按名称或 ID 搜索参数和部件，输入数值覆盖动作，点击「复位」恢复该项的自动控制 |

可用的动作、表情和效果取决于模型随附的资源。

模型清单引用 `.userdata3.json` 时，可以在「模型 → 部件 → 查看详情」看到网格的用户数据标签。

对于带 `.motionsync3.json` 的模型，播放动作随附音频时默认使用 MotionSync 口型。播放面板中可以关闭。当前支持 CRI 配置，单段音频最长 180 秒。

在「控制面板 → 互动」开启「显示点击判定框」，可以查看当前角色的 Hitbox。框和名称来自模型定义，随角色的动作及画面变换更新。

模型未声明判定区，或判定区找不到对应部件时，开关下方会显示原因。

展开「控制面板 → 互动 → 最近一次点按」，可以查看命中的判定区域、匹配的动作组，以及动作和音频的加载或播放结果。每个角色分别保留自己的最近一次结果。

### 检查模型

在「控制面板 → 资源检查」点击「检查模型」，核对当前角色的配套文件是否可访问，以及判定区域是否有对应的网格。报告单独列出模型未配置的可选资源。

勾选「深入检查动作和音频」会读取对应文件，检查动作能否解析、目标参数或部件是否存在，以及浏览器能否解码音频。可以取消检查，或复制带构建编号的诊断报告。报告里的资源位置使用相对路径或文件名。

### 对照模型差异

打开两个模型后进入「A/B 对照」，点击「模型差异」。清单按 ID 对照参数范围、默认值和部件初始不透明度，也会列出动作组文件及纹理尺寸的差异。点击参数或部件旁的「在 A 中查看」或「在 B 中查看」，可定位到对应角色的控制项。

清单基于加载时的模型定义和文件引用。纹理按槽位比较尺寸，动作组按声明比较文件及顺序。

### 查看模型统计

在「控制面板 → 资源检查 → 模型统计」查看参数、部件、网格、顶点、三角形、遮罩和离屏对象的数量。纹理列表显示尺寸和网格分布，内存估算按 RGBA 纹理及各级 mipmap 的大小计算。

点击纹理可直接打开对应图集。点击三角形较多的网格可定位到其所属部件。

### 查看动作曲线

播放模型动作或临时打开动作文件后，展开「控制面板 → 播放 → 动作曲线」。可按 ID 搜索模型级曲线、参数或部件不透明度，查看当前时间的曲线值。点击图表会跳到对应时刻并暂停，也可以用原有时间轴和逐帧控件定位。

曲线显示淡入淡出、表情、物理效果和手动覆盖生效前的数值。`.motion3.json` 和旧版 `.mtn` 动作都可以查看。

## 构建与测试

### 构建

在构建机上准备 Node.js 22 或更新版本、npm 和 Python 3。

在项目根目录运行以下命令。

```sh
npm ci
npm run build
```

如需缩小安装包，可在构建前运行 `python -m pip install zopfli==0.4.3`。发布流水线已安装此依赖。打包时分别为 `app.tgz` 和 FPK 选择较小的 gzip 压缩结果，未安装时使用标准库最高压缩级别。

调试构建在 `dist/` 生成未签名的 `.fpk` 和对应的 `.fpk.sha256`。

构建会压缩前端脚本，并把后端合并为单个 `server.mjs`。同次构建生成的 `.source-maps.zip` 包含前后端的映射，可配合对应版本的源码排查问题。

构建脚本会下载并校验 Cubism 5 SDK for Web R5，再生成 `app.tgz` 和 FPK。

Cubism SDK、MotionSync 和 Cubism 2 运行库分别缓存。构建时校验原始文件的 SHA-256，自动重新下载损坏的默认缓存，并修复解压目录中缺失或改变的文件。GitHub Actions 按各自的校验值独立缓存这三份依赖。

已有相同的 SDK ZIP 时，可以将路径传给构建命令。手动指定的文件校验失败时会停止构建并保留原文件。

```sh
npm run build -- /path/to/CubismSdkForWeb-5-r.5.zip
```

构建也会下载并校验固定版本的 Cubism 2.1 Web 运行时，缓存在 `.cache/cubism2/`。播放器打开旧模型时从已安装的应用加载该运行时。

### 签名构建

正式构建需要开发者中心签发的代码签名证书，以及生成 CSR 时使用的配套 RSA 私钥。

- 证书 PEM 第一张为开发者证书，后面可接 CA 证书链。
- 私钥放在应用目录和包目录之外。

```sh
python -m pip install 'cryptography>=42'
LIVE2D_SIGNING_KEY=/path/to/developer.key \
LIVE2D_SIGNING_CERT=/path/to/developer.crt \
npm run build -- --sign --output dist/live2d-player.fnos.fpk
```

Windows PowerShell 可通过 `$env:LIVE2D_SIGNING_KEY` 和 `$env:LIVE2D_SIGNING_CERT` 设置文件路径。

默认使用 Subject `O=fnOS` 的证书。

用国际版开发者证书签名时，将 `LIVE2D_SIGNING_PLATFORM` 设为 `FygoOS`。

过期、尚未生效、用途或平台不符等证书问题会产生构建警告。发布前请处理这些警告，以免应用中心拒绝安装或上架。

PEM 无法解析或私钥与证书不匹配时，签名构建会失败。

打包器按 `FNPACK-SIGNATURE-V1` 生成 `META-INF` 下的三个文件。

- `checksums.json` 记录包内文件的 SHA-256。
- `signature.json` 保存覆盖文件清单和开发者证书指纹的签名。
- `developer.crt` 包含开发者证书和随附的证书链。

包外的 `.fpk.sha256` 用于检查整个签名包的传输完整性。

签名后，打包器会重新打开成品 FPK，用配置的开发者证书验证签名，并逐个核对包内文件的哈希。通过验签后才写入 `dist/`。

应用中心核验证书的信任链、吊销状态和应用归属。

[开发者证书申请与签名流程](https://developer.fnnas.com/docs/quick-started/app-signing)

### 测试

构建完成后可以运行后端和浏览器测试。

```sh
npm test
npm run test:browser
```

后端用例也可用 Bun 执行。文件权限用例需要 Linux 或 WSL。

```sh
bun test test/
```

浏览器用例使用 SDK 示例模型。

分组入口、测试夹具约定及在线复现步骤见 [测试用例说明](test/README.md)。

如需用桃濑日和 Free 的工程文件验证查看器，构建后执行 `node test/editor-browser.mjs <示例解压目录>/hiyori_free`。

Windows 默认用 Edge，也可通过 `LIVE2D_BROWSER` 指定 Chromium 可执行文件。

安装签名依赖后，可运行以下命令检查签名格式、凭据和成品包验签。

```sh
python -B -m unittest discover -s test -p 'test_sign_fpk.py'
```

### 重拍应用中心截图

在 NAS 上安装播放器，并用截图账号授权模型所在目录。

在本机运行 `npm ci` 安装脚本依赖。Windows 默认使用 Edge，可通过 `LIVE2D_BROWSER` 指定 Chromium 可执行文件。

在 PowerShell 中替换 NAS 地址和模型路径，再运行以下命令。

```powershell
$nas = 'https://nas.example.test'
$model = '/vol1/1000/Models/hiyori_free_t08.model3.json'
$env:LIVE2D_CAPTURE_USERNAME = Read-Host 'NAS 用户名'
$env:LIVE2D_CAPTURE_PASSWORD = Read-Host 'NAS 密码' -MaskInput
try {
    npm run screenshots -- --host $nas --model $model
} finally {
    Remove-Item Env:LIVE2D_CAPTURE_USERNAME, Env:LIVE2D_CAPTURE_PASSWORD
}
```

脚本使用桌面、手机和平板视口截取 8 张完整界面。通过尺寸和 5 MB 上限检查后，PNG 会保存在 `dist/app-center-screenshots/`。

可以用 `--output` 指定其他目录。

## GitHub Actions 打包

### 配置签名凭据

打开仓库的 **Settings → Secrets and variables → Actions → New repository secret**，为要构建的平台添加签名凭据。

保留 PEM 的首尾行和换行。

| 平台 | RSA 私钥 PEM | 开发者证书 PEM |
| --- | --- | --- |
| fnOS | `FPK_SIGNING_KEY` | `FPK_SIGNING_CERT` |
| Fygo OS | `FYGO_FPK_SIGNING_KEY` | `FYGO_FPK_SIGNING_CERT` |

证书文件中开发者证书在前，CA 证书链可附在后面。

只有签名步骤会读取私钥。签名步骤将 PEM 写入 Runner 的专用临时目录，结束时清理。

私钥应保存在 GitHub Secret 和受保护的离线备份中。证书会随签名包公开。

[GitHub Actions secrets 文档](https://docs.github.com/en/actions/how-tos/security-for-github-actions/security-guides/using-secrets-in-github-actions)

### 运行工作流

在仓库的 **Actions → Build Live2D Player for fnOS** 页面点击 **Run workflow**。

选择已审查的 `dev` 或发布分支。

- 每次构建都会上传未签名包和 source map ZIP。
- 勾选 `sign_package` 生成并上传 fnOS 签名包。
- 配好国际版凭据后，勾选 `sign_fygo` 生成并上传 Fygo OS 签名包。
- 勾选 `make_release` 会构建 fnOS 签名包，在所选签名包验签通过后创建 GitHub 预发布。发布标签采用 `package/manifest` 中的版本号。

Actions 为每个 FPK 和 source map ZIP 分别提供下载项，名称与文件名一致。

- `appstore.live2d.player.<版本>.all.unsigned.fpk`
- `appstore.live2d.player.<版本>.all.fnos.fpk`
- `appstore.live2d.player.<版本>.all.fygo.fpk`（按需构建）
- `appstore.live2d.player.<版本>.source-maps.zip`

GitHub 预发布上传本次构建的上述文件及一份汇总的 `SHA256SUMS.txt`。

## 素材与许可

应用图标取自桃濑日和 Pro 的头部渲染。

[图标素材署名](app/licenses/character-icon.md)

Cubism Core 和 Framework 的许可声明随安装包提供。
