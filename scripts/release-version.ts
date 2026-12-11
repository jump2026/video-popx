#!/usr/bin/env node
/*
 * 打印本机工作区的 RELEASE_VERSION（src/release.ts 对整棵源码树算的 sha256 前 16 位）。
 * 拿它和公网 `curl https://video.host.popx.com/api/release` 回的 version 比：
 * 一样 = 线上跑的就是本机这份代码；不一样 = 还没发、或发了没起来。
 * ship.ts 内部用的就是这一对比较，这个脚本只是把它单独抽出来给人手查。
 */
import { RELEASE_VERSION } from '../src/release.ts'
console.log(RELEASE_VERSION)
