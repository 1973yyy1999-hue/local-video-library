// Both pagers use the same filtered result set. Choosing a page from the
// player saves playback and returns to the grid; it never starts another file.
function pageNumbers(current, total) {
  const pages = new Set([1, total]);
  const start = Math.max(1, Math.min(current - 2, total - 4));
  for (let i = start; i <= Math.min(start + 4, total); i++) pages.add(i);
  return [...pages].sort((a, b) => a - b);
}

export function createPagination(nav, jump, inPlayer = false) {
  let signature;
  const summary = document.createElement('span');
  summary.className = 'page-summary';
  const controls = document.createElement('div');
  controls.className = 'page-controls';
  const form = document.createElement('form');
  const input = document.createElement('input');
  input.type = 'number';
  input.required = true;
  input.min = '1';
  input.step = '1';
  input.setAttribute('aria-label', '跳转页码');
  const submit = document.createElement('button');
  submit.textContent = '跳转';
  submit.type = 'submit';
  form.append(input, submit);
  form.onsubmit = event => { event.preventDefault(); jump(input.valueAsNumber); };
  nav.append(summary, controls, form);

  function button(label, target, disabled, key) {
    const el = document.createElement('button');
    el.textContent = label;
    if (key && !inPlayer) el.id = key;
    el.disabled = disabled;
    el.onclick = () => jump(target);
    controls.append(el);
    return el;
  }

  return ({ page, pages, start, total, visible }) => {
    nav.hidden = pages < 2;
    if (nav.hidden) { signature = ''; return; }
    const next = [page, pages, start, total].join('/');
    if (signature === next) return;
    signature = next;
    summary.textContent = inPlayer ? '返回视频列表 · 共 ' + pages + ' 页'
      : (start + 1) + '–' + (start + visible.length) + ' / ' + total + ' 部';
    input.max = String(pages);
    input.placeholder = String(page);
    input.value = '';
    controls.replaceChildren();
    button('上一页', page - 1, page === 1, 'prev-page');
    let previous;
    for (const number of pageNumbers(page, pages)) {
      if (number - previous > 1) controls.append('…');
      const el = button(String(number), number, false);
      const hint = number === 1 ? '首页' : number === pages ? '最后一页' : '';
      el.title = hint || '第 ' + number + ' 页';
      el.setAttribute('aria-label', (hint ? hint + '，' : '') + '第 ' + number + ' 页');
      el.dataset.page = String(number);
      if (number === pages) el.classList.add('last-page');
      if (number === page) el.setAttribute('aria-current', 'page');
      previous = number;
    }
    button('下一页', page + 1, page === pages, 'next-page');
  };
}
