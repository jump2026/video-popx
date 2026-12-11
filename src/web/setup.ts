/** First-install browser logic, shared locale runtime is injected before this script. */
export const SETUP_JS = String.raw`
  const modeCards = document.querySelectorAll('.mode-card')
  const singleForm = document.getElementById('singleForm')
  const multiForm = document.getElementById('multiForm')
  let selectedMode = null
  let installing = false
  const encryptionMode = document.getElementById('setupEncryptionMode')
  const encryptionFile = document.getElementById('setupEncryptionFile')
  encryptionMode.onchange = () => { document.getElementById('setupEncryptionImport').hidden = encryptionMode.value !== 'import' }
  async function encryptionInput() {
    if (encryptionMode.value !== 'import') return {mode:'auto'}
    const file = encryptionFile.files[0]
    if (!file || file.size > 32768) throw new Error(popT('setup:invalidKeyFile'))
    return {mode:'import',privateKeyPem:await file.text()}
  }

  function setInstalling(on, form) {
    installing = on
    modeCards.forEach(card => { card.disabled = on })
    encryptionMode.disabled = on; encryptionFile.disabled = on
    const button = form.querySelector('[type="submit"]')
    button.disabled = on
    button.textContent = on ? popT('setup:saving') : form === singleForm ? popT('setup:create') : popT('setup:save')
    form.setAttribute('aria-busy', String(on))
  }

  // 模式选择
  modeCards.forEach(card => {
    card.addEventListener('click', () => {
      if (installing) return
      modeCards.forEach(c => { c.classList.remove('selected'); c.setAttribute('aria-pressed', 'false') })
      card.classList.add('selected')
      card.setAttribute('aria-pressed', 'true')
      selectedMode = card.dataset.mode

      singleForm.style.display = selectedMode === 'single' ? 'block' : 'none'
      multiForm.style.display = selectedMode === 'multi' ? 'block' : 'none'
    })
  })

  // 单用户提交
  singleForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (installing) return
    const data = new FormData(singleForm)
    const username = data.get('username')
    const password = data.get('password')
    const passwordConfirm = data.get('passwordConfirm')

    if (password !== passwordConfirm) {
      document.getElementById('singleError').textContent = popT('setup:passwordMismatch')
      return
    }

    document.getElementById('singleError').textContent = ''
    setInstalling(true, singleForm)
    try {
      const encryption = await encryptionInput()
      const res = await fetch('/setup/single', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password, encryption })
      })
      const result = await res.json()

      if (res.ok) {
        encryptionFile.value = ''
        window.location.href = result.redirect
      } else {
        document.getElementById('singleError').textContent = result.error || popT('setup:failed')
      }
    } catch (err) {
      document.getElementById('singleError').textContent = err.message || popT('setup:networkError')
    } finally { setInstalling(false, singleForm) }
  })

  // 多用户提交
  multiForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (installing) return
    const data = new FormData(multiForm)
    const oidc = {
      issuer: data.get('issuer'),
      clientId: data.get('clientId'),
      clientSecret: data.get('clientSecret'),
      redirectUri: data.get('redirectUri'),
      scope: data.get('scope')
    }

    document.getElementById('multiError').textContent = ''
    setInstalling(true, multiForm)
    try {
      const encryption = await encryptionInput()
      const res = await fetch('/setup/multi', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({},oidc,{encryption}))
      })
      const result = await res.json()

      if (res.ok) {
        encryptionFile.value = ''
        window.location.href = result.redirect
      } else {
        document.getElementById('multiError').textContent = result.error || popT('setup:failed')
      }
    } catch (err) {
      document.getElementById('multiError').textContent = err.message || popT('setup:networkError')
    } finally { setInstalling(false, multiForm) }
  })

  let localeSaving = false
  const language = document.getElementById('setupLanguage')
  language.value = window.__POPXTV_I18N__.locale
  language.onchange = async () => {
    if (localeSaving) return
    // File fields cannot be restored across a reload. Keep the filled form intact.
    const dirty = Array.from(document.querySelectorAll('input')).some(el => el.type === 'file' ? el.files.length : el.value !== el.defaultValue)
    if (installing || dirty) {
      language.value = window.__POPXTV_I18N__.locale
      document.getElementById('setupLanguageError').textContent = popT('account:unsaved')
      return
    }
    language.disabled = true
    localeSaving = true
    let edited = false
    const markEdited = () => { edited = true }
    for (const event of ['input','change','pointerdown','keydown']) document.addEventListener(event, markEdited, true)
    document.getElementById('setupLanguageError').textContent = ''
    try {
      const response = await fetch('/api/me/locale', {method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({locale:language.value})})
      if (!response.ok) throw Error('locale_save_failed')
      if (edited || installing) {
        language.value = window.__POPXTV_I18N__.locale
        document.getElementById('setupLanguageError').textContent = popT('account:unsaved')
        return
      }
      location.reload()
    } catch {
      language.disabled = false; language.value = window.__POPXTV_I18N__.locale
      document.getElementById('setupLanguageError').textContent = popT('account:switchFailed')
    } finally {
      localeSaving = false; language.disabled = false
      for (const event of ['input','change','pointerdown','keydown']) document.removeEventListener(event, markEdited, true)
    }
  }
`
