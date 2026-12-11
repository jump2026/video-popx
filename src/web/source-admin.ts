/**
 * 源站连接管理页面（M2）
 *
 * 路径：/admin/source
 * 功能：配置、测试、保存源站连接
 */

import { PALETTE_CSS } from './theme.ts'

export const SOURCE_ADMIN_PAGE = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title data-i18n="sourceAdmin:pageTitle">源站连接 · PopxTV</title>
<script>try{if(localStorage.getItem('pop_theme')==='light')document.documentElement.classList.add('light')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 26' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='3' y1='4' x2='26' y2='23' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%237155f5'/%3E%3Cstop offset='.48' stop-color='%23b34be8'/%3E%3Cstop offset='1' stop-color='%23ff6b8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7' stroke='url(%23g)' stroke-width='4.6' stroke-linecap='round'/%3E%3Cpath d='M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z' fill='url(%23g)'/%3E%3C/svg%3E">
<style>
${PALETTE_CSS}
  :root{--bg:var(--c141414);--float:var(--c262626);--line:var(--c363636);--text:var(--cf7f7f7);--dim:var(--c919191);--surface:var(--c171717);--groove:var(--c101010);--sh-card:0 6px 18px #0006;--accent:var(--c09caf5);--danger:var(--cff8a7a);--success:var(--c25b965)}
  *{box-sizing:border-box}
  @font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;
    src:url("/assets/fonts/Inter-latin-variable.woff2") format("woff2");
    unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+2074,
      U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
  body{margin:0;background:var(--bg);color:var(--text);
    -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
    font:14px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Inter","Noto Sans SC","Microsoft YaHei",sans-serif}
  header{display:flex;align-items:center;gap:12px;padding:14px 22px;border-bottom:1px solid var(--line)}
  header h1{font-size:15px;font-weight:600;margin:0;letter-spacing:.5px}
  header .sp{flex:1}
  header a{font-size:13px;text-decoration:none;color:var(--accent)}
  main{max-width:620px;margin:0 auto;padding:40px 22px 72px}

  .card{background:var(--surface);border:1px solid var(--line);border-radius:12px;
    box-shadow:var(--sh-card);padding:20px;margin-bottom:16px}
  .card h2{font-size:16px;font-weight:600;margin:0 0 4px;color:var(--text)}
  .card p{margin:0 0 16px;color:var(--dim);font-size:13px;line-height:1.6}

  .form-group{margin-bottom:16px}
  .form-group label{display:block;margin-bottom:6px;font-size:13px;font-weight:500;color:var(--text)}
  .form-group input{box-sizing:border-box;width:100%;height:40px;padding:0 12px;
    border:1px solid var(--line);border-radius:8px;background:var(--groove);color:var(--text);
    font:inherit;font-size:13px;transition:border-color .15s}
  .form-group input:focus{outline:none;border-color:var(--accent)}
  .form-group .hint{margin-top:4px;font-size:12px;color:var(--dim)}

  .btn{width:100%;height:44px;border:0;border-radius:8px;font-size:15px;font-weight:600;
    cursor:pointer;font-family:inherit;transition:all .15s;letter-spacing:.5px}
  .btn-primary{background:var(--accent);color:#000}
  .btn-primary:hover{filter:brightness(1.1)}
  .btn-primary:active{filter:brightness(0.95)}
  .btn-primary:disabled{opacity:.45;cursor:default;filter:none}
  .btn-secondary{background:transparent;color:var(--dim);border:1px solid var(--line)}
  .btn-secondary:hover{color:var(--text);border-color:var(--c525252)}
  .btn-secondary:disabled{opacity:.45;cursor:default}
  .btn-danger{background:var(--danger);color:#000}
  .btn-danger:hover{filter:brightness(1.1)}

  .btn-group{display:flex;gap:8px;margin-top:16px}
  .btn-group .btn{flex:1}

  .message{padding:12px 16px;border-radius:8px;font-size:13px;margin-bottom:16px;line-height:1.6}
  .message.error{background:var(--danger);color:#000}
  .message.success{background:var(--success);color:#000}
  .message.info{background:var(--float);color:var(--text);border:1px solid var(--line)}
  .message:empty{display:none}

  .status{display:flex;align-items:center;gap:8px;padding:12px;background:var(--groove);
    border-radius:8px;font-size:13px}
  .status-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
  .status-dot.on{background:var(--success)}
  .status-dot.off{background:var(--dim)}
  .status-text{flex:1;color:var(--text)}
  .status-meta{color:var(--dim);font-size:12px}

  .loading{display:inline-block;width:14px;height:14px;border:2px solid currentColor;
    border-top-color:transparent;border-radius:50%;animation:spin .6s linear infinite;
    margin-right:8px;vertical-align:middle}
  @keyframes spin{to{transform:rotate(360deg)}}

  @media (max-width:640px){
    header{padding:12px 16px}
    main{padding:24px 14px 56px}
    .card{padding:16px}
  }
</style>
</head>
<body>
  <header>
    <h1 data-i18n="sourceAdmin:title">源站连接</h1>
    <span class="sp"></span>
    <a href="/" data-i18n="workbench:back">返回</a>
  </header>

  <main>
    <!-- 当前状态 -->
    <div class="card">
      <h2 data-i18n="sourceAdmin:status">连接状态</h2>
      <p data-i18n="sourceAdmin:intro">开源站的 AI 请求由官方源站代理执行。配置源站连接后即可使用 AI 功能。</p>
      <div class="status" id="status">
        <span class="status-dot off"></span>
        <span class="status-text" data-i18n="sourceAdmin:checking">正在检查...</span>
      </div>
    </div>

    <!-- 配置表单 -->
    <div class="card">
      <h2 data-i18n="sourceAdmin:configure">配置源站</h2>
      <div class="message" id="message"></div>

      <form id="config-form">
        <div class="form-group">
          <label for="baseUrl" data-i18n="sourceAdmin:baseUrl">源站 Base URL</label>
          <input type="url" id="baseUrl" required placeholder="https://sea-e06ab6c341.host.popx.com">
          <div class="hint" data-i18n="sourceAdmin:addressHint">测试环境地址，由官方提供</div>
        </div>

        <div class="form-group">
          <label for="skey" data-i18n="sourceAdmin:skey">连接密钥 (skey)</label>
          <input type="password" id="skey" required minlength="16" placeholder="请输入由官方签发的 skey" data-i18n-placeholder="sourceAdmin:skeyPlaceholder">
          <div class="hint" data-i18n="sourceAdmin:skeyHint">在源站后台 → 开源站页签发</div>
        </div>

        <div class="btn-group">
          <button type="button" class="btn btn-secondary" id="btn-test" data-i18n="sourceAdmin:verify">测试连接</button>
          <button type="submit" class="btn btn-primary" id="btn-save" data-i18n="sourceAdmin:save">保存配置</button>
        </div>
      </form>

      <div class="btn-group" id="delete-section" style="display:none">
        <button type="button" class="btn btn-danger" id="btn-delete" data-i18n="sourceAdmin:delete">删除配置</button>
      </div>
    </div>
  </main>

  <script>
    const form = document.getElementById('config-form')
    const baseUrlInput = document.getElementById('baseUrl')
    const skeyInput = document.getElementById('skey')
    const btnTest = document.getElementById('btn-test')
    const btnSave = document.getElementById('btn-save')
    const btnDelete = document.getElementById('btn-delete')
    const message = document.getElementById('message')
    const status = document.getElementById('status')
    const deleteSection = document.getElementById('delete-section')

    // 显示消息
    function showMessage(text, type = 'info') {
      message.textContent = text
      message.className = 'message ' + type
      setTimeout(() => {
        message.textContent = ''
      }, 5000)
    }

    // 更新状态显示
    function updateStatus(configured, baseUrl, lastVerified) {
      const dot = status.querySelector('.status-dot')
      const text = status.querySelector('.status-text')

      if (configured) {
        dot.className = 'status-dot on'
        const strong = document.createElement('strong')
        strong.textContent = window.popT('sourceAdmin:connected')
        text.replaceChildren(strong, document.createTextNode(' ' + String(baseUrl || '')))
        if (lastVerified) {
          const meta = document.createElement('span')
          meta.className = 'status-meta'
          meta.textContent = window.popT('sourceAdmin:lastVerified') + new Date(lastVerified).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN')
          text.append(document.createElement('br'), meta)
        }
        deleteSection.style.display = 'block'
      } else {
        dot.className = 'status-dot off'
        text.textContent = ((window.popT?window.popT("workbench:notConfigured"):"未配置"))
        deleteSection.style.display = 'none'
      }
    }

    // 加载当前状态
    async function loadStatus() {
      try {
        const res = await fetch('/api/source/status')
        const data = await res.json()

        if (data.configured) {
          updateStatus(true, data.baseUrl, data.lastVerified)
          baseUrlInput.value = data.baseUrl
        } else {
          updateStatus(false)
        }
      } catch (err) {
        status.querySelector('.status-text').textContent = window.popT('sourceAdmin:loadFailed')
      }
    }

    // 测试连接
    btnTest.addEventListener('click', async () => {
      const baseUrl = baseUrlInput.value.trim()
      const skey = skeyInput.value.trim()

      if (!baseUrl || !skey) {
        showMessage(window.popT('sourceAdmin:completeConfig'), 'error')
        return
      }

      btnTest.disabled = true
      btnTest.innerHTML = ("<span class=\"loading\"></span>" + (window.popH?window.popH("sourceAdmin:verifyBusy"):"测试中..."))

      try {
        const res = await fetch('/api/source/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseUrl, skey })
        })

        const data = await res.json()

        if (res.ok) {
          showMessage(((window.popT?window.popT("sourceAdmin:verifySuccess"):"连接成功！可以保存配置。")), 'success')
        } else {
          showMessage(((window.popT?window.popT("sourceAdmin:verifyFailed"):"连接失败：")) + (data.error || ((window.popT?window.popT("workbench:unknownError"):"未知错误"))), 'error')
        }
      } catch (err) {
        showMessage(((window.popT?window.popT("workbench:networkError"):"网络错误：")) + err.message, 'error')
      } finally {
        btnTest.disabled = false
        btnTest.textContent = ((window.popT?window.popT("sourceAdmin:verify"):"测试连接"))
      }
    })

    // 保存配置
    form.addEventListener('submit', async (e) => {
      e.preventDefault()

      const baseUrl = baseUrlInput.value.trim()
      const skey = skeyInput.value.trim()

      btnSave.disabled = true
      btnSave.innerHTML = ("<span class=\"loading\"></span>" + (window.popH?window.popH("sourceAdmin:saveBusy"):"保存中..."))

      try {
        const res = await fetch('/api/source/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseUrl, skey })
        })

        const data = await res.json()

        if (res.ok) {
          showMessage(((window.popT?window.popT("sourceAdmin:saveSuccess"):"配置已保存！")), 'success')
          await loadStatus()
          skeyInput.value = '' // 清空密钥输入
        } else {
          showMessage(((window.popT?window.popT("sourceAdmin:saveFailed"):"保存失败：")) + (data.error || ((window.popT?window.popT("workbench:unknownError"):"未知错误"))), 'error')
        }
      } catch (err) {
        showMessage(((window.popT?window.popT("workbench:networkError"):"网络错误：")) + err.message, 'error')
      } finally {
        btnSave.disabled = false
        btnSave.textContent = ((window.popT?window.popT("sourceAdmin:save"):"保存配置"))
      }
    })

    // 删除配置
    btnDelete.addEventListener('click', async () => {
      if (!confirm(((window.popT?window.popT("sourceAdmin:deleteConfirm"):"确定要删除源站配置吗？删除后将无法使用 AI 功能。")))) {
        return
      }

      btnDelete.disabled = true
      btnDelete.innerHTML = ("<span class=\"loading\"></span>" + (window.popH?window.popH("sourceAdmin:deleteBusy"):"删除中..."))

      try {
        const res = await fetch('/api/source', {
          method: 'DELETE'
        })

        const data = await res.json()

        if (res.ok) {
          showMessage(((window.popT?window.popT("sourceAdmin:deleted"):"配置已删除")), 'success')
          baseUrlInput.value = ''
          skeyInput.value = ''
          await loadStatus()
        } else {
          showMessage(((window.popT?window.popT("sourceAdmin:deleteFailed"):"删除失败：")) + (data.error || ((window.popT?window.popT("workbench:unknownError"):"未知错误"))), 'error')
        }
      } catch (err) {
        showMessage(((window.popT?window.popT("workbench:networkError"):"网络错误：")) + err.message, 'error')
      } finally {
        btnDelete.disabled = false
        btnDelete.textContent = ((window.popT?window.popT("sourceAdmin:delete"):"删除配置"))
      }
    })

    // 初始化
    loadStatus()
  </script>
</body>
</html>`
