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
  const more = button('加载全部', () => {
    if (running) stop('已暂停');
    else {
      running = current();
      note = '';
      lastProgress = Date.now();
      schedule();
    }
    update();
  });
  bar.append(status);

  function choose(v) {
    if (!multi.checked || v === null) selected.clear();
    if (v !== null && !selected.delete(v)) selected.add(v);
    update();
  }

  const current = () => document.querySelector('#contentBox .tjxk_list');
  const finished = () => byId('isEnd')?.value === 'true' || byId('isHaveResult')?.value === '0';
  let running = null, list = null, timer, lastProgress, note = '', previous = '';
  function stop(reason) {
    clearTimeout(timer);
    running = null;
    note = reason;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(next, Math.round(seconds * 1000));
  }
  function next() {
    if (!running || current() !== running || finished()) return update();
    const page = Number(byId('jspage')?.value);
    const requested = Number(byId('globJsPage')?.value);
    const link = byId('nextPage');
    if (!link || !Number.isFinite(page + requested) || byId('isEnd')?.value !== 'false') {
      stop('请使用页面原有的加载更多');
    } else if (page > requested && byId('isHaveResult')?.value === '1') {
      // Let the portal assemble the current search parameters and manage its own cursor.
      link.addEventListener('click', e => e.preventDefault(), {once:true});
      link.click();
      lastProgress = Date.now();
      if (Number(byId('jspage')?.value) === page &&
          Number(byId('globJsPage')?.value) === requested && !finished()) {
        stop('分页未响应，请重新查询');
      }
    } else if (Date.now() - lastProgress > 15000) {
      stop('加载超时，请重新查询');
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
    }
    if (!list) {
      bar.remove();
      return;
    }
    if (bar.parentNode !== list) {
      const title = list.querySelector(':scope > .tjxk_title');
      if (title) title.after(bar);
      else list.prepend(bar);
    }
    if (finished()) stop('已全部加载');
    more.disabled = finished();
    const action = running ? '暂停加载' : finished() ? '已加载完' : '加载全部';
    if (more.textContent !== action) more.textContent = action;

    const extras = new Set([...selected].filter(v => !common.includes(v)));
    let matches = 0, unknown = 0;
    const heads = list.querySelectorAll('.panel > .kc_head');
    for (const head of heads) {
      let value = credits.get(head);
      if (value === undefined) {
        const raw = head.querySelector('.kcmc i[id^="xf_"]')?.textContent.trim();
        value = raw ? Number(raw) : NaN;
        if (Number.isFinite(value)) credits.set(head, value);
      }
      const valid = Number.isFinite(value);
      if (!valid) unknown++;
      else if (!common.includes(value)) extras.add(value);
      const hide = valid && selected.size > 0 && !selected.has(value);
      head.parentElement.classList.toggle('zcf-hidden', hide);
      if (valid && !hide) matches++;
    }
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
    const message = '已加载 ' + heads.length + ' 门 · 匹配 ' + matches + ' 门'
      + (unknown ? ' · 另保留 ' + unknown + ' 门学分未知' : '')
      + (running ? ' · 加载中…' : note && !finished() ? ' · ' + note : '');
    if (status.textContent !== message) status.textContent = message;
  }
  let pending = false;
  new MutationObserver(records => {
    if (pending || records.every(r => bar.contains(r.target))) return;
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
