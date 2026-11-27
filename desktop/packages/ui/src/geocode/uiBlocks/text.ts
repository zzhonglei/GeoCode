import type { Locale } from '@/lib/i18n';

/** What GeoCode's UI blocks write themselves, in the interface's language; the agent's own words stay as written. */
export interface UiBlockText {
  /** A confusion matrix's corner, over the mapped classes and under the reference ones. */
  matrixCorner: string;
  total: string;
  usersAccuracy: string;
  producersAccuracy: string;
  overallAccuracy: string;
  kappa: string;
  /** A pipeline's progress beside its title. */
  steps: (count: number) => string;
  done: (done: number, count: number) => string;
  failed: (count: number) => string;
  allDone: string;
  /** A listed file that is not on disk, in place of the agent's sentence on it. */
  fileMissing: string;
  /** The session's own folder, heading the files that lie in it. */
  projectFolder: string;
}

const TEXT: { en: UiBlockText } & Partial<Record<Locale, UiBlockText>> = {
  en: {
    matrixCorner: 'Mapped \\ Reference',
    total: 'Total',
    usersAccuracy: 'User’s accuracy (%)',
    producersAccuracy: 'Producer’s accuracy (%)',
    overallAccuracy: 'Overall accuracy (%)',
    kappa: 'Kappa',
    steps: (count) => `${count} steps`,
    done: (done, count) => `${done} of ${count} steps done`,
    failed: (count) => `${count} failed`,
    allDone: 'All done',
    fileMissing: 'File not found',
    projectFolder: 'Project folder',
  },
  'zh-CN': {
    matrixCorner: '分类 \\ 参考',
    total: '合计',
    usersAccuracy: '用户精度（%）',
    producersAccuracy: '生产者精度（%）',
    overallAccuracy: '总体精度（%）',
    kappa: 'Kappa 系数',
    steps: (count) => `${count} 步`,
    done: (done, count) => `${done} / ${count} 步完成`,
    failed: (count) => `${count} 步失败`,
    allDone: '全部完成',
    fileMissing: '找不到这个文件',
    projectFolder: '项目文件夹',
  },
  'zh-TW': {
    matrixCorner: '分類 \\ 參考',
    total: '合計',
    usersAccuracy: '使用者精度（%）',
    producersAccuracy: '生產者精度（%）',
    overallAccuracy: '整體精度（%）',
    kappa: 'Kappa 係數',
    steps: (count) => `${count} 步`,
    done: (done, count) => `${done} / ${count} 步完成`,
    failed: (count) => `${count} 步失敗`,
    allDone: '全部完成',
    fileMissing: '找不到這個檔案',
    projectFolder: '專案資料夾',
  },
};

export const uiBlockText = (locale: Locale): UiBlockText => TEXT[locale] ?? TEXT.en;
