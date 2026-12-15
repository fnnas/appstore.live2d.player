export function showDataTree(documentData: object, target: HTMLDivElement) {
  let nodes = 0;
  const list = document.createElement('ul');
  list.className = 'project-tree';
  function fill(parent: HTMLUListElement, data: object, depth: number) {
    if (depth > 32) throw Error('too-large');
    for (const [name, value] of Object.entries(data)) {
      if (++nodes > 20000) throw Error('too-large');
      const row = document.createElement('li');
      if (value && typeof value === 'object') {
        const section = document.createElement('details');
        section.open = depth === 0;
        const summary = document.createElement('summary');
        summary.textContent = name;
        const children = document.createElement('ul');
        fill(children, value, depth + 1);
        section.append(summary, children);
        row.append(section);
      } else {
        const key = document.createElement('strong');
        key.textContent = name;
        const scalar = document.createElement('code');
        scalar.textContent = JSON.stringify(value);
        row.append(key, scalar);
      }
      parent.append(row);
    }
  }
  fill(list, documentData, 0);
  target.append(list);
  return list;
}
