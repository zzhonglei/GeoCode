# 参与开发

本文介绍怎样给 GeoCode 提交 issue 与 PR:哪些改动要先讨论,动手之前读什么,要做哪些检查,PR 怎样写,以及怎样审查与合并。开发的要求本身不在这里,而在 `docs/development/` 的三份文档中:`CONVENTIONS.md` 说明共同遵循的目标、底线与各类工作的要求,`DEVELOPMENT.md` 说明各部分的技术约束以及怎样安装、构建与运行,`TESTING.md` 说明怎样测试。

GeoCode 的主线 `main` 由维护者维护,其他人的改动通过 PR 合入。issue 与 PR 的描述和讨论使用中文或英文都可以;代码、注释与提交信息使用英文。

## 1. 先开 issue 还是直接提 PR

修复 bug 可以直接提 PR,在描述中说明问题是什么、怎样复现;已有对应 issue 的,写上 `Fixes #<编号>`。只修改文档措辞、只补充测试的改动,也可以直接提 PR。

下面这些改动要先开 issue,等维护者同意之后再动手,否则写好的 PR 可能无法合并:

- 新功能,或者改变已有的行为,比如新的按钮、设置或命令,修改默认值,改动界面上的文字与交互。
- 交给模型的文字,如工具的说明与答复、提示词、技能,它们须经维护者逐段定稿(`CONVENTIONS.md` 第 4 章)。
- 改变 OpenCode 或 OpenChamber 原有的行为,包括重新打开 GeoCode 有意关闭的功能(`CONVENTIONS.md` 第 3.2 节)。
- 新的能力域、新的依赖,或者往内置的 Python 环境中添加包:每添加一个包,每位用户的环境都要重新安装一次。
- 新的文档或章节(`CONVENTIONS.md` 第 6.2 节)。

拿不准属于哪一种时,开一个 issue 问一下即可,一段话就够了。

## 2. 动手之前

开发环境按 `DEVELOPMENT.md` 第 2 至 5 节准备。应用在沙箱中启动,这样开发留下的会话与设置就不会混入自己平时使用的那一份。

写代码之前,先通读 `CONVENTIONS.md`,其中第 2 章的底线是任何改动都不能违反的;要改的那一部分有哪些技术约束,见 `DEVELOPMENT.md` 第 1 节。`kernel/` 与 `desktop/` 是 OpenCode 与 OpenChamber 的源码,GeoCode 会持续合并它们的新版本,所以修改那里的文件要照 `CONVENTIONS.md` 第 3.2 节进行。合并上游时怎样照顾这些改动,由维护者负责:拿不准怎样修改上游的文件时,在 PR 中说明,维护者会进行调整。代码会在 macOS 与 Windows 上运行,容易出错的地方见 `DEVELOPMENT.md` 第 8 节。

## 3. 检查与测试

提交 PR 之前,按改动的类型完成 `CONVENTIONS.md` 第 5.2 节要求的检查,命令见 `DEVELOPMENT.md` 第 7 节与 `TESTING.md` 第 2 节。测试只通过 `node scripts/test.mjs` 运行。它的 `changed` 只看尚未提交的改动,所以要在提交之前运行;已经提交的改动,则指定改到的套件来运行。`own-anti-slop.mjs` 需要本地有 `chamber-upstream` 分支,fork 来的仓库怎样取得这个分支,同样见 `DEVELOPMENT.md` 第 7 节。

有些检查需要普通开发环境所没有的条件,比如连接真实 QGIS 与 Earth Engine 的测试,以及打包版的检查。没有条件运行的,在 PR 中写明没有运行,由维护者在合并之前补充运行。

PR 提交之后,GitHub 会在 macOS 与 Windows 上各运行一遍检查(`TESTING.md` 第 10 节),四项都通过才能合并;第一次提交 PR 的人,检查要等维护者批准之后才开始运行。

## 4. 提交 PR

PR 的标题会进入 `main` 的历史:用 squash 合并时,它是那次提交的标题;用 merge commit 合并时,它是合并提交的标题(第 5 节)。所以标题要按提交信息的格式书写(`CONVENTIONS.md` 第 7 章):

```
type(scope): summary
```

`summary` 写用户能感受到的变化,而不是改了哪个函数,例如 `fix(desktop): show the agent's name, not its id, under each answer`。

一个 PR 只做一件事,途中看到的其他问题,另开 issue 或 PR。描述按模板填写,说明改了什么、为什么、怎样验证的,写 diff 本身说不清的事,不必逐个文件列出改动;检查的结果写实际运行得到的,没有运行的写明没有运行。改动了界面的,附上改动前后的截图。在 fork 上提交 PR 时,勾选「Allow edits by maintainers」,这样小问题维护者可以直接在 PR 上修改。

## 5. 审查与合并

维护者会逐个审查 PR,判断改动是否符合规范;提交者要能说明每一处为什么这样修改。PR 打开后,Codex 会自动审查一遍,有意见时留在改动的行上。每条意见都要回应,或者改掉,或者说明为什么不改,最终由维护者决定。小而专一的 PR 审查得最快。

合并的方式取决于分支上的提交:

- 只有一个或少数几个提交,或者提交中有「fix typo」「address review」这类过程记录的,用 squash 合并,整个 PR 在 `main` 上成为一个提交。
- 多个提交各自是完整的一步、提交信息符合格式、并且都能单独通过检查的,用 merge commit 合并,每个提交原样进入 `main`,另外加上一个以 PR 标题为标题的合并提交。希望提交这样保留下来的,在合并之前把过程记录并入它们所属的提交。

## 6. 许可

提交的贡献按项目的 MIT 许可证发布,不需要另外签署协议。

## 7. 不写代码也能帮忙

不写代码也可以帮忙。用 issue 的模板报告 bug、提出建议,使用上的问题发到 [Discussions 的 Q&A](https://github.com/zzhonglei/GeoCode/discussions/categories/q-a);在 Windows 上试用并报告问题,因为 GeoCode 的开发多在 macOS 上进行,来自 Windows 的使用报告格外有用;也可以回答别人的提问,或者改进文档中说得不清楚的地方。
