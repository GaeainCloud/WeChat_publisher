window.WechatAdmin = (() => {
  const $ = selector => document.querySelector(selector);
  const API = '/api';
  const labels = { unchecked: '未检测', checked: '读取可用', ready: '已验证入库', whitelist_required: '待配置白名单',
    permissions_missing: '权限不足', invalid_credentials: '凭据无效', error: '连接异常' };
  const deliveryLabels = { processing: '处理中', saved: '已核对', created_unverified: '待核对', uncertain: '结果不确定', failed: '失败' };
  let helpers, accounts = [], deliveries = [], system, connection, generation = 0, loadNumber = 0, deliveryNumber = 0, detecting = false, triedDetect = false;
  const request = (path, method = 'GET', body) => helpers.api(API + path, method === 'GET' ? {} : {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {})
  });
  const ipsFor = account => [...new Set([...(system?.egress?.ips || []), system?.egress?.detectedIp, account?.observedIp].filter(Boolean))];
  const errorBox = (selector, message = '') => { const box = $(selector); box.textContent = message; box.hidden = !message; };
  async function copy(value) {
    if (!value) throw new Error('暂无可复制的内容');
    try { await navigator.clipboard.writeText(value); }
    catch {
      const area = document.createElement('textarea'); area.value = value;
      area.style.cssText = 'position:fixed;opacity:0;inset:0;width:1px;height:1px';
      (document.querySelector('dialog[open]') || document.body).append(area); area.select();
      const copied = document.execCommand('copy'); area.remove();
      if (!copied) throw new Error('复制失败，请打开配置后手动复制');
    }
    helpers.toast('已复制');
  }
  async function task(button, action) {
    button.disabled = true;
    try { await action(); } catch (error) { helpers.toast(error.message); }
    finally { button.disabled = false; }
  }
  function renderAccounts() {
    const { esc, formatDate } = helpers;
    $('#wechat-account-count').textContent = `公众号接入 · ${accounts.length}`;
    $('#wechat-accounts-body').innerHTML = accounts.length ? accounts.map(account => {
      const ips = ipsFor(account);
      return `<tr><td><strong>${esc(account.name)}</strong><span class="subtext wechat-mono">${esc(account.appId)}</span></td>
        <td><span class="tag ${account.enabled && ['ready','checked'].includes(account.status) ? '' : 'draft'}">${account.enabled ? esc(labels[account.status] || '未检测') : '已停用'}</span>${account.statusMessage && !['unchecked', 'checked', 'ready'].includes(account.status) ? `<span class="subtext wechat-status-detail">${esc(account.statusMessage)}</span>` : ''}${account.checkedAt ? `<span class="subtext">${esc(formatDate(account.checkedAt))}</span>` : ''}</td>
        <td><div class="wechat-ip-list wechat-mono">${ips.length ? ips.map(esc).join('<br>') : '尚未检测'}</div><button class="row-button" data-wechat-action="ip" data-id="${esc(account.id)}" ${ips.length ? '' : 'disabled'}>复制 IP</button></td>
        <td><div class="wechat-row-actions"><button class="row-button" data-wechat-action="agent" data-id="${esc(account.id)}">复制给 Agent</button><button class="row-button" data-wechat-action="config" data-id="${esc(account.id)}">查看配置</button><button class="row-button" data-wechat-action="copy" data-id="${esc(account.id)}">复制配置</button></div></td>
        <td><div class="wechat-row-actions"><button class="row-button" data-wechat-action="check" data-id="${esc(account.id)}" ${account.enabled ? '' : 'disabled'}>检测连接</button><button class="row-button" data-wechat-action="edit" data-id="${esc(account.id)}">管理</button></div></td></tr>`;
    }).join('') : '<tr><td colspan="5" class="empty">尚未添加公众号</td></tr>';
    if (connection) $('#wechat-mcp-ip').value = ipsFor(accounts.find(row => row.id === connection.accountId)).join('\n');
  }
  async function loadAccounts() {
    const current = generation, serial = ++loadNumber;
    try {
      const [info, data] = await Promise.all([request('/system'), request('/accounts')]);
      if (current !== generation || serial !== loadNumber) return;
      system = info; accounts = data.accounts;
      errorBox('#wechat-account-error'); renderAccounts();
      if (!triedDetect && !ipsFor().length) { triedDetect = true; void detectIp(); }
    } catch (error) {
      if (current !== generation || serial !== loadNumber) return;
      errorBox('#wechat-account-error', error.message);
      if (!accounts.length) $('#wechat-accounts-body').innerHTML = '<tr><td colspan="5" class="empty">读取失败，请刷新重试</td></tr>';
    }
  }
  async function detectIp() {
    if (detecting) return;
    const current = generation; detecting = true; $('#wechat-detect-ip').disabled = true;
    try {
      const egress = await request('/egress/check', 'POST');
      if (current !== generation) return;
      system = { ...system, egress }; errorBox('#wechat-account-error'); renderAccounts();
    } catch (error) { if (current === generation) errorBox('#wechat-account-error', error.message); }
    finally { detecting = false; $('#wechat-detect-ip').disabled = false; }
  }
  function openAccount(id = '') {
    const form = $('#wechat-account-form'), account = accounts.find(row => row.id === id);
    form.reset(); form.elements.id.value = id;
    form.elements.name.value = account?.name || ''; form.elements.appId.value = account?.appId || '';
    form.elements.appId.readOnly = Boolean(id); form.elements.appSecret.required = !id;
    form.elements.appSecret.placeholder = id ? '留空保持原密钥' : '输入 AppSecret';
    form.elements.enabled.checked = account?.enabled !== false;
    $('#wechat-enabled-field').hidden = !id; $('#wechat-rotate').hidden = !id;
    $('#wechat-account-title').textContent = id ? '管理公众号' : '添加公众号';
    errorBox('#wechat-form-error'); $('#wechat-account-dialog').showModal();
  }
  function clearConnection() {
    connection = null;
    for (const id of ['url', 'token', 'json', 'ip']) $(`#wechat-mcp-${id}`).value = '';
    $('#wechat-agent-instruction').value = '';
  }
  async function openConnection(accountId) {
    const current = generation;
    const data = await request(`/accounts/${encodeURIComponent(accountId)}/connection`);
    if (current !== generation) return;
    connection = { ...data, accountId };
    $('#wechat-agent-instruction').value = data.agentInstruction;
    $('#wechat-mcp-url').value = data.url; $('#wechat-mcp-token').value = `Bearer ${data.token}`;
    $('#wechat-mcp-json').value = JSON.stringify(data.config, null, 2);
    $('#wechat-mcp-ip').value = ipsFor(accounts.find(row => row.id === accountId)).join('\n');
    $('#wechat-connection-title').textContent = `${accounts.find(row => row.id === accountId)?.name || '公众号'} · MCP 配置`;
    $('#wechat-connection-dialog').showModal();
  }
  async function loadDeliveries() {
    const current = generation, serial = ++deliveryNumber;
    try {
      const data = await request('/deliveries');
      if (current !== generation || serial !== deliveryNumber) return;
      deliveries = data.deliveries; errorBox('#wechat-delivery-error');
      const { esc, formatDate } = helpers;
      $('#wechat-deliveries-body').innerHTML = deliveries.length ? deliveries.map(row => `<tr>
        <td>${esc(formatDate(row.created_at))}</td><td><strong>${esc(row.title)}</strong><span class="subtext">${esc(row.account_name)}</span></td>
        <td><span class="tag ${row.status === 'saved' ? '' : 'draft'}">${esc(deliveryLabels[row.status] || row.status)}</span></td>
        <td class="wechat-mono">${row.media_id ? `<span>${esc(row.media_id)}</span><br><button class="row-button" data-wechat-delivery="${esc(row.id)}">复制 ID</button>` : '—'}</td>
        <td class="wechat-result">${esc(row.status === 'saved' ? '已保存到草稿箱' : row.message || '—')}</td></tr>`).join('') : '<tr><td colspan="5" class="empty">暂无入库记录</td></tr>';
    } catch (error) {
      if (current !== generation || serial !== deliveryNumber) return;
      errorBox('#wechat-delivery-error', error.message);
      if (!deliveries.length) $('#wechat-deliveries-body').innerHTML = '<tr><td colspan="5" class="empty">读取失败，请刷新重试</td></tr>';
    }
  }
  function init(shared) {
    helpers = shared;
    $('#wechat-add').addEventListener('click', () => openAccount());
    $('#wechat-detect-ip').addEventListener('click', detectIp);
    $('#wechat-account-dialog').addEventListener('close', () => { $('#wechat-account-form').reset(); errorBox('#wechat-form-error'); });
    $('#wechat-connection-dialog').addEventListener('close', clearConnection);
    $('#wechat-account-form').addEventListener('submit', async event => {
      event.preventDefault(); const form = event.currentTarget, button = form.querySelector('[type="submit"]');
      const current = generation, id = form.elements.id.value;
      const body = { name: form.elements.name.value.trim() };
      if (id) { body.enabled = form.elements.enabled.checked; if (!body.name) delete body.name; }
      else body.appId = form.elements.appId.value.trim();
      if (form.elements.appSecret.value) body.appSecret = form.elements.appSecret.value.trim();
      button.disabled = true; errorBox('#wechat-form-error');
      try {
        const result = await request(id ? `/accounts/${encodeURIComponent(id)}` : '/accounts', id ? 'PATCH' : 'POST', body);
        if (current !== generation) return;
        $('#wechat-account-dialog').close(); helpers.toast('公众号已保存'); await loadAccounts();
        if (!id && current === generation) await openConnection(result.account.id);
      } catch (error) { if (current === generation) errorBox('#wechat-form-error', error.message); }
      finally { button.disabled = false; }
    });
    $('#wechat-accounts-body').addEventListener('click', event => {
      const button = event.target.closest('[data-wechat-action]'); if (!button || button.disabled) return;
      const id = button.dataset.id, action = button.dataset.wechatAction;
      if (action === 'edit') { openAccount(id); return; }
      void task(button, async () => {
        if (action === 'ip') await copy(ipsFor(accounts.find(row => row.id === id)).join('\n'));
        if (action === 'config') await openConnection(id);
        if (action === 'copy' || action === 'agent') {
          const current = generation, result = await request(`/accounts/${encodeURIComponent(id)}/connection`);
          if (current === generation) await copy(action === 'agent' ? result.agentInstruction : JSON.stringify(result.config, null, 2));
        }
        if (action === 'check') {
          try { await request(`/accounts/${encodeURIComponent(id)}/check`, 'POST'); helpers.toast('连接检测通过'); }
          finally { await loadAccounts(); }
        }
      });
    });
    $('#wechat-rotate').addEventListener('click', event => {
      const id = $('#wechat-account-form').elements.id.value;
      if (!id || !confirm('重置后，数字员工中的旧令牌会失效。确认重置？')) return;
      void task(event.currentTarget, async () => {
        const current = generation;
        await request(`/accounts/${encodeURIComponent(id)}/rotate`, 'POST');
        if (current !== generation) return;
        $('#wechat-account-dialog').close(); helpers.toast('MCP 令牌已重置'); await openConnection(id);
      });
    });
    $('#wechat-connection-dialog').addEventListener('click', event => {
      const button = event.target.closest('[data-wechat-copy]'); if (!button || !connection) return;
      const kind = button.dataset.wechatCopy;
      const value = { agent: connection.agentInstruction, url: connection.url, authorization: `Bearer ${connection.token}`, config: JSON.stringify(connection.config, null, 2),
        ip: ipsFor(accounts.find(row => row.id === connection.accountId)).join('\n') }[kind];
      void task(button, () => copy(value));
    });
    $('#wechat-deliveries-body').addEventListener('click', event => {
      const button = event.target.closest('[data-wechat-delivery]'); if (!button) return;
      void task(button, () => copy(deliveries.find(row => row.id === button.dataset.wechatDelivery)?.media_id));
    });
  }
  function clear() {
    generation++; accounts = []; deliveries = []; system = null; triedDetect = false;
    clearConnection(); $('#wechat-account-form').reset();
    $('#wechat-accounts-body').innerHTML = ''; $('#wechat-deliveries-body').innerHTML = '';
  }
  return { init, clear, loadAccounts, loadDeliveries };
})();
