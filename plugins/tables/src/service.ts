/**
 * Advanced Tables' service (PEN-364): Sort Column Ascending, Sort Column Descending and Evaluate
 * Formulas, each on the table the caret is in. It reaches nothing else.
 */
import { penmoss } from './penmoss';
import { evaluate, sortRows, type Table } from './tables';

const tableOf = (data: unknown) => (data as { readonly table: Table }).table;

const sort = (descending: boolean) => (data: unknown) => {
  const table = tableOf(data);
  return { table: { rows: sortRows(table.rows, table.cursor.column, descending) } };
};

penmoss.editor.onAction('sort-asc', sort(false));
penmoss.editor.onAction('sort-desc', sort(true));
penmoss.editor.onAction('formulas', (data) => ({ table: { rows: evaluate(tableOf(data)) } }));
