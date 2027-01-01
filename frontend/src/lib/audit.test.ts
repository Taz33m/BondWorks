import { expect, it } from 'vitest';
import { auditCsv } from './audit';

it('exports the displayed audit events with UTC times, escaped payloads and full IDs', () => {
  const csv = auditCsv([{ id: 'event-id', rfq_id: 'rfq-id', entity_id: 'entity-id', actor: '=name',
    event_type: 'RFQ_CREATED', created_at: '2027-01-01T12:00:00-05:00', payload: { text: 'a,b' } }]);
  expect(csv.split('\r\n')).toHaveLength(3);
  expect(csv).toContain('"2027-01-01 17:00:00.000","event-id","RFQ_CREATED","rfq-id"');
  expect(csv).toContain(`"entity-id","'=name","{""text"":""a,b""}"`);
});
