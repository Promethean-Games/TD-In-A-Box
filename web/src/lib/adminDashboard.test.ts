import { describe, expect, it } from 'vitest';
import { exportAuditEventsCsv, type AdminAuditEvent } from './adminDashboard';

describe('admin audit exports', () => {
  it('escapes CSV fields and includes only the selected server events', () => {
    const event: AdminAuditEvent = {
      id: 1,
      occurred_at: '2026-12-18T12:00:00.000Z',
      request_id: 'request-fixture-001',
      actor_id: 'admin-1',
      event_category: 'moderation',
      action: 'TERMINATE',
      entity_type: 'tdtv_broadcast',
      entity_id: 'broadcast-1',
      outcome: 'success',
      reason: 'Copyright complaint: "reported clip"',
      previous_values: { status: 'LIVE' },
      new_values: { status: 'ENDED' }
    };

    const csv = exportAuditEventsCsv([event]);

    expect(csv.split('\r\n')[0]).toBe(
      '"occurred_at","request_id","actor_id","event_category","action","entity_type","entity_id","outcome","reason","previous_values","new_values"'
    );
    expect(csv).toContain('"2026-12-18T12:00:00.000Z","request-fixture-001","admin-1","moderation"');
    expect(csv).toContain('"Copyright complaint: ""reported clip"""');
    expect(csv).toContain('"{""status"":""LIVE""}"');
  });

  it('exports an empty result as a header row rather than fabricated records', () => {
    const csv = exportAuditEventsCsv([]);
    expect(csv.split('\r\n')).toHaveLength(1);
    expect(csv).toContain('"new_values"');
  });

  it('neutralizes spreadsheet formulas in user-controlled audit text', () => {
    const csv = exportAuditEventsCsv([{
      id: 2,
      occurred_at: '2026-12-18T12:00:00.000Z',
      request_id: 'request-fixture-002',
      actor_id: null,
      event_category: 'moderation',
      action: 'TERMINATE',
      entity_type: 'tdtv_broadcast',
      entity_id: null,
      outcome: 'success',
      reason: '=HYPERLINK("https://example.invalid")',
      previous_values: {},
      new_values: {}
    }]);
    expect(csv).toContain(`"'=HYPERLINK(""https://example.invalid"")"`);
  });
});
