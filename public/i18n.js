import { languages, translations } from './languages.js?v=11';
export { languages };

export const isLanguage = code => typeof code === 'string' && Object.hasOwn(languages, code);

// Match in preference order. Explicit writing systems take precedence over regions.
export function matchLanguage(tags = []) {
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    try {
      const locale = new Intl.Locale(tag.trim().replaceAll('_', '-'));
      let code = locale.language;
      if (code === 'zh' || code === 'yue' || code === 'cmn') {
        const traditional = locale.script ? locale.script === 'Hant'
          : code === 'yue' || ['TW','HK','MO'].includes(locale.region);
        code = traditional ? 'zh-TW' : 'zh-CN';
      }
      if (isLanguage(code)) return { code, tag: locale.baseName };
    } catch { /* Skip invalid entries and try the next browser preference. */ }
  }
  return { code: 'en', tag: 'en' };
}

export function chooseLanguage(preference, tags) {
  if (!isLanguage(preference)) return matchLanguage(tags);
  return { code: preference, tag: preference === 'pt' ? 'pt-BR' : preference };
}

export function headerLanguage(header = '') {
  const tags = String(header).split(',').map(piece => {
    const [tag, ...parts] = piece.trim().split(';');
    const q = parts.map(p => p.trim()).find(p => /^q=/i.test(p));
    return { tag, weight: q ? Number(q.slice(2)) : 1 };
  });
  return matchLanguage(tags.filter(p => p.weight > 0 && p.weight <= 1)
    .sort((a,b) => b.weight - a.weight).map(p => p.tag)).code;
}

export function translate(code, key, vars = {}) {
  const entries = isLanguage(code) ? translations[code] : translations.en;
  const template = Object.hasOwn(entries, key) ? entries[key] : entries.error;
  return template.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}

export function localFormats(tag) {
  const seconds = new Intl.NumberFormat(tag, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(tag, { style: 'percent' });
  const number = new Intl.NumberFormat(tag, { useGrouping: false });
  const date = new Intl.DateTimeFormat(tag, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const units = ['kilobyte','megabyte'].map(unit => new Intl.NumberFormat(tag, {
    style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 2
  }));
  return {
    time: value => seconds.format(value),
    date: value => date.format(value),
    n: value => number.format(value),
    progress: value => percent.format(value / 100),
    size: value => value >= 1e6 ? units[1].format(value / 1e6) : units[0].format(Math.ceil(value / 1000))
  };
}
