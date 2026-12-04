import { cleanStem, downloadBlob } from './save';
import { describeType } from './workflow/formats';
import { actions, compatible, inputGroups, outputType, parseRecipe, skipReason, typeLabel, type ActionId, type Recipe, type Step } from './workflow';
import { modes } from '../tools';

const libraryPrefix = 'tools:workflow:v1:';
const choices = new Map<string, ActionId[]>();
function choicesFor(type: string) {
  if (!choices.has(type)) choices.set(type, compatible(type));
  return choices.get(type)!;
}
const formatsFor = (group: typeof inputGroups[number]) => [
  { value: group.value, label: group.formats.length ? 'Any supported format' : typeLabel(group.value) },
  ...group.formats,
];
const groupOf = (type: string) => inputGroups.find(g => g.value === type) ?? inputGroups.find(g => g.formats.some(f => f.value === type))!;
const newStep = (action: ActionId): Step => {
  const field = actions[action].field;
  return field ? { action, value: field.initial } : { action };
};
const title = (step: Step) => {
  const { label } = actions[step.action];
  return step.value === undefined ? label : `${label} · ${step.value}`;
};
const needs = (id: ActionId) => {
  const { input } = actions[id];
  return (Array.isArray(input) ? input : [input]).map(typeLabel).join(' or ');
};

interface Check { before: string; after: string; problem?: string; note?: string }
/** Every step gets a verdict, so one broken step doesn't hide what the rest of the chain does. */
function check(start: string, steps: Step[]): Check[] {
  let type = start;
  return steps.map(step => {
    const spec = actions[step.action];
    const before = type;
    let problem: string | undefined;
    if (!choicesFor(before).includes(step.action)) {
      problem = step.action === 'checkType'
        ? `${spec.label} only works when the file type is unknown, such as right after extracting an archive.`
        : `${spec.label} can’t use ${typeLabel(before)} files. It needs ${needs(step.action)}.`;
      const input = spec.input;
      type = Array.isArray(input) ? input[0] : input;
    }
    const { field } = spec;
    const v = step.value;
    if (field && !problem) {
      if (field.options ? !field.options.includes(String(v))
        : typeof field.initial === 'string' ? typeof v !== 'string' || !v.trim()
        : typeof v !== 'number' || !Number.isInteger(v) || v < field.min! || v > field.max!) {
        problem = typeof field.initial === 'number' && !field.options
          ? `${field.label} must be a whole number between ${field.min} and ${field.max}.`
          : `Enter ${field.label.toLowerCase()}.`;
      }
    }
    const skip = problem ? undefined : skipReason(before, step);
    const note = skip && `Does nothing here: the files are ${skip}. It is skipped when the workflow runs.`;
    type = outputType(type, step);
    return { before, after: type, problem, note };
  });
}
const query = <T extends HTMLElement>(root: ParentNode, key: string) => root.querySelector<T>(`[data-${key}]`)!;

export type View = 'edit' | 'run';
type Focus = 'row' | 'edit' | 'setting';

export function setupBuilder(): { recipe(): Recipe; problem(): string; setBusy(b: boolean): void; view(): View; setView(v: View): void } {
  const root = document.querySelector<HTMLElement>('[data-workflow-builder]')!;
  const el = <T extends HTMLElement>(key: string) => query<T>(root, key);
  const name = el<HTMLInputElement>('name');
  const category = el<HTMLSelectElement>('category');
  const kind = el<HTMLSelectElement>('kind');
  const list = el<HTMLOListElement>('steps');
  const template = el<HTMLTemplateElement>('row');
  const next = el('next');
  const search = el<HTMLInputElement>('search');
  const addOpen = el<HTMLButtonElement>('add-open');
  const addPicker = el('add-picker');
  const addClose = el<HTMLButtonElement>('add-close');
  // The action picker stays open while adding several steps; an empty workflow always shows it.
  let adding = false;
  const showPicker = () => {
    const shown = adding || !steps.length;
    addPicker.hidden = !shown;
    addOpen.hidden = shown;
    addOpen.setAttribute('aria-expanded', String(shown));
    addClose.hidden = !steps.length;
  };
  const closePicker = () => {
    adding = false;
    search.value = '';
    current = 0;
    updateNext();
    showPicker();
    if (!addOpen.hidden) addOpen.focus();
  };
  const edit = el<HTMLSelectElement>('edit');
  const setting = el('setting');
  const undoButton = el<HTMLButtonElement>('undo');
  const redoButton = el<HTMLButtonElement>('redo');
  const modules = new Map(Array.from(root.querySelectorAll<HTMLTemplateElement>('template[data-module]'), t => [t.dataset.module!, t]));
  const icon = (n: string) => root.querySelector<HTMLTemplateElement>(`template[data-icon="${n}"]`)!.content.cloneNode(true);
  const savedList = el<HTMLUListElement>('saved');
  const menu = root.querySelector<HTMLElement>('#wf-library')!;
  const menuButton = el<HTMLButtonElement>('library-btn');
  const importer = el<HTMLInputElement>('json');
  const inspector = el('inspector');
  const toggleInspector = el<HTMLButtonElement>('toggle-inspector');
  const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
  const compact = matchMedia('(max-width: 860px)');
  const message = (text: string) => { el('notice').textContent = text; };
  const toast = el('toast');
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  /** Status bar text plus a short toast, for results the user is waiting to see. */
  const notify = (text: string, warn = false) => {
    message(text);
    toast.textContent = text;
    if (warn) toast.dataset.kind = 'warn';
    else delete toast.dataset.kind;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3000);
  };
  const report = (error: unknown) => message(error instanceof Error ? error.message : 'The workflow could not be opened.');

  let steps: Step[] = [];
  let checks: Check[] = [];
  let selected: Step | undefined;
  let group = inputGroups[0];
  let startingType = group.value;
  let finalType = startingType;
  let busy = false;
  let reading = false;
  const lock = () => {
    // The canvas stays usable during a run so finished files can be saved; its steps are inert in Run mode anyway.
    for (const f of root.querySelectorAll<HTMLFieldSetElement | HTMLButtonElement>('[data-lock]')) f.disabled = reading || (busy && f.dataset.lock !== 'reading');
    updateHistory();
  };
  const problem = () => {
    if (!steps.length) return 'Add a step first.';
    const i = checks.findIndex(c => c.problem);
    return i < 0 ? '' : `Fix step ${i + 1}: ${checks[i].problem}`;
  };
  const recipe = (): Recipe => {
    if (reading) throw new Error('Wait for the workflow import to finish.');
    const issue = problem();
    if (issue) throw new Error(issue);
    return parseRecipe({ version: 1, name: name.value.trim() || 'Untitled workflow', input: startingType, steps });
  };
  const draft = (): Recipe => parseRecipe({ version: 1, name: name.value.trim() || 'Untitled workflow', input: startingType, steps }, { draft: true });
  const warning = el<HTMLDialogElement>('warn');
  /** Saving or exporting a broken workflow is allowed, but only after the user has seen what is wrong. */
  function confirmProblems(verb: 'Save' | 'Export'): Promise<boolean> {
    const issues = steps.length
      ? checks.flatMap((c, i) => c.problem ? [`Step ${i + 1}: ${c.problem}`] : [])
      : ['The workflow has no steps yet.'];
    if (!issues.length) return Promise.resolve(true);
    query(warning, 'warn-title').textContent = issues.length === 1 ? 'This workflow has a problem' : `This workflow has ${issues.length} problems`;
    query(warning, 'warn-text').textContent = `You can ${verb.toLowerCase()} it anyway and fix it later, but it can’t run until every step fits.`;
    const shown = issues.slice(0, 5);
    if (issues.length > 5) shown.push(`…and ${issues.length - 5} more.`);
    query(warning, 'warn-list').replaceChildren(...shown.map(text => Object.assign(document.createElement('li'), { textContent: text })));
    query(warning, 'warn-ok').textContent = `${verb} anyway`;
    return new Promise(resolve => {
      warning.returnValue = '';
      warning.onclose = () => resolve(warning.returnValue === 'ok');
      warning.showModal();
    });
  }
  const changed = () => root.dispatchEvent(new Event('workflow:change'));

  // Undo history: serialized snapshots, recorded after every completed change.
  const history: string[] = [];
  let position = -1;
  const snapshot = () => JSON.stringify({ name: name.value, input: startingType, steps });
  function updateHistory() {
    undoButton.disabled = busy || reading || position <= 0;
    redoButton.disabled = busy || reading || position >= history.length - 1;
  }
  function commit() {
    const state = snapshot();
    if (state === history[position]) return;
    history.splice(position + 1, Infinity, state);
    if (history.length > 200) history.shift();
    position = history.length - 1;
    updateHistory();
  }
  function travel(by: -1 | 1) {
    const target = position + by;
    if (busy || reading || target < 0 || target >= history.length) return;
    const index = selected ? steps.indexOf(selected) : -1;
    position = target;
    const state = JSON.parse(history[position]) as { name: string; input: string; steps: Step[] };
    name.value = state.name;
    startingType = state.input;
    group = groupOf(startingType);
    steps = state.steps;
    selected = steps[Math.min(Math.max(index, 0), steps.length - 1)];
    render();
    updateHistory();
    message(by < 0 ? 'Undone.' : 'Redone.');
  }
  undoButton.onclick = () => travel(-1);
  redoButton.onclick = () => travel(1);
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || view !== 'edit') return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    // Text fields keep their own undo for typing.
    if ((e.target as HTMLElement | null)?.closest('input:not([type=file]), textarea')) return;
    e.preventDefault();
    travel(key === 'y' || e.shiftKey ? 1 : -1);
  });

  /** On wide screens the sidebar is always shown; on narrow ones it is a drawer. */
  function setInspector(open: boolean) {
    inspector.hidden = compact.matches && !open;
    toggleInspector.setAttribute('aria-expanded', String(!inspector.hidden));
  }
  /** Edit builds the workflow; Run locks it and turns the first step into the place to drop files. */
  let view: View = 'edit';
  function setView(next: View) {
    view = next;
    root.dataset.view = next;
    for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.viewBtn === next));
    list.inert = next === 'run';
    name.readOnly = next === 'run';
    if (menu.matches(':popover-open')) menu.hidePopover();
    setInspector(false);
    changed();
  }
  for (const b of viewButtons) b.onclick = () => setView(b.dataset.viewBtn as View);
  toggleInspector.onclick = () => setInspector(!!inspector.hidden);
  el('close-inspector').onclick = () => { setInspector(false); toggleInspector.focus(); };
  compact.addEventListener('change', () => setInspector(false));
  inspector.addEventListener('keydown', e => {
    if (e.key === 'Escape' && compact.matches) { setInspector(false); toggleInspector.focus(); }
  });
  setInspector(false);

  const fillActions = (select: HTMLSelectElement, ids: ActionId[], others: ActionId[] = []) => {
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
    if (!others.length) return;
    const rest = document.createElement('optgroup');
    rest.label = 'Needs a different file type';
    rest.append(...others.map(id => new Option(`${actions[id].label} · needs ${needs(id)}`, id)));
    select.append(rest);
  };
  // The action picker is one combobox: the search field filters a listbox of actions grouped by app.
  let shown: ActionId[] = [];
  let current = 0;
  const listOpen = () => !next.hidden;
  const setList = (open: boolean) => {
    next.hidden = !open || search.disabled;
    search.setAttribute('aria-expanded', String(!next.hidden));
  };
  function highlight(scroll = false) {
    const options = next.querySelectorAll<HTMLElement>('[role="option"]');
    options.forEach((o, i) => o.setAttribute('aria-selected', String(i === current)));
    const option = options[current];
    if (option) search.setAttribute('aria-activedescendant', option.id);
    else search.removeAttribute('aria-activedescendant');
    if (scroll) option?.scrollIntoView({ block: 'nearest' });
  }
  /** One group per app in catalogue order, headed by its icon and colour. */
  const optionGroups = (ids: ActionId[]) => {
    const groups = new Map<string, HTMLElement>();
    for (const id of ids) {
      const { module, label, batch } = actions[id];
      if (!groups.has(module)) {
        const group = document.createElement('div');
        group.className = 'wf-optgroup';
        group.setAttribute('role', 'group');
        group.style.setProperty('--module-color', `var(--c-${module})`);
        const head = document.createElement('div');
        head.className = 'wf-optgroup-head';
        head.id = `wf-og-${module}`;
        head.append(modules.get(module)!.content.cloneNode(true), modules.get(module)!.dataset.title!);
        group.setAttribute('aria-labelledby', head.id);
        group.append(head);
        groups.set(module, group);
      }
      const option = document.createElement('div');
      option.className = 'wf-opt';
      option.id = `wf-opt-${id}`;
      option.dataset.value = id;
      option.setAttribute('role', 'option');
      option.textContent = label;
      if (batch) option.append(Object.assign(document.createElement('small'), { textContent: 'whole batch' }));
      groups.get(module)!.append(option);
    }
    return [...groups.values()];
  };
  function updateNext() {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const matches = (id: ActionId) => {
      const a = actions[id];
      const text = `${a.label} ${modules.get(a.module)!.dataset.title} ${a.batch ? 'whole batch' : 'each file'} ${a.cloud ? 'cloud' : 'local'}`.toLowerCase();
      return words.every(word => text.includes(word));
    };
    // Only actions that can take the current file type are offered.
    const groups = optionGroups(choicesFor(finalType).filter(matches));
    const empty = Object.assign(document.createElement('div'), { className: 'wf-opt-empty', textContent: 'No matching actions' });
    next.replaceChildren(...(groups.length ? groups : [empty]));
    // Keyboard order follows the list as shown.
    shown = Array.from(next.querySelectorAll<HTMLElement>('[role="option"]'), o => o.dataset.value as ActionId);
    current = Math.min(current, Math.max(0, shown.length - 1));
    highlight();
    const maxed = steps.length >= 100;
    el('next-label').textContent = maxed ? 'Step limit reached (100)' : `Next action for ${typeLabel(finalType)}`;
    search.disabled = maxed;
    if (maxed) setList(false);
  }

  function summarize() {
    const problems = checks.filter(c => c.problem).length;
    el('summary').textContent = !steps.length ? 'No steps yet'
      : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'} · ${typeLabel(startingType)} → ${typeLabel(finalType)}`
        + (problems ? ` · ${problems} ${problems === 1 ? 'problem' : 'problems'}` : '');
    root.toggleAttribute('data-problems', problems > 0);
  }

  function render(focus?: Focus) {
    if (selected && !steps.includes(selected)) selected = undefined;
    el('drop-accepts').textContent = startingType === 'any' ? 'Any file type' : describeType(startingType);
    category.replaceChildren(...inputGroups.map(g => new Option(g.label, g.value)));
    category.value = group.value;
    kind.replaceChildren(...formatsFor(group).map(f => new Option(f.label, f.value)));
    kind.value = startingType;
    kind.disabled = kind.options.length === 1;
    el('empty').hidden = !!steps.length;
    showPicker();

    checks = check(startingType, steps);
    list.replaceChildren();
    steps.forEach((step, i) => {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const part = <T extends HTMLElement>(key: string) => query<T>(row, key);
      const spec = actions[step.action];
      const { before, after, problem: issue } = checks[i];
      const module = modules.get(spec.module)!;
      row.style.setProperty('--module-color', `var(--c-${spec.module})`);
      row.toggleAttribute('data-selected', step === selected);
      row.toggleAttribute('data-error', !!issue);
      row.toggleAttribute('data-noop', !!checks[i].note);
      part('note-text').hidden = !checks[i].note;
      query(part('note-text'), 'note-message').textContent = checks[i].note ?? '';
      part('module-icon').append(module.content.cloneNode(true));
      part('number').textContent = `${i + 1}.`;
      part('action-title').textContent = title(step);
      part('module-name').textContent = module.dataset.title!;
      part('route').textContent = `${typeLabel(before)} → ${typeLabel(after)}`;
      part('scope-short').textContent = spec.batch ? 'Whole batch' : 'Each file';
      const error = part('error-text');
      error.hidden = !issue;
      query(error, 'error-message').textContent = issue ?? '';
      const pick = part<HTMLButtonElement>('select');
      pick.setAttribute('aria-pressed', String(step === selected));
      pick.onclick = () => {
        selected = step;
        render();
        if (compact.matches) { setInspector(true); edit.focus(); }
      };

      const mode = modes[spec.cloud ? 'cloud' : 'local'];
      const tip = `${mode.name}: ${mode.tip}`;
      const badge = part('mode');
      badge.dataset.tip = tip;
      badge.setAttribute('aria-label', tip);
      part('cloud').hidden = !spec.cloud;
      part('device').hidden = !!spec.cloud;

      const reorder = (direction: -1 | 1, key: 'up' | 'down') => {
        const target = i + direction;
        const button = part<HTMLButtonElement>(key);
        button.disabled = target < 0 || target >= steps.length;
        button.setAttribute('aria-label', `Move step ${i + 1} ${key}`);
        button.title = `Move ${key}`;
        button.onclick = () => {
          [steps[i], steps[target]] = [steps[target], steps[i]];
          selected = step;
          render('row');
          message(`Moved ${spec.label} to step ${target + 1}.`);
        };
      };
      reorder(-1, 'up');
      reorder(1, 'down');
      const remove = part<HTMLButtonElement>('remove');
      remove.setAttribute('aria-label', `Remove step ${i + 1}`);
      remove.title = 'Remove step';
      remove.onclick = () => {
        steps.splice(i, 1);
        selected = steps[Math.min(i, steps.length - 1)];
        render('row');
        message(`Removed ${spec.label}. Undo brings it back.`);
      };
      list.append(row);
    });
    finalType = checks.at(-1)?.after ?? startingType;
    el('end').hidden = !steps.length;
    el('output').textContent = typeLabel(finalType);
    summarize();
    renderEditor();
    updateNext();
    commit();
    changed();
    if (focus) {
      const row = selected ? list.children[steps.indexOf(selected)] : undefined;
      const target = focus === 'row' ? row?.querySelector<HTMLElement>('[data-select]')
        : focus === 'edit' ? edit : setting.querySelector<HTMLElement>('input, select');
      (target ?? (addPicker.hidden ? addOpen : search)).focus();
    }
  }

  function renderEditor() {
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
    const { before } = checks[i];
    const module = modules.get(spec.module)!;
    el('step-editor').style.setProperty('--module-color', `var(--c-${spec.module})`);
    el('step-icon').replaceChildren(module.content.cloneNode(true));
    el('step-heading').textContent = `Step ${i + 1} · ${module.dataset.title}`;
    const describe = () => {
      const { after, problem: issue, note } = checks[i];
      el('step-route').textContent = `${typeLabel(before)} → ${typeLabel(after)}`;
      el('step-note').hidden = !note;
      el('step-note').textContent = note ?? '';
      const error = el('step-error');
      error.hidden = !issue;
      error.textContent = issue ?? '';
    };
    describe();
    el('scope').textContent = spec.batch ? 'Once, on all files together' : 'Separately on each file';
    const where = el('where');
    where.textContent = spec.cloud ? `${modes.cloud.detail}, asks before the run` : modes.local.detail;
    where.classList.toggle('is-cloud', !!spec.cloud);

    edit.setAttribute('aria-label', `Action for step ${i + 1}`);
    const fitting = choicesFor(before);
    const ids = fitting.includes(step.action) ? fitting : [step.action, ...fitting];
    fillActions(edit, ids, Object.keys(actions).filter(id => !ids.includes(id)));
    edit.value = step.action;
    edit.onchange = () => {
      steps[i] = selected = newStep(edit.value);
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
    const passes = ['convert', 'audioConvert', 'audioCloud'].includes(step.action) ? 'Files that already have this format pass through unchanged.' : '';
    if (help || passes) {
      hint.hidden = false;
      hint.textContent = [help, passes].filter(Boolean).join(' ');
      control.setAttribute('aria-describedby', `${hint.id} workflow-step-error`);
    }
    control.value = String(step.value ?? initial);
    const update = () => {
      const value = control instanceof HTMLInputElement && control.type === 'number' && Number.isFinite(control.valueAsNumber)
        ? control.valueAsNumber : control.value;
      const changedType = outputType(before, { ...step, value }) !== outputType(before, step);
      step.value = value;
      if (changedType || control instanceof HTMLSelectElement) {
        render('setting');
        if (changedType) message(`Step ${i + 1} now outputs ${typeLabel(outputType(before, step))}.`);
        return;
      }
      // Typing updates the row in place so the caret stays put; the change is recorded on commit.
      checks = check(startingType, steps);
      const row = list.children[i];
      query(row, 'action-title').textContent = title(step);
      row.toggleAttribute('data-error', !!checks[i].problem);
      row.toggleAttribute('data-noop', !!checks[i].note);
      query(row, 'note-text').hidden = !checks[i].note;
      query(row, 'error-text').hidden = !checks[i].problem;
      query(row, 'error-message').textContent = checks[i].problem ?? '';
      describe();
      summarize();
      changed();
    };
    if (control instanceof HTMLSelectElement) control.onchange = update;
    else { control.oninput = update; control.onchange = commit; }
    setting.append(control);
  }

  search.oninput = () => {
    current = 0;
    updateNext();
    setList(true);
    message(search.value.trim() ? `${shown.length} matching ${shown.length === 1 ? 'action' : 'actions'}.` : '');
  };
  search.onfocus = () => setList(true);
  search.onclick = () => setList(true);
  search.onblur = () => setList(false);
  search.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (listOpen() && shown.length) current = (current + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      setList(true);
      highlight(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (listOpen() && shown[current]) addStep(shown[current]);
      else setList(true);
    } else if (e.key === 'Escape' && listOpen()) {
      e.preventDefault();
      e.stopPropagation();
      setList(false);
    }
  };
  // Keep focus in the search field while picking with the pointer.
  next.onpointerdown = e => e.preventDefault();
  next.onclick = e => {
    const id = (e.target as Element).closest<HTMLElement>('[role="option"]')?.dataset.value as ActionId | undefined;
    if (id) addStep(id);
  };
  name.onchange = commit;
  category.onchange = () => {
    group = inputGroups.find(g => g.value === category.value) ?? group;
    startingType = group.value;
    search.value = '';
    render(); message('');
  };
  kind.onchange = () => {
    if (formatsFor(group).some(f => f.value === kind.value)) startingType = kind.value;
    search.value = '';
    render(); message('');
  };
  addOpen.onclick = () => {
    adding = true;
    showPicker();
    search.focus();
  };
  addClose.onclick = closePicker;
  addPicker.onkeydown = e => {
    if (e.key === 'Escape' && steps.length) { e.preventDefault(); closePicker(); }
  };
  function addStep(id: ActionId) {
    if (steps.length >= 100) return;
    selected = newStep(id);
    steps.push(selected);
    search.value = '';
    current = 0;
    adding = true;
    render();
    search.focus();
    setList(false);
    message(`Added step ${steps.length}: ${actions[selected.action].label}.`);
  }
  const open = (r: Recipe) => {
    name.value = r.name;
    group = groupOf(r.input);
    startingType = r.input;
    search.value = '';
    adding = false;
    steps = r.steps;
    selected = steps[0];
    setView('edit');
    render();
  };
  el('new').onclick = () => {
    open({ version: 1, name: '', input: inputGroups[0].value, steps: [] });
    name.focus();
    message('Started a new workflow. Undo brings back the previous one.');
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
        const r = parseRecipe(JSON.parse(text), { draft: true });
        open(r);
        notify(`Opened “${r.name}”.`);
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
  const problemCount = () => steps.length ? checks.filter(c => c.problem).length : 1;
  el('save').onclick = async () => {
    if (reading || !(await confirmProblems('Save'))) return;
    attempt(() => {
      const r = draft();
      localStorage.setItem(libraryPrefix + r.name, JSON.stringify(r));
      notify(problemCount() ? `Saved “${r.name}” with problems. Fix them before running.` : `Saved “${r.name}” in this browser.`, !!problemCount());
    });
  };
  el('export').onclick = async () => {
    if (reading || !(await confirmProblems('Export'))) return;
    attempt(() => {
      const r = draft();
      const file = `${cleanStem(r.name, 'workflow')}.json`;
      downloadBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), file);
      notify(problemCount() ? `Downloaded ${file} with problems.` : `Downloaded ${file}. Files aren’t included.`, !!problemCount());
    });
  };
  el('import').onclick = () => { menu.hidePopover(); importer.click(); };
  async function importFile(file: File): Promise<boolean> {
    reading = true;
    lock();
    try {
      if (file.size > 1024 * 1024) throw new Error('Choose a workflow JSON file no larger than 1 MiB.');
      const r = parseRecipe(JSON.parse(await file.text()), { draft: true });
      open(r);
      notify(`Imported “${r.name}”. Choose Save to keep it in this browser.`);
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) message('This file is not valid JSON. Choose a workflow exported from Workflows.');
      else report(e);
      return false;
    } finally { reading = false; lock(); }
  }
  importer.onchange = () => {
    const file = importer.files?.[0];
    importer.value = '';
    if (file) void importFile(file);
  };

  // Workflow files handed over by the hub (a drop on the start page, or the text editor's "Open in Workflows").
  const handoff = el<HTMLInputElement>('workflow-file');
  const banner = el('handoff');
  let handed: File | undefined;
  const embedded = window !== parent;
  el('handoff-close').onclick = () => { banner.hidden = true; handed = undefined; name.focus(); };
  el('handoff-open').onclick = () => {
    if (!handed) return;
    parent.postMessage({ type: 'tools:send', to: 'text', file: handed }, location.origin);
    banner.hidden = true;
    handed = undefined;
  };
  handoff.onchange = async () => {
    const file = handoff.files?.[0];
    handoff.value = '';
    if (!file || !(await importFile(file))) return;
    handed = file;
    el('handoff-text').textContent = `Opened ${file.name} as a workflow.`;
    el<HTMLButtonElement>('handoff-open').hidden = !embedded;
    banner.hidden = false;
  };
  const pending = sessionStorage.getItem('tools:workflow-handoff');
  if (pending) {
    sessionStorage.removeItem('tools:workflow-handoff');
    try {
      const { name: fileName, text } = JSON.parse(pending) as { name: string; text: string };
      const dt = new DataTransfer();
      dt.items.add(new File([text], fileName, { type: 'application/json' }));
      handoff.files = dt.files;
      handoff.dispatchEvent(new Event('change'));
    } catch { message('The workflow from the text editor could not be opened.'); }
  }
  setView('edit');
  render();
  return {
    recipe,
    problem,
    setBusy(b) { busy = b; lock(); },
    view: () => view,
    setView,
  };
}
