(function () {
  'use strict';

  const FE = window.FiscalEngine;

  const COMPARE_PRESET_DEFS = [
    { id: FE.Presets.COMPARE_PRIOR_DAY,     label: 'Prior Day' },
    { id: FE.Presets.COMPARE_PRIOR_WEEK,    label: 'Prior Week' },
    { id: FE.Presets.COMPARE_PRIOR_MONTH,   label: 'Prior Month' },
    { id: FE.Presets.COMPARE_PRIOR_QUARTER, label: 'Prior Quarter' },
    { id: FE.Presets.COMPARE_PRIOR_YEAR,    label: 'Prior Year' },
    { id: FE.Presets.COMPARE_CUSTOM,        label: 'Custom' }
  ];

  const PRESET_DEFS = [
    { id: FE.Presets.YESTERDAY,            label: 'Yesterday',            requiresQuarter: false },
    { id: FE.Presets.FISCAL_WTD,           label: 'Fiscal WTD',           requiresQuarter: false },
    { id: FE.Presets.FISCAL_MTD,           label: 'Fiscal MTD',           requiresQuarter: false },
    { id: FE.Presets.FISCAL_QTD,           label: 'Fiscal QTD',           requiresQuarter: true  },
    { id: FE.Presets.FISCAL_YTD,           label: 'Fiscal YTD',           requiresQuarter: false },
    { id: FE.Presets.PRIOR_FISCAL_WEEK,    label: 'Prior Fiscal Week',    requiresQuarter: false },
    { id: FE.Presets.PRIOR_FISCAL_MONTH,   label: 'Prior Fiscal Month',   requiresQuarter: false },
    { id: FE.Presets.PRIOR_FISCAL_QUARTER, label: 'Prior Fiscal Quarter', requiresQuarter: true  },
    { id: FE.Presets.PRIOR_FISCAL_YEAR,    label: 'Prior Fiscal Year',    requiresQuarter: false },
    { id: FE.Presets.CUSTOM,               label: 'Custom Range',         requiresQuarter: false }
  ];

  const els = {
    status: document.getElementById('status'),
    unconfigured: document.getElementById('unconfigured'),
    configureCta: document.getElementById('configureCta'),
    configure: document.getElementById('configure'),
    wizard: document.getElementById('wizard'),
    wizardStep1: document.getElementById('wizard-step-1'),
    wizardStep3: document.getElementById('wizard-step-3'),
    wizardStep1Status: document.getElementById('wizard-step-1-status'),
    wizardStep3Status: document.getElementById('wizard-step-3-status'),
    wizardRecheck: document.getElementById('wizard-recheck'),
    wizardContinue: document.getElementById('wizard-continue'),
    picker: document.getElementById('picker'),
    presetSelect: document.getElementById('presetSelect'),
    customWrap: document.getElementById('customWrap'),
    customStart: document.getElementById('customStart'),
    customEnd: document.getElementById('customEnd'),
    previewBlock: document.getElementById('previewBlock'),
    previewText: document.getElementById('previewText'),
    compareWrap: document.getElementById('compareWrap'),
    compareSelect: document.getElementById('compareSelect'),
    compareFiscal: document.getElementById('compareFiscal'),
    compareCustomWrap: document.getElementById('compareCustomWrap'),
    compareCustomStart: document.getElementById('compareCustomStart'),
    compareCustomEnd: document.getElementById('compareCustomEnd'),
    compareBlock: document.getElementById('compareBlock'),
    compareText: document.getElementById('compareText'),
    message: document.getElementById('message'),
    apply: document.getElementById('apply'),
    refreshData: document.getElementById('refreshData')
  };

  const state = {
    config: null,
    index: null,
    presetId: FE.Presets.FISCAL_MTD,
    lastResult: null,
    lastCompareResult: null,
    comparePresetId: FE.Presets.COMPARE_PRIOR_YEAR,
    compareFiscal: true,
    dataAsOf: null,      // 'YYYY-MM-DD' max date in the loaded index
    fromCache: false,
    loadingPromise: null,
    auditPromise: null,
    // Once the user clicks any Configure entry point, the wizard shouldn't
    // auto-show again — the gear is the explicit re-entry path.
    userEngagedConfigure: false
  };

  // -------------------- utilities --------------------

  function todayMinusOne() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  // The effective anchor is today-1, but clamped to within the helper data.
  // Live data sources often end at "yesterday" and miss today-1 by hours; this
  // prevents every preset from erroring on a fresh dashboard load.
  function effectiveAnchor() {
    const t1 = todayMinusOne();
    if (!state.index || !state.index.length) return t1;
    const maxDate = state.index[state.index.length - 1].date;
    if (t1.getTime() > maxDate.getTime()) {
      return new Date(maxDate.getFullYear(), maxDate.getMonth(), maxDate.getDate());
    }
    return t1;
  }

  function toInputValue(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function fromInputValue(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // MM/DD/YYYY for human-facing preview/message text.
  function fmtUS(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return String(d);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return m + '/' + day + '/' + d.getFullYear();
  }

  function showStatus(text, cls) {
    els.status.textContent = text;
    els.status.className = 'status' + (cls ? ' ' + cls : '');
    els.status.hidden = false;
  }
  function hideStatus() { els.status.hidden = true; }

  let _messageTimer = null;
  function showMessage(text, cls, autoHideMs) {
    els.message.textContent = text;
    els.message.className = 'status' + (cls ? ' ' + cls : '');
    els.message.hidden = false;
    if (_messageTimer) { clearTimeout(_messageTimer); _messageTimer = null; }
    if (autoHideMs) {
      _messageTimer = setTimeout(() => { els.message.hidden = true; _messageTimer = null; }, autoHideMs);
    }
  }
  function clearMessage() {
    if (_messageTimer) { clearTimeout(_messageTimer); _messageTimer = null; }
    els.message.hidden = true;
  }

  // -------------------- preset dropdown rendering --------------------

  function renderPresets() {
    els.presetSelect.innerHTML = '';
    const hasQuarter = SettingsStore.hasQuarter(state.config);
    for (const p of PRESET_DEFS) {
      const opt = document.createElement('option');
      opt.value = p.id;
      const disabled = p.requiresQuarter && !hasQuarter;
      opt.disabled = disabled;
      opt.textContent = p.label + (disabled ? ' — needs Fiscal Quarter' : '');
      els.presetSelect.appendChild(opt);
    }
    // Choose initial value: keep prior choice if still valid, else first enabled.
    const stillValid = !!els.presetSelect.querySelector(
      'option[value="' + state.presetId + '"]:not([disabled])'
    );
    if (!stillValid) {
      const firstEnabled = els.presetSelect.querySelector('option:not([disabled])');
      state.presetId = firstEnabled ? firstEnabled.value : PRESET_DEFS[0].id;
    }
    els.presetSelect.value = state.presetId;
    els.customWrap.hidden = state.presetId !== FE.Presets.CUSTOM;
  }

  function renderComparePresets() {
    const hasCompare = SettingsStore.hasCompare(state.config);
    els.compareWrap.hidden = !hasCompare;
    if (!hasCompare) return;

    els.compareSelect.innerHTML = '';
    for (const p of COMPARE_PRESET_DEFS) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      els.compareSelect.appendChild(opt);
    }
    els.compareSelect.value = state.comparePresetId;
    els.compareFiscal.checked = !!state.compareFiscal;
    els.compareCustomWrap.hidden = state.comparePresetId !== FE.Presets.COMPARE_CUSTOM;
  }

  function onPresetChange() {
    state.presetId = els.presetSelect.value;
    const isCustom = state.presetId === FE.Presets.CUSTOM;
    els.customWrap.hidden = !isCustom;
    if (isCustom) {
      // Pre-fill custom range relative to the effective anchor.
      const anc = effectiveAnchor();
      if (!els.customEnd.value) els.customEnd.value = toInputValue(anc);
      if (!els.customStart.value) {
        const back = new Date(anc.getFullYear(), anc.getMonth() - 1, anc.getDate());
        els.customStart.value = toInputValue(back);
      }
    }
    updatePreview();
  }

  // -------------------- preview / apply --------------------

  function updatePreview() {
    clearMessage();
    const anchor = effectiveAnchor();
    const result = FE.computeRange({
      presetId: state.presetId,
      anchor: anchor,
      index: state.index,
      customStart: fromInputValue(els.customStart.value),
      customEnd: fromInputValue(els.customEnd.value)
    });

    state.lastResult = result;

    // Brief fade when value changes to confirm the input registered.
    els.previewText.classList.add('updating');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => els.previewText.classList.remove('updating'));
    });

    if (result.error) {
      els.previewText.textContent = result.error;
      els.previewBlock.classList.add('preview-error');
      els.apply.disabled = true;
    } else {
      els.previewText.textContent = fmtUS(result.start) + ' → ' + fmtUS(result.end);
      els.previewBlock.classList.remove('preview-error');
      els.apply.disabled = false;
    }
    updateComparePreview();
  }

  function updateComparePreview() {
    if (!SettingsStore.hasCompare(state.config)) {
      state.lastCompareResult = null;
      return;
    }
    if (!state.lastResult || state.lastResult.error) {
      state.lastCompareResult = null;
      els.compareText.textContent = '—';
      els.compareBlock.classList.remove('preview-error');
      return;
    }
    const compareResult = FE.computeComparison({
      primary: { start: state.lastResult.start, end: state.lastResult.end },
      comparePresetId: state.comparePresetId,
      fiscal: state.compareFiscal,
      index: state.index,
      customStart: fromInputValue(els.compareCustomStart.value),
      customEnd: fromInputValue(els.compareCustomEnd.value)
    });
    state.lastCompareResult = compareResult;
    els.compareText.classList.add('updating');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => els.compareText.classList.remove('updating'));
    });
    if (compareResult.error) {
      els.compareText.textContent = compareResult.error;
      els.compareBlock.classList.add('preview-error');
      els.apply.disabled = true;
    } else {
      els.compareText.textContent = fmtUS(compareResult.start) + ' → ' + fmtUS(compareResult.end);
      els.compareBlock.classList.remove('preview-error');
      if (!state.lastResult.error) els.apply.disabled = false;
    }
  }

  function onCompareChange() {
    state.comparePresetId = els.compareSelect.value;
    els.compareCustomWrap.hidden = state.comparePresetId !== FE.Presets.COMPARE_CUSTOM;
    if (state.comparePresetId === FE.Presets.COMPARE_CUSTOM && state.lastResult && !state.lastResult.error) {
      if (!els.compareCustomEnd.value) els.compareCustomEnd.value = toInputValue(state.lastResult.end);
      if (!els.compareCustomStart.value) els.compareCustomStart.value = toInputValue(state.lastResult.start);
    }
    persistCompareState();
    updateComparePreview();
  }

  function onCompareFiscalToggle() {
    state.compareFiscal = els.compareFiscal.checked;
    persistCompareState();
    updateComparePreview();
  }

  // Persist last-used Compare UI state to settings so reload remembers.
  let _persistTimer = null;
  function persistCompareState() {
    if (!state.config) return;
    if (_persistTimer) clearTimeout(_persistTimer);
    _persistTimer = setTimeout(async () => {
      _persistTimer = null;
      state.config.comparePresetId = state.comparePresetId;
      state.config.compareFiscal = state.compareFiscal;
      try { await SettingsStore.save(state.config); } catch (_) { /* non-critical */ }
    }, 300);
  }

  async function onApply() {
    if (!state.lastResult || state.lastResult.error) return;
    const wantsCompare = SettingsStore.hasCompare(state.config) && state.lastCompareResult && !state.lastCompareResult.error;
    els.apply.disabled = true;
    clearMessage();
    try {
      const dashboard = tableau.extensions.dashboardContent.dashboard;
      const params = await dashboard.getParametersAsync();

      const findParam = (name, label) => {
        const p = params.find(p => p.name === name);
        if (!p) throw new Error(label + ' parameter "' + name + '" not found.');
        return p;
      };
      const startParam = findParam(state.config.startParam, 'Start Date');
      const endParam   = findParam(state.config.endParam,   'End Date');
      const compStartParam = wantsCompare ? findParam(state.config.comparisonStartParam, 'Comparison Start Date') : null;
      const compEndParam   = wantsCompare ? findParam(state.config.comparisonEndParam,   'Comparison End Date')   : null;

      // Snapshot old values so we can roll back any param that already
      // wrote if a later write fails. Without this the workbook can end up
      // with start > end or with primary/comparison out of sync.
      const old = {
        start: startParam.currentValue && startParam.currentValue.nativeValue,
        end:   endParam.currentValue && endParam.currentValue.nativeValue,
        compStart: compStartParam && compStartParam.currentValue && compStartParam.currentValue.nativeValue,
        compEnd:   compEndParam   && compEndParam.currentValue   && compEndParam.currentValue.nativeValue
      };
      const rollback = async (which) => {
        const tasks = [];
        if (which.start && old.start instanceof Date) tasks.push(startParam.changeValueAsync(old.start));
        if (which.end && old.end instanceof Date)     tasks.push(endParam.changeValueAsync(old.end));
        if (which.compStart && compStartParam && old.compStart instanceof Date) tasks.push(compStartParam.changeValueAsync(old.compStart));
        if (which.compEnd && compEndParam && old.compEnd instanceof Date)       tasks.push(compEndParam.changeValueAsync(old.compEnd));
        for (const t of tasks) { try { await t; } catch (_) { /* best effort */ } }
      };

      // Sequential writes with rollback if any later step fails.
      let wrote = { start: false, end: false, compStart: false, compEnd: false };
      try {
        await startParam.changeValueAsync(state.lastResult.start); wrote.start = true;
        await endParam.changeValueAsync(state.lastResult.end);     wrote.end = true;
        if (wantsCompare) {
          await compStartParam.changeValueAsync(state.lastCompareResult.start); wrote.compStart = true;
          await compEndParam.changeValueAsync(state.lastCompareResult.end);     wrote.compEnd = true;
        }
      } catch (writeErr) {
        await rollback(wrote);
        throw writeErr;
      }

      const summary = fmtUS(state.lastResult.start) + ' → ' + fmtUS(state.lastResult.end)
        + (wantsCompare
            ? ' (vs ' + fmtUS(state.lastCompareResult.start) + ' → ' + fmtUS(state.lastCompareResult.end) + ')'
            : '');
      showMessage('Applied ' + summary, 'ok', 3000);
    } catch (e) {
      showMessage('Apply failed: ' + (e.message || e), 'error');
    } finally {
      els.apply.disabled = false;
    }
  }

  // -------------------- data loading --------------------

  // Stable identity of the data binding — busts the cache when any of these change.
  function configKeyOf(c) {
    return JSON.stringify([
      c.dataSourceId, c.logicalTableId,
      c.dateField, c.fyField, c.fqField, c.fmField, c.fwField
    ]);
  }

  function cacheUsable(cache, configKey, todayMinusOneStr) {
    if (!cache || cache.configKey !== configKey || !cache.segments) return false;
    // Covers yesterday → definitely fresh enough to drive every preset.
    if (cache.maxDate >= todayMinusOneStr) return true;
    // Data legitimately lags (loaded with delay). Avoid re-scan thrash: trust a
    // recently-built cache; only re-scan to check for growth at most ~twice a day.
    const age = Date.now() - (cache.builtAt || 0);
    return age < 12 * 3600 * 1000;
  }

  // Resolve the configured data source and pull the fiscal mapping (full scan).
  async function scanFiscalMapping() {
    const dashboard = tableau.extensions.dashboardContent.dashboard;
    const entries = await DataLoader.listDashboardDataSources(dashboard);
    const entry = entries.find(e => e.dataSource.id === state.config.dataSourceId);
    if (!entry) {
      throw new Error('Configured data source "' + (state.config.dataSourceName || state.config.dataSourceId) + '" not found on this dashboard.');
    }
    return DataLoader.loadFiscalMapping(entry.dataSource, state.config.logicalTableId, {
      dateField: state.config.dateField,
      fyField:   state.config.fyField,
      fqField:   state.config.fqField,
      fmField:   state.config.fmField,
      fwField:   state.config.fwField
    });
  }

  // Populate state.index, preferring a fresh cache over a full data-source scan.
  // opts.force = true bypasses the cache (manual refresh).
  async function ensureFiscalIndex(opts) {
    const force = !!(opts && opts.force);
    const configKey = configKeyOf(state.config);
    const t1 = toInputValue(todayMinusOne());

    if (!force) {
      const cache = SettingsStore.loadCache();
      if (cacheUsable(cache, configKey, t1)) {
        const idx = FE.buildIndex(DataLoader.segmentsToRows(cache.segments));
        if (idx.length) {
          state.index = idx;
          state.dataAsOf = cache.maxDate;
          state.fromCache = true;
          return;
        }
      }
    }

    const result = await scanFiscalMapping();
    state.index = FE.buildIndex(result.rows);
    if (!state.index.length) {
      throw new Error('Data source returned no rows for the configured columns.');
    }
    state.dataAsOf = toInputValue(state.index[state.index.length - 1].date);
    state.fromCache = false;

    // Persist a compact cache (best-effort; no-op for read-only viewers).
    try {
      const segments = DataLoader.indexToSegments(state.index);
      await SettingsStore.saveCache({
        configKey: configKey,
        builtAt: Date.now(),
        minDate: toInputValue(state.index[0].date),
        maxDate: state.dataAsOf,
        segments: segments
      });
    } catch (_) { /* non-critical */ }
  }

  // -------------------- wizard --------------------

  function setStepState(stepEl, statusEl, ready, message) {
    stepEl.classList.remove('pending', 'ready');
    stepEl.classList.add(ready ? 'ready' : 'pending');
    statusEl.textContent = message;
    statusEl.className = 'step-status ' + (ready ? 'ok' : 'pending');
  }

  async function runWizardAudit() {
    // Coalesce overlapping calls (e.g., rapid Re-check clicks while a scan is in flight).
    if (state.auditPromise) return state.auditPromise;
    state.auditPromise = (async () => {
      const dashboard = tableau.extensions.dashboardContent.dashboard;
      let audit;
      try {
        audit = await Detect.audit(dashboard);
      } catch (e) {
        showStatus('Detection failed: ' + (e.message || e), 'error');
        return null;
      }
    const step1Ready = audit.dateParamCount >= 2 && !!audit.start && !!audit.end;
    setStepState(
      els.wizardStep1, els.wizardStep1Status,
      step1Ready,
      step1Ready
        ? 'Detected'
        : (audit.dateParamCount === 0 ? 'No Date params yet' : 'Need 2 named Start/End')
    );

    const step3Ready = !!(audit.source && audit.source.ready);
    setStepState(
      els.wizardStep3, els.wizardStep3Status,
      step3Ready,
      step3Ready
        ? 'Detected'
        : (audit.source ? 'Source missing fields' : 'No data source with fiscal fields')
    );

      els.wizardContinue.disabled = !(step1Ready && step3Ready);
      return audit;
    })();
    try { return await state.auditPromise; }
    finally { state.auditPromise = null; }
  }

  function showWizard() {
    els.unconfigured.hidden = true;
    els.picker.hidden = true;
    els.wizard.hidden = false;
    hideStatus();
    runWizardAudit();
  }

  async function copyToClipboard(text, button) {
    const showCopied = () => {
      const orig = button.innerHTML;
      button.textContent = '✓ Copied';
      setTimeout(() => { button.innerHTML = orig; }, 1200);
    };
    try {
      await navigator.clipboard.writeText(text);
      showCopied();
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showCopied();
      } catch (e2) {
        button.textContent = 'Copy failed';
      } finally {
        document.body.removeChild(ta);
      }
    }
  }

  // -------------------- bootstrap --------------------

  async function loadAndRender() {
    // Coalesce overlapping calls (e.g., user double-clicks Save in the configure
    // dialog, or another event triggers reload mid-load).
    if (state.loadingPromise) return state.loadingPromise;
    state.loadingPromise = (async () => {
      return _loadAndRenderImpl();
    })();
    try { return await state.loadingPromise; }
    finally { state.loadingPromise = null; }
  }

  async function _loadAndRenderImpl() {
    state.config = SettingsStore.load();
    const loadErr = SettingsStore.getLoadError();
    if (loadErr) {
      showMessage('Saved settings were corrupted and have been reset. Reconfigure to restore.', 'warn');
    }
    if (!SettingsStore.isConfigured(state.config)) {
      // If the user has already engaged Configure once this session, never
      // auto-show the wizard again — fall back to the compact CTA which directs
      // them to the gear icon.
      if (state.userEngagedConfigure) {
        els.wizard.hidden = true;
        els.picker.hidden = true;
        els.unconfigured.hidden = false;
        hideStatus();
        return;
      }
      showStatus('Detecting workbook setup…');
      const dashboard = tableau.extensions.dashboardContent.dashboard;
      let audit = null;
      try {
        audit = await Detect.audit(dashboard);
      } catch (e) { /* fall through */ }
      hideStatus();
      const step1Ready = audit && audit.dateParamCount >= 2 && audit.start && audit.end;
      const step3Ready = audit && audit.source && audit.source.ready;
      if (step1Ready && step3Ready) {
        els.unconfigured.hidden = false;
        els.picker.hidden = true;
        els.wizard.hidden = true;
      } else {
        showWizard();
      }
      return;
    }

    // Settings ARE configured — hide wizard/unconfigured immediately so they
    // don't sit visible while data loads (or if it errors).
    els.unconfigured.hidden = true;
    els.wizard.hidden = true;
    els.picker.hidden = false;

    showStatus('Loading fiscal mapping…');
    try {
      await ensureFiscalIndex();
    } catch (e) {
      showStatus('Data load failed: ' + (e.message || e), 'error');
      return;
    }
    hideStatus();

    // Restore last-used compare UI state from settings.
    state.comparePresetId = state.config.comparePresetId || FE.Presets.COMPARE_PRIOR_YEAR;
    state.compareFiscal = state.config.compareFiscal !== false; // default true

    renderPresets();
    renderComparePresets();
    updatePreview();
    subscribeToParameterChanges();
  }

  async function onRefreshData() {
    if (!state.config || !SettingsStore.isConfigured(state.config)) return;
    els.refreshData.disabled = true;
    els.refreshData.classList.add('spinning');
    clearMessage();
    try {
      await ensureFiscalIndex({ force: true });
      updatePreview();
      showMessage('Data refreshed.', 'ok', 2000);
    } catch (e) {
      showMessage('Refresh failed: ' + (e.message || e), 'error');
    } finally {
      els.refreshData.disabled = false;
      els.refreshData.classList.remove('spinning');
    }
  }

  // Subscribe once to dashboard ParameterChanged. When our bound Start/End
  // params get changed externally (another extension, a Tableau action, manual
  // edit), refresh the picker so a future Apply uses the latest snapshot.
  let _paramListenerAttached = false;
  function subscribeToParameterChanges() {
    if (_paramListenerAttached) return;
    try {
      const dashboard = tableau.extensions.dashboardContent.dashboard;
      const evtType = tableau.TableauEventType && tableau.TableauEventType.ParameterChanged;
      if (!evtType) return; // older API — silently no-op
      dashboard.addEventListener(evtType, async (event) => {
        try {
          const p = await event.getParameterAsync();
          if (!state.config) return;
          if (p.name === state.config.startParam || p.name === state.config.endParam) {
            // Preview is preset-driven so the displayed range doesn't change,
            // but force a refresh in case any future feature depends on the
            // current param snapshot.
            updatePreview();
          }
        } catch (_) { /* ignore */ }
      });
      _paramListenerAttached = true;
    } catch (e) {
      console.warn('Could not subscribe to ParameterChanged', e);
    }
  }

  function openConfigure() {
    // Mark that the user has chosen to configure — don't auto-show the wizard
    // again, even if they cancel and settings remain unconfigured. The gear
    // button in the header is the explicit re-entry point.
    state.userEngagedConfigure = true;
    // Hide the wizard immediately so it doesn't sit behind the modal.
    if (els.wizard) els.wizard.hidden = true;
    if (els.unconfigured) els.unconfigured.hidden = true;
    const url = new URL('configure.html', location.href).href;
    tableau.extensions.ui.displayDialogAsync(url, '', { height: 640, width: 460 })
      .then(closePayload => {
        if (closePayload === 'saved') loadAndRender();
      })
      .catch(err => {
        if (err && err.errorCode && tableau.ErrorCodes && err.errorCode !== tableau.ErrorCodes.DialogClosedByUser) {
          showMessage('Configure failed: ' + (err.message || err), 'error');
        }
      });
  }

  function wireEvents() {
    els.configure.addEventListener('click', openConfigure);
    els.configureCta.addEventListener('click', openConfigure);
    els.presetSelect.addEventListener('change', onPresetChange);
    els.customStart.addEventListener('change', updatePreview);
    els.customEnd.addEventListener('change', updatePreview);
    els.apply.addEventListener('click', onApply);

    els.wizardRecheck.addEventListener('click', runWizardAudit);
    els.wizardContinue.addEventListener('click', openConfigure);

    els.compareSelect.addEventListener('change', onCompareChange);
    els.compareFiscal.addEventListener('change', onCompareFiscalToggle);
    els.compareCustomStart.addEventListener('change', updateComparePreview);
    els.compareCustomEnd.addEventListener('change', updateComparePreview);

    if (els.refreshData) els.refreshData.addEventListener('click', onRefreshData);

    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.copy-btn');
      if (!btn) return;
      const text = btn.getAttribute('data-copy') || '';
      copyToClipboard(text, btn);
    });
  }

  // -------------------- init --------------------

  if (typeof tableau === 'undefined' || !tableau.extensions) {
    showStatus('Tableau Extensions API failed to load.', 'error');
    return;
  }

  tableau.extensions.initializeAsync({ configure: openConfigure }).then(function () {
    wireEvents();
    return loadAndRender();
  }).catch(function (err) {
    showStatus('initializeAsync failed: ' + (err && err.message || err), 'error');
  });
})();
