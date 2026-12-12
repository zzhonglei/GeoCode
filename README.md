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
| [`docs/DESKTOP.md`](docs/DESKTOP.md) | 桌面应用由什么组成:私有内核、本机访问控制、名字与标志、许可证 |
| [`docs/KERNEL.md`](docs/KERNEL.md) | agent 内核:GeoAgent 与 Plan、提示词、权限,长对话的摘要与撤回时的文件 |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md) | 环境变量:从哪里取得、交给谁、哪些不认 |
| [`docs/PATHS.md`](docs/PATHS.md) | GeoCode 在用户电脑上与项目里产生与读取的文件,以及怎样删除 |
| [`docs/geoengine/GEOENGINE.md`](docs/geoengine/GEOENGINE.md) | 地理引擎 GeoEngine:各能力域共用的框架 |
| [`docs/geoengine/PYTHON.md`](docs/geoengine/PYTHON.md) | 内置的 Python 环境:组成、构建与分发,在用户电脑上的准备,GeoAgent 怎样使用 |
| [`docs/geoengine/GEOCODEKIT.md`](docs/geoengine/GEOCODEKIT.md) | GeoCode 的 Python 包 `geocodekit`:结构、函数的约定、运行的场合与安装 |
| [`docs/geoengine/QGIS.md`](docs/geoengine/QGIS.md) | QGIS 能力域:查阅与执行算法 |
| [`docs/geoengine/GEE.md`](docs/geoengine/GEE.md) | Google Earth Engine 能力域:运行 GEE 脚本,在任务里保存与沿用结果 |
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
