(function () {
  var R = function (e) { var r = e.getBoundingClientRect()
    return [Math.round(r.width*10)/10, Math.round(r.height*10)/10,
            Math.round(r.left*10)/10, Math.round(r.top*10)/10] }
  var TXT = function (e) { return (e.textContent || '').trim().slice(0, 40) }
  var CLS = function (e) { return String((e.className && e.className.baseVal) || e.className || '') }

  /* 点资产行。走 .click() 不走 tap：tap 按坐标点、命中测试会偏（CLAUDE.md 那条）。
     写闸挂着，点下去的写请求会被假 200 掉。 */
  window.__点行 = function (i) {
    var p = window.__板(); if (!p) return '没板'
    var 行 = [].slice.call(p.querySelectorAll('[class*="group/asset"], [draggable=true]'))
      .filter(function (e) { var r = e.getBoundingClientRect(); return r.height > 28 && r.height < 70 })
    if (!行.length) return '找不到资产行'
    var e = 行[Math.min(i || 0, 行.length - 1)]
    var b = e.querySelector('button,[role=button]') || e
    b.click()
    return '点了第 ' + (i||0) + ' 行「' + TXT(e) + '」 ' + R(e).join(',') + '（共 ' + 行.length + ' 行）'
  }

  /* 预览卡：判据是**卡上那两颗钮的文字**，不是「有没有图」——
     上一趟拿「有 img」当判据，画布上每个图片节点都命中，捞回来一堆噪音。 */
  window.__卡 = function (tag) {
    try {
      var 层 = [].slice.call(document.querySelectorAll('body *')).filter(function (e) {
        var c = getComputedStyle(e), r = e.getBoundingClientRect(), t = e.textContent || ''
        return r.width > 150 && r.width < 520 && r.height > 100 && r.height < 700
          && c.display !== 'none' && c.visibility !== 'hidden' && Number(c.opacity) > 0
          && /应用到\s*Agent/.test(t) && /发送到画布/.test(t)
          && !/react-flow__node/.test(CLS(e)) })
      /* 取最里面那层（外层容器也含这两个词）。
         **但图不在这一层** —— 第一趟就栽在这儿：内层只有名字/日期/两颗钮，
         media 数组是空的，图在它上面那一级。所以命中之后往上补两级父节点一起报。 */
      层 = 层.filter(function (e) { return !层.some(function (o) { return o !== e && e.contains(o) }) })
      var 全 = []
      层.slice(0, 1).forEach(function (e) {
        var up = e
        for (var k = 0; k < 4 && up; k++) { 全.push(up); up = up.parentElement }
      })
      层 = 全
      return JSON.stringify({ tag: tag, 视口: [innerWidth, innerHeight], 张数: 层.length,
        卡: 层.slice(0, 4).map(function (p) { var c = getComputedStyle(p)
          return { 盒: R(p), 位: c.position, z: c.zIndex, 底: c.backgroundColor, 圆: c.borderRadius,
            内距: c.padding, 隙: c.gap, 边: c.borderWidth + ' ' + c.borderColor,
            影: c.boxShadow.slice(0, 70), 糊: c.backdropFilter, 类: CLS(p).slice(0, 70),
            媒体: [].slice.call(p.querySelectorAll('img,video')).map(function (m) { var mc = getComputedStyle(m)
              return { 签: m.tagName, 盒: R(m), 填: mc.objectFit, 圆: mc.borderRadius, 底: mc.backgroundColor,
                       src: (m.currentSrc || m.src || '').slice(-130),
                       poster: (m.getAttribute('poster') || '').slice(-130),
                       预载: m.getAttribute('preload') || '', 控件: m.hasAttribute('controls') } }),
            钮: [].slice.call(p.querySelectorAll('button,[role=button]')).map(function (b) { var bc = getComputedStyle(b)
              return { 字: TXT(b), 标: b.getAttribute('aria-label') || '', t: b.getAttribute('data-testid')||'',
                       盒: R(b), 底: bc.backgroundColor, 色: bc.color, 圆: bc.borderRadius,
                       号: bc.fontSize + '/' + bc.fontWeight, 内距: bc.padding,
                       边: bc.borderWidth + ' ' + bc.borderColor, 类: CLS(b).slice(0, 46) } }),
            叶: [].slice.call(p.querySelectorAll('*')).filter(function (e) {
              return e.children.length === 0 && (e.textContent || '').trim() })
              .slice(0, 14).map(function (e) { var ec = getComputedStyle(e)
                return { 字: TXT(e), 盒: R(e), 色: ec.color, 号: ec.fontSize + '/' + ec.fontWeight } }) } }) })
    } catch (err) { return JSON.stringify({ tag: tag, 出错: String(err).slice(0, 200) }) }
  }

  /* 选中态：点完之后那一行自己长什么样（底色/边框有没有变） */
  window.__选 = function (tag) {
    try {
      var p = window.__板(); if (!p) return JSON.stringify({tag:tag, 板:'没开'})
      var 行 = [].slice.call(p.querySelectorAll('[class*="group/asset"], [draggable=true]'))
        .filter(function (e) { var r = e.getBoundingClientRect(); return r.height > 28 && r.height < 70 })
      return JSON.stringify({ tag: tag, 行数: 行.length, 行: 行.slice(0,3).map(function (e) {
        var c = getComputedStyle(e)
        return { 字: TXT(e), 盒: R(e), 底: c.backgroundColor, 边: c.borderWidth + ' ' + c.borderColor,
                 圆: c.borderRadius, 类: CLS(e).slice(0, 80) } }) })
    } catch (err) { return JSON.stringify({ tag: tag, 出错: String(err).slice(0,200) }) }
  }
  return '单击探针就位（点行/卡/选）'
})()
