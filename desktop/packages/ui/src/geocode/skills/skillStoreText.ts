import type { Locale } from '@/lib/i18n';

export type SkillStoreText = {
  summary: (skills: number, updatable: number) => string;
  checking: string;
  offline: (date: string) => string;
  unreachable: string;
  retry: string;
  refresh: string;
  updateAll: string;
  badge: {
    installing: string;
    updating: string;
    uninstalling: string;
    installed: string;
    updatable: string;
    off: string;
    deprecated: string;
    removed: string;
    gone: string;
    failed: string;
    shadowed: string;
  };
  button: {
    install: string;
    update: string;
    installing: string;
    updating: string;
    installed: string;
    removed: string;
    gone: string;
    uninstall: string;
  };
  status: {
    available: (size: string) => [string, string];
    unreachable: [string, string];
    installing: (progress: string) => [string, string];
    updating: (version: string, progress: string) => [string, string];
    uninstalling: [string, string];
    installed: (version: string) => [string, string];
    updatable: (version: string, installed: string, offline: boolean) => [string, string];
    off: (version: string) => [string, string];
    deprecated: (version: string) => [string, string];
    removed: (version: string) => [string, string];
    gone: [string, string];
    failed: { install: string; update: string; uninstall: string };
    turnOn: string;
  };
  progress: (done: string, total: string) => string;
  pill: {
    author: (author: string) => string;
    version: (version: string) => string;
    size: (size: string) => string;
    downloads: (count: number) => string;
    license: (license: string) => string;
  };
  shadowed: { title: string; body: (id: string) => string; link: string };
  readme: {
    latest: (file: string) => string;
    checking: string;
    copy: string;
    english: string;
    none: string;
    noneWithSource: string;
    source: string;
    failed: string;
    onGitHub: string;
  };
  confirm: { title: (name: string) => string; body: string; removedBody: string; cancel: string; uninstall: string };
  toast: { installed: (name: string) => string; updated: (name: string, version: string) => string; uninstalled: (name: string) => string };
  /** What the Skills page says of a skill the store installed (storeSkills.tsx). */
  skillsPage: { tag: string; note: string; manage: string; uninstall: string };
};

const EN: SkillStoreText = {
  summary: (skills, updatable) => `${skills} ${skills === 1 ? 'skill' : 'skills'}${updatable ? ` · ${updatable} to update` : ''}`,
  checking: 'Checking for updates…',
  offline: (date) => `Offline · the store as of ${date}`,
  unreachable: 'Can’t reach the skill store',
  retry: 'Retry',
  refresh: 'Refresh',
  updateAll: 'Update all',
  badge: {
    installing: 'Installing',
    updating: 'Updating',
    uninstalling: 'Removing',
    installed: 'Installed',
    updatable: 'Update',
    off: 'Off',
    deprecated: 'Deprecated',
    removed: 'Withdrawn',
    gone: 'Uninstalled',
    failed: 'Failed',
    shadowed: 'Name taken',
  },
  button: {
    install: 'Install',
    update: 'Update',
    installing: 'Installing',
    updating: 'Updating',
    installed: 'Installed',
    removed: 'Withdrawn',
    gone: 'Uninstalled',
    uninstall: 'Uninstall',
  },
  status: {
    available: (size) => ['Not installed', `${size}. Once installed, just ask for what it does in a chat.`],
    unreachable: ['Can’t reach the skill store', 'It can be installed once the store is back.'],
    installing: (progress) => ['Installing', progress],
    updating: (version, progress) => [`Updating to ${version}`, progress],
    uninstalling: ['Uninstalling', 'Removing its files from this computer.'],
    installed: (version) => [`Installed ${version}`, 'Up to date. GeoAgent uses it when a request calls for it.'],
    updatable: (version, installed, offline) => [`Update to ${version}`, offline
      ? `Installed ${installed}. It can be updated once the store is back.`
      : `Installed ${installed}. Only changed files are downloaded, and its switch under Skills stays as it is.`],
    off: (version) => [`Installed ${version} · Off under Skills`, 'GeoAgent doesn’t use it for now.'],
    deprecated: (version) => [`Installed ${version} · Deprecated`, 'Its author no longer maintains it. It keeps working until you uninstall it.'],
    removed: (version) => ['Withdrawn from the store', `Installed ${version}. It gets no more updates and can’t be installed again once uninstalled.`],
    gone: ['Uninstalled', 'It’s no longer offered, so it won’t be listed next time.'],
    failed: { install: 'The install didn’t finish', update: 'The update didn’t finish', uninstall: 'The uninstall didn’t finish' },
    turnOn: 'Turn on',
  },
  progress: (done, total) => `${done} of ${total} downloaded`,
  pill: {
    author: (author) => `By ${author}`,
    version: (version) => `Latest ${version}`,
    size: (size) => size,
    downloads: (count) => `${count} ${count === 1 ? 'download' : 'downloads'}`,
    license: (license) => `License ${license}`,
  },
  shadowed: {
    title: 'A skill of your own goes by this name',
    body: (id) => `Skills has a skill of your own named ${id}, and GeoAgent uses that one; the store’s isn’t used while yours has the name.`,
    link: 'Show in Skills',
  },
  readme: {
    latest: (file) => `${file} on GitHub`,
    checking: 'Checking for a newer version…',
    copy: 'Offline · showing the copy read last',
    english: 'Not written in your language, so here it is in English',
    none: 'This skill has no introduction yet.',
    noneWithSource: 'This skill has no introduction here. Its own repository describes it.',
    source: 'Open its repository',
    failed: 'The introduction can’t be read right now. Check the network and try again.',
    onGitHub: 'View on GitHub',
  },
  confirm: {
    title: (name) => `Uninstall “${name}”?`,
    body: 'Its files are removed from this computer and GeoAgent stops using it. You can install it again from the store; its switch under Skills is kept.',
    removedBody: 'Its files are removed from this computer. It has been withdrawn from the store, so it can’t be installed again.',
    cancel: 'Cancel',
    uninstall: 'Uninstall',
  },
  toast: {
    installed: (name) => `Installed “${name}”`,
    updated: (name, version) => `Updated “${name}” to ${version}`,
    uninstalled: (name) => `Uninstalled “${name}”`,
  },
  skillsPage: { tag: 'Store', note: 'From the Skill Store', manage: 'Manage in the store', uninstall: 'Uninstall in the store' },
};

const ZH_CN: SkillStoreText = {
  summary: (skills, updatable) => `${skills} 个技能${updatable ? ` · ${updatable} 个可更新` : ''}`,
  checking: '正在检查更新…',
  offline: (date) => `连不上 · ${date}的目录`,
  unreachable: '连不上技能集市',
  retry: '重试',
  refresh: '刷新',
  updateAll: '全部更新',
  badge: {
    installing: '安装中',
    updating: '更新中',
    uninstalling: '卸载中',
    installed: '已安装',
    updatable: '可更新',
    off: '已关闭',
    deprecated: '已弃用',
    removed: '已下架',
    gone: '已卸载',
    failed: '失败',
    shadowed: '有同名技能',
  },
  button: {
    install: '安装',
    update: '更新',
    installing: '安装中',
    updating: '更新中',
    installed: '已安装',
    removed: '已下架',
    gone: '已卸载',
    uninstall: '卸载',
  },
  status: {
    available: (size) => ['未安装', `大小 ${size}。装好后，在对话里直接提出相关的请求即可。`],
    unreachable: ['暂时连不上技能集市', '连上之后才能安装。'],
    installing: (progress) => ['正在安装', progress],
    updating: (version, progress) => [`正在更新到 ${version}`, progress],
    uninstalling: ['正在卸载', '正在从本机删除它的文件。'],
    installed: (version) => [`已安装 ${version}`, '已是最新版本。GeoAgent 会在需要时使用它。'],
    updatable: (version, installed, offline) => [`可以更新到 ${version}`, offline
      ? `已安装 ${installed}。连上技能集市之后才能更新。`
      : `已安装 ${installed}。更新只下载改动过的文件，“技能”页的开关保持不变。`],
    off: (version) => [`已安装 ${version} · 在“技能”页关着`, 'GeoAgent 目前不会使用它。'],
    deprecated: (version) => [`已安装 ${version} · 已弃用`, '作者不再维护它。卸载之前它照常可用。'],
    removed: (version) => ['已从集市下架', `已安装 ${version}。不会再有更新，卸载之后无法重新安装。`],
    gone: ['已卸载', '集市已不再提供它，下次打开集市时不再列出。'],
    failed: { install: '安装没有完成', update: '更新没有完成', uninstall: '卸载没有完成' },
    turnOn: '去打开',
  },
  progress: (done, total) => `已下载 ${done} / ${total}`,
  pill: {
    author: (author) => `作者 ${author}`,
    version: (version) => `最新版本 ${version}`,
    size: (size) => `大小 ${size}`,
    downloads: (count) => `${count} 次下载`,
    license: (license) => `许可证 ${license}`,
  },
  shadowed: {
    title: '你自己的同名技能会优先生效',
    body: (id) => `“技能”页里有你自己的 ${id}，GeoAgent 用的是它；只要它还叫这个名字，集市的版本就不会被使用。`,
    link: '在“技能”页查看',
  },
  readme: {
    latest: (file) => `GitHub 上的 ${file}`,
    checking: '正在检查有没有更新的版本…',
    copy: '暂时连不上 · 显示的是上次读到的介绍',
    english: '没有简体中文版，下面是英文版',
    none: '这个技能还没有介绍。',
    noneWithSource: '这里没有它的介绍，可以到它的原仓库查看。',
    source: '打开原仓库',
    failed: '介绍暂时取不到，检查网络后重试。',
    onGitHub: '在 GitHub 上查看',
  },
  confirm: {
    title: (name) => `卸载“${name}”？`,
    body: '它的文件会从本机删除，GeoAgent 之后不再使用它。以后可以在集市里重新安装，“技能”页的开关会保留。',
    removedBody: '它的文件会从本机删除。它已经从集市下架，卸载之后无法重新安装。',
    cancel: '取消',
    uninstall: '卸载',
  },
  toast: {
    installed: (name) => `已安装“${name}”`,
    updated: (name, version) => `已把“${name}”更新到 ${version}`,
    uninstalled: (name) => `已卸载“${name}”`,
  },
  skillsPage: { tag: '集市', note: '来自技能集市', manage: '在集市中管理', uninstall: '在集市中卸载' },
};

const ZH_TW: SkillStoreText = {
  summary: (skills, updatable) => `${skills} 個技能${updatable ? ` · ${updatable} 個可更新` : ''}`,
  checking: '正在檢查更新…',
  offline: (date) => `連不上 · ${date}的目錄`,
  unreachable: '連不上技能市集',
  retry: '重試',
  refresh: '重新整理',
  updateAll: '全部更新',
  badge: {
    installing: '安裝中',
    updating: '更新中',
    uninstalling: '解除安裝中',
    installed: '已安裝',
    updatable: '可更新',
    off: '已關閉',
    deprecated: '已棄用',
    removed: '已下架',
    gone: '已解除安裝',
    failed: '失敗',
    shadowed: '有同名技能',
  },
  button: {
    install: '安裝',
    update: '更新',
    installing: '安裝中',
    updating: '更新中',
    installed: '已安裝',
    removed: '已下架',
    gone: '已解除安裝',
    uninstall: '解除安裝',
  },
  status: {
    available: (size) => ['未安裝', `大小 ${size}。裝好後，在對話裡直接提出相關的請求即可。`],
    unreachable: ['暫時連不上技能市集', '連上之後才能安裝。'],
    installing: (progress) => ['正在安裝', progress],
    updating: (version, progress) => [`正在更新到 ${version}`, progress],
    uninstalling: ['正在解除安裝', '正在從本機刪除它的檔案。'],
    installed: (version) => [`已安裝 ${version}`, '已是最新版本。GeoAgent 會在需要時使用它。'],
    updatable: (version, installed, offline) => [`可以更新到 ${version}`, offline
      ? `已安裝 ${installed}。連上技能市集之後才能更新。`
      : `已安裝 ${installed}。更新只下載改動過的檔案，「Skills」頁的開關保持不變。`],
    off: (version) => [`已安裝 ${version} · 在「Skills」頁關著`, 'GeoAgent 目前不會使用它。'],
    deprecated: (version) => [`已安裝 ${version} · 已棄用`, '作者不再維護它。解除安裝之前它照常可用。'],
    removed: (version) => ['已從市集下架', `已安裝 ${version}。不會再有更新，解除安裝之後無法重新安裝。`],
    gone: ['已解除安裝', '市集已不再提供它，下次打開市集時不再列出。'],
    failed: { install: '安裝沒有完成', update: '更新沒有完成', uninstall: '解除安裝沒有完成' },
    turnOn: '去開啟',
  },
  progress: (done, total) => `已下載 ${done} / ${total}`,
  pill: {
    author: (author) => `作者 ${author}`,
    version: (version) => `最新版本 ${version}`,
    size: (size) => `大小 ${size}`,
    downloads: (count) => `${count} 次下載`,
    license: (license) => `授權 ${license}`,
  },
  shadowed: {
    title: '你自己的同名技能會優先生效',
    body: (id) => `「Skills」頁裡有你自己的 ${id}，GeoAgent 用的是它；只要它還叫這個名字，市集的版本就不會被使用。`,
    link: '在「Skills」頁查看',
  },
  readme: {
    latest: (file) => `GitHub 上的 ${file}`,
    checking: '正在檢查有沒有更新的版本…',
    copy: '暫時連不上 · 顯示的是上次讀到的介紹',
    english: '沒有繁體中文版，下面是英文版',
    none: '這個技能還沒有介紹。',
    noneWithSource: '這裡沒有它的介紹，可以到它的原倉庫查看。',
    source: '打開原倉庫',
    failed: '介紹暫時取不到，檢查網路後重試。',
    onGitHub: '在 GitHub 上查看',
  },
  confirm: {
    title: (name) => `解除安裝「${name}」？`,
    body: '它的檔案會從本機刪除，GeoAgent 之後不再使用它。以後可以在市集裡重新安裝，「Skills」頁的開關會保留。',
    removedBody: '它的檔案會從本機刪除。它已經從市集下架，解除安裝之後無法重新安裝。',
    cancel: '取消',
    uninstall: '解除安裝',
  },
  toast: {
    installed: (name) => `已安裝「${name}」`,
    updated: (name, version) => `已把「${name}」更新到 ${version}`,
    uninstalled: (name) => `已解除安裝「${name}」`,
  },
  skillsPage: { tag: '市集', note: '來自技能市集', manage: '在市集中管理', uninstall: '在市集中解除安裝' },
};

// Other languages read the English text.
export const skillStoreText = (locale: Locale): SkillStoreText => (locale === 'zh-CN' ? ZH_CN : locale === 'zh-TW' ? ZH_TW : EN);
