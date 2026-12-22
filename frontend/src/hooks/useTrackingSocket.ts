import { useEffect, useState } from 'react';
import { getTrackingWsUrl } from '../api';

export interface TrackingFrame {
  booking_id?: number;
  progress_pct?: number;
  lat?: number;
  lng?: number;
  status?: string;
  source_type?: string;
}

export function useTrackingSocket(
  bookingId: number | null | undefined,
  onUpdate: (frame: TrackingFrame) => void
): { wsConnected: boolean; sourceLabel: string } {
  const [wsConnected, setWsConnected] = useState(false);
  const [sourceLabel, setSourceLabel] = useState('http_polling');

  useEffect(() => {
    const wsUrl = getTrackingWsUrl();
    const token = localStorage.getItem('riderx_token');
    if (!wsUrl || !token || !bookingId) {
      setWsConnected(false);
      setSourceLabel('http_polling');
      return;
    }

    let closed = false;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        if (closed || !ws) return;
        setWsConnected(true);
        ws.send(JSON.stringify({ type: 'auth', token, booking_id: bookingId }));
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'tracking_progress' || msg.type === 'location_update' || msg.type === 'status_update') {
            if (msg.source_type) setSourceLabel(msg.source_type);
            onUpdate(msg);
          }
        } catch {
          // ignore malformed WS frames
        }
      };
      ws.onclose = () => {
        if (!closed) setWsConnected(false);
      };
      ws.onerror = () => {
        if (!closed) setWsConnected(false);
      };
    } catch {
      setWsConnected(false);
    }

    return () => {
      closed = true;
      if (ws && ws.readyState < 2) {
        ws.close();
      }
    };
  }, [bookingId]);

  return { wsConnected, sourceLabel };
}
