import { currentLocale, localize, msg, t, type Text } from '../i18n';
import type { MessageKey } from '../messages';
import type { ModelDefinition } from './definition';
import { compareModelDefinitions } from './diff.mjs';

type FieldKind = 'parameters' | 'parts';
type Side = 'A' | 'B';
const categories = ['parameters', 'parts', 'motions', 'textures'] as const;
type Category = typeof categories[number];
type Item = ModelDefinition[Category][number];
type Pair = { id: string; a?: Item; b?: Item };
const labels: Record<Category, MessageKey> = {
  parameters: 'parameters', parts: 'parts', motions: 'tapDiagnosticGroup', textures: 'resourceTexture'
};

function description(category: Category, item: Item): Text {
  if ('files' in item) {
    return item.files.length ? () => new Intl.ListFormat(currentLocale(), { type: 'unit' }).format(item.files)
      : msg('noMotions');
  }
  if ('width' in item) return `${item.width} × ${item.height} px`;
  return () => {
    const numbers = new Intl.NumberFormat(currentLocale(), { maximumSignificantDigits: 12 });
    const initial = t('fieldDefault', { value: numbers.format(item.defaultValue) });
    return category === 'parts' ? initial : `${numbers.format(item.min)} – ${numbers.format(item.max)} · ${initial}`;
  };
}

export function createModelComparison<T extends { label: string }>(
  definition: (owner: T) => ModelDefinition, reveal: (owner: T, kind: FieldKind, id: string) => void
) {
  const dialog = document.getElementById('comparison-diff') as HTMLDialogElement;
  const participants = document.getElementById('comparison-diff-pair')!;
  const summary = document.getElementById('comparison-diff-summary')!;
  const results = document.getElementById('comparison-diff-results')!;
  dialog.addEventListener('close', () => {
    if (!dialog.open) results.replaceChildren();
  });

  function side(owner: T, letter: Side, category: Category, id: string, item?: Item) {
    const cell = document.createElement('div');
    cell.className = 'comparison-diff-cell';
    const heading = document.createElement('strong');
    heading.textContent = letter;
    const value = document.createElement('span');
    localize(value, item ? description(category, item) : msg('compareDiffAbsent'));
    cell.append(heading, value);
    if (item && (category === 'parts' || category === 'parameters')) {
      const button = document.createElement('button');
      button.type = 'button';
      localize(button, msg('compareDiffInspect', { side: letter }));
      localize(button, msg('compareDiffInspectField', { side: letter, id }), 'aria-label');
      button.onclick = () => { dialog.close(); reveal(owner, category, id); };
      cell.append(button);
    }
    return cell;
  }

  return {
    open(a: T, b: T) {
      const differences = compareModelDefinitions(definition(a), definition(b));
      const count = categories.reduce((total, category) => total + differences[category].length, 0);
      participants.textContent = `A · ${a.label}　 B · ${b.label}`;
      localize(summary, count ? msg('compareDiffSummary', { count }) : msg('compareDiffNone'));
      results.replaceChildren();
      for (const category of categories) {
        const items: Pair[] = differences[category];
        if (!items.length) continue;
        const section = document.createElement('details');
        const heading = document.createElement('summary');
        localize(heading, () => t('fieldCount', { group: t(labels[category]), count: items.length }));
        section.open = results.childElementCount === 0;
        section.append(heading);
        for (const item of items) {
          const row = document.createElement('div');
          row.className = 'comparison-diff-row';
          const name = document.createElement('strong');
          localize(name, category === 'textures' ? msg('compareDiffTexture', { index: item.id }) : item.id);
          row.append(name, side(a, 'A', category, item.id, item.a), side(b, 'B', category, item.id, item.b));
          section.append(row);
        }
        results.append(section);
      }
      if (!dialog.open) dialog.showModal();
    },
    close() { if (dialog.open) dialog.close(); }
  };
}
