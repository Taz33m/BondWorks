import { Client } from '@stomp/stompjs';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WS_URL } from './api';

// STOMP and the polling fallback refresh the same snapshot, including quotes
// already received before subscription or during a reconnect.
export function useLiveRfq(rfqId: string | undefined) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!rfqId) return;
    let disposed = false;
    const refresh = () => {
      if (disposed) return;
      void queryClient.invalidateQueries({ queryKey: ['rfq', rfqId] });
      void queryClient.invalidateQueries({ queryKey: ['quotes', rfqId] });
    };
    const client = new Client({
      brokerURL: WS_URL,
      reconnectDelay: 1200,
      onWebSocketClose: () => { if (!disposed) setConnected(false); },
      onConnect: () => {
        if (disposed) return;
        setConnected(true);
        client.subscribe(`/topic/rfqs/${rfqId}/quotes`, refresh);
        client.subscribe(`/topic/rfqs/${rfqId}/status`, refresh);
        refresh();
      }
    });
    client.activate();
    return () => {
      disposed = true;
      void client.deactivate();
    };
  }, [rfqId, queryClient]);
  return connected && Boolean(rfqId);
}
