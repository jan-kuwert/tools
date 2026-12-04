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
const title = (step: Step) => {
  const { label } = actions[step.action];
  return step.value === undefined ? label : `${label} · ${step.value}`;
};
const query = <T extends HTMLElement>(root: ParentNode, key: string) => root.querySelector<T>(`[data-${key}]`)!;

export type Panel = 'step' | 'files';
type Focus = 'row' | 'edit' | 'setting';

export function setupBuilder(): { recipe(): Recipe; setBusy(b: boolean): void; showPanel(name: Panel): void } {
  const root = document.querySelector<HTMLElement>('[data-workflow-builder]')!;
  const el = <T extends HTMLElement>(key: string) => query<T>(root, key);
  const name = el<HTMLInputElement>('name');
  const category = el<HTMLSelectElement>('category');
  const kind = el<HTMLSelectElement>('kind');
  const list = el<HTMLOListElement>('steps');
  const template = el<HTMLTemplateElement>('row');
  const next = el<HTMLSelectElement>('next');
  const search = el<HTMLInputElement>('search');
  const edit = el<HTMLSelectElement>('edit');
  const setting = el('setting');
  const modules = new Map(Array.from(root.querySelectorAll<HTMLTemplateElement>('template[data-module]'), t => [t.dataset.module!, t]));
  const icon = (n: string) => root.querySelector<HTMLTemplateElement>(`template[data-icon="${n}"]`)!.content.cloneNode(true);
  const savedList = el<HTMLUListElement>('saved');
  const menu = root.querySelector<HTMLElement>('#wf-library')!;
  const menuButton = el<HTMLButtonElement>('library-btn');
  const importer = el<HTMLInputElement>('json');
  const inspector = el('inspector');
  const toggleInspector = el<HTMLButtonElement>('toggle-inspector');
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tab]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-panel]'));
  const compact = matchMedia('(max-width: 760px)');
  const message = (text: string) => { el('notice').textContent = text; };
  const report = (error: unknown) => message(error instanceof Error ? error.message : 'The workflow could not be opened.');

  let steps: Step[] = [];
  let selected: Step | undefined;
  let group = inputGroups[0];
  let startingType = group.value;
  let finalType = startingType;
  let busy = false;
  let reading = false;
  const lock = () => {
    for (const f of root.querySelectorAll<HTMLFieldSetElement | HTMLButtonElement>('[data-lock]')) f.disabled = busy || reading;
  };
  const recipe = (): Recipe => {
    if (reading) throw new Error('Wait for the workflow import to finish.');
    return parseRecipe({ version: 1, name: name.value.trim() || 'Untitled workflow', input: startingType, steps });
  };

  /** On wide screens the sidebar is always shown; on narrow ones it is a drawer. */
  function setInspector(open: boolean) {
    inspector.hidden = compact.matches && !open;
    toggleInspector.setAttribute('aria-expanded', String(!inspector.hidden));
  }
  function showPanel(panel: Panel, reveal = true) {
    for (const tab of tabs) {
      const on = tab.dataset.tab === panel;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    for (const p of panels) p.hidden = p.dataset.panel !== panel;
    if (reveal) setInspector(true);
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => showPanel(tab.dataset.tab as Panel);
    tab.onkeydown = e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const other = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      showPanel(other.dataset.tab as Panel);
      other.focus();
    };
  });
  toggleInspector.onclick = () => setInspector(!!inspector.hidden);
  el('close-inspector').onclick = () => { setInspector(false); toggleInspector.focus(); };
  compact.addEventListener('change', () => setInspector(false));
  inspector.addEventListener('keydown', e => {
    if (e.key === 'Escape' && compact.matches) { setInspector(false); toggleInspector.focus(); }
  });
  setInspector(false);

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

  function render(focus?: Focus) {
    if (selected && !steps.includes(selected)) selected = undefined;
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

    list.replaceChildren();
    const inputs: string[] = [];
    let input = startingType;
    steps.forEach((step, i) => {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const part = <T extends HTMLElement>(key: string) => query<T>(row, key);
      const spec = actions[step.action];
      const before = input;
      inputs.push(before);
      input = outputType(before, step);
      const module = modules.get(spec.module)!;
      row.style.setProperty('--module-color', `var(--c-${spec.module})`);
      row.toggleAttribute('data-selected', step === selected);
      part('module-icon').append(module.content.cloneNode(true));
      part('number').textContent = `${i + 1}.`;
      part('action-title').textContent = title(step);
      part('module-name').textContent = module.dataset.title!;
      part('route').textContent = `${typeLabel(before)} → ${typeLabel(input)}`;
      part('scope-short').textContent = spec.batch ? 'Whole batch' : 'Each file';
      const pick = part<HTMLButtonElement>('select');
      pick.setAttribute('aria-pressed', String(step === selected));
      pick.onclick = () => {
        selected = step;
        render();
        showPanel('step', compact.matches);
        if (compact.matches) edit.focus();
      };

      const tip = spec.cloud ? 'Cloud: sends files to a server for this step.' : 'Local: runs on your device.';
      const badge = part('mode');
      part('mode-tip').textContent = tip;
      badge.setAttribute('aria-label', tip);
      badge.classList.toggle('is-cloud', !!spec.cloud);
      badge.onkeydown = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); badge.toggleAttribute('data-dismissed', true); }
      };
      badge.onpointerenter = badge.onfocus = () => badge.removeAttribute('data-dismissed');
      part('cloud').hidden = !spec.cloud;
      part('device').hidden = !!spec.cloud;

      const reorder = (direction: -1 | 1, key: 'up' | 'down') => {
        const target = i + direction;
        const button = part<HTMLButtonElement>(key);
        const candidate = [...steps];
        const exists = target >= 0 && target < steps.length;
        if (exists) [candidate[i], candidate[target]] = [candidate[target], candidate[i]];
        button.disabled = !exists || !fits(startingType, candidate);
        button.setAttribute('aria-label', `Move step ${i + 1} ${key}`);
        button.title = `Move ${key}`;
        button.onclick = () => {
          steps = candidate;
          selected = step;
          render('row');
          message(`Moved ${spec.label} to step ${target + 1}.`);
        };
      };
      reorder(-1, 'up');
      reorder(1, 'down');
      const remove = part<HTMLButtonElement>('remove');
      remove.disabled = !fits(before, steps, i + 1);
      remove.setAttribute('aria-label', `Remove step ${i + 1}`);
      remove.title = remove.disabled ? 'Later steps need this output type. Remove them first.' : 'Remove step';
      remove.onclick = () => {
        steps.splice(i, 1);
        selected = steps[Math.min(i, steps.length - 1)];
        render('row');
        message(`Removed ${spec.label}.`);
      };
      list.append(row);
    });
    finalType = input;
    el('end').hidden = !steps.length;
    el('output').textContent = typeLabel(finalType);
    el('summary').textContent = steps.length
      ? `${steps.length} ${steps.length === 1 ? 'step' : 'steps'} · ${typeLabel(startingType)} → ${typeLabel(finalType)}`
      : 'No steps yet';
    renderEditor(inputs);
    updateNext();
    if (focus) {
      const row = selected ? list.children[steps.indexOf(selected)] : undefined;
      const target = focus === 'row' ? row?.querySelector<HTMLElement>('[data-select]')
        : focus === 'edit' ? edit : setting.querySelector<HTMLElement>('input, select');
      (target ?? next).focus();
    }
  }

  function renderEditor(inputs: string[]) {
    const i = selected ? steps.indexOf(selected) : -1;
    el('step-editor').hidden = i < 0;
    el('step-empty').hidden = i >= 0;
    setting.hidden = true;
    setting.querySelector('input, select')?.remove();
    const hint = el('field-hint');
    hint.hidden = true;
    if (i < 0) return;
    const step = steps[i];
    const spec = actions[step.action];
    const before = inputs[i];
    const module = modules.get(spec.module)!;
    const preservesSuffix = (candidate: Step) => fits(outputType(before, candidate), steps, i + 1);
    el('step-editor').style.setProperty('--module-color', `var(--c-${spec.module})`);
    el('step-icon').replaceChildren(module.content.cloneNode(true));
    el('step-heading').textContent = `Step ${i + 1} · ${module.dataset.title}`;
    const describe = () => { el('step-route').textContent = `${typeLabel(before)} → ${typeLabel(outputType(before, step))}`; };
    describe();
    el('scope').textContent = spec.batch ? 'Once, on all files together' : 'Separately on each file';
    const where = el('where');
    where.textContent = spec.cloud ? 'Cloud · asks before each upload' : 'On your device';
    where.classList.toggle('is-cloud', !!spec.cloud);
    el('dependency').hidden = fits(before, steps, i + 1);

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
      steps[i] = selected = replacement;
      render('edit');
      message(`Updated step ${i + 1}.`);
    };

    if (!spec.field) return;
    const { label, options, min, max, initial, hint: help } = spec.field;
    setting.hidden = false;
    query(setting, 'label').textContent = label;
    const control = options ? document.createElement('select') : document.createElement('input');
    if (control instanceof HTMLSelectElement) {
      const sections = new Map<string, HTMLOptGroupElement>();
      options?.forEach(value => {
        const option = new Option(value, value);
        option.disabled = !preservesSuffix({ ...step, value });
        if (step.action !== 'checkType') { control.add(option); return; }
        const family = inputGroups.find(g => g.formats.some(f => f.label === value));
        const section = family?.label ?? 'Categories';
        if (!sections.has(section)) {
          const optgroup = document.createElement('optgroup');
          optgroup.label = section; sections.set(section, optgroup); control.append(optgroup);
        }
        sections.get(section)!.append(option);
      });
    } else if (typeof initial === 'number') {
      control.type = 'number';
      control.step = '1';
      if (min !== undefined) control.min = String(min);
      if (max !== undefined) control.max = String(max);
    } else { control.type = 'text'; control.maxLength = 4096; }
    control.required = true;
    const restricted = control instanceof HTMLSelectElement && [...control.options].some(o => o.disabled);
    if (help || restricted) {
      hint.hidden = false;
      hint.textContent = [help, restricted ? 'Some formats are unavailable because later steps need this output.' : ''].filter(Boolean).join(' ');
      control.setAttribute('aria-describedby', hint.id);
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
      if (changedType || control instanceof HTMLSelectElement) {
        render('setting');
        message(changedType ? `Step ${i + 1} now outputs ${typeLabel(outputType(before, step))}.` : '');
        return;
      }
      query(list.children[i], 'action-title').textContent = title(step);
      describe();
    };
    if (control instanceof HTMLSelectElement) control.onchange = update;
    else control.oninput = update;
    setting.append(control);
  }

  search.oninput = () => {
    updateNext();
    const n = next.value ? next.options.length : 0;
    message(search.value.trim() ? `${n} matching ${n === 1 ? 'action' : 'actions'}.` : '');
  };
  search.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); el<HTMLButtonElement>('add').click(); }
  };
  category.onchange = () => {
    const chosen = inputGroups.find(g => g.value === category.value);
    const format = chosen && formatsFor(chosen).find(f => fits(f.value, steps));
    if (chosen && format) { group = chosen; startingType = format.value; search.value = ''; }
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
    selected = newStep(next.value);
    steps.push(selected);
    search.value = '';
    render();
    showPanel('step', false);
    next.focus();
    message(`Added step ${steps.length}: ${actions[selected.action].label}.`);
  };
  const open = (r: Recipe) => {
    name.value = r.name;
    group = inputGroups.find(g => g.value === r.input) ?? inputGroups.find(g => g.formats.some(f => f.value === r.input))!;
    startingType = r.input;
    search.value = '';
    steps = r.steps;
    selected = steps[0];
    render();
    showPanel('step', false);
  };
  el('new').onclick = () => {
    if (steps.length && !confirm('Start a new workflow? Unsaved changes to this one are lost.')) return;
    open({ version: 1, name: '', input: inputGroups[0].value, steps: [] });
    name.focus();
    message('Started a new workflow.');
  };

  const attempt = (fn: () => void) => {
    try { fn(); } catch (e) { report(e); }
  };
  function syncLibrary() {
    const names: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(libraryPrefix)) names.push(key.slice(libraryPrefix.length));
    }
    savedList.replaceChildren(...names.sort((a, b) => a.localeCompare(b)).map(n => {
      const item = document.createElement('li');
      const load = Object.assign(document.createElement('button'), { type: 'button', className: 'wf-item' });
      load.append(modules.get('workflows')!.content.cloneNode(true), Object.assign(document.createElement('span'), { textContent: n }));
      load.onclick = () => attempt(() => {
        menu.hidePopover();
        const text = localStorage.getItem(libraryPrefix + n);
        if (text === null) throw new Error('This workflow is no longer saved.');
        const r = parseRecipe(JSON.parse(text));
        open(r);
        message(`Opened “${r.name}”.`);
      });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'wf-ib', title: 'Delete' });
      remove.setAttribute('aria-label', `Delete ${n}`);
      remove.append(icon('trash'));
      remove.onclick = () => {
        if (!confirm(`Delete “${n}” from this browser? The current workflow is unchanged.`)) return;
        localStorage.removeItem(libraryPrefix + n);
        attempt(syncLibrary);
        message(`Deleted “${n}”.`);
        menu.querySelector<HTMLElement>('button')?.focus();
      };
      item.append(load, remove);
      return item;
    }));
    if (!names.length) savedList.append(Object.assign(document.createElement('li'), { className: 'wf-help', textContent: 'No saved workflows yet.' }));
  }
  menu.addEventListener('toggle', e => {
    const isOpen = (e as ToggleEvent).newState === 'open';
    menuButton.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) return;
    attempt(syncLibrary);
    const r = menuButton.getBoundingClientRect();
    menu.style.top = `${r.bottom + 6}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
    menu.querySelector<HTMLElement>('button')?.focus();
  });
  el('save').onclick = () => attempt(() => {
    const r = recipe();
    localStorage.setItem(libraryPrefix + r.name, JSON.stringify(r));
    message(`Saved “${r.name}” in this browser. Saving again with the same name updates it.`);
  });
  el('export').onclick = () => attempt(() => {
    const r = recipe();
    downloadBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), `${cleanStem(r.name, 'workflow')}.json`);
    message(`Exported “${r.name}”. Files aren’t included.`);
  });
  el('import').onclick = () => { menu.hidePopover(); importer.click(); };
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
      message(`Imported “${r.name}”. Choose Save to keep it in this browser.`);
    } catch (e) {
      if (e instanceof SyntaxError) message('This file is not valid JSON. Choose a workflow exported from Workflows.');
      else report(e);
    } finally { reading = false; lock(); }
  };
  render();
  return {
    recipe,
    setBusy(b) { busy = b; lock(); },
    showPanel,
  };
}
