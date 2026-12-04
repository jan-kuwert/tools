import { cleanStem, downloadBlob } from './save';
import { fileAccept } from './workflow/formats';
import { actions, compatible, inputGroups, outputType, parseRecipe, typeLabel, type ActionId, type Recipe, type Step } from './workflow';

const libraryPrefix = 'tools:workflow:v1:';
const choices = new Map<string, ActionId[]>();
function choicesFor(type: string) {
  if (!choices.has(type)) choices.set(type, compatible(type));
  return choices.get(type)!;
}
/** Check the entire remaining chain: a format can pass unchanged through several actions. */
function fits(type: string, steps: Step[], start = 0): boolean {
  for (let i = start; i < steps.length; i++) {
    if (!choicesFor(type).includes(steps[i].action)) return false;
    type = outputType(type, steps[i]);
  }
  return true;
}
const formatsFor = (group: typeof inputGroups[number]) => [
  { value: group.value, label: group.formats.length ? 'Any supported format' : typeLabel(group.value) },
  ...group.formats,
];
const newStep = (action: ActionId): Step => {
  const field = actions[action].field;
  return field ? { action, value: field.initial } : { action };
};
const query = <T extends HTMLElement>(root: ParentNode, key: string) => root.querySelector<T>(`[data-${key}]`)!;

export function setupBuilder(): { recipe(): Recipe; setBusy(b: boolean): void } {
  const root = document.querySelector<HTMLFieldSetElement>('[data-workflow-builder]')!;
  const el = <T extends HTMLElement>(key: string) => query<T>(root, key);
  const name = el<HTMLInputElement>('name');
  const category = el<HTMLSelectElement>('category');
  const kind = el<HTMLSelectElement>('kind');
  const list = el<HTMLOListElement>('steps');
  const template = el<HTMLTemplateElement>('row');
  const next = el<HTMLSelectElement>('next');
  const search = el<HTMLInputElement>('search');
  const modules = new Map(Array.from(root.querySelectorAll<HTMLTemplateElement>('template[data-module]'), t => [t.dataset.module!, t]));
  const library = el<HTMLSelectElement>('saved');
  const importer = el<HTMLInputElement>('json');
  const message = (text: string) => { el('notice').textContent = text; };
  const report = (error: unknown) => message(error instanceof Error ? error.message : 'The workflow could not be opened.');

  let steps: Step[] = [];
  let expanded: Step | undefined;
  let group = inputGroups[0];
  let startingType = group.value;
  let finalType = startingType;
  let busy = false;
  let reading = false;
  const lock = () => { root.disabled = busy || reading; };
  const recipe = (): Recipe => {
    if (reading) throw new Error('Wait for the workflow import to finish.');
    return parseRecipe({ version: 1, name: name.value.trim() || 'Untitled workflow', input: startingType, steps });
  };
  const fillActions = (select: HTMLSelectElement, ids: ActionId[]) => {
    const groups = new Map<string, HTMLOptGroupElement>();
    for (const id of ids) {
      const { module, label, batch } = actions[id];
      if (!groups.has(module)) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = modules.get(module)!.dataset.title!;
        groups.set(module, optgroup);
      }
      groups.get(module)!.append(new Option(batch ? `${label} · whole batch` : label, id));
    }
    select.replaceChildren(...groups.values());
  };
  function updateNext() {
    const previous = next.value;
    const words = search.value.toLowerCase().trim().split(/\s+/);
    fillActions(next, choicesFor(finalType).filter(id => {
      const a = actions[id];
      const text = `${a.label} ${modules.get(a.module)!.dataset.title} ${a.batch ? 'whole batch' : 'each file'} ${a.cloud ? 'cloud' : 'local'}`.toLowerCase();
      return words.every(word => text.includes(word));
    }));
    const noMatches = !next.options.length;
    if (noMatches) next.add(new Option('No matching actions', ''));
    else if ([...next.options].some(option => option.value === previous)) next.value = previous;
    const maxed = steps.length >= 100;
    el('next-label').textContent = maxed ? 'Step limit reached (100)' : `Next action for ${typeLabel(finalType)}`;
    next.disabled = el<HTMLButtonElement>('add').disabled = maxed || noMatches;
  }

  function render(focusStep?: number, focusSetting = false) {
    if (focusStep !== undefined) expanded = steps[focusStep];
    list.replaceChildren();
    const picker = document.querySelector<HTMLInputElement>('[data-input]');
    if (picker) picker.accept = fileAccept(startingType);
    category.replaceChildren(...inputGroups.map(g => {
      const option = new Option(g.label, g.value);
      option.disabled = !formatsFor(g).some(f => fits(f.value, steps));
      return option;
    }));
    category.value = group.value;
    kind.replaceChildren(...formatsFor(group).map(f => {
      const option = new Option(f.label, f.value);
      option.disabled = !fits(f.value, steps);
      return option;
    }));
    kind.value = startingType;
    kind.disabled = kind.options.length === 1;
    el('kind-hint').hidden = !steps.length;
    el('empty').hidden = !!steps.length;
    el('count').textContent = String(steps.length);
    let input = startingType;
    steps.forEach((step, i) => {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const part = <T extends HTMLElement>(key: string) => query<T>(row, key);
      const spec = actions[step.action];
      const before = input;
      const preservesSuffix = (candidate: Step) => fits(outputType(before, candidate), steps, i + 1);
      input = outputType(before, step);
      const module = modules.get(spec.module)!;
      part('module-icon').append(module.content.cloneNode(true));
      row.style.setProperty('--module-color', `var(--c-${spec.module})`);
      part('number').textContent = `Step ${i + 1} · ${module.dataset.title}`;
      const summary = part<HTMLButtonElement>('toggle');
      const body = part('body');
      body.id = `workflow-step-${i + 1}`;
      summary.setAttribute('aria-controls', body.id);
      function updateTitle() {
        part('action-title').textContent = step.value === undefined ? spec.label : `${spec.label} · ${step.value}`;
      }
      updateTitle();
      summary.setAttribute('aria-expanded', String(expanded === step));
      body.hidden = expanded !== step;
      summary.onclick = () => {
        expanded = body.hidden ? step : undefined;
        for (const [j, sibling] of Array.from(list.children).entries()) {
          query(sibling, 'body').hidden = expanded !== steps[j];
          query(sibling, 'toggle').setAttribute('aria-expanded', String(expanded === steps[j]));
        }
      };
      part('route').textContent = `${typeLabel(before)} → ${typeLabel(input)}`;
      part('scope').textContent = spec.batch ? 'Runs once on the whole batch.' : 'Runs separately on each file.';
      const tip = spec.cloud ? 'Cloud: sends files to a server for this step.' : 'Local: runs on your device.';
      part('mode-tip').textContent = tip;
      part('mode').setAttribute('aria-label', tip);
      part('mode').classList.toggle('is-cloud', !!spec.cloud);
      const badge = part('mode');
      badge.onkeydown = e => {
        if (e.key === 'Escape') { e.preventDefault(); badge.toggleAttribute('data-dismissed', true); }
      };
      badge.onpointerenter = badge.onfocus = () => badge.removeAttribute('data-dismissed');
      part('cloud').hidden = !spec.cloud;
      part('device').hidden = !!spec.cloud;

      const edit = part<HTMLSelectElement>('edit');
      edit.setAttribute('aria-label', `Action for step ${i + 1}`);
      const replacements = new Map<ActionId, Step>();
      for (const id of choicesFor(before)) {
        const first = id === step.action ? step : newStep(id);
        const candidates = [first, ...(actions[id].field?.options ?? []).map(value => ({ action: id, value }))];
        const valid = candidates.find(preservesSuffix);
        if (valid) replacements.set(id, valid);
      }
      fillActions(edit, [...replacements.keys()]);
      edit.value = step.action;
      edit.onchange = () => {
        const replacement = replacements.get(edit.value);
        if (!replacement) { edit.value = step.action; return; }
        steps[i] = replacement;
        render(i);
        message(`Updated step ${i + 1}.`);
      };
      if (spec.field) {
        const { label, options, min, max, initial, hint } = spec.field;
        const field = part('setting');
        field.hidden = false;
        part('label').textContent = label;
        const control = options ? document.createElement('select') : document.createElement('input');
        if (control instanceof HTMLSelectElement) {
          const sections = new Map<string, HTMLOptGroupElement>();
          options?.forEach(value => {
            const option = new Option(value, value);
            option.disabled = !preservesSuffix({ ...step, value });
            if (step.action !== 'checkType') { control.add(option); return; }
            const family = inputGroups.find(g => g.formats.some(f => f.label === value));
            const label = family?.label ?? 'Categories';
            if (!sections.has(label)) {
              const section = document.createElement('optgroup');
              section.label = label; sections.set(label, section); control.append(section);
            }
            sections.get(label)!.append(option);
          });
        } else if (typeof initial === 'number') {
          control.type = 'number';
          control.step = '1';
          if (min !== undefined) control.min = String(min);
          if (max !== undefined) control.max = String(max);
        } else { control.type = 'text'; control.maxLength = 4096; }
        control.required = true;
        const restricted = control instanceof HTMLSelectElement && [...control.options].some(o => o.disabled);
        if (hint || restricted) {
          const desc = part('field-hint');
          desc.hidden = false;
          desc.id = `workflow-setting-hint-${i}`;
          desc.textContent = [hint, restricted ? 'Some formats are unavailable because later steps need this output.' : ''].filter(Boolean).join(' ');
          control.setAttribute('aria-describedby', desc.id);
        }
        control.value = String(step.value ?? initial);
        const update = () => {
          const value = control instanceof HTMLInputElement && control.type === 'number' ? control.valueAsNumber : control.value;
          if (!preservesSuffix({ ...step, value })) {
            control.value = String(step.value ?? initial);
            message('Later steps need the current output format.');
            return;
          }
          const changedType = outputType(before, { ...step, value }) !== outputType(before, step);
          step.value = value;
          updateTitle();
          if (changedType || control instanceof HTMLSelectElement) render(i, true);
          message(changedType ? `Step ${i + 1} now outputs ${typeLabel(outputType(before, step))}.` : '');
        };
        if (control instanceof HTMLSelectElement) control.onchange = update;
        else control.oninput = update;
        field.append(control);
      }

      const reorder = (direction: -1 | 1, key: string) => {
        const target = i + direction;
        const button = part<HTMLButtonElement>(key);
        const candidate = [...steps];
        const exists = target >= 0 && target < steps.length;
        if (exists) [candidate[i], candidate[target]] = [candidate[target], candidate[i]];
        button.disabled = !exists || !fits(startingType, candidate);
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
      remove.disabled = !fits(before, steps, i + 1);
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
    finalType = input;
    updateNext();
    if (focusStep !== undefined) (list.children[focusStep]?.querySelector<HTMLElement>(
      focusSetting ? '[data-setting] :is(input, select)' : '[data-edit]',
    ) ?? next).focus();
  }

  search.oninput = () => {
    updateNext();
    const n = next.value ? next.options.length : 0;
    message(search.value.trim() ? `${n} matching ${n === 1 ? 'action' : 'actions'}.` : '');
  };
  category.onchange = () => {
    const selected = inputGroups.find(g => g.value === category.value);
    const format = selected && formatsFor(selected).find(f => fits(f.value, steps));
    if (selected && format) { group = selected; startingType = format.value; search.value = ''; }
    render(); message('');
  };
  kind.onchange = () => {
    if (formatsFor(group).some(f => f.value === kind.value) && fits(kind.value, steps)) {
      startingType = kind.value;
      search.value = '';
    }
    render(); message('');
  };
  el('add').onclick = () => {
    if (steps.length >= 100 || !choicesFor(finalType).includes(next.value)) return;
    steps.push(newStep(next.value));
    search.value = '';
    render(steps.length - 1);
    message(`Added step ${steps.length}.`);
  };
  const open = (r: Recipe) => {
    name.value = r.name;
    group = inputGroups.find(g => g.value === r.input) ?? inputGroups.find(g => g.formats.some(f => f.value === r.input))!;
    startingType = r.input;
    search.value = '';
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
    if (!names.length) library.add(new Option('No saved workflows', ''));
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
    if (text === null) { syncLibrary(); throw new Error('This workflow is no longer saved.'); }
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
    downloadBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), `${cleanStem(r.name, 'workflow')}.json`);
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
      if (file.size > 1024 * 1024) throw new Error('Choose a workflow JSON file no larger than 1 MiB.');
      const r = parseRecipe(JSON.parse(await file.text()));
      open(r);
      message(`Imported “${r.name}”. Choose Save workflow to keep it in this browser.`);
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
