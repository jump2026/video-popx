/** Shared browser bootstrap; every page receives the same runtime. */
import type { SupportedLocale } from './locale.ts'
import { ALL_RESOURCES, createServerT } from './server.ts'

export const I18N_RUNTIME = String.raw`
;(function(){
  var d=window.__POPXTV_I18N__;
  function lookup(o,k){
    var parts=k.split('.');
    for(var i=0;i<parts.length;i++){
      if(o===null||typeof o!=='object'||!Object.prototype.hasOwnProperty.call(o,parts[i]))return;
      o=o[parts[i]];
    }
    return typeof o==='string'?o:undefined;
  }
  window.popT=function(key,params){
    var i=key.indexOf(':'),ns=i<0?'common':key.slice(0,i),path=i<0?key:key.slice(i+1);
    function pick(bundle,locale){
      if(params&&typeof params.count==='number'){
        var form=new Intl.PluralRules(locale).select(params.count);
        var plural=lookup(bundle,path+'_'+form);
        if(plural===undefined)plural=lookup(bundle,path+'_other');
        if(plural!==undefined)return plural;
      }
      return lookup(bundle,path);
    }
    var v=pick(d.resources[ns],d.locale);
    if(v===undefined)v=pick((d.fallback||{})[ns],'zh-CN');
    if(v===undefined)v=key;
    return params?v.replace(/\{\{(\w+)\}\}/g,function(_,k){return params[k]==null?'':String(params[k]);}):v;
  };
  window.popH=function(key,params){
    return window.popT(key,params).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});
  };
  window.popErrorMessage=function(error){
    var raw=String(error&&error.message!=null?error.message:error||'');
    if(d.locale!=='en')return raw;
    var code=String(error&&error.code||error&&error.providerCode||'').toLowerCase();
    if(code.indexOf('channel_not_configured_')===0)code='channel_not_configured';
    var label=window.popT('errors:'+code);
    if(label==='errors:'+code){if(!/[\u3400-\u9fff]/.test(raw))return raw;label=window.popT('errors:request_failed');}
    var result=label+(raw?'\n'+window.popT('errors:originalDetails')+': '+raw:'');
    [['jobId','jobId'],['requestId','requestId']].forEach(function(pair){
      var id=error&&error[pair[0]];
      if(typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(id)&&result.indexOf(id)<0)result+='\n'+window.popT('errors:'+pair[1])+': '+id;
    });
    return result;
  };
  // Only application-owned schema labels are projected. Defaults, values, model
  // catalogs, node names and user content never pass through this function.
  window.popLabel=function(value){
    var key=typeof value==='string'&&d.displayTerms&&Object.prototype.hasOwnProperty.call(d.displayTerms,value)&&d.displayTerms[value];
    return key?window.popT(key):value;
  };
  var specCache=new WeakMap();
  window.popLocalizeSpec=function(spec){
    if(!spec||typeof spec!=='object')return spec;
    if(specCache.has(spec))return specCache.get(spec);
    var result=Object.assign({},spec);
    ['label','hint'].forEach(function(field){
      var value=spec[field],key=typeof value==='string'&&d.displayTerms&&Object.prototype.hasOwnProperty.call(d.displayTerms,value)&&d.displayTerms[value];
      if(key)result[field]=window.popT(key);
    });
    ['inputs','outputs','params','options'].forEach(function(field){
      if(Array.isArray(spec[field]))result[field]=spec[field].map(function(item){return item&&typeof item==='object'?window.popLocalizeSpec(item):item;});
    });
    specCache.set(spec,result);return result;
  };
  var guards=[];
  window.popRegisterLocaleGuard=function(guard){guards.push(guard);};
  window.popCheckLocaleChange=async function(){
    for(var i=0;i<guards.length;i++){
      var result=await guards[i]();
      if(result===false||typeof result==='string')return result;
    }
    return true;
  };
  window.popApply=function(root){
    root=root||document;
    var selectors=['data-i18n','data-i18n-placeholder','data-i18n-title','data-i18n-aria-label','data-i18n-alt'];
    selectors.forEach(function(attr){
      var elements=Array.from(root.querySelectorAll('['+attr+']'));
      if(root.matches&&root.matches('['+attr+']'))elements.unshift(root);
      elements.forEach(function(el){
        var value=window.popT(el.getAttribute(attr));
        // Text markers belong on leaves: never remove links, icons or user content.
        var key=el.getAttribute(attr),colon=key.indexOf(':'),ns=colon<0?'common':key.slice(0,colon),path=colon<0?key:key.slice(colon+1);
        var original=lookup((d.locale==='zh-CN'?d.resources:d.fallback||{})[ns],path);
        function unchanged(current){return current==null||typeof current!=='string'||current.trim()===value.trim()||current.trim()===String(original==null?'':original).trim();}
        if(attr==='data-i18n'){if(!el.children.length&&unchanged(el.textContent))el.textContent=value;}
        else if(unchanged(el.getAttribute(attr.slice(10))))el.setAttribute(attr.slice(10),value);
      });
    });
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){window.popApply();},{once:true});
  else window.popApply();
})();
`

const safeJson = (value: unknown): string => JSON.stringify(value)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export function injectI18n(html: string, locale: SupportedLocale): string {
  const t = createServerT(locale)
  // Explicit leaf markers only; never search/replace arbitrary project text.
  let result = html.replace(/(<([a-z][\w-]*)\b[^>]*\bdata-i18n="([\w:.-]+)"[^>]*>)([^<]*)(<\/\2>)/gi,
    (_all, open, _tag, key, _text, close) => open + escapeHtml(t(key)) + close)
  if (/<html\b[^>]*\blang="[^"]*"/i.test(result)) result = result.replace(/(<html\b[^>]*\blang=")[^"]*(")/i, '$1' + locale + '$2')
  else if (/<html\b/i.test(result)) result = result.replace(/<html\b/i, '<html lang="' + locale + '"')
  const displayTerms: Record<string, string> = Object.create(null) as Record<string, string>
  for (const ns of ['workbench', 'nodes', 'assistant', 'onboarding', 'external', 'editing', 'workflow', 'admin'] as const) {
    for (const [key, value] of Object.entries(ALL_RESOURCES['zh-CN'][ns])) displayTerms[value] = ns + ':' + key
  }
  const data = safeJson({ locale, resources: ALL_RESOURCES[locale], fallback: locale==='zh-CN'?{}:ALL_RESOURCES['zh-CN'], displayTerms })
  const script = '<script>window.__POPXTV_I18N__=' + data + ';' + I18N_RUNTIME + '</script>'
  // Some legacy pages omit head/html; keep their valid fragment semantics.
  return /<head\b[^>]*>/i.test(result)
    ? result.replace(/<head\b[^>]*>/i, open => open + script)
    : result.replace(/<!doctype html>/i, '<!doctype html>' + script)
}
