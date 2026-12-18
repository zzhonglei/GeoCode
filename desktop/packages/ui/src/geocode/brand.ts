import type { I18nKey } from '@/lib/i18n/messages/en';
import type { Locale } from '@/lib/i18n/runtime';
import type { I18nDictionary } from '@/lib/i18n/store';

import { geoStatusMessages } from './geoStatusText';

type Messages = Partial<Record<I18nKey, string>>;

// Also in electron/package.json's build.extraMetadata.homepage, electron/main.mjs's GITHUB_BUG_REPORT_URL, the AGENT of
// geoengine/src/osm/index.ts and of geoengine/src/basemap/index.ts, and the kernel's core/src/tool/plugin/webfetch.ts
// user agent.
export const GEOCODE_REPOSITORY_URL = 'https://github.com/zzhonglei/GeoCode';
export const GEOCODE_ISSUES_URL = 'https://github.com/zzhonglei/GeoCode/issues/new';

// Links into the sites of OpenCode and OpenChamber are not offered.
export const withoutUpstreamSite = (url: string): string | undefined =>
  /^https:\/\/(?:[\w-]+\.)*(?:opencode\.ai|openchamber\.dev)(?:\/|$)/.test(url) ? undefined : url;

// Renames the label of each status line, leaving the values, which hold paths and error text, and the kernel's own
// lines, which the report indents, as they are.
export const toGeoCodeReport = (lines: readonly string[]): string[] =>
  lines.map((line) => /^\s/.test(line) ? line : line.replace(/^[^:]*/, (label) =>
    label.replace(/OpenChamber/g, 'GeoCode').replace(/^(- )?OpenCode/, '$1Kernel').replace(/OpenCode/g, 'kernel')));

// The diagnostic timeline as a status report says it: GeoCode's own version where the timeline gives the shell's, then
// the labels renamed the same way.
export const toGeoCodeDiagnosticLog = (text: string, version: string | null | undefined): string =>
  toGeoCodeReport(text.split('\n').map((line) => line
    .replace(/^OpenChamber: (.*) \((desktop|web)\)$/,
      (_, shell: string, runtime: string) => `GeoCode version: ${version ?? '(unknown)'} (shell ${shell}, ${runtime})`)
    // The load line's value is the export's own wording, not a path or an error; so are the two below.
    .replace(/^(OpenCode load: )(.*)$/, (_, label: string, value: string) => label + value.replace(/OpenCode/g, 'the kernel'))
    .replace(/^(Current health: .*)OpenCode running=/, '$1kernel running=')
    .replace(/^(- Server journal: bounded history of )OpenCode /, '$1kernel ')
    // An event's source, in brackets after its time; the rest of the line can hold an error's text.
    .replace(/^(\S+ \[)OpenCode\b/, '$1Kernel'))).join('\n');

// OpenCode's own services keep their names.
const UPSTREAM = /(\b[Aa]n )?(?:OpenChamber|OpenCode(?! (?:Zen|Go|Console|Web Search)\b))/g;

export const toGeoCodeText = (text: string): string =>
  text.replace(UPSTREAM, (_, article?: string) => `${article ? article.replace('n ', ' ') : ''}GeoCode`);

// Where upstream means the kernel as a part, describes a server and a client that are one app here, offers what the app does not have,
// or speaks of building features; and what it left untranslated.
const MESSAGES = {
  en: {
    'sessions.sidebar.session.status.waitingOnExtension': 'Waiting on a timer, a pull request or a check', // the app has no extensions
    'settings.voice.page.voiceList.remoteDisabled': 'GeoCode only uses speech servers on this computer.', // the variable upstream names is one the app drops
    'tray.instance.local': 'GeoCode', // one host, so the product name
    'settings.view.nav.group.opencode': 'Kernel',
    'settings.page.skillsCatalog.title': 'Skill Store', // GeoCode's store in the catalog's place
    'commandPalette.item.restartOpenCode': 'Restart kernel',
    'settings.openchamber.keyboardShortcuts.action.restart_opencode.label': 'Restart kernel',
    'settings.providers.page.custom.tls.description': 'Only for a gateway that requires mutual TLS. The certificate is presented on every model request.', // the version is the kernel's, which the app bundles
    'connection.unavailable.opencode.title': "The kernel isn't answering",
    'connection.unavailable.opencode.description': 'GeoCode is running, but its kernel stopped responding. Restarting the kernel usually brings it back.',
    'connection.unavailable.restartOpenCode': 'Restart kernel',
    'settings.mcp.page.advanced.poolHint': "Sharing needs the server to support protocol 2026-07-28. On Default, GeoCode doesn't share it.", // upstream's default is its npm server's, not the kernel's
    'settings.mcp.page.advanced.cwdHint': 'Relative paths resolve from the workspace. When empty, the server runs in the workspace, and each workspace runs its own copy even when shared.',
    'settings.openchamber.visual.field.keepModelOnAgentSwitchInfo': 'Switching between Plan, GeoAgent and other primary agents leaves the model and thinking level as they are. An agent with its own model set in its configuration still switches to that model, and subagents keep their own models.',
    'chat.toast.opencodeRestartInterrupted.description': 'The kernel restarted while a response was still running. Send a message to continue.',
    'chat.toast.opencodeRestartInterrupted.autoResumeDescription': 'The kernel restarted while a response was still running. The chat will resume automatically; send a message if it does not.',
    'directoryExplorerDialog.opencode.title': 'Recent repositories',
    'directoryExplorerDialog.opencode.caption': 'Repositories GeoCode has worked in',
    'chat.emptyState.opencodeUnreachable': 'The kernel is not reachable',
    'aboutDialog.openCodeVersionLabel': 'Kernel version {version}',
    'aboutDialog.diagnosticsDescription': 'Includes GeoCode state, kernel health, directories, and projects.',
    'sessions.sidebar.session.action.upstreamErrorWithRef': 'The kernel answered {status} {name} (ref {ref}). Search the kernel log for this ref.',
    'sessions.sidebar.session.action.upstreamError': 'The kernel answered {status}: {message}',
    'settings.openchamber.opencodeCli.restart.restartFailed': 'Couldn\'t restart the kernel.',
    'settings.mcp.page.deleteDialog.descriptionSuffix': 'The kernel will need to reload.',
    'settings.integrations.firstParty.info': 'Accounts for the services GeoCode works with. They stay on this computer.',
    'settings.providers.page.auth.apiKeyTooltip': 'Keys are kept on this computer, in the GeoCode data directory.',
    'settings.providers.page.custom.field.apiKey.info': 'Kept on this computer, in the GeoCode data directory. Use {env:VAR_NAME} to read a key from the environment instead.',
    'settings.common.legacyFormat.note': 'This file still uses an older format. The next save rewrites it in the current one.',
    'settings.voice.page.tooltip.localTts': 'On-device synthesis on this computer (Kokoro for English; models for other languages download on first use). No API key needed.',
    'settings.voice.page.tooltip.sttLocal': 'On-device transcription on this computer. Models download automatically; no API key needed.',
    'sessionAuth.error.networkTitle': 'The local service is not responding',
    'sessionAuth.error.networkDescription': 'GeoCode could not verify this window with its local service. Retry, or restart GeoCode.',
    'sourceBoard.empty.noSource': 'This project has no GitHub remote.',
    'settings.environment.user.info': 'Added to the environment of what GeoCode runs: commands and scripts, Git, the terminal and project actions. Values stay on this computer and are never shown again. A project can add its own in Projects.',
    'settings.environment.user.restartNote': 'Takes effect after GeoCode restarts.',
    'settings.projects.environment.info': 'Added to Git, the terminal and project actions in this project and its worktrees, on top of the variables in General. The kernel serves all projects at once, so it doesn\'t get these.',
    'settings.projects.notesTodos.inRepositoryDescription': 'This machine reads and saves them in .geocode/notes-todos.json, so Git can sync them. Turning this on moves your notes and todos into the file; turning it off copies the file\'s entries back to this machine.',
    'settings.openchamber.opencodeCli.actions.restart': 'Restart kernel',
    'settings.openchamber.opencodeCli.actions.restartingOpenCode': 'Restarting kernel…',
    'settings.agents.page.field.colorTooltip': 'Marks the agent in the composer, menus and messages. Saved in the agent\'s config. Without one, a colour from the theme is picked.',
    'gitView.toast.initializeGitNotDetected': 'Git was initialized, but GeoCode does not see a repository here.',
    'settings.projects.actions.info': 'Commands the run button starts.',
    'chat.chatInput.waitingForOpenCode': 'Waiting for the kernel…',
    'chat.chatInput.waitingForOpenCodeHint': 'The message goes out as soon as the kernel starts',
    'settings.openchamber.sessionWork.info': 'A block in the sidebar, under Chats, for the sessions you\'re working in. A session moves there when you send a message in it, and leaves when you mark it done: hover it and use the check, or use the session menu. To list it under its project as well, turn on Also in projects for this block in the sidebar\'s sections. With days set below, a session also leaves after that long without activity.',
    'settings.openchamber.visual.field.openTrackerLinksOnBoardInfo': 'Links to GitHub issues and pull requests open in the Tracker beside the chat when their project is open here. Cmd+click or Ctrl+click opens the link itself.',
    'session.newWorktree.toast.startFolderMissing': 'This worktree has no "{folder}" folder, so the kernel started at the worktree root.',
    'session.newWorktree.toast.startFolderUnverified': 'Couldn\'t check the "{folder}" folder, so the kernel started at the worktree root.',
    'session.newWorktree.toast.startFolderUnknown': 'Couldn\'t tell which folder of the repository this project opens, so the kernel started at the worktree root.',
    'settings.openchamber.defaults.field.fallbackModelInfo': 'When a usage limit stops a session and no other account can take over, the session continues on this model. Works when GeoCode starts the kernel itself.',
    'settings.providers.accounts.switchOnLimitInfo': 'When the active account hits its usage limit, the next account becomes active for every session and the work continues on it. Works when GeoCode starts the kernel itself.',
    'settings.providers.methods.external.description': 'Use a cloud login set up on the machine the kernel runs on.',
    'settings.skills.page.switch.failed': 'Couldn\'t save the change to the kernel\'s config.',
    'settings.skills.page.switch.keptOnByRuleNoFile': 'On because of the rule {rule} in the kernel\'s config.',
    'settings.skills.page.switch.offByRuleNoFile': 'Off because of the rule {rule} in the kernel\'s config.',
    'settings.skills.page.use.info': 'Off adds a rule to the kernel\'s config and leaves the skill\'s files as they are.',
    'settings.skills.page.use.unknown': 'Couldn\'t read the kernel\'s config, so it\'s not known whether this skill is off. Reopen the page to try again.',
    'settings.sourceControl.token.info': 'GeoCode keeps the token on this computer and never shows it again.',
    'chat.autocomplete.scope.openchamber': 'GeoCode', // the badge of its own commands, which upstream writes in lower case
    'chat.autocomplete.scope.opencode': 'GeoCode', // and of the kernel's built-in ones, such as /init
    'projects.opencodeTrust.title': 'Let the kernel run code from this folder?',
    'projects.opencodeTrust.plugins': 'Configuration files', // the kernel runs no plugin of a project, so only an unreadable file is listed here
    'projects.opencodeTrust.description': 'The kernel runs the commands in the configuration of {path} as soon as it opens the folder. Trust them once, and GeoCode asks again only when they change.',
    'openCodeStatusDialog.heapSnapshot.action': 'Save kernel memory snapshot',
    'openCodeStatusDialog.heapSnapshot.writing': "Writing the snapshot. The kernel pauses until it's done.",
    'openCodeStatusDialog.heapSnapshot.failed': "The kernel couldn't write the snapshot.",
    'settings.openchamber.visual.field.sessionTabsPerWorkspace': 'Separate tabs for each project and worktree', // the app has no isolated spaces, also the two below
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceAria': 'Toggle separate tabs for each project and worktree',
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceInfo': 'Each project and worktree keeps its own tabs, and the header shows the tabs of the one you are in. The first time you open a worktree, the sessions you started there open as tabs.',
    'settings.openchamber.desktopNetwork.field.keepAwakeDescription': 'Prevents system sleep while GeoCode runs, so long geo tasks are not paused. The screen can still turn off.',
    'chat.commandAutocomplete.command.featurePlanDescription': 'Start a guided, back-and-forth planning session before the work begins.',
    // The files view offers no download, so these four, in each language, point to its right-click menu instead.
    'filesView.artifact.binary.description': 'GeoCode does not decode this kind of file. Choose "Open in default app" in its right-click menu.',
    'filesView.artifact.binary.descriptionWithType': 'GeoCode does not decode {extension} files. Choose "Open in default app" in its right-click menu.',
    'filesView.artifact.media.unplayable': 'This file cannot be played here. Choose "Open in default app" in its right-click menu.',
    'filesView.artifact.pdf.loadFailed': 'This PDF cannot be shown here. Choose "Open in default app" in its right-click menu.',
    // GeoCode's own folder, config file and themes folder, in each language.
    'settings.skills.location.option.projectOpencode.description': 'Current project .geocode location',
    'settings.mcp.page.env.plainTextWarning': '⚠ Values are stored as plain text in geocode.json',
    'settings.openchamber.visual.field.themeImportInfoTooltip': 'Import custom themes from ~/.local/share/geocode/desktop/themes/',
  },
  'zh-CN': {
    'sessions.sidebar.session.status.waitingOnExtension': '正在等待计时器、拉取请求或检查脚本', // the app has no extensions
    'settings.voice.page.voiceList.remoteDisabled': 'GeoCode 只使用本机上的语音服务器。', // the variable upstream names is one the app drops
    'tray.instance.local': 'GeoCode', // one host, so the product name
    'settings.view.nav.group.opencode': '内核',
    'settings.page.skillsCatalog.title': '技能集市',
    'commandPalette.item.restartOpenCode': '重启内核',
    'settings.openchamber.keyboardShortcuts.action.restart_opencode.label': '重启内核',
    'settings.providers.page.custom.tls.description': '仅用于要求双向 TLS 的网关。每个模型请求都会出示该证书。',
    'connection.unavailable.opencode.title': '内核没有响应',
    'connection.unavailable.opencode.description': 'GeoCode 仍在运行，但内核没有响应。重启内核通常就能恢复。',
    'connection.unavailable.restartOpenCode': '重启内核',
    'settings.mcp.page.advanced.poolHint': '共享需要服务支持 2026-07-28 版协议。选「默认」时 GeoCode 不共享。',
    'settings.mcp.page.advanced.cwdHint': '相对路径从工作区算起。留空时服务在工作区里运行，即使打开共享，每个工作区也各跑一份。',
    'settings.openchamber.visual.field.keepModelOnAgentSwitchInfo': '在 Plan、GeoAgent 和其他主智能体之间切换时，模型和思考等级保持不变。在配置中指定了自己模型的智能体仍会切换到该模型，子智能体也继续使用各自的模型。',
    'chat.toast.opencodeRestartInterrupted.description': '内核在回复仍在生成时重启了。发送一条消息以继续。',
    'chat.toast.opencodeRestartInterrupted.autoResumeDescription': '内核在回复仍在生成时重启了。聊天将自动恢复；如果未恢复，请发送一条消息。',
    'directoryExplorerDialog.opencode.title': '最近的仓库',
    'directoryExplorerDialog.opencode.caption': 'GeoCode 用过的仓库',
    'chat.emptyState.opencodeUnreachable': '无法连接内核',
    'aboutDialog.openCodeVersionLabel': '内核版本 {version}',
    'aboutDialog.diagnosticsDescription': '包含 GeoCode 状态、内核健康信息、目录和项目。',
    'sessions.sidebar.session.action.upstreamErrorWithRef': '内核返回 {status} {name}（ref {ref}）。请在内核日志中搜索此 ref。',
    'sessions.sidebar.session.action.upstreamError': '内核返回 {status}：{message}',
    'settings.openchamber.opencodeCli.restart.restartFailed': '无法重启内核。',
    'settings.mcp.page.deleteDialog.descriptionSuffix': '内核需要重新加载。',
    'settings.integrations.firstParty.info': 'GeoCode 所连接服务的账号，保存在本机。',
    'settings.providers.page.auth.apiKeyTooltip': '密钥保存在本机的 GeoCode 数据中。',
    'settings.providers.page.custom.field.apiKey.info': '保存在本机的 GeoCode 数据中。使用 {env:VAR_NAME} 可从环境变量读取密钥。',
    'settings.common.legacyFormat.note': '该文件仍使用旧格式，下次保存会重写为当前格式。',
    'settings.voice.page.tooltip.localTts': '在本机合成语音（英语使用 Kokoro；其他语言的模型在首次使用时下载）。无需 API 密钥。',
    'settings.voice.page.tooltip.sttLocal': '在本机转写。模型自动下载，无需 API 密钥。',
    'sessionAuth.error.networkTitle': '本地服务没有响应',
    'sessionAuth.error.networkDescription': 'GeoCode 无法向本地服务验证此窗口。请重试，或重启 GeoCode。',
    'sourceBoard.empty.noSource': '这个项目没有 GitHub 远程仓库。',
    'settings.environment.user.info': '会添加到 GeoCode 运行的命令与脚本、Git、终端和项目操作的环境中。值保存在本机，之后不会再显示。项目可以在“项目”中添加自己的变量。',
    'settings.environment.user.restartNote': '重启 GeoCode 后生效。',
    'settings.projects.environment.info': '在“通用”中的变量之外，再添加到此项目及其 worktree 的 Git、终端和项目操作中。内核同时服务所有项目，因此不会收到这些变量。',
    'settings.projects.notesTodos.inRepositoryDescription': '这台机器会从 .geocode/notes-todos.json 读取并保存它们，以便 Git 同步。开启后，你的笔记和待办事项会移入该文件；关闭后，文件中的条目会复制回这台机器。',
    'settings.openchamber.opencodeCli.actions.restart': '重启内核',
    'settings.openchamber.opencodeCli.actions.restartingOpenCode': '正在重启内核…',
    'settings.agents.page.field.colorTooltip': '在输入框、菜单和消息中标识该代理。保存在代理配置中。未设置时会从主题中选取颜色。',
    'gitView.toast.initializeGitNotDetected': 'Git 已初始化，但 GeoCode 在这里看不到仓库。',
    'settings.projects.actions.info': '运行按钮启动的命令。',
    'chat.chatInput.waitingForOpenCode': '正在等待内核…',
    'chat.chatInput.waitingForOpenCodeHint': '内核启动后会立即发送消息',
    'settings.openchamber.sessionWork.info': '侧边栏中位于聊天下方的一个区块，用于放置你正在处理的会话。你在会话中发送消息后，它就会移到这里；标记为完成后才会离开：悬停在会话上点对勾，或使用会话菜单。若想让它同时列在所属项目下，在侧边栏的分区设置里为这个区块打开「也在项目中」。若在下方设了天数，会话闲置满这些天后也会自动离开。',
    'settings.openchamber.visual.field.openTrackerLinksOnBoardInfo': 'GitHub 的 Issue 和拉取请求的链接，在其项目已在此打开时会在聊天旁的“跟踪”中打开。Cmd+点击或 Ctrl+点击会打开链接本身。',
    'session.newWorktree.toast.startFolderMissing': '此 worktree 中没有“{folder}”文件夹，因此内核在 worktree 根目录启动。',
    'session.newWorktree.toast.startFolderUnverified': '无法检查“{folder}”文件夹，因此内核在 worktree 根目录启动。',
    'session.newWorktree.toast.startFolderUnknown': '无法确定此项目打开的是仓库中的哪个文件夹，因此内核在 worktree 根目录启动。',
    'settings.openchamber.defaults.field.fallbackModelInfo': '当用量限制让会话停下、且没有其他账号可以接手时，会话会改用这个模型继续。仅在 GeoCode 自己启动内核时生效。',
    'settings.providers.accounts.switchOnLimitInfo': '当前账号达到用量限制时，下一个账号会对所有会话生效，工作在该账号上继续。仅在 GeoCode 自己启动内核时生效。',
    'settings.providers.methods.external.description': '使用内核所在机器上已设置的云登录。',
    'settings.skills.page.switch.failed': '无法将更改保存到内核配置。',
    'settings.skills.page.switch.keptOnByRuleNoFile': '因内核配置中的规则 {rule} 而开启。',
    'settings.skills.page.switch.offByRuleNoFile': '因内核配置中的规则 {rule} 而关闭。',
    'settings.skills.page.use.info': '关闭会在内核配置中添加一条规则，技能文件保持不变。',
    'settings.skills.page.use.unknown': '无法读取内核配置，因此不知道此技能是否已关闭。重新打开页面即可重试。',
    'settings.sourceControl.token.info': 'GeoCode 将令牌保存在本机，之后不会再显示。',
    'chat.autocomplete.scope.openchamber': 'GeoCode',
    'chat.autocomplete.scope.opencode': 'GeoCode',
    'projects.opencodeTrust.title': '允许内核运行此文件夹中的代码？',
    'projects.opencodeTrust.plugins': '配置文件',
    'projects.opencodeTrust.description': '内核一打开文件夹，就会运行 {path} 配置中的命令。信任一次后，只有当它们变更时 GeoCode 才会再次询问。',
    'openCodeStatusDialog.heapSnapshot.action': '保存内核内存快照',
    'openCodeStatusDialog.heapSnapshot.writing': '正在写入快照。完成前内核会暂停。',
    'openCodeStatusDialog.heapSnapshot.failed': '内核无法写入快照。',
    'settings.openchamber.visual.field.sessionTabsPerWorkspace': '为每个项目和 worktree 使用单独的标签页',
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceAria': '切换每个项目和 worktree 的单独标签页',
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceInfo': '每个项目和 worktree 都保留自己的标签页，顶部显示你当前所在位置的标签页。第一次打开某个 worktree 时，你在那里开始的会话会以标签页打开。',
    'settings.openchamber.desktopNetwork.field.keepAwakeDescription': 'GeoCode 运行时阻止系统睡眠，长时间的地理任务不会因此暂停。屏幕仍可关闭。',
    'chat.commandAutocomplete.command.featurePlanDescription': '在动手之前，开始一次引导式的来回规划会话。',
    'filesView.artifact.binary.description': 'GeoCode 不解码此类文件。请在它的右键菜单里选「用默认应用打开」。',
    'filesView.artifact.binary.descriptionWithType': 'GeoCode 不解码 {extension} 文件。请在它的右键菜单里选「用默认应用打开」。',
    'filesView.artifact.media.unplayable': '此文件无法在此播放。请在它的右键菜单里选「用默认应用打开」。',
    'filesView.artifact.pdf.loadFailed': '此 PDF 无法在这里显示。请在它的右键菜单里选「用默认应用打开」。',
    'settings.skills.location.option.projectOpencode.description': '当前项目 .geocode 位置',
    'settings.mcp.page.env.plainTextWarning': '⚠ 值将以明文存储在 geocode.json 中',
    'settings.openchamber.visual.field.themeImportInfoTooltip': '从 ~/.local/share/geocode/desktop/themes/ 导入自定义主题',
  },
  'zh-TW': {
    'sessions.sidebar.session.status.waitingOnExtension': '正在等待計時器、拉取請求或檢查腳本', // the app has no extensions
    'settings.voice.page.voiceList.remoteDisabled': 'GeoCode 只使用本機上的語音伺服器。', // the variable upstream names is one the app drops
    'tray.instance.local': 'GeoCode', // one host, so the product name
    'settings.view.nav.group.opencode': '核心',
    'settings.page.skillsCatalog.title': '技能市集',
    'commandPalette.item.restartOpenCode': '重新啟動核心',
    'settings.openchamber.keyboardShortcuts.action.restart_opencode.label': '重新啟動核心',
    'settings.providers.page.custom.tls.description': '僅用於要求雙向 TLS 的閘道。每個模型請求都會出示此憑證。',
    'connection.unavailable.opencode.title': '核心沒有回應',
    'connection.unavailable.opencode.description': 'GeoCode 仍在執行，但核心沒有回應。重新啟動核心通常就能恢復。',
    'connection.unavailable.restartOpenCode': '重新啟動核心',
    'settings.mcp.page.advanced.poolHint': '共享需要服務支援 2026-07-28 版協定。選「預設」時 GeoCode 不共享。',
    'settings.mcp.page.advanced.cwdHint': '相對路徑從工作區算起。留空時服務在工作區裡執行，即使開啟共享，每個工作區也各跑一份。',
    'settings.openchamber.visual.field.keepModelOnAgentSwitchInfo': '在 Plan、GeoAgent 與其他主要 Agent 之間切換時，模型與思考等級維持不變。在設定中指定了自身模型的 Agent 仍會切換到該模型，子 Agent 也會繼續使用各自的模型。',
    'chat.toast.opencodeRestartInterrupted.description': '核心在回覆仍在產生時重新啟動。傳送訊息以繼續。',
    'chat.toast.opencodeRestartInterrupted.autoResumeDescription': '核心在回覆仍在產生時重新啟動。聊天將自動恢復；如果未恢復，請傳送一條訊息。',
    'directoryExplorerDialog.opencode.title': '最近的儲存庫',
    'directoryExplorerDialog.opencode.caption': 'GeoCode 用過的儲存庫',
    'chat.emptyState.opencodeUnreachable': '無法連線核心',
    'aboutDialog.openCodeVersionLabel': '核心版本 {version}',
    'aboutDialog.diagnosticsDescription': '包含 GeoCode 狀態、核心健康資訊、目錄和專案。',
    'sessions.sidebar.session.action.upstreamErrorWithRef': '核心回應 {status} {name}（ref {ref}）。請在核心日誌中搜尋此 ref。',
    'sessions.sidebar.session.action.upstreamError': '核心回應 {status}：{message}',
    'settings.openchamber.opencodeCli.restart.restartFailed': '無法重新啟動核心。',
    'settings.mcp.page.deleteDialog.descriptionSuffix': '核心需要重新載入。',
    'settings.integrations.firstParty.info': 'GeoCode 所連接服務的帳號，儲存在本機。',
    'settings.providers.page.auth.apiKeyTooltip': '金鑰儲存在本機的 GeoCode 資料中。',
    'settings.providers.page.custom.field.apiKey.info': '儲存在本機的 GeoCode 資料中。使用 {env:VAR_NAME} 可從環境變數讀取金鑰。',
    'settings.common.legacyFormat.note': '此檔案仍使用舊格式，下次儲存會改寫為目前格式。',
    'settings.voice.page.tooltip.localTts': '在本機合成語音（英文使用 Kokoro；其他語言的模型在首次使用時下載）。不需要 API 金鑰。',
    'settings.voice.page.tooltip.sttLocal': '在本機轉寫。模型會自動下載，無需 API 金鑰。',
    'sessionAuth.error.networkTitle': '本機服務沒有回應',
    'sessionAuth.error.networkDescription': 'GeoCode 無法向本機服務驗證此視窗。請重試，或重新啟動 GeoCode。',
    'sourceBoard.empty.noSource': '這個專案沒有 GitHub 遠端儲存庫。',
    'settings.environment.user.info': '會加入 GeoCode 執行的命令與腳本、Git、終端機和專案動作的環境中。值保存在本機，之後不會再顯示。專案可以在「專案」中加入自己的變數。',
    'settings.environment.user.restartNote': '重新啟動 GeoCode 後生效。',
    'settings.projects.environment.info': '在「一般」中的變數之外，再加入此專案及其 worktree 的 Git、終端機和專案動作中。核心同時服務所有專案，因此不會收到這些變數。',
    'settings.projects.notesTodos.inRepositoryDescription': '這台機器會從 .geocode/notes-todos.json 讀取並儲存它們，讓 Git 可以同步。開啟後，你的筆記和待辦事項會移入該檔案；關閉後，檔案中的項目會複製回這台機器。',
    'settings.openchamber.opencodeCli.actions.restart': '重新啟動核心',
    'settings.openchamber.opencodeCli.actions.restartingOpenCode': '正在重新啟動核心…',
    'settings.agents.page.field.colorTooltip': '在輸入框、選單和訊息中標示此代理。儲存在代理設定中。未設定時會從主題中選取顏色。',
    'gitView.toast.initializeGitNotDetected': 'Git 已初始化，但 GeoCode 在這裡看不到儲存庫。',
    'settings.projects.actions.info': '執行按鈕啟動的命令。',
    'chat.chatInput.waitingForOpenCode': '正在等待核心…',
    'chat.chatInput.waitingForOpenCodeHint': '核心啟動後會立即傳送訊息',
    'settings.openchamber.sessionWork.info': '側邊欄中位於聊天下方的一個區塊，用來放置你正在處理的工作階段。你在工作階段中傳送訊息後，它就會移到這裡；標記為完成後才會離開：將游標移到工作階段上點勾號，或使用工作階段選單。若想讓它同時列在所屬專案下，在側邊欄的分區設定裡為這個區塊開啟「也在專案中」。若在下方設了天數，工作階段閒置滿這些天後也會自動離開。',
    'settings.openchamber.visual.field.openTrackerLinksOnBoardInfo': 'GitHub 的 Issue 與拉取請求的連結，在其專案已在此開啟時會在聊天旁的「追蹤」中開啟。Cmd+點擊或 Ctrl+點擊會開啟連結本身。',
    'session.newWorktree.toast.startFolderMissing': '此 worktree 中沒有「{folder}」資料夾，因此核心在 worktree 根目錄啟動。',
    'session.newWorktree.toast.startFolderUnverified': '無法檢查「{folder}」資料夾，因此核心在 worktree 根目錄啟動。',
    'session.newWorktree.toast.startFolderUnknown': '無法確定此專案開啟的是儲存庫中的哪個資料夾，因此核心在 worktree 根目錄啟動。',
    'settings.openchamber.defaults.field.fallbackModelInfo': '當用量限制讓工作階段停下、且沒有其他帳號可以接手時，工作階段會改用這個模型繼續。僅在 GeoCode 自行啟動核心時生效。',
    'settings.providers.accounts.switchOnLimitInfo': '目前帳號達到用量限制時，下一個帳號會對所有工作階段生效，工作在該帳號上繼續。僅在 GeoCode 自行啟動核心時生效。',
    'settings.providers.methods.external.description': '使用核心所在機器上已設定的雲端登入。',
    'settings.skills.page.switch.failed': '無法將變更儲存到核心設定。',
    'settings.skills.page.switch.keptOnByRuleNoFile': '因核心設定中的規則 {rule} 而開啟。',
    'settings.skills.page.switch.offByRuleNoFile': '因核心設定中的規則 {rule} 而關閉。',
    'settings.skills.page.use.info': '關閉會在核心設定中新增一條規則，技能檔案保持不變。',
    'settings.skills.page.use.unknown': '無法讀取核心設定，因此不知道此技能是否已關閉。重新開啟頁面即可重試。',
    'settings.sourceControl.token.info': 'GeoCode 會將權杖保存在本機，之後不會再顯示。',
    'chat.autocomplete.scope.openchamber': 'GeoCode',
    'chat.autocomplete.scope.opencode': 'GeoCode',
    'projects.opencodeTrust.title': '允許核心執行此資料夾中的程式碼？',
    'projects.opencodeTrust.plugins': '設定檔',
    'projects.opencodeTrust.description': '核心一開啟資料夾，就會執行 {path} 設定中的命令。信任一次後，只有在它們變更時 GeoCode 才會再次詢問。',
    'openCodeStatusDialog.heapSnapshot.action': '儲存核心記憶體快照',
    'openCodeStatusDialog.heapSnapshot.writing': '正在寫入快照。完成前核心會暫停。',
    'openCodeStatusDialog.heapSnapshot.failed': '核心無法寫入快照。',
    'settings.openchamber.visual.field.sessionTabsPerWorkspace': '每個專案和 worktree 使用各自的分頁',
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceAria': '切換每個專案和 worktree 各自的分頁',
    'settings.openchamber.visual.field.sessionTabsPerWorkspaceInfo': '每個專案和 worktree 都保有自己的分頁，頂部會顯示你目前所在位置的分頁。第一次開啟某個 worktree 時，你在那裡開始的工作階段會以分頁開啟。',
    'settings.openchamber.desktopNetwork.field.keepAwakeDescription': 'GeoCode 執行時阻止系統睡眠，長時間的地理任務不會因此暫停。螢幕仍可關閉。',
    'chat.commandAutocomplete.command.featurePlanDescription': '在動手之前，開始一次引導式的來回規劃工作階段。',
    'filesView.artifact.binary.description': 'GeoCode 不解碼此類檔案。請在它的右鍵選單中選「以預設應用程式開啟」。',
    'filesView.artifact.binary.descriptionWithType': 'GeoCode 不解碼 {extension} 檔案。請在它的右鍵選單中選「以預設應用程式開啟」。',
    'filesView.artifact.media.unplayable': '此檔案無法在此播放。請在它的右鍵選單中選「以預設應用程式開啟」。',
    'filesView.artifact.pdf.loadFailed': '此 PDF 無法在這裡顯示。請在它的右鍵選單中選「以預設應用程式開啟」。',
    // Left in English upstream.
    'diffView.actions.reviewAria': '審查變更',
    'diffView.reviewDialog.title': '審查變更',
    'diffView.reviewDialog.description': '為目前的變更開啟獨立的審查工作階段。',
    'diffView.reviewDialog.generateHandoff': '產生交接摘要',
    'diffView.reviewDialog.info': '此流程最好在實作這些變更的工作階段中發起。',
    'diffView.reviewDialog.actions.cancel': '取消',
    'diffView.reviewDialog.actions.start': '開始審查',
    'diffView.reviewDialog.actions.starting': '正在啟動...',
    'diffView.reviewDialog.toast.noSessionDirectory': '工作階段目錄無法使用',
    'diffView.reviewDialog.toast.startFailed': '無法啟動審查流程',
    'sessions.scheduledTasks.editor.agent.label': '代理',
    'settings.skills.location.option.projectOpencode.description': '目前專案 .geocode 位置',
    'settings.mcp.page.env.plainTextWarning': '⚠ 值將以明文儲存在 geocode.json 中',
    'settings.openchamber.visual.field.themeImportInfoTooltip': '從 ~/.local/share/geocode/desktop/themes/ 匯入自訂主題',
  },
} satisfies Partial<Record<Locale, Messages>>;

// The environment page restarts the whole app, since the geo engine reads the variables only as it starts; the
// kernel's own restart keeps its labels.
const RESTART_APP = { en: 'Restart GeoCode', 'zh-CN': '重启 GeoCode', 'zh-TW': '重新啟動 GeoCode' };

export const restartAppLabel = (locale: Locale): string =>
  locale === 'zh-CN' || locale === 'zh-TW' ? RESTART_APP[locale] : RESTART_APP.en;

const messagesFor = (locale: Locale): Messages =>
  locale === 'en' || locale === 'zh-CN' || locale === 'zh-TW' ? MESSAGES[locale] : {};

const isMessageKey = (key: string, dictionary: Readonly<I18nDictionary>): key is I18nKey => key in dictionary;

export const toGeoCodeDictionary = (locale: Locale, dictionary: Readonly<I18nDictionary>): I18nDictionary => {
  const messages = messagesFor(locale);
  const renamed = { ...dictionary };
  for (const key in dictionary) {
    if (isMessageKey(key, dictionary)) renamed[key] = messages[key] ?? toGeoCodeText(dictionary[key]);
  }
  return { ...renamed, ...geoStatusMessages(locale) };
};
