/** 首页展开式 Agent 输入框的行为；提交后仍由画布 Agent 接管完整会话。 */
export const HOME_AGENT_JS = String.raw`
const HOME_AGENT_DRAFT_KEY = 'popxtv.home-agent-draft.v1'
function homeAgentInit() {
  const box = document.querySelector('#homeAgent'), inp = document.querySelector('#homeAgentInput'), send = document.querySelector('#homeAgentSend')
  const intro = document.querySelector('#homeAgentIntro'), menu = document.querySelector('#homeAgentMenu')
  if (!box || !inp || !send || !intro || !menu) return
  const lines = [ht('home:heroIntro','说个想法，AI 帮你拆成分镜'), ht('home:heroDirector','选择导演，把风格贯穿每个镜头'), ht('home:heroPlaceholder','输入 @，引用工作流、节点和素材'), ht('home:heroCamera','在导演台安排机位、动作和运镜')]
  let line = 0, timer = 0, menuKind = ''
  const setIntro = (text) => { intro.querySelector('span').textContent = text }
  const rotate = () => {
    if (inp.textContent.trim()) return
    intro.classList.add('fade')
    setTimeout(() => { line = (line + 1) % lines.length; setIntro(lines[line]); intro.classList.remove('fade') }, 160)
  }
  timer = setInterval(rotate, 2800)
  const sync = () => {
    const has = Boolean(inp.textContent.trim())
    intro.hidden = has
    send.disabled = !has && !skills.length
  }
  const closeMenu = () => { menu.hidden = true; menu.innerHTML = ''; menuKind = '' }
  const openMenu = (kind, html) => { menuKind = kind; menu.innerHTML = html; menu.hidden = false }
  const insert = (value) => { inp.focus(); document.execCommand('insertText', false, value); sync() }
  const menuTitle = (s) => '<b class="home-menu-title">' + esc(window.popLabel ? window.popLabel(s) : s) + '</b>'
  const loadModels = async () => {
    openMenu('model', menuTitle('选择模型') + ("<div class=\"home-model-tabs\"><button class=\"on\" data-model-tab=\"image\">" + (window.popH?window.popH("workbench:image"):"图片") + "</button><button data-model-tab=\"video\">" + (window.popH?window.popH("workbench:video"):"视频") + "</button></div><div class=\"home-model-list\"><small>" + (window.popH?window.popH("assistant:loadingModels"):"正在读取模型清单…") + "</small></div>"))
    try {
      const r = await fetch('/api/node-specs'); if (!r.ok) return
      const j = await r.json(); const groups = { image: [].concat(j.imageModels || []), video: [].concat(j.videoModels || []) }
      const draw = (kind) => {
        const list = menu.querySelector('.home-model-list'); if (!list) return
        menu.querySelectorAll('[data-model-tab]').forEach((x) => x.classList.toggle('on', x.dataset.modelTab === kind))
        const ms = groups[kind].slice(0, 20)
        list.innerHTML = ms.length ? ms.map((m) => '<button data-home-model="' + String(m.label || m.id).replace(/"/g, '&quot;') + '"><b>' + esc(m.label || m.id) + '</b><small>' + esc(m.description || ht(kind === 'video' ? 'assistant:videoHint' : 'assistant:imageHint', kind === 'video' ? '镜头运动与视频预演' : '生成和编辑画面')) + '</small></button>').join('') : '<small>' + esc(ht('assistant:noModels', '当前没有可用模型', {kind:ht('workbench:' + kind, kind)})) + '</small>'
      }
      menu.querySelectorAll('[data-model-tab]').forEach((b) => b.onclick = () => draw(b.dataset.modelTab))
      draw('image')
    } catch {}
  }
  /*
   * 挂上的 Skill 是芯片、不是一段「/slug」文字（10-15 修：原来只往框里插 /slug，进了画布什么都没带，
   * 莎莎把它当玩法名去查、查不到就不用了）。发送时 id 跟着草稿走，画布那边照输入框芯片原样送（canvas.ts agtStartFromHome）。
   * 规矩同画布那颗下拉（agtSkChip）：最多三条、导演只挂一位（再选一位是换人）、同一条不重复挂。
   */
  let skills = [], skillRows = []
  const drawChips = () => {
    const box = document.querySelector('#homeAgentChips')
    if (!box) return
    box.innerHTML = skills.map((s) => '<button type="button" data-home-chip="' + esc(s.id) + ("\" title=\"" + (window.popH?window.popH("assistant:removeSkill"):"不挂这条了") + "\"><span>") + esc(s.name) + '</span><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>').join('')
    box.hidden = !skills.length
    sync()
  }
  const pickSkill = (s) => {
    if (!s) return
    if (skills.some((x) => x.id === s.id)) { closeMenu(); return toast(((window.popT?window.popT("assistant:alreadyAdded"):"这条已经挂上了"))) }
    const rest = s.kind === 'guidance' ? skills.filter((x) => x.kind !== 'guidance') : skills
    if (rest.length >= 3) return toast(((window.popT?window.popT("assistant:maxSkills"):"一句话最多挂三条 Skill")))
    skills = rest.concat([{ id: s.id, slug: s.slug, name: s.name, kind: s.kind, output: s.output }])
    drawChips(); closeMenu(); inp.focus()
  }
  const skillBadge = (s) => s.builtin && s.kind === 'guidance' ? '官方指导'
    : s.builtin && String(s.id).indexOf('builtin-official-') === 0 ? '官方'
    : s.builtin && String(s.id).indexOf('builtin-oss-') === 0 ? '开源'
    : s.builtin && String(s.id).indexOf('builtin-minimax-') === 0 ? 'MiniMax 官方' : '/' + s.slug
  const loadSkills = async () => {
    openMenu('skill', menuTitle('导演与 Skill') + ("<p>" + (window.popH?window.popH("assistant:skillHint"):"挂上的发送时一起交给画布 Agent。") + "</p><input id=\"homeSkillQ\" placeholder=\"" + (window.popH?window.popH("assistant:searchSkill"):"搜索导演 / Skill") + "\"><div class=\"home-skill-list\"><small>" + (window.popH?window.popH("workbench:loading2"):"正在读取…") + "</small></div>"))
    const q = menu.querySelector('#homeSkillQ'), list = menu.querySelector('.home-skill-list')
    const draw = async () => {
      try {
        // 跟画布 Agent 那颗 Skill 下拉同一份（surface=panel）：两位官方导演、PopxTV 官方那几条、MiniMax H3 那几条、自己存的和别人公开的
        const r = await fetch('/api/skills?surface=panel&tab=&q=' + encodeURIComponent(q.value)); if (!r.ok) throw new Error(String(r.status))
        skillRows = ((await r.json()).items || []).slice(0, 30)
        list.innerHTML = skillRows.map((s, i) => '<button class="home-skill-row" data-home-skill="' + i + '">' + (s.cover ? '<img src="' + esc(s.cover) + '" alt="">' : '<span class="home-skill-cover"></span>') + '<span class="home-skill-copy"><b>' + esc(s.name) + '</b><small>' + esc(window.popLabel ? window.popLabel(skillBadge(s)) : skillBadge(s)) + '</small></span></button>').join('') || ("<small>" + (window.popH?window.popH("assistant:noMatches"):"还没有匹配项") + "</small>")
      } catch { skillRows = []; list.innerHTML = ("<small>" + (window.popH?window.popH("assistant:readFailed"):"读取失败，请进入画布后重试") + "</small>") }
    }
    q.oninput = draw; await draw()
  }
  document.querySelectorAll('[data-home-prompt]').forEach((b) => b.addEventListener('click', () => { insert(b.dataset.homePrompt || ''); inp.focus() }))
  inp.addEventListener('input', sync)
  inp.addEventListener('keydown', (e) => {
    // 只判 isComposing 在 Safari 上漏：它回车上屏时先结束拼字、再发 keydown，那一下只剩 keyCode 229（ime.ts）
    if (imeKey(e)) return
    if (e.key === 'Escape') return closeMenu()
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
    if (e.key === '@') { setTimeout(() => { if (!menuKind) openMenu('mention', menuTitle('引用画布内容') + ("<p>" + (window.popH?window.popH("assistant:referenceHint"):"进入画布后可从 @ 面板选择工作流、节点和素材。") + "</p>")) }, 0) }
  })
  box.addEventListener('click', async (e) => {
    const tool = e.target.closest('[data-home-tool]')
    if (tool) {
      const k = tool.dataset.homeTool
      if (k === 'model') return menuKind === 'model' ? closeMenu() : loadModels()
      if (k === 'skill') return menuKind === 'skill' ? closeMenu() : loadSkills()
      if (k === 'mode') { return openMenu('mode', menuTitle('生成模式') + ("<button data-home-mode=\"手动模式\"><b>" + (window.popH?window.popH("assistant:manual"):"手动模式") + "</b><small>" + (window.popH?window.popH("assistant:askBeforeGenerate"):"每次生成前询问你") + "</small></button><button data-home-mode=\"自动模式\"><b>" + (window.popH?window.popH("assistant:automatic"):"自动模式") + "</b><small>" + (window.popH?window.popH("assistant:continuous"):"让 Agent 连续完成制作") + "</small></button>")) }
      if (k === 'attach') { const f = document.querySelector('#homeAgentFiles'); f.click(); return }
      if (k === 'who') { return openMenu('who', menuTitle('选择助手') + ("<button data-home-who=\"莎莎\"><b>莎莎</b><small>" + (window.popH?window.popH("assistant:freeDirectorChat"):"免费文本导演对话") + "</small></button><button data-home-who=\"媞米\"><b>媞米</b><small>" + (window.popH?window.popH("assistant:canvasAgent"):"画布 Agent") + "</small></button><button data-home-who=\"佩姬\"><b>佩姬</b><small>" + (window.popH?window.popH("assistant:canvasAgent"):"画布 Agent") + "</small></button>")) }
    }
    const model = e.target.closest('[data-home-model]'), skill = e.target.closest('[data-home-skill]'), mode = e.target.closest('[data-home-mode]'), who = e.target.closest('[data-home-who]')
    if (model) { insert('@' + model.dataset.homeModel + ' '); closeMenu() }
    if (skill) pickSkill(skillRows[Number(skill.dataset.homeSkill)])
    const chip = e.target.closest('[data-home-chip]')
    if (chip) { skills = skills.filter((x) => x.id !== chip.dataset.homeChip); drawChips() }
    if (mode) { insert('［' + mode.dataset.homeMode + '］ '); closeMenu() }
    if (who) { document.querySelector('#homeAgentWho').textContent = who.dataset.homeWho; closeMenu() }
  })
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('[data-home-tool]')) closeMenu() })
  document.querySelector('#homeAgentFiles').onchange = (e) => { const n = e.target.files?.length || 0; if (n) insert('［已选择 ' + n + ' 个素材，请发送后在画布中确认］ '); e.target.value = '' }
  let submitting = false
  async function submit() {
    const text = inp.textContent.trim().slice(0, 4000)
    if ((!text && !skills.length) || send.disabled || submitting) return
    submitting = true; send.disabled = true
    if (!await obGuard('llm')) { submitting = false; sync(); return }
    // 只挂了芯片、一个字没打也能发（画布输入框同此）：画布那边拿 Skill 的名字起会话名
    try { sessionStorage.setItem(HOME_AGENT_DRAFT_KEY, JSON.stringify({ text, skills, createdAt: Date.now() })) } catch {}
    send.disabled = true; inp.contentEditable = 'false'; send.setAttribute('aria-busy', 'true')
    location.href = '/canvas?newProject=true&createWorkspace=true&homeAgent=1'
  }
  send.onclick = submit
  const localeDraftKey = 'popxtv.home-agent-locale-draft.v1'
  try {
    const saved = JSON.parse(sessionStorage.getItem(localeDraftKey) || 'null')
    if (saved && typeof saved.text === 'string') {
      inp.textContent = saved.text
      skills = Array.isArray(saved.skills) ? saved.skills : []
      drawChips()
      sessionStorage.removeItem(localeDraftKey)
    }
  } catch {}
  window.popBeforeLocaleChange = () => {
    if (submitting) return false
    try { sessionStorage.setItem(localeDraftKey, JSON.stringify({text:inp.textContent,skills})); return true }
    catch { toast(ht('account:unsaved','页面有未保存的修改，请先保存后再切换语言')); return false }
  }
  sync()
}
homeAgentInit()
fillMobRecent()
POP_RE.push(loadWall, fillMobRecent)
addEventListener('resize', () => { const b = document.querySelector('#mrLs'); if (b && !b.children.length && document.documentElement.classList.contains('nar')) fillMobRecent() })
`;
