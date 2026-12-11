import { currentLocale, localize, msg, t, type Text } from '../../i18n';
import type { MessageKey } from '../../messages';

let locale = '';
let formatter: Intl.NumberFormat;
export function number(value: number | null) {
  if (value === null) return '—';
  if (locale !== currentLocale()) {
    locale = currentLocale();
    formatter = new Intl.NumberFormat(locale, { maximumSignificantDigits: 12 });
  }
  return formatter.format(value);
}

export function physicsTable<Row>(title: MessageKey, columns: [MessageKey, (row: Row, index: number) => Text][],
  rows: Row[]) {
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  localize(heading, msg(title));
  section.append(heading);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'control-note';
    localize(empty, msg('physicsNoEntries'));
    section.append(empty);
    return section;
  }
  const wrapper = document.createElement('div');
  wrapper.className = 'physics-table-scroll';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  localize(wrapper, msg(title), 'aria-label');
  const table = document.createElement('table');
  table.className = 'physics-table';
  localize(table, msg(title), 'aria-label');
  const header = table.createTHead().insertRow();
  for (const [label] of columns) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    localize(cell, msg(label));
    header.append(cell);
  }
  const body = table.createTBody();
  wrapper.append(table);
  section.append(wrapper);
  const pageSize = 40;
  let offset = 0;
  const pager = document.createElement('div');
  pager.className = 'control-row physics-table-pages';
  const previous = document.createElement('button');
  const next = document.createElement('button');
  previous.type = next.type = 'button';
  localize(previous, msg('physicsPreviousPage'));
  localize(next, msg('physicsNextPage'));
  const status = document.createElement('output');
  pager.append(previous, status, next);
  if (rows.length > pageSize) section.append(pager);
  function render() {
    const end = Math.min(offset + pageSize, rows.length);
    body.replaceChildren();
    for (let index = offset; index < end; index++) {
      const row = body.insertRow();
      for (const [, read] of columns) localize(row.insertCell(), read(rows[index], index));
    }
    previous.disabled = !offset;
    next.disabled = end === rows.length;
    localize(status, () => `${number(offset + 1)}–${number(end)} / ${number(rows.length)}`);
  }
  previous.onclick = () => { offset -= pageSize; render(); };
  next.onclick = () => { offset += pageSize; render(); };
  render();
  return section;
}

export const flag = (reflect: boolean | null) => () =>
  reflect === null ? '—' : t(reflect ? 'physicsReflectYes' : 'physicsReflectNo');
