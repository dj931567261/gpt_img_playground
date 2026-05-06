function renderAdminUiScript() {
  return String.raw`
  <script>
    (() => {
      let gate = null
      let channels = []
      let channelForm
      let channelResult
      let channelsTable
      let createForm
      let createResult
      let createKeyButton
      let keyChannel
      let keyModel
      let keysTable
      let logsTable
      let adminNotice
      let refreshRunId = 0

      function requireGate() {
        if (!gate) throw new Error('后台界面尚未完成初始化')
        return gate
      }

      function api(path, options = {}) {
        return requireGate().api(path, options)
      }

      function setNotice(el, text, isError = false) {
        return requireGate().setNotice(el, text, isError)
      }

      function removeAllChildren(el) {
        while (el.firstChild) el.removeChild(el.firstChild)
      }

      function appendText(parent, text) {
        parent.appendChild(document.createTextNode(text))
      }

      function appendOption(select, value, label) {
        const option = document.createElement('option')
        option.value = value
        option.textContent = label
        select.appendChild(option)
      }

      function copyText(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          return navigator.clipboard.writeText(text)
        }

        return new Promise((resolve, reject) => {
          const textarea = document.createElement('textarea')
          textarea.value = text
          textarea.setAttribute('readonly', 'readonly')
          textarea.style.position = 'fixed'
          textarea.style.opacity = '0'
          textarea.style.pointerEvents = 'none'
          document.body.appendChild(textarea)
          textarea.focus()
          textarea.select()
          try {
            if (!document.execCommand('copy')) {
              throw new Error('复制失败，请手动保存')
            }
            resolve()
          } catch (error) {
            reject(error)
          } finally {
            document.body.removeChild(textarea)
          }
        })
      }

      function createCells(tr, count) {
        const cells = []
        for (let index = 0; index < count; index += 1) {
          const td = document.createElement('td')
          cells.push(td)
          tr.appendChild(td)
        }
        return cells
      }

      function renderTableShell(table, headers) {
        removeAllChildren(table)
        const thead = document.createElement('thead')
        const headRow = document.createElement('tr')
        for (const label of headers) {
          const th = document.createElement('th')
          th.textContent = label
          headRow.appendChild(th)
        }
        thead.appendChild(headRow)
        const tbody = document.createElement('tbody')
        table.appendChild(thead)
        table.appendChild(tbody)
        return tbody
      }

      function isNodeConnected(node) {
        if (!node) return false
        if (typeof node.isConnected === 'boolean') return node.isConnected
        return document.documentElement.contains(node)
      }

      function formToObject(form) {
        const payload = {}
        for (let index = 0; index < form.elements.length; index += 1) {
          const control = form.elements[index]
          if (!control.name || control.disabled) continue
          if ((control.type === 'checkbox' || control.type === 'radio') && !control.checked) continue
          payload[control.name] = control.value
        }
        return payload
      }

      function getNamedFormControl(form, name) {
        return form.querySelector('[name="' + name + '"]')
      }

      function selectedChannel() {
        return channels.find((channel) => channel.id === keyChannel.value)
      }

      function applySelectedChannelDefault(force = false) {
        const channel = selectedChannel()
        if (!channel) return
        if (force || !keyModel.value.trim()) {
          keyModel.value = channel.defaultModel || ''
        }
      }

      function renderChannelOptions() {
        removeAllChildren(keyChannel)
        const enabledChannels = channels.filter((channel) => channel.enabled)
        for (const channel of enabledChannels) {
          const option = document.createElement('option')
          option.value = channel.id
          option.textContent = channel.name + (channel.defaultModel ? ' / ' + channel.defaultModel : '')
          keyChannel.appendChild(option)
        }
        const hasEnabledChannel = enabledChannels.length > 0
        keyChannel.disabled = !hasEnabledChannel
        keyModel.disabled = !hasEnabledChannel
        createKeyButton.disabled = !hasEnabledChannel
        if (!hasEnabledChannel) {
          keyModel.value = ''
          appendOption(keyChannel, '', '请先创建并启用上游渠道')
        } else {
          applySelectedChannelDefault(true)
        }
      }

      function renderEmptyRow(tbody, colspan, message) {
        const tr = document.createElement('tr')
        const td = document.createElement('td')
        td.colSpan = colspan
        td.className = 'muted'
        td.textContent = message
        tr.appendChild(td)
        tbody.appendChild(tr)
      }

      function renderChannels(nextChannels) {
        channels = nextChannels
        channelsTable.className = 'channels-table'
        const tbody = renderTableShell(channelsTable, ['名称', 'API URL', 'API Key', '模式', 'Codex', '默认模型', '状态', '操作'])
        const actionHeader = channelsTable.querySelectorAll('th')[7]
        if (actionHeader) actionHeader.className = 'sticky-actions'
        if (!channels.length) {
          renderEmptyRow(tbody, 8, '暂无上游渠道，请先创建并启用渠道。')
        }
        for (const channel of channels) {
          const tr = document.createElement('tr')
          const cells = createCells(tr, 8)
          const name = document.createElement('input')
          name.className = 'channel-list-control'
          name.value = channel.name || ''
          const url = document.createElement('input')
          url.className = 'channel-list-control'
          url.value = channel.upstreamApiUrl || ''
          const apiKey = document.createElement('input')
          apiKey.className = 'channel-list-control'
          apiKey.type = 'password'
          apiKey.placeholder = (channel.upstreamApiKeyMasked || '已保存') + '（留空不变）'
          const apiMode = document.createElement('select')
          apiMode.className = 'channel-list-control'
          appendOption(apiMode, 'images', 'Images')
          appendOption(apiMode, 'responses', 'Responses')
          apiMode.value = channel.apiMode || 'images'
          const codexCli = document.createElement('select')
          codexCli.className = 'channel-list-control'
          appendOption(codexCli, 'true', '开启')
          appendOption(codexCli, 'false', '关闭')
          codexCli.value = channel.codexCli ? 'true' : 'false'
          const defaultModel = document.createElement('input')
          defaultModel.className = 'channel-list-control'
          defaultModel.value = channel.defaultModel || ''
          cells[0].appendChild(name)
          cells[1].appendChild(url)
          cells[2].appendChild(apiKey)
          cells[3].appendChild(apiMode)
          cells[4].appendChild(codexCli)
          cells[5].appendChild(defaultModel)
          cells[6].textContent = channel.enabled ? '启用' : '停用'
          const save = document.createElement('button')
          save.className = 'secondary'
          save.textContent = '保存'
          save.onclick = () => runAdminAction(async () => {
            const payload = {
              name: name.value,
              upstreamApiUrl: url.value,
              apiMode: apiMode.value,
              codexCli: codexCli.value === 'true',
              defaultModel: defaultModel.value,
            }
            if (apiKey.value.trim()) payload.upstreamApiKey = apiKey.value.trim()
            await api('/api/admin/upstream-channels/' + channel.id, { method: 'PATCH', body: JSON.stringify(payload) })
            setNotice(channelResult, '渠道已保存')
            await refresh()
          }, channelResult)
          const toggle = document.createElement('button')
          toggle.className = channel.enabled ? 'danger' : 'secondary'
          toggle.textContent = channel.enabled ? '停用' : '启用'
          toggle.onclick = () => runAdminAction(async () => {
            await api('/api/admin/upstream-channels/' + channel.id, { method: 'PATCH', body: JSON.stringify({ enabled: !channel.enabled }) })
            await refresh()
          }, channelResult)
          const removeButton = document.createElement('button')
          removeButton.className = 'danger'
          removeButton.textContent = '删除'
          removeButton.onclick = () => {
            if (!window.confirm('确认删除/停用上游渠道「' + (channel.name || channel.id) + '」？\n\n当前后端会将该渠道停用，已关联的托管 Key 可能无法继续使用。')) return
            runAdminAction(async () => {
              await api('/api/admin/upstream-channels/' + channel.id, { method: 'DELETE' })
              await refresh()
              setNotice(channelResult, '渠道已删除/停用，列表已刷新')
            }, channelResult)
          }
          const actionRow = document.createElement('div')
          actionRow.className = 'action-row'
          actionRow.appendChild(save)
          actionRow.appendChild(toggle)
          actionRow.appendChild(removeButton)
          cells[7].className = 'sticky-actions actions-cell'
          cells[7].appendChild(actionRow)
          tbody.appendChild(tr)
        }
        renderChannelOptions()
      }

      function upsertChannelInList(channel) {
        refreshRunId += 1
        renderChannels([channel, ...channels.filter((item) => item.id !== channel.id)])
      }

      function renderKeys(keys) {
        const tbody = renderTableShell(keysTable, ['名称', 'Key', '渠道', '模型/模式', '额度', '状态', '操作'])
        if (!keys.length) {
          renderEmptyRow(tbody, 7, '暂无托管 Key。')
        }
        for (const key of keys) {
          const tr = document.createElement('tr')
          const cells = createCells(tr, 7)
          cells[0].textContent = key.name || '-'
          cells[1].textContent = key.keyPrefix
          cells[2].textContent = key.channelName || key.channelId || '-'
          cells[3].textContent = key.model + ' / ' + key.apiMode + (key.codexCli ? ' / Codex' : '')
          cells[4].textContent = key.quotaRemaining + ' / ' + key.quotaTotal
          cells[5].textContent = key.enabled ? '启用' : '停用'
          const quota = document.createElement('input')
          quota.type = 'number'
          quota.min = '0'
          quota.value = key.quotaRemaining
          quota.style.width = '88px'
          const saveQuota = document.createElement('button')
          saveQuota.className = 'secondary'
          saveQuota.textContent = '保存额度'
          saveQuota.onclick = () => runAdminAction(async () => {
            await api('/api/admin/managed-keys/' + key.id, { method: 'PATCH', body: JSON.stringify({ quotaRemaining: Number(quota.value) }) })
            await refresh()
          }, createResult)
          const toggle = document.createElement('button')
          toggle.className = key.enabled ? 'danger' : 'secondary'
          toggle.textContent = key.enabled ? '停用' : '启用'
          toggle.onclick = () => runAdminAction(async () => {
            await api('/api/admin/managed-keys/' + key.id, { method: 'PATCH', body: JSON.stringify({ enabled: !key.enabled }) })
            await refresh()
          }, createResult)
          const copy = document.createElement('button')
          copy.className = 'secondary'
          copy.textContent = '复制 Key'
          copy.disabled = !key.secretAvailable
          if (!key.secretAvailable) {
            copy.title = '旧版本创建的托管 Key 未保存可复制明文，请重新创建'
          }
          copy.onclick = () => runAdminAction(async () => {
            const secret = await api('/api/admin/managed-keys/' + key.id + '/secret')
            await copyText(secret.managedKey)
            setNotice(createResult, '托管 Key 已复制到剪贴板：' + (key.name || key.keyPrefix))
          }, createResult)
          cells[6].appendChild(quota)
          appendText(cells[6], ' ')
          cells[6].appendChild(saveQuota)
          appendText(cells[6], ' ')
          cells[6].appendChild(copy)
          appendText(cells[6], ' ')
          cells[6].appendChild(toggle)
          tbody.appendChild(tr)
        }
      }

      function renderLogs(logs) {
        const tbody = renderTableShell(logsTable, ['时间', 'Key', '渠道', '状态', '图片', '额度', '模型/模式', '错误', '耗时'])
        if (!logs.length) {
          renderEmptyRow(tbody, 9, '暂无请求日志。')
        }
        for (const log of logs) {
          const tr = document.createElement('tr')
          const cells = createCells(tr, 9)
          cells[0].textContent = new Date(log.createdAt).toLocaleString()
          cells[1].textContent = log.managedKeyName || log.keyPrefix
          cells[2].textContent = log.upstreamChannelName || log.upstreamChannelId || '-'
          cells[3].textContent = log.status
          cells[4].textContent = log.imageCountReturned + ' / ' + log.imageCountRequested
          cells[5].textContent = '-' + log.quotaCost + ' / +' + log.quotaRefunded
          cells[6].textContent = [log.model, log.apiMode].filter(Boolean).join(' / ')
          cells[7].textContent = [log.errorCode, log.errorMessage].filter(Boolean).join(': ')
          cells[8].textContent = log.durationMs == null ? '-' : log.durationMs + 'ms'
          tbody.appendChild(tr)
        }
      }

      async function refresh() {
        if (!gate) return false
        const runId = ++refreshRunId
        const [channelsResult, keysResult, logsResult] = await Promise.allSettled([
          api('/api/admin/upstream-channels'),
          api('/api/admin/managed-keys'),
          api('/api/admin/request-logs?limit=100'),
        ])
        if (runId !== refreshRunId || !gate) return false

        const failures = []
        if (channelsResult.status === 'fulfilled') {
          renderChannels(channelsResult.value)
        } else {
          failures.push('上游渠道')
        }
        if (keysResult.status === 'fulfilled') {
          renderKeys(keysResult.value)
        } else {
          failures.push('托管 Key')
        }
        if (logsResult.status === 'fulfilled') {
          renderLogs(logsResult.value)
        } else {
          failures.push('请求日志')
        }

        if (failures.length) {
          throw new Error(failures.join('、') + '刷新失败，请稍后重试。')
        }
        return true
      }

      async function runAdminAction(action, noticeEl = adminNotice) {
        try {
          await action()
        } catch (err) {
          if (isNodeConnected(noticeEl)) setNotice(noticeEl, err.message || '请求失败', true)
        }
      }

      function bind(nextGate) {
        gate = nextGate
        channels = []
        refreshRunId = 0
        channelForm = document.getElementById('channelForm')
        channelResult = document.getElementById('channelResult')
        channelsTable = document.getElementById('channelsTable')
        createForm = document.getElementById('createForm')
        createResult = document.getElementById('createResult')
        createKeyButton = document.getElementById('createKeyButton')
        keyChannel = document.getElementById('keyChannel')
        keyModel = document.getElementById('keyModel')
        keysTable = document.getElementById('keysTable')
        logsTable = document.getElementById('logsTable')
        adminNotice = document.getElementById('adminNotice')

        document.getElementById('logoutButton').onclick = () => requireGate().returnToLogin('已退出，请重新登录。')
        document.getElementById('refresh').onclick = () => runAdminAction(refresh)
        keyChannel.onchange = () => applySelectedChannelDefault(true)

        channelForm.onsubmit = async (event) => {
          event.preventDefault()
          const payload = formToObject(channelForm)
          payload.codexCli = payload.codexCli === 'true'
          await runAdminAction(async () => {
            const createdChannel = await api('/api/admin/upstream-channels', { method: 'POST', body: JSON.stringify(payload) })
            upsertChannelInList(createdChannel)
            channelForm.reset()
            const upstreamApiUrl = getNamedFormControl(channelForm, 'upstreamApiUrl')
            const defaultModel = getNamedFormControl(channelForm, 'defaultModel')
            if (upstreamApiUrl) upstreamApiUrl.value = 'https://api.openai.com/v1'
            if (defaultModel) defaultModel.value = 'gpt-image-2'
            try {
              const refreshed = await refresh()
              if (refreshed && !channels.some((channel) => channel.id === createdChannel.id)) {
                upsertChannelInList(createdChannel)
              }
              setNotice(channelResult, refreshed ? '渠道创建成功，列表已刷新' : '渠道创建成功，列表已更新')
            } catch (err) {
              setNotice(channelResult, '渠道创建成功，列表已更新；' + (err.message || '其他数据刷新失败'), true)
            }
          }, channelResult)
        }

        createForm.onsubmit = async (event) => {
          event.preventDefault()
          const payload = formToObject(createForm)
          payload.quotaTotal = Number(payload.quotaTotal)
          await runAdminAction(async () => {
            const created = await api('/api/admin/managed-keys', { method: 'POST', body: JSON.stringify(payload) })
            setNotice(createResult, '创建成功。明文托管 Key 只显示一次，请立即保存：\n' + created.managedKey)
            const channelId = keyChannel.value
            createForm.reset()
            keyChannel.value = channelId
            applySelectedChannelDefault(true)
            await refresh()
          }, createResult)
        }
      }

      function destroy() {
        refreshRunId += 1
        gate = null
        channels = []
      }

      window.__gptImageAdminUi = {
        bind,
        destroy,
        refresh,
        notice: (text, isError = false) => setNotice(adminNotice, text, isError),
      }
    })()
  </script>`
}

export function renderAdminContent() {
  return String.raw`
    <section>
      <div class="row admin-toolbar">
        <div>
          <h2>管理控制台</h2>
          <p>已通过管理员 Token 验证。后台 API 仍会在每次请求中使用 Bearer Token 鉴权。</p>
        </div>
        <div class="row">
          <button id="refresh" class="secondary" type="button">刷新数据</button>
          <button id="logoutButton" class="danger" type="button">退出 / 重新登录</button>
        </div>
      </div>
      <div id="adminNotice" style="margin-top: 12px"></div>
    </section>

    <section>
      <h2>创建上游渠道</h2>
      <form id="channelForm" class="grid">
        <label>渠道名称<input name="name" placeholder="OpenAI 主渠道" required /></label>
        <label>上游 API URL<input name="upstreamApiUrl" value="https://api.openai.com/v1" required /></label>
        <label>上游 API Key<input name="upstreamApiKey" type="password" placeholder="sk-..." required /></label>
        <label>接口模式<select name="apiMode"><option value="images">Images</option><option value="responses">Responses</option></select></label>
        <label>Codex CLI 兼容<select name="codexCli"><option value="true">开启</option><option value="false">关闭</option></select></label>
        <label>默认模型<input name="defaultModel" value="gpt-image-2" /></label>
        <div class="row"><button type="submit">创建渠道</button></div>
      </form>
      <div id="channelResult" style="margin-top: 12px"></div>
    </section>

    <section>
      <h2>上游渠道列表</h2>
      <p>渠道列表只显示脱敏 API Key；编辑时如不填写新 Key，则保留原 Key。</p>
      <div class="scroll"><table id="channelsTable"></table></div>
    </section>

    <section>
      <h2>创建托管 Key</h2>
      <form id="createForm" class="grid">
        <label>名称<input name="name" placeholder="demo key" /></label>
        <label>可用次数<input name="quotaTotal" type="number" min="1" value="10" required /></label>
        <label>上游渠道<select id="keyChannel" name="channelId" required></select></label>
        <label>模型 ID<input id="keyModel" name="model" placeholder="跟随渠道默认模型" required /></label>
        <div class="row"><button id="createKeyButton" type="submit">创建 Key</button></div>
      </form>
      <div class="muted" style="margin-top: 8px">创建 Key 时只关联上游渠道和模型，不再重复填写上游 API URL / API Key / API mode / Codex CLI。</div>
      <div id="createResult" style="margin-top: 12px"></div>
    </section>

    <section>
      <h2>托管 Key 列表</h2>
      <div class="scroll"><table id="keysTable"></table></div>
    </section>

    <section>
      <h2>最近请求日志</h2>
      <p>日志不保存图片、参考图、遮罩、完整提示词或任何明文密钥。</p>
      <div class="scroll"><table id="logsTable"></table></div>
    </section>` + renderAdminUiScript()
}

export function renderAdminPage() {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GPT Image Playground Admin</title>
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; background: #f4f7fb; color: #1f2937; }
    main { max-width: 1180px; margin: 0 auto; padding: 28px 16px 48px; }
    h1 { margin: 0 0 8px; font-size: 28px; }
    h2 { margin: 0 0 16px; font-size: 18px; }
    p { color: #64748b; }
    section { background: rgba(255,255,255,.88); border: 1px solid rgba(148,163,184,.25); border-radius: 18px; padding: 18px; margin-top: 16px; box-shadow: 0 14px 30px rgba(15,23,42,.06); }
    label { display: grid; gap: 6px; font-size: 12px; color: #64748b; }
    input, select, button { border-radius: 10px; border: 1px solid #cbd5e1; padding: 9px 11px; font: inherit; }
    input, select { background: white; color: #0f172a; }
    button { cursor: pointer; border: 0; background: #2563eb; color: white; font-weight: 650; }
    button.secondary { background: #e2e8f0; color: #334155; }
    button.danger { background: #dc2626; }
    button:disabled { opacity: .55; cursor: not-allowed; }
    [hidden] { display: none !important; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .admin-toolbar { justify-content: space-between; }
    .notice { white-space: pre-wrap; padding: 12px; border-radius: 12px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .error { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .channels-table { min-width: 1120px; table-layout: fixed; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { color: #64748b; font-weight: 650; }
    td input, td select { min-width: 120px; }
    td .wide { min-width: 220px; }
    .channel-list-control { box-sizing: border-box; width: 100%; min-width: 0; height: 38px; }
    .actions-cell { min-width: 220px; white-space: nowrap; }
    .action-row { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }
    .action-row button { flex: 0 0 auto; padding-left: 10px; padding-right: 10px; white-space: nowrap; }
    .sticky-actions { position: sticky; right: 0; z-index: 1; background: rgba(255,255,255,.96); box-shadow: -10px 0 14px rgba(15,23,42,.06); }
    .channels-table th.sticky-actions, .channels-table td.sticky-actions { width: 230px; }
    th.sticky-actions { z-index: 2; }
    code { background: #e2e8f0; padding: 2px 5px; border-radius: 6px; }
    .scroll { overflow-x: auto; }
    .muted { color: #64748b; font-size: 12px; }
    @media (prefers-color-scheme: dark) {
      body { background: #020617; color: #e2e8f0; }
      section { background: rgba(15,23,42,.9); border-color: rgba(148,163,184,.18); }
      p, label, th, .muted { color: #94a3b8; }
      input, select { background: #0f172a; color: #e2e8f0; border-color: #334155; }
      button.secondary { background: #334155; color: #e2e8f0; }
      th, td { border-color: #1e293b; }
      .sticky-actions { background: rgba(15,23,42,.96); box-shadow: -10px 0 14px rgba(0,0,0,.22); }
      code { background: #1e293b; }
    }
  </style>
</head>
<body>
  <main>
    <h1>托管 Key 后台</h1>

    <section id="loginView" data-admin-gate="login">
      <h2>管理员登录</h2>
      <div class="row">
        <input id="adminToken" type="password" placeholder="ADMIN_TOKEN" autocomplete="off" style="min-width: 280px" />
        <button id="loginButton" type="button">登录</button>
      </div>
      <div id="loginResult" style="margin-top: 12px"></div>
    </section>

    <div id="adminView" data-admin-gate="authenticated" hidden></div>
  </main>

  <script>
    const ADMIN_SESSION_TOKEN_KEY = 'gpt-img-playground-admin-token'
    const tokenInput = document.getElementById('adminToken')
    const loginButton = document.getElementById('loginButton')
    const loginView = document.getElementById('loginView')
    const loginResult = document.getElementById('loginResult')
    const adminView = document.getElementById('adminView')

    let currentAdminToken = ''
    let adminUiReady = false
    let adminController = null
    let adminCacheBustCounter = 0

    const token = () => tokenInput.value.trim()
    const authHeaders = (tokenValue = currentAdminToken) => ({ Authorization: 'Bearer ' + tokenValue, 'Content-Type': 'application/json' })

    function readSessionToken() {
      try {
        return sessionStorage.getItem(ADMIN_SESSION_TOKEN_KEY) || ''
      } catch {
        return ''
      }
    }

    function saveSessionToken(value) {
      try {
        sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, value)
      } catch {
        // sessionStorage 可能在隐私模式或受限环境中不可用，登录仍可在当前页面内生效。
      }
    }

    function clearSessionToken() {
      try {
        sessionStorage.removeItem(ADMIN_SESSION_TOKEN_KEY)
      } catch {
        // 忽略浏览器存储限制，继续清理内存状态。
      }
    }

    function setNotice(el, text, isError = false) {
      if (!el) return
      el.className = 'notice' + (isError ? ' error' : '')
      el.textContent = text
    }

    function clearNotice(el) {
      if (!el) return
      el.className = ''
      el.textContent = ''
    }

    function removeNode(node) {
      if (node && node.parentNode) node.parentNode.removeChild(node)
    }

    function removeAllChildren(el) {
      while (el.firstChild) el.removeChild(el.firstChild)
    }

    function replaceChildrenCompat(el, child) {
      removeAllChildren(el)
      if (child) el.appendChild(child)
    }

    function withCacheBuster(path) {
      const hashIndex = path.indexOf('#')
      const pathWithoutHash = hashIndex === -1 ? path : path.slice(0, hashIndex)
      const hash = hashIndex === -1 ? '' : path.slice(hashIndex)
      const separator = pathWithoutHash.indexOf('?') === -1 ? '?' : '&'
      adminCacheBustCounter += 1
      return pathWithoutHash + separator + '_ts=' + encodeURIComponent(Date.now() + '-' + adminCacheBustCounter) + hash
    }

    function errorFromResponse(res, data) {
      const err = new Error((data && data.error && data.error.message) || '请求失败')
      err.status = res.status
      return err
    }

    async function fetchJson(path, options = {}, tokenValue = currentAdminToken) {
      const method = String(options.method || 'GET').toUpperCase()
      const requestPath = method === 'GET' ? withCacheBuster(path) : path
      const res = await fetch(requestPath, {
        ...options,
        cache: 'no-store',
        headers: {
          ...authHeaders(tokenValue),
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
          ...(options.headers || {}),
        },
      })
      const text = await res.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = null
      }
      if (!res.ok) throw errorFromResponse(res, data)
      return data
    }

    function returnToLogin(message, isError = false) {
      const controller = window.__gptImageAdminUi
      if (controller && typeof controller.destroy === 'function') controller.destroy()
      window.__gptImageAdminUi = null
      currentAdminToken = ''
      adminUiReady = false
      adminController = null
      clearSessionToken()
      tokenInput.value = ''
      removeAllChildren(adminView)
      adminView.hidden = true
      loginView.hidden = false
      if (message) setNotice(loginResult, message, isError)
      tokenInput.focus()
    }

    async function api(path, options = {}) {
      try {
        return await fetchJson(path, options)
      } catch (err) {
        if (err && err.status === 401) {
          returnToLogin('管理员 Token 已失效，请重新登录。', true)
        }
        throw err
      }
    }

    async function verifyAdminToken(nextToken) {
      if (!nextToken) {
        const err = new Error('请输入管理员 Token')
        err.status = 400
        throw err
      }
      await fetchJson('/api/admin/verify', { method: 'GET' }, nextToken)
      currentAdminToken = nextToken
      saveSessionToken(nextToken)
    }

    function executeAdminScripts(scripts) {
      for (let index = 0; index < scripts.length; index += 1) {
        const script = scripts[index]
        const executable = document.createElement('script')
        for (let attrIndex = 0; attrIndex < script.attributes.length; attrIndex += 1) {
          const attr = script.attributes[attrIndex]
          executable.setAttribute(attr.name, attr.value)
        }
        executable.textContent = script.textContent
        adminView.appendChild(executable)
        removeNode(executable)
      }
    }

    async function loadAdminUi() {
      const res = await fetch(withCacheBuster('/api/admin/ui'), {
        cache: 'no-store',
        headers: {
          Authorization: 'Bearer ' + currentAdminToken,
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      })
      if (!res.ok) {
        let data = null
        try {
          data = await res.json()
        } catch {
          data = null
        }
        throw errorFromResponse(res, data)
      }

      const container = document.createElement('div')
      container.innerHTML = await res.text()
      const scripts = []
      const scriptNodes = container.querySelectorAll('script')
      for (let index = 0; index < scriptNodes.length; index += 1) {
        scripts.push(scriptNodes[index])
        removeNode(scriptNodes[index])
      }
      const fragment = document.createDocumentFragment()
      while (container.firstChild) fragment.appendChild(container.firstChild)
      replaceChildrenCompat(adminView, fragment)
      executeAdminScripts(scripts)

      const controller = window.__gptImageAdminUi
      if (!controller || typeof controller.bind !== 'function' || typeof controller.refresh !== 'function') {
        throw new Error('后台界面加载失败，请刷新后重试')
      }
      controller.bind(window.__gptImageAdminGate)
      adminController = controller
      adminUiReady = true
    }

    async function enterAdmin() {
      clearNotice(loginResult)
      loginView.hidden = true
      adminView.hidden = false
      if (!adminUiReady) await loadAdminUi()
      await adminController.refresh()
      adminController.notice('登录成功。Token 仅保存在当前浏览器会话中。')
    }

    async function loginWithToken(nextToken) {
      try {
        await verifyAdminToken(nextToken)
        await enterAdmin()
      } catch (err) {
        returnToLogin(err.message || '登录失败', true)
      }
    }

    window.__gptImageAdminGate = {
      api,
      setNotice,
      clearNotice,
      returnToLogin,
    }

    loginButton.onclick = () => loginWithToken(token())
    tokenInput.onkeydown = (event) => {
      if (event.key === 'Enter') loginWithToken(token())
    }

    const existingSessionToken = readSessionToken()
    if (existingSessionToken) {
      tokenInput.value = existingSessionToken
      loginWithToken(existingSessionToken)
    }
  </script>
</body>
</html>`
}
