import { cleanStem, downloadBlob } from './save';
import { actions, compatible, parseRecipe, type ActionId, type Kind, type Recipe, type Step } from './workflow';

const libraryPrefix = 'tools:workflow:v1:';
const kindLabel = (k: Kind) => k === 'pdf' ? 'PDF' : 'Image';
const newStep = (action: ActionId): Step => {
  const field = actions[action].field;
  return field ? { action, value: field.initial } : { action };
};
const query = <T extends HTMLElement>(root: ParentNode, key: string) => root.querySelector<T>(`[data-${key}]`)!;

export function setupBuilder(): { recipe(): Recipe; setBusy(b: boolean): void } {
  const root = document.querySelector<HTMLFieldSetElement>('[data-workflow-builder]')!;
  const el = <T extends HTMLElement>(key: string) => query<T>(root, key);
  const name = el<HTMLInputElement>('name');
  const kind = el<HTMLSelectElement>('kind');
  const list = el<HTMLOListElement>('steps');
  const template = el<HTMLTemplateElement>('row');
  const next = el<HTMLSelectElement>('next');
  const library = el<HTMLSelectElement>('saved');
  const importer = el<HTMLInputElement>('json');
  const message = (text: string) => { el('notice').textContent = text; };
  const report = (error: unknown) => message(error instanceof Error ? error.message : 'The recipe could not be opened.');

  let steps: Step[] = [];
  let busy = false;
  let reading = false;
  const lock = () => { root.disabled = busy || reading; };
  const recipe = (): Recipe => {
    if (reading) throw new Error('Wait for the recipe import to finish.');
    return parseRecipe({ version: 1, name: name.value, input: kind.value, steps });
  };
  const fillActions = (select: HTMLSelectElement, ids: ActionId[]) => {
    select.replaceChildren(...ids.map(id => new Option(actions[id].label, id)));
  };

  function render(focusStep?: number) {
    list.replaceChildren();
    kind.disabled = steps.length > 0;
    el('kind-hint').hidden = !steps.length;
    el('empty').hidden = !!steps.length;
    el('count').textContent = String(steps.length);
    let input = kind.value as Kind;
    steps.forEach((step, i) => {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const part = <T extends HTMLElement>(key: string) => query<T>(row, key);
      const spec = actions[step.action];
      const before = input;
      const after = steps[i + 1] ? actions[steps[i + 1].action].input : undefined;
      input = spec.output;
      part('number').textContent = `Step ${i + 1}`;
      part('route').textContent = `${kindLabel(before)} → ${kindLabel(input)}`;

      const edit = part<HTMLSelectElement>('edit');
      edit.setAttribute('aria-label', `Action for step ${i + 1}`);
      fillActions(edit, compatible(before).filter(id => !after || actions[id].output === after));
      edit.value = step.action;
      edit.onchange = () => {
        steps[i] = newStep(edit.value as ActionId);
        render(i);
        message(`Updated step ${i + 1}.`);
      };
      if (spec.field) {
        const { label, options, min, max, initial } = spec.field;
        const field = part('setting');
        field.hidden = false;
        part('label').textContent = label;
        const control = options ? document.createElement('select') : document.createElement('input');
        if (control instanceof HTMLSelectElement) {
          options?.forEach(value => control.add(new Option(value, value)));
        } else if (typeof initial === 'number') {
          control.type = 'number';
          control.step = '1';
          if (min !== undefined) control.min = String(min);
          if (max !== undefined) control.max = String(max);
        } else control.type = 'text';
        control.value = String(step.value ?? initial);
        control.oninput = () => {
          step.value = control instanceof HTMLInputElement && control.type === 'number' ? control.valueAsNumber : control.value;
          message('');
        };
        field.append(control);
      }

      const reorder = (direction: -1 | 1, key: string) => {
        const target = i + direction;
        const button = part<HTMLButtonElement>(key);
        const candidate = [...steps];
        const exists = target >= 0 && target < steps.length;
        if (exists) [candidate[i], candidate[target]] = [candidate[target], candidate[i]];
        let k = kind.value as Kind;
        button.disabled = !exists || !candidate.every(s => {
          const a = actions[s.action];
          if (a.input !== k) return false;
          k = a.output;
          return true;
        });
        button.setAttribute('aria-label', `Move step ${i + 1} ${key}`);
        button.onclick = () => {
          steps = candidate;
          render(target);
          message(`Moved ${spec.label} to step ${target + 1}.`);
        };
      };
      reorder(-1, 'up');
      reorder(1, 'down');
      const remove = part<HTMLButtonElement>('remove');
      remove.disabled = !!after && before !== after;
      part('dependency').hidden = !remove.disabled;
      remove.setAttribute('aria-label', `Remove step ${i + 1}`);
      if (remove.disabled) remove.title = 'Later steps need this output type. Remove them first.';
      remove.onclick = () => {
        steps.splice(i, 1);
        render(Math.min(i, steps.length - 1));
        message(`Removed ${spec.label}.`);
      };
      list.append(row);
    });
    const previous = next.value;
    fillActions(next, compatible(input));
    if ([...next.options].some(option => option.value === previous)) next.value = previous;
    const maxed = steps.length >= 100;
    el('next-label').textContent = maxed ? 'Step limit reached (100)' : `Next action for ${kindLabel(input)}`;
    next.disabled = el<HTMLButtonElement>('add').disabled = maxed || !next.options.length;
    if (focusStep !== undefined) (list.children[focusStep]?.querySelector<HTMLElement>('[data-edit]') ?? next).focus();
  }

  kind.onchange = () => { render(); message(''); };
  el('add').onclick = () => {
    steps.push(newStep(next.value as ActionId));
    render(steps.length - 1);
    message(`Added step ${steps.length}.`);
  };
  const open = (r: Recipe) => {
    name.value = r.name;
    kind.value = r.input;
    steps = r.steps;
    render();
  };
  const syncLibrary = (preferred = library.value) => {
    const names: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(libraryPrefix)) names.push(key.slice(libraryPrefix.length));
    }
    library.replaceChildren(...names.sort((a, b) => a.localeCompare(b)).map(n => new Option(n, n)));
    if (!names.length) library.add(new Option('No saved recipes', ''));
    if (names.includes(preferred)) library.value = preferred;
    library.disabled = el<HTMLButtonElement>('load').disabled = el<HTMLButtonElement>('delete').disabled = !names.length;
  };
  const attempt = (fn: () => void) => {
    try { fn(); } catch (e) { report(e); }
  };
  el('save').onclick = () => attempt(() => {
    const r = recipe();
    localStorage.setItem(libraryPrefix + r.name, JSON.stringify(r));
    syncLibrary(r.name);
    message(`Saved “${r.name}” in this browser.`);
  });
  el('load').onclick = () => attempt(() => {
    const text = localStorage.getItem(libraryPrefix + library.value);
    if (text === null) { syncLibrary(); throw new Error('This recipe is no longer saved.'); }
    const r = parseRecipe(JSON.parse(text));
    open(r);
    message(`Loaded “${r.name}”.`);
  });
  el('delete').onclick = () => attempt(() => {
    const selected = library.value;
    localStorage.removeItem(libraryPrefix + selected);
    syncLibrary();
    message(`Deleted “${selected}” from this browser. The current draft is unchanged.`);
  });
  el('export').onclick = () => attempt(() => {
    const r = recipe();
    downloadBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), `${cleanStem(r.name, 'recipe')}.json`);
    message(`Exported “${r.name}”.`);
  });
  el('import').onclick = () => importer.click();
  importer.onchange = async () => {
    const file = importer.files?.[0];
    importer.value = '';
    if (!file) return;
    reading = true;
    lock();
    try {
      if (file.size > 1024 * 1024) throw new Error('Choose a recipe JSON file smaller than 1 MiB.');
      const r = parseRecipe(JSON.parse(await file.text()));
      open(r);
      message(`Imported “${r.name}”. Choose Save recipe to keep it in this browser.`);
    } catch (e) {
      if (e instanceof SyntaxError) message('This file is not valid JSON. Choose a workflow exported from the builder.');
      else report(e);
    } finally { reading = false; lock(); }
  };
  render();
  attempt(() => syncLibrary());
  window.addEventListener('storage', e => {
    if (e.key === null || e.key.startsWith(libraryPrefix)) attempt(() => syncLibrary());
  });
  return {
    recipe,
    setBusy(b) { busy = b; lock(); },
  };
}
