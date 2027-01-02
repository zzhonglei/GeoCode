# 测试

本文介绍 GeoCode 自己的测试放在哪里、怎样运行、结果怎样解读,打包版的检查与写入检测怎样使用,以及编写测试时容易出错的地方。测什么、什么改动要做哪些检查,见 `CONVENTIONS.md` 第 5 章。

测试只有一个入口,即仓库根目录的 `scripts/test.mjs`(`CONVENTIONS.md` 第 2 章)。它让测试碰不到用户的文件(第 4 节),并从各测试工具的报告中核对运行了多少用例、跳过了什么、在哪里失败。

## 1. 三层

GeoCode 的测试分为三层。单元测试用替身代替外部的软件与服务,只写入临时目录,也不联网;内核与壳的服务端则在测试中照应用启动它们的方式真实地启动。真实软件的测试连接本机真实的 QGIS、真实的 Earth Engine 与装好的内置 Python 环境,与单元测试分成不同的套件。打包版的检查则在全新的沙箱中启动打包出的应用,把日常功能与地理工具真实地走一遍,并检查应用有没有写入其他产品的目录(第 7、8 节)。

## 2. 运行

```bash
node scripts/test.mjs --file <测试文件>   # 修改代码、反复尝试时:只运行这一个文件,运行方式与它所在的套件相同
node scripts/test.mjs changed            # 完工之前:运行工作区的改动所涉及的套件
node scripts/test.mjs geoengine qgis     # 指定的套件
node scripts/test.mjs geoengine/osm      # GeoEngine 单元测试中某一个能力域的部分
node scripts/test.mjs all                # 全部套件
node scripts/test.mjs --list changed     # 只列出要运行什么以及原因,不实际运行
```

`changed` 根据工作区相对 `HEAD` 的改动挑选套件,尚未加入 git 的文件也算在内,已经提交的改动则不算。挑选规则写在脚本的 `calledFor` 中,拿不准时,可以用 `--list` 查看它挑了什么、为什么。大致来说,内核与桌面的四个套件(`kernel`、`ui`、`web`、`electron`)几乎每次都会运行,只改了 GeoEngine 的测试文件、打包版检查的脚本或写入检测时,不运行它们。GeoEngine 的改动会加上所涉及能力域的单元测试与真实软件测试,改了引擎本身或各能力域共用的部分(内置环境、启动解释器的方式),运行的范围更大。`src/`、`test/` 以外的 Markdown 不触发任何套件,但 `PATHS.md` 例外,因为打包版的检查要读取它;改了运行器本身,则运行全部套件。

没有需要运行的套件时,运行器打印「nothing to run」,退出码为 0。

## 3. 套件与测试的位置

| 套件 | 内容 | 前提 |
|---|---|---|
| `kernel` | 内核各包中 GeoCode 的测试:GeoCode 自己的测试文件整份运行,上游测试文件中只运行名称含 `GeoCode:` 的用例 | 无 |
| `ui`、`web`、`electron` | 桌面端这三个包 `geocode/` 目录下的测试 | 无 |
| `geoengine` | GeoEngine 的单元测试;`geoengine/<能力域>` 只运行 `engine`(引擎本身)、`python`、`qgis`、`gee`、`osm`、`preview`、`geodata`、`basemap` 或 `browser` 目录下的测试 | `PATH` 中的 `python3`(Windows 上是 `python`),没有时相关的用例跳过,在 GitHub 上则失败 |
| `qgis` | 在本机的每一套 QGIS 上运行 | macOS 上的 QGIS;Windows 上另需以 `GEOENGINE_QGIS_APPS` 指明安装目录(第 4 节) |
| `gee` | 在真实的 Earth Engine 上运行 | `GEOENGINE_GEE_PROJECT=<项目 ID>`、已登录 Earth Engine、装好的内置环境 |
| `osm` | 在装好的内置环境上运行 OSM 下载,服务是本机的假服务 | 装好的内置环境 |
| `preview` | 在装好的内置环境上运行预览的读取端,读取测试自己生成的数据 | 装好的内置环境 |
| `geodata` | 在装好的内置环境上运行 `readgeodata` 的读取,读取测试自己生成的数据;并像 GeoAgent 的 shell 那样运行 GDAL 的命令,核对写出的坐标系 | 装好的内置环境 |
| `scripts` | `scripts/` 下各脚本自己的测试,以及 GeoCode 改过的上游 lint 规则的测试 | 无(写入检测的测试只在 macOS 上运行) |

GeoEngine 的单元测试会同时运行,所以各用例使用自己的假服务、引擎与临时目录,互不共用。

测试要放在运行器能找到的位置:

- `kernel/`:放在各包的 `test/` 目录中,文件名以 `geocode-` 开头,或者放在 `test/geocode/` 下。内核的测试配置与夹具只识别各包的 `test/` 目录,所以 GeoCode 的测试不放在 `geocode/` 源码目录中。在上游的测试文件中新加的用例,名称以 `GeoCode: ` 开头,运行器依据这个前缀只运行它们。
- `desktop/`:放在 `desktop/packages/` 下的 `ui/src/geocode/`(`.test.ts`、`.test.tsx`)、`web/server/geocode/`(`.test.js`、`.test.mjs`)与 `electron/geocode/`(`.test.mjs`)中。加在上游测试文件中的用例不会运行。
- `geoengine/`:`test/unit/` 存放单元测试,按能力域分目录,引擎本身的测试直接放在 `test/unit/` 下;`test/real/` 存放真实软件的测试,每个能力域一个文件;`test/support/` 存放几个测试文件共用的夹具。单元测试与真实软件的测试不放进同一个文件。
- `scripts/`:测试放在脚本旁边,文件名以 `.test.mjs` 结尾;GeoCode 改过的上游 lint 规则(`desktop/tools/oxlint/`)的测试也放在这里。

在这几个目录中,文件名看起来像测试、却没有任何套件运行它的文件,运行器会报用法错误;但约定目录之外的测试既不会运行,也不会报出。新增能力域或桌面包时,要在 `scripts/test.mjs` 中登记它的测试以及 `changed` 的挑选规则。

## 4. 隔离

每次运行都有一个新建的临时主目录,运行结束后删除。`HOME`、`TMPDIR`(在 Windows 上还有 `USERPROFILE`、`APPDATA` 等)都指向它;会把测试引向用户自己的目录、账号、仓库或上游应用的变量,应用自己也会去掉的运行时开关,以及密钥与令牌,都会被去掉。完整的清单在 `scripts/test.mjs` 中。

真实软件的测试另外会拿到运行器在替换主目录之前确定的几样东西。内置环境由 `GEOENGINE_DATA` 指向 GeoCode 的数据目录,默认是真实主目录下的那一个,测试不会往其中安装任何东西;如果环境中的启动文件与 `geocodekit` 不是由当前的代码写入的,GEE 的测试会失败并说明原因,这时启动一次开发版即可,而没有装好的环境时,这些用例跳过。Earth Engine 的凭据会复制一份到临时主目录中,随临时主目录一起删除。QGIS 使用 `/Applications` 下的应用包,或 `GEOENGINE_QGIS_APPS` 列出的安装:macOS 上是应用包,以冒号分隔;Windows 上是安装目录(如 `C:\Program Files\QGIS 3.44.16`),以分号分隔,不设时不运行。

隔离只作用于环境变量。直接写入绝对路径、或不看 `HOME` 而直接向系统询问主目录的程序,隔离拦不住,打包版的检查也是如此:真实的 QGIS 在 macOS 上会按它的默认位置写入自己的配置(`~/Library/Application Support/QGIS`),应用的偏好设置也照样写进用户的 `~/Library/Preferences`(`PATHS.md` 第 5 节)。其他产品的目录由写入检测把关。

## 5. 结果

每个套件(或 `--file` 指定的每个文件)报告一行,状态是下面三种之一:

| 状态 | 含义 |
|---|---|
| `PASS` | 有用例通过,没有失败;另外列出跳过了几个用例及原因 |
| `FAIL` | 有用例失败;或测试工具异常退出、超时;或指定的文件一个用例都没有运行,或留着 `.only`;或一个测试文件都没有找到 |
| `NOT RUN` | 没有运行:缺少前提(没有设置 GEE 项目、没有 QGIS、没有装好的内置环境),或全部用例都被跳过,附带原因 |

退出码:有失败时为 1;没有失败、但有未运行的套件时为 3;参数错误时为 2;其余情况为 0。

## 6. 替身与真实软件

单元测试中用替身代替了什么,哪些只有在真实软件或应用中才能验证:

- QGIS:单元测试使用假的应用包,其中的解释器是一段 shell 脚本,只在 macOS 上运行。Windows 上识别路径、发现安装的逻辑在任何平台上都会测试,使用按 OSGeo4W 布局搭建的假目录树;通过启动脚本运行 QGIS,则只能在 Windows 上验证。
- 内置的 Python 环境:单元测试使用一个很小的假包与替身 pixi-unpack,转而运行 `PATH` 中的 `python3`;它们是 shell 脚本,不在 Windows 上运行。真实的安装要在应用中验证,Windows 上另有手动运行的工作流(第 10 节)。
- GEE:单元测试不联网,earthengine-api 与 Google 的库都换成替身,脚本由 `PATH` 中的 Python 在临时的虚拟环境里真实执行,两个平台都能运行;保存、上传与读回资产的规则也在替身上检验。真实软件的测试只做查询和下载到临时目录,不保存资产(`CONVENTIONS.md` 第 5.2 节)。
- OSM:都不联网,公共服务换成本机回环地址上的一个假服务。下载需要 shapely 与 GDAL,由 `osm` 套件在装好的内置环境上运行。对真实公共服务的检查不做成自动测试(`CONVENTIONS.md` 第 5.2 节)。
- 预览:单元测试中的读取进程是由 Node 运行的一段替身,两个平台都能运行,测的是引擎怎样管理读取进程。读取端本身需要 GDAL、shapely 与 pyproj,由 `preview` 套件在装好的内置环境上运行,使用的是源码中的读取端,而不是装在环境中的那一份;矢量瓦片由测试中按格式规范另写的解码器读回核对。地图在窗口中是否画得正确,不在测试范围之内。
- 读取地理数据:单元测试检验读到的事实怎样写成答复。读取本身需要 GDAL,由 `geodata` 套件在装好的内置环境上运行,同样使用源码中的读取脚本;测试中的引擎没有 QGIS,以此守住读取数据不依赖 QGIS 这一点。

内核的 `packages/core` 有自己的测试脚本,它会在运行器提供的主目录之内再替换一层。上游测试文件中的 GeoCode 用例按名称挑选,其余用例不运行,但文件本身的准备代码照常执行。

## 7. 打包版的检查

单元测试与真实软件的测试覆盖不到的内容,由这两项检查在打包出的应用上确认:内核、壳、界面与 GeoEngine 组装在一起之后能否使用,全新安装能否装好内置环境,退出后是否留下进程,是否写入了其他产品的目录,写下的文件是否都列在 `PATHS.md` 中,以及连接了哪些外部地址。什么改动需要运行它们,见 `CONVENTIONS.md` 第 5.2 节;它们不在 `changed` 的范围之内。

```bash
node scripts/app/smoke.mjs                          # 日常功能
node scripts/app/geo.mjs                            # 地理工具,使用 /Applications 下的 QGIS
node scripts/app/geo.mjs --qgis <QGIS.app> --gee <项目 ID>   # 另外检查 GEE,使用这台电脑登录的账号及其额度
```

每项检查的内容、用法与退出码,写在两个脚本的开头。它们默认检查 `bun run package -- --dir` 打出的应用(`DEVELOPMENT.md` 第 6 节),`--app` 可以指定其他应用。两项要先后运行:同时启动的两个应用会选中同一个端口,其中一个启动失败。每次都在系统的临时目录中新建一个沙箱,模型是检查自己启动的一个本机假接口,不使用真实的模型。新沙箱第一次启动时要安装内置环境,需要几分钟。`--keep` 保留沙箱以便查看,检查失败时总会保留;保留的沙箱中有装好的内置环境,占用 1 GB 以上,查看后要自行删除。

检查会对照 `PATHS.md` 核对沙箱中新出现的文件。核对出来的,就是应用写入了、文档却没有记录的地方:要么在文档中补上,要么是应用不该写入。对外的连接由检查启动的本机代理记录,只能看到经过代理的请求;窗口通过 Chromium 联网,遵循系统的代理设置,这里看不到。

### 改动前后的对照

屏蔽一项功能、替换一批名称或图标时,要在改动前后的打包版上各看一次。两边各用一个全新的沙箱,按同样的顺序操作:如果在同一个沙箱中先后查看,前一轮留下的界面状态和启动快慢都会造成虚假的差异。`dist` 中只有一份包,所以对照组要单独保留:在改动之前先打包,或者用 `git stash push -u` 收起改动后打包,把 `.app` 复制出来,再 `git stash pop`。沙箱中要预先放好能触发这项功能的数据,对照组才会真正走到那条路径。会真实对外发送请求的操作,只对改动后的版本进行。

## 8. 写入检测

安装依赖、启动应用这类可能写入磁盘的操作,在前后各运行一次写入检测:

```bash
./scripts/foreign-writes.sh before
# 安装、构建、启动应用并操作
./scripts/foreign-writes.sh after
```

它检查 OpenCode、OpenChamber 的目录,Claude 的技能、`CLAUDE.md` 与凭据,以及通用的 `~/.agents` 目录是否被写入。无论在沙箱中还是在真实的主目录下启动,结果都应当是干净的。它只在 macOS 上运行。

退出码:0 表示干净;1 表示发现了写入;3 表示需要人来确认,即变动全部发生在 OpenChamber 与 OpenCode 自己的目录中,而本机的 OpenChamber 在这段时间里运行过,多半是它自己写入的,关掉它重新运行一次才能下结论;参数错误时为 2。`FOREIGN_WRITES_EXTRA_ROOTS` 可以追加需要一起监视的目录(以空格分隔)。

## 9. 编写测试

### 证明测试能够失败

新写的测试要先证明它能够失败(`CONVENTIONS.md` 第 5.1 节)。做法是把源文件与测试复制到临时目录,在副本上撤掉被保护的那一处改动(例如用 `perl -0pi -e`),运行副本的测试,确认它失败;在此之前,先对未修改的副本运行一次作为对照。不要直接在仓库中的文件上这样修改。`kernel/` 与 `desktop/` 带着依赖,在 macOS 上可以用 APFS 克隆整个目录(`cp -cR`,几秒钟即可完成)。修改之后核对文件的校验和确实发生了变化,因为 `perl` 的转义写错时,替换会静默地落空。

撤掉一道保护之后测试仍然通过时,先确认改动确实生效(看 `git diff --stat` 与文件内容)、夹具也确实走到了那条路径,再查找有没有另一处重复的保护。测试「只使用某个东西」的边界时,要把那个东西拿掉再运行一次,因为上游在失败的路径上常常有兜底的默认值。

### 等待与时间

产品代码中没有为测试缩短等待的开关,所以测试中需要等待时,要等待代码给出的 promise 或事件,或者使用测试框架的假时钟;验证与时间本身相关的行为(如 GeoEngine 的暂停与重试)时,则真实地等待。只有 OSM 的时限长达几分钟,作为参数传入(`geoengine/src/osm/index.ts` 的 `TIMING`)。`desktop/` 中 GeoCode 的测试不做真实的等待,由 `own-anti-slop.mjs` 检查。

测试中同步写入的「迟到」输出其实并不迟,要先 `await` 一轮 `setImmediate` 再写入;两条管道之间没有先后顺序,`geoengine/` 的测试中跨管道的顺序依靠 `sleep` 拉开。等待某个状态出现时,要从发出请求之前记下的位置往后查找,而不是只看最后一个状态,因为 CI 的机器速度快,状态可能在请求得到答复之前就已经走完了。

超时与时钟也容易出错。`node --test` 没有默认的超时,要加上 `--test-timeout`,而假对象要像真实对象一样作出回应,否则测试走的其实是超时的那条路径。`Bun.serve` 的 `idleTimeout` 默认为 10 秒,模拟长时间没有输出的应答时,要把它设为 0。在 Effect 的测试中,`yieldNow` 不会等待真实的 I/O,`it.effect` 使用测试时钟,其中的 `sleep` 不会醒来,等待真实的进展要用 `it.live`,再按条件轮询。

清理按登记的相反顺序进行,先结束进程,再删除目录,因为 Windows 删除不了还有进程在使用的目录。

### 平台分支

按平台走不同逻辑的代码把平台作为参数传入(`CONVENTIONS.md` 第 3.1 节),例如 `geoengine/src/runtime.ts` 的 `overlay`,这样在 macOS 上运行的测试也能走到 Windows 的那条分支。处理 Windows 路径的代码使用 `path.win32`(例如 `geoengine/src/qgis/windows.ts`),而不是随本机平台变化的 `path`;需要目录树时,按 Windows 的布局搭建假的目录树(第 6 节中的 QGIS)。在 macOS 上无法测试的行为,不在测试中假装测过(`CONVENTIONS.md` 第 5.2 节)。

### 不确定是否会写入真实目录的命令

不确定一条命令是否会写入真实的数据目录时,先把 `HOME`、`XDG_*`、`TMPDIR` 指向临时目录再运行,在 Windows 上还要包括 `USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`TMP` 与 `TEMP`(参照 `scripts/test.mjs` 的 `sandboxed`)。写入检测只能事后发现问题,无法事先防止。

## 10. GitHub 上的检查

每个 PR(草稿除外)以及每次推送到 `main`,GitHub 都会在 macOS 与 Windows 上各运行一遍 `.github/workflows/ci.yml`,这两个平台都是 GeoCode 发布的平台。每个平台有两个同时进行的任务:

- `check`:安装三个目录的依赖,运行类型检查、lint、`own-anti-slop.mjs`,以及 `kernel`、`ui`、`web`、`electron`、`scripts` 五个套件。
- `geoengine`:只安装 `geoengine/` 的依赖,运行它的单元测试。这些测试会真实地等待时间(第 9 节),所以单独成为一个任务,其余的检查不必排在它后面。

只改了文档的推送不会触发检查,因为这样的改动 `changed` 也不会挑选任何套件(第 2 节),`docs/PATHS.md` 除外。PR 则不论改了什么都会运行检查。

真实软件的套件、打包版的检查与写入检测不在其中,因为运行器上没有 QGIS、Earth Engine 的账号和装好的内置环境。这些检查按 `CONVENTIONS.md` 第 5.2 节,由维护者在本机补充运行,Windows 上的真实软件则用下面的 `windows-real.yml`。

四个任务都通过,PR 才能合并。套件没有运行(退出码 3)也算失败,因为这些套件在运行器上本应全部运行。检查通过也不等于在 Windows 上验证过:GeoEngine 中以 shell 脚本模拟外部程序的测试在 Windows 上会跳过(第 6 节),内置环境的安装、真实的 QGIS 与打包版的检查也不在其中,涉及它们的改动要另外在 Windows 上运行。

在 GitHub 的 Actions 页面手动运行时,可以只选一个平台,只运行指定的测试,写法与 `scripts/test.mjs` 的参数相同,这时不做类型检查与 lint。在 macOS 上无法测试的改动,可以这样在 Windows 上反复运行一个测试文件:

```bash
gh workflow run ci.yml -f platform=Windows -f tests='--file <测试文件>'
```

改了 QGIS 的接入或内置环境,以及发布之前,在要检查的分支上手动运行 `.github/workflows/windows-real.yml`,它在 Windows 上装好真实的软件,再运行真实软件的套件:

```bash
gh workflow run windows-real.yml --ref <分支>
```

两个任务同时进行:`qgis` 安装 QGIS 长期版的官方安装包,运行 `qgis` 套件;`python` 把内置环境装进带空格的中文路径,运行 `osm`、`preview` 与 `geodata`。它不是 PR 合并的条件,也代替不了实机:不包括 Earth Engine、OSGeo4W 的 QGIS 与应用本身,运行器又是英文的 Windows,代码页是 1252。
