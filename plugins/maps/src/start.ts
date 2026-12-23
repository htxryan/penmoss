/**
 * Map view controller (PEN-376, PEN-410): separated from Vite CSS/worker entry (`map.ts`) so
 * contract tests can drive it directly against the real `baseViewApi()` host handlers.
 */
import type { BaseViewRow, BaseViewState, PenmossFrame } from '@penmoss/core/plugin-api';
import * as maplibregl from 'maplibre-gl';
import { centreOf, centreText, colourOf, placeOf, type Place } from './coordinates';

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

/** A row's value for a view key's property (`note.coordinates`, `coordinates`, `formula.place`). */
function valueOf(row: BaseViewRow, property: unknown): unknown {
  if (typeof property !== 'string' || property === '') return undefined;
  const bare = property.startsWith('note.') ? property.slice(5) : property;
  return row.values[property] ?? row.values[bare] ?? row.values[`note.${bare}`];
}

function pins(current: BaseViewState): { row: BaseViewRow; place: Place; colour: string | null }[] {
  const settings = current.view.settings;
  return current.rows.flatMap((row) => {
    const place = placeOf(valueOf(row, settings['coordinates']));
    return place ? [{ row, place, colour: colourOf(valueOf(row, settings['markerColor'])) }] : [];
  });
}

export interface StartMapOptions {
  /** Override map creation in headless tests without WebGL. */
  readonly createMap?: (container: HTMLElement, dark: boolean) => maplibregl.Map | null;
}

export async function startMap(
  penmoss: PenmossFrame,
  doc: Document = document,
  options: StartMapOptions = {},
): Promise<void> {
  const element = doc.getElementById('map')!;
  const note = doc.getElementById('note')!;
  const keep = doc.getElementById('keep') as HTMLButtonElement;

  let state: BaseViewState | null = null;
  let map: maplibregl.Map | null = null;
  let markers: maplibregl.Marker[] = [];
  /** The pins' places last fitted to, so new rows don't move a map someone has moved. */
  let fitted = '';
  let dark = penmoss.theme?.dark === true;
  doc.documentElement.toggleAttribute('data-dark', dark);

  function say(text: string | null): void {
    note.hidden = text === null;
    note.textContent = text ?? '';
  }

  function pinElement(row: BaseViewRow, colour: string | null): HTMLElement {
    const pin = doc.createElement('button');
    pin.type = 'button';
    pin.className = 'pin';
    pin.setAttribute('aria-label', row.title || 'Untitled');
    pin.dataset['note'] = row.id;
    if (colour) pin.style.setProperty('--pin', colour);
    return pin;
  }

  function popupFor(row: BaseViewRow): maplibregl.Popup {
    const open = doc.createElement('button');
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

  /** Where no map can be drawn: the places as a list, each opening its note. */
  function list(shown: ReturnType<typeof pins>): void {
    element.classList.add('listed');
    const items = shown.map(({ row, place }) => {
      const item = doc.createElement('li');
      const open = doc.createElement('button');
      open.type = 'button';
      open.className = 'open';
      open.textContent = row.title || 'Untitled';
      open.addEventListener('click', () => void penmoss.call('baseView.openNote', { id: row.id }));
      const where = doc.createElement('span');
      where.className = 'where';
      where.textContent = ` ${centreText(place)}`;
      item.append(open, where);
      return item;
    });
    const ul = doc.createElement('ul');
    ul.append(...items);
    element.replaceChildren(ul);
  }

  function draw(current: BaseViewState): void {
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

  function defaultMakeMap(): maplibregl.Map | null {
    try {
      const made = new maplibregl.Map({
        container: element,
        style: dark ? STYLES.dark : STYLES.light,
        center: [0, 20],
        zoom: 1,
        attributionControl: { compact: true },
      });
      made.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      made.once('load', () => {
        element
          .querySelector('.maplibregl-ctrl-attrib')
          ?.classList.remove('maplibregl-compact-show');
      });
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
    doc.documentElement.toggleAttribute('data-dark', dark);
    map.setStyle(dark ? STYLES.dark : STYLES.light);
  });

  penmoss.on('baseView.changed', (data) => {
    state = data as BaseViewState;
    draw(state);
  });

  const data = await penmoss.call('baseView.get');
  state = data as BaseViewState;
  map = options.createMap ? options.createMap(element, dark) : defaultMakeMap();
  draw(state);
}
