(function () {
  'use strict';

  const els = {
    status: document.getElementById('status'),
    form: document.getElementById('form'),
    dataSource: document.getElementById('dataSource'),
    logicalTable: document.getElementById('logicalTable'),
    dateField: document.getElementById('dateField'),
    fyField: document.getElementById('fyField'),
    fqField: document.getElementById('fqField'),
    fmField: document.getElementById('fmField'),
    fwField: document.getElementById('fwField'),
    startParam: document.getElementById('startParam'),
    endParam: document.getElementById('endParam'),
    comparisonStartParam: document.getElementById('comparisonStartParam'),
    comparisonEndParam: document.getElementById('comparisonEndParam'),
    error: document.getElementById('error'),
    cancel: document.getElementById('cancel'),
    save: document.getElementById('save')
  };

  const FIELD_SELECTS = [els.dateField, els.fyField, els.fqField, els.fmField, els.fwField];

  // In-memory caches for the open dialog. We keep API objects around because
  // they're cheap to look up but expensive to re-fetch.
  const cache = {
    sources: [],          // [{ dataSource, worksheet }]
    tablesById: new Map(), // dataSource.id -> [LogicalTable]
    columnsByKey: new Map() // `${dsId}|${tableId}` -> [{fieldName, dataType, index}]
  };

  function showStatus(text, cls) {
    els.status.textContent = text;
    els.status.className = 'status' + (cls ? ' ' + cls : '');
    els.status.hidden = false;
  }
  function hideStatus() { els.status.hidden = true; }

  function showError(text) {
    els.error.textContent = text;
    els.error.hidden = false;
  }
  function clearError() { els.error.hidden = true; els.error.textContent = ''; }

  function option(value, label, selected) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    if (selected) o.selected = true;
    return o;
  }

  function fillDataSourceOptions(entries, selectedId) {
    els.dataSource.innerHTML = '';
    els.dataSource.appendChild(option('', '— Select a data source —'));
    for (const { dataSource } of entries) {
      els.dataSource.appendChild(option(dataSource.id, dataSource.name, dataSource.id === selectedId));
    }
  }

  function fillLogicalTableOptions(tables, selectedId) {
    els.logicalTable.innerHTML = '';
    els.logicalTable.appendChild(option('', '— Select a logical table —'));
    for (const t of tables) {
      els.logicalTable.appendChild(option(t.id, t.caption || t.id, t.id === selectedId));
    }
  }

  function fillFieldOptions(columns, selected) {
    for (const sel of FIELD_SELECTS) {
      sel.innerHTML = '';
      const placeholder = (sel === els.fqField) ? '— None —' : '— Select a field —';
      sel.appendChild(option('', placeholder));
      for (const c of columns) {
        sel.appendChild(option(c.fieldName, c.fieldName + ' (' + c.dataType + ')'));
      }
    }
    if (selected) {
      els.dateField.value = selected.dateField || '';
      els.fyField.value = selected.fyField || '';
      els.fqField.value = selected.fqField || '';
      els.fmField.value = selected.fmField || '';
      els.fwField.value = selected.fwField || '';
    }
  }

  function fillParameterOptions(params, selected) {
    for (const sel of [els.startParam, els.endParam, els.comparisonStartParam, els.comparisonEndParam]) {
      sel.innerHTML = '';
      const isOptional = (sel === els.comparisonStartParam || sel === els.comparisonEndParam);
      const placeholder = isOptional ? '— None —' : '— Select a parameter —';
      sel.appendChild(option('', placeholder));
      for (const p of params) {
        sel.appendChild(option(p.name, p.name + ' (' + p.dataType + ')'));
      }
    }
    if (selected) {
      els.startParam.value           = selected.startParam || '';
      els.endParam.value             = selected.endParam || '';
      els.comparisonStartParam.value = selected.comparisonStartParam || '';
      els.comparisonEndParam.value   = selected.comparisonEndParam || '';
    }
  }

  async function getTables(dataSource) {
    let tables = cache.tablesById.get(dataSource.id);
    if (!tables) {
      tables = await DataLoader.listLogicalTables(dataSource);
      cache.tablesById.set(dataSource.id, tables);
    }
    return tables;
  }

  async function getColumns(dataSource, tableId) {
    const key = dataSource.id + '|' + tableId;
    let cols = cache.columnsByKey.get(key);
    if (!cols) {
      cols = await DataLoader.getTableColumns(dataSource, tableId) || [];
      cache.columnsByKey.set(key, cols);
    }
    return cols;
  }

  function findEntry(dataSourceId) {
    return cache.sources.find(e => e.dataSource.id === dataSourceId);
  }

  async function onDataSourceChange() {
    clearError();
    const dsId = els.dataSource.value;
    if (!dsId) {
      fillLogicalTableOptions([]);
      fillFieldOptions([], null);
      return;
    }
    const entry = findEntry(dsId);
    if (!entry) return;
    try {
      const tables = await getTables(entry.dataSource);
      fillLogicalTableOptions(tables);
      // Auto-pick if exactly one logical table.
      if (tables.length === 1) {
        els.logicalTable.value = tables[0].id;
        await onLogicalTableChange();
      } else {
        fillFieldOptions([], null);
      }
    } catch (e) {
      showError('Failed to list logical tables: ' + (e.message || e));
    }
  }

  async function onLogicalTableChange() {
    clearError();
    const dsId = els.dataSource.value;
    const tableId = els.logicalTable.value;
    if (!dsId || !tableId) {
      fillFieldOptions([], null);
      return;
    }
    const entry = findEntry(dsId);
    if (!entry) return;
    try {
      const cols = await getColumns(entry.dataSource, tableId);
      const detected = {
        dateField: (Detect.findField(cols, 'date')    || {}).fieldName || '',
        fyField:   (Detect.findField(cols, 'year')    || {}).fieldName || '',
        fqField:   (Detect.findField(cols, 'quarter') || {}).fieldName || '',
        fmField:   (Detect.findField(cols, 'month')   || {}).fieldName || '',
        fwField:   (Detect.findField(cols, 'week')    || {}).fieldName || ''
      };
      fillFieldOptions(cols, detected);
    } catch (e) {
      showError('Failed to read columns: ' + (e.message || e));
    }
  }

  function readForm() {
    const dsEntry = findEntry(els.dataSource.value);
    const tables = dsEntry ? (cache.tablesById.get(dsEntry.dataSource.id) || []) : [];
    const tbl = tables.find(t => t.id === els.logicalTable.value);
    return {
      v: 3,
      dataSourceId: els.dataSource.value.trim(),
      dataSourceName: dsEntry ? dsEntry.dataSource.name : '',
      logicalTableId: els.logicalTable.value.trim(),
      logicalTableCaption: tbl ? (tbl.caption || tbl.id) : '',
      dateField: els.dateField.value.trim(),
      fyField: els.fyField.value.trim(),
      fqField: els.fqField.value.trim(),
      fmField: els.fmField.value.trim(),
      fwField: els.fwField.value.trim(),
      startParam: els.startParam.value.trim(),
      endParam: els.endParam.value.trim(),
      comparisonStartParam: els.comparisonStartParam.value.trim(),
      comparisonEndParam:   els.comparisonEndParam.value.trim()
    };
  }

  function validate(cfg) {
    const errs = [];
    if (!cfg.dataSourceId) errs.push('Data source is required.');
    if (!cfg.logicalTableId) errs.push('Logical table is required.');
    if (!cfg.dateField) errs.push('Date field is required.');
    if (!cfg.fyField) errs.push('Fiscal Year field is required.');
    if (!cfg.fmField) errs.push('Fiscal Month field is required.');
    if (!cfg.fwField) errs.push('Fiscal Week field is required.');
    if (!cfg.startParam) errs.push('Start Date parameter is required.');
    if (!cfg.endParam) errs.push('End Date parameter is required.');
    if (cfg.startParam && cfg.startParam === cfg.endParam) {
      errs.push('Start Date and End Date parameters must be different.');
    }
    // Comparison params are optional, but if one is set the other must be too,
    // and they must be distinct from each other and from the primary pair.
    const comparisonSet = !!cfg.comparisonStartParam || !!cfg.comparisonEndParam;
    if (comparisonSet) {
      if (!cfg.comparisonStartParam) errs.push('Comparison Start Date parameter is required when Comparison End Date is set.');
      if (!cfg.comparisonEndParam)   errs.push('Comparison End Date parameter is required when Comparison Start Date is set.');
      if (cfg.comparisonStartParam && cfg.comparisonEndParam && cfg.comparisonStartParam === cfg.comparisonEndParam) {
        errs.push('Comparison Start and Comparison End parameters must be different.');
      }
      const overlap = [cfg.comparisonStartParam, cfg.comparisonEndParam].filter(p => p && (p === cfg.startParam || p === cfg.endParam));
      if (overlap.length) errs.push('Comparison parameters must not reuse the primary Start/End parameters.');
    }
    const fieldValues = [cfg.dateField, cfg.fyField, cfg.fqField, cfg.fmField, cfg.fwField].filter(Boolean);
    const dupes = fieldValues.filter((v, i) => fieldValues.indexOf(v) !== i);
    if (dupes.length) errs.push('A field is mapped to more than one role: ' + dupes.join(', '));
    return errs;
  }

  // Apply detected matches as defaults — saved values always win.
  async function applySmartDefaults(savedConfig, dashboard, params) {
    const audit = await Detect.audit(dashboard);
    const cfg = Object.assign({}, savedConfig);

    if (!cfg.startParam && audit.start) cfg.startParam = audit.start.name;
    if (!cfg.endParam && audit.end) cfg.endParam = audit.end.name;

    // Detect comparison params by name. Won't overwrite a user choice. Skipped
    // if the candidate collides with the primary start/end. Recognizes
    // comparison-family and prior-family names.
    const compStartRe = /^(comparison|compare|comp|prior|previous|py).?start.?date$/i;
    const compEndRe   = /^(comparison|compare|comp|prior|previous|py).?end.?date$/i;
    if (!cfg.comparisonStartParam) {
      const compStart = params.find(p => Detect.isDateParam(p) && compStartRe.test(p.name));
      if (compStart && compStart.name !== cfg.startParam && compStart.name !== cfg.endParam) {
        cfg.comparisonStartParam = compStart.name;
      }
    }
    if (!cfg.comparisonEndParam) {
      const compEnd = params.find(p => Detect.isDateParam(p) && compEndRe.test(p.name));
      if (compEnd && compEnd.name !== cfg.startParam && compEnd.name !== cfg.endParam) {
        cfg.comparisonEndParam = compEnd.name;
      }
    }

    if (!cfg.dataSourceId && audit.source && audit.source.dataSource) {
      cfg.dataSourceId = audit.source.dataSource.id;
      cfg.dataSourceName = audit.source.dataSource.name;
      cfg.logicalTableId = audit.source.logicalTable.id;
      cfg.logicalTableCaption = audit.source.logicalTable.caption || audit.source.logicalTable.id;
      const m = audit.source.mapping;
      if (!cfg.dateField && m.date) cfg.dateField = m.date.fieldName;
      if (!cfg.fyField   && m.fy)   cfg.fyField   = m.fy.fieldName;
      if (!cfg.fqField   && m.fq)   cfg.fqField   = m.fq.fieldName;
      if (!cfg.fmField   && m.fm)   cfg.fmField   = m.fm.fieldName;
      if (!cfg.fwField   && m.fw)   cfg.fwField   = m.fw.fieldName;
    }
    return cfg;
  }

  tableau.extensions.initializeDialogAsync().then(async function () {
    const dashboard = tableau.extensions.dashboardContent.dashboard;
    const savedConfig = SettingsStore.load();
    const params = await dashboard.getParametersAsync();

    cache.sources = await DataLoader.listDashboardDataSources(dashboard);

    const effectiveConfig = await applySmartDefaults(savedConfig, dashboard, params);

    fillDataSourceOptions(cache.sources, effectiveConfig.dataSourceId);
    fillParameterOptions(params, effectiveConfig);

    if (effectiveConfig.dataSourceId) {
      const entry = findEntry(effectiveConfig.dataSourceId);
      if (entry) {
        try {
          const tables = await getTables(entry.dataSource);
          fillLogicalTableOptions(tables, effectiveConfig.logicalTableId);
          if (effectiveConfig.logicalTableId) {
            const cols = await getColumns(entry.dataSource, effectiveConfig.logicalTableId);
            fillFieldOptions(cols, effectiveConfig);
          } else {
            fillFieldOptions([], null);
          }
        } catch (e) {
          showError('Couldn\'t reload the previously selected source: ' + (e.message || e));
          fillFieldOptions([], null);
        }
      }
    } else {
      fillLogicalTableOptions([]);
      fillFieldOptions([], null);
    }

    els.dataSource.addEventListener('change', onDataSourceChange);
    els.logicalTable.addEventListener('change', onLogicalTableChange);

    els.cancel.addEventListener('click', () => {
      tableau.extensions.ui.closeDialog('cancel');
    });

    els.form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      clearError();
      const cfg = readForm();
      const errs = validate(cfg);
      if (errs.length) {
        showError(errs.join(' '));
        return;
      }
      try {
        await SettingsStore.save(cfg);
        tableau.extensions.ui.closeDialog('saved');
      } catch (e) {
        showError('Save failed: ' + (e.message || e));
      }
    });

    hideStatus();
    els.form.hidden = false;
  }).catch(function (err) {
    showStatus('initializeDialogAsync failed: ' + (err && err.message || err), 'error');
  });
})();
