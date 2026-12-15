import { showDataTree } from '../data-tree';

export function showParameterController(bytes: ArrayBuffer, target: HTMLDivElement) {
  let documentData: unknown;
  try {
    documentData = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('invalid-project');
  }
  if (!documentData || typeof documentData !== 'object') throw Error('invalid-project');

  showDataTree(documentData, target);
}
