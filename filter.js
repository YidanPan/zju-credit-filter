(() => {
  const byId = id => document.getElementById(id);
  const common = [1, 1.5, 2, 2.5, 3];
  const selected = new Set();
  const bar = document.createElement('div');
  bar.id = 'zcf-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '学分筛选');
  const status = document.createElement('span');
  status.setAttribute('aria-live', 'polite');
  function button(label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', fn);
    bar.append(b);
    return b;
  }
  bar.append('学分');
  const buttons = [null, ...common].map(v => button(v ?? '不限', () => choose(v)));
  const other = document.createElement('select');
  other.setAttribute('aria-label', '其他学分');
  other.addEventListener('change', () => {
    if (other.value) choose(Number(other.value));
  });
  const multi = document.createElement('input');
  multi.type = 'checkbox';
  const label = document.createElement('label');
  label.append(multi, ' 多选');
  multi.addEventListener('change', () => {
    if (!multi.checked && selected.size > 1) choose([...selected].pop());
  });
  bar.append(other, label);
  const defaultSeconds = 1.75;
  let seconds = defaultSeconds;
  const interval = document.createElement('input');
  interval.type = 'number';
  interval.min = '0.5';
  interval.max = '60';
  interval.step = '0.01';
  interval.value = String(seconds);
  interval.title = '0.5–60 秒，清空后恢复默认 1.75 秒';
  const intervalLabel = document.createElement('label');
  intervalLabel.append('翻页间隔 ', interval, ' 秒');
  bar.append(intervalLabel);
  const validSeconds = n => Number.isFinite(n) && n >= 0.5 && n <= 60;
  let edited = false;
  const storage = globalThis.chrome?.storage?.local;
  storage?.get('intervalSeconds').then(({intervalSeconds}) => {
    if (edited || !validSeconds(intervalSeconds)) return;
    seconds = intervalSeconds;
    interval.value = String(seconds);
    if (running) schedule();
  }).catch(() => {});
  interval.addEventListener('input', () => { edited = true; });
  function applyInterval() {
    edited = true;
    const n = interval.valueAsNumber;
    const nextSeconds = interval.value === '' ? defaultSeconds :
      validSeconds(n) ? Math.round(n * 100) / 100 : seconds;
    interval.value = String(nextSeconds);
    if (nextSeconds === seconds) return;
    seconds = nextSeconds;
    if (running) schedule();
    storage?.set({intervalSeconds: seconds}).catch(() => {
      interval.title = '保存失败，本次设置仅在当前页面生效';
    });
  }
  interval.addEventListener('blur', applyInterval);
  interval.addEventListener('change', applyInterval);
  interval.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      interval.blur();
    }
  });
  // One key per course lets two tabs save different courses without overwriting each other.
  const prefix = 'zcf:favorite:';
  const favorites = new Map();
  const stars = new WeakMap();
  const drawer = document.createElement('div');
  drawer.id = 'zcf-favorites';
  drawer.hidden = true;
  const savedButton = button('收藏夹 0', () => {
    drawer.hidden = !drawer.hidden;
    renderFavorites();
  });
  savedButton.setAttribute('aria-controls', drawer.id);
  const saveNotice = document.createElement('small');
  saveNotice.setAttribute('role', 'status');
  bar.append(saveNotice);

  const available = new Map();
  const picker = document.createElement('div');
  picker.id = 'zcf-picker';
  picker.hidden = true;
  const choices = document.createElement('select');
  choices.setAttribute('aria-label', '从已加载课程中选择');
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = '加入收藏';
  add.disabled = true;
  picker.append(choices, add);
  choices.onchange = () => { add.disabled = !choices.value; };
  add.onclick = () => {
    const course = available.get(choices.value);
    if (course && !favorites.has(course.id)) {
      add.disabled = true;
      toggleFavorite(course).finally(() => { add.disabled = !choices.value; });
    }
  };
  let pickerKey = '';
  function refreshPicker() {
    picker.hidden = drawer.hidden;
    if (drawer.hidden) return;
    const options = [...available.values()].filter(c => !favorites.has(c.id));
    const key = JSON.stringify(options);
    if (pickerKey === key) return;
    pickerKey = key;
    const old = choices.value;
    choices.replaceChildren(new Option(options.length ? '从已加载课程中选择…' : '暂无可添加的课程', ''));
    for (const c of options) choices.add(new Option(c.name + ' · ' + c.credit + ' 学分 · ' + c.code, c.id));
    choices.value = available.has(old) && !favorites.has(old) ? old : '';
    choices.disabled = !options.length;
    add.disabled = !choices.value;
  }

  function renderFavorites() {
    refreshPicker();
    const title = '收藏夹 ' + favorites.size;
    if (savedButton.textContent !== title) savedButton.textContent = title;
    savedButton.setAttribute('aria-expanded', String(!drawer.hidden));
    if (drawer.hidden) return;
    drawer.replaceChildren();
    if (!favorites.size) drawer.textContent = '点击课程旁的 ☆ 或在上方选择课程加入收藏。';
    for (const course of [...favorites.values()].sort((a,b) => b.time - a.time)) {
      const row = document.createElement('div');
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'zcf-open-course';
      name.title = '查看教学班 · ' + course.code;
      name.setAttribute('aria-label', '查看教学班 ' + course.name + ' ' + course.code);
      name.onclick = () => openFavorite(course);
      name.textContent = course.name;
      const code = document.createElement('code');
      code.textContent = course.code;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除 ' + course.name);
      remove.onclick = () => toggleFavorite(course);
      row.append(name, code, course.credit + ' 学分', remove);
      drawer.append(row);
    }
  }

  // Use the portal's own search and expand controls. No selection requests.
  const jumpMessage = document.createElement('div');
  jumpMessage.id = 'zcf-jump-message';
  jumpMessage.setAttribute('role', 'status');
  let navigation = 0;
  function reportJump(message) {
    if (!message) {
      jumpMessage.remove();
      return;
    }
    jumpMessage.textContent = message;
    byId('contentBox')?.before(jumpMessage);
  }

  function findFavorite(course) {
    const heads = [...(current()?.querySelectorAll('.panel > .kc_head') || [])];
    const exact = heads.find(head => stars.get(head)?.course.id === course.id);
    if (exact) return exact;
    if (!course.code || course.code === '—') return null;
    const matches = heads.filter(head => stars.get(head)?.course.code === course.code);
    return matches.length === 1 ? matches[0] : null;
  }

  function showCourse(head, course, ticket) {
    const panel = head.parentElement;
    if (panel.classList.contains('zcf-hidden')) {
      selected.clear();
      update();
    }
    drawer.hidden = true;
    renderFavorites();
    reportJump('');
    const toggle = head.querySelector('.expand_close');
    const body = panel.querySelector('.panel-body');
    // The first result is often already expanded by the portal.
    if (toggle?.classList.contains('expand1') ||
        (!toggle?.classList.contains('close1') && body && getComputedStyle(body).display === 'none')) {
      head.click();
    }
    document.querySelectorAll('#contentBox .zcf-target').forEach(el => el.classList.remove('zcf-target'));
    panel.classList.add('zcf-target');
    const scroll = () => {
      if (ticket !== navigation || !panel.isConnected) return;
      panel.scrollIntoView({block: 'start', behavior: 'instant'});
    };
    scroll();
    // The portal slides the previous panel closed over 400 ms.
    setTimeout(() => {
      if (ticket !== navigation || !panel.isConnected) return;
      if (getComputedStyle(panel).display === 'none') {
        reportJump(course.name + ' 已找到，但被其他筛选条件隐藏，请检查页面的隐藏设置。');
      } else if (panel.getBoundingClientRect().top < 0) scroll();
    }, 480);
    setTimeout(() => {
      if (ticket === navigation) panel.classList.remove('zcf-target');
    }, 3200);
  }

  function setSearchField(field, value) {
    if (!field || ![...field.options].some(o => o.value === value)) return false;
    field.value = value;
    field.dispatchEvent(new Event('change', {bubbles: true}));
    field.dispatchEvent(new Event('chosen:updated', {bubbles: true}));
    return field.value === value;
  }

  async function openFavorite(course) {
    const ticket = ++navigation;
    if (running) stop('已暂停');
    update();
    const loaded = findFavorite(course);
    if (loaded) return showCourse(loaded, course, ticket);

    const search = byId('searchTool');
    const code = course.code && course.code !== '—' ? course.code : '';
    const label = course.name + (code ? '（' + code + '）' : '');
    if (!search || !code || code === '00000000') {
      reportJump('无法按课程号定位 ' + label + '，请在教务网按名称搜索。');
      return;
    }
    reportJump('正在查找 ' + label + '…');
    const previousForm = byId('zzxkSearchTable');
    search.click();
    const until = Date.now() + 12000;
    let submitted = false;
    while (ticket === navigation && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (ticket !== navigation) return;
      if (byId('current_dl') && byId('current_dl').value !== 'xk_9') {
        reportJump('');
        return;
      }
      if (hasWarning()) break;
      if (!submitted) {
        const form = byId('zzxkSearchTable');
        const submit = byId('btn_cxjxb');
        if (!form || !submit || submit.disabled) continue;
        if (form === previousForm && (form.querySelectorAll('tr.tr-cxtj').length !== 1 ||
            Date.now() < until - 11000)) continue;
        const row = form.querySelector('tr.tr-cxtj');
        const input = row?.querySelector('[name="cxnr"]');
        if (!input || !row.querySelector('select[name="cxgx"]')) continue;
        if (!setSearchField(row.querySelector('select[name="cxlb"]'), 'kcdm') ||
            !setSearchField(row.querySelector('select[name="cxgx"]'), 'equal')) break;
        input.value = code;
        input.dispatchEvent(new Event('input', {bubbles: true}));
        input.dispatchEvent(new Event('change', {bubbles: true}));
        const capacity = byId('cx_ylcx');
        if (capacity) capacity.checked = false;
        submitted = true;
        submit.click();
      }
      if (current()) {
        update();
        const target = findFavorite(course);
        if (target) return showCourse(target, course, ticket);
      }
      if (document.querySelector('#contentBox .nodata')) break;
    }
    if (ticket === navigation) {
      // A no-results search removes the course list. Keep the drawer reachable.
      if (!current() && byId('contentBox')) {
        byId('contentBox').before(bar);
        available.clear();
        more.disabled = true;
        status.textContent = '未找到课程';
        renderFavorites();
      }
      reportJump('未能定位 ' + label + '，请检查本学期是否开课或稍后重试。');
    }
  }

  document.addEventListener('click', event => {
    if (event.isTrusted && event.target.closest('#nav_tab, #btn_search_engine, #btn_cxjxb')) {
      navigation++;
      if (!current()) bar.remove();
      reportJump('');
    }
  }, true);

  function recordFavorite(key, value) {
    if (!key.startsWith(prefix)) return;
    if (value && value.id && key === prefix + value.id) favorites.set(value.id, value);
    else favorites.delete(key.slice(prefix.length));
  }

  async function toggleFavorite(course) {
    const key = prefix + course.id;
    const save = !favorites.has(course.id);
    const value = save ? {...course, time: Date.now()} : undefined;
    try {
      if (save) await storage.set({[key]: value});
      else await storage.remove(key);
      recordFavorite(key, value);
      saveNotice.textContent = '';
      renderFavorites();
      update();
    } catch {
      saveNotice.textContent = '收藏更新失败，请刷新后重试';
    }
  }

  function markCourse(head, credit) {
    const panel = head.parentElement;
    let item = stars.get(head);
    // Enhanced cards can hide the original title or replace it after our first render.
    const details = panel.querySelector('a[aria-label*="查看课程详情"], a[title*="查看课程详情"]');
    const label = head.querySelector('.kcmc');
    const id = head.querySelector('input[name="kcdm"]')?.value ||
      label?.id.replace(/^kcmc_/, '') || head.dataset.xkcdm ||
      head.querySelector('[id^="xf_"]')?.id.slice(3) ||
      panel.querySelector('table[id^="table_"]')?.id.replace(/^table_|_\d+$/g, '');
    const title = details?.getAttribute('aria-label') || details?.title;
    const name = title?.replace(/[，,]?\s*查看课程详情.*$/, '').trim() ||
      details?.textContent.trim() || label?.querySelector('a')?.textContent.trim() ||
      label?.textContent.split(/\d+(?:\.\d+)?\s*学分/)[0].trim().replace(/^\S+\s+/, '') ||
      item?.course.name || id;
    if (!name) return;
    const key = id || 'title:' + name + ':' + credit;
    if (!item || item.course.id !== key) {
      item?.star.remove();
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'zcf-star';
      item = {star, course: {id: key}};
      stars.set(head, item);
      star.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        toggleFavorite(item.course);
      });
    }
    const {star, course} = item;
    course.name = name;
    course.code = head.dataset.xkcdm || id || '—';
    course.credit = Number.isFinite(credit) ? credit : '未知';
    // Keep the button outside the title that card renderers replace or hide.
    if (details || !label || !label.querySelector('a')) {
      panel.classList.add('zcf-card');
      star.classList.add('zcf-pinned');
      if (star.parentElement !== panel) panel.append(star);
    } else {
      panel.classList.remove('zcf-card');
      star.classList.remove('zcf-pinned');
      if (label.nextElementSibling !== star) label.after(star);
    }
    const active = favorites.has(course.id);
    const hint = (active ? '取消收藏 ' : '收藏 ') + course.name;
    if (star.title !== hint) {
      star.setAttribute('aria-pressed', String(active));
      star.title = hint;
      star.setAttribute('aria-label', hint);
    }
    return course;
  }
  renderFavorites();
  storage?.get(null).then(data => {
    for (const [key, value] of Object.entries(data)) recordFavorite(key, value);
    renderFavorites();
    update();
  }).catch(() => { saveNotice.textContent = '收藏读取失败，请刷新后重试'; });
  globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !Object.keys(changes).some(k => k.startsWith(prefix))) return;
    for (const [key, change] of Object.entries(changes)) recordFavorite(key, change.newValue);
    renderFavorites();
    update();
  });
  const more = button('加载全部', () => {
    if (running) stop('已暂停');
    else if (hasWarning()) stop('请先关闭教务网的错误提示');
    else if (query !== queryKey()) stop('搜索条件已变，请重新查询');
    else {
      running = current();
      note = '';
      schedule();
    }
    update();
  });
  more.id = 'zcf-load';
  bar.append(status, picker, drawer);

  function choose(v) {
    if (!multi.checked || v === null) selected.clear();
    if (v !== null && !selected.delete(v)) selected.add(v);
    update();
  }

  const current = () => document.querySelector('#contentBox .tjxk_list');
  const finished = () => byId('isEnd')?.value === 'true' || byId('isHaveResult')?.value === '0';
  let running = null, list = null, timer, watchdog, query, attempt, retry = false;
  let note = '', previous = '';
  function queryKey() {
    const fields = ['current_dl','current_lx','xn','xq'].map(id => byId(id)?.value);
    if (byId('current_dl')?.value === 'xk_9') {
      for (const el of document.querySelectorAll('#zzxkSearchTable .form-control, #zzxkSearchTable input[type=checkbox], #cx_ylcx')) {
        fields.push([el.name, el.value, el.checked]);
      }
    }
    return JSON.stringify(fields);
  }
  const errorText = /服务器当前无法使用|服务器.{0,6}(繁忙|超载|维护|异常|错误)|请求.{0,5}(超时|失败)|网络.{0,5}(异常|错误|超时)|加载失败|访问过于频繁|系统繁忙|Service Unavailable|Gateway Timeout/i;
  function hasWarning() {
    return [...document.querySelectorAll('.modal, .bootbox, .layui-layer, [role=dialog], [role=alert], .jconfirm, .ui-dialog')].some(el => {
      if (!errorText.test(el.textContent) || el.closest('[hidden], [aria-hidden=true]')) return false;
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    });
  }
  function stop(reason) {
    clearTimeout(timer);
    clearTimeout(watchdog);
    watchdog = null;
    running = null;
    note = reason;
  }
  function fail(reason) {
    retry = true;
    stop(reason + '，已暂停');
    update();
  }
  function watchProgress() {
    clearTimeout(watchdog);
    watchdog = null;
    watchdog = setTimeout(() => {
      watchdog = null;
      if (!running || current() !== running || finished()) return update();
      if (Number(byId('jspage')?.value) > Number(byId('globJsPage')?.value)) return;
      fail('翻页超时');
    }, 15000);
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(next, Math.round(seconds * 1000));
  }
  function lastCourse() {
    const rows = list.getElementsByClassName('kc_head');
    return rows[rows.length - 1];
  }
  function next() {
    if (!running || current() !== running || finished()) return update();
    if (hasWarning()) return fail('教务网提示异常');
    if (queryKey() !== query) {
      stop('搜索条件已变，请重新查询');
      return update();
    }
    const page = Number(byId('jspage')?.value);
    const cursor = byId('globJsPage');
    const requested = Number(cursor?.value);
    const link = byId('nextPage');
    if (!link || !Number.isFinite(page + requested) || byId('isEnd')?.value !== 'false' ||
        byId('isHaveResult')?.value !== '1' || page <= 0) {
      stop('请使用页面原有的加载更多');
      return update();
    }
    // The portal advances globJsPage before posting and jspage only after success.
    // Restore only our own failed request, on explicit retry with the same results.
    if (retry && requested === page) {
      if (attempt?.page !== page || attempt.cursor !== cursor ||
          attempt.last !== lastCourse() ||
          attempt.count !== list.getElementsByClassName('kc_head').length) {
        stop('无法确认分页位置，请重新查询');
        return update();
      }
      cursor.value = String(attempt.before);
    }
    retry = false;
    if (page > Number(cursor.value)) {
      attempt = {page, cursor, before: Number(cursor.value),
        last: lastCourse(),
        count: list.getElementsByClassName('kc_head').length};
      link.addEventListener('click', e => e.preventDefault(), {once:true});
      link.click();
      if (current() !== running || finished()) return update();
      if (hasWarning()) return fail('教务网提示异常');
      if (Number(byId('jspage')?.value) === page && Number(cursor.value) === attempt.before) {
        return fail('分页未响应');
      }
      watchProgress();
    } else if (!watchdog) {
      watchProgress();
    }
    update();
    if (running) schedule();
  }

  const credits = new WeakMap();
  function update() {
    const now = current();
    if (now !== list) {
      stop('');
      list = now;
      query = queryKey();
      attempt = null;
      retry = false;
    }
    if (!list) {
      if (bar.closest('.tjxk_list')) bar.remove();
      return;
    }
    if (bar.parentNode !== list) {
      const title = list.querySelector(':scope > .tjxk_title');
      if (title) title.after(bar);
      else list.prepend(bar);
    }
    if (finished()) {
      retry = false;
      stop('已全部加载');
    }
    if (attempt && Number(byId('jspage')?.value) > attempt.page) {
      attempt = null;
      retry = false;
      clearTimeout(watchdog);
      watchdog = null;
      if (!running && note) note = '已暂停';
    }
    if (running && hasWarning()) return fail('教务网提示异常');
    more.disabled = finished();
    const action = running ? '暂停加载' : finished() ? '已加载完' : retry ? '重试本页' : note ? '继续加载' : '加载全部';
    if (more.textContent !== action) more.textContent = action;

    const extras = new Set([...selected].filter(v => !common.includes(v)));
    let matches = 0, unknown = 0;
    const heads = list.querySelectorAll('.panel > .kc_head');
    available.clear();
    for (const head of heads) {
      let value = credits.get(head);
      if (value === undefined) {
        const raw = head.querySelector('[id^="xf_"]')?.textContent.trim() ||
          head.textContent.match(/(\d+(?:\.\d+)?)\s*学分/)?.[1];
        value = raw ? Number(raw) : NaN;
        if (Number.isFinite(value)) credits.set(head, value);
      }
      const course = markCourse(head, value);
      if (course) available.set(course.id, course);
      const valid = Number.isFinite(value);
      if (!valid) unknown++;
      else if (!common.includes(value)) extras.add(value);
      const hide = valid && selected.size > 0 && !selected.has(value);
      head.parentElement.classList.toggle('zcf-hidden', hide);
      if (valid && !hide) matches++;
    }
    refreshPicker();
    buttons.forEach((b,i) => b.setAttribute('aria-pressed',
      String(i ? selected.has(common[i-1]) : !selected.size)));
    const values = [...extras].sort((a,b) => a-b);
    const active = values.filter(v => selected.has(v));
    const key = JSON.stringify([values, active]);
    if (key !== previous) {
      previous = key;
      other.replaceChildren(new Option(active.length ? active.join('、') : '其他',''));
      for (const v of values) other.add(new Option((selected.has(v) ? '✓ ' : '') + v, String(v)));
      other.disabled = !values.length;
    }
    other.value = '';
    status.classList.toggle('zcf-error', retry && !running);
    const message = '已加载 ' + heads.length + ' 门 · 匹配 ' + matches + ' 门'
      + (unknown ? ' · 另保留 ' + unknown + ' 门学分未知' : '')
      + (running ? ' · 加载中…' : note && !finished() ? ' · ' + note : '');
    if (status.textContent !== message) status.textContent = message;
  }
  let pending = false;
  new MutationObserver(records => {
    if (pending || records.every(r => bar.contains(r.target))) return;
    if (running && records.some(r => !bar.contains(r.target)) && hasWarning()) {
      fail('教务网提示异常');
      return;
    }
    if (!records.some(r => r.target.closest?.('#contentBox') ||
      [...r.addedNodes].some(n => n.id === 'contentBox' || n.querySelector?.('#contentBox')))) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      update();
    });
  }).observe(document.body, {childList: true, subtree: true});
  update();
})();
