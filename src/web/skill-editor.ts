/**
 * Skill 编辑器（画布「编辑 Skill」弹窗 + /skill/create 整页共用一份）。2026-10-02 从 canvas.ts 挪出来。
 * 画布那边 page.ts 把 SKILL_EDITOR_CSS 拼在 CANVAS_CSS 前、SKILL_EDITOR_JS 拼在 CANVAS_JS 前；整页由 home.ts 拼。
 * 两段都是 String.raw 模板串：里面不许出现反引号和插值（同 canvas.ts 的规矩，check-tpl 会查）。
 */
export const SKILL_EDITOR_CSS = String.raw`
  /* 「编辑 Skill」弹窗 / 整页（agtSkEditOpen）。:is(#agse,#sep) 那几条两种摆法共用，#agse / #agseo 开头的只管弹窗外框。
     弹窗：min(920px,92vw)×86vh、r16、遮罩 60% 黑 + 模糊 12（同画布别的弹窗）；
     头 px20 pt16 pb12、标题 16/500；体 px20 pb16 间距 16；输入 h40 r8 白 10% 底；内容编辑区 380 高、左 220 文件树；底栏 0.5px 线、钮 h32 r8 13/500 */
  #agse,#agseo{position:fixed;inset:0;z-index:1220;display:flex;align-items:center;justify-content:center;
    background:rgba(0,0,0,.6);backdrop-filter:blur(12px)}
  #agseo{z-index:1230}
  #agse section,#agseo section{display:flex;flex-direction:column;width:min(920px,92vw);height:86vh;overflow:hidden;box-sizing:border-box;
    border:.5px solid var(--c363636);border-radius:16px;background:var(--c262626);color:var(--cf7f7f7)}
  #agseo section{width:min(1000px,90vw);height:80vh;max-height:760px}
  #agse header,#agseo header{display:flex;align-items:center;gap:8px;padding:16px 20px 12px;flex:none}
  #agse header b,#agseo header b{flex:1;font-size:16px;font-weight:500}
  #agse .se-x,#agseo .se-x{display:flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:none;color:var(--cf7f7f7);cursor:pointer}
  #agse .se-x:hover,#agseo .se-x:hover{background:var(--cffffff1a)}
  #agse .se-x svg,#agseo .se-x svg{width:16px;height:16px}
  #agse .se-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:16px;padding:0 20px 16px}
  :is(#agse,#sep) .se-f{position:relative;display:flex;flex-direction:column;gap:6px}
  :is(#agse,#sep) .se-lb{font-size:13px;color:var(--cffffffd9)}
  :is(#agse,#sep) .se-lb i{margin-left:2px;font-style:normal;color:var(--cffb4a2)}
  :is(#agse,#sep) input,:is(#agse,#sep) textarea,:is(#agse,#sep) select{box-sizing:border-box;width:100%;padding:0 12px;border:1px solid transparent;border-radius:8px;
    background:var(--cffffff1a);color:var(--cf7f7f7);font:inherit;font-size:14px;outline:none}
  :is(#agse,#sep) input,:is(#agse,#sep) select{height:40px}
  :is(#agse,#sep) textarea{padding:8px 12px;line-height:20px;resize:vertical}
  :is(#agse,#sep) input::placeholder,:is(#agse,#sep) textarea::placeholder{color:var(--c919191)}
  :is(#agse,#sep) .bad{border-color:#f76560}
  :is(#agse,#sep) .se-ct{position:absolute;right:8px;top:0;font-size:12px;color:var(--c6b6b6b)}
  :is(#agse,#sep) .se-err{font-size:12px;color:#f76560}
  :is(#agse,#sep) .se-ed{display:flex;flex-direction:column;border:1px solid var(--cffffff1a);border-radius:8px;overflow:hidden}
  :is(#agse,#sep) .se-tb{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--cffffff1a)}
  :is(#agse,#sep) .se-tb button{height:26px;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--cffffffaa);font-size:12px;cursor:pointer}
  :is(#agse,#sep) .se-tb button:hover{background:var(--cffffff1a);color:var(--cf7f7f7)}
  :is(#agse,#sep) .se-seg{display:flex;gap:2px;padding:2px;border-radius:8px;background:var(--cffffff0a)}
  :is(#agse,#sep) .se-seg button.on{background:var(--cffffff1a);color:var(--cf7f7f7)}
  :is(#agse,#sep) .se-sp{flex:1}
  :is(#agse,#sep) .se-main{display:flex;height:380px}
  #agse section.big .se-main{height:62vh}
  :is(#agse,#sep) .se-tree{flex:none;width:220px;overflow-y:auto;padding:6px;box-sizing:border-box;border-right:1px solid var(--cffffff1a)}
  :is(#agse,#sep) .se-file{display:flex;align-items:center;gap:4px;padding:5px 8px;border-radius:6px;font-size:12px;cursor:pointer;color:var(--cffffffaa)}
  :is(#agse,#sep) .se-file span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  :is(#agse,#sep) .se-file.on,:is(#agse,#sep) .se-file:hover{background:var(--cffffff1a);color:var(--cf7f7f7)}
  :is(#agse,#sep) .se-file em{font-style:normal;font-size:11px}
  :is(#agse,#sep) .se-file em.add{color:#7fdc9a}
  :is(#agse,#sep) .se-file em.del{color:#f76560}
  :is(#agse,#sep) .se-file button{display:none;width:18px;height:18px;padding:0;border:0;background:none;color:inherit;cursor:pointer}
  :is(#agse,#sep) .se-file:hover button{display:flex;align-items:center;justify-content:center}
  :is(#agse,#sep) .se-file button svg{width:12px;height:12px}
  :is(#agse,#sep) .se-addf{width:100%;margin-top:4px;padding:5px 8px;border:0;border-radius:6px;background:none;color:var(--c919191);font-size:12px;text-align:left;cursor:pointer}
  :is(#agse,#sep) .se-addf:hover{background:var(--cffffff1a)}
  :is(#agse,#sep) .se-pane{flex:1;min-width:0;display:flex}
  :is(#agse,#sep) .se-code{flex:1;height:100%;border:0;border-radius:0;background:none;padding:10px 12px;font-family:ui-monospace,Menlo,monospace;font-size:13px;line-height:20px;resize:none}
  :is(#agse,#sep) .se-pv,#agseo .se-pv{flex:1;overflow-y:auto;padding:10px 14px;font-size:14px;line-height:1.6}
  #agseo .se-pv{padding:0 20px}
  :is(#agse,#sep) .se-nil{color:var(--c919191)}
  :is(#agse,#sep) .se-df{flex:1;overflow:auto;padding:6px 0;font-family:ui-monospace,Menlo,monospace;font-size:12px;line-height:19px}
  :is(#agse,#sep) .se-dl{white-space:pre-wrap;padding:0 10px}
  :is(#agse,#sep) .se-dl b{display:inline-block;width:14px;font-weight:400;color:var(--c6b6b6b)}
  :is(#agse,#sep) .se-dl.add{background:rgba(127,220,154,.12)}
  :is(#agse,#sep) .se-dl.del{background:rgba(247,101,96,.12)}
  #agse footer,#agseo footer{display:flex;justify-content:flex-end;gap:8px;flex:none;padding:12px 20px;border-top:.5px solid var(--cffffff14)}
  #agse footer button,#agseo footer button{height:32px;padding:0 14px;border:0;border-radius:8px;background:var(--cffffff1a);color:var(--cf7f7f7);font-size:13px;font-weight:500;cursor:pointer}
  #agse footer button:hover,#agseo footer button:hover{background:var(--cffffff29)}
  #agse footer .go,#agseo footer .go{background:var(--cf7f7f7);color:var(--c171717)}
  #agse footer .go:hover,#agseo footer .go:hover{opacity:.9;background:var(--cf7f7f7)}

  /* 封面那一格：160×90（16:9）r8；空的虚线边 + 白 10% 底 + 加号 20，悬停边和字变亮；
     传着是实线边 + 转圈；有图铺满（object-cover），悬停盖一层黑 20%、右上一颗「替换」（黑 60% 底、r4、12px） */
  :is(#agse,#sep) .se-cv{position:relative;display:flex;align-items:center;justify-content:center;width:160px;height:90px;flex:none;box-sizing:border-box;
    padding:0;border:1px dashed var(--c525252);border-radius:8px;background:var(--cffffff1a);color:var(--c919191);overflow:hidden;cursor:pointer}
  :is(#agse,#sep) .se-cv:hover{border-color:var(--cf7f7f7);color:var(--cf7f7f7)}
  :is(#agse,#sep) .se-cv svg{width:20px;height:20px}
  :is(#agse,#sep) .se-cv.busy,:is(#agse,#sep) .se-cv.has{border-style:solid;cursor:default}
  :is(#agse,#sep) .se-cv.has{border-color:var(--c525252)}
  :is(#agse,#sep) .se-cv img{width:100%;height:100%;object-fit:cover;display:block}
  :is(#agse,#sep) .se-cv.has button{position:absolute;top:6px;right:6px;display:flex;align-items:center;gap:4px;height:auto;padding:2px 6px;border:0;border-radius:4px;
    background:rgba(0,0,0,.6);color:#fff;font-size:12px;opacity:0;transition:opacity .15s;cursor:pointer}
  :is(#agse,#sep) .se-cv.has:hover{background:rgba(0,0,0,.2)}
  :is(#agse,#sep) .se-cv.has:hover button{opacity:1}
  :is(#agse,#sep) .se-cv.has:hover img{opacity:.8}
  :is(#agse,#sep) .se-cv.has button svg{width:10px;height:10px}
  :is(#agse,#sep) .se-spin{width:20px;height:20px;box-sizing:border-box;border:2px solid var(--cffffff29);border-top-color:var(--c919191);border-radius:50%;animation:se-spin .8s linear infinite}
  @keyframes se-spin{to{transform:rotate(360deg)}}
  :is(#agse,#sep) .se-code::placeholder{color:var(--c6b6b6b)}
  /* 整页那种（/skill/create）：内容一列 800 宽居中；
     顶上一行粘在顶栏下面：标题 18/500 + 右边「保存」58×32 r8 白底黑字 13/500，下边 1px 线，pt12 pb16；
     字段之间 20、标签 14px、标签和框之间 8；内容区「目录」220 和编辑区之间 8，两块各自带边 r8、380 高；
     工具条挪到「Skill 内容」那一行的右边；页面底下留 64 */
  #sep{width:100%;max-width:800px;margin:0 auto;padding-bottom:64px}
  #sep .se-ph{position:sticky;top:50px;z-index:5;display:flex;align-items:center;justify-content:space-between;padding:12px 0 16px;margin-bottom:24px;
    border-bottom:1px solid var(--c363636);background:var(--c161616)}
  #sep .se-ph b{font-size:18px;font-weight:500;line-height:28px}
  #sep .se-ph .go{height:32px;padding:0 16px;border:0;border-radius:8px;background:var(--cf7f7f7);color:var(--c171717);font-size:13px;font-weight:500;cursor:pointer}
  #sep .se-ph .go:hover{opacity:.9}
  #sep .se-ph .go:disabled{opacity:.5;cursor:default}
  #sep .se-body{display:flex;flex-direction:column;gap:20px}
  #sep .se-f{gap:8px}
  #sep .se-lb{font-size:14px;line-height:22px;color:var(--cf7f7f7)}
  #sep textarea{min-height:100px}
  #sep .se-ed{border:0;border-radius:0;overflow:visible}
  #sep .se-tb{position:absolute;top:-3px;right:0;padding:0;border:0}
  #sep .se-main{gap:8px;height:380px}
  #sep .se-pg.big .se-main{height:70vh}
  #sep .se-tree{border:1px solid var(--cffffff1a);border-radius:8px;padding:9px 8px}
  #sep .se-pane{border-radius:8px;background:var(--cffffff1a);overflow:hidden}
  #sep .se-ct{top:2px}
`

export const SKILL_EDITOR_JS = String.raw`
;
/*
 * Skill 编辑器：画布里的「编辑 Skill」弹窗和 /skill/create 整页共用这一份（2026-10-02 从 canvas.ts 挪出来）。
 * 一个组件两种摆法："page" / "modal"。
 * 开法（opt.mode）：draft = 草稿卡上的「编辑」（保存 = 写草稿 + 存成正式的；「改动」比的是线上那一版）；
 * skill = 已保存的那条（保存 = 改它）；import = 新建（空白，上传 .md / 文件夹）。
 * opt.layout：'modal'（默认，挂在 body 上 —— #agt 有 transform）/ 'page'（画进页面上的 #sep，整页那种：
 * 顶上一行标题 + 保存、没有关闭和另存为）。
 * 字段和上限：名称 24、介绍 30、三栏各 200、每份文件 20000、最多 50 份、根上 SKILL.md 必须有；
 * 封面选填，只有图片 / 视频类型才有那一格，图 10MB 以内。
 * 依赖页面上已有的 $ / esc / api / toast（画布和首页外壳都有）和 md-lite.ts 的 agtMd。
 * 存完要清的缓存由调用方在 onSaved 里清 —— 这一份不认识画布里的变量。
 */
const SE_X = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'
const SE_PLUS = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>'
const SE_UP = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8.5V2.5M3.5 5L6 2.5 8.5 5M2 10h8"/></svg>'
const SE_COVER_TYPES = ['image', 'video']
const SE_COVER_MAX = 10 * 1024 * 1024
const AGT_SE_LIM = { name: 24, description: 30, field: 200, file: 20000, files: 50 }
let agtSe = null  // { mode, layout, draftId, skillId, onSaved, c: SkillTextContent, files: [{path,content}], cur, view, online, dirty, coverBusy }
async function agtSkEditOpen(opt) {
  let c = { name: '', description: '', useScenario: '', inputType: '', outputContent: '', resultType: 'image', markdown: '', files: [], cover: null }
  let online = null
  try {
    if (opt.mode === 'draft') {
      const r = await api('/skill-drafts/' + encodeURIComponent(opt.draftId))
      c = { ...c, ...(r.draft.content || {}) }
      online = r.online
    } else if (opt.mode === 'skill') {
      const r = await api('/skills/' + encodeURIComponent(opt.skillId))
      c = { ...c, ...(r.content || {}) }
    }
  } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  const files = [{ path: 'SKILL.md', content: c.markdown || '' }].concat((c.files || []).map((f) => ({ path: f.path, content: f.content })))
  agtSe = { layout: 'modal', ...opt, c, files, cur: 0, view: opt.mode === 'draft' && online ? 'diff' : 'code', online, dirty: false, big: false, errs: {}, coverBusy: false }
  agtSeDraw()
}
function agtSeOnlineOf(path) {
  const o = agtSe.online
  if (!o) return null
  if (path === 'SKILL.md') return o.markdown || ''
  const f = (o.files || []).find((x) => x.path === path)
  return f ? f.content : null
}
/* 逐行比（最长公共子序列）。文件最多 20000 字，行数到不了要讲究算法的地步 */
function agtSeDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length
  if (n * m > 400000) return [{ t: '=', s: '（文件太长，不逐行比了）' }]
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out = []
  let i = 0, j = 0
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ t: '=', s: A[i] }); i++; j++ }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', s: A[i++] })
    else out.push({ t: '+', s: B[j++] })
  }
  while (i < n) out.push({ t: '-', s: A[i++] })
  while (j < m) out.push({ t: '+', s: B[j++] })
  return out
}
function agtSeField(key, label, max, area, ph) {
  const v = agtSe.c[key] || ''
  const err = agtSe.errs[key]
  return '<label class="se-f"><span class="se-lb">' + esc(label) + '<i>*</i></span>'
    + (area ? '<textarea rows="3" data-se-k="' + key + '" maxlength="' + max + '" placeholder="' + esc(ph) + '"' + (err ? ' class="bad"' : '') + '>' + esc(v) + '</textarea>'
      : '<input data-se-k="' + key + '" maxlength="' + max + '" placeholder="' + esc(ph) + '" value="' + esc(v) + '"' + (err ? ' class="bad"' : '') + '>')
    + '<span class="se-ct">' + v.length + '/' + max + '</span>' + (err ? '<span class="se-err">' + esc(err) + '</span>' : '') + '</label>'
}
function agtSeBody() {
  const f = agtSe.files[agtSe.cur] || agtSe.files[0]
  if (agtSe.view === 'preview') return '<div class="se-pv">' + (f.content.trim() ? agtMd(f.content) : ("<p class=\"se-nil\">" + (window.popH?window.popH("workflow:fileIsEmpty"):"这份文件是空的") + "</p>")) + '</div>'
  if (agtSe.view === 'diff') {
    const old = agtSeOnlineOf(f.path)
    if (old === null) return '<div class="se-pv"><p class="se-nil">线上那一版没有这份文件（新加的）</p></div>'
    const d = agtSeDiff(old, f.content)
    if (!d.some((x) => x.t !== '=')) return '<div class="se-pv"><p class="se-nil">跟已保存的那一版一样，没有改动</p></div>'
    return '<div class="se-df">' + d.map((x) => '<div class="se-dl ' + (x.t === '+' ? 'add' : x.t === '-' ? 'del' : '') + '"><b>' + (x.t === '=' ? ' ' : x.t) + '</b>' + esc(x.s) + '</div>').join('') + '</div>'
  }
  const ph = agtSe.cur === 0 ? '写这条 Skill 的说明，或者上传一份 SKILL.md 直接替换。\n\n可以照这个骨架写：\n## 用来做什么\n## 要给它什么\n## 它怎么做（你在意的环节和要求）\n## 交出什么\n## 什么时候停下来问你' : ''
  return '<textarea class="se-code" data-se-file spellcheck="false" maxlength="' + AGT_SE_LIM.file + '" placeholder="' + esc(ph) + '">' + esc(f.content) + '</textarea>'
}
/* 封面那一格：空的是 160×90 虚线框 + 加号；传着转圈；有图铺满、悬停右上一颗「替换」。没有删除钮 */
function agtSeCoverHtml() {
  const S = agtSe
  if (!SE_COVER_TYPES.includes(S.c.resultType)) return ''
  const src = S.c.cover ? (String(S.c.cover).startsWith('/') || /^https?:/.test(S.c.cover) ? S.c.cover : '/media/' + S.c.cover) : ''
  const box = S.coverBusy ? '<div class="se-cv busy"><span class="se-spin"></span></div>'
    : src ? '<div class="se-cv has"><img src="' + esc(src) + '" alt=""><button data-se="cover">' + SE_UP + '替换</button></div>'
      : '<button class="se-cv" data-se="cover" aria-label="上传封面">' + SE_PLUS + '</button>'
  return '<div class="se-f"><span class="se-lb">封面（选填）</span>' + box + '</div>'
}
function agtSeDraw() {
  const S = agtSe, f = S.files[S.cur] || S.files[0]
  const page = S.layout === 'page'
  let el = page ? $('#sep') : $('#agse')
  if (!el) { el = document.createElement('div'); el.id = 'agse'; document.body.appendChild(el) }
  const counts = (path) => { const old = agtSeOnlineOf(path), cur = (S.files.find((x) => x.path === path) || {}).content || ''; if (old === null) return '<em class="add">新</em>'; const d = agtSeDiff(old, cur); const a = d.filter((x) => x.t === '+').length, r = d.filter((x) => x.t === '-').length; return a || r ? '<em class="add">+' + a + '</em><em class="del">−' + r + '</em>' : '' }
  const canNew = S.mode === 'skill' || (S.mode === 'draft' && S.online)
  const title = page ? (S.mode === 'import' ? '创建 Skill' : '修改 Skill') : (S.mode === 'import' ? '导入 Skill' : '编辑 Skill')
  const head = page
    ? '<div class="se-ph"><b>' + title + '</b><button class="go" data-se="save"' + (S.saving ? ' disabled' : '') + '>' + (S.saving ? '保存中…' : '保存') + '</button></div>'
    : '<header><b>' + title + ("</b><button class=\"se-x\" data-se=\"close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SE_X + '</button></header>'
  el.innerHTML = (page ? '<div class="se-pg' + (S.big ? ' big' : '') + '">' : '<section role="dialog" aria-modal="true" aria-label="' + title + '"' + (S.big ? ' class="big"' : '') + '>')
    + head
    + '<div class="se-body">'
    + agtSeField('name', 'Skill 名称', AGT_SE_LIM.name, false, '给这条 Skill 起个名字')
    + agtSeField('description', '一句话介绍', AGT_SE_LIM.description, false, '一句话说它能干什么')
    + '<div class="se-f"><span class="se-lb">Skill 内容<i>*</i></span><div class="se-ed">'
    + '<div class="se-tb"><span class="se-seg">'
    + '<button data-se-view="preview" class="' + (S.view === 'preview' ? 'on' : '') + ("\">" + (window.popH?window.popH("workbench:preview"):"预览") + "</button>")
    + '<button data-se-view="code" class="' + (S.view === 'code' ? 'on' : '') + ("\">" + (window.popH?window.popH("workflow:code"):"代码") + "</button>")
    + (S.online ? '<button data-se-view="diff" class="' + (S.view === 'diff' ? 'on' : '') + '">改动</button>' : '')
    + '</span><span class="se-sp"></span>'
    + ("<button data-se=\"upfile\">" + (window.popH?window.popH("workflow:uploadFile"):"上传文件") + "</button><button data-se=\"updir\">" + (window.popH?window.popH("workflow:uploadFolder"):"上传文件夹") + "</button>")
    + '<button data-se="opt" title="让模型把这份写得更清楚">AI 优化</button>'
    + '<button data-se="big" title="放大">' + (S.big ? '缩小' : '放大') + '</button></div>'
    + '<div class="se-main"><div class="se-tree">'
    + S.files.map((x, k) => '<div class="se-file' + (k === S.cur ? ' on' : '') + '" data-se-pick="' + k + '"><span>' + esc(x.path) + '</span>' + (S.online ? counts(x.path) : '')
      + (k ? '<button data-se-del="' + k + '" title="删掉这份" aria-label="删掉这份">' + SE_X + '</button>' : '') + '</div>').join('')
    + ("<button class=\"se-addf\" data-se=\"addfile\">" + (window.popH?window.popH("workflow:newFile"):"＋ 新文件") + "</button></div>")
    + '<div class="se-pane">' + agtSeBody() + '</div></div></div>'
    + (agtSe.errs.markdown ? '<span class="se-err">' + esc(agtSe.errs.markdown) + '</span>' : '') + '</div>'
    + agtSeField('useScenario', '使用场景', AGT_SE_LIM.field, true, '什么时候该用它')
    + agtSeField('inputType', '如何使用', AGT_SE_LIM.field, true, '用的时候要给它什么')
    + agtSeField('outputContent', '输出内容', AGT_SE_LIM.field, true, '它交出什么')
    + ("<label class=\"se-f\"><span class=\"se-lb\">" + (window.popH?window.popH("billing:kind"):"类型") + "</span><select data-se-k=\"resultType\">")
    + [['image', '图片'], ['video', '视频'], ['audio', '音频'], ['text', '文本']].map((o) => '<option value="' + o[0] + '"' + (S.c.resultType === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('')
    + '</select></label>'
    + agtSeCoverHtml() + '</div>'
    + (page ? '</div>' : ("<footer><button data-se=\"close\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>") + (canNew ? '<button data-se="saveNew">另存为新 Skill</button>' : '')
      + '<button class="go" data-se="save">' + (S.mode === 'import' ? '导入' : '保存') + '</button></footer></section>')
    + '<input type="file" id="agseFile" accept=".md,.markdown,text/markdown" multiple hidden>'
    + '<input type="file" id="agseDir" webkitdirectory hidden>'
    + '<input type="file" id="agseCover" accept="image/*" hidden>'
  agtSeBind(el)
}
function agtSeSync() {
  // 把正文框里的字收回当前那份文件（切视图、切文件、保存之前都要先收）
  const ta = agtSe && $((agtSe.layout === 'page' ? '#sep' : '#agse') + ' [data-se-file]')
  if (ta && agtSe) { const f = agtSe.files[agtSe.cur]; if (f && f.content !== ta.value) { f.content = ta.value; agtSe.dirty = true } }
}
function agtSeClose(force) {
  agtSeSync()
  if (agtSe && agtSe.layout === 'page') return   // 整页没有「关」这件事，离开页面由 beforeunload 那句问
  if (!force && agtSe && agtSe.dirty && !confirm(((window.popT?window.popT("workflow:confirmDiscardChanges"):"有没保存的改动，关掉吗？")))) return
  agtSe = null
  const el = $('#agse')
  if (el) el.remove()
}
async function agtSeAddFiles(list, fromDir) {
  const S = agtSe
  const md = [...list].filter((f) => /\.(md|markdown)$/i.test(f.name))
  if (!md.length) return toast(((window.popT?window.popT("workflow:markdownOnly"):"只收 .md 文件")), true)
  if (md.reduce((n, f) => n + f.size, 0) > 1024 * 1024) return toast(((window.popT?window.popT("workflow:maxOneMb"):"一次最多 1MB")), true)
  if (S.files.length + md.length > AGT_SE_LIM.files + 1) return toast('文件最多 ' + AGT_SE_LIM.files + ' 份', true)
  const items = []
  for (const f of md) {
    let path = fromDir && f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(1).join('/') : f.name
    if (/^skill\.md$/i.test(path)) path = 'SKILL.md'
    items.push({ path, content: (await f.text()).slice(0, AGT_SE_LIM.file) })
  }
  const clash = items.filter((x) => S.files.some((y) => y.path === x.path)).map((x) => x.path)
  if (clash.length && !confirm('这几份会覆盖现有的同名文件：' + clash.join('、') + '。继续吗？')) return
  for (const x of items) {
    const k = S.files.findIndex((y) => y.path === x.path)
    if (k >= 0) S.files[k].content = x.content
    else S.files.push(x)
  }
  // 导入一份 SKILL.md、名字还空着：拿它的一级标题先填上
  const root = S.files[0].content.match(/^#\s+(.+)$/m)
  if (!S.c.name && root) S.c.name = root[1].trim().slice(0, AGT_SE_LIM.name)
  S.dirty = true
  agtSeDraw()
}
function agtSeContent() {
  const S = agtSe
  return { ...S.c, markdown: S.files[0].content, files: S.files.slice(1).map((f) => ({ path: f.path, content: f.content })) }
}
function agtSeCheck() {
  const S = agtSe, e = {}
  if (!S.c.name.trim()) e.name = '名称不能空'
  if (!S.c.description.trim()) e.description = '一句话介绍不能空'
  for (const k of ['useScenario', 'inputType', 'outputContent']) if (!(S.c[k] || '').trim()) e[k] = '这一栏不能空'
  if (!S.files[0].content.trim()) e.markdown = 'SKILL.md 不能空'
  else if (S.files.slice(1).some((f) => !f.content.trim())) e.markdown = '有一份文件是空的，删掉或者写点东西'
  S.errs = e
  return !Object.keys(e).length
}
async function agtSeSave(asNew) {
  agtSeSync()
  const S = agtSe
  if (!agtSeCheck()) return agtSeDraw()
  if (S.coverBusy) return toast(((window.popT?window.popT("workflow:coverUploading"):"封面还在上传，等一下再存")), true)
  if (S.saving) return
  const c = agtSeContent()
  const J = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (S.layout === 'page') { S.saving = true; agtSeDraw() }
  try {
    let r, savedAs = 'update', skill
    if (S.mode === 'draft') {
      await api('/skill-drafts/' + encodeURIComponent(S.draftId), J('PATCH', c))
      r = await api('/skill-drafts/' + encodeURIComponent(S.draftId) + '/apply', J('POST', asNew ? { saveAs: 'new' } : {}))
      skill = r.skill; savedAs = r.savedAs
    } else if (S.mode === 'skill' && !asNew) {
      r = await api('/skills/' + encodeURIComponent(S.skillId), J('PATCH', c)); skill = r.skill
    } else {
      r = await api('/skills', J('POST', asNew ? { ...c, name: (c.name + ' - 副本').slice(0, AGT_SE_LIM.name) } : c)); skill = r.skill; savedAs = 'create'
    }
    const done = { id: skill.id, slug: skill.slug, name: skill.name, desc: skill.blurb, version: skill.version, cover: skill.cover || null, savedAs, asNew: Boolean(asNew) }
    const cb = S.onSaved
    if (S.layout === 'page') {
      S.saving = false
      toast(S.mode === 'import' ? '已创建《' + skill.name + '》' : ((window.popT?window.popT("workbench:saved"):"已保存")))
      /* 没有单独的 Skill 库整页 —— Skill 库在画布 Agent 面板里 ——
         所以存完留在这一页、换成「修改」那一态，地址换成带 id 的，刷新还是这一条 */
      S.mode = 'skill'; S.skillId = skill.id; S.dirty = false; S.c.cover = skill.cover || null
      try { history.replaceState(null, '', '/skill/create?id=' + encodeURIComponent(skill.id)) } catch (e) {}
      agtSeDraw()
    } else {
      agtSeClose(true)
      toast(S.mode === 'import' ? '已导入《' + skill.name + '》' : asNew ? ((window.popT?window.popT("workflow:skillSavedAs"):"已另存为新的 Skill")) : ((window.popT?window.popT("workbench:saved"):"已保存")))
    }
    if (cb) cb(done)
  } catch (err) { if (agtSe) { agtSe.saving = false; if (agtSe.layout === 'page') agtSeDraw() } toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}
async function agtSeOptimize() {
  agtSeSync()
  const S = agtSe, f = S.files[S.cur]
  if (!f.content.trim()) return toast(((window.popT?window.popT("workflow:emptyFile"):"这份文件是空的，没有可优化的")), true)
  toast('正在优化…')
  let r
  try { r = await api('/skills/optimize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...agtSeContent(), markdown: f.content }) }) }
  catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  if (!agtSe) return
  const box = document.createElement('div')
  box.id = 'agseo'
  box.innerHTML = ("<section role=\"dialog\" aria-modal=\"true\" aria-label=\"优化后的内容\"><header><b>优化后的内容</b><button class=\"se-x\" data-so=\"no\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SE_X + '</button></header>'
    + '<div class="se-pv">' + agtMd(r.markdown) + ("</div><footer><button data-so=\"no\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button><button class=\"go\" data-so=\"ok\">用这一版</button></footer></section>")
  document.body.appendChild(box)
  box.addEventListener('click', (e) => {
    const b = e.target.closest ? e.target.closest('[data-so]') : null
    if (!b && e.target !== box) return
    if (b && b.dataset.so === 'ok' && agtSe) { f.content = r.markdown; agtSe.dirty = true; agtSeDraw() }
    box.remove()
  })
}
function agtSeBind(el) {
  el.onclick = (e) => {
    if (e.target === el) return agtSeClose(false)
    const b = e.target.closest ? e.target.closest('[data-se],[data-se-view],[data-se-pick],[data-se-del]') : null
    if (!b) return
    const S = agtSe
    agtSeSync()
    if (b.dataset.seView) { S.view = b.dataset.seView; return agtSeDraw() }
    if (b.dataset.seDel != null) {
      e.stopPropagation()
      const k = Number(b.dataset.seDel)
      if (k && confirm('删掉 ' + S.files[k].path + '？')) { S.files.splice(k, 1); S.cur = 0; S.dirty = true; agtSeDraw() }
      return
    }
    if (b.dataset.sePick != null) { S.cur = Number(b.dataset.sePick); return agtSeDraw() }
    const act = b.dataset.se
    if (act === 'close') return agtSeClose(false)
    if (act === 'save') return agtSeSave(false)
    if (act === 'saveNew') return agtSeSave(true)
    if (act === 'opt') return agtSeOptimize()
    if (act === 'big') { S.big = !S.big; return agtSeDraw() }
    if (act === 'upfile') return el.querySelector('#agseFile').click()
    if (act === 'updir') return el.querySelector('#agseDir').click()
    if (act === 'cover') return el.querySelector('#agseCover').click()
    if (act === 'addfile') {
      const name = (prompt('新文件的路径（.md 结尾，比如 references/例子.md）') || '').trim().replace(/^\/+/, '')
      if (!name) return
      if (!/\.(md|markdown)$/i.test(name) || name.split('/').some((x) => !x || x === '..')) return toast(((window.popT?window.popT("workflow:markdownPath"):"路径要以 .md 结尾，不能有 ..")), true)
      if (S.files.some((x) => x.path === name)) return toast(((window.popT?window.popT("workflow:fileExists"):"已经有这份了")), true)
      if (S.files.length > AGT_SE_LIM.files) return toast('文件最多 ' + AGT_SE_LIM.files + ' 份', true)
      S.files.push({ path: name, content: '' }); S.cur = S.files.length - 1; S.view = 'code'; S.dirty = true
      return agtSeDraw()
    }
  }
  for (const i of el.querySelectorAll('[data-se-k]')) {
    i.oninput = i.onchange = () => {
      agtSe.c[i.dataset.seK] = i.value; agtSe.dirty = true
      const ct = i.parentElement && i.parentElement.querySelector('.se-ct')
      if (ct && i.maxLength > 0) ct.textContent = i.value.length + '/' + i.maxLength
    }
  }
  const ta = el.querySelector('[data-se-file]')
  if (ta) ta.oninput = () => { agtSe.dirty = true }
  const fi = el.querySelector('#agseFile'), di = el.querySelector('#agseDir'), ci = el.querySelector('#agseCover')
  if (fi) fi.onchange = () => agtSeAddFiles(fi.files, false)
  if (di) di.onchange = () => agtSeAddFiles(di.files, true)
  if (ci) ci.onchange = () => { const f = ci.files && ci.files[0]; ci.value = ''; if (f) agtSeCoverUp(f) }
  // 换了类型要重画：封面那一格只有图片 / 视频才有
  const ty = el.querySelector('[data-se-k="resultType"]')
  if (ty) ty.addEventListener('change', () => { agtSeSync(); agtSeDraw() })
}
/* 传封面：先进上传区（POST /api/uploads，同项目页换封面那条），存的时候服务端再拷进 skill-covers（server.ts skillCoverIn） */
async function agtSeCoverUp(f) {
  const S = agtSe
  if (!S) return
  if (!/^image\//.test(f.type || '')) return toast(((window.popT?window.popT("workflow:coverImagesOnly"):"封面只能传图片")), true)
  if (f.size > SE_COVER_MAX) return toast(((window.popT?window.popT("workflow:imageTenMb"):"图片不能超过 10MB")), true)
  agtSeSync()
  S.coverBusy = true; agtSeDraw()
  try {
    const r = await fetch('/api/uploads', { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream', 'x-filename': encodeURIComponent(f.name) }, body: await f.arrayBuffer() })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.path) throw new Error(j.error || ('上传失败（HTTP ' + r.status + '）'))
    if (agtSe === S) { S.c.cover = j.path; S.dirty = true }
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  if (agtSe === S) { S.coverBusy = false; agtSeDraw() }
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && agtSe && agtSe.layout !== 'page' && !$('#agseo')) { e.stopPropagation(); agtSeClose(false) } }, true)
window.addEventListener('beforeunload', (e) => { if (agtSe && agtSe.layout === 'page' && agtSe.dirty) { e.preventDefault(); e.returnValue = '' } })

if (window.popRegisterLocaleGuard) window.popRegisterLocaleGuard(() => {
  agtSeSync()
  if (agtSe && (agtSe.dirty || agtSe.saving || agtSe.coverBusy)) return window.popT('account:unsaved')
  return true
})
`
