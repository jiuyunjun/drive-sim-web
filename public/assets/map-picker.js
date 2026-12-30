// Friendlier faces for native <select> elements. The select stays in the page as the source
// of truth: code keeps reading and writing `.value` and listening for `change`.
import { MAP_PLACES, PREFECTURES, REGIONS, filterMaps } from './map-regions.js';
import { getCurrentLocale, t } from './i18n.js';

const RECENT_KEY = 'driveSimRecentMapsV1';
const text = (key) => t(`picker.${key}`);
const locale = getCurrentLocale();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

// Runs `refresh` whenever the select changes, also when code assigns to `.value`.
function watchValue(select, refresh) {
  const native = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() { return native.get.call(this); },
    set(value) { native.set.call(this, value); refresh(); },
  });
  select.addEventListener('change', refresh);
}

function choose(select, value) {
  if (select.value === value) return;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ---------- A few options side by side ---------- */

// "Low · Save power" becomes a button with "Low" over a small "Save power".
export function createSegments(select) {
  const root = el('div', { className: 'segments' });
  root.setAttribute('role', 'radiogroup');
  const buttons = [...select.options].map((item) => {
    const [name, note] = item.textContent.split(' · ');
    const button = el('button', { type: 'button', onclick: () => choose(select, item.value) }, el('span', { textContent: name }), note && el('small', { textContent: note }));
    button.setAttribute('role', 'radio');
    button.dataset.value = item.value;
    root.append(button);
    return button;
  });
  const refresh = () => buttons.forEach((button) => button.setAttribute('aria-checked', String(button.dataset.value === select.value)));
  root.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = buttons[(buttons.findIndex((button) => button.dataset.value === select.value) + step + buttons.length) % buttons.length];
    next.click();
    next.focus();
  });
  watchValue(select, refresh);
  refresh();
  select.hidden = true;
  select.after(root);
  return root;
}

/* ---------- Maps ---------- */

function readRecent() {
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberRecent(id) {
  if (!MAP_PLACES[id]) return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((other) => other !== id)].slice(0, 4)));
  } catch { /* storage blocked: no recent row, nothing else lost */ }
}

export const mapThumbnail = (id) => new URL(`./maps/${encodeURIComponent(id)}.thumb.webp`, import.meta.url).href;

let picker = null;
function buildPicker() {
  const state = { ids: [], value: '', prefecture: '', label: (id) => id, extras: [], isRequired: false, onPick: () => {}, onDismiss: () => {} };
  const search = el('input', { type: 'search', placeholder: text('search'), autocomplete: 'off', enterKeyHint: 'search' });
  search.setAttribute('aria-label', text('search'));
  const places = el('nav', { className: 'pickerPlaces' });
  places.setAttribute('aria-label', text('prefecture'));
  // On phones the list takes the first focus, or the keyboard would cover it.
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  const list = el('div', { className: 'pickerList', tabIndex: -1, autofocus: isTouch });
  const close = el('button', { type: 'button', className: 'courseDialogClose', textContent: '×', onclick: () => dialog.close() });
  close.setAttribute('aria-label', t('course.close'));
  const body = el('div', { className: 'courseDialogBody pickerBody' }, places, list);
  const dialog = el('dialog', { className: 'courseDialog is-wide mapPickerDialog' }, el('header', {}, el('h2', { textContent: text('title') }), search, close), body);
  dialog.setAttribute('aria-label', text('title'));
  dialog.addEventListener('click', (event) => { if (event.target === dialog && !state.isRequired) dialog.close(); });
  dialog.addEventListener('cancel', (event) => { if (state.isRequired) event.preventDefault(); });
  // Browsers let a second Escape through, so even a required choice can end without one.
  dialog.addEventListener('close', () => { if (!isPicked) state.onDismiss(); });
  document.body.append(dialog);

  let isPicked = false;
  const pick = (id) => {
    isPicked = true;
    dialog.close();
    rememberRecent(id);
    state.onPick(id);
  };

  function card(id) {
    const place = MAP_PLACES[id];
    const node = el('button', { type: 'button', className: 'mapCard', onclick: () => pick(id) },
      el('img', { src: mapThumbnail(id), alt: '', width: 240, height: 137, loading: 'lazy', decoding: 'async' }),
      el('span', { textContent: state.label(id) }),
      place && el('small', { textContent: PREFECTURES[place.prefecture][locale] }));
    node.setAttribute('aria-pressed', String(id === state.value));
    return node;
  }
  const group = (heading, ids) => (ids.length ? [el('h3', { textContent: heading }), el('div', { className: 'mapCards' }, ...ids.map(card))] : []);

  function chip(label, value, count) {
    const node = el('button', { type: 'button', onclick: () => { state.prefecture = value; search.value = ''; render(); list.scrollTop = 0; } }, label, count > 1 && el('small', { textContent: count }));
    node.setAttribute('aria-pressed', String(state.prefecture === value && !search.value));
    return node;
  }

  function render() {
    const inPrefecture = (key) => state.ids.filter((id) => MAP_PLACES[id]?.prefecture === key);
    places.replaceChildren(el('div', {}, chip(text('all'), '', 0)), ...Object.entries(REGIONS).map(([region, names]) => {
      const chips = Object.entries(PREFECTURES).filter(([key, place]) => place.region === region && inPrefecture(key).length).map(([key, place]) => chip(place[locale], key, inPrefecture(key).length));
      return chips.length ? el('div', {}, el('h3', { textContent: names[locale] }), ...chips) : '';
    }));
    places.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const query = search.value.trim();
    if (query || state.prefecture) {
      // Searching looks everywhere, whatever prefecture was selected before.
      const found = filterMaps(state.ids, { prefecture: query ? '' : state.prefecture, query, label: state.label });
      list.replaceChildren(...(found.length ? group(query ? text('results') : PREFECTURES[state.prefecture][locale], found) : [el('p', { className: 'courseNote', textContent: text('none') })]));
      return;
    }
    const recent = readRecent().filter((id) => state.ids.includes(id));
    list.replaceChildren(
      ...(state.extras.length ? [el('div', { className: 'pickerExtras' }, ...state.extras.map(({ label, value }) => el('button', { type: 'button', className: 'editorBtn', textContent: label, onclick: () => pick(value) })))] : []),
      ...group(text('recent'), recent),
      ...Object.entries(REGIONS).flatMap(([region, names]) => group(names[locale], Object.keys(PREFECTURES).filter((key) => PREFECTURES[key].region === region).flatMap(inPrefecture))),
      ...group(text('other'), state.ids.filter((id) => !MAP_PLACES[id])));
  }
  search.addEventListener('input', render);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const [only, second] = list.querySelectorAll('.mapCard');
    if (only && !second) only.click();
  });

  return function show(options) {
    Object.assign(state, { isRequired: false, onDismiss: () => {} }, options, { prefecture: '' });
    isPicked = false;
    close.hidden = state.isRequired;
    search.value = '';
    dialog.showModal();
    if (!isTouch) search.focus();
    render();
    list.scrollTop = 0;
  };
}

// Whether somebody picked this map here before, rather than being given it.
export const wasPicked = (id) => readRecent().includes(id);

// Asks which map to open before any is loaded. Resolves to its id, to 'custom', or to null
// when the visitor got out of the dialog without choosing.
export function askForMap({ ids, label }) {
  picker ??= buildPicker();
  return new Promise((resolve) => {
    picker({ label, ids, value: '', extras: [{ label: text('custom'), value: 'custom' }], isRequired: true, onPick: resolve, onDismiss: () => resolve(null) });
  });
}

// `large` shows a picture of the current map; otherwise it is a compact filter button.
export function createMapPicker(select, { label, large = false }) {
  const image = large ? el('img', { alt: '', width: 96, height: 55 }) : null;
  const name = el('strong'), place = el('small');
  const button = el('button', { type: 'button', className: large ? 'mapPicker is-large' : 'mapPicker' }, image, el('span', {}, name, large && place), el('em', { textContent: large ? text('change') : '▾' }));
  const refresh = () => {
    const id = select.value;
    const known = MAP_PLACES[id];
    name.textContent = select.selectedOptions[0]?.textContent || '…';
    place.textContent = known ? PREFECTURES[known.prefecture][locale] : '';
    if (image) {
      image.hidden = !known;
      if (known) image.src = mapThumbnail(id);
    }
  };
  button.addEventListener('click', () => {
    const values = [...select.options].map((item) => item.value);
    picker ??= buildPicker();
    picker({
      label,
      ids: values.filter((value) => value && value !== 'custom'),
      value: select.value,
      extras: [...select.options].filter((item) => item.value === '' || item.value === 'custom').map((item) => ({ label: item.value ? text('custom') : item.textContent, value: item.value })),
      onPick: (value) => {
        // Choosing "own map" again is how a different picture is uploaded.
        if (value === 'custom' && select.value === 'custom') select.dispatchEvent(new CustomEvent('repick'));
        else choose(select, value);
      },
    });
  });
  watchValue(select, refresh);
  refresh();
  select.hidden = true;
  select.after(button);
  select.pickerButton = button;
  return button;
}
