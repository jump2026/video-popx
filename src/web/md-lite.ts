/**
 * 模型 / 用户写的 markdown → HTML（agtMd）。原来长在 canvas.ts 里，2026-10-02 挪出来：
 * /skill/create 整页的「预览」也要它，两份抄本会走散。画布那边由 page.ts 拼在 CANVAS_JS 前面，
 * 整页由 home.ts 拼进它的脚本。依赖页面上已有的 esc()（两边的外壳都有）。
 * 名字还叫 agt*，是因为画布那头几十处调用都认这几个名字，换名不换行为没有意义。
 */
export const MD_LITE_JS = String.raw`
;
/*
 * 模型说话带 markdown。**粗体 / 行内 code / 列表 / 表格**四样都渲染
 * （agent-ui.md §5③），所以这四样我们都得渲染 —— 原来只认粗体，
 * 结果它写的表格在栏里是一堆竖线。
 *
 * 表格要有横向滚动容器，不然宽一点的行右半截直接被裁掉
 * （实测「BGM｜10s·低频鼓点+金属碰撞｜战斗高潮段·」后面就没了）。那是缺陷不是规格，
 * 我们给 .tw 套一层 overflow-x:auto。
 *
 * **顺序不能反 —— 先 esc 再替**，反过来就是把模型的输出当 HTML 执行。
 *
 * 反引号在这个文件里同样是禁忌（下面是一条 String.raw 模板串，多一个就把文件劈开），
 * 所以行内 code 和围栏的那三个反引号一律走 BQ 这个变量，正则也是拼出来的、不写字面量。
 */
const AGT_BQ = '\x60'
const AGT_FENCE = AGT_BQ + AGT_BQ + AGT_BQ
const AGT_CODE_RE = new RegExp(AGT_BQ + '([^' + AGT_BQ + ']+)' + AGT_BQ, 'g')

function agtInline(s) {
  return esc(String(s == null ? '' : s))
    .replace(AGT_CODE_RE, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<em>$1</em>')
}

const AGT_UL_RE = /^\s*[-*+]\s+(.*)$/
const AGT_OL_RE = /^\s*(\d+)[.)]\s+(.*)$/
const AGT_H_RE = /^\s*#{1,6}\s+(.*)$/
const AGT_TD_RE = /^\|[\s:|-]+\|$/

/*
 * 按内容缓存（2026-10-18：按 content 字符串 memo）。
 * 消息区虚拟化之后每次重画都要把视口里那几块的 HTML 拼出来比一比，同一段话反复解析是白干；
 * 淌字时最后那条每批都是新内容，那条照旧现解析。上限 400 条，满了按插入顺序扔最早的。
 */
const agtMdCache = new Map()
function agtMd(src) {
  const key = String(src == null ? '' : src)
  const hit = agtMdCache.get(key)
  if (hit !== undefined) return hit
  const html = agtMdRaw(key)
  if (agtMdCache.size >= 400) agtMdCache.delete(agtMdCache.keys().next().value)
  agtMdCache.set(key, html)
  return html
}

function agtMdRaw(src) {
  const lines = String(src == null ? '' : src).split('\n')
  const out = []
  let i = 0
  const cells = (s) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
  while (i < lines.length) {
    const ln = lines[i]
    // 围栏代码块
    if (ln.trim().slice(0, 3) === AGT_FENCE) {
      const buf = []
      i++
      while (i < lines.length && lines[i].trim().slice(0, 3) !== AGT_FENCE) { buf.push(lines[i]); i++ }
      i++
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>')
      continue
    }
    // 表格：这一行是 |…|，下一行是 |---|
    if (ln.trim().charAt(0) === '|' && i + 1 < lines.length && AGT_TD_RE.test(lines[i + 1].trim())) {
      const head = cells(ln)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().charAt(0) === '|') { rows.push(cells(lines[i])); i++ }
      out.push('<div class="tw"><table><tr>'
        + head.map((c) => '<th>' + agtInline(c) + '</th>').join('') + '</tr>'
        + rows.map((r) => '<tr>' + r.map((c) => '<td>' + agtInline(c) + '</td>').join('') + '</tr>').join('')
        + '</table></div>')
      continue
    }
    // 列表。有序无序各收一段，中途换种类就断开
    const isUl = AGT_UL_RE.test(ln)
    if (isUl || AGT_OL_RE.test(ln)) {
      const tag = isUl ? 'ul' : 'ol'
      const items = []
      for (;;) {
        if (i >= lines.length) break
        const u = AGT_UL_RE.exec(lines[i])
        const o = AGT_OL_RE.exec(lines[i])
        if (isUl && u) items.push(u[1])
        else if (!isUl && o) items.push(o[2])
        else break
        i++
      }
      out.push('<' + tag + '>' + items.map((t) => '<li>' + agtInline(t) + '</li>').join('') + '</' + tag + '>')
      continue
    }
    const h = AGT_H_RE.exec(ln)
    if (h) { out.push('<h4>' + agtInline(h[1]) + '</h4>'); i++; continue }
    if (!ln.trim()) { i++; continue }
    // 普通段落：连着的几行并成一段，行内换行落成 <br>
    /*
     * 竖线开头只在**下一行真是分隔线**时才让给表格 —— 跟上面表格分支同一个判据。
     * 2026-10-14 之前这儿见竖线就让：表头那行刚流进来、分隔线还没到（或者散文里有一行竖线开头），
     * 表格分支不认、段落这儿一行不收，i 不动，外层 while 永远转同一行，整页冻死。
     * 用户写剧本时撞上两次（分镜表），冻住记录抓到的现场是流到第 485 字、那一行只有一个竖线。
     * 底下那句 buf 为空就硬收一行，是给以后再加分支的人留的保险：每一圈至少前进一行。
     */
    const buf = []
    while (i < lines.length) {
      const t = lines[i]
      if (!t.trim()) break
      const table = t.trim().charAt(0) === '|' && i + 1 < lines.length && AGT_TD_RE.test(lines[i + 1].trim())
      if (buf.length && (table || AGT_UL_RE.test(t) || AGT_OL_RE.test(t)
        || AGT_H_RE.test(t) || t.trim().slice(0, 3) === AGT_FENCE)) break
      buf.push(t); i++
    }
    out.push('<p>' + buf.map(agtInline).join('<br>') + '</p>')
  }
  return out.join('')
}
`
