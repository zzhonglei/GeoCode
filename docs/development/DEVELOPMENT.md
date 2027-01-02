# 开发

本文介绍 GeoCode 各部分的技术约束与写法,安装依赖、构建、在沙箱中启动、打包与检查的做法,最后说明两个平台上容易出错的地方。共同遵循的目标与要求见 `CONVENTIONS.md`,测试见 `TESTING.md`。

## 1. 各部分

```
docs/        设计说明;docs/development/ 下是开发文档
scripts/     构建与暂存、测试的运行器、打包版的检查、写入检测、检查用的小工具、维护上游用的工具
kernel/      内核,基于 OpenCode
desktop/     桌面应用,基于 OpenChamber
geoengine/   地理引擎 GeoEngine,以及 Python 包 geocodekit(geoengine/python/)
.github/     GitHub 上的检查、打包发布与 Pages
```

每一部分的运行环境决定了代码能用哪些 API、测试怎样运行。下面各节说明这些约束,以及在各部分编写代码时最容易写错的地方。各部分的测试放在哪里,见 `TESTING.md` 第 3 节。

### 1.1 内核

`kernel/` 是 GeoCode 的内核,基于 OpenCode,由 Bun 编译成可执行文件,随应用一起分发(第 4 节)。GeoCode 在这里的代码放在各包的 `geocode/` 目录中,测试则放在各包的 `test/` 目录中(`TESTING.md` 第 3 节);其余部分是上游的源码,修改它们要照 `CONVENTIONS.md` 第 3.2 节进行。

内核的代码遵循 OpenCode 的写法,大部分读周围的代码就能看出来。这种写法追求紧凑、平直:逻辑写在一个函数里,只有需要复用或组合时才拆分,不为只用一次的逻辑单独提取函数;分支较多时,主体只写主要流程,细节放进下方以真实概念命名的小函数中。变量使用 `const`,需要不同的值时用三元表达式或提前返回,而不是重新赋值,也不使用 `else`;只用一次的值直接内联,对象少用解构,通过点号访问属性。

类型尽量交给推断,能推断的不标注,不使用 `any`,`filter` 用类型守卫来保持推断。外部输入只在边界处校验一次,此后传递的都是带类型的值;`try`/`catch` 尽量不用。导入时不起别名,不使用 `import *`,也不在类型位置写 `import("…")`,启动路径上的重模块则使用动态导入。使用 Effect 时,先把服务绑定到变量再调用它的方法,同步逻辑不包装成 Effect,解析不可信的 JSON 使用 Effect 的 Schema。

GeoCode 为内核保留了改由 Node 运行的可能,所以各包 `src/` 中的 GeoCode 代码只使用 Node 与 Bun 都支持的 API,不使用 `Bun.file()` 这类 Bun 专有的 API;测试则照上游的写法,可以使用 Bun 的 API。格式化使用 `kernel/` 自己的 prettier(第 7 节)。

### 1.2 桌面应用

`desktop/` 是桌面应用,基于 OpenChamber,GeoCode 主要用到其中的三个包:Electron 主进程(`packages/electron`)、壳服务端(`packages/web`)与界面(`packages/ui`)。GeoCode 在这里的代码同样放在各包的 `geocode/` 目录中。

许多模块都有自己的 `DOCUMENTATION.md`,修改一个模块之前,先阅读离它最近的那一份。界面只通过 `@opencode/client` 调用内核,入口与桥接层保持精简,逻辑放进各自的模块。`desktop/` 没有格式化工具,写法照相邻的文件;上游的 anti-slop 规则同样适用于 GeoCode 自己的文件,由 `own-anti-slop.mjs` 检查(第 7 节);注释规则 `no-comments` 除外,GeoCode 的注释照 `CONVENTIONS.md` 第 3.1 节写。

主进程处理环境变量时,要把运行时本身算进去:Electron 与 Chromium 在任何 JS 运行之前,就已经读取了几个以 `ELECTRON_` 开头的变量;开发时设置了 `OPENCODE_BINARY`,则会绕过随包的内核。

界面的构建开启了 React Compiler,它会缓存渲染时读取的模块变量,所以随交互变化的值要放进 state 或 store,修改了交互的界面,打包之前要亲自点一遍。上游的全局样式(`ui/src/index.css`)会把按钮和 `role="button"` 中每个 SVG 的 `path` 强制填充为文字颜色,放进按钮的彩色插图会因此变成一块纯色,所以插图要放在按钮之外,点击交给外层处理。

界面的尺寸要跟随外观设置。字体大小缩放的是 `rem`,间距密度缩放的是带名称的间距档位(`h-6`、`leading-6`、`p-2` 等,见 `ui/src/styles/design-system.css`),文字不随间距密度变化。因此 GeoCode 自己的界面尺寸用 `rem` 书写,线条粗细、插图与地图本身除外;容纳文字的固定高度直接写成 `[…rem]`,以免落到档位上、随间距密度一起缩小;脚本中计算的尺寸用 `geocode/interfaceRem.ts` 换算。嵌在对话中的页面,根字号默认是对话正文的字号,编写页面的 agent 可以修改,GeoCode 加进页面的样式则按上游为页面提供的 `--oc-rem`(应用的 rem)书写。写死的像素在默认设置下看不出问题,只有调大字体或调小间距密度时,文字才会被截断。

### 1.3 GeoEngine 与 geocodekit

`geoengine/` 是 GeoCode 自己的地理引擎 GeoEngine(`GEOENGINE.md`),使用 TypeScript 与 Effect,写法与内核相同,格式化使用它自己目录下的 prettier。GeoEngine 在 Electron 的辅助进程中以 Node 运行,所以 `src/` 只使用 Node 的 API;Bun 只用来安装依赖和打包,只有 `script/` 下的构建脚本可以使用 Bun 的 API。它的测试由 Node 直接运行 TypeScript、不经编译,因此相对导入要写 `.ts` 扩展名,并且只能使用可以直接擦除的类型语法,否则测试无法运行。

`geoengine/python/` 是 GeoCode 的 Python 包 `geocodekit`(`GEOCODEKIT.md`)。它在构建时编进 GeoEngine,再由 GeoEngine 装进内置的 Python 环境,所以只能依赖内置环境中预装的包。它遵循 PEP 8,行宽 120,公开函数的约定见 `GEOCODEKIT.md`。它的单元测试使用 `PATH` 中的 `python3`,而 macOS 自带的是 Python 3.9,所以代码只能使用 Python 3.9 也支持的写法。

### 1.4 脚本与 GitHub

`scripts/` 中的文件如下:

| 文件 | 做什么 |
|---|---|
| `stage-kernel.sh`、`stage-geoengine.sh`、`stage-python.sh`、`stage-basemap.mjs` | 构建并暂存内核、GeoEngine(连同内置浏览器的 MCP 服务)、内置的 Python 环境与离线底图(第 4 节) |
| `cut-basemap.mjs` | 从 OpenFreeMap 的全球数据截取离线底图,由维护者在更新底图时使用(第 4 节) |
| `test.mjs` | 测试的唯一入口(`TESTING.md`) |
| `app/` | 打包版的检查(`TESTING.md` 第 7 节) |
| `foreign-writes.sh` | 写入检测(`TESTING.md` 第 8 节) |
| `own-anti-slop.mjs`、`dead-code.mjs` | 检查用的小工具(第 7 节) |
| `vendor.sh`、`patch-surface.sh`、`upstream-new.mjs`、`kernel-manifest.txt`、`chamber-manifest.txt` | 导入上游的源码、统计对上游的改动、列出上游新版本中要留意的内容,由维护者使用 |

新写的构建与开发脚本使用 Node,因为 `.sh` 脚本在 Windows 上需要 Git Bash 才能运行;已有的 shell 脚本使用 POSIX sh(`#!/bin/sh`),要能在 macOS 自带的 sh 上运行。`scripts/` 没有格式化工具,写法照相邻的文件。

`.github/` 中是 GitHub 上的检查(`TESTING.md` 第 10 节)、打包发布(第 6 节)与在 GitHub Pages 上发布客户端元数据文档(`DESKTOP.md` 第 2.5 节)的工作流。工作流引用 action 时写完整的提交号,并在行尾注明版本号,例如 `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`:版本标签可以被移到别的代码上,提交号则不会,仓库的设置也会拒绝运行没有这样固定的 action。

## 2. 工具链

bun 的版本以 `desktop/package.json` 的 `packageManager` 为准,CI 与打包都使用这个版本;`geoengine/` 与它一致,`kernel/` 的版本照上游,可能低一个小版本。bun 的版本过低或主版本不同时,内核的构建脚本会拒绝运行。

`geoengine/` 的测试由 Node 直接运行 TypeScript,因此 Node 至少需要 22.18。`desktop/package.json` 的 `engines` 中另外声明了它要求的版本,这来自上游,安装和运行时并不强制。

## 3. 安装依赖

`kernel/`、`desktop/` 与 `geoengine/` 各自独立安装依赖:

```bash
(cd kernel && bun install)
(cd desktop && bun install)
(cd geoengine && bun install)
```

`desktop/` 的安装会下载 Electron,并构建 SDK 与内置扩展。

## 4. 构建

```bash
./scripts/stage-kernel.sh
```

这个脚本只构建本机平台的内核,产物放在 `desktop/packages/electron/resources/opencode-cli/geocode-kernel`(Windows 上是 `geocode-kernel.exe`,名称见 `DESKTOP.md` 第 2.2 节)。它会把 `kernel/package.json` 的 `version` 注入内核,并核对内核报出的版本;不经这个脚本构建的内核带的是预览版本号,通不过启动内核之前的版本检查。修改 `kernel/` 之后要重新运行它,应用才会用上新的内核。

GeoEngine 由 `./scripts/stage-geoengine.sh` 构建,暂存到 `desktop/packages/electron/resources/geoengine/geoengine.mjs`,打包时收进 `app.asar`。`geocodekit` 在这一步原样编进 `geoengine.mjs`,再由 GeoEngine 装进内置环境(`GEOCODEKIT.md` 第 2.4 节),所以修改了其中的文件,同样要重新构建。同一步还会把内置浏览器的 Playwright MCP 复制到 `resources/browser-mcp/server/`。它是 `geoengine/` 的依赖,版本由 `geoengine/bun.lock` 锁定;打包时它放在 `app.asar` 旁边,因为应用的可执行文件要以 Node 直接运行它。之所以多出一层 `server/`,是因为 electron-builder 复制资源时会丢掉资源最上层的 `node_modules`,而且不报错。开发模式的启动脚本和打包流程都会运行这个脚本,平时不需要手动执行;`geoengine/` 没有安装依赖时,它会报错退出。

OSM 工具读取的预设库 `geocodekit/osm/_data.json`,由 `geoengine/` 中的 `bun ./script/osm-data.ts` 按脚本里锁定的版本下载、裁剪后写出;修改了版本之后运行它,并把写出的文件一起提交。

内置的 Python 环境(`PYTHON.md`)由 `./scripts/stage-python.sh` 按 `geoengine/environment/` 中的定义打包,连同这个平台的 pixi-unpack 一起暂存到 `desktop/packages/electron/resources/python/`,打包时作为额外资源收进应用。Windows 上还从锁定的 `vc14_runtime` 包中取出 `vcruntime140.dll`,放在 pixi-unpack 旁边:没有装过 VC++ 运行库的 Windows 缺少它,pixi-unpack 因此启动不了,而提供它的包正要由 pixi-unpack 来安装。环境的标识没有变化(Windows 上还要已有这个 DLL)时,这个脚本会直接跳过;开发模式的启动脚本每次启动前都会运行它。传入 `win32-x64` 或 `darwin-arm64`,可以为另一个平台准备环境。修改了 `geoengine/environment/pixi.toml` 之后,要运行 `./scripts/stage-python.sh --lock` 重新生成两个平台的锁定清单 `pixi.lock`,并与它一起提交:打包只依照锁定清单,两者对不上时,暂存会直接报错。

没有启动过应用的电脑要运行真实软件的测试时,在 `geoengine/` 中用 `node script/install-python.ts <数据目录>` 把暂存的环境装进去,装法与应用启动时相同。

离线底图(`GEOENGINE.md` 第 2.6 节)的数据放在 GeoCode 仓库的一个 Release(`basemap-<日期>`)中,因为 OpenFreeMap 只保留最近几期的全球数据。`node scripts/stage-basemap.mjs` 把它下载到 `.cache/basemap/`,核对脚本中记录的校验值后,暂存到 `desktop/packages/electron/resources/basemap/`,打包时作为额外资源收进应用;开发模式的启动脚本和打包流程都会运行它,只在缓存中没有时才下载。更新底图时,用 `node scripts/cut-basemap.mjs <期号> openmaptiles-z6.pmtiles` 按范围截取新一期全球数据的第 0 到 6 级,与原有的晕渲、图标一起发布成新的 Release,再修改 `stage-basemap.mjs` 中的地址与校验值。

更新锁定清单之后,要在两个平台上手动检查环境。检查在可写环境中进行:先不设任何变量运行一遍,再在用户环境中的 `GDAL_DATA`、`PROJ_DATA` 等变量指向别处、`~/.gdal/gdalrc` 关闭了驱动的情况下运行一遍。

- 可写环境的 Python 启动时不打印任何错误,启动文件设置的变量都指向 `base`;在 Windows 上含中文的路径里,与投影数据库、证书有关的变量则不设(`PYTHON.md` 第 2.4 节),以坐标变换与 HTTPS 的结果为准。启动文件出错时 Python 照常运行,只是变量没有设置,所以要专门检查。
- 每个预装的包都能导入;通过 pyogrio 读写 GeoPackage、通过 rasterio 读写 GeoTIFF,两者与 `osgeo` 使用同一份 GDAL;GDAL 的驱动插件都能加载;`gdalwarp`、`ogr2ogr` 能够运行;一次真实的坐标变换能够成功,它只在投影数据库缺失时才失败。
- Python 的 `urllib`、requests 与 GDAL 读取网上的文件时,都能通过 HTTPS 连接,它们只在证书的位置不对时才失败。
- 设置了代理变量时,urllib、requests、aiohttp 与 GDAL 的请求都经过代理,用本机一个只记录、不转发的代理即可检查,不需要联网;没有设置代理变量时,系统设置中的代理不会被读取。
- 在按 `PYTHON.md` 第 2.5 节激活的 shell 中,`python`、`pip` 与 `gdalinfo` 都来自这套环境,`gdalinfo --formats` 能列出驱动插件提供的格式(如 netCDF、HDF4);`pip` 能安装新的包,但无法替换 `base` 中某个包的版本,用户目录中的包也无法导入。
- 在真实的 Earth Engine 上把上传、观察、保存各走一遍:earthengine-api 与 geedim 换了版本时,这几步出错没有自动测试会发现。
- 安装到带空格的路径后,以上检查同样通过;在 Windows 上还要安装到含中文的路径再检查一遍,结果应当相同,只有 GDAL 命令列不出插件提供的格式(`PYTHON.md` 第 3 节)。

## 5. 在沙箱中启动应用

开发时,在沙箱主目录中启动应用。应用把配置、数据与缓存放在主目录下名为 `geocode` 的几个目录中(`PATHS.md`);在沙箱中启动,开发和测试留下的会话、登录与设置就不会混入真实主目录中的那一份,删除沙箱即可从头开始。

```bash
SANDBOX=<一个空目录,放在仓库之外>

cd desktop
HOME="$SANDBOX" \
OPENCHAMBER_DESKTOP_USER_DATA_DIR="$SANDBOX/electron-user-data" \
bun run electron:dev:bundled
```

壳与内核都根据 `HOME` 推导自己的数据、配置与缓存目录,不看 `XDG_*`。Electron 自己的配置目录在 macOS 上按系统账户查找主目录,不看 `HOME`,所以要用 `OPENCHAMBER_DESKTOP_USER_DATA_DIR` 单独指定。系统的偏好设置同样按系统账户存放,沙箱拦不住,开发时会写入 Electron 通用的 `~/Library/Preferences/com.github.Electron.plist`。Electron 的日志写在 `$SANDBOX/Library/Logs/` 下。

以上是 macOS 的写法。在 Windows 上,壳与内核根据 `USERPROFILE` 推导主目录,不看 `HOME`,Electron 另外使用 `APPDATA` 与 `LOCALAPPDATA`。因此要在 Git Bash 中照 `scripts/test.mjs` 的 `sandboxed`,把 `HOME`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`TMP` 与 `TEMP` 都指向沙箱,并使用 Windows 的绝对路径(如 `C:/sandbox`);只设置 `HOME` 时,真实主目录中的设置、会话库与 Python 环境照样会被打开。

「清除所有数据」(`PATHS.md` 第 9 节)在沙箱里同样拦不住偏好设置:打包版会删除真实的那一份(`PATHS.md` 第 5 节)。没有把 `TMPDIR` 指向沙箱时,真实临时目录里的 `geocode/` 也会被删除。

`electron:dev:bundled` 先构建界面,再用构建好的界面启动,使用第 4 节暂存的内核。没有暂存内核时,启动日志会提示「GeoCode's kernel is missing」并给出暂存的命令,应用显示启动失败的页面:壳只认随包的内核,不会转而使用 `PATH` 中的内核。`electron:dev` 使用热更新的界面,适合修改界面时快速查看;但它另外启动的壳服务端不在 Electron 中,本机访问控制(`DESKTOP.md` 第 2.1 节)在那里不生效,也连接不到 GeoEngine,设置中的「工作环境」与地理工具都不可用,验证这些要用 `electron:dev:bundled` 或打包出的应用。窗口的加载动画会等待内置的 Python 环境就绪(`PYTHON.md` 第 2.6 节),所以新沙箱第一次启动要多等一会儿;`electron:dev` 没有 GeoEngine,不需要等待。

沙箱中没有登录信息,但 OpenCode Zen 的免费模型不需要登录就可以使用。要使用其他模型,就在沙箱中连接相应的服务,或者在沙箱的全局配置中配置一个本机的 OpenAI 兼容接口。测试结束后,删除沙箱目录即可。

## 6. 打包

### 本机

```bash
cd desktop/packages/electron
CSC_IDENTITY_AUTO_DISCOVERY=false bun run package -- --dir -c.mac.identity=- -c.mac.notarize=false
```

`package` 依次构建界面,暂存内核、ripgrep、GeoEngine、内置的 Python 环境与离线底图(第 4 节),打包主进程,重建原生模块,最后调用 electron-builder,具体步骤以 `desktop/packages/electron/package.json` 中的 `package` 脚本为准。`--dir` 只生成应用目录 `dist/mac-arm64/GeoCode.app`,不生成 dmg 与 zip;`-c.mac.identity=-` 使用临时签名(ad-hoc),不需要开发者证书;`-c.mac.notarize=false` 跳过公证。包中的 `verify:opencode-server` 与 `verify:opencode-server:packaged` 检查的是上游随包附带的 OpenCode 服务,GeoCode 不带这个服务,所以它们对 GeoCode 必然失败,不要单独运行。

macOS 的应用图标不在打包时生成。`resources/icons/AppIcon.icon` 是它的源文件(Icon Composer 的文档,图层在其中的 `Assets/` 下),编译出的 `resources/icons/Assets.car` 提交在仓库中,打包时只是把它复制进应用,缺少它打包就会失败。修改了图层或 `icon.json` 之后,在 `desktop/packages/electron` 中运行 `bun run generate:macos-icon` 重新生成(需要 Xcode),并与源文件一起提交。

在沙箱中运行打包出的应用时,直接执行 `.app/Contents/MacOS/` 下的可执行文件,并带上第 5 节的 `HOME`。打包出的应用不接受以 `OPENCHAMBER_` 开头的环境变量(`ENVIRONMENT.md` 第 2.1 节),所以 Electron 的配置目录改用参数 `--user-data-dir=<沙箱中的目录>` 指定;这个参数来自 Chromium,Electron 的文档没有列出。再加上 `--remote-debugging-port=<端口>`,就可以通过 DevTools 协议从外部检查各个窗口。

在 Windows 上本机打包时,electron-builder 解压 `winCodeSign` 工具包会遇到包内 macOS 文件的符号链接,在普通权限下报 `Cannot create symbolic link`,启用开发者模式或以管理员身份运行终端后重试即可。CI 的机器有这项权限,所以 CI 通过并不代表本机能够打包;即使 `dist/win-unpacked` 已经生成,也要以打包命令成功退出为准。

### GitHub 上的打包与发布

GeoCode 有自己的版本号,与两个上游的版本号无关:它只写在 `desktop/packages/electron/package.json` 的 `build.extraMetadata.version`,打包时盖掉上游的版本,`geocodekit` 的版本也从这里取。版本号从 1.0.0 开始,只在发布时修改。

发布用的安装包由 GitHub 打出:`.github/workflows/release.yml` 在 macOS 上打出 arm64 的 dmg,在 Windows 上打出 x64 的安装程序。GeoCode 没有代码签名证书,两个平台都不签名:macOS 使用临时签名、不公证,参数与本机打包相同;Windows 不签名。

这个工作流有两种用法。在 Actions 页面手动运行是试构建,两个平台的安装包作为这次运行的附件保留三天,不会发布。推送标签 `v<版本号>` 则是正式发布:版本号与 `desktop/packages/electron/package.json` 中 `build.extraMetadata.version` 不一致时,拒绝打包;打包的同时会把 `ci.yml` 的检查再运行一遍,因为直接推送到 `main` 的提交可能没有经过这些检查,检查不通过就不创建草稿。两个安装包放进一个说明为空的草稿 Release,维护者下载试用、写好发布说明之后,在 GitHub 上发布。安装包没有签名,用户第一次打开时会被系统拦下,所以发布说明中要写明放行的方法:macOS 在「系统设置 → 隐私与安全性」中点「仍要打开」,Windows 在提示中点「更多信息」再点「仍要运行」。

以 `v` 开头的标签推送之后不能移动,也不能删除(仓库的规则 `release-tags`,对维护者同样生效),安装包与源码因此始终对应;发布出错时,修改版本号再发布一次。

## 7. 检查

| 部分 | 命令 |
|---|---|
| `kernel/` | 在包目录中运行 `bun run typecheck`,整棵树则在 `kernel/` 中运行 `bun turbo typecheck`;没有 lint,因为上游的 lint 依赖没有导入的脚本;格式化使用 `kernel/node_modules/.bin/prettier`,不用 `bunx prettier`,因为它会拉取别的版本 |
| `desktop/` | 在 `desktop/` 中运行 `bun run type-check` 与 `bun run lint`,再在仓库根目录运行 `node scripts/own-anti-slop.mjs`。主进程的 JS 只检查语法,不做类型检查 |
| `geoengine/` | 在 `geoengine/` 中运行 `bun run typecheck` 与 `bun run lint`;格式化使用它自己目录下的 prettier |

`own-anti-slop.mjs` 只检查 `desktop/` 中 GeoCode 自己的文件,也就是原味分支 `chamber-upstream` 上没有的文件,尚未加入 git 的文件也包括在内。对上游文件打的补丁不在检查范围内,交给审查:上游的文件本身并不完全遵守这套规则,而上游文件又不做无关的清理,检查它们只会报出无法修改的问题。脚本要求 `desktop/` 已安装依赖、本地有 `chamber-upstream` 分支,缺少时拒绝运行(退出码 2);克隆或 fork 来的仓库没有这个本地分支,需要先取得一份:`git fetch https://github.com/zzhonglei/GeoCode.git chamber-upstream:chamber-upstream`。确实需要保留的违规,写进脚本的例外清单,并注明原因与处数。`kernel/` 与 `geoengine/` 没有对应的检查。

`node scripts/dead-code.mjs <文件…>` 列出文件中没有被调用的函数与默认导入,可以在改完代码后作为参考。它只分析单个文件,所以导出给其他文件使用的函数也会被报出,具名导入则不检查。

## 8. 平台差异

代码要按两个平台都会运行来写(`CONVENTIONS.md` 第 3.1 节)。下面这些问题即使写错了,检查也未必会报出来(`TESTING.md` 第 10 节)。平台分支的测试方法见 `TESTING.md` 第 9 节。

### macOS

macOS 不允许任何程序读取其他应用的资料文件夹(如 `~/Library/Application Support/Google/Chrome`),即使在终端中也是如此,读取时会报 `EPERM`。所以读取其他应用的数据时,要接住失败、当作不知道,不能让它拖垮整个模块。

### Windows

Windows 上的差异涉及路径、进程、文件、环境变量与编码,分别如下:

- 路径:拼接与解析使用 `path`,不手写 `/`;判断一个路径是否在另一个路径之下,先 `path.resolve` 再用 `path.relative`,不比较字符串前缀。Windows 的路径不区分大小写,盘符的大小写也不固定。文件网址与路径的互相转换使用 `fileURLToPath`、`pathToFileURL`,因为 `new URL(...).pathname` 在 Windows 上得到的是 `/C:/…`。
- 路径长度:超过 260 个字符的路径,有的程序打不开,`snapshot`、`worktree` 与 `npm` 下的路径容易超长;套接字的路径也有约 100 字节的上限。
- 启动程序:`.bat` 与 `.cmd` 不经 shell 就无法启动,Node 会拒绝;而经 `cmd.exe` 启动时,命令行中的 `"`、`%`、`^` 与空格会被改写,所以脚本与请求要经标准输入交给子进程(`QGIS.md` 第 2.1 节)。cross-spawn 经 `cmd.exe` 启动程序时,程序不存在不一定报 `ENOENT`。
- 结束程序:Windows 没有 POSIX 信号,`kill()` 会直接终止进程,但不会带走子进程,结束整棵进程树要用 `taskkill /T`。进程崩溃时表现为一个很大的退出码(如 3221225477),`signal` 为空,所以不能只凭信号判断崩溃。
- 文件:打开着的文件无法删除,也无法重命名(`EBUSY`、`EPERM`),杀毒软件或索引服务正在扫描它时也是如此,所以删除与重命名都要处理失败;进程结束之后,它打开过的文件也要过片刻才能删除,这类短暂的占用用 Node 自带的重试等过去(`fs.rm` 的 `maxRetries`);目标文件被占用时,用重命名覆盖它同样会失败。可执行权限在 Windows 上没有意义;创建符号链接需要管理员权限或开发者模式。
- 环境变量:名称不区分大小写,系统提供的可能是 `Path`。`process.env` 本身不区分大小写,复制成普通对象后就区分了,这时再设置 `PATH` 会多出一份,子进程取到哪一份并不确定(见 `geoengine/src/runtime.ts` 的 `overlay`)。主目录在 `USERPROFILE` 中,没有 `HOME`,应当使用 `os.homedir()`。C 与 C++ 写的程序多半按系统代码页读取变量,值里的非 ASCII 路径可能因此读错,而且不报错(`PYTHON.md` 第 2.4 节)。
- 文本与编码:外部程序的输出可能以 `\r\n` 换行,按行切分时使用 `/\r?\n/`;Windows 上 git 签出的文本文件同样以 `\r\n` 换行,读取仓库中的源码与文档进行匹配的代码也要考虑到这一点。中文 Windows 的控制台与许多程序使用系统代码页(简体是 GBK,繁体是 CP950),而不是 UTF-8,读取外部程序的输出时要明确指定编码;内置环境中的 Python 以 `-X utf8` 运行(`geoengine/src/bundled.ts`)。会被执行的 `.sh` 文件由 `.gitattributes` 固定为 LF 换行。
