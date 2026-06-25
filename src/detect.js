// Detection helpers for the first-time setup wizard and the configure
// dialog's smart defaults. All matching is name-based + fuzzy: we never
// invent IDs or guess at types beyond what the API tells us.
//
// Each role has multiple patterns with explicit scores. An exact-match
// anchored pattern (e.g. /^date$/i) scores higher than a substring pattern,
// so a column called "Date" wins over "update_date" even if "update_date"
// comes first in the column list.

window.Detect = (function () {
  'use strict';

  const PATTERN_GROUPS = {
    date: [
      { re: /^date$/i, score: 100 },
      { re: /^transaction.?date$|^order.?date$|^sale.?date$|^business.?date$/i, score: 60 },
      { re: /transaction.?date|order.?date|sale.?date/i, score: 30 }
    ],
    year: [
      { re: /^(fiscal[\s_-]?year|fy)$/i, score: 100 },
      { re: /^fy[\s_-]?year$/i, score: 80 },
      { re: /fiscal.?year/i, score: 50 }
    ],
    quarter: [
      { re: /^(fiscal[\s_-]?quarter|fq)$/i, score: 100 },
      { re: /^fy[\s_-]?quarter$/i, score: 80 },
      { re: /fiscal.?quarter/i, score: 50 }
    ],
    month: [
      { re: /^(fiscal[\s_-]?month|fiscal[\s_-]?period|fm)$/i, score: 100 },
      { re: /^fy[\s_-]?(month|period)$/i, score: 80 },
      { re: /fiscal.?month|fiscal.?period/i, score: 50 }
    ],
    week: [
      { re: /^(fiscal[\s_-]?week|fw)$/i, score: 100 },
      { re: /^fy[\s_-]?week$/i, score: 80 },
      { re: /fiscal.?week/i, score: 50 }
    ],
    start: [
      { re: /^start.?date$/i, score: 100 },
      { re: /^(begin|from).?date$/i, score: 70 },
      { re: /^(begin|from)$/i, score: 50 }
    ],
    end: [
      { re: /^end.?date$/i, score: 100 },
      { re: /^(finish|thru|through).?date$/i, score: 70 },
      { re: /^(finish|to|thru|through)$/i, score: 50 }
    ]
  };

  // Back-compat: expose old PATTERNS shape as a flat regex per role.
  // (Some legacy callers might use it; keeps the surface stable.)
  const PATTERNS = {};
  for (const role of Object.keys(PATTERN_GROUPS)) {
    PATTERNS[role] = new RegExp(
      PATTERN_GROUPS[role].map(g => g.re.source).join('|'),
      'i'
    );
  }

  function isDateParam(p) {
    return p && /^date(time)?$/i.test(p.dataType);
  }

  function scoreName(name, role) {
    const groups = PATTERN_GROUPS[role];
    if (!groups || !name) return 0;
    let best = 0;
    for (const g of groups) {
      if (g.re.test(name)) {
        if (g.score > best) best = g.score;
      }
    }
    return best;
  }

  // Pick the highest-scoring Date-type parameter for the given role.
  // Returns null when nothing scores above zero.
  function findDateParameter(parameters, role) {
    const dateParams = parameters.filter(isDateParam);
    if (!dateParams.length) return null;
    let best = null, bestScore = 0;
    for (const p of dateParams) {
      const s = scoreName(p.name, role);
      if (s > bestScore) { best = p; bestScore = s; }
    }
    return best;
  }

  // Returns the highest-scoring column for the role; null if no positive score.
  function findField(columns, role) {
    if (!columns || !columns.length) return null;
    let best = null, bestScore = 0;
    for (const c of columns) {
      const s = scoreName(c.fieldName, role);
      if (s > bestScore) { best = c; bestScore = s; }
    }
    return best;
  }

  async function getColumns(worksheet) {
    try {
      const data = await worksheet.getSummaryDataAsync({ maxRows: 1, ignoreSelection: true });
      return data.columns;
    } catch (e) {
      return null;
    }
  }

  function scoreColumns(columns) {
    const mapping = {
      date: findField(columns, 'date'),
      fy:   findField(columns, 'year'),
      fq:   findField(columns, 'quarter'),
      fm:   findField(columns, 'month'),
      fw:   findField(columns, 'week')
    };
    let score = 0;
    if (mapping.date) score += 4;
    if (mapping.fy)   score += 2;
    if (mapping.fm)   score += 2;
    if (mapping.fw)   score += 2;
    if (mapping.fq)   score += 1;
    return { score, mapping };
  }

  // Scan every data source on the dashboard, look inside each logical table,
  // and return the best (dataSource, logicalTable) pair for the fiscal mapping.
  async function findFiscalDataSource(dashboard) {
    const entries = await DataLoader.listDashboardDataSources(dashboard);
    let best = null;
    for (const { dataSource } of entries) {
      const tables = await DataLoader.listLogicalTables(dataSource);
      for (const table of tables) {
        const cols = await DataLoader.getTableColumns(dataSource, table.id);
        if (!cols) continue;
        const { score, mapping } = scoreColumns(cols);
        const ready = !!(mapping.date && mapping.fy && mapping.fm && mapping.fw);
        const entry = { dataSource, logicalTable: table, columns: cols, mapping, score, ready };
        if (!best || entry.score > best.score) best = entry;
      }
    }
    return best;
  }

  async function audit(dashboard) {
    const parameters = await dashboard.getParametersAsync();
    const dateParams = parameters.filter(isDateParam);
    const start = findDateParameter(parameters, 'start');
    const end   = findDateParameter(parameters, 'end');
    const source = await findFiscalDataSource(dashboard);

    return {
      parameters,
      dateParamCount: dateParams.length,
      start,
      end,
      source
    };
  }

  return {
    isDateParam,
    findDateParameter,
    findField,
    findFiscalDataSource,
    audit,
    PATTERNS,
    PATTERN_GROUPS,
    scoreName
  };
})();
