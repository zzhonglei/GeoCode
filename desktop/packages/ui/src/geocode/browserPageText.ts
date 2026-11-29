import type { Locale } from '@/lib/i18n';
import type { BrowserChannel, BrowserFault, BrowserStatus } from './geoStatus';

/** Where each browser is downloaded, for one the computer does not have. */
export const BROWSER_DOWNLOADS = {
  chrome: 'https://www.google.com/chrome/',
  msedge: 'https://www.microsoft.com/edge',
} satisfies Record<BrowserChannel, string>;

export interface BrowserPageText {
  title: string;
  back: string;
  cardDescription: string;
  names: Record<BrowserChannel, string>;
  /** The overview's first line and the card's last, by what is in use. */
  isolated: string;
  yours: (browser: string) => string;
  none: string;
  /** The overview's second line. */
  lines: {
    isolated: string;
    yours: (browser: string) => string;
    unverified: string;
    none: string;
    invalid: (message: string) => string;
  };
  facts: { browser: string; profile: string; downloads: string };
  geocodeProfile: string;
  /** The profile the browser connects in where its data cannot be read: the one used last. */
  lastUsedProfile: string;
  projectDownloads: string;
  /** Where the user's browser saves a download: by its own settings. */
  browserDownloads: string;
  recheck: string;
  choiceHeading: string;
  choices: {
    isolated: { name: string; text: string };
    yours: { name: string; text: string };
  };
  automatic: string;
  whichBrowser: string;
  inUse: string;
  installed: string;
  download: string;
  guideHeading: string;
  guideDescription: string;
  steps: [string, string, string];
  /** What each step says below its name. */
  stepDetails: { install: string; testing: string; connected: string; failed: string };
  /** The step at hand, by where the guide stands. */
  todo: { title: string; text: (browser: string) => string };
  testing: { title: (browser: string) => string; text: (browser: string) => string };
  done: { title: string; text: (browser: string) => string };
  install: (browser: string) => string;
  test: string;
  retest: string;
  cancel: string;
  verdicts: {
    isolated: string;
    unverified: string;
    testing: (browser: string) => string;
    ready: (browser: string) => string;
    timeout: (browser: string) => string;
    failed: (reason: string) => string;
    none: string;
    invalid: string;
  };
  /** What needs doing, for the header's indicator. */
  faults: Record<BrowserFault, string>;
  configureFailed: (reason: string) => string;
  recheckFailed: (reason: string) => string;
  installFailed: (reason: string) => string;
}

const TEXT: { en: BrowserPageText } & Partial<Record<Locale, BrowserPageText>> = {
  en: {
    title: 'Browser',
    back: 'Work environment',
    cardDescription: 'Web reading and data downloads',
    names: { chrome: 'Chrome', msedge: 'Edge' },
    isolated: 'Separate browser',
    yours: (browser) => `Your browser · ${browser}`,
    none: 'No browser found',
    lines: {
      isolated: 'GeoCode’s own browser profile · none of your sign-ins or cookies',
      yours: (browser) => `Works in the ${browser} you use · with your sign-ins and cookies`,
      unverified: 'Not connected yet; the agent uses the separate browser until then',
      none: 'GeoCode browses with Chrome or Edge on this computer; neither was found',
      invalid: (message) => `The browser settings in machine.json are written wrong: ${message}`,
    },
    facts: { browser: 'Browser', profile: 'Browser profile', downloads: 'Downloads to' },
    geocodeProfile: 'GeoCode’s own',
    lastUsedProfile: 'Last used',
    projectDownloads: 'Project’s downloads',
    browserDownloads: 'Browser’s own setting',
    recheck: 'Check again',
    choiceHeading: 'The agent browses with',
    choices: {
      isolated: {
        name: 'Separate browser',
        text: 'GeoCode’s own browser profile, without your sign-ins or cookies.',
      },
      yours: {
        name: 'Your browser',
        text: 'Works in the browser you use, with your sign-ins and cookies; its tabs go in a “GeoCode” group.',
      },
    },
    automatic: 'Chosen for you',
    whichBrowser: 'Which browser',
    inUse: 'In use',
    installed: 'Installed',
    download: 'Download',
    guideHeading: 'Set up your browser',
    guideDescription: 'For the agent to use your browser, install the extension and connect once.',
    steps: ['Choose a browser', 'Install the extension', 'Test the connection'],
    stepDetails: { install: 'Then test', testing: 'Waiting for approval', connected: 'Connected', failed: 'Not connected' },
    todo: {
      title: 'Install the extension and test the connection',
      text: (browser) => `Install the Playwright extension in ${browser}, then test the connection.`,
    },
    testing: {
      title: (browser) => `Waiting for you in ${browser}`,
      text: (browser) => `Click “Allow” on the connect page ${browser} opened.`,
    },
    done: {
      title: 'Connected',
      text: (browser) => `The agent works in your ${browser}.`,
    },
    install: (browser) => `Install in ${browser}`,
    test: 'Test the connection',
    retest: 'Test again',
    cancel: 'Cancel',
    verdicts: {
      isolated: 'Choose “Your browser” to set it up in three steps.',
      unverified: 'Not connected yet.',
      testing: () => 'Waiting for approval…',
      ready: (browser) => `Connected to ${browser}.`,
      timeout: (browser) => `Not connected in two minutes; check that the extension is installed in ${browser}.`,
      failed: (reason) => `The connection failed: ${reason}`,
      none: 'Stopped at “Choose a browser”: this computer has neither Chrome nor Edge.',
      invalid: 'The browser settings in machine.json are written wrong, and GeoCode does not overwrite them.',
    },
    faults: {
      none: 'Neither Chrome nor Edge is installed.',
      invalid: 'The browser settings in machine.json are written wrong.',
      unverified: 'Your browser is not connected yet; the agent uses the separate browser.',
    },
    configureFailed: (reason) => `Could not change the browser: ${reason}`,
    recheckFailed: (reason) => `Could not check the browser again: ${reason}`,
    installFailed: (reason) => `Could not open the extension’s page: ${reason}`,
  },
  'zh-CN': {
    title: '浏览器',
    back: '工作环境',
    cardDescription: '网页查阅与数据下载',
    names: { chrome: 'Chrome', msedge: 'Edge' },
    isolated: '独立浏览器',
    yours: (browser) => `你的浏览器 · ${browser}`,
    none: '没有找到浏览器',
    lines: {
      isolated: 'GeoCode 自己的浏览器资料 · 不会用到你的登录和 Cookie',
      yours: (browser) => `在你正在用的 ${browser} 里操作 · 带着你的登录和 Cookie`,
      unverified: '还没有连接，智能体先用独立浏览器',
      none: 'GeoCode 用这台电脑上的 Chrome 或 Edge 上网，两者都没有找到',
      invalid: (message) => `设置文件 machine.json 里浏览器的设置写错了：${message}`,
    },
    facts: { browser: '浏览器', profile: '浏览器资料', downloads: '下载到' },
    geocodeProfile: 'GeoCode 自己的',
    lastUsedProfile: '最近使用的',
    projectDownloads: '项目的 downloads',
    browserDownloads: '浏览器的设置',
    recheck: '重新检查',
    choiceHeading: '智能体上网用',
    choices: {
      isolated: {
        name: '独立浏览器',
        text: 'GeoCode 自己的浏览器资料，不会用到你的登录和 Cookie。',
      },
      yours: {
        name: '你的浏览器',
        text: '在你正在用的浏览器里操作，带着你的登录和 Cookie；标签页放进「GeoCode」组。',
      },
    },
    automatic: '自动选择',
    whichBrowser: '用哪个浏览器',
    inUse: '使用中',
    installed: '已安装',
    download: '下载',
    guideHeading: '设置你的浏览器',
    guideDescription: '让智能体用你的浏览器，需要先装好扩展并连接一次。',
    steps: ['选择浏览器', '安装扩展', '测试连接'],
    stepDetails: { install: '装好后测试', testing: '等待批准', connected: '已连接', failed: '未连上' },
    todo: {
      title: '安装扩展并测试连接',
      text: (browser) => `在 ${browser} 里装好 Playwright 扩展，再点「测试连接」。`,
    },
    testing: {
      title: (browser) => `等待你在 ${browser} 里批准`,
      text: (browser) => `在 ${browser} 打开的连接页上点「Allow」。`,
    },
    done: {
      title: '已连接',
      text: (browser) => `智能体会在你的 ${browser} 里操作。`,
    },
    install: (browser) => `在 ${browser} 中安装`,
    test: '测试连接',
    retest: '重新测试',
    cancel: '取消',
    verdicts: {
      isolated: '选择「你的浏览器」后，按这三步设置。',
      unverified: '还没有连接。',
      testing: () => '正在等待批准…',
      ready: (browser) => `已连接 ${browser}。`,
      timeout: (browser) => `两分钟内没有连上，请确认 ${browser} 里已装好扩展。`,
      failed: (reason) => `连接没有成功：${reason}`,
      none: '停在「选择浏览器」：这台电脑上没有 Chrome 或 Edge。',
      invalid: '设置文件 machine.json 里浏览器的设置写错了，GeoCode 不会覆盖它。',
    },
    faults: {
      none: '这台电脑上没有 Chrome 或 Edge。',
      invalid: '设置文件 machine.json 里浏览器的设置写错了。',
      unverified: '你的浏览器还没有连接，智能体先用独立浏览器。',
    },
    configureFailed: (reason) => `无法更改浏览器：${reason}`,
    recheckFailed: (reason) => `无法重新检查浏览器：${reason}`,
    installFailed: (reason) => `无法打开扩展的页面：${reason}`,
  },
  'zh-TW': {
    title: '瀏覽器',
    back: '工作環境',
    cardDescription: '網頁查閱與資料下載',
    names: { chrome: 'Chrome', msedge: 'Edge' },
    isolated: '獨立瀏覽器',
    yours: (browser) => `你的瀏覽器 · ${browser}`,
    none: '沒有找到瀏覽器',
    lines: {
      isolated: 'GeoCode 自己的瀏覽器設定檔 · 不會用到你的登入和 Cookie',
      yours: (browser) => `在你正在用的 ${browser} 裡操作 · 帶著你的登入和 Cookie`,
      unverified: '還沒有連線，智慧體先用獨立瀏覽器',
      none: 'GeoCode 用這台電腦上的 Chrome 或 Edge 上網，兩者都沒有找到',
      invalid: (message) => `設定檔 machine.json 裡瀏覽器的設定寫錯了：${message}`,
    },
    facts: { browser: '瀏覽器', profile: '瀏覽器設定檔', downloads: '下載到' },
    geocodeProfile: 'GeoCode 自己的',
    lastUsedProfile: '最近使用的',
    projectDownloads: '專案的 downloads',
    browserDownloads: '瀏覽器的設定',
    recheck: '重新檢查',
    choiceHeading: '智慧體上網用',
    choices: {
      isolated: {
        name: '獨立瀏覽器',
        text: 'GeoCode 自己的瀏覽器設定檔，不會用到你的登入和 Cookie。',
      },
      yours: {
        name: '你的瀏覽器',
        text: '在你正在用的瀏覽器裡操作，帶著你的登入和 Cookie；分頁放進「GeoCode」群組。',
      },
    },
    automatic: '自動選擇',
    whichBrowser: '用哪個瀏覽器',
    inUse: '使用中',
    installed: '已安裝',
    download: '下載',
    guideHeading: '設定你的瀏覽器',
    guideDescription: '讓智慧體用你的瀏覽器，需要先裝好擴充功能並連線一次。',
    steps: ['選擇瀏覽器', '安裝擴充功能', '測試連線'],
    stepDetails: { install: '裝好後測試', testing: '等待核准', connected: '已連線', failed: '未連上' },
    todo: {
      title: '安裝擴充功能並測試連線',
      text: (browser) => `在 ${browser} 裡裝好 Playwright 擴充功能，再點「測試連線」。`,
    },
    testing: {
      title: (browser) => `等待你在 ${browser} 裡核准`,
      text: (browser) => `在 ${browser} 開啟的連線頁上點「Allow」。`,
    },
    done: {
      title: '已連線',
      text: (browser) => `智慧體會在你的 ${browser} 裡操作。`,
    },
    install: (browser) => `在 ${browser} 中安裝`,
    test: '測試連線',
    retest: '重新測試',
    cancel: '取消',
    verdicts: {
      isolated: '選擇「你的瀏覽器」後，按這三步設定。',
      unverified: '還沒有連線。',
      testing: () => '正在等待核准…',
      ready: (browser) => `已連線 ${browser}。`,
      timeout: (browser) => `兩分鐘內沒有連上，請確認 ${browser} 裡已裝好擴充功能。`,
      failed: (reason) => `連線沒有成功：${reason}`,
      none: '停在「選擇瀏覽器」：這台電腦上沒有 Chrome 或 Edge。',
      invalid: '設定檔 machine.json 裡瀏覽器的設定寫錯了，GeoCode 不會覆寫它。',
    },
    faults: {
      none: '這台電腦上沒有 Chrome 或 Edge。',
      invalid: '設定檔 machine.json 裡瀏覽器的設定寫錯了。',
      unverified: '你的瀏覽器還沒有連線，智慧體先用獨立瀏覽器。',
    },
    configureFailed: (reason) => `無法更改瀏覽器：${reason}`,
    recheckFailed: (reason) => `無法重新檢查瀏覽器：${reason}`,
    installFailed: (reason) => `無法開啟擴充功能的頁面：${reason}`,
  },
};

export const browserPageText = (locale: Locale): BrowserPageText => TEXT[locale] ?? TEXT.en;

/** The browser in use in a line, for the overview card: whose profile, and which browser. */
export const browserLineOf = (status: BrowserStatus | undefined, text: BrowserPageText) => {
  if (!status) return undefined;
  if (status.browsers.length === 0) return text.none;
  if (status.mode === 'yours' && status.yours) return text.yours(text.names[status.yours]);
  return `${text.isolated} · ${text.names[status.browsers[0]]}`;
};
