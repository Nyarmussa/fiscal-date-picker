// Shared settings helpers. Both the main panel and the configure dialog
// read/write the same blob under a single key.
//
// Stored as a JSON string under key 'config' because tableau.extensions.settings
// only stores strings.

window.SettingsStore = (function () {
  'use strict';

  const KEY = 'config';
  const CACHE_KEY = 'fiscalCache';
  const VERSION = 4;

  const REQUIRED_FIELDS = ['dataSourceId', 'logicalTableId', 'dateField', 'fyField', 'fmField', 'fwField', 'startParam', 'endParam'];

  function blank() {
    return {
      v: VERSION,
      dataSourceId: '',
      dataSourceName: '',   // human-readable copy for display
      logicalTableId: '',
      logicalTableCaption: '',
      dateField: '',
      fyField: '',
      fqField: '',
      fmField: '',
      fwField: '',
      startParam: '',
      endParam: '',
      // Optional comparison parameters. If both are mapped, the picker shows
      // the Compare-to section.
      comparisonStartParam: '',
      comparisonEndParam: '',
      // Last-used UI state (persisted so reload keeps the user's choice).
      compareFiscal: true,
      comparePresetId: 'comparePriorYear'
    };
  }

  let lastLoadError = null;

  function load() {
    lastLoadError = null;
    try {
      const raw = tableau.extensions.settings.get(KEY);
      if (!raw) return blank();
      const parsed = JSON.parse(raw);
      // V1 → V2 migration: old helperWorksheet configs are unrecoverable —
      // re-run the wizard against the data-source flow.
      if (!parsed.v || parsed.v < 2) {
        return blank();
      }
      // V2 → V3: adds comparison fields (merge). V3 → V4: the comparison
      // parameters were renamed prior* → comparison*; carry old values forward.
      if (parsed.priorStartParam != null && parsed.comparisonStartParam == null) {
        parsed.comparisonStartParam = parsed.priorStartParam;
      }
      if (parsed.priorEndParam != null && parsed.comparisonEndParam == null) {
        parsed.comparisonEndParam = parsed.priorEndParam;
      }
      delete parsed.priorStartParam;
      delete parsed.priorEndParam;
      const merged = Object.assign(blank(), parsed);
      merged.v = VERSION;
      return merged;
    } catch (e) {
      lastLoadError = e;
      console.warn('Settings load failed; falling back to blank config.', e);
      return blank();
    }
  }

  function getLoadError() { return lastLoadError; }

  async function save(cfg) {
    tableau.extensions.settings.set(KEY, JSON.stringify(cfg));
    await tableau.extensions.settings.saveAsync();
  }

  function isConfigured(cfg) {
    return REQUIRED_FIELDS.every(k => cfg[k] && String(cfg[k]).trim() !== '');
  }

  function hasQuarter(cfg) {
    return !!(cfg.fqField && cfg.fqField.trim());
  }

  function hasCompare(cfg) {
    return !!(cfg.comparisonStartParam && cfg.comparisonStartParam.trim()
           && cfg.comparisonEndParam && cfg.comparisonEndParam.trim());
  }

  // -------------------- fiscal mapping cache --------------------
  //
  // Stored under a separate key so it doesn't bloat the config blob. The cache
  // travels with the workbook: an author who loads + saves bakes it in, so
  // published-dashboard viewers can read it and skip the full data-source scan.
  // Viewers typically can't write settings — saveCache is best-effort and fails
  // silently for them (they just fall back to scanning that session).

  function loadCache() {
    try {
      const raw = tableau.extensions.settings.get(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  async function saveCache(blob) {
    try {
      tableau.extensions.settings.set(CACHE_KEY, JSON.stringify(blob));
      await tableau.extensions.settings.saveAsync();
      return true;
    } catch (e) {
      // Viewers on a published dashboard can't persist settings — that's fine.
      console.warn('Could not persist fiscal cache (read-only context?).', e);
      return false;
    }
  }

  return {
    load, save, blank, isConfigured, hasQuarter, hasCompare, getLoadError,
    loadCache, saveCache, KEY, CACHE_KEY, REQUIRED_FIELDS
  };
})();
