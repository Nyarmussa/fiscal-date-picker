// Data-source loader — reads the fiscal mapping directly from a Tableau
// data source via the Extensions API, no helper worksheet required.
//
// The data source query returns raw row-grain data (one row per fact, often
// millions). We pull all rows (maxRows: 0) and dedupe by date in memory to
// land at one row per distinct date. The fiscal labels carried on each row
// become the source of truth for the engine.

window.DataLoader = (function () {
  'use strict';

  // Collect unique data sources from every worksheet on the dashboard.
  // Returns an array of { dataSource, worksheet } where worksheet is the
  // first sheet that exposed that data source (used as the API entry point).
  async function listDashboardDataSources(dashboard) {
    const seen = new Map(); // id -> { dataSource, worksheet }
    for (const ws of dashboard.worksheets) {
      let sources;
      try {
        sources = await ws.getDataSourcesAsync();
      } catch (e) {
        continue;
      }
      for (const ds of sources) {
        if (!seen.has(ds.id)) {
          seen.set(ds.id, { dataSource: ds, worksheet: ws });
        }
      }
    }
    return Array.from(seen.values());
  }

  async function listLogicalTables(dataSource) {
    try {
      return await dataSource.getLogicalTablesAsync();
    } catch (e) {
      return [];
    }
  }

  // Get column metadata for a logical table by fetching a 1-row preview.
  // Returns array of { fieldName, dataType, index } — the same shape the
  // existing field-mapping logic already consumes.
  async function getTableColumns(dataSource, logicalTableId) {
    try {
      const data = await dataSource.getLogicalTableDataAsync(logicalTableId, {
        maxRows: 1,
        ignoreAliases: false
      });
      return data.columns.map(c => ({
        fieldName: c.fieldName,
        dataType: c.dataType,
        index: c.index
      }));
    } catch (e) {
      return null;
    }
  }

  // Pull all rows for the configured columns, dedupe by date, return raw
  // rows in the shape FiscalEngine.buildIndex expects.
  //
  // mapping: { dateField, fyField, fqField, fmField, fwField }
  async function loadFiscalMapping(dataSource, logicalTableId, mapping) {
    const columnsToInclude = [
      mapping.dateField,
      mapping.fyField,
      mapping.fqField,
      mapping.fmField,
      mapping.fwField
    ].filter(Boolean);

    const data = await dataSource.getLogicalTableDataAsync(logicalTableId, {
      maxRows: 0, // 0 = all rows
      ignoreAliases: false,
      columnsToInclude: columnsToInclude
    });

    const cols = data.columns;
    const colIdx = name => {
      const c = cols.find(c => c.fieldName === name);
      return c ? c.index : -1;
    };
    const iDate = colIdx(mapping.dateField);
    const iFy   = colIdx(mapping.fyField);
    const iFq   = mapping.fqField ? colIdx(mapping.fqField) : -1;
    const iFm   = colIdx(mapping.fmField);
    const iFw   = colIdx(mapping.fwField);

    const missing = [];
    if (iDate < 0) missing.push('Date field "' + mapping.dateField + '"');
    if (iFy < 0)   missing.push('Fiscal Year field "' + mapping.fyField + '"');
    if (iFm < 0)   missing.push('Fiscal Month field "' + mapping.fmField + '"');
    if (iFw < 0)   missing.push('Fiscal Week field "' + mapping.fwField + '"');
    if (mapping.fqField && iFq < 0) missing.push('Fiscal Quarter field "' + mapping.fqField + '"');
    if (missing.length) {
      throw new Error('Missing on data source: ' + missing.join(', '));
    }

    const val = (row, i) => {
      if (i < 0) return null;
      const cell = row[i];
      if (cell == null) return null;
      return cell.nativeValue != null ? cell.nativeValue : cell.value;
    };

    // Dedupe by date key. Date can come back as Date, ISO string, or number;
    // normalize to YYYY-MM-DD for the dedupe key.
    const dateKey = v => {
      if (v == null) return null;
      if (v instanceof Date) {
        return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
      }
      const s = String(v);
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
      return m ? m[0] : s;
    };

    const seen = new Set();
    const raw = [];
    for (const row of data.data) {
      const dv = val(row, iDate);
      const key = dateKey(dv);
      if (key == null) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      raw.push({
        date: dv,
        fiscalYear:    val(row, iFy),
        fiscalQuarter: val(row, iFq),
        fiscalMonth:   val(row, iFm),
        fiscalWeek:    val(row, iFw)
      });
    }
    return { rows: raw, totalRows: data.data.length, distinctDates: raw.length };
  }

  // -------------------- cache compression (RLE) --------------------
  //
  // The deduped fiscal index is one row per date. Fiscal labels are constant
  // across each fiscal week, so the index compresses to ~52 segments/year via
  // run-length encoding. We break a segment whenever any label changes OR a
  // calendar-day gap appears (so missing dates aren't fabricated on expansion).

  function ymd(d) {
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function sameLabels(a, b) {
    return a.fy === b.fy && a.fq === b.fq && a.fm === b.fm && a.fw === b.fw;
  }

  // index: sorted [{ date: Date, fy, fq, fm, fw }] (output of FiscalEngine.buildIndex)
  // Returns compact [{ s, e, fy, fq, fm, fw }] with s/e as 'YYYY-MM-DD'.
  function indexToSegments(index) {
    const segs = [];
    let cur = null;
    let lastDate = null;
    for (const r of index) {
      const isNextDay = lastDate &&
        Math.round((r.date.getTime() - lastDate.getTime()) / 86400000) === 1;
      if (cur && isNextDay && sameLabels(cur, r)) {
        cur.e = ymd(r.date);
      } else {
        if (cur) segs.push(cur);
        cur = { s: ymd(r.date), e: ymd(r.date), fy: r.fy, fq: r.fq, fm: r.fm, fw: r.fw };
      }
      lastDate = r.date;
    }
    if (cur) segs.push(cur);
    return segs;
  }

  // Expand segments back into raw rows in the shape FiscalEngine.buildIndex
  // consumes (date as 'YYYY-MM-DD' string; labels carried through).
  function segmentsToRows(segments) {
    const rows = [];
    for (const seg of segments || []) {
      const start = parseYmd(seg.s);
      const end = parseYmd(seg.e);
      if (!start || !end) continue;
      const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      while (cursor <= end) {
        rows.push({
          date: ymd(cursor),
          fiscalYear:    seg.fy,
          fiscalQuarter: seg.fq,
          fiscalMonth:   seg.fm,
          fiscalWeek:    seg.fw
        });
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    return rows;
  }

  return {
    listDashboardDataSources,
    listLogicalTables,
    getTableColumns,
    loadFiscalMapping,
    indexToSegments,
    segmentsToRows
  };
})();
