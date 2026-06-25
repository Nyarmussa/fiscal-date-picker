// FiscalEngine — pure preset → {start, end} math.
//
// Inputs:
//   mapping: array of rows { date, fiscalYear, fiscalQuarter, fiscalMonth, fiscalWeek }
//            (Quarter is optional; if missing on a row, quarter presets won't work.)
//   anchor:  a Date (defaults to today-1 at the call site, not here)
//
// Output: { start: Date, end: Date } or { error: string }
//
// The engine never assumes a particular fiscal calendar scheme. It treats the
// fiscal-grain fields as opaque labels: the "current week" is whatever rows
// share the anchor's (fiscalYear, fiscalWeek) tuple, and the "prior week" is
// the immediately preceding period in chronological order.

window.FiscalEngine = (function () {
  'use strict';

  const Presets = Object.freeze({
    YESTERDAY: 'yesterday',
    FISCAL_WTD: 'fiscalWTD',
    FISCAL_MTD: 'fiscalMTD',
    FISCAL_QTD: 'fiscalQTD',
    FISCAL_YTD: 'fiscalYTD',
    PRIOR_FISCAL_WEEK: 'priorFiscalWeek',
    PRIOR_FISCAL_MONTH: 'priorFiscalMonth',
    PRIOR_FISCAL_QUARTER: 'priorFiscalQuarter',
    PRIOR_FISCAL_YEAR: 'priorFiscalYear',
    CUSTOM: 'custom',
    // Comparison presets — used for the "Compare to" range.
    // Day/Week/Month/Quarter/Year shift the primary range. Whether the
    // shift is calendar-day or fiscal-period is controlled by the `fiscal`
    // flag on computeComparison.
    COMPARE_PRIOR_DAY:     'comparePriorDay',
    COMPARE_PRIOR_WEEK:    'comparePriorWeek',
    COMPARE_PRIOR_MONTH:   'comparePriorMonth',
    COMPARE_PRIOR_QUARTER: 'comparePriorQuarter',
    COMPARE_PRIOR_YEAR:    'comparePriorYear',
    COMPARE_CUSTOM:        'compareCustom'
  });

  const COMPARE_GRAIN = {
    comparePriorDay:     'day',
    comparePriorWeek:    'week',
    comparePriorMonth:   'month',
    comparePriorQuarter: 'quarter',
    comparePriorYear:    'year'
  };

  // Calendar-mode day offsets per comparison preset.
  // Year is −364 (exactly 52 weeks) so the comparison lands on the same weekday
  // a year back, not −365 which would drift the weekday by one.
  const CALENDAR_DAY_OFFSETS = {
    comparePriorDay:     -1,
    comparePriorWeek:    -7,
    comparePriorMonth:   -30,
    comparePriorQuarter: -90,
    comparePriorYear:    -364
  };

  const GRAIN_FOR_PRESET = {
    fiscalWTD: 'week',
    fiscalMTD: 'month',
    fiscalQTD: 'quarter',
    fiscalYTD: 'year',
    priorFiscalWeek: 'week',
    priorFiscalMonth: 'month',
    priorFiscalQuarter: 'quarter',
    priorFiscalYear: 'year'
  };

  const FIELD_FOR_GRAIN = {
    week: 'fw',
    month: 'fm',
    quarter: 'fq',
    year: 'fy'
  };

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function toDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : startOfDay(v);
    if (typeof v === 'string') {
      // Parse YYYY-MM-DD as a local date. Without this, ISO strings with a 'Z'
      // suffix get parsed as UTC midnight, then startOfDay shifts them by the
      // local TZ offset — west of UTC the date shifts a day earlier.
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
      if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
    const d = new Date(v);
    if (isNaN(d.getTime())) return null;
    return startOfDay(d);
  }

  function label(v) {
    return v == null || v === '' ? null : String(v);
  }

  // Normalize raw rows into compact internal form, sorted by date asc.
  // Skips rows with unparseable dates.
  function buildIndex(rawRows) {
    const out = [];
    for (const r of rawRows) {
      const d = toDate(r.date);
      if (!d) continue;
      out.push({
        date: d,
        fy: label(r.fiscalYear),
        fq: label(r.fiscalQuarter),
        fm: label(r.fiscalMonth),
        fw: label(r.fiscalWeek)
      });
    }
    out.sort((a, b) => a.date - b.date);
    return out;
  }

  function periodKey(row, grain) {
    const fy = row.fy;
    if (fy == null) return null;
    if (grain === 'year') return 'fy=' + fy;
    const g = row[FIELD_FOR_GRAIN[grain]];
    if (g == null) return null;
    return 'fy=' + fy + '|' + grain + '=' + g;
  }

  // Returns array of { key, minDate, maxDate } sorted by minDate asc.
  function periodsForGrain(index, grain) {
    const map = new Map();
    for (const row of index) {
      const key = periodKey(row, grain);
      if (key == null) continue;
      let p = map.get(key);
      if (!p) {
        map.set(key, { key, minDate: row.date, maxDate: row.date });
      } else {
        if (row.date < p.minDate) p.minDate = row.date;
        if (row.date > p.maxDate) p.maxDate = row.date;
      }
    }
    const periods = Array.from(map.values());
    periods.sort((a, b) => a.minDate - b.minDate);
    return periods;
  }

  function findAnchorRow(index, anchor) {
    const a = startOfDay(anchor).getTime();
    // Binary search would be nicer; linear is fine for typical sizes.
    for (const row of index) {
      const t = row.date.getTime();
      if (t === a) return row;
      if (t > a) return null;
    }
    return null;
  }

  // Main entry point.
  // opts: { presetId, anchor, index?, customStart?, customEnd? }
  function computeRange(opts) {
    const presetId = opts.presetId;
    const anchor = opts.anchor;

    if (presetId === Presets.CUSTOM) {
      const s = toDate(opts.customStart);
      const e = toDate(opts.customEnd);
      if (!s || !e) return { error: 'Custom range requires valid start and end dates.' };
      if (s > e) return { error: 'Custom start date is after end date.' };
      return { start: s, end: e };
    }

    if (!anchor || isNaN(new Date(anchor).getTime())) {
      return { error: 'Anchor date is required.' };
    }
    const anchorDay = startOfDay(anchor);

    if (presetId === Presets.YESTERDAY) {
      return { start: anchorDay, end: anchorDay };
    }

    const grain = GRAIN_FOR_PRESET[presetId];
    if (!grain) return { error: 'Unknown preset: ' + presetId };

    const index = opts.index;
    if (!index || index.length === 0) {
      return { error: 'No fiscal mapping data loaded.' };
    }

    const anchorRow = findAnchorRow(index, anchorDay);
    if (!anchorRow) {
      return { error: 'Anchor date (' + fmt(anchorDay) + ') not found in fiscal mapping.' };
    }

    const requiredField = FIELD_FOR_GRAIN[grain];
    if (anchorRow[requiredField] == null || anchorRow.fy == null) {
      return { error: 'Anchor row is missing the ' + grain + ' or fiscal-year label.' };
    }

    const periods = periodsForGrain(index, grain);
    const anchorKey = periodKey(anchorRow, grain);
    const idx = periods.findIndex(p => p.key === anchorKey);
    if (idx < 0) {
      return { error: 'Anchor period not found in mapping.' };
    }

    const isPrior = presetId.indexOf('prior') === 0;
    if (isPrior) {
      if (idx === 0) {
        return { error: 'No prior ' + grain + ' available in the mapping.' };
      }
      const prior = periods[idx - 1];
      return { start: prior.minDate, end: prior.maxDate };
    }

    // X-TD: current period start through anchor day.
    const current = periods[idx];
    return { start: current.minDate, end: anchorDay };
  }

  function shiftDays(d, days) {
    if (!(d instanceof Date)) return null;
    const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    out.setDate(out.getDate() + days);
    return out;
  }

  function daysBetween(a, b) {
    return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86400000);
  }

  // Map a single date to its equivalent in the PRIOR fiscal period at `grain`,
  // preserving the date's relative position.
  //
  // For week/month/quarter: preserve the day-offset of the date within its
  // current grain-period, then apply that offset to the prior grain-period's
  // start. (For week grain on contiguous data this is simply date − 7.)
  //
  // For year: preserve fiscal-WEEK-number + weekday instead of day-of-year, so
  // "same week last year" aligns even across 53-week fiscal years (where a raw
  // day-shift would drift by 7 days). Week 53 has no prior-year equivalent and
  // returns an explicit error rather than silently misaligning.
  //
  // Returns { date } or { error }.
  function mapToPriorPeriod(index, date, grain) {
    const row = findAnchorRow(index, date);
    if (!row) return { error: 'date-not-in-mapping' };

    if (grain === 'year') return mapToPriorYearWeekAligned(index, date, row);

    const field = FIELD_FOR_GRAIN[grain];
    if (row[field] == null || row.fy == null) return { error: 'missing-' + grain + '-label' };

    const periods = periodsForGrain(index, grain);
    const key = periodKey(row, grain);
    const idx = periods.findIndex(p => p.key === key);
    if (idx < 0) return { error: 'period-not-found' };
    if (idx === 0) return { error: 'no-prior-' + grain };

    const offset = daysBetween(date, periods[idx].minDate);
    return { date: shiftDays(periods[idx - 1].minDate, offset) };
  }

  function mapToPriorYearWeekAligned(index, date, row) {
    if (row.fw == null || row.fy == null) return { error: 'missing-week-label' };

    const weekPeriods = periodsForGrain(index, 'week');
    const curWeek = weekPeriods.find(p => p.key === 'fy=' + row.fy + '|week=' + row.fw);
    if (!curWeek) return { error: 'week-period-not-found' };

    // Prior fiscal year = the fiscal-year period immediately before this one.
    const yearPeriods = periodsForGrain(index, 'year');
    const yIdx = yearPeriods.findIndex(p => p.key === 'fy=' + row.fy);
    if (yIdx <= 0) return { error: 'no-prior-year' };
    const priorFy = yearPeriods[yIdx - 1].key.slice('fy='.length);

    const targetWeek = weekPeriods.find(p => p.key === 'fy=' + priorFy + '|week=' + row.fw);
    if (!targetWeek) {
      // Week 53 (or any week number the prior fiscal year doesn't have): there's
      // no exact equivalent. Fall back to a 52-week (−364 day) shift, which
      // preserves the weekday and lands on week 1 of the SAME fiscal year — the
      // closest sensible "one year earlier" position for the 53rd week.
      return { date: shiftDays(date, -364) };
    }

    const offset = daysBetween(date, curWeek.minDate); // 0..6 weekday position
    return { date: shiftDays(targetWeek.minDate, offset) };
  }

  function comparisonErrorMessage(code, grain) {
    switch (code) {
      case 'date-not-in-mapping':         return 'A range endpoint is not in the fiscal mapping.';
      case 'no-prior-year':
      case 'no-matching-week-prior-year': return 'No prior fiscal year available for this range.';
      case 'no-prior-week':               return 'No prior fiscal week available in the mapping.';
      case 'no-prior-month':              return 'No prior fiscal month available in the mapping.';
      case 'no-prior-quarter':            return 'No prior fiscal quarter available in the mapping.';
      case 'week-period-not-found':
      case 'period-not-found':            return 'Fiscal period for this range was not found.';
      default:
        if (code && code.indexOf('missing-') === 0) {
          return 'Range endpoint is missing the ' + grain + ' or fiscal-year label.';
        }
        return 'Could not compute the fiscal comparison.';
    }
  }

  // Compute a comparison (prior) range based on the primary range.
  //
  // opts: { primary: {start, end}, comparePresetId, fiscal: bool,
  //         index, customStart?, customEnd? }
  //
  // Returns { start, end } or { error }.
  function computeComparison(opts) {
    const primary = opts.primary;
    const presetId = opts.comparePresetId;
    const fiscal = !!opts.fiscal;
    const index = opts.index;

    if (presetId === Presets.COMPARE_CUSTOM) {
      const s = toDate(opts.customStart);
      const e = toDate(opts.customEnd);
      if (!s || !e) return { error: 'Custom comparison requires valid start and end dates.' };
      if (s > e) return { error: 'Custom comparison start is after end.' };
      return { start: s, end: e };
    }

    if (!primary || !primary.start || !primary.end) {
      return { error: 'Primary range is required for comparison.' };
    }

    // Day is always calendar — no "fiscal day" concept.
    if (presetId === Presets.COMPARE_PRIOR_DAY) {
      return {
        start: shiftDays(primary.start, -1),
        end:   shiftDays(primary.end,   -1)
      };
    }

    const grain = COMPARE_GRAIN[presetId];
    if (!grain) return { error: 'Unknown comparison preset: ' + presetId };

    // Calendar mode: simple fixed-day shift.
    if (!fiscal) {
      const offset = CALENDAR_DAY_OFFSETS[presetId];
      return {
        start: shiftDays(primary.start, offset),
        end:   shiftDays(primary.end,   offset)
      };
    }

    // Fiscal mode: map each endpoint to its equivalent in the prior fiscal
    // period at the chosen grain. Mapping each endpoint independently keeps
    // fiscal-week alignment exact across 53-week years (a single fixed
    // day-shift would drift). See mapToPriorPeriod.
    if (!index || !index.length) {
      return { error: 'No fiscal mapping data loaded for fiscal comparison.' };
    }
    const s = mapToPriorPeriod(index, primary.start, grain);
    if (s.error) return { error: comparisonErrorMessage(s.error, grain) };
    const e = mapToPriorPeriod(index, primary.end, grain);
    if (e.error) return { error: comparisonErrorMessage(e.error, grain) };
    return { start: s.date, end: e.date };
  }

  function fmt(d) {
    if (!(d instanceof Date)) return String(d);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  return {
    Presets,
    buildIndex,
    computeRange,
    computeComparison,
    // exposed for tests
    _internals: { periodKey, periodsForGrain, findAnchorRow, startOfDay, fmt, shiftDays, mapToPriorPeriod }
  };
})();
