export function clipEditor(object,clips,html){
 const options=(selected)=>clips.map(c=>'<option value="'+c.index+'" '+(c.index===selected?'selected':'')+'>'+html(c.name)+' · '+c.duration.toFixed(2)+'s</option>').join('');
 let out=("<div class=\"dc-section\"><h4>" + (window.popH?window.popH("workflow:modelAnimationClips"):"模型动作片段") + "</h4>");
 if(!clips.length)return out+("<p class=\"dc-hint\">" + (window.popH?window.popH("workflow:noEmbeddedAnimation"):"模型尚未加载或没有内嵌动作。请选择包含动画的 GLB，或连同依赖导入 GLTF / FBX。") + "</p></div>");
 out+=("<select data-clip-source aria-label=\"" + (window.popH?window.popH("workflow:sourceAnimation"):"源动作") + "\">")+options(clips[0].index)+'</select><button data-action="clip-add" '+((object.animationClips?.length||0)>=32?'disabled':'')+(">" + (window.popH?window.popH("editing:addMotionClip"):"添加动作片段") + "</button>");
 for(const c of object.animationClips||[]){
  const attr=' data-clip-id="'+html(c.id)+'"';
  out+=("<div class=\"dc-section\"><select aria-label=\"" + (window.popH?window.popH("workflow:clipSourceAnimation"):"片段源动作") + "\"")+attr+' data-clip-field="clip">'+options(c.clip)+'</select><button data-action="clip-remove:'+html(c.id)+("\">" + (window.popH?window.popH("workflow:removeClip"):"移除片段") + "</button>");
  for(const [key,label,min,max] of [['start','时间轴开始',0,15],['end','时间轴结束',0,15],['in','素材入点',0,3600],['out','素材出点',0,3600],['speed','速度',.05,8],['weight','混合权重',0,1],['fadeIn','淡入时长',0,15],['fadeOut','淡出时长',0,15]])out+='<label class="dc-field"><span>'+(window.popT?window.popT(({时间轴开始:'workflow:clipTimelineStart',时间轴结束:'workflow:clipTimelineEnd',素材入点:'workflow:clipIn',素材出点:'workflow:clipOut',速度:'editing:speed',混合权重:'workflow:clipWeight',淡入时长:'workflow:fadeInDuration',淡出时长:'workflow:fadeOutDuration'})[label]):label)+'</span><input type="number" step="0.01" min="'+min+'" max="'+max+'"'+attr+' data-clip-field="'+key+'" value="'+c[key]+'"></label>';
  out+=("<label class=\"dc-toggle\">" + (window.popH?window.popH("workflow:loop"):"循环") + "<input type=\"checkbox\"")+attr+' data-clip-field="loop" '+(c.loop?'checked':'')+'></label></div>';
 }
 return out+("<p class=\"dc-hint\">" + (window.popH?window.popH("workflow:clipBlendingHelp"):"动作按时间轴定位；重叠片段按权重混合，支持淡入淡出。人物姿势和表情设置可覆盖动作结果。") + "</p></div>");
}
