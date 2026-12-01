// Period reports (017): day / week / month / year ranges and the period summary.
import { describe, it, expect } from 'vitest';
import { rangeOf, shiftPeriod, isPeriod, reportDef, reportCsv, periodTotals, summaryOf, cellText } from '../src/reportdefs.js';

const rows = [
  { date: '2026-11-01', kind: 'service', name: 'en', sunday_id: '2026-11-01', svc: 'en', adults: 120, kids: 35, headcount: 155, checked_in: 40, first_time: 2 },
  { date: '2026-11-01', kind: 'service', name: 'fr', sunday_id: '2026-11-01', svc: 'fr', adults: null, kids: null, headcount: null, checked_in: 30, first_time: 0 },
  { date: '2026-11-01', kind: 'person', name: 'New Nina', member_id: 'nina', by_whom: 'anna@montcarmel.org' },
  { date: '2026-11-04', kind: 'event', name: 'Prayer night', sunday_id: '2026-11-04-ev-a', svc: 'ev', adults: 40, kids: 10, headcount: 50, checked_in: 1, first_time: 0 },
];

describe('periods', () => {
  it('a day, a week (Monday to Sunday), a month and a year around a date', () => {
    expect(rangeOf('day', '2026-11-30', '2026-11-26')).toEqual({ from: '2026-11-26', to: '2026-11-26' });
    expect(rangeOf('week', '2026-11-30', '2026-11-29')).toEqual({ from: '2026-11-23', to: '2026-11-29' });   // a Sunday ends its week
    expect(rangeOf('week', '2026-11-30', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(rangeOf('month', '2026-11-30', '2024-02-10')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(rangeOf('year', '2026-11-30')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(rangeOf('month', '2026-11-30', 'nonsense')).toEqual({ from: '2026-11-01', to: '2026-11-30' });   // bad date: today
    expect(rangeOf('4w', '2026-11-30', '2020-01-01')).toEqual({ from: '2026-11-03', to: '2026-11-30' });   // rolling ranges ignore the date
  });
  it('steps back and forward one period', () => {
    expect(shiftPeriod('month', '2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftPeriod('week', '2026-11-30', -1)).toBe('2026-11-23');
    expect(shiftPeriod('day', '2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftPeriod('year', '2026-06-15', -1).slice(0, 4)).toBe('2025');
    expect(isPeriod('month')).toBe(true); expect(isPeriod('12w')).toBe(false);
  });
});

describe('period summary', () => {
  it('totals services, events, head counts, check-ins and new people', () => {
    expect(periodTotals(rows)).toEqual({ services: 2, events: 1, counted: 2, adults: 160, kids: 45, headcount: 205, checkedIn: 71, firstTime: 2, people: 1, avg: 103 });
    expect(summaryOf(reportDef('summary'), rows, 'en')).toBe('2 services · 1 event · 205 counted · 1 new person');
  });
  it('downloads as one CSV, in English or French', () => {
    const def = reportDef('summary'); expect(def.noSchedule).toBeFalsy();
    const en = reportCsv(def, rows, { lang: 'en' }).split('\r\n');
    expect(en[0]).toBe('﻿Date,What,Name,Adults,Kids,Head count,Checked in,First visit,Added by');
    expect(en[1]).toBe('2026-11-01,Service,English service,120,35,155,40,2,');
    expect(en[3]).toBe('2026-11-01,New person,New Nina,,,,,,anna@montcarmel.org');
    expect(en[4]).toBe('2026-11-04,Event,Prayer night,40,10,50,1,0,');
    expect(cellText({ fmt: 'item' }, 'fr', { lang: 'fr' })).toBe('Culte en français');
  });
  it('turns a month into the database arguments', () => {
    expect(reportDef('summary').args({ range: 'month', at: '2026-10-12' }, '2026-11-30')).toEqual({ p_from: '2026-10-01', p_to: '2026-10-31' });
  });
});
