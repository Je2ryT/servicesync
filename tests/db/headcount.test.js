// Migration 017: head counts on each service and event, and the period summary report.
import { describe, it, expect, beforeAll } from 'vitest';
import { freshDb, as, admin, seedChurch, JERRY, ANNA, STRANGER } from './harness.js';

let db;
beforeAll(async () => {
  db = await freshDb(); await seedChurch(db);
  await admin(db, `insert into sundays (id, date, published, special, title, services) values
    ('2026-11-04-ev-abc1234', '2026-11-04', false, true, 'Prayer night', '{"ev":{}}'),
    ('2026-11-06-ev-def5678', '2026-11-06', false, true, 'Youth night', '{"ev":{}}')`);
  await admin(db, `insert into members (id, name, category_id, created_by, created_at) values
    ('rita', 'Regular Rita', 'congregation', 'import', '2026-01-10'),
    ('nina', 'New Nina', 'visitors', 'anna@montcarmel.org', '2026-11-01 10:15+00')`);
  await admin(db, `insert into attendance (member_id, date, svc) values ('rita', '2026-10-25', 'en'), ('rita', '2026-11-01', 'en'), ('nina', '2026-11-01', 'en'), ('nina', '2026-11-04', 'ev')`);
}, 60000);

describe('head counts (017)', () => {
  it('the roster records adults and kids on a published service', async () => {
    const r = await as(db, ANNA, `select adults, kids, counted_by from save_headcount('2026-11-01', 'en', 120, 35)`, [], { keep: true });
    expect(r).toEqual([{ adults: 120, kids: 35, counted_by: 'anna' }]);
    await as(db, ANNA, `select save_headcount('2026-11-01', 'fr', 80, null)`, [], { keep: true });
    const fr = await admin(db, `select adults, kids from service_reports where sunday_id = '2026-11-01' and svc = 'fr'`);
    expect(fr).toEqual([{ adults: 80, kids: null }]);
  });

  it('keeps the notes already written on that report', async () => {
    await as(db, ANNA, `select save_report('2026-11-01', 'en', 'summary', null, 'Great Sunday')`, [], { keep: true });
    await as(db, ANNA, `select save_headcount('2026-11-01', 'en', 125, 35)`, [], { keep: true });
    expect(await admin(db, `select summary, adults from service_reports where sunday_id = '2026-11-01' and svc = 'en'`)).toEqual([{ summary: 'Great Sunday', adults: 125 }]);
  });

  it('only admins can count an unpublished event; strangers never can', async () => {
    await expect(as(db, ANNA, `select save_headcount('2026-11-04-ev-abc1234', 'ev', 40, 10)`)).rejects.toThrow(/roster/);
    await expect(as(db, STRANGER, `select save_headcount('2026-11-01', 'en', 1, 1)`)).rejects.toThrow(/roster/);
    await as(db, JERRY, `select save_headcount('2026-11-04-ev-abc1234', 'ev', 40, 10)`, [], { keep: true });
  });

  it('rejects negative numbers and unknown services', async () => {
    await expect(as(db, JERRY, `select save_headcount('2026-11-01', 'en', -1, 0)`)).rejects.toThrow();
    await expect(as(db, JERRY, `select save_headcount('2026-11-01', 'xx', 1, 0)`)).rejects.toThrow(/Unknown service/);
  });
});

describe('period summary report (017)', () => {
  it('lists services and events held, with head counts and check-ins, and people added', async () => {
    const r = await as(db, JERRY, `select date::text, kind, name, adults, kids, headcount, checked_in, first_time, member_id from report_period_summary('2026-11-01', '2026-11-07')`);
    expect(r).toEqual([
      { date: '2026-11-01', kind: 'service', name: 'en', adults: 125, kids: 35, headcount: 160, checked_in: 2, first_time: 1, member_id: null },
      { date: '2026-11-01', kind: 'service', name: 'fr', adults: 80, kids: null, headcount: 80, checked_in: 0, first_time: 0, member_id: null },
      { date: '2026-11-01', kind: 'person', name: 'New Nina', adults: null, kids: null, headcount: null, checked_in: null, first_time: null, member_id: 'nina' },
      { date: '2026-11-04', kind: 'event', name: 'Prayer night', adults: 40, kids: 10, headcount: 50, checked_in: 1, first_time: 0, member_id: null },
    ]);   // Youth night: unpublished, nobody counted or checked in — not held
  });

  it('a day on its own, and the coordinators see the published services', async () => {
    const day = await as(db, ANNA, `select kind, name from report_period_summary('2026-11-01', '2026-11-01')`);
    expect(day.map(x => x.kind + ':' + x.name)).toEqual(['service:en', 'service:fr', 'person:New Nina']);
    expect(await as(db, STRANGER, `select count(*)::int n from report_period_summary('2026-01-01', '2026-12-31')`)).toEqual([{ n: 0 }]);
  });

  it('can be emailed weekly', async () => {
    await as(db, JERRY, `insert into report_schedules (report, recipients) values ('summary', array['jerry@montcarmel.org'])`);
  });

  it('a weekly summary email covers the week that just ended', async () => {
    const { scheduledReports } = await import('../../server/cron.js');
    const mail = [];
    const fetch = async (url, o) => { mail.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ id: 're-1' }) }; };
    const dbi = { q: async (t, p) => (await db.query(t, p)).rows };
    await admin(db, `delete from report_schedules`);
    await admin(db, `insert into report_schedules (id, report, params, recipients, weekday, lang) values ('rs-sum', 'summary', '{"range":"week","at":"2026-01-01"}', '{jerry@montcarmel.org}', 1, 'en')`);
    const r = await scheduledReports({ db: dbi, env: { RESEND_API_KEY: 're', MAIL_FROM: 'x@y.org' }, fetch, now: new Date('2026-11-02T12:00:00Z') });   // a Monday
    expect(r).toMatchObject({ reports: 1, sent: 1 });
    expect(mail[0].subject).toBe('Period summary · 2 services · 0 events · 240 counted · 1 new person');   // Oct 26 – Nov 1; the Nov 4 event is next week
    const csv = Buffer.from(mail[0].attachments[0].content, 'base64').toString('utf8');
    expect(csv).toContain('2026-11-01,Service,English service,125,35,160,2,1,');
    expect(csv).toContain('2026-11-01,New person,New Nina');
  });
});
