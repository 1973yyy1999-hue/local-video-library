// The card dialog and the inline player form share validation and save feedback.
export function bindTagForm({ api, safe, toast, form, input, save, cancel, getItem, onSaved }) {
  function setBusy(busy) {
    save.disabled = input.readOnly = busy;
    if (cancel) cancel.disabled = busy;
    if (busy) form.setAttribute('aria-busy', 'true');
    else form.removeAttribute('aria-busy');
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const item = getItem();
    if (!item || save.disabled) return;
    const tags = [...new Set(input.value.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))];
    if (tags.length > 30 || tags.some(tag => tag.length > 50)) {
      input.focus();
      toast('最多保存 30 个标签，每个标签最多 50 个字符。', 'error');
      return;
    }
    safe(async () => {
      setBusy(true);
      try {
        await api.update(item.id, { tags });
        if (getItem()?.id !== item.id) return;
        input.value = tags.join(', ');
        onSaved?.();
        toast('标签已保存', 'success');
      } finally {
        setBusy(false);
      }
    });
  });
}

export function createTagEditor({ api, $, safe, toast }) {
  const dialog = $('#tag-dialog');
  const input = $('#tag-value');
  const save = $('#save-tags');
  const cancel = $('#cancel-tags');
  let current = null;

  bindTagForm({
    api, safe, toast, input, save, cancel, form: $('#tag-editor'),
    getItem: () => current,
    onSaved: () => dialog.close()
  });

  cancel.onclick = event => {
    event.preventDefault();
    if (!save.disabled) dialog.close();
  };
  dialog.addEventListener('cancel', event => {
    if (save.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) current = null; });

  function open(item) {
    if (!item || dialog.open) return;
    current = item;
    $('#tag-title').textContent = `编辑标签 · ${item.name}`;
    input.value = (item.tags || []).join(', ');
    dialog.showModal();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  return { open };
}
