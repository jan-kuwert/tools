/** Runtime only: archive passwords are never workflow parameters or persisted. */
export function archivePassword(message: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const dialog = document.createElement('dialog');
    const form = document.createElement('form');
    const label = document.createElement('label');
    const input = document.createElement('input');
    const cancel = document.createElement('button');
    const submit = document.createElement('button');
    form.method = 'dialog';
    label.className = 'field';
    label.textContent = message;
    input.type = 'password';
    input.required = true;
    input.autocomplete = 'off';
    label.append(input);
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.className = 'btn';
    cancel.onclick = () => dialog.close();
    submit.textContent = 'Continue';
    submit.value = 'continue';
    submit.className = 'btn btn-primary';
    form.append(label, cancel, submit);
    dialog.append(form);
    document.body.append(dialog);
    const abort = () => dialog.close();
    signal.addEventListener('abort', abort, { once: true });
    dialog.onclose = () => {
      signal.removeEventListener('abort', abort);
      const password = input.value;
      input.value = '';
      dialog.remove();
      if (dialog.returnValue === 'continue' && password && !signal.aborted) resolve(password);
      else reject(new Error('Password entry cancelled.'));
    };
    dialog.showModal();
    input.focus();
  });
}
