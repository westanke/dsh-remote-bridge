/**
 * `qrcode` 的包根入口是 Node 版（`lib/index.js`，会引 `fs`/`stream`/`zlib`），
 * 打进浏览器会报 `require("fs") missed the module table`。
 * `lib/browser.js` 是同一个库的浏览器渲染入口（canvas/svg），没有 Node 内建依赖。
 * 上游 `@types/qrcode` 只声明了包根，这里补一个子路径声明。
 */
declare module 'qrcode/lib/browser' {
  import type QRCode from 'qrcode'
  const browser: typeof QRCode
  export = browser
}
