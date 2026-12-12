// iPhone のホーム画面から開いたときの起動画面（apple-touch-startup-image）を作る。
// 機種ごとに画面の大きさぴったりの画像が要るので、Playwright でページを撮って作り、
// index.html の <link> も書き換える。実行：npm run splash
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const outDir = fileURLToPath(new URL('../public/splash/', import.meta.url))
const indexPath = fileURLToPath(new URL('../index.html', import.meta.url))

// [CSS 上の幅, 高さ, 画素密度]（縦向きのみ）
const devices = [
  [440, 956, 3], // 16 Pro Max / 17 Pro Max
  [430, 932, 3], // 14 Pro Max / 15 Plus・Pro Max / 16 Plus
  [428, 926, 3], // 12・13 Pro Max / 14 Plus
  [420, 912, 3], // Air
  [414, 896, 3], // XS Max / 11 Pro Max
  [414, 896, 2], // XR / 11
  [414, 736, 3], // 6〜8 Plus
  [402, 874, 3], // 16 Pro / 17 / 17 Pro
  [393, 852, 3], // 14 Pro / 15 / 15 Pro / 16
  [390, 844, 3], // 12 / 13 / 14 / 16e
  [375, 812, 3], // X / XS / 11 Pro / 12 mini / 13 mini
  [375, 667, 2], // SE（第2・3世代）/ 6〜8
]

// アイコンを押すと iOS はアイコンを画面いっぱいに広げて開く。
// その続きとして、アイコンの青い面を画面に広げた起動画面にする。
// チェックは描かない：アプリが読み込まれたら index.html の #splash が同じ画面の上にチェックを描いてから消える。
// 色と「やること」の位置は index.html の #splash と揃えること。
// ダークモードは夜に眩しくないよう、同じ青を沈めた色にする。
const themes = {
  light: { bg: '#006EDB', name: 'rgba(255, 255, 255, 0.82)' },
  dark: { bg: '#0A2A4F', name: 'rgba(255, 255, 255, 0.72)' },
}

const page = (theme) => `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; background: ${theme.bg}; }
  body {
    position: relative;
    font-family: system-ui, -apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif;
  }
  .name {
    position: absolute; left: 0; right: 0; bottom: 84px; text-align: center;
    font-size: 15px; font-weight: 600; letter-spacing: 0.32em; padding-left: 0.32em;
    color: ${theme.name};
  }
</style></head><body><div class="name">やること</div></body></html>`

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch()
const links = []
for (const [name, theme] of Object.entries(themes)) {
  for (const [w, h, dpr] of devices) {
    const file = `splash-${w}x${h}@${dpr}x-${name}.png`
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr })
    const p = await ctx.newPage()
    await p.setContent(page(theme))
    await p.screenshot({ path: `${outDir}${file}` })
    await ctx.close()
    const scheme = name === 'dark' ? ' and (prefers-color-scheme: dark)' : ''
    links.push({
      dark: name === 'dark',
      tag: `    <link rel="apple-touch-startup-image" href="./splash/${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)${scheme}" />`,
    })
  }
}
await browser.close()

// ダークを先に並べる（色の指定に対応しない場合は、後ろのライトが使われる）
const tags = [...links.filter((l) => l.dark), ...links.filter((l) => !l.dark)].map((l) => l.tag).join('\n')
const START = '    <!-- splash:start（npm run splash で生成） -->'
const END = '    <!-- splash:end -->'
const html = readFileSync(indexPath, 'utf8')
const block = `${START}\n${tags}\n${END}`
const next = html.includes(START)
  ? html.replace(new RegExp(`${START}[\\s\\S]*${END}`), block)
  : html.replace('    <title>', `${block}\n    <title>`)
writeFileSync(indexPath, next)

console.log(`Splash images generated: ${links.length}`)
