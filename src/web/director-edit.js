const clone = value => structuredClone(value);
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** Apply an already validated local edit to a client-side scene clone. */
export function applyDirectorEditCommands(current, batch) {
  if (!isRecord(current) || !isRecord(batch) || batch.baseRevision !== current.revision) throw Error('场景修订冲突，请重新读取当前场景');
  if (!Array.isArray(batch.commands) || !batch.commands.length) throw Error('局部修改没有可应用的命令');
  const scene = clone(current);
  const objectFields = ['name','position','rotation','scale','uniformScale','visible','locked','color','parent','pose','joints','jointAngles','body','bodyRig','shape','target','fov','aimMode','lookAtTarget','follow','followOffset','followViewMode','cameraUp','autoWalk','track','curve','bezier','channelCurves','pathId','pathStart','pathEnd','pathOrient','groundSnap'];
  const keyFields = ['time','position','rotation','scale','uniformScale','target','fov','cameraUp','followOffset','joints','jointAngles','pose','morphs','channels'];
  const motionFields = ['motion','start','end','speed'];
  const patch = (target, changes, fields) => {
    if (!isRecord(changes) || !Object.keys(changes).length || Object.keys(changes).some(k => !fields.includes(k))) throw Error('局部修改字段无效');
    Object.assign(target, clone(changes));
  };
  for (const command of batch.commands) {
    if (!isRecord(command) || typeof command.type !== 'string' || typeof command.target !== 'string') throw Error('局部修改命令无效');
    const target = scene.objects.find(item => item.id === command.target);
    if (!target) throw Error('局部修改目标不存在');
    if (target.locked) throw Error('局部修改目标已锁定');
    if (command.type === 'modifyShot') {
      if (target.kind !== 'camera') throw Error('镜头目标必须是机位');
      patch(target, command.changes, ['name','position','rotation','target','fov','aimMode','lookAtTarget','follow','followOffset','followViewMode','cameraUp']);
    } else if (command.type === 'modifyObject') {
      patch(target, command.changes, target.kind === 'empty' ? ['name', 'position', 'parent'] : objectFields);
    } else if (command.type === 'modifyKeyframe') {
      const key = target.keys?.find(item => item.id === command.keyframeId);
      if (!key) throw Error('目标关键帧不存在');
      patch(key, command.changes, keyFields);
    } else if (command.type === 'addKeyframe') {
      if (!isRecord(command.keyframe) || typeof command.keyframe.id !== 'string') throw Error('新增关键帧无效');
      target.keys ||= [];
      target.keys.push(clone(command.keyframe));
    } else if (command.type === 'removeKeyframe') {
      if (!target.keys?.some(item => item.id === command.keyframeId)) throw Error('目标关键帧不存在');
      target.keys = target.keys.filter(item => item.id !== command.keyframeId);
    } else if (command.type === 'addMotionClip') {
      if (target.kind !== 'character' || !isRecord(command.clip) || typeof command.clip.id !== 'string') throw Error('动作片段无效');
      target.motionClips ||= [];
      target.motionClips.push(clone(command.clip));
      target.track = true;
    } else if (command.type === 'modifyMotionClip') {
      if (target.kind !== 'character') throw Error('动作目标必须是角色');
      const clip = target.motionClips?.find(item => item.id === command.clipId);
      if (!clip) throw Error('动作片段不存在');
      patch(clip, command.changes, motionFields);
    } else if (command.type === 'removeMotionClip') {
      if (target.kind !== 'character' || !target.motionClips?.some(item => item.id === command.clipId)) throw Error('动作片段不存在');
      target.motionClips = target.motionClips.filter(item => item.id !== command.clipId);
    } else throw Error('不支持的局部修改命令：' + command.type);
  }
  scene.revision = current.revision + 1;
  return scene;
}

/** Add the local-edit dialog to a director editor. It is intentionally optional
 * so the read-only canvas composer keeps its existing small surface. */
export function installDirectorEdit({root, host, getScene, getRevision, apply, save, status}) {
  if (!host?.generateEdit) return {destroy() {}};
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dc-local-edit';
  button.textContent = ((window.popT?window.popT("editing:partialEdit"):"局部修改"));
  button.setAttribute('aria-label', ((window.popT?window.popT("editing:aiPartialEdit"):"AI 局部修改")));
  button.title = ((window.popT?window.popT("editing:partialEditHint"):"只改镜头、只改动作或保持构图"));
  // 布局 A：导演台有顶栏时放在顶栏右边那一组里（截图、导出的左边），没有顶栏的宿主照旧挂在画面上
  (root.querySelector('.dc-topbar-ext') || root.querySelector('.dc-view'))?.append(button);
  let shade = null;
  let applying = false;
  const close = () => { if (applying) return; shade?.remove(); shade = null; button.focus(); };
  const render = (body) => {
    if (!shade) return;
    shade.innerHTML = '<div class="dc-modal dc-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="dc-edit-title" aria-describedby="dc-edit-description">' + body + '<p class="dc-edit-error" role="alert" hidden></p></div>';
    shade.querySelector('[data-edit-close]')?.addEventListener('click', close);
  };
  const open = () => {
    if (host.readonly || shade) return;
    shade = document.createElement('div');
    shade.className = 'dc-modalshade dc-local-edit-shade';
    root.append(shade);
    render((("<header><h3 id=\"dc-edit-title\">" + (window.popH?window.popH("editing:aiPartialEdit"):"AI 局部修改") + "</h3><button type=\"button\" data-edit-close aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></header>") +
      ("<p class=\"dc-hint\" id=\"dc-edit-description\">" + (window.popH?window.popH("workflow:scopedEditHelp"):"只提交指定范围的命令，未指定对象和属性会保持不变。") + "</p>") +
      ("<label class=\"dc-edit-scope\"><span>" + (window.popH?window.popH("workflow:editScope"):"修改范围") + "</span><select data-edit-scope><option value=\"auto\">" + (window.popH?window.popH("workflow:autoDetect"):"自动判断") + "</option><option value=\"camera\">" + (window.popH?window.popH("workflow:cameraOnly"):"只改镜头") + "</option><option value=\"motion\">" + (window.popH?window.popH("workflow:motionOnly"):"只改动作") + "</option><option value=\"composition\">" + (window.popH?window.popH("workflow:preserveComposition"):"保持构图") + "</option></select></label>") +
      ("<label class=\"dc-edit-prompt\"><span>" + (window.popH?window.popH("workflow:editInstructions"):"修改说明") + ("</span><textarea data-edit-prompt rows=\"4\" maxlength=\"2000\" aria-describedby=\"dc-edit-prompt-help\" placeholder=\"" + (window.popH?window.popH("workflow:localEditExample"):"例如：镜头缓慢推近到半身近景；让角色从 1 秒走到 3 秒，保持构图") + "\"></textarea><small id=\"dc-edit-prompt-help\">") + (window.popH?window.popH("workflow:editInstructionsHint"):"描述对象、时间范围和希望保留的内容。") + "</small></label>") +
      ("<div class=\"dc-edit-actions\"><button type=\"button\" data-edit-cancel>" + (window.popH?window.popH("workbench:cancel"):"取消") + ("</button><button type=\"button\" class=\"dc-primary\" data-edit-submit>" + (window.popH?window.popH("workflow:generateEdits"):"生成修改") + "</button></div>")));
    shade.querySelector('[data-edit-cancel]').addEventListener('click', close);
    shade.querySelector('[data-edit-submit]').addEventListener('click', submit);
    const promptInput = shade.querySelector('[data-edit-prompt]');
    const submitButton = shade.querySelector('[data-edit-submit]');
    const syncSubmit = () => { submitButton.disabled = !promptInput.value.trim(); };
    promptInput.addEventListener('input', syncSubmit);
    syncSubmit();
    promptInput.focus();
    shade.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        const items = [...shade.querySelectorAll('button:not(:disabled),select:not(:disabled),textarea:not(:disabled)')];
        const first = items[0], last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    });
  };
  const submit = async () => {
    const prompt = shade?.querySelector('[data-edit-prompt]')?.value.trim();
    if (!prompt) return status('请描述要修改的镜头或动作', true);
    const activeShade = shade;
    const showError = message => { if (shade !== activeShade) return; const el = shade.querySelector('.dc-edit-error'); el.hidden = false; el.textContent = message; };
    const scope = shade.querySelector('[data-edit-scope]').value;
    const submitButton = shade.querySelector('[data-edit-submit]');
    submitButton.disabled = true;
    submitButton.textContent = ((window.popT?window.popT("workflow:generating"):"生成中…"));
    try {
      const revision = Number(getRevision?.() ?? getScene()?.revision);
      const result = await host.generateEdit({requestId: crypto.randomUUID(), nodeId: host.nodeId, baseRevision: revision, scope, prompt});
      if (shade !== activeShade) return;
      if (!result || result.baseRevision !== revision || !Array.isArray(result.commands)) throw Error('服务器返回的局部修改无效');
      const labels = {modifyShot:'调整镜头',modifyObject:'调整对象',modifyKeyframe:'调整关键帧',addKeyframe:'添加关键帧',removeKeyframe:'删除关键帧',addMotionClip:'添加动作片段',modifyMotionClip:'调整动作片段',removeMotionClip:'删除动作片段'};
      const summary = result.commands.map(c => '<li><span>' + esc(labels[c.type] || '调整场景') + '</span><strong>' + esc(getScene()?.objects?.find(o => o.id === c.target)?.name || c.target) + '</strong></li>').join('');
      render((("<header><h3 id=\"dc-edit-title\">" + (window.popH?window.popH("workflow:confirmScopedEdit"):"确认局部修改") + "</h3><button type=\"button\" data-edit-close aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></header>") +
        '<p id="dc-edit-description" class="dc-hint">' + esc(result.explanation || '已生成局部修改') + '</p><ul class="dc-edit-preview">' + summary + '</ul>' +
        ("<div class=\"dc-edit-actions\"><button type=\"button\" data-edit-cancel>" + (window.popH?window.popH("workbench:cancel"):"取消") + ("</button><button type=\"button\" class=\"dc-primary\" data-edit-apply>" + (window.popH?window.popH("workflow:applyAndSave"):"应用并保存") + "</button></div>")));
      shade.querySelector('[data-edit-cancel]').addEventListener('click', close);
      shade.querySelector('[data-edit-apply]').focus();
      shade.querySelector('[data-edit-apply]').addEventListener('click', async () => {
        const applyButton = shade.querySelector('[data-edit-apply]');
        if (applying) return;
        applying = true;
        applyButton.disabled = true;
        applyButton.textContent = ((window.popT?window.popT("editing:applying"):"正在应用…"));
        try {
          await apply(result)
          if (save) {
            const saved = await save()
            if (saved === false) throw Error('局部修改已应用，但保存没有完成；请重试保存')
          }
          applying = false;
          close()
          status('局部修改已应用并保存')
        }
        catch (error) { applying = false; applyButton.disabled = false; applyButton.textContent = ((window.popT?window.popT("editing:retryApply"):"重试应用")); showError(error.message); status(error.message, true); }
      });
    } catch (error) {
      if (shade !== activeShade) return;
      showError(error.message);
      if (shade) { submitButton.disabled = false; submitButton.textContent = ((window.popT?window.popT("editing:regenerate"):"重新生成")); }
      status('局部修改生成失败：' + error.message, true);
    }
  };
  button.addEventListener('click', open);
  return {open, destroy() { shade?.remove(); button.remove(); }};
}
