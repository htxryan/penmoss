/**
 * The Map layout (PEN-376): each of the view's notes with coordinates as a pin, on OpenFreeMap's
 * tiles drawn by MapLibre, as Obsidian's Maps plugin shows a base. A pin's colour is the Marker
 * Colour property's; its title opens the note. The map starts at the view's Centre and Default
 * Zoom, or fits the pins; Save Map Position writes where it is now back to the view.
 *
 * Offline, or where tiles can't load, the pins still show on a plain ground. Where the device
 * can't draw a map at all (no WebGL), the places are listed instead.
 */
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import './map.css';
import { centreOf, centreText, colourOf, placeOf, type Place } from './coordinates';

interface Penmoss {
  call(method: string, params?: unknown): Promise<unknown>;
  on(event: string, listener: (data: unknown) => void): () => void;
  readonly theme: { readonly dark: boolean };
}

interface Row {
  readonly id: string;
  readonly title: string;
  readonly values: Readonly<Record<string, unknown>>;
}

interface State {
  readonly view: { readonly settings: Readonly<Record<string, unknown>> };
  readonly rows: readonly Row[];
  readonly embedded: boolean;
  readonly readOnly: boolean;
}

const penmoss = (window as unknown as { penmoss: Penmoss }).penmoss;

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;

/** A plain ground for when tiles can't load: the pins still have somewhere to be. */
const PLAIN: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#d9e3d4' } }],
};

/**
 * MapLibre's worker, from a blob of its code: the frame's origin is opaque and its CSP allows
 * workers only from blob: URLs, where Chrome starts a classic worker but not a module one. The
 * code is self-contained but for its closing export, which a classic worker can't have; the
 * `#.cjs` tells MapLibre the URL is a classic worker's.
 */
const worker = URL.createObjectURL(
  new Blob([workerCode.replace(/export\s*\{[^}]*\};?\s*(\/\/#[^\n]*)?\s*$/, '')], {
    type: 'text/javascript',
  }),
);
maplibregl.setWorkerUrl(`${worker}#worker.cjs`);

const element = document.getElementById('map')!;
const note = document.getElementById('note')!;
const keep = document.getElementById('keep') as HTMLButtonElement;

let state: State | null = null;
let map: maplibregl.Map | null = null;
let markers: maplibregl.Marker[] = [];
/** The pins' places last fitted to, so new rows don't move a map someone has moved. */
let fitted = '';
let dark = penmoss.theme.dark;

/** A row's value for a view key's property (`note.coordinates`, `coordinates`, `formula.place`). */
function valueOf(row: Row, property: unknown): unknown {
  if (typeof property !== 'string' || property === '') return undefined;
  const bare = property.startsWith('note.') ? property.slice(5) : property;
  return row.values[property] ?? row.values[bare] ?? row.values[`note.${bare}`];
}

function pins(current: State): { row: Row; place: Place; colour: string | null }[] {
  const settings = current.view.settings;
  return current.rows.flatMap((row) => {
    const place = placeOf(valueOf(row, settings['coordinates']));
    return place ? [{ row, place, colour: colourOf(valueOf(row, settings['markerColor'])) }] : [];
  });
}

function say(text: string | null): void {
  note.hidden = text === null;
  note.textContent = text ?? '';
}

function pinElement(row: Row, colour: string | null): HTMLElement {
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'pin';
  pin.setAttribute('aria-label', row.title || 'Untitled');
  pin.dataset['note'] = row.id;
  if (colour) pin.style.setProperty('--pin', colour);
  return pin;
}

function popupFor(row: Row): maplibregl.Popup {
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'open';
  open.textContent = row.title || 'Untitled';
  open.addEventListener('click', (event) => {
    void penmoss.call('baseView.openNote', {
      id: row.id,
      where: event.metaKey || event.ctrlKey ? 'tab' : 'here',
    });
  });
  return new maplibregl.Popup({ offset: 14, closeButton: false }).setDOMContent(open);
}

function draw(current: State): void {
  const settings = current.view.settings;
  const shown = pins(current);
  const missing = current.rows.length - shown.length;
  if (!settings['coordinates']) {
    say('Choose Marker Coordinates in View Settings to put these notes on the map.');
  } else if (current.rows.length > 0 && shown.length === 0) {
    say('None of these notes has coordinates such as “51.5, -0.12”.');
  } else if (missing > 0) {
    say(`${missing} ${missing === 1 ? 'note has' : 'notes have'} no coordinates.`);
  } else {
    say(null);
  }
  keep.hidden = current.readOnly;
  if (!map) {
    list(shown);
    return;
  }
  for (const marker of markers) marker.remove();
  markers = shown.map(({ row, place, colour }) =>
    new maplibregl.Marker({ element: pinElement(row, colour) })
      .setLngLat([place.lng, place.lat])
      .setPopup(popupFor(row))
      .addTo(map!),
  );
  const centre = centreOf(settings['center']);
  const zoom = typeof settings['defaultZoom'] === 'number' ? settings['defaultZoom'] : null;
  const key = JSON.stringify([centre, zoom, shown.map((each) => each.place)]);
  if (key === fitted) return;
  fitted = key;
  if (centre) {
    map.jumpTo({ center: [centre.lng, centre.lat], zoom: zoom ?? 10 });
  } else if (shown.length === 1) {
    map.jumpTo({ center: [shown[0]!.place.lng, shown[0]!.place.lat], zoom: zoom ?? 10 });
  } else if (shown.length > 1) {
    const bounds = new maplibregl.LngLatBounds();
    for (const { place } of shown) bounds.extend([place.lng, place.lat]);
    map.fitBounds(bounds, { padding: 48, maxZoom: zoom ?? 12, animate: false });
  } else {
    map.jumpTo({ center: [0, 20], zoom: zoom ?? 1 });
  }
}

/** Where no map can be drawn: the places as a list, each opening its note. */
function list(shown: ReturnType<typeof pins>): void {
  element.classList.add('listed');
  const items = shown.map(({ row, place }) => {
    const item = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'open';
    open.textContent = row.title || 'Untitled';
    open.addEventListener('click', () => void penmoss.call('baseView.openNote', { id: row.id }));
    const where = document.createElement('span');
    where.className = 'where';
    where.textContent = ` ${centreText(place)}`;
    item.append(open, where);
    return item;
  });
  const ul = document.createElement('ul');
  ul.append(...items);
  element.replaceChildren(ul);
}

function makeMap(): maplibregl.Map | null {
  try {
    const made = new maplibregl.Map({
      container: element,
      style: dark ? STYLES.dark : STYLES.light,
      center: [0, 20],
      zoom: 1,
      attributionControl: { compact: true },
    });
    made.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    // The attribution starts folded to its ⓘ, as MapLibre folds it at the first drag: opened,
    // it covers the bottom of a narrow frame, the note in it too (a Map in a note on a phone).
    made.once('load', () => {
      element.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    });
    // Tiles that don't load (offline): a plain ground, the pins still on it.
    made.on('error', (event) => {
      if (made.isStyleLoaded()) return;
      const message = String(event.error?.message ?? '');
      if (/style|fetch|network|load/i.test(message)) made.setStyle(PLAIN);
    });
    return made;
  } catch {
    return null;
  }
}

keep.addEventListener('click', () => {
  if (!map) return;
  const centre = map.getCenter();
  void penmoss
    .call('baseView.setSettings', {
      settings: {
        center: centreText({ lat: centre.lat, lng: centre.lng }),
        defaultZoom: Math.round(map.getZoom()),
      },
    })
    .then(() => penmoss.call('ui.toast', { text: 'Saved the map’s position', tone: 'done' }));
});

penmoss.on('theme', (theme) => {
  const next = (theme as { dark?: boolean }).dark === true;
  if (next === dark || !map) return;
  dark = next;
  map.setStyle(dark ? STYLES.dark : STYLES.light);
});

penmoss.on('baseView.changed', (data) => {
  state = data as State;
  draw(state);
});

void penmoss.call('baseView.get').then((data) => {
  state = data as State;
  map = makeMap();
  draw(state);
});
