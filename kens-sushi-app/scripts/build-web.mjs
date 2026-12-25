// Builds www/ (what Capacitor puts inside the app) from the web game in game/:
//   game/kaiten.html  ->  www/index.html (page and styles) + www/game.js (the game's script)
//   game/fonts, game/music, app-config.js, src/bridge.js (bundled with its plugins and Firebase)
// KEN_RELEASE=1 (`npm run release`) switches the copied app-config.js to real ads.
// The game's script loads only after the bridge has restored the save, so the game always starts with it.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), WWW = join(ROOT, 'www');
const src = readFileSync(join(ROOT, 'game/kaiten.html'), 'utf8');

const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 1) throw new Error('expected the game to have exactly one <script>, found ' + scripts.length);
const title = (src.match(/<title>([^<]*)<\/title>/) || [, "Ken's Sushi"])[1];
const body = src
  .replace(scripts[0][0], '')
  .replace(/<title>[^<]*<\/title>/, '')
  .replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, '')   // fonts ship inside the app instead
  .replace(/<meta name="claude:[^>]*>\s*/g, '').replace(/[ \t]*<a [^>]*data-proto[^>]*>[^<]*<\/a>\n?/g, '');   // only for the web preview
const script = scripts[0][1].replace(' || window.claude;', ';');
if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(body)) throw new Error('the game still refers to Google Fonts');
if (/claude/i.test(body + script)) throw new Error('the app still has something in it that is only for the web preview');

rmSync(WWW, { recursive: true, force: true });
mkdirSync(WWW, { recursive: true });
// The same small reset the web preview wraps the game in, with the phone's safe areas (notch, home bar) kept clear.
// --sat/--sab/--sal/--sar hold the insets so the game can use them too (and the tests can stand in for a real iPhone).
const shell = ':root{color-scheme:light;box-sizing:border-box;--sat:env(safe-area-inset-top,0px);--sab:env(safe-area-inset-bottom,0px);--sal:env(safe-area-inset-left,0px);--sar:env(safe-area-inset-right,0px);padding:var(--sat) var(--sar) var(--sab) var(--sal)}' +
  'html{scroll-padding-top:var(--sat);-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}' +
  'body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000;overscroll-behavior:none}' +
  'img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}';
writeFileSync(join(WWW, 'index.html'),
  '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' +
  '<meta name="color-scheme" content="light">\n<title>' + title + '</title>\n' +
  '<link rel="stylesheet" href="fonts/fonts.css">\n<style>' + shell + '</style>\n</head><body>\n' + body.trim() + '\n' +
  '<script src="app-config.js"></script>\n<script src="bridge.js"></script>\n</body></html>\n');
writeFileSync(join(WWW, 'game.js'), script.trim() + '\n');
cpSync(join(ROOT, 'game/fonts'), join(WWW, 'fonts'), { recursive: true });
cpSync(join(ROOT, 'game/music'), join(WWW, 'music'), { recursive: true });
// `npm run release` builds the store version: real ads instead of Google's test ads. app-config.js itself keeps
// test: true, so ordinary builds (and TestFlight test builds) never show real ads by accident.
let cfg = readFileSync(join(ROOT, 'app-config.js'), 'utf8');
if (process.env.KEN_RELEASE === '1'){
  if ((cfg.match(/\btest: true,/g) || []).length !== 1) throw new Error('app-config.js: expected exactly one "test: true," (under admob)');
  cfg = cfg.replace(/\btest: true,/, 'test: false,');
}
writeFileSync(join(WWW, 'app-config.js'), cfg);
const realAds = /\btest: false,/.test(cfg);
await build({ entryPoints: [join(ROOT, 'src/bridge.js')], bundle: true, format: 'iife', target: ['es2020', 'safari15'], minify: true, outfile: join(WWW, 'bridge.js'), logLevel: 'warning', legalComments: 'linked' });
console.log('www/ built: index.html, game.js (' + Math.round(script.length / 1024) + ' KB), bridge.js, fonts, music');
console.log(realAds ? 'Ads: REAL ads. This is the build for the App Store.' : 'Ads: Google test ads. This is a test build (use `npm run release` for the App Store).');
if (realAds && /appStore: ''/.test(cfg)) console.log('Note: app-config.js has no App Store link yet, so the share text goes out without one.');
