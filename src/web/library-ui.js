/*
 * 资源库网格：首页 /library 和画布「角色库 › 公共角色」用的是同一份（web/library-js.ts 拼进两张页面）。
 * 纯 JS 文件、启动时读进来 —— 不进 String.raw 模板串，反引号和 ${ 随便写（CLAUDE.md 那条坑在这儿不咬人）。
 * 搜索函数（pinyinMap / prepareLibrary / searchLibrary）和国标读音表 PY_GB 由拼接那边放在同一个作用域里。
 *
 * 快，靠的是这几件，缺一件都会在几百张的时候露馅：
 *  1. 清单一次拿全（每条带一张 32 像素的占位小图，两百来字节），搜索在浏览器里做，敲一个键不发请求；
 *  2. 格子先铺占位小图当底，真图进视口前 600 像素才开始要，按格子宽 × 像素比从 256 / 512 / 1024 三档里挑（srcset）；
 *  3. 图按内容命名、永不改写，服务端给一年缓存 —— 第二次打开一张请求都不发；
 *  4. 搜索换顺序是挪已有的格子（按 id 复用），不重建 —— 已经出来的图不会闪；
 *  5. 屏外的格子 content-visibility:auto，浏览器不画；
 *  6. 大图预览先用格子里那张已经到手的小图撑满，再换 1024 / 2048 档；鼠标在格子上停一下就先去要，左右翻时预取前后两张。
 */
const PL = { data: null, loading: null, map: null, prepared: null, byId: new Map(), q: '', sel: new Set() }
const PL_TIERS = [256, 512, 1024]
const plTier = (id, w) => '/media/library/t/' + id + '-' + w + '.webp'
const plEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
/** 标亮：hl 是码点下标 */
const plMark = (text, hl) => {
  if (!hl || !hl.length) return plEsc(text)
  const on = new Set(hl)
  return Array.from(text).map((c, i) => (on.has(i) ? '<mark>' + plEsc(c) + '</mark>' : plEsc(c))).join('')
}
const PL_ICON = {
  q: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>',
  x: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  ck: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>',
  l: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>',
  r: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  dn: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3 7.5 3-3 3 3"/></svg>',
}

/** 清单只拿一次（画布上关了再开、切页签回来都不再要）；服务端带 ETag，刷新页面也只是一次 304 */
function plLoad() {
  if (PL.data) return Promise.resolve(PL.data)
  if (!PL.loading) {
    PL.loading = fetch('/api/library', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('资源库没拿到（' + r.status + '）'))))
      .then((d) => {
        PL.data = d
        PL.map = pinyinMap(d.py || '', pinyinMap(PY_GB))
        PL.prepared = prepareLibrary(d.items, PL.map)
        for (const x of d.items) PL.byId.set(x.id, x)
        return d
      })
      .catch((e) => { PL.loading = null; throw e })
  }
  return PL.loading
}

/** 预取一张（大图档）。只记 URL，同一张不重复要 */
const plWarm = new Set()
function plPrefetch(url) {
  if (plWarm.has(url)) return
  plWarm.add(url)
  const im = new Image()
  im.decoding = 'async'
  im.src = url
}

/**
 * 挂到 el 上。opts：
 *   mode     'canvas'（画布弹窗里，自己滚）/ 'page'（首页整页，跟着窗口滚）
 *   actions  [{ label, primary?, run(items, q), menu?(): Promise<[{label, run(items, q)}]> }]
 *   paths    () => 画布上已有的文件路径（Set），格子上标「已在画布」；每次重排取一次，不逐格去翻画布
 *   close    画布模式下 Esc 一路退到底时关窗
 */
function plMount(el, opts) {
  const page = opts.mode === 'page'
  el.innerHTML =
    '<div class="pl" data-mode="' + (page ? 'page' : 'canvas') + '" tabindex="-1">' +
      '<div class="pl-bar">' +
        '<label class="pl-q">' + PL_ICON.q +
          ("<input type=\"search\" placeholder=\"" + (window.popH?window.popH("library:search"):"搜角色、作品或拼音") + "\" autocomplete=\"off\" spellcheck=\"false\" aria-label=\"" + (window.popH?window.popH("workbench:search"):"搜索") + "\">") +
          ("<button type=\"button\" class=\"pl-qx\" aria-label=\"" + (window.popH?window.popH("workbench:clear"):"清空") + "\">") + PL_ICON.x + '</button></label>' +
        '<span class="pl-n"></span><span class="pl-sp"></span>' +
        '<button type="button" class="pl-all"></button>' +
      '</div>' +
      '<div class="pl-grid" role="list"></div>' +
      '<div class="pl-tip"></div>' +
      '<div class="pl-sel">' +
        ("<button type=\"button\" class=\"pl-ic pl-clr\" aria-label=\"" + (window.popH?window.popH("workbench:clearSelection"):"清空选择") + "\">") + PL_ICON.x + '</button>' +
        '<span class="pl-cnt"></span><span class="pl-sp"></span><span class="pl-acts"></span>' +
      '</div>' +
      ("<div class=\"pl-pv\" role=\"dialog\" aria-label=\"" + (window.popH?window.popH("workbench:preview"):"预览") + "\">") +
        '<div class="pl-stage"><img class="pl-big" alt="" decoding="async" draggable="false"></div>' +
        ("<button type=\"button\" class=\"pl-nav pl-prev\" aria-label=\"" + (window.popH?window.popH("workbench:previous"):"上一张") + "\">") + PL_ICON.l + '</button>' +
        ("<button type=\"button\" class=\"pl-nav pl-next\" aria-label=\"" + (window.popH?window.popH("workbench:next"):"下一张") + "\">") + PL_ICON.r + '</button>' +
        '<div class="pl-pbar">' +
          '<div class="pl-pt"><b></b><button type="button" class="pl-wk"></button></div>' +
          '<span class="pl-pi"></span><span class="pl-sp"></span>' +
          '<button type="button" class="pl-btn pl-pck"></button>' +
          '<span class="pl-pacts"></span>' +
          ("<button type=\"button\" class=\"pl-ic pl-px\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + PL_ICON.x + '</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  const root = el.querySelector('.pl'), grid = root.querySelector('.pl-grid'), input = root.querySelector('.pl-q input')
  const tip = root.querySelector('.pl-tip'), selBar = root.querySelector('.pl-sel'), pv = root.querySelector('.pl-pv')
  const big = pv.querySelector('.pl-big'), stage = pv.querySelector('.pl-stage')
  const scroller = page ? null : grid
  const cards = new Map()
  let hits = [], anchor = -1, cur = -1, sizes = '240px', dead = false

  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue
      io.unobserve(e.target)
      const img = e.target.querySelector('img'), id = e.target.dataset.id
      img.sizes = sizes
      img.srcset = PL_TIERS.map((w) => plTier(id, w) + ' ' + w + 'w').join(', ')
      // 缓存里本来就有的，同步就 complete 了：直接亮，不走淡入，免得翻回来的格子一张张闪
      if (img.complete && img.naturalWidth) e.target.classList.add('pl-ld', 'pl-now')
    }
  }, { root: scroller, rootMargin: '600px 0px' })

  function card(x) {
    let c = cards.get(x.id)
    if (c) return c
    c = document.createElement('div')
    c.className = 'pl-card'
    c.dataset.id = x.id
    c.setAttribute('role', 'listitem')
    c.innerHTML =
      '<div class="pl-pic" style="background-image:url(' + x.ph + ')">' +
        '<img alt="" decoding="async" draggable="false">' +
        ("<button type=\"button\" class=\"pl-ck\" aria-label=\"" + (window.popH?window.popH("workbench:select"):"选择") + "\">") + PL_ICON.ck + '</button>' +
        (opts.paths ? ("<span class=\"pl-tag\">" + (window.popH?window.popH("library:onCanvas"):"已在画布") + "</span>") : '') +
      '</div>' +
      '<div class="pl-nm"></div><button type="button" class="pl-wk"></button>'
    c.querySelector('img').addEventListener('load', () => c.classList.add('pl-ld'))
    c._hl = null
    cards.set(x.id, c)
    io.observe(c)
    return c
  }

  /** 按格子真实宽度定 sizes：浏览器拿它乘像素比在三档里挑。宽度变了才重写（重写会让放大的格子换更清楚那档） */
  const ro = new ResizeObserver(() => {
    const first = grid.querySelector('.pl-card')
    if (!first) return
    const next = Math.ceil(first.getBoundingClientRect().width) + 'px'
    if (next === sizes) return
    sizes = next
    for (const c of cards.values()) { const img = c.querySelector('img'); if (img.srcset) img.sizes = sizes }
  })
  ro.observe(grid)

  function paintSel() {
    const n = PL.sel.size
    selBar.classList.toggle('pl-on', n > 0 && !pv.classList.contains('pl-on'))
    root.classList.toggle('pl-picking', n > 0)
    selBar.querySelector('.pl-cnt').innerHTML = ((window.popH?window.popH("workbench:selected"):"已选") + " <b>") + n + '</b>'
    for (const [id, c] of cards) c.classList.toggle('pl-on', PL.sel.has(id))
    const all = hits.length > 0 && hits.every((h) => PL.sel.has(h.item.id))
    const allBtn = root.querySelector('.pl-all')
    allBtn.textContent = all ? ((window.popT?window.popT("workbench:deselectAll"):"取消全选")) : PL.q.trim() ? '全选 ' + hits.length : ((window.popT?window.popT("workbench:selectAll"):"全选"))
    allBtn.disabled = !hits.length
    if (pv.classList.contains('pl-on')) paintPreviewSel()
  }

  function render(scrollTop) {
    hits = searchLibrary(PL.prepared, PL.q, PL.map)
    const onCanvas = opts.paths ? opts.paths() : null
    const els = hits.map((h) => {
      const c = card(h.item)
      const key = h.hl[0].join(',') + '|' + h.hl[1].join(',')
      if (c._hl !== key) {
        c._hl = key
        c.querySelector('.pl-nm').innerHTML = plMark(h.item.name, h.hl[0])
        c.querySelector('.pl-wk').innerHTML = plMark(h.item.work, h.hl[1])
      }
      if (onCanvas) c.classList.toggle('pl-has', onCanvas.has(h.item.file))
      return c
    })
    /* 重排会把格子摘下来再插回去，焦点要是正在某颗勾选框上就掉到 body 了 —— 掉了以后 Esc 直接关窗、
       Delete 漏到画布上删卡（预演里真撞上过）。所以重排前焦点在里面，重排后收回到组件上 */
    const had = root.contains(document.activeElement)
    grid.replaceChildren(...els)
    if (had && !root.contains(document.activeElement)) root.focus({ preventScroll: true })
    const total = PL.data.items.length
    root.querySelector('.pl-n').textContent = PL.q.trim() ? hits.length + ' / ' + total : String(total)
    root.querySelector('.pl-q').classList.toggle('pl-has-q', !!PL.q)
    tip.textContent = hits.length ? '' : '没找到「' + PL.q.trim() + '」'
    tip.classList.toggle('pl-on', !hits.length)
    anchor = -1
    if (scrollTop) { if (page) { const top = root.getBoundingClientRect().top + scrollY; if (scrollY > top) scrollTo({ top }) } else grid.scrollTop = 0 }
    paintSel()
  }

  // 敲键合并到下一帧：连着打字只搜最后那一次
  let raf = 0
  const setQ = (q) => {
    PL.q = q
    if (input.value !== q) input.value = q
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => render(true))
  }
  input.addEventListener('input', () => setQ(input.value))
  root.querySelector('.pl-qx').addEventListener('click', () => { setQ(''); input.focus() })

  const toggle = (id) => { PL.sel.has(id) ? PL.sel.delete(id) : PL.sel.add(id); paintSel() }
  /** Shift：从上一次点的那格到这一格，全部选上（不反选） */
  const range = (i) => {
    if (anchor < 0) return toggle(hits[i].item.id)
    const [a, b] = anchor < i ? [anchor, i] : [i, anchor]
    for (let k = a; k <= b; k++) PL.sel.add(hits[k].item.id)
    paintSel()
  }
  const idxOf = (c) => hits.findIndex((h) => h.item.id === c.dataset.id)

  grid.addEventListener('click', (e) => {
    const c = e.target.closest('.pl-card')
    if (!c) return
    const i = idxOf(c)
    if (i < 0) return
    if (e.target.closest('.pl-wk')) return setQ(hits[i].item.work)
    if (e.shiftKey) { range(i); anchor = i; return }
    if (e.target.closest('.pl-ck') || e.metaKey || e.ctrlKey) { toggle(hits[i].item.id); anchor = i; return }
    open(i)
  })
  // 鼠标停一下就先把大图要回来：点开时已经在缓存里（触屏没有悬停，不走这条）
  let hov = 0
  grid.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return
    const c = e.target.closest('.pl-card')
    clearTimeout(hov)
    if (c) hov = setTimeout(() => plPrefetch(plTier(c.dataset.id, bigTier())), 150)
  })

  root.querySelector('.pl-all').addEventListener('click', () => {
    const all = hits.every((h) => PL.sel.has(h.item.id))
    for (const h of hits) all ? PL.sel.delete(h.item.id) : PL.sel.add(h.item.id)
    paintSel()
  })
  root.querySelector('.pl-clr').addEventListener('click', () => { PL.sel.clear(); paintSel() })

  /* ---- 动作 ---- */
  const chosen = () => [...PL.sel].map((id) => PL.byId.get(id)).filter(Boolean)
  /** fromSel：用的是勾选的那批（做完清掉勾选）；预览里只对眼前这一张，不动别的勾选 */
  async function act(a, items, fromSel) {
    if (!items.length) return
    const ok = await a.run(items, PL.q.trim())
    if (ok === false || dead) return
    if (fromSel) PL.sel.clear()
    closePreview()
    paintSel()
  }
  function actions(box, pick, fromSel) {
    box.innerHTML = ''
    for (const a of opts.actions || []) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'pl-btn' + (a.primary ? ' pl-pri' : '')
      b.innerHTML = plEsc(a.label) + (a.menu ? PL_ICON.dn : '')
      b.addEventListener('click', () => (a.menu ? menu(b, a, pick, fromSel) : act(a, pick(), fromSel)))
      box.appendChild(b)
    }
  }
  /** 「加入项目 ▾」那种：在按钮上方弹一列 */
  async function menu(btn, a, pick, fromSel) {
    const old = root.querySelector('.pl-menu')
    if (old) { old.remove(); if (old._for === btn) return }
    const m = document.createElement('div')
    m.className = 'pl-menu'
    m._for = btn
    m.innerHTML = ("<p class=\"pl-mt\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</p>")
    root.appendChild(m)
    // 整页模式下操作条是吸底的，菜单按视口摆（position:fixed）；画布弹窗里按 root 摆
    const place = () => {
      const r = btn.getBoundingClientRect(), base = page ? { left: 0, top: 0 } : root.getBoundingClientRect()
      m.style.left = Math.max(8, r.right - base.left - m.offsetWidth) + 'px'
      m.style.top = (r.top - base.top - m.offsetHeight - 6) + 'px'
    }
    if (page) addEventListener('scroll', () => m.remove(), { once: true, passive: true })
    place()
    let rows = []
    try { rows = await a.menu() } catch (err) { rows = [] }
    if (!m.isConnected) return
    m.innerHTML = rows.length ? '' : ("<p class=\"pl-mt\">" + (window.popH?window.popH("workbench:noProjects"):"还没有项目") + "</p>")
    for (const row of rows) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = row.label
      b.title = row.label
      b.addEventListener('click', () => { m.remove(); act(row, pick(), fromSel) })
      m.appendChild(b)
    }
    place()
  }
  actions(selBar.querySelector('.pl-acts'), chosen, true)
  actions(pv.querySelector('.pl-pacts'), () => (cur >= 0 ? [hits[cur].item] : []), false)
  document.addEventListener('pointerdown', function off(e) {
    if (dead) return document.removeEventListener('pointerdown', off, true)
    const m = root.querySelector('.pl-menu')
    if (m && !m.contains(e.target) && e.target !== m._for && !m._for.contains(e.target)) m.remove()
  }, true)

  /* ---- 预览 ---- */
  /** 大图要哪一档：预览区宽 × 像素比，够 1024 就 1024，不够上 2048（原图 2048 宽，再大没意义） */
  const bigTier = () => ((page ? innerWidth : (root.clientWidth || 1200)) * (devicePixelRatio || 1) <= 1100 ? 1024 : 2048)
  function open(i) {
    cur = i
    pv.classList.add('pl-on')
    selBar.classList.remove('pl-on')
    stage.classList.remove('pl-zoom')
    const x = hits[i].item, c = cards.get(x.id), small = c && c.querySelector('img')
    // 底：格子里已经到手的那张（没有就占位小图），大图来之前不空着
    stage.style.backgroundImage = 'url(' + (small && small.currentSrc && small.complete ? small.currentSrc : x.ph) + ')'
    big.classList.remove('pl-ld')
    big.onload = () => big.classList.add('pl-ld')
    big.src = plTier(x.id, bigTier())
    if (big.complete && big.naturalWidth) big.classList.add('pl-ld')
    pv.querySelector('.pl-pt b').innerHTML = plMark(x.name, hits[i].hl[0])
    pv.querySelector('.pl-pt .pl-wk').innerHTML = plMark(x.work, hits[i].hl[1])
    pv.querySelector('.pl-pi').textContent = (i + 1) + ' / ' + hits.length
    pv.querySelector('.pl-prev').disabled = i <= 0
    pv.querySelector('.pl-next').disabled = i >= hits.length - 1
    for (const k of [i + 1, i - 1]) if (hits[k]) plPrefetch(plTier(hits[k].item.id, bigTier()))
    paintPreviewSel()
    root.focus({ preventScroll: true })
  }
  function paintPreviewSel() {
    if (cur < 0 || !hits[cur]) return
    const on = PL.sel.has(hits[cur].item.id), b = pv.querySelector('.pl-pck')
    b.classList.toggle('pl-on', on)
    b.innerHTML = (on ? PL_ICON.ck + ((window.popT?window.popT("workbench:selected"):"已选")) : ((window.popT?window.popT("library:chosen"):"选中")))
  }
  function closePreview() {
    if (!pv.classList.contains('pl-on')) return false
    pv.classList.remove('pl-on')
    cur = -1
    paintSel()
    return true
  }
  pv.querySelector('.pl-px').addEventListener('click', closePreview)
  pv.querySelector('.pl-prev').addEventListener('click', () => cur > 0 && open(cur - 1))
  pv.querySelector('.pl-next').addEventListener('click', () => cur < hits.length - 1 && open(cur + 1))
  pv.querySelector('.pl-pck').addEventListener('click', () => cur >= 0 && toggle(hits[cur].item.id))
  pv.querySelector('.pl-pt .pl-wk').addEventListener('click', () => { const w = hits[cur] && hits[cur].item.work; closePreview(); if (w) setQ(w) })
  // 点图放大一倍看细节（设定板上的道具那几格很小），放大时跟着鼠标走；再点一下回去
  let swiped = 0
  stage.addEventListener('click', (e) => {
    if (Date.now() - swiped < 400) return
    if (e.target !== big) return closePreview()
    stage.classList.toggle('pl-zoom')
    origin(e)
  })
  const origin = (e) => {
    const r = big.getBoundingClientRect()
    big.style.transformOrigin = ((e.clientX - r.left) / r.width * 100) + '% ' + ((e.clientY - r.top) / r.height * 100) + '%'
  }
  stage.addEventListener('pointermove', (e) => { if (stage.classList.contains('pl-zoom') && e.target === big) origin(e) })
  /* 预览开着时滚轮别滚到背后的页面。不用 overflow:hidden 锁：首页文档很长，改一次 overflow 整份重排、卡一下
     （home.ts 抽屉那段注释里记过同一件事）；挡掉滚轮只是一个事件 */
  pv.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
  // 触屏左右划翻页（没放大时）
  let sx = null
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' && !stage.classList.contains('pl-zoom')) sx = e.clientX })
  stage.addEventListener('pointerup', (e) => {
    if (sx === null) return
    const d = e.clientX - sx
    sx = null
    if (Math.abs(d) > 48) { swiped = Date.now(); d < 0 ? cur < hits.length - 1 && open(cur + 1) : cur > 0 && open(cur - 1) }
  })

  /* ---- 键盘：画布模式下一个键都不往外漏（外面 Delete 会删画布上选中的卡）—— 挂在整个弹窗上，
     焦点在标题条的页签、关闭钮上时也拦得住。整页模式挂在 document 上：点过页面空白处焦点在 body，
     挂在 root 上就收不到了；顶栏那些输入框里的键不管 ---- */
  const host = page ? document : (el.closest('dialog') || root)
  const onKey = (e) => {
    if (dead) return
    if (!page) e.stopPropagation()
    if (page && e.target !== document.body && !root.contains(e.target)) return
    // 焦点在弹窗标题条上（页签、关闭钮）：只认 Esc，回车、空格留给那颗钮自己
    if (!page && !root.contains(e.target) && e.key !== 'Escape') return
    if (e.isComposing || e.keyCode === 229) return
    const typing = e.target === input
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') {
      e.preventDefault()
      const m = root.querySelector('.pl-menu')
      if (m) return m.remove()
      if (closePreview()) return
      if (PL.q) return setQ('')
      if (PL.sel.size) { PL.sel.clear(); return paintSel() }
      if (opts.close) opts.close()
      return
    }
    if (pv.classList.contains('pl-on') && !typing) {
      if (e.key === 'ArrowLeft' && cur > 0) { e.preventDefault(); return open(cur - 1) }
      if (e.key === 'ArrowRight' && cur < hits.length - 1) { e.preventDefault(); return open(cur + 1) }
      if (e.key === ' ') { e.preventDefault(); return toggle(hits[cur].item.id) }
      if (e.key === 'Enter') {
        e.preventDefault()
        const a = (opts.actions || []).find((x) => x.primary && !x.menu)
        return a && act(a, [hits[cur].item], false)
      }
      return
    }
    if (typing) {
      if (e.key === 'Enter' && hits.length) { e.preventDefault(); input.blur(); return open(0) }
      return
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); for (const h of hits) PL.sel.add(h.item.id); return paintSel() }
    if (e.key === 'Enter' && PL.sel.size) {
      const a = (opts.actions || []).find((x) => x.primary && !x.menu)
      if (a) { e.preventDefault(); return act(a, chosen(), true) }
    }
    // 不在输入框里直接打字 = 搜（「/」也行）
    if (e.key === '/' || (e.key.length === 1 && !mod && !e.altKey && e.key !== ' ')) {
      if (e.key === '/') e.preventDefault()
      input.focus()
    }
  }
  host.addEventListener('keydown', onKey)

  const ready = plLoad().then(() => {
    if (dead) return
    input.value = PL.q
    render(false)
    if (!page || !matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true })
  }).catch((err) => {
    tip.textContent = err.message || ((window.popT?window.popT("library:loadFailed"):"资源库没拿到"))
    tip.classList.add('pl-on')
  })

  return {
    ready,
    /** 弹窗关了 / 换页签了：停掉观察器，状态（搜的词、选了哪几张）留在 PL 里，下次打开接着用 */
    destroy() { dead = true; io.disconnect(); ro.disconnect(); cancelAnimationFrame(raf); host.removeEventListener('keydown', onKey) },
    refresh() { if (PL.data && !dead) render(false) },
  }
}

window.PopLib = {
  mount: plMount,
  /** 按 id 取条目（首页交接到画布那一下用）：清单没拿过就先拿 */
  items: (ids) => plLoad().then(() => ids.map((id) => PL.byId.get(id)).filter(Boolean)),
}
