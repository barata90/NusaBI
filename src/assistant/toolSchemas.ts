import type { AgentPermissions } from './contract.js';

/**
 * Definisi alat agen (Sub-fase 3E), dipakai server untuk menyusun daftar alat setiap penyedia dan oleh
 * browser untuk memeriksa argumen sebelum alat dijalankan.
 *
 * Skema mengikuti subset *strict tool use* Anthropic: setiap objek tertutup (`additionalProperties: false`)
 * dan setiap properti wajib. Nilai "tidak diubah" ditulis sebagai string kosong, angka 0, atau nilai enum
 * `keep`, tanpa `anyOf`/null, sehingga skema yang sama juga dapat dipakai penyedia Chat Completions yang
 * tidak menegakkan skema (DeepSeek tanpa endpoint beta, model gratis OpenRouter).
 *
 * Deskripsi ditulis dalam bahasa Inggris dan stabil (tanpa data laporan), sehingga daftar alat ikut
 * di-*cache* bersama instruksi sistem.
 */

export const AGENT_TOOL_NAMES = [
  'get_report',
  'get_model',
  'check_measure',
  'find_values',
  'query',
  'build_dashboard',
  'create_relationship',
  'create_measure',
  'update_measure',
  'delete_measure',
  'add_page',
  'add_visual',
  'update_visual',
  'delete_visual',
  'add_filter',
  'remove_filter',
  'arrange_page',
  'set_theme',
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const isAgentToolName = (v: unknown): v is AgentToolName => typeof v === 'string' && (AGENT_TOOL_NAMES as readonly string[]).includes(v);

/** Jenis visual yang dapat dibuat agen (tanpa tombol, teks, dan visual yang bergantung pada tabel berbentuk khusus). */
export const AGENT_VISUALS = ['card', 'kpi', 'bar', 'column', 'line', 'area', 'pie', 'scatter', 'table', 'matrix', 'slicer', 'waterfall', 'funnel', 'gauge', 'treemap', 'heatmap', 'insight', 'map', 'calendar', 'multiples', 'breakdown', 'drivers', 'compare', 'cohort', 'groups'] as const;
export type AgentVisualType = (typeof AGENT_VISUALS)[number];

/** Sumur field semua visual di atas (harus sama dengan WellId yang dipakai VISUALS; diperiksa test). */
export const AGENT_WELLS = ['values', 'axis', 'legend', 'tooltips', 'category', 'details', 'x', 'y', 'size', 'target', 'trend', 'columns', 'rows', 'field', 'group', 'min', 'max', 'location', 'when', 'start'] as const;

/** Palet yang dapat dipilih agen (harus sama dengan PALETTE_IDS; diperiksa test). */
export const AGENT_PALETTES = ['standar', 'laut', 'senja', 'hutan', 'cetak', 'jalur', 'periksa', 'lencana', 'doha'] as const;

export const MEASURE_FORMATS = ['auto', 'number', 'currency', 'percent'] as const;
export type MeasureFormatChoice = (typeof MEASURE_FORMATS)[number];

export const DATE_PARTS = ['none', 'year', 'quarter', 'month', 'day'] as const;
export type DatePartChoice = (typeof DATE_PARTS)[number];

export const FILTER_KINDS = ['include', 'exclude', 'range', 'top', 'bottom'] as const;
export const FILTER_SCOPES = ['report', 'page', 'visual'] as const;
export const SORT_CHOICES = ['keep', 'valueDesc', 'valueAsc', 'axisAsc', 'axisDesc'] as const;
export const STACKING_CHOICES = ['keep', 'clustered', 'stacked', 'percent'] as const;
export const TOGGLE_CHOICES = ['keep', 'on', 'off'] as const;
export const QUERY_SORTS = ['value_desc', 'value_asc', 'group_asc'] as const;

/** Batas argumen yang diperiksa browser (skema strict tidak mendukung batas angka atau panjang). */
export const TOOL_LIMITS = {
  queryMeasures: 4,
  queryGroups: 3,
  queryRows: 100,
  findValues: 20,
  fields: 16,
  filterValues: 50,
  rows: 12,
} as const;

type Schema = Record<string, unknown>;

export interface AgentToolDef {
  name: AgentToolName;
  description: string;
  input_schema: Schema;
  /** Hanya ditawarkan bila izin ini diberikan pengguna. */
  requires?: keyof AgentPermissions;
}

const str = (description: string): Schema => ({ type: 'string', description });
const int = (description: string): Schema => ({ type: 'integer', description });
const bool = (description: string): Schema => ({ type: 'boolean', description });
const oneOf = (values: readonly string[], description: string): Schema => ({ type: 'string', enum: [...values], description });
const list = (items: Schema, description: string): Schema => ({ type: 'array', items, description });

function object(properties: Record<string, Schema>): Schema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

const COLUMN_REF = "Column reference written Table[column], or 'Table Name'[column] when the table name has spaces or symbols.";

const fieldItem = object({
  well: oneOf(AGENT_WELLS, 'Field well of the visual type (see add_visual).'),
  field: str(`${COLUMN_REF} Or a measure written [Measure Name].`),
  date_part: oneOf(DATE_PARTS, 'Date part of a date column without a date table; "none" otherwise.'),
});

const groupItem = object({
  column: str(COLUMN_REF),
  date_part: oneOf(DATE_PARTS, 'Date part for a date column; "none" otherwise.'),
});

export const AGENT_TOOLS: readonly AgentToolDef[] = [
  {
    name: 'get_report',
    description:
      'Read the current report structure: pages with their ids, the active page, every visual (id, type, title, grid position, fields) and every filter card (id, column, condition) at report, page and visual level. Contains no data values. Call it before changing existing pages or visuals, and again when the user says they changed the report.',
    input_schema: object({}),
  },
  {
    name: 'get_model',
    description:
      'Read the current data model in the same format as the <model> block: tables, columns, relationships and measures, including measures created in this conversation. Contains no data rows.',
    input_schema: object({}),
  },
  {
    name: 'check_measure',
    description:
      'Compile a measure expression against the model without saving it. Returns the result type or the compiler error, and warnings for text literals that do not exist in their column. When the user allowed aggregate results, also returns the total over all data without report filters.',
    input_schema: object({
      expression: str('Measure expression in the NusaBI measure language.'),
      table: str('Home table name: the table whose rows the expression aggregates.'),
    }),
  },
  {
    name: 'find_values',
    description:
      'Check how text values are spelled in the data. For each value: whether it exists in the column, its spelling when it differs only in letter case, or another text column that contains it. Use it before filtering on a text value the user typed. Returns only the values you ask about.',
    input_schema: object({
      column: str(COLUMN_REF),
      values: list({ type: 'string' }, 'Values to look up, at most 20.'),
    }),
  },
  {
    name: 'query',
    requires: 'aggregates',
    description:
      'Compute aggregate results over all data (report and page filters are not applied): up to 4 measures grouped by up to 3 columns, at most 100 rows. Each measure is an existing measure written [Name] or a measure expression. Use it to answer questions with numbers; quote only numbers that this tool returned.',
    input_schema: object({
      measures: list({ type: 'string' }, 'Existing measures written [Name], or measure expressions.'),
      group_by: list(groupItem, 'Grouping columns; empty for a single total row.'),
      sort: oneOf(QUERY_SORTS, 'Row order: by the first measure (descending or ascending) or by the first grouping column.'),
      limit: int('Maximum rows, 1 to 100.'),
    }),
  },
  {
    name: 'build_dashboard',
    description:
      'Build a complete, laid-out dashboard from one request with the design engine of the app. In one call it connects the tables whose keys match, adds a date table, writes the measures (with last-year comparisons, ratios and targets when the data has them), picks a chart for every question, lays out one or more pages with headline numbers, filters and written findings, and sets the colours. Put the whole wish in `request`, in English or Indonesian: measures, breakdowns, periods, comparisons, forecasts, chart types, filters and audience; name columns and tables as the model spells them, and write a relationship the user describes as "connect Table[column] to Table[column]". Returns the pages, visuals and measures it made and notes about anything it left out. Use it first for every request to build a dashboard, report, page or overview; then refine with the other tools.',
    input_schema: object({
      request: str('The complete request in one to four sentences.'),
      placement: oneOf(['new_pages', 'below_active_page'], '"new_pages" for a dashboard of its own, "below_active_page" to add charts under the open page.'),
    }),
  },
  {
    name: 'create_relationship',
    description:
      'Connect two tables. `many` is the key column of the table with many rows per key (usually facts), `one` is the matching column with unique values (a dimension or a date table). Checks types, duplicate keys and unmatched rows against the data first and returns what it found; nothing is created when the keys do not fit.',
    input_schema: object({
      many: str(`${COLUMN_REF} The many side.`),
      one: str(`${COLUMN_REF} The one side.`),
    }),
  },
  {
    name: 'create_measure',
    description:
      'Create a new measure in the model. The expression is compiled first and text literals are looked up in the data; on any problem nothing is created and the problem is returned. The total value is computed in the browser and shown to the user.',
    input_schema: object({
      name: str('New measure name, different from every existing measure name (case-insensitive), in the user language.'),
      expression: str('Measure expression in the NusaBI measure language.'),
      table: str('Home table name: the table whose rows the measure aggregates, usually the fact table.'),
      format: oneOf(MEASURE_FORMATS, '"currency" for money when related measures use currency, "percent" for ratios and growth, "number" for counts, otherwise "auto".'),
      description: str('One short sentence in the user language, or "".'),
    }),
  },
  {
    name: 'update_measure',
    description:
      'Change a measure: name, expression, format or description. Every visual that uses the measure changes with it. Changing a measure that existed before this conversation asks the user for approval.',
    input_schema: object({
      name: str('Current measure name.'),
      new_name: str('New name, or "" to keep.'),
      expression: str('New expression, or "" to keep.'),
      format: oneOf(['keep', ...MEASURE_FORMATS], 'New format, or "keep".'),
      description: str('New description, or "" to keep.'),
    }),
  },
  {
    name: 'delete_measure',
    description:
      'Delete a measure and remove it from every visual that uses it. Deleting a measure that existed before this conversation asks the user for approval.',
    input_schema: object({ name: str('Measure name.') }),
  },
  {
    name: 'add_page',
    description: 'Add a new empty page at the end of the report and make it the active page. Returns the page id.',
    input_schema: object({ name: str('Short page name in the user language.') }),
  },
  {
    name: 'add_visual',
    description: [
      'Add a visual to a page and make that page active. Returns the visual id and its grid position. The page grid is 24 columns wide; new visuals flow left to right, then down. Use arrange_page afterwards to lay out a whole page.',
      'Wells per type (* = required, (n) = maximum fields; c = column, m = measure):',
      'card: values* m(1). kpi: values* m(1), target m(1), trend c(1).',
      'bar, column, line, area: axis* c(4, drill hierarchy), legend c(1), values* m, tooltips m.',
      'pie: category* c(4), values* m(1), tooltips m. treemap and funnel: category* c(4), values* m(1), tooltips m.',
      'scatter: details* c(1), legend c(1), x* m(1), y* m(1), size m(1).',
      'table: columns* c, values m. matrix: rows* c(4), columns c(2), values* m.',
      'slicer: field* c(1). waterfall: category* c(4), group c(1), values* m(1), tooltips m.',
      'gauge: values* m(1), min m(1), max m(1), target m(1). heatmap: rows* c(4), columns* c(1), values* m(1), tooltips m.',
      'insight (automatic explanation of the latest change of a measure over time): values* m(1), axis c(1) (time), category c(6) (dimensions to explain with).',
      'map (countries of the world, built in): location* c(1) with country names or ISO codes, values* m(1). calendar (one square per day): when* c(1) a date column, values* m(1).',
      'multiples (the same small chart for every group): group* c(1), axis* c(1), values* m(2). breakdown (split a total step by step): values* m(1), category* c(8).',
      'drivers (which factors go with an outcome): values* m(1) events, size m(1) out of, category* c(8). compare (groups with confidence intervals): group* c(1), values* m(1), size m(1).',
      'cohort (who comes back): details c(1) person, when* c(1) date, start c(1), values m(1). groups (clusters of similar entities): details* c(1), values* m(6).',
      '"line" or "column" for trends over time, "bar" for ranking categories, "pie" only for shares of a whole with few categories, "card" for a single number, "table" or "matrix" for detail.',
    ].join('\n'),
    input_schema: object({
      page_id: str('Page id from get_report or add_page.'),
      type: oneOf(AGENT_VISUALS, 'Visual type.'),
      title: str('Short title in the user language.'),
      fields: list(fieldItem, 'Fields in well order; for hierarchies list the columns from top to bottom level.'),
      width: int('Width in grid columns (1 to 24), or 0 for the default of the type.'),
      height: int('Height in grid rows (2 to 40, one row is about 30 pixels), or 0 for the default of the type.'),
    }),
  },
  {
    name: 'update_visual',
    description: 'Change an existing visual: type (the fields move to the matching wells), title, fields (replaces all fields when replace_fields is true) and common options. Options that do not apply to the visual type are rejected.',
    input_schema: object({
      visual_id: str('Visual id from get_report or add_visual.'),
      type: oneOf(['keep', ...AGENT_VISUALS], 'New visual type, or "keep".'),
      title: str('New title, or "" to keep.'),
      replace_fields: bool('true to replace all fields with `fields`; false to keep the current fields.'),
      fields: list(fieldItem, 'New fields when replace_fields is true; otherwise [].'),
      legend: oneOf(TOGGLE_CHOICES, 'Show the legend (charts with a legend well or pie).'),
      data_labels: oneOf(TOGGLE_CHOICES, 'Show data labels (bar, column, line, area, pie, waterfall, funnel, treemap).'),
      sort: oneOf(SORT_CHOICES, 'Category order (bar, column, line, area, pie).'),
      stacking: oneOf(STACKING_CHOICES, 'Series stacking (bar, column, area).'),
      forecast: oneOf(TOGGLE_CHOICES, 'Forecast of the first measure with automatic model selection (line, area with a date axis).'),
      anomaly: oneOf(TOGGLE_CHOICES, 'Anomaly detection band on the first measure (line, area).'),
    }),
  },
  {
    name: 'delete_visual',
    description: 'Delete a visual. Deleting a visual that existed before this conversation asks the user for approval.',
    input_schema: object({ visual_id: str('Visual id.') }),
  },
  {
    name: 'add_filter',
    description:
      'Add a filter card at report level (all pages), page level or visual level. include/exclude keep or drop listed values; range keeps values between min and max (numbers, or dates written YYYY-MM-DD; "" for an open bound); top/bottom (visual level only) keep the n categories with the highest or lowest value of a measure. Text values must match the data exactly; check them with find_values. Returns the filter id.',
    input_schema: object({
      scope: oneOf(FILTER_SCOPES, 'Filter level.'),
      target_id: str('Page id for scope "page", visual id for scope "visual", "" for scope "report".'),
      column: str(COLUMN_REF),
      date_part: oneOf(DATE_PARTS, 'Filter on a part of a date column (year, quarter, month, day), or "none".'),
      kind: oneOf(FILTER_KINDS, 'Filter kind.'),
      values: list({ type: 'string' }, 'Values for include/exclude (numbers as digits); [] for other kinds.'),
      min: str('Lower bound for range, or "".'),
      max: str('Upper bound for range, or "".'),
      n: int('Number of categories for top/bottom; 0 for other kinds.'),
      by_measure: str('Measure written [Name] that ranks categories for top/bottom; "" for other kinds.'),
    }),
  },
  {
    name: 'remove_filter',
    description: 'Remove a filter card by id. Removing a filter that existed before this conversation asks the user for approval.',
    input_schema: object({ filter_id: str('Filter id from get_report or add_filter.') }),
  },
  {
    name: 'arrange_page',
    description:
      'Lay out a page as rows. Each row lists visual ids from left to right and gets the full 24-column width split evenly; height is in grid rows (0 uses the tallest default height of the row). Visuals of the page that are not listed keep their size and move below the rows.',
    input_schema: object({
      page_id: str('Page id.'),
      rows: list(
        object({
          visual_ids: list({ type: 'string' }, 'Visual ids from left to right, at most 6.'),
          height: int('Row height in grid rows (2 to 40), or 0 for the default.'),
        }),
        'Rows from top to bottom.',
      ),
    }),
  },
  {
    name: 'set_theme',
    description: 'Set light or dark mode and the colour palette of the whole report.',
    input_schema: object({
      mode: oneOf(['keep', 'light', 'dark'], 'Light or dark, or "keep".'),
      palette: oneOf(['keep', ...AGENT_PALETTES], 'Palette, or "keep": standar (blue and orange), laut (ocean blues), senja (dusk, warm), hutan (forest greens), cetak (print proof), jalur (transit lines), periksa (audit), lencana (badge), doha.'),
    }),
  },
];

/** Alat yang ditawarkan untuk izin percakapan; urutan tetap agar awalan permintaan dapat di-*cache*. */
export function agentTools(permissions: AgentPermissions): AgentToolDef[] {
  return AGENT_TOOLS.filter((t) => !t.requires || permissions[t.requires]);
}
