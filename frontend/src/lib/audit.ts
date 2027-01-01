import type { AnyRecord } from './api';
import { utc } from './format';

function csvField(value: unknown) {
  const text = String(value ?? '');
  const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function auditCsv(events: AnyRecord[]) {
  const rows = [
    ['Timestamp (UTC)', 'Event ID', 'Event Type', 'RFQ ID', 'Entity Type', 'Entity ID', 'Actor', 'Details', 'Event order'],
    ...events.map(event => [
      utc(event.created_at), event.id, event.event_type, event.rfq_id, event.entity_type, event.entity_id,
      event.actor, JSON.stringify(event.payload), event.event_order
    ])
  ];
  return rows.map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

export function exportAudit(events: AnyRecord[]) {
  const url = URL.createObjectURL(new Blob([auditCsv(events)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `bondworks-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
