import type { Locale } from '../i18n';

/** CodeMirror's built-in UI is keyed by English phrases; this maps them per locale. */
const en: Record<string, string> = {
  Find: 'Find',
  Replace: 'Replace',
  next: 'next',
  previous: 'previous',
  all: 'all',
  'match case': 'match case',
  'by word': 'by word',
  regexp: 'regexp',
  replace: 'replace',
  'replace all': 'replace all',
  close: 'close',
  'current match': 'current match',
  'on line': 'on line',
  'replaced $ matches': 'replaced $ matches',
  'replaced match on line $': 'replaced match on line $',
  'Go to line': 'Go to line',
  go: 'go',
  'Fold line': 'Fold line',
  'Unfold line': 'Unfold line',
  fold: 'fold',
  unfold: 'unfold',
  'No options': 'No options',
};

const ru: Record<string, string> = {
  Find: 'Найти',
  Replace: 'Заменить',
  next: 'далее',
  previous: 'назад',
  all: 'все',
  'match case': 'учитывать регистр',
  'by word': 'слово целиком',
  regexp: 'регулярное выражение',
  replace: 'заменить',
  'replace all': 'заменить все',
  close: 'закрыть',
  'current match': 'текущее совпадение',
  'on line': 'в строке',
  'replaced $ matches': 'заменено совпадений: $',
  'replaced match on line $': 'совпадение в строке $ заменено',
  'Go to line': 'Перейти к строке',
  go: 'перейти',
  'Fold line': 'Свернуть строку',
  'Unfold line': 'Развернуть строку',
  fold: 'свернуть',
  unfold: 'развернуть',
  'No options': 'Нет вариантов',
};

const zh: Record<string, string> = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全部',
  'match case': '区分大小写',
  'by word': '全词匹配',
  regexp: '正则表达式',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭',
  'current match': '当前匹配',
  'on line': '在行',
  'replaced $ matches': '已替换 $ 处匹配',
  'replaced match on line $': '已替换第 $ 行的匹配',
  'Go to line': '转到行',
  go: '转到',
  'Fold line': '折叠行',
  'Unfold line': '展开行',
  fold: '折叠',
  unfold: '展开',
  'No options': '没有选项',
};

const maps: Record<Locale, Record<string, string>> = { en, ru, 'zh-CN': zh };

export function phrasesFor(locale: Locale): Record<string, string> {
  return maps[locale] ?? en;
}
