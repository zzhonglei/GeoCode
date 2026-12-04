import React from 'react';
import { z } from 'zod';

import { htmlRenderAnswerStateMessage, htmlRenderThemeMessage } from '@/components/chat/message/parts/htmlRender';
import { useI18nStore, type Locale } from '@/lib/i18n';
import type { JsonValue } from '@/lib/opencode/model';
import { subscribeOpenchamberEvents } from '@/lib/openchamberEvents';

import { BASEMAP_UNREAD, readBasemapResource, readBasemapStyle } from '../basemapClient';
import { toGeoCodeLocale } from '../languages';
import { readGeoFeatures, readGeoGrid, type GeoGrid, type PageRefusal } from '../preview/previewClient';
import { previewText } from '../preview/previewText';
import { TONE, TURNS } from '../uiBlocks/colors';

/**
 * Maps in the pages an agent shows with geocode_render: a page that names `maplibregl`, `geocode.vector` or
 * `geocode.raster` gets MapLibre, those two, `geocode.basemap`, `geocode.draw` and `geocode.select` before its own
 * scripts (pageMapKit.ts, drawKit.js), and the chat reads the data and the basemap the page asks for through the
 * preview's routes, which the page, sandboxed, cannot reach. Every page gets `geocode.submit` and `geocode.answer`.
 */

const USES_MAP = /\bmaplibregl\b|\bgeocode\.(?:vector|raster|draw|select)\b/;

type DrawTool = 'polygon' | 'rectangle' | 'point';
type Tip = 'rectangleEnd' | 'add' | 'finish' | 'close' | 'select' | 'selected' | 'selectIdle' | 'selectFeature' | 'unselectFeature';
type DrawWord = 'undo' | 'redo' | 'remove' | 'removeNone' | 'zoomIn' | 'zoomOut' | 'fullscreen' | 'confirm' | 'clear' | 'answered'
  | 'empty' | 'emptyClasses' | 'emptySelect' | 'total' | 'about' | 'selected' | 'tooMuch' | 'notWaiting' | 'classNote'
  | 'severalClasses' | 'hectares' | 'feature' | 'and' | 'onePerPage' | 'noLayer' | 'noIds';

/** What drawKit.js says, `{name}` marking what it fills in. */
type DrawText = Record<DrawWord, string> & {
  tools: Record<DrawTool | 'select', string>;
  tips: Record<Tip, string> & { start: Record<DrawTool, string> };
  /** One, then more than one. */
  count: Record<DrawTool, [string, string]>;
};

type KitText = {
  /** The titles of the line a map page shows what went wrong in, by where it went wrong. */
  data: string;
  map: string;
  script: string;
  draw: string;
  /** Added to that line on a page that waits for an answer: a message in the chat ends the wait. */
  answerInChat: string;
  /** MapLibre's words for zooming with the wheel held, which the drawing kit turns on. */
  gestures: Record<`CooperativeGesturesHandler.${'WindowsHelpText' | 'MacHelpText' | 'MobileHelpText'}`, string>;
  kit: DrawText;
};

const TEXT: { en: KitText } & Partial<Record<Locale, KitText>> = {
  en: {
    data: 'Map data could not be read', map: 'The map could not be drawn', script: "The page's script failed", draw: 'The drawing tools failed',
    answerInChat: 'You can reply in the chat instead',
    gestures: { 'CooperativeGesturesHandler.WindowsHelpText': 'Use Ctrl + scroll to zoom the map', 'CooperativeGesturesHandler.MacHelpText': 'Use ⌘ + scroll to zoom the map', 'CooperativeGesturesHandler.MobileHelpText': 'Use two fingers to move the map' },
    kit: {
      tools: { select: 'Select', polygon: 'Polygon', rectangle: 'Rectangle', point: 'Point' },
      undo: 'Undo', redo: 'Redo', remove: 'Delete the {n} selected', removeNone: 'Select what to delete first', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
      fullscreen: 'Open full screen', confirm: 'Confirm', clear: 'Clear selection', answered: 'Answered',
      tips: {
        start: { polygon: 'Click to start a polygon', rectangle: 'Click to start a rectangle', point: 'Click to place a point' },
        rectangleEnd: 'Click the opposite corner', add: 'Click to add a vertex', finish: 'Click to add · right-click to finish', close: 'Click to close',
        select: 'Click to select · {shift}click for more', selected: 'Selected · {shift}click for more', selectIdle: 'Click a shape to select it · {mod}A for all',
        selectFeature: 'Click to select', unselectFeature: 'Click to deselect',
      },
      empty: 'Draw on the map', emptyClasses: 'Pick a class and draw on the map', emptySelect: 'Click features on the map to select them',
      total: '{n} in all', about: 'about {value}', selected: 'Selected {n}: {names}', tooMuch: 'Too much to send: remove some first',
      notWaiting: 'This page no longer waits for an answer', classNote: 'Pick a class to give it to the {n} selected', severalClasses: 'Several classes',
      hectares: 'ha', feature: 'Feature {id}', and: ', ',
      count: { polygon: ['{n} polygon', '{n} polygons'], rectangle: ['{n} rectangle', '{n} rectangles'], point: ['{n} point', '{n} points'] },
      onePerPage: 'A page has one set of drawing tools: this call of {name} does nothing',
      noLayer: 'geocode.select: the page has no layer {layer}', noIds: 'geocode.select: the features of {layer} have no ids, so none can be selected',
    },
  },
  'zh-CN': {
    data: '地图数据读取失败', map: '地图绘制出错', script: '页面脚本出错', draw: '绘制工具出错',
    answerInChat: '也可以直接在对话里回复',
    gestures: { 'CooperativeGesturesHandler.WindowsHelpText': '按住 Ctrl 滚动来缩放地图', 'CooperativeGesturesHandler.MacHelpText': '按住 ⌘ 滚动来缩放地图', 'CooperativeGesturesHandler.MobileHelpText': '用两指移动地图' },
    kit: {
      tools: { select: '选择', polygon: '多边形', rectangle: '矩形', point: '点' },
      undo: '撤销', redo: '重做', remove: '删除选中的 {n} 个', removeNone: '先用「选择」选中要删的', zoomIn: '放大一级', zoomOut: '缩小一级',
      fullscreen: '全屏打开', confirm: '确认', clear: '清空选择', answered: '已作答',
      tips: {
        start: { polygon: '单击开始画多边形', rectangle: '单击开始画矩形', point: '单击放一个点' },
        rectangleEnd: '单击定对角', add: '左键加点', finish: '左键加点 · 右键结束', close: '单击闭合',
        select: '单击选中 · {shift}单击多选', selected: '已选中 · {shift}单击多选', selectIdle: '单击图形选中 · {mod}A 全选',
        selectFeature: '单击选中', unselectFeature: '单击取消',
      },
      empty: '在地图上绘制', emptyClasses: '选一个类别，在地图上绘制', emptySelect: '单击地图上的要素来选择',
      total: '共 {n} 个', about: '约 {value}', selected: '选了 {n} 个：{names}', tooMuch: '太多了，减少一些再确认',
      notWaiting: '这个页面已经不等待作答', classNote: '点类别，改选中的 {n} 个', severalClasses: '多个类别',
      hectares: '公顷', feature: '要素 {id}', and: '、',
      count: { polygon: ['{n} 个多边形', '{n} 个多边形'], rectangle: ['{n} 个矩形', '{n} 个矩形'], point: ['{n} 个点', '{n} 个点'] },
      onePerPage: '一个页面只有一套绘制工具，这次调用 {name} 没有生效',
      noLayer: 'geocode.select：页面上没有图层 {layer}', noIds: 'geocode.select：图层 {layer} 的要素没有 id，无法选择',
    },
  },
  'zh-TW': {
    data: '地圖資料讀取失敗', map: '地圖繪製出錯', script: '頁面腳本出錯', draw: '繪製工具出錯',
    answerInChat: '也可以直接在對話裡回覆',
    gestures: { 'CooperativeGesturesHandler.WindowsHelpText': '按住 Ctrl 捲動來縮放地圖', 'CooperativeGesturesHandler.MacHelpText': '按住 ⌘ 捲動來縮放地圖', 'CooperativeGesturesHandler.MobileHelpText': '用兩指移動地圖' },
    kit: {
      tools: { select: '選取', polygon: '多邊形', rectangle: '矩形', point: '點' },
      undo: '復原', redo: '重做', remove: '刪除選取的 {n} 個', removeNone: '先用「選取」選取要刪除的', zoomIn: '放大一級', zoomOut: '縮小一級',
      fullscreen: '全螢幕開啟', confirm: '確認', clear: '清除選取', answered: '已作答',
      tips: {
        start: { polygon: '按一下開始畫多邊形', rectangle: '按一下開始畫矩形', point: '按一下放一個點' },
        rectangleEnd: '按一下定對角', add: '左鍵加點', finish: '左鍵加點 · 右鍵結束', close: '按一下閉合',
        select: '按一下選取 · {shift}按一下多選', selected: '已選取 · {shift}按一下多選', selectIdle: '按一下圖形選取 · {mod}A 全選',
        selectFeature: '按一下選取', unselectFeature: '按一下取消',
      },
      empty: '在地圖上繪製', emptyClasses: '選一個類別，在地圖上繪製', emptySelect: '按一下地圖上的圖徵來選取',
      total: '共 {n} 個', about: '約 {value}', selected: '選了 {n} 個：{names}', tooMuch: '太多了，減少一些再確認',
      notWaiting: '這個頁面已經不等待作答', classNote: '點類別，改選取的 {n} 個', severalClasses: '多個類別',
      hectares: '公頃', feature: '圖徵 {id}', and: '、',
      count: { polygon: ['{n} 個多邊形', '{n} 個多邊形'], rectangle: ['{n} 個矩形', '{n} 個矩形'], point: ['{n} 個點', '{n} 個點'] },
      onePerPage: '一個頁面只有一套繪製工具，這次呼叫 {name} 沒有生效',
      noLayer: 'geocode.select：頁面上沒有圖層 {layer}', noIds: 'geocode.select：圖層 {layer} 的圖徵沒有 id，無法選取',
    },
  },
};

/** The element upstream's answer script reads where a page stands on its answer from (htmlRender.ts). */
export const ANSWER_ELEMENT = 'oc-html-render-answer';

/**
 * What drawKit.js reads besides its words: upstream's messages for the answer and the theme, named as upstream names
 * them; the series colours of the UI blocks; and what the chat takes as an answer, as render-page.js in
 * packages/web/server/lib/openchamber-control limits it (RENDER_PAGE_MAX_ANSWER_DATA_LENGTH, RENDER_PAGE_MAX_SUMMARY_LENGTH).
 */
const KIT_CONFIG = {
  answerElement: ANSWER_ELEMENT,
  answerStateType: htmlRenderAnswerStateMessage({ waiting: false, answer: null }).type,
  themeType: htmlRenderThemeMessage({ appearance: 'light', variables: {} }).type,
  turns: TURNS,
  tone: TONE,
  answerLimit: 16_000,
  summaryLimit: 500,
};

/**
 * `geocode.submit` and `geocode.answer`, the names the agent is taught (packages/web/server/lib/agent-tool/runtime.ts),
 * over upstream's `openchamber.submit` and `openchamber.answer`, which every page the chat draws in a frame has and old
 * pages still use (htmlRender.ts). Looked up when used, so the order of the scripts does not matter, and a page saved
 * with the download button, which has no `openchamber`, still has `geocode`. Before the map kit, which adds its own.
 */
export const ANSWER_NAMES = '<script>self.geocode=Object.defineProperties({},{'
  + 'submit:{enumerable:true,value:function(data,summary){var o=self.openchamber;return o?o.submit(data,summary):Promise.reject(new Error("This page is not waiting for an answer"));}},'
  + 'answer:{enumerable:true,get:function(){var o=self.openchamber;return o?o.answer:undefined;}}});</script>';

// The kit once loaded; null once it could not be, when a page is drawn as it is: its own scripts then say what failed,
// rather than the page waiting for good.
let loadedKit: string | null | undefined;

/**
 * The page with the answer's names before its scripts, and the map kit after them on a page that draws a map; null
 * while the kit loads.
 */
export function useGeoPageHtml(html: string | null): string | null {
  const wanted = html !== null && USES_MAP.test(html);
  const locale = useI18nStore((state) => state.locale);
  const [kit, setKit] = React.useState(loadedKit);
  React.useEffect(() => {
    if (!wanted || kit !== undefined) return;
    let live = true;
    void import('./pageMapKit')
      .then((module) => module.pageMapKit())
      .catch(() => null)
      .then((made) => {
        loadedKit = made;
        if (live) setKit(made);
      });
    return () => {
      live = false;
    };
  }, [kit, wanted]);
  return React.useMemo(() => {
    if (html === null) return null;
    if (!wanted || kit === null) return withKit(html, ANSWER_NAMES);
    if (kit === undefined) return null;
    // As JSON a script can hold: no `<`, which could close it.
    const json = (value: JsonValue) => JSON.stringify(value).replaceAll('<', '\\u003c');
    return withKit(html, `${ANSWER_NAMES}<script>self.geocodeKitText=${json(TEXT[locale] ?? TEXT.en)};self.geocodeKitConfig=${json(KIT_CONFIG)}</script>${kit}`);
  }, [html, kit, locale, wanted]);
}

/**
 * As buildHtmlRenderDocument in components/chat/message/parts/htmlRender.ts places its own scripts: first in the
 * head, which a page without one is given, with the doctype that function gives a bare page. Unlike it, this does not
 * look past comments and scripts, so a `<head>` written in one before the real head would take the kit.
 */
const withKit = (html: string, kit: string): string => {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + kit + html.slice(head.index + head[0].length);
  const root = /<html(?:\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  if (root) return `${html.slice(0, root.index + root[0].length)}<head>${kit}</head>${html.slice(root.index + root[0].length)}`;
  return `<!doctype html><head>${kit}</head>${html}`;
};

const target = { id: z.number(), path: z.string(), layer: z.string().optional() };
const geoRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('geocode/vector'), ...target, fields: z.array(z.string()) }),
  z.object({ type: z.literal('geocode/raster'), ...target, bands: z.array(z.number().int()) }),
]);
const basemapRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('geocode/basemap'), id: z.number() }),
  z.object({ type: z.literal('geocode/basemap-resource'), id: z.number(), url: z.string() }),
]);

/** What a page's read failed for, in the words its line shows. */
type Refused = { error: string };

type Answer = { bytes: ArrayBuffer; grid?: GeoGrid } | { style: unknown } | Refused;

/**
 * As much of a page's frame as answering it takes: the window it is answered in, and where it sits: in upstream's full
 * screen dialog or in the chat.
 */
export type PageFrame = { readonly contentWindow: Pick<Window, 'postMessage'> | null; closest(selector: string): Element | null };

const drawRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('geocode/draw-hello') }),
  z.object({ type: z.literal('geocode/draw-state'), state: z.json() }),
  z.object({ type: z.literal('geocode/fullscreen') }),
]);

/**
 * A page's drawing, by the call it belongs to: the frames that show it, in the chat and in the full screen dialog,
 * and what was drawn last, which a frame drawn again takes up, as the timeline mounts one again while scrolling.
 */
const drawings = new Map<string, { state: JsonValue | null; frames: Set<PageFrame> }>();

/** Opens upstream's full screen dialog for a page, by the call it belongs to (useGeoPageFullscreen). */
const fullscreens = new Map<string, () => void>();

/** Lets a map page's drawing tools open the page full screen in upstream's dialog, as its toolbar button does. */
export function useGeoPageFullscreen(partId: string, setFullscreen: (open: boolean) => void): void {
  React.useEffect(() => {
    const open = () => setFullscreen(true);
    fullscreens.set(partId, open);
    return () => {
      if (fullscreens.get(partId) === open) fullscreens.delete(partId);
    };
  }, [partId, setFullscreen]);
}

/** Answers what a page's drawing tools ask of the chat (drawKit.js), true when the message was theirs. */
const answerDrawing = (event: MessageEvent, frame: PageFrame, partId: string): boolean => {
  const asked = drawRequest.safeParse(event.data);
  if (!asked.success) return false;
  const request = asked.data;
  if (request.type === 'geocode/fullscreen') {
    fullscreens.get(partId)?.();
    return true;
  }
  const drawing = drawings.get(partId) ?? { state: null, frames: new Set<PageFrame>() };
  drawings.set(partId, drawing);
  for (const shown of drawing.frames) if (!shown.contentWindow) drawing.frames.delete(shown);
  drawing.frames.add(frame);
  if (request.type === 'geocode/draw-hello') {
    // In full screen the map grows to the window: upstream tells its dialog from the chat the same way (HtmlRenderFrame.tsx).
    const contained = frame.closest('[data-slot="dialog-content"]') !== null;
    frame.contentWindow?.postMessage({ type: 'geocode/draw-welcome', contained, height: window.innerHeight, state: drawing.state }, '*');
    return true;
  }
  drawing.state = request.state;
  for (const shown of drawing.frames) if (shown !== frame) shown.contentWindow?.postMessage({ type: 'geocode/draw-sync', state: request.state }, '*');
  return true;
};

/**
 * A refusal as the user reads it in the page: in the preview's words where it has some for the code, with the reader's
 * own beside them when they say more. Those of the page's own reads (which layer, field or band) stay as they are.
 */
const refused = (refusal: PageRefusal): Refused => {
  const worded = refusal.code ? previewText(useI18nStore.getState().locale).unshown[refusal.code] : undefined;
  if (!worded) return { error: refusal.message };
  return { error: refusal.message === refusal.code ? worded : `${worded} (${refusal.message})` };
};

// The pages that drew the basemap, told when it changes; one whose frame is gone is dropped then.
const basemapPages = new Set<PageFrame>();
let watching = false;

/** Tells the pages that the basemap changed: their kit swaps it under the page's own sources and layers. */
const basemapChanged = () => {
  for (const frame of basemapPages) {
    if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'geocode/basemap-changed' }, '*');
    else basemapPages.delete(frame);
  }
};

/**
 * From the first page that draws the basemap on: what changes it is the settings' choice, which GeoEngine reports once
 * written, the interface's theme and its language, as basemap.ts reads them for the preview.
 */
const watchBasemap = (subscribe: PageServices['subscribe']) => {
  if (watching) return;
  watching = true;
  subscribe((event) => {
    if (event.type === 'geo-status' && event.domain === 'basemap') basemapChanged();
  });
  new MutationObserver((records) => {
    if (records.some((record) => record.oldValue !== document.documentElement.dataset.theme)) basemapChanged();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'], attributeOldValue: true });
  useI18nStore.subscribe((state, before) => {
    if (toGeoCodeLocale(state.locale) !== toGeoCodeLocale(before.locale)) basemapChanged();
  });
};

/**
 * Answers a page's `geocode.vector`, `geocode.raster` and `geocode.basemap`, and what its drawing tools ask, true when
 * the message was one of them. `partId` is the call the page belongs to. A page reads any data by its path, however the
 * page comes to it: what it reads goes to the user's eyes alone, never to the agent, and a page may name in full any
 * file it could build a path to.
 */
/** What answerGeoPage reads with and listens to; a test hands it stand-ins. */
export type PageServices = {
  readGeoFeatures: typeof readGeoFeatures;
  readGeoGrid: typeof readGeoGrid;
  readBasemapStyle: typeof readBasemapStyle;
  readBasemapResource: typeof readBasemapResource;
  subscribe: typeof subscribeOpenchamberEvents;
};

const SERVICES: PageServices = { readGeoFeatures, readGeoGrid, readBasemapStyle, readBasemapResource, subscribe: subscribeOpenchamberEvents };

export const answerGeoPage = (event: MessageEvent, frame: PageFrame, partId: string, services: PageServices = SERVICES): boolean => {
  if (answerDrawing(event, frame, partId)) return true;
  const replyTo = (id: number) => (answer: Answer) =>
    frame.contentWindow?.postMessage({ type: 'geocode/result', id, ...answer }, '*', 'bytes' in answer ? [answer.bytes] : []);
  const basemap = basemapRequest.safeParse(event.data);
  if (basemap.success) {
    const request = basemap.data;
    // The basemap is the app's own, so any page may read it: as the interface is drawn now, and again as it changes.
    if (request.type === 'geocode/basemap') {
      basemapPages.add(frame);
      watchBasemap(services.subscribe);
    }
    const answer: Promise<Answer> =
      request.type === 'geocode/basemap'
        ? services.readBasemapStyle(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', toGeoCodeLocale(useI18nStore.getState().locale)).then((style) => ({ style }))
        : services.readBasemapResource(request.url).then((bytes) => ({ bytes }));
    void answer.catch(() => ({ error: BASEMAP_UNREAD })).then(replyTo(request.id));
    return true;
  }
  const asked = geoRequest.safeParse(event.data);
  if (!asked.success) return false;
  const request = asked.data;
  const { id, path, layer } = request;
  const reply = replyTo(id);
  const answer: Promise<Answer> =
    request.type === 'geocode/vector'
      ? services.readGeoFeatures({ path, layer }, request.fields).then((read) => (read.ok ? { bytes: read.body } : refused(read)))
      : services.readGeoGrid({ path, layer }, request.bands).then((read) => (read.ok ? { bytes: read.bytes, grid: read.grid } : refused(read)));
  // Every request is answered: a page left waiting would show neither its map nor what went wrong.
  void answer.catch(() => ({ error: 'the data could not be read' })).then(reply);
  return true;
};
