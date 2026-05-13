function renderAdminUiScript() {
  return String.raw`
  <script>
    (() => {
      let gate = null
	      let channels = []
	      let managedKeys = []
	      let examples = []
	      let examplesLoaded = false
	      let examplesLoading = false
      let exampleForm
      let exampleImageInput
      let exampleResult
      let examplesGrid
      let channelForm
      let channelResult
      let channelsTable
      let createForm
      let createResult
      let createKeyButton
      let keyModel
      let keyRoutingHint
      let keysResult
      let keysTable
      let logsTable
      let logsManagedKeyFilter
      let logsChannelFilter
      let logsPageSize
      let logsSummary
      let logsPageLabel
      let logsPrevPage
      let logsNextPage
      let metricTodayImages
      let metricTodayImagesHint
      let metricSuccessRate
      let metricSuccessRateHint
      let metricAvgDuration
      let metricAvgDurationHint
      let adminNotice
      let refreshRunId = 0
      let topNoticeHideTimer = 0
      let activeAdminPanel = 'overview'
      const TOP_NOTICE_DURATION_MS = 5000
      const ADMIN_PANEL_LABELS = {
        overview: '概览',
        examples: '示例管理',
        channels: '上游渠道',
        keys: '托管 Key',
        logs: '请求日志',
      }
      const logFilters = {
        managedKeyId: '',
        upstreamChannelId: '',
        page: 1,
        pageSize: 20,
      }

      function requireGate() {
        if (!gate) throw new Error('后台界面尚未完成初始化')
        return gate
      }

      function api(path, options = {}) {
        return requireGate().api(path, options)
      }

      function uploadJson(path, payload, onProgress, method = 'POST') {
        return requireGate().uploadJson(path, payload, onProgress, method)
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

      function createSelect(options, value) {
        const select = document.createElement('select')
        for (const option of options) appendOption(select, option.value, option.label)
        select.value = value
        return select
      }

      function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(new Error('图片读取失败，请重新选择'))
          reader.readAsDataURL(file)
        })
      }

      async function readImageInputDataUrl(input, required) {
        const file = input && input.files && input.files[0] ? input.files[0] : null
        if (!file) {
          if (required) throw new Error('请上传示例图片')
          return null
        }
        if (!String(file.type || '').startsWith('image/')) {
          throw new Error('示例图片必须是图片文件')
        }
        if (file.size > 8 * 1024 * 1024) {
          throw new Error('示例图片不能超过 8MB，请压缩后再上传')
        }
        return readFileAsDataUrl(file)
      }

      function formatDurationMs(value) {
        const durationMs = Number(value)
        if (!Number.isFinite(durationMs) || durationMs < 0) return '-'
        const seconds = durationMs / 1000
        if (seconds < 10) return seconds.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + '秒'
        if (seconds < 100) return seconds.toFixed(1).replace(/\.0$/, '') + '秒'
        return Math.round(seconds) + '秒'
      }

      function formatPercent(value) {
        const rate = Number(value)
        if (!Number.isFinite(rate)) return '-'
        const percent = Math.max(0, Math.min(100, rate * 100))
        return percent.toFixed(1).replace(/\.0$/, '') + '%'
      }

      function setText(el, text) {
        if (el) el.textContent = text
      }

      function setDrawerOpen(open) {
        const shell = document.getElementById('adminShell')
        const toggle = document.getElementById('adminDrawerToggle')
        const backdrop = document.getElementById('adminDrawerBackdrop')
        const nextOpen = Boolean(open)
        if (shell) shell.dataset.drawerOpen = nextOpen ? 'true' : 'false'
        if (toggle) toggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false')
        if (backdrop) backdrop.hidden = !nextOpen
        document.body.classList.toggle('admin-drawer-open', nextOpen)
      }

      function setActiveAdminPanel(panel, shouldScroll = true) {
        const nextPanel = ADMIN_PANEL_LABELS[panel] ? panel : 'overview'
        activeAdminPanel = nextPanel

        const panels = document.querySelectorAll('[data-admin-panel]')
        for (let index = 0; index < panels.length; index += 1) {
          const panelEl = panels[index]
          panelEl.hidden = panelEl.getAttribute('data-admin-panel') !== nextPanel
        }

        const navItems = document.querySelectorAll('[data-admin-nav]')
        for (let index = 0; index < navItems.length; index += 1) {
          const item = navItems[index]
          const selected = item.getAttribute('data-admin-nav') === nextPanel
          item.classList.toggle('active', selected)
          if (selected) {
            item.setAttribute('aria-current', 'page')
          } else {
            item.removeAttribute('aria-current')
          }
        }

	        const currentLabel = document.getElementById('adminCurrentPanel')
	        if (currentLabel) currentLabel.textContent = ADMIN_PANEL_LABELS[nextPanel]
	        setDrawerOpen(false)
	        if (nextPanel === 'examples') {
	          void runAdminAction(() => refreshExamples(), exampleResult || adminNotice)
	        }

	        const shell = document.getElementById('adminShell')
	        if (shouldScroll && shell) shell.scrollIntoView({ block: 'start' })
	      }

      function bindAdminNavigation() {
        const navItems = document.querySelectorAll('[data-admin-nav]')
        for (let index = 0; index < navItems.length; index += 1) {
          const item = navItems[index]
          item.onclick = () => setActiveAdminPanel(item.getAttribute('data-admin-nav') || 'overview')
        }

        const toggle = document.getElementById('adminDrawerToggle')
        if (toggle) {
          toggle.onclick = () => {
            const shell = document.getElementById('adminShell')
            setDrawerOpen(!(shell && shell.dataset.drawerOpen === 'true'))
          }
        }

        const closeButton = document.getElementById('adminDrawerClose')
        if (closeButton) closeButton.onclick = () => setDrawerOpen(false)

        const backdrop = document.getElementById('adminDrawerBackdrop')
        if (backdrop) backdrop.onclick = () => setDrawerOpen(false)

        setActiveAdminPanel(activeAdminPanel, false)
      }

	      function renderStats(stats) {
	        const today = stats && stats.today ? stats.today : {}
	        const inventory = stats && stats.inventory ? stats.inventory : {}
        const totalRequests = Number(today.totalRequests || 0)
        const successRequests = Number(today.successRequests || 0)
        const errorRequests = Number(today.errorRequests || 0)
        const imagesReturned = Number(today.imagesReturned || 0)
        const avgDurationMs = today.avgDurationMs == null ? null : Number(today.avgDurationMs)

        setText(metricTodayImages, imagesReturned + ' 张')
        setText(metricTodayImagesHint, totalRequests > 0
          ? '今日请求 ' + totalRequests + ' 次'
          : '今日暂无请求')

        setText(metricSuccessRate, totalRequests > 0 ? formatPercent(today.successRate) : '-')
        setText(metricSuccessRateHint, totalRequests > 0
          ? '成功 ' + successRequests + ' 次 / 失败 ' + errorRequests + ' 次'
          : '等待请求数据')

        setText(metricAvgDuration, Number.isFinite(avgDurationMs) ? formatDurationMs(avgDurationMs) : '-')
	        setText(metricAvgDurationHint, Number.isFinite(avgDurationMs)
	          ? '启用渠道 ' + Number(inventory.enabledChannels || 0) + ' 个 / Key ' + Number(inventory.enabledManagedKeys || 0) + ' 个'
	          : '暂无响应时间样本')
	      }

	      function renderExamplesMessage(text) {
	        if (!examplesGrid) return
	        removeAllChildren(examplesGrid)
	        const message = document.createElement('div')
	        message.className = 'example-empty muted'
	        message.textContent = text
	        examplesGrid.appendChild(message)
	      }

	      function copyTextFallback(text) {
        return new Promise((resolve, reject) => {
          const textarea = document.createElement('textarea')
          textarea.value = String(text || '')
          textarea.setAttribute('readonly', 'readonly')
          textarea.style.position = 'fixed'
          textarea.style.top = '0'
          textarea.style.left = '0'
          textarea.style.width = '1px'
          textarea.style.height = '1px'
          textarea.style.opacity = '0'
          textarea.style.pointerEvents = 'none'
          document.body.appendChild(textarea)
          textarea.focus()
          textarea.select()
          textarea.setSelectionRange(0, textarea.value.length)
          try {
            if (!document.execCommand('copy')) {
              throw new Error('浏览器阻止了自动复制，请手动保存。')
            }
            resolve()
          } catch (error) {
            reject(error)
          } finally {
            document.body.removeChild(textarea)
          }
        })
      }

      async function copyText(text) {
        const value = String(text || '')
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          try {
            await navigator.clipboard.writeText(value)
            return
          } catch {
            // Some browsers drop clipboard permission after the async secret fetch.
          }
        }
        await copyTextFallback(value)
      }

      function ensureTopNotice() {
        let notice = document.getElementById('adminTopNotice')
        if (!notice) {
          notice = document.createElement('div')
          notice.id = 'adminTopNotice'
          notice.className = 'top-notice'
          notice.setAttribute('role', 'status')
          notice.setAttribute('aria-live', 'polite')
          notice.hidden = true
          document.body.appendChild(notice)
        }
        return notice
      }

      function hideTopNotice(notice) {
        window.clearTimeout(topNoticeHideTimer)
        notice.hidden = true
        removeAllChildren(notice)
      }

      function appendTopNoticeProgress(notice, durationMs = TOP_NOTICE_DURATION_MS) {
        const progress = document.createElement('div')
        progress.className = 'top-notice-progress'
        progress.style.animationDuration = durationMs + 'ms'
        notice.appendChild(progress)
      }

      function scheduleTopNoticeClose(notice, durationMs = TOP_NOTICE_DURATION_MS) {
        const ticket = notice.dataset.noticeTicket
        window.clearTimeout(topNoticeHideTimer)
        topNoticeHideTimer = window.setTimeout(() => {
          if (notice.dataset.noticeTicket === ticket) hideTopNotice(notice)
        }, durationMs)
      }

      function showManualCopyNotice(secret, label) {
        const value = String(secret || '')
        const notice = ensureTopNotice()
        window.clearTimeout(topNoticeHideTimer)
        removeAllChildren(notice)
        notice.dataset.noticeTicket = 'manual-copy-' + Date.now()
        notice.className = 'top-notice top-notice-copy'
        notice.hidden = false

        const panel = document.createElement('div')
        panel.className = 'top-copy-panel'

        const textWrap = document.createElement('div')
        textWrap.className = 'top-copy-text'
        const title = document.createElement('strong')
        title.textContent = '浏览器阻止了自动复制'
        const hint = document.createElement('span')
        hint.textContent = '请点击右侧复制按钮，或选中下方 Key 手动保存。'
        textWrap.appendChild(title)
        textWrap.appendChild(hint)

        const input = document.createElement('input')
        input.className = 'top-copy-input'
        input.setAttribute('readonly', 'readonly')
        input.value = value
        input.onclick = () => input.select()

        const copyAgain = document.createElement('button')
        copyAgain.type = 'button'
        copyAgain.textContent = '复制'
        copyAgain.onclick = async () => {
          try {
            await copyText(value)
            setNotice(keysResult, '托管 Key 已复制到剪贴板：' + label)
          } catch {
            hint.textContent = '浏览器仍然阻止复制，Key 已选中，请按 Ctrl/Cmd+C 手动复制。'
            input.focus()
            input.select()
            input.setSelectionRange(0, input.value.length)
          }
        }

        const close = document.createElement('button')
        close.type = 'button'
        close.className = 'secondary'
        close.textContent = '关闭'
        close.onclick = () => hideTopNotice(notice)

        panel.appendChild(textWrap)
        panel.appendChild(input)
        panel.appendChild(copyAgain)
        panel.appendChild(close)
        notice.appendChild(panel)
        appendTopNoticeProgress(notice)
        scheduleTopNoticeClose(notice)
        input.focus()
        input.select()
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

      function normalizeExampleCompression(value, outputFormat) {
        if (outputFormat === 'png') return null
        const normalized = Number(value)
        if (!Number.isFinite(normalized)) return null
        return Math.max(0, Math.min(100, Math.floor(normalized)))
      }

      function buildExampleParams(source) {
        const outputFormat = source.output_format === 'jpeg' || source.output_format === 'webp'
          ? source.output_format
          : 'png'
        return {
          size: String(source.size || 'auto').trim() || 'auto',
          quality: ['auto', 'low', 'medium', 'high'].includes(source.quality) ? source.quality : 'auto',
          output_format: outputFormat,
          output_compression: normalizeExampleCompression(source.output_compression, outputFormat),
          moderation: source.moderation === 'low' ? 'low' : 'auto',
          n: Math.max(1, Math.min(4, Math.floor(Number(source.n) || 1))),
        }
      }

      function getExampleParamsFromControls(controls) {
        return buildExampleParams({
          size: controls.size.value,
          quality: controls.quality.value,
          output_format: controls.outputFormat.value,
          output_compression: controls.outputCompression.value,
          moderation: controls.moderation.value,
          n: controls.n.value,
        })
      }

      function countEnabledChannels() {
        return channels.filter((channel) => channel.enabled).length
      }

      function updateManagedKeyFormState(forceModel = false) {
        const enabledCount = countEnabledChannels()
        if (forceModel || !keyModel.value.trim()) {
          keyModel.value = 'gpt-image-2'
        }
        createKeyButton.disabled = false
        keyRoutingHint.textContent = enabledCount > 0
          ? '将按顺序轮询所有已启用渠道（当前 ' + enabledCount + ' 个）。'
          : '当前没有已启用渠道。托管 Key 仍可创建，但实际生图时会提示无可用渠道。'
      }

      function buildLogsRequestPath() {
        const params = []
        params.push('page=' + encodeURIComponent(String(logFilters.page)))
        params.push('pageSize=' + encodeURIComponent(String(logFilters.pageSize)))
        if (logFilters.managedKeyId) params.push('managedKeyId=' + encodeURIComponent(logFilters.managedKeyId))
        if (logFilters.upstreamChannelId) params.push('upstreamChannelId=' + encodeURIComponent(logFilters.upstreamChannelId))
        return '/api/admin/request-logs?' + params.join('&')
      }

      function buildStatsRequestPath() {
        return '/api/admin/stats?timezoneOffsetMinutes=' + encodeURIComponent(String(new Date().getTimezoneOffset()))
      }

      function renderLogFilterOptions() {
        if (!logsManagedKeyFilter || !logsChannelFilter) return

        const nextManagedKeyId = logFilters.managedKeyId
        const nextChannelId = logFilters.upstreamChannelId

        removeAllChildren(logsManagedKeyFilter)
        appendOption(logsManagedKeyFilter, '', '全部托管 Key')
        for (const key of managedKeys) {
          appendOption(logsManagedKeyFilter, key.id, (key.name || key.keyPrefix) + ' / ' + key.keyPrefix)
        }
        logsManagedKeyFilter.value = managedKeys.some((key) => key.id === nextManagedKeyId) ? nextManagedKeyId : ''
        logFilters.managedKeyId = logsManagedKeyFilter.value

        removeAllChildren(logsChannelFilter)
        appendOption(logsChannelFilter, '', '全部渠道')
        for (const channel of channels) {
          appendOption(logsChannelFilter, channel.id, channel.name || channel.id)
        }
        logsChannelFilter.value = channels.some((channel) => channel.id === nextChannelId) ? nextChannelId : ''
        logFilters.upstreamChannelId = logsChannelFilter.value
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

      function createExampleField(labelText, control, className) {
        const label = document.createElement('label')
        if (className) label.className = className
        appendText(label, labelText)
        label.appendChild(control)
        return label
      }

      function showExampleUploadProgress(labelText) {
        removeAllChildren(exampleResult)
        exampleResult.className = 'upload-progress'

        const head = document.createElement('div')
        head.className = 'upload-progress-head'
        const label = document.createElement('span')
        label.textContent = labelText
        const value = document.createElement('strong')
        value.textContent = '0%'
        head.appendChild(label)
        head.appendChild(value)

        const track = document.createElement('div')
        track.className = 'upload-progress-track'
        const fill = document.createElement('div')
        fill.className = 'upload-progress-fill'
        track.appendChild(fill)

        const hint = document.createElement('div')
        hint.className = 'upload-progress-hint'
        hint.textContent = '准备上传'

        exampleResult.appendChild(head)
        exampleResult.appendChild(track)
        exampleResult.appendChild(hint)

        return {
          update(percent, text) {
            const nextPercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)))
            fill.style.width = nextPercent + '%'
            value.textContent = nextPercent + '%'
            if (text) hint.textContent = text
          },
          clear() {
            exampleResult.className = ''
            removeAllChildren(exampleResult)
          },
        }
      }

      function renderExamples(nextExamples) {
        examples = Array.isArray(nextExamples) ? nextExamples : []
        removeAllChildren(examplesGrid)

        if (!examples.length) {
          const empty = document.createElement('div')
          empty.className = 'example-empty muted'
          empty.textContent = '暂无示例，请先创建一个示例。'
          examplesGrid.appendChild(empty)
          return
        }

        for (const example of examples) {
          const params = example.params || {}
          const card = document.createElement('article')
          card.className = 'example-card'

          const preview = document.createElement('img')
          preview.className = 'example-preview'
          preview.src = example.imageDataUrl || ''
          preview.alt = (example.title || '示例') + ' 预览'

          const fields = document.createElement('div')
          fields.className = 'example-fields'

          const titleInput = document.createElement('input')
          titleInput.value = example.title || ''
          const promptInput = document.createElement('textarea')
          promptInput.value = example.prompt || ''
          const imageInput = document.createElement('input')
          imageInput.type = 'file'
          imageInput.accept = 'image/*'
          const size = document.createElement('input')
          size.value = params.size || 'auto'
          const quality = createSelect([
            { value: 'auto', label: 'auto' },
            { value: 'low', label: 'low' },
            { value: 'medium', label: 'medium' },
            { value: 'high', label: 'high' },
          ], params.quality || 'auto')
          const outputFormat = createSelect([
            { value: 'png', label: 'PNG' },
            { value: 'jpeg', label: 'JPEG' },
            { value: 'webp', label: 'WebP' },
          ], params.output_format || 'png')
          const outputCompression = document.createElement('input')
          outputCompression.type = 'number'
          outputCompression.min = '0'
          outputCompression.max = '100'
          outputCompression.placeholder = '0-100'
          outputCompression.value = params.output_compression == null ? '' : String(params.output_compression)
          const moderation = createSelect([
            { value: 'auto', label: 'auto' },
            { value: 'low', label: 'low' },
          ], params.moderation || 'auto')
          const n = document.createElement('input')
          n.type = 'number'
          n.min = '1'
          n.max = '4'
          n.value = String(params.n || 1)
          const enabled = createSelect([
            { value: 'true', label: '启用' },
            { value: 'false', label: '停用' },
          ], example.enabled ? 'true' : 'false')

          fields.appendChild(createExampleField('标题', titleInput))
          fields.appendChild(createExampleField('替换图片', imageInput))
          fields.appendChild(createExampleField('尺寸', size))
          fields.appendChild(createExampleField('质量', quality))
          fields.appendChild(createExampleField('格式', outputFormat))
          fields.appendChild(createExampleField('压缩率', outputCompression))
          fields.appendChild(createExampleField('审核', moderation))
          fields.appendChild(createExampleField('数量', n))
          fields.appendChild(createExampleField('状态', enabled))
          fields.appendChild(createExampleField('提示词', promptInput, 'example-prompt-field'))

          const footer = document.createElement('div')
          footer.className = 'example-footer'
          const stats = document.createElement('span')
          stats.className = 'example-clicks'
          stats.textContent = '点击 ' + Number(example.clickCount || 0) + ' 次'

          const save = document.createElement('button')
          save.type = 'button'
          save.textContent = '保存'
          save.onclick = () => runAdminAction(async () => {
            const progress = showExampleUploadProgress('正在保存示例配置')
            save.disabled = true
            try {
              progress.update(8, '正在读取示例图片')
              const imageDataUrl = await readImageInputDataUrl(imageInput, false)
              const payload = {
                title: titleInput.value,
                prompt: promptInput.value,
                enabled: enabled.value === 'true',
                params: getExampleParamsFromControls({
                  size,
                  quality,
                  outputFormat,
                  outputCompression,
                  moderation,
                  n,
                }),
              }
              if (imageDataUrl) payload.imageDataUrl = imageDataUrl
              progress.update(imageDataUrl ? 16 : 20, imageDataUrl ? '图片读取完成，正在上传' : '正在上传配置')
              await uploadJson('/api/admin/examples/' + example.id, payload, (ratio) => {
                progress.update(20 + ratio * 76, '正在上传 ' + Math.round(ratio * 100) + '%')
              }, 'PATCH')
	              progress.update(100, '保存完成')
	              setNotice(exampleResult, '示例已保存')
	              examplesLoaded = false
	              await refreshExamples({ force: true })
            } finally {
              save.disabled = false
            }
          }, exampleResult)

          const resetClicks = document.createElement('button')
          resetClicks.type = 'button'
          resetClicks.className = 'secondary'
          resetClicks.textContent = '重置点击'
          resetClicks.onclick = () => runAdminAction(async () => {
	            await api('/api/admin/examples/' + example.id, { method: 'PATCH', body: JSON.stringify({ clickCount: 0 }) })
	            setNotice(exampleResult, '点击统计已重置')
	            examplesLoaded = false
	            await refreshExamples({ force: true })
          }, exampleResult)

          const removeButton = document.createElement('button')
          removeButton.type = 'button'
          removeButton.className = 'danger'
          removeButton.textContent = '删除'
          removeButton.onclick = () => {
            if (!window.confirm('确认删除示例「' + (example.title || example.id) + '」？')) return
            runAdminAction(async () => {
	              await api('/api/admin/examples/' + example.id, { method: 'DELETE' })
	              setNotice(exampleResult, '示例已删除')
	              examplesLoaded = false
	              await refreshExamples({ force: true })
            }, exampleResult)
          }

          const actions = document.createElement('div')
          actions.className = 'example-actions'
          actions.appendChild(save)
          actions.appendChild(resetClicks)
          actions.appendChild(removeButton)
          footer.appendChild(stats)
          footer.appendChild(actions)

          card.appendChild(preview)
          card.appendChild(fields)
          card.appendChild(footer)
	          examplesGrid.appendChild(card)
	        }
	      }

	      async function refreshExamples(options = {}) {
	        if (!gate) return false
	        if (examplesLoading) return false
	        if (examplesLoaded && !options.force) return true
	        examplesLoading = true
	        const runId = refreshRunId
	        if (!examplesLoaded) renderExamplesMessage('正在加载示例配置...')
	        try {
	          const nextExamples = await api('/api/admin/examples')
	          if (runId !== refreshRunId || !gate) return false
	          examplesLoaded = true
	          renderExamples(nextExamples)
	          return true
	        } finally {
	          examplesLoading = false
	        }
	      }

	      function renderChannels(nextChannels) {
        channels = nextChannels
        renderLogFilterOptions()
        channelsTable.className = 'channels-table'
        const tbody = renderTableShell(channelsTable, ['名称', 'API URL', 'API Key', '模式', 'Codex', '默认模型', '权重', '状态', '操作'])
        const actionHeader = channelsTable.querySelectorAll('th')[8]
        if (actionHeader) actionHeader.className = 'sticky-actions'
        if (!channels.length) {
          renderEmptyRow(tbody, 9, '暂无上游渠道，请先创建并启用渠道。')
        }
        for (const channel of channels) {
          const tr = document.createElement('tr')
          const cells = createCells(tr, 9)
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
          const weight = document.createElement('input')
          weight.className = 'channel-list-control'
          weight.type = 'number'
          weight.min = '0'
          weight.max = '10'
          weight.step = '1'
          weight.value = String(Number.isFinite(Number(channel.weight)) ? Number(channel.weight) : 5)
          cells[0].appendChild(name)
          cells[1].appendChild(url)
          cells[2].appendChild(apiKey)
          cells[3].appendChild(apiMode)
          cells[4].appendChild(codexCli)
          cells[5].appendChild(defaultModel)
          cells[6].appendChild(weight)
          cells[7].textContent = channel.enabled ? '启用' : '停用'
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
              weight: Number(weight.value),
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
            if (!window.confirm('确认删除上游渠道「' + (channel.name || channel.id) + '」？\n\n删除后会从列表中移除；若仍有托管 Key 绑定该渠道，后端会拒绝删除并提示你先解除关联。')) return
            runAdminAction(async () => {
              await api('/api/admin/upstream-channels/' + channel.id, { method: 'DELETE' })
              await refresh()
              setNotice(channelResult, '渠道已删除，列表已刷新')
            }, channelResult)
          }
          const actionRow = document.createElement('div')
          actionRow.className = 'action-row'
          actionRow.appendChild(save)
          actionRow.appendChild(toggle)
          actionRow.appendChild(removeButton)
          cells[8].className = 'sticky-actions actions-cell'
          cells[8].appendChild(actionRow)
          tbody.appendChild(tr)
        }
        updateManagedKeyFormState(false)
      }

      function upsertChannelInList(channel) {
        refreshRunId += 1
        renderChannels([channel, ...channels.filter((item) => item.id !== channel.id)])
      }

      function renderKeys(keys) {
        managedKeys = keys
        renderLogFilterOptions()
        const tbody = renderTableShell(keysTable, ['名称', 'Key', '路由', '模型', '额度', '状态', '操作'])
        if (!keys.length) {
          renderEmptyRow(tbody, 7, '暂无托管 Key。')
        }
        for (const key of keys) {
          const tr = document.createElement('tr')
          const cells = createCells(tr, 7)
          cells[0].textContent = key.name || '-'
          cells[1].textContent = key.keyPrefix
          cells[2].textContent = key.channelName || key.channelId || '-'
          cells[3].textContent = key.model || '-'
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
          }, keysResult)
          const toggle = document.createElement('button')
          toggle.className = key.enabled ? 'danger' : 'secondary'
          toggle.textContent = key.enabled ? '停用' : '启用'
          toggle.onclick = () => runAdminAction(async () => {
            await api('/api/admin/managed-keys/' + key.id, { method: 'PATCH', body: JSON.stringify({ enabled: !key.enabled }) })
            await refresh()
          }, keysResult)
          const copy = document.createElement('button')
          copy.className = 'secondary'
          copy.textContent = '复制 Key'
          copy.disabled = !key.secretAvailable
          if (!key.secretAvailable) {
            copy.title = '旧版本创建的托管 Key 未保存可复制明文，请重新创建'
          }
          copy.onclick = () => runAdminAction(async () => {
            const secret = await api('/api/admin/managed-keys/' + key.id + '/secret')
            const label = key.name || key.keyPrefix
            try {
              await copyText(secret.managedKey)
              setNotice(keysResult, '托管 Key 已复制到剪贴板：' + label)
            } catch {
              showManualCopyNotice(secret.managedKey, label)
            }
          }, keysResult)
          const removeButton = document.createElement('button')
          removeButton.className = 'danger'
          removeButton.textContent = '删除'
          removeButton.onclick = () => {
            if (!window.confirm('确认删除托管 Key「' + (key.name || key.keyPrefix) + '」？\n\n删除后将无法恢复；若该 Key 是某个渠道唯一的关联 Key，删除后你就可以继续删除对应渠道。')) return
            runAdminAction(async () => {
              await api('/api/admin/managed-keys/' + key.id, { method: 'DELETE' })
              await refresh()
              setNotice(keysResult, '托管 Key 已删除，列表已刷新')
            }, keysResult)
          }
          cells[6].appendChild(quota)
          appendText(cells[6], ' ')
          cells[6].appendChild(saveQuota)
          appendText(cells[6], ' ')
          cells[6].appendChild(copy)
          appendText(cells[6], ' ')
          cells[6].appendChild(toggle)
          appendText(cells[6], ' ')
          cells[6].appendChild(removeButton)
          tbody.appendChild(tr)
        }
      }

      function renderLogs(logResult) {
        const logs = Array.isArray(logResult && logResult.items) ? logResult.items : []
        const total = Number(logResult && logResult.total)
        const totalPages = Number(logResult && logResult.totalPages)
        const page = Number(logResult && logResult.page)
        const pageSize = Number(logResult && logResult.pageSize)
        if (Number.isFinite(page) && page > 0) logFilters.page = page
        if (Number.isFinite(pageSize) && pageSize > 0) logFilters.pageSize = pageSize
        if (logsPageSize) logsPageSize.value = String(logFilters.pageSize)
        if (logsSummary) {
          logsSummary.textContent = '共 ' + (Number.isFinite(total) ? total : 0) + ' 条'
        }
        if (logsPageLabel) {
          logsPageLabel.textContent = '第 ' + logFilters.page + ' / ' + (Number.isFinite(totalPages) && totalPages > 0 ? totalPages : 1) + ' 页'
        }
        if (logsPrevPage) logsPrevPage.disabled = logFilters.page <= 1
        if (logsNextPage) logsNextPage.disabled = Number.isFinite(totalPages) ? logFilters.page >= totalPages : true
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
          cells[8].textContent = formatDurationMs(log.durationMs)
          tbody.appendChild(tr)
        }
      }

	      async function refresh() {
	        if (!gate) return false
	        const runId = ++refreshRunId
	        const shouldRefreshExamples = activeAdminPanel === 'examples'
	        const [statsResult, channelsResult, managedKeysResult, logsResult, examplesResult] = await Promise.allSettled([
	          api(buildStatsRequestPath()),
	          api('/api/admin/upstream-channels'),
	          api('/api/admin/managed-keys'),
	          api(buildLogsRequestPath()),
	          shouldRefreshExamples ? api('/api/admin/examples') : Promise.resolve(null),
	        ])
	        if (runId !== refreshRunId || !gate) return false

	        const failures = []
        if (statsResult.status === 'fulfilled') {
          renderStats(statsResult.value)
        } else {
          failures.push('统计信息')
        }
	        if (shouldRefreshExamples && examplesResult.status === 'fulfilled') {
	          examplesLoaded = true
	          renderExamples(examplesResult.value)
	        } else if (shouldRefreshExamples) {
	          failures.push('示例配置')
	        }
        if (channelsResult.status === 'fulfilled') {
          renderChannels(channelsResult.value)
        } else {
          failures.push('上游渠道')
        }
        if (managedKeysResult.status === 'fulfilled') {
          renderKeys(managedKeysResult.value)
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
	        examples = []
	        examplesLoaded = false
	        examplesLoading = false
	        refreshRunId = 0
        exampleForm = document.getElementById('exampleForm')
        exampleImageInput = document.getElementById('exampleImageInput')
        exampleResult = document.getElementById('exampleResult')
        examplesGrid = document.getElementById('examplesGrid')
        channelForm = document.getElementById('channelForm')
        channelResult = document.getElementById('channelResult')
        channelsTable = document.getElementById('channelsTable')
        createForm = document.getElementById('createForm')
        createResult = document.getElementById('createResult')
        createKeyButton = document.getElementById('createKeyButton')
        keyModel = document.getElementById('keyModel')
        keyRoutingHint = document.getElementById('keyRoutingHint')
        keysResult = document.getElementById('keysResult')
        keysTable = document.getElementById('keysTable')
        logsTable = document.getElementById('logsTable')
        logsManagedKeyFilter = document.getElementById('logsManagedKeyFilter')
        logsChannelFilter = document.getElementById('logsChannelFilter')
        logsPageSize = document.getElementById('logsPageSize')
        logsSummary = document.getElementById('logsSummary')
        logsPageLabel = document.getElementById('logsPageLabel')
        logsPrevPage = document.getElementById('logsPrevPage')
        logsNextPage = document.getElementById('logsNextPage')
        metricTodayImages = document.getElementById('metricTodayImages')
        metricTodayImagesHint = document.getElementById('metricTodayImagesHint')
        metricSuccessRate = document.getElementById('metricSuccessRate')
        metricSuccessRateHint = document.getElementById('metricSuccessRateHint')
        metricAvgDuration = document.getElementById('metricAvgDuration')
        metricAvgDurationHint = document.getElementById('metricAvgDurationHint')
        adminNotice = document.getElementById('adminNotice')

        bindAdminNavigation()
        document.getElementById('logoutButton').onclick = () => requireGate().returnToLogin('已退出，请重新登录。')
        document.getElementById('refresh').onclick = () => runAdminAction(refresh)
        logsManagedKeyFilter.onchange = () => runAdminAction(async () => {
          logFilters.managedKeyId = logsManagedKeyFilter.value
          logFilters.page = 1
          await refresh()
        })
        logsChannelFilter.onchange = () => runAdminAction(async () => {
          logFilters.upstreamChannelId = logsChannelFilter.value
          logFilters.page = 1
          await refresh()
        })
        logsPageSize.onchange = () => runAdminAction(async () => {
          logFilters.pageSize = Number(logsPageSize.value) || 20
          logFilters.page = 1
          await refresh()
        })
        logsPrevPage.onclick = () => runAdminAction(async () => {
          if (logFilters.page <= 1) return
          logFilters.page -= 1
          await refresh()
        })
        logsNextPage.onclick = () => runAdminAction(async () => {
          logFilters.page += 1
          await refresh()
        })
        document.getElementById('logsResetFilters').onclick = () => runAdminAction(async () => {
          logFilters.managedKeyId = ''
          logFilters.upstreamChannelId = ''
          logFilters.page = 1
          logFilters.pageSize = 20
          renderLogFilterOptions()
          if (logsPageSize) logsPageSize.value = '20'
          await refresh()
        })

        exampleForm.onsubmit = async (event) => {
          event.preventDefault()
          await runAdminAction(async () => {
            const submitButton = exampleForm.querySelector('button[type="submit"]')
            const progress = showExampleUploadProgress('正在上传示例配置')
            if (submitButton) submitButton.disabled = true
            try {
              progress.update(8, '正在读取图片')
              const payload = formToObject(exampleForm)
              payload.imageDataUrl = await readImageInputDataUrl(exampleImageInput, true)
              progress.update(18, '图片读取完成，正在整理参数')
              payload.params = buildExampleParams(payload)
              payload.enabled = true
              const created = await uploadJson('/api/admin/examples', payload, (ratio) => {
                progress.update(20 + ratio * 76, '正在上传 ' + Math.round(ratio * 100) + '%')
              })
	              progress.update(100, '上传完成')
	              exampleForm.reset()
	              setNotice(exampleResult, '示例创建成功：' + created.title)
	              examplesLoaded = false
	              await refreshExamples({ force: true })
            } finally {
              if (submitButton) submitButton.disabled = false
            }
          }, exampleResult)
        }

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
            const weight = getNamedFormControl(channelForm, 'weight')
            if (upstreamApiUrl) upstreamApiUrl.value = 'https://api.openai.com/v1'
            if (defaultModel) defaultModel.value = 'gpt-image-2'
            if (weight) weight.value = '5'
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
            createForm.reset()
            updateManagedKeyFormState(true)
            await refresh()
          }, createResult)
        }

        updateManagedKeyFormState(false)
      }

      function destroy() {
        refreshRunId += 1
        gate = null
        channels = []
	        managedKeys = []
	        examples = []
	        examplesLoaded = false
	        examplesLoading = false
	        activeAdminPanel = 'overview'
        document.body.classList.remove('admin-drawer-open')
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
    <div id="adminShell" class="admin-shell" data-drawer-open="false">
      <button id="adminDrawerBackdrop" class="admin-drawer-backdrop" type="button" aria-label="关闭模块抽屉" hidden></button>
      <aside id="adminDrawer" class="admin-drawer" aria-label="管理模块">
        <div class="admin-drawer-head">
          <div>
            <div class="section-kicker">Admin</div>
            <strong>后台模块</strong>
          </div>
          <button id="adminDrawerClose" class="secondary admin-drawer-close" type="button" aria-label="关闭抽屉">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <nav class="admin-nav" aria-label="后台功能导航">
          <button class="admin-nav-item active" type="button" data-admin-nav="overview" aria-current="page">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13h7V4H4v9Zm9 7h7V4h-7v16ZM4 20h7v-5H4v5Z" /></svg>
            <span><strong>概览</strong><small>统计和全局操作</small></span>
          </button>
          <button class="admin-nav-item" type="button" data-admin-nav="examples">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Z" /><path d="m9 14 2 2 4-5" /></svg>
            <span><strong>示例管理</strong><small>图片、提示词、热度</small></span>
          </button>
          <button class="admin-nav-item" type="button" data-admin-nav="channels">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /><path d="M8 5v4M16 10v4M11 15v4" /></svg>
            <span><strong>上游渠道</strong><small>API 来源和模型</small></span>
          </button>
          <button class="admin-nav-item" type="button" data-admin-nav="keys">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 7a4 4 0 1 0 2 3.46L21 6.5 19.5 5 18 6.5 16.5 5 15 6.5V7Z" /><path d="M7 14v4" /></svg>
            <span><strong>托管 Key</strong><small>额度、复制、停用</small></span>
          </button>
          <button class="admin-nav-item" type="button" data-admin-nav="logs">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5V4Z" /><path d="M8 8h8M8 12h8M8 16h5" /></svg>
            <span><strong>请求日志</strong><small>筛选和追踪</small></span>
          </button>
        </nav>
        <div class="admin-drawer-actions">
          <button id="refresh" class="secondary" type="button">刷新数据</button>
          <button id="logoutButton" class="danger" type="button">退出 / 重新登录</button>
        </div>
      </aside>

      <div class="admin-content">
        <div class="admin-mobile-bar">
          <button id="adminDrawerToggle" class="secondary admin-drawer-toggle" type="button" aria-controls="adminDrawer" aria-expanded="false">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            模块
          </button>
          <span id="adminCurrentPanel">概览</span>
        </div>

    <section class="hero-panel" data-admin-panel="overview">
      <div class="row admin-toolbar">
        <div>
          <div class="section-kicker">Control Room</div>
          <h2>管理控制台</h2>
          <p>已通过管理员 Token 验证。这里集中管理托管 Key、上游渠道和最近请求日志，所有后台请求仍使用 Bearer Token 鉴权。</p>
        </div>
      </div>
      <div class="metric-strip">
        <div class="metric-card">
          <span class="metric-label">今日生图</span>
          <strong id="metricTodayImages" class="metric-value">-</strong>
          <span id="metricTodayImagesHint" class="metric-hint">等待刷新</span>
        </div>
        <div class="metric-card">
          <span class="metric-label">成功率</span>
          <strong id="metricSuccessRate" class="metric-value">-</strong>
          <span id="metricSuccessRateHint" class="metric-hint">等待请求数据</span>
        </div>
        <div class="metric-card">
          <span class="metric-label">平均响应</span>
          <strong id="metricAvgDuration" class="metric-value">-</strong>
          <span id="metricAvgDurationHint" class="metric-hint">暂无响应时间样本</span>
        </div>
      </div>
      <div id="adminNotice" style="margin-top: 12px"></div>
    </section>

    <div class="admin-panel-stack" data-admin-panel="examples" hidden>
    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Examples</div>
          <h2>创建示例</h2>
          <p class="section-subtitle">维护前台示例弹窗里的图片、提示词和生成参数。前台会按点击次数自动把热门示例排在前面。</p>
        </div>
        <span class="status-pill accent">前台展示</span>
      </div>
      <form id="exampleForm" class="grid admin-grid example-create-grid">
        <label>标题<input name="title" placeholder="极简产品海报" required /></label>
        <label>示例图片<input id="exampleImageInput" type="file" accept="image/*" required /></label>
        <label>尺寸<input name="size" value="1024x1024" required /></label>
        <label>质量<select name="quality"><option value="auto">auto</option><option value="low">low</option><option value="medium">medium</option><option value="high">high</option></select></label>
        <label>格式<select name="output_format"><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
        <label>压缩率<input name="output_compression" type="number" min="0" max="100" placeholder="PNG 留空" /></label>
        <label>审核<select name="moderation"><option value="auto">auto</option><option value="low">low</option></select></label>
        <label>数量<input name="n" type="number" min="1" max="4" value="1" /></label>
        <label class="full-span">提示词<textarea name="prompt" placeholder="描述示例图的完整提示词..." required></textarea></label>
        <div class="row"><button type="submit">创建示例</button></div>
      </form>
      <div id="exampleResult" style="margin-top: 12px"></div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Example Library</div>
          <h2>示例列表</h2>
          <p class="section-subtitle">可替换图片、编辑提示词和生成参数；点击统计来自前台“复用配置 / 生成同款”的使用次数。</p>
        </div>
      </div>
      <div id="examplesGrid" class="example-grid"></div>
    </section>
    </div>

    <div class="admin-panel-stack" data-admin-panel="channels" hidden>
    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Channels</div>
          <h2>创建上游渠道</h2>
          <p class="section-subtitle">集中维护模型来源、接口模式和默认模型。启用后的渠道会被托管模式按顺序轮询。</p>
        </div>
        <span class="status-pill">实时生效</span>
      </div>
      <form id="channelForm" class="grid admin-grid">
        <label>渠道名称<input name="name" placeholder="OpenAI 主渠道" required /></label>
        <label>上游 API URL<input name="upstreamApiUrl" value="https://api.openai.com/v1" required /></label>
        <label>上游 API Key<input name="upstreamApiKey" type="password" placeholder="sk-..." required /></label>
        <label>接口模式<select name="apiMode"><option value="images">Images</option><option value="responses">Responses</option></select></label>
        <label>Codex CLI 兼容<select name="codexCli"><option value="true">开启</option><option value="false">关闭</option></select></label>
        <label>默认模型<input name="defaultModel" value="gpt-image-2" /></label>
        <label>权重<input name="weight" type="number" min="0" max="10" step="1" value="5" /></label>
        <div class="row"><button type="submit">创建渠道</button></div>
      </form>
      <div id="channelResult" style="margin-top: 12px"></div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Inventory</div>
          <h2>上游渠道列表</h2>
          <p class="section-subtitle">这里只显示脱敏 API Key；编辑时如不填写新 Key，则保留原 Key。</p>
        </div>
      </div>
      <div class="scroll"><table id="channelsTable"></table></div>
    </section>
    </div>

    <div class="admin-panel-stack" data-admin-panel="keys" hidden>
    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Managed Access</div>
          <h2>创建托管 Key</h2>
          <p class="section-subtitle">托管 Key 只控制额度和模型，请求会落到当前已启用渠道池中顺序执行。</p>
        </div>
        <span class="status-pill accent">面向前台用户</span>
      </div>
      <form id="createForm" class="grid admin-grid compact-grid">
        <label>名称<input name="name" placeholder="demo key" /></label>
        <label>可用次数<input name="quotaTotal" type="number" min="1" value="10" required /></label>
        <label>模型 ID<input id="keyModel" name="model" value="gpt-image-2" required /></label>
        <div class="row"><button id="createKeyButton" type="submit">创建 Key</button></div>
      </form>
      <div id="keyRoutingHint" class="muted" style="margin-top: 8px">将按顺序轮询所有已启用渠道。</div>
      <div id="createResult" style="margin-top: 12px"></div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Keys</div>
          <h2>托管 Key 列表</h2>
          <p class="section-subtitle">查看剩余额度、复制密钥、停用或删除现有托管 Key。</p>
        </div>
      </div>
      <div class="scroll"><table id="keysTable"></table></div>
      <div id="keysResult" style="margin-top: 12px"></div>
    </section>
    </div>

    <div class="admin-panel-stack" data-admin-panel="logs" hidden>
    <section>
      <div class="section-head">
        <div>
          <div class="section-kicker">Observability</div>
          <h2>最近请求日志</h2>
          <p class="section-subtitle">日志不保存图片、参考图、遮罩、完整提示词或任何明文密钥，可按 Key 和渠道追踪使用情况。</p>
        </div>
      </div>
      <div class="row filter-row" style="margin-bottom: 12px">
        <label>托管 Key<select id="logsManagedKeyFilter"></select></label>
        <label>上游渠道<select id="logsChannelFilter"></select></label>
        <label>每页<select id="logsPageSize"><option value="20">20</option><option value="50">50</option><option value="100">100</option></select></label>
        <div class="row filter-actions">
          <button id="logsResetFilters" class="secondary" type="button">重置筛选</button>
          <span id="logsSummary" class="muted">共 0 条</span>
        </div>
      </div>
      <div class="scroll"><table id="logsTable"></table></div>
      <div class="row" style="margin-top: 12px">
        <button id="logsPrevPage" class="secondary" type="button">上一页</button>
        <span id="logsPageLabel" class="muted">第 1 / 1 页</span>
        <button id="logsNextPage" class="secondary" type="button">下一页</button>
      </div>
    </section>
    </div>
      </div>
    </div>` + renderAdminUiScript()
}

export function renderAdminPage() {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GPT Image Playground Admin</title>
  <style>
    :root {
      color-scheme: light dark;
      font-family: "Avenir Next", "Segoe UI", "SF Pro Display", "IBM Plex Sans", "Helvetica Neue", sans-serif;
      --bg-base: #f4efe5;
      --bg-deep: #11243a;
      --panel: rgba(255,255,255,.76);
      --panel-strong: rgba(255,255,255,.92);
      --line: rgba(160,146,127,.26);
      --text-strong: #182537;
      --text-muted: #5f6f83;
      --accent: #d66a2d;
      --accent-strong: #bf4f20;
      --accent-soft: rgba(214,106,45,.12);
      --success-soft: rgba(31,133,101,.12);
      --shadow-lg: 0 28px 60px rgba(17,36,58,.12);
      --shadow-md: 0 14px 32px rgba(17,36,58,.08);
      --radius-xl: 28px;
      --radius-lg: 18px;
      --radius-md: 12px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      color: var(--text-strong);
      background:
        radial-gradient(circle at top left, rgba(214,106,45,.14), transparent 28%),
        radial-gradient(circle at top right, rgba(17,36,58,.12), transparent 32%),
        linear-gradient(180deg, #f7f1e7 0%, #f3efe7 52%, #eef2f6 100%);
    }
    body::before {
      content: '';
      position: fixed;
      inset: 0;
      pointer-events: none;
      background-image:
        linear-gradient(rgba(255,255,255,.12) 1px, transparent 1px),
        linear-gradient(90deg, rgba(255,255,255,.12) 1px, transparent 1px);
      background-size: 28px 28px;
      mask-image: linear-gradient(180deg, rgba(0,0,0,.42), transparent 78%);
      opacity: .28;
    }
    main { max-width: 1320px; margin: 0 auto; padding: 36px 18px 72px; position: relative; z-index: 1; }
    h1 {
      margin: 0 0 10px;
      font-size: clamp(2rem, 3vw, 2.8rem);
      line-height: 1;
      letter-spacing: -.05em;
      font-weight: 800;
    }
    h2 {
      margin: 0;
      font-size: clamp(1.2rem, 1.8vw, 1.6rem);
      line-height: 1.1;
      letter-spacing: -.03em;
      font-weight: 780;
    }
    p { color: var(--text-muted); line-height: 1.6; margin: 0; }
    section {
      position: relative;
      overflow: hidden;
      background: linear-gradient(180deg, var(--panel-strong), var(--panel));
      border: 1px solid var(--line);
      border-radius: var(--radius-xl);
      padding: 22px;
      margin-top: 18px;
      box-shadow: var(--shadow-md);
      backdrop-filter: blur(14px);
    }
    section::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(135deg, rgba(255,255,255,.18), transparent 45%);
      pointer-events: none;
    }
    .hero-panel {
      background:
        radial-gradient(circle at top left, rgba(214,106,45,.2), transparent 28%),
        linear-gradient(135deg, rgba(14,32,53,.96), rgba(23,59,86,.92));
      border-color: rgba(255,255,255,.08);
      box-shadow: var(--shadow-lg);
    }
    .hero-panel h2,
    .hero-panel p,
    .hero-panel .section-kicker,
    .hero-panel .metric-card strong,
    .hero-panel .metric-label,
    .hero-panel .metric-hint { color: #f6f1e9; }
    .hero-panel p,
    .hero-panel .metric-label,
    .hero-panel .metric-hint { color: rgba(246,241,233,.74); }
    .section-kicker {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
      color: var(--accent);
      font-size: 11px;
      letter-spacing: .18em;
      text-transform: uppercase;
      font-weight: 800;
    }
    .section-kicker::before {
      content: '';
      width: 24px;
      height: 1px;
      background: currentColor;
      opacity: .7;
    }
    .section-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 14px;
      margin-bottom: 16px;
      align-items: flex-start;
    }
    .section-subtitle { margin-top: 8px; max-width: 720px; }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-radius: 999px;
      background: rgba(24,37,55,.06);
      color: var(--text-strong);
      border: 1px solid rgba(24,37,55,.08);
      font-size: 12px;
      font-weight: 720;
      white-space: nowrap;
    }
    .status-pill::before {
      content: '';
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--accent);
      box-shadow: 0 0 0 6px rgba(214,106,45,.12);
    }
    .status-pill.accent {
      background: var(--accent-soft);
      border-color: rgba(214,106,45,.18);
      color: var(--accent-strong);
    }
    .metric-strip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-top: 22px;
    }
    .metric-card {
      padding: 16px 18px;
      border-radius: 18px;
      background: rgba(255,255,255,.08);
      border: 1px solid rgba(255,255,255,.09);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.08);
    }
    .metric-label {
      display: block;
      font-size: 11px;
      letter-spacing: 0;
      margin-bottom: 10px;
    }
    .metric-card strong {
      display: block;
      font-size: 28px;
      line-height: 1;
      letter-spacing: 0;
      margin-bottom: 6px;
      font-variant-numeric: tabular-nums;
    }
    .metric-hint { font-size: 12px; }
    label { display: grid; gap: 8px; font-size: 12px; color: var(--text-muted); font-weight: 700; }
    input, select, textarea, button {
      border-radius: 14px;
      border: 1px solid rgba(132,149,171,.28);
      padding: 11px 13px;
      font: inherit;
      transition: border-color .18s ease, transform .18s ease, box-shadow .18s ease, background .18s ease, color .18s ease;
    }
    input, select, textarea {
      height: 42px;
      background: rgba(255,255,255,.82);
      color: #102033;
      box-shadow: inset 0 1px 0 rgba(255,255,255,.6);
    }
    textarea {
      min-height: 116px;
      height: auto;
      resize: vertical;
      line-height: 1.5;
    }
    label > input, label > select, label > textarea {
      width: 100%;
      min-width: 0;
    }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: rgba(214,106,45,.62);
      box-shadow: 0 0 0 4px rgba(214,106,45,.12);
    }
    button {
      cursor: pointer;
      border: 0;
      background: linear-gradient(135deg, var(--accent), #c45522);
      color: white;
      font-weight: 760;
      letter-spacing: -.01em;
      box-shadow: 0 10px 20px rgba(191,79,32,.22);
    }
    button:hover { transform: translateY(-1px); }
    button.secondary {
      background: rgba(19,40,62,.08);
      color: #23374f;
      box-shadow: none;
      border: 1px solid rgba(19,40,62,.1);
    }
    button.danger {
      background: linear-gradient(135deg, #d94d42, #b92f2a);
      box-shadow: 0 10px 20px rgba(185,47,42,.18);
    }
    button:disabled { opacity: .55; cursor: not-allowed; transform: none; }
    [hidden] { display: none !important; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .admin-grid { align-items: end; }
    .compact-grid { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
    .full-span { grid-column: 1 / -1; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .filter-row { align-items: flex-end; }
    .filter-row > label { flex: 1 1 210px; min-width: 210px; }
    .filter-actions { align-self: flex-end; min-height: 42px; }
    .filter-actions button { height: 42px; }
    .admin-toolbar { justify-content: space-between; }
    .admin-shell {
      display: grid;
      grid-template-columns: 260px minmax(0, 1fr);
      gap: 18px;
      align-items: start;
      margin-top: 18px;
    }
    .admin-content { min-width: 0; }
    .admin-content > section,
    .admin-panel-stack > section { margin-top: 0; }
    .admin-panel-stack {
      display: grid;
      gap: 18px;
    }
    .admin-drawer {
      position: sticky;
      top: 18px;
      z-index: 20;
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-height: min(720px, calc(100vh - 36px));
      padding: 16px;
      border: 1px solid var(--line);
      border-radius: var(--radius-xl);
      background: linear-gradient(180deg, var(--panel-strong), var(--panel));
      box-shadow: var(--shadow-md);
      backdrop-filter: blur(14px);
    }
    .admin-drawer-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      padding: 4px 2px 2px;
    }
    .admin-drawer-head strong {
      display: block;
      font-size: 20px;
      line-height: 1.1;
      letter-spacing: 0;
    }
    .admin-drawer-close { display: none; width: 38px; height: 38px; padding: 0; align-items: center; justify-content: center; }
    .admin-drawer-close svg,
    .admin-drawer-toggle svg,
    .admin-nav-item svg {
      width: 18px;
      height: 18px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 auto;
    }
    .admin-nav {
      display: grid;
      gap: 8px;
    }
    .admin-nav-item {
      width: 100%;
      min-height: 58px;
      display: grid;
      grid-template-columns: 22px minmax(0, 1fr);
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 16px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-muted);
      box-shadow: none;
      text-align: left;
    }
    .admin-nav-item:hover {
      transform: none;
      background: rgba(19,40,62,.06);
      color: var(--text-strong);
    }
    .admin-nav-item.active {
      background: var(--accent-soft);
      border-color: rgba(214,106,45,.18);
      color: var(--accent-strong);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.42);
    }
    .admin-nav-item span {
      display: grid;
      gap: 3px;
      min-width: 0;
    }
    .admin-nav-item strong {
      font-size: 13px;
      line-height: 1.2;
      font-weight: 800;
      color: inherit;
    }
    .admin-nav-item small {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11px;
      line-height: 1.25;
      color: inherit;
      opacity: .72;
    }
    .admin-drawer-actions {
      display: grid;
      gap: 8px;
      margin-top: auto;
      padding-top: 12px;
      border-top: 1px solid rgba(142,160,182,.18);
    }
    .admin-drawer-actions button { width: 100%; min-height: 42px; }
    .admin-mobile-bar {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
      padding: 10px 12px;
      border: 1px solid var(--line);
      border-radius: 18px;
      background: var(--panel-strong);
      box-shadow: var(--shadow-md);
      backdrop-filter: blur(14px);
    }
    .admin-mobile-bar span {
      color: var(--text-strong);
      font-size: 13px;
      font-weight: 800;
    }
    .admin-drawer-toggle {
      min-height: 42px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 12px;
    }
    .admin-drawer-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      z-index: 890;
      width: 100%;
      height: 100%;
      padding: 0;
      border: 0;
      border-radius: 0;
      background: rgba(8,19,32,.42);
      box-shadow: none;
      cursor: default;
    }
    .admin-drawer-backdrop:hover { transform: none; }
    .top-notice {
      position: fixed;
      top: 14px;
      left: 50%;
      z-index: 1000;
      width: min(760px, calc(100vw - 28px));
      transform: translateX(-50%);
      padding: 14px 16px;
      border-radius: 16px;
      background: rgba(240,253,244,.96);
      color: #176b54;
      border: 1px solid rgba(31,133,101,.18);
      box-shadow: 0 18px 42px rgba(17,36,58,.18);
      backdrop-filter: blur(14px);
      white-space: pre-wrap;
      overflow: hidden;
    }
    .top-notice[hidden] { display: none !important; }
    .top-notice.error {
      background: rgba(254,242,242,.97);
      color: #9f261e;
      border-color: rgba(217,77,66,.22);
    }
    .top-notice-body {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .top-notice-close {
      flex: 0 0 auto;
      padding: 8px 10px;
      border-radius: 10px;
      box-shadow: none;
    }
    .top-copy-panel {
      display: grid;
      grid-template-columns: minmax(180px, 1fr) minmax(260px, 1.2fr) auto auto;
      gap: 10px;
      align-items: center;
    }
    .top-copy-text {
      display: grid;
      gap: 4px;
      min-width: 0;
    }
    .top-copy-text strong {
      color: inherit;
      font-size: 14px;
      line-height: 1.2;
    }
    .top-copy-text span {
      font-size: 12px;
      line-height: 1.35;
      color: inherit;
      opacity: .82;
    }
    .top-copy-input {
      height: 42px;
      min-width: 0;
      width: 100%;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      font-size: 12px;
    }
    .top-notice-progress {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: rgba(255,255,255,.96);
      box-shadow: 0 -1px 8px rgba(255,255,255,.32);
      transform-origin: left center;
      animation-name: topNoticeCountdown;
      animation-timing-function: linear;
      animation-fill-mode: forwards;
    }
    @keyframes topNoticeCountdown {
      from { transform: scaleX(1); }
      to { transform: scaleX(0); }
    }
    .notice {
      white-space: pre-wrap;
      padding: 14px 16px;
      border-radius: 16px;
      background: var(--success-soft);
      color: #176b54;
      border: 1px solid rgba(31,133,101,.16);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.6);
    }
    .error { background: rgba(217,77,66,.12); color: #9f261e; border-color: rgba(217,77,66,.18); }
    .upload-progress {
      display: grid;
      gap: 9px;
      padding: 14px 16px;
      border-radius: 16px;
      border: 1px solid rgba(214,106,45,.18);
      background: rgba(214,106,45,.1);
      color: var(--text-strong);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.48);
    }
    .upload-progress-head {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: center;
      font-size: 13px;
      font-weight: 780;
    }
    .upload-progress-head strong {
      color: var(--accent-strong);
      font-variant-numeric: tabular-nums;
    }
    .upload-progress-track {
      height: 8px;
      overflow: hidden;
      border-radius: 999px;
      background: rgba(19,40,62,.1);
    }
    .upload-progress-fill {
      width: 0;
      height: 100%;
      border-radius: inherit;
      background: linear-gradient(90deg, var(--accent), #f0a16b);
      transition: width .18s ease;
    }
    .upload-progress-hint {
      color: var(--text-muted);
      font-size: 12px;
      line-height: 1.35;
    }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; overflow: hidden; }
    .channels-table { min-width: 1220px; table-layout: fixed; }
    th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid rgba(142,160,182,.18); vertical-align: middle; }
    th {
      color: #62758b;
      font-weight: 760;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: .12em;
      background: rgba(19,40,62,.045);
      backdrop-filter: blur(8px);
    }
    tbody tr:hover td { background: rgba(255,255,255,.34); }
    td input, td select { min-width: 120px; }
    td .wide { min-width: 220px; }
    .channel-list-control { box-sizing: border-box; width: 100%; min-width: 0; height: 38px; }
    .actions-cell { min-width: 220px; white-space: nowrap; }
    .action-row { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }
    .action-row button { flex: 0 0 auto; padding-left: 10px; padding-right: 10px; white-space: nowrap; }
    .sticky-actions { position: sticky; right: 0; z-index: 1; background: rgba(250,248,244,.98); box-shadow: -10px 0 18px rgba(17,36,58,.08); }
    .channels-table th.sticky-actions, .channels-table td.sticky-actions { width: 230px; }
    th.sticky-actions { z-index: 2; }
    .example-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 14px;
    }
    .example-card {
      display: grid;
      grid-template-rows: 210px auto auto;
      overflow: hidden;
      border: 1px solid rgba(142,160,182,.18);
      border-radius: 18px;
      background: rgba(255,255,255,.46);
      box-shadow: 0 10px 24px rgba(17,36,58,.07);
    }
    .example-preview {
      width: 100%;
      height: 100%;
      object-fit: cover;
      background: rgba(19,40,62,.06);
      border-bottom: 1px solid rgba(142,160,182,.18);
    }
    .example-fields {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      padding: 14px;
    }
    .example-prompt-field { grid-column: 1 / -1; }
    .example-fields textarea { min-height: 96px; }
    .example-footer {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: center;
      padding: 12px 14px;
      border-top: 1px solid rgba(142,160,182,.18);
      background: rgba(255,255,255,.38);
    }
    .example-clicks {
      color: var(--text-muted);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .example-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
    }
    .example-actions button { padding: 9px 11px; }
    .example-empty {
      min-height: 120px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px dashed rgba(142,160,182,.28);
      border-radius: 18px;
      background: rgba(255,255,255,.32);
    }
    code { background: rgba(19,40,62,.08); padding: 2px 5px; border-radius: 6px; }
    .scroll {
      overflow-x: auto;
      border-radius: 18px;
      border: 1px solid rgba(142,160,182,.16);
      background: rgba(255,255,255,.38);
    }
    .muted { color: var(--text-muted); font-size: 12px; }
    .admin-panel-stack > section + section::before {
      content: '';
      position: absolute;
      top: 0;
      left: 22px;
      right: 22px;
      height: 1px;
      background: linear-gradient(90deg, rgba(214,106,45,.22), transparent 72%);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg-base: #07111d;
        --bg-deep: #091726;
        --panel: rgba(9,19,31,.74);
        --panel-strong: rgba(11,22,36,.92);
        --line: rgba(128,155,186,.14);
        --text-strong: #ebf2fa;
        --text-muted: #9db0c6;
        --shadow-lg: 0 32px 70px rgba(0,0,0,.36);
        --shadow-md: 0 18px 40px rgba(0,0,0,.24);
      }
      body {
        background:
          radial-gradient(circle at top left, rgba(214,106,45,.12), transparent 30%),
          radial-gradient(circle at top right, rgba(78,123,179,.14), transparent 30%),
          linear-gradient(180deg, #05101a 0%, #091522 58%, #08111b 100%);
      }
      .hero-panel {
        background:
          radial-gradient(circle at top left, rgba(214,106,45,.18), transparent 30%),
          linear-gradient(135deg, rgba(8,19,32,.98), rgba(18,42,66,.94));
      }
      .admin-drawer,
      .admin-mobile-bar {
        background: linear-gradient(180deg, var(--panel-strong), var(--panel));
      }
      .admin-nav-item:hover {
        background: rgba(255,255,255,.05);
      }
      .admin-nav-item.active {
        color: #ffbe9f;
        background: rgba(214,106,45,.14);
        border-color: rgba(214,106,45,.18);
        box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
      }
      .admin-drawer-actions {
        border-color: rgba(121,143,167,.14);
      }
      p, label, th, .muted, .section-subtitle { color: var(--text-muted); }
      input, select, textarea {
        background: rgba(9,19,31,.86);
        color: var(--text-strong);
        border-color: rgba(121,143,167,.18);
        box-shadow: inset 0 1px 0 rgba(255,255,255,.03);
      }
      input:focus, select:focus, textarea:focus { border-color: rgba(214,106,45,.68); box-shadow: 0 0 0 4px rgba(214,106,45,.18); }
      button.secondary {
        background: rgba(255,255,255,.06);
        color: #dfe8f3;
        border-color: rgba(255,255,255,.08);
      }
      .notice {
        background: rgba(24,118,92,.16);
        color: #9ee4ca;
        border-color: rgba(110,207,177,.18);
      }
      .top-notice {
        background: rgba(12,35,27,.96);
        color: #9ee4ca;
        border-color: rgba(110,207,177,.22);
        box-shadow: 0 18px 42px rgba(0,0,0,.34);
      }
      .top-notice.error {
        background: rgba(54,20,19,.97);
        color: #ffbbb4;
        border-color: rgba(217,77,66,.26);
      }
      .error { background: rgba(217,77,66,.16); color: #ffbbb4; border-color: rgba(217,77,66,.2); }
      .upload-progress {
        background: rgba(214,106,45,.14);
        border-color: rgba(214,106,45,.2);
        box-shadow: inset 0 1px 0 rgba(255,255,255,.04);
      }
      .upload-progress-track { background: rgba(255,255,255,.08); }
      th, td { border-color: rgba(101,122,148,.14); }
      th { background: rgba(255,255,255,.03); }
      tbody tr:hover td { background: rgba(255,255,255,.025); }
      .sticky-actions { background: rgba(11,22,36,.98); box-shadow: -10px 0 18px rgba(0,0,0,.28); }
      .example-card { background: rgba(255,255,255,.035); border-color: rgba(121,143,167,.14); box-shadow: 0 14px 32px rgba(0,0,0,.16); }
      .example-preview, .example-footer { border-color: rgba(121,143,167,.14); }
      .example-footer, .example-empty { background: rgba(255,255,255,.025); }
      code { background: rgba(255,255,255,.08); }
      .scroll { background: rgba(255,255,255,.02); border-color: rgba(121,143,167,.12); }
      .status-pill {
        background: rgba(255,255,255,.05);
        color: var(--text-strong);
        border-color: rgba(255,255,255,.08);
      }
      .status-pill.accent {
        background: rgba(214,106,45,.14);
        color: #ffbe9f;
        border-color: rgba(214,106,45,.18);
      }
    }
    @media (max-width: 900px) {
      main { padding: 22px 14px 52px; }
      section { padding: 18px; border-radius: 22px; }
      body.admin-drawer-open { overflow: hidden; }
      .admin-shell {
        display: block;
        margin-top: 14px;
      }
      .admin-content { width: 100%; }
      .admin-mobile-bar {
        display: flex;
        position: sticky;
        top: 10px;
        z-index: 30;
      }
      .admin-drawer {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 0;
        z-index: 900;
        width: min(320px, calc(100vw - 48px));
        min-height: 0;
        max-height: 100vh;
        border-radius: 0 24px 24px 0;
        transform: translateX(-105%);
        transition: transform .22s cubic-bezier(.16, 1, .3, 1);
        overflow-y: auto;
      }
      .admin-shell[data-drawer-open="true"] .admin-drawer {
        transform: translateX(0);
      }
      .admin-shell[data-drawer-open="true"] .admin-drawer-backdrop:not([hidden]) {
        display: block;
      }
      .admin-drawer-close { display: inline-flex; }
      .metric-strip { grid-template-columns: 1fr; }
      .section-head { flex-direction: column; }
    }
    @media (max-width: 640px) {
      h1 { font-size: 2rem; }
      h2 { font-size: 1.2rem; }
      .row { gap: 8px; }
      .top-copy-panel { grid-template-columns: 1fr; }
      button, input, select, textarea { width: 100%; }
      .row button { width: auto; }
      .admin-toolbar .row { width: 100%; }
      .example-fields { grid-template-columns: 1fr; }
      .example-footer { align-items: flex-start; flex-direction: column; }
      .example-actions { width: 100%; justify-content: flex-start; }
    }
  </style>
</head>
<body>
  <div id="adminTopNotice" class="top-notice" role="status" aria-live="polite" hidden></div>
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
    let noticeHideTimer = 0
    const TOP_NOTICE_DURATION_MS = 5000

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

    function hideTopNotice(notice) {
      window.clearTimeout(noticeHideTimer)
      notice.hidden = true
      removeAllChildren(notice)
    }

    function appendTopNoticeProgress(notice, durationMs = TOP_NOTICE_DURATION_MS) {
      const progress = document.createElement('div')
      progress.className = 'top-notice-progress'
      progress.style.animationDuration = durationMs + 'ms'
      notice.appendChild(progress)
    }

    function scheduleTopNoticeClose(notice, durationMs = TOP_NOTICE_DURATION_MS) {
      const ticket = notice.dataset.noticeTicket
      window.clearTimeout(noticeHideTimer)
      noticeHideTimer = window.setTimeout(() => {
        if (notice.dataset.noticeTicket === ticket) hideTopNotice(notice)
      }, durationMs)
    }

    function showTopNotice(text, isError = false) {
      const notice = document.getElementById('adminTopNotice')
      if (!notice) return
      window.clearTimeout(noticeHideTimer)
      removeAllChildren(notice)
      notice.className = 'top-notice' + (isError ? ' error' : '')
      const ticket = String(Date.now()) + '-' + Math.random()
      notice.dataset.noticeTicket = ticket
      const body = document.createElement('div')
      body.className = 'top-notice-body'
      const message = document.createElement('span')
      message.textContent = text
      const close = document.createElement('button')
      close.type = 'button'
      close.className = 'secondary top-notice-close'
      close.textContent = '关闭'
      close.onclick = () => hideTopNotice(notice)
      body.appendChild(message)
      body.appendChild(close)
      notice.appendChild(body)
      appendTopNoticeProgress(notice)
      notice.hidden = false
      scheduleTopNoticeClose(notice)
    }

    function setNotice(el, text, isError = false) {
      showTopNotice(text, isError)
      if (!el) return
      el.className = ''
      el.textContent = ''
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

    function uploadJson(path, payload, onProgress, method = 'POST') {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open(String(method || 'POST').toUpperCase(), path)
        xhr.setRequestHeader('Authorization', 'Bearer ' + currentAdminToken)
        xhr.setRequestHeader('Content-Type', 'application/json')
        xhr.setRequestHeader('Cache-Control', 'no-cache')
        xhr.setRequestHeader('Pragma', 'no-cache')
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && typeof onProgress === 'function') {
            onProgress(event.loaded / event.total)
          }
        }
        xhr.onload = () => {
          let data = null
          try {
            data = xhr.responseText ? JSON.parse(xhr.responseText) : null
          } catch {
            data = null
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            if (typeof onProgress === 'function') onProgress(1)
            resolve(data)
            return
          }
          const err = new Error((data && data.error && data.error.message) || '上传失败')
          err.status = xhr.status
          if (xhr.status === 401) returnToLogin('管理员 Token 已失效，请重新登录。', true)
          reject(err)
        }
        xhr.onerror = () => reject(new Error('上传失败，请检查网络或稍后重试'))
        xhr.send(JSON.stringify(payload || {}))
      })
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
      uploadJson,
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
