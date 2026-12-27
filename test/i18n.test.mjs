import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languages, translations } from '../public/languages.js';
import {
  chooseLanguage, headerLanguage, isLanguage, localFormats, matchLanguage, translate
} from '../public/i18n.js';

test('browser preferences match in order, preserving the regional format', () => {
  assert.deepEqual(matchLanguage(['xx', 'fr-CA', 'en-US']), { code:'fr', tag:'fr-CA' });
  assert.deepEqual(matchLanguage(['PT_br']), { code:'pt', tag:'pt-BR' });
  assert.deepEqual(matchLanguage(['en-GB', 'de']), { code:'en', tag:'en-GB' });
  assert.equal(matchLanguage(['invalid_locale_value', null, 'ja-JP']).code, 'ja');
  assert.equal(matchLanguage(['fa', 'pl-PL']).code, 'en');
  assert.equal(matchLanguage([]).code, 'en');
  for (const code of Object.keys(languages)) assert.equal(matchLanguage([code]).code, code);
});

test('Chinese script is preferred over region, including Hong Kong and Macao', () => {
  for (const tag of ['zh', 'zh-CN','zh-SG','zh-Hans-TW','zh-Hans-HK'])
    assert.equal(matchLanguage([tag]).code, 'zh-CN', tag);
  for (const tag of ['zh-Hant','zh-Hant-CN','zh-TW','zh-HK','zh_MO','yue-HK'])
    assert.equal(matchLanguage([tag]).code, 'zh-TW', tag);
});

test('explicit choices override detection, automatic mode follows changes', () => {
  assert.equal(chooseLanguage('ar', ['zh-CN']).code, 'ar');
  assert.equal(chooseLanguage('auto', ['zh-CN']).code, 'zh-CN');
  assert.equal(chooseLanguage('auto', ['ko-KR']).code, 'ko');
  for (const stored of ['auto','__proto__','constructor','not available', null]) {
    assert.equal(isLanguage(stored), false);
    assert.equal(chooseLanguage(stored, ['es-MX']).code, 'es');
  }
});

test('Accept-Language respects priorities, invalid weights, ties and exclusions', () => {
  assert.equal(headerLanguage('fr-CA;q=0.5, ja-JP;q=0.9, zh-HK;q=0.3'), 'ja');
  assert.equal(headerLanguage('fr;q=0, de;q=bad, zh-HK;q=.8, en;q=.8'), 'zh-TW');
  assert.equal(headerLanguage('*,it-IT;q=0.4'), 'it');
  assert.equal(headerLanguage(), 'en');
});

test('all locales contain every UI string with matching placeholders', () => {
  const slots = text => (text.match(/\{\w+\}/g) || []).sort();
  assert.deepEqual(Object.keys(translations).sort(),Object.keys(languages).sort());
  for (const [code, entries] of Object.entries(translations)) {
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(translations.en).sort(), code);
    for (const [key,value] of Object.entries(entries)) {
      assert.ok(value.trim(),code+' '+key);
      assert.deepEqual(slots(value), slots(translations.en[key]), code+' '+key);
      assert.doesNotMatch(translate(code, key, { x:'X', n:2, format:'GIF' }), /[{}]|undefined/);
    }
    assert.match(translate(code, 'download', { format: 'MP4' }), /MP4/);
    assert.equal(translate(code,'unknown'),entries.error);
  }
});

test('file sizes, duration, progress and history dates use the selected locale', () => {
  for (const code of Object.keys(languages)) {
    const fmt = localFormats(chooseLanguage(code, []).tag);
    for (const label of [fmt.n(720),fmt.time(4.25),fmt.progress(61),fmt.size(9612),
      fmt.size(1423000),fmt.date(Date.UTC(2026,10,15,14,17))]) {
      assert.ok(label.length > 0);
      assert.doesNotMatch(label, /NaN|undefined|Invalid Date/);
    }
  }
  assert.match(localFormats('fr-FR').size(1432111), /1,43/);
  assert.match(localFormats('en-US').size(1432111), /1\.43/);
});
