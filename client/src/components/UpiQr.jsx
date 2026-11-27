import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { upiLink } from '../utils/printFormat';

/** Scan-to-pay UPI QR code for a store (made on this PC, no internet needed). */
export default function UpiQr({ store, amount, note, size = 84, label = 'Scan to pay' }) {
  const [src, setSrc] = useState('');
  const link = upiLink(store, amount, note);
  useEffect(() => {
    let alive = true;
    if (!link) { setSrc(''); return undefined; }
    QRCode.toDataURL(link, { margin: 0, width: size * 3, errorCorrectionLevel: 'M' })
      .then(url => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; };
  }, [link, size]);
  if (!link || !src) return null;
  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <img src={src} alt="UPI QR" style={{ width: size, height: size, imageRendering: 'pixelated' }} />
      <div style={{ fontSize: '7pt', lineHeight: 1.1, textAlign: 'center' }}>{label}{Number(amount) > 0 ? ` ₹${Number(amount).toFixed(2)}` : ''}</div>
      <div style={{ fontSize: '6.5pt', lineHeight: 1.1 }}>{store.upiId}</div>
    </div>
  );
}
