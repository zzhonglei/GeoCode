# 参与开发

怎样给 GeoCode 提 issue 与 PR:什么要先讨论、动手之前读什么、要跑的检查、PR 怎样写、怎样审查与合并。规则本身不在这里,在 `docs/development/` 的三份文档里:`CONVENTIONS.md` 是必须守的规则,`DEVELOPMENT.md` 讲怎样安装、构建与运行,`TESTING.md` 讲怎样测试。

GeoCode 的主线 `main` 由维护者维护,其他人的改动经 PR 合入。issue、PR 的描述与讨论用中文或英文都可以;代码、注释与提交信息用英文。

## 1. 先开 issue 还是直接提 PR

修 bug 可以直接提 PR,描述里说明问题是什么、怎样复现;已有 issue 的写上 `Fixes #<编号>`。只改文档措辞、只补测试的,也可以直接提。

下面这些先开 issue,等维护者同意之后再动手,否则写好的 PR 可能不被合并:

- 新功能,或改变已有的行为:新的按钮、设置、命令,改默认值,改界面上的文字与交互。
- 交给模型的文字,如工具的说明与答复、提示词、技能:它们经维护者逐段定稿(`CONVENTIONS.md` 第 4 章)。
- 改变 OpenCode 或 OpenChamber 原有的行为,包括打开 GeoCode 有意关闭的功能(`CONVENTIONS.md` 第 3.2 节)。
- 新的能力域,新的依赖,往内置的 Python 环境里加包:加一个包,每个用户的环境都要重装一次。
- 新的文档或章节(`CONVENTIONS.md` 第 6.2 节)。

拿不准属于哪一种,开一个 issue 问,一段话的事。

## 2. 动手之前

开发环境照 `DEVELOPMENT.md` 第 2 至 5 节准备。应用在沙箱里启动,开发留下的会话与设置不会混进自己平时用的那一份。

写代码之前通读 `CONVENTIONS.md`。第 2 章的底线任何改动都不能破;第 3 章说明代码放在哪里、各部分怎样写。`kernel/` 与 `desktop/` 是 OpenCode 与 OpenChamber 的源码,GeoCode 持续合并它们的新版本,改那里的文件照第 3.2 节。合并上游时怎样照顾这些改动由维护者负责:拿不准怎样改上游的文件时,在 PR 里说明,维护者会调整。代码在 macOS 与 Windows 上都会运行,常见的坑在 `DEVELOPMENT.md` 第 8 节。

## 3. 检查与测试

提 PR 之前,按改动的类型做 `CONVENTIONS.md` 第 5.2 节的必做检查,命令在 `DEVELOPMENT.md` 第 7 节与 `TESTING.md` 第 2 节。测试只经 `node scripts/test.mjs` 运行。它的 `changed` 只看还没提交的改动,所以在提交之前跑;已经提交的,指名改到的套件。`own-anti-slop.mjs` 要本地有 `chamber-upstream` 分支,fork 来的仓库怎样取得也在 `DEVELOPMENT.md` 第 7 节。

有些检查要用到普通开发环境没有的东西:接真实 QGIS 与 Earth Engine 的测试、打包版的检查。没有条件跑的,在 PR 里写明没有跑,由维护者在合并前补跑。

PR 提交后,GitHub 在 macOS 与 Windows 上各跑一遍检查(`TESTING.md` 第 10 节),四项都通过才能合并;第一次提 PR 的人,检查要等维护者批准才开始运行。

## 4. 提交 PR

PR 的标题会进入 `main` 的历史:squash 合并时它是那次提交的标题,用 merge commit 合并时是合并提交的标题(第 5 节)。所以标题照提交信息的格式写(`CONVENTIONS.md` 第 7 章):

```
type(scope): summary
```

`summary` 写用户能感受到的变化,而不是改了哪个函数,例如 `fix(desktop): show the agent's name, not its id, under each answer`。

一个 PR 只做一件事,顺手看到的别的问题另开 issue 或 PR。描述照模板填:改了什么、为什么、怎样验证的,写 diff 本身说不出的事,不必逐个文件列改动;检查的结果写实际跑出来的,没有跑的写明没有跑。改了界面的附上改动前后的截图。在 fork 上提 PR 时勾选「Allow edits by maintainers」,小问题维护者可以直接在 PR 上改。

## 5. 审查与合并

维护者逐个审查,看改动合不合规范;提交的人要能说明每一处为什么这样改。PR 打开后 Codex 会自动审查一遍,有意见时留在改动的行上;每条意见都回应,改掉,或说明为什么不改,由维护者决定。小而专一的 PR 审查得最快。

合并的方式按分支上的提交定:

- 只有一个或少数几个提交,或提交里有「fix typo」「address review」这类过程记录的,用 squash:整个 PR 在 `main` 上成为一个提交。
- 多个提交各自是完整的一步、信息照格式写、都能单独通过检查的,用 merge commit:每个提交原样进入 `main`,另加一个以 PR 标题为标题的合并提交。想让提交这样保留下来,合并前把过程记录并进它们所属的提交。

## 6. 许可

提交的贡献按项目的 MIT 许可证发布,不需要另签协议。

## 7. 不写代码也能帮忙

- 报 bug、提建议,用 issue 的模板;使用上的提问发到 [Discussions 的 Q&A](https://github.com/zzhonglei/GeoCode/discussions/categories/q-a)。
- 在 Windows 上试用并报告问题:GeoCode 的开发多在 macOS 上进行,Windows 上的使用报告格外有用。
- 回答别人的提问,改进文档里说得不清楚的地方。
