# GeoCode

GeoCode 是面向地理数据处理任务的桌面端智能体应用。用自然语言描述地理任务,内置的 GeoAgent 会调用 QGIS、GDAL、Google Earth Engine 与 OpenStreetMap 等工具或者 Python 代码,完成各种 GIS 与遥感数据的处理分析。

## 构成

GeoCode 建在两个开源项目之上:

- [OpenCode](https://github.com/anomalyco/opencode):Agent 引擎,位于 `kernel/`;
- [OpenChamber](https://github.com/openchamber/openchamber):桌面应用,位于 `desktop/`。

地理能力由 GeoCode 自己的地理引擎 GeoEngine 提供,位于 `geoengine/`(见 [`docs/geoengine/GEOENGINE.md`](docs/geoengine/GEOENGINE.md))。

## 文档

设计说明:

| 文档 | 内容 |
|---|---|
| [`docs/DESIGN.md`](docs/DESIGN.md) | 设计总纲:定位、整体架构与设计原则,各部分的入口 |
| [`docs/DESKTOP.md`](docs/DESKTOP.md) | 桌面应用:本机访问控制、私有的内核、与上游共存的方式、项目配置的信任检查,以及界面与交给 agent 的记忆、组件和页面 |
| [`docs/KERNEL.md`](docs/KERNEL.md) | 内核:地理能力怎样挂进内核、地理执行交给 GeoEngine、内核只听应用,agent 的阵容与内置浏览器 |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md) | 环境变量:谁的变量交给谁,位置与代理 |
| [`docs/PATHS.md`](docs/PATHS.md) | GeoCode 在用户电脑上与项目里产生与读取的文件,以及怎样删除 |
| [`docs/geoengine/GEOENGINE.md`](docs/geoengine/GEOENGINE.md) | 地理引擎 GeoEngine:独立的进程与承载能力的框架,任务的运行,地理工具与它的分工,地理数据的读取、预览与底图 |
| [`docs/geoengine/PYTHON.md`](docs/geoengine/PYTHON.md) | 内置的 Python 环境:分发与安装、两层、更新、与用户环境的隔离,GeoAgent 怎样使用 |
| [`docs/geoengine/GEOCODEKIT.md`](docs/geoengine/GEOCODEKIT.md) | GeoCode 的 Python 包 `geocodekit`:子包的结构、公开的接口、函数的约定与分发 |
| [`docs/geoengine/QGIS.md`](docs/geoengine/QGIS.md) | QGIS 能力域:查阅与执行算法 |
| [`docs/geoengine/GEE.md`](docs/geoengine/GEE.md) | Google Earth Engine 能力域:运行 GEE 脚本,先便宜地观察、再全量计算,按项目保存与沿用结果 |
| [`docs/geoengine/OSM.md`](docs/geoengine/OSM.md) | OpenStreetMap 能力域:按名字检索、查看区域里的标签与数量、下载干净的矢量数据 |

开发文档:

| 文档 | 内容 |
|---|---|
| [`docs/development/CONVENTIONS.md`](docs/development/CONVENTIONS.md) | 开发规范:共同遵循的目标、原则与底线,以及自有代码、上游的代码、交给模型的文字、测试与验证、文档与提交的要求 |
| [`docs/development/DEVELOPMENT.md`](docs/development/DEVELOPMENT.md) | 各部分的技术约束与写法,怎样安装、构建、运行、打包与发布、检查,以及两个平台上容易出错的地方 |
| [`docs/development/TESTING.md`](docs/development/TESTING.md) | 测试放在哪里、怎样运行与解读结果,打包版的检查与写入检测,编写测试,GitHub 上的检查 |

参与开发的流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 许可

GeoCode 以 MIT 许可证发布,见 [`LICENSE`](LICENSE)。`kernel/` 与 `desktop/` 下的代码基于 OpenCode 与 OpenChamber,保留它们各自的版权声明与许可证,见 [`kernel/LICENSE`](kernel/LICENSE) 与 [`desktop/LICENSE`](desktop/LICENSE)。
