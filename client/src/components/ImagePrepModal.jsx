import React, { useEffect, useRef, useState } from 'react';
import { Modal } from './ui';
import { useT } from '../prefs';

/**
 * Simple client-side canvas prep before uploading a logo, signature or stamp:
 * trim/fit, boost contrast & clean off-white paper background to transparent PNG.
 */
export default function ImagePrepModal({ open, file, kind, onCancel, onConfirm }) {
  const t = useT();
  const canvasRef = useRef(null);
  const [cleanBg, setCleanBg] = useState(kind === 'signature' || kind === 'stamp');
  const [threshold, setThreshold] = useState(215);
  const [trimEdges, setTrimEdges] = useState(true);
  const [imgEl, setImgEl] = useState(null);

  useEffect(() => {
    setCleanBg(kind === 'signature' || kind === 'stamp');
    if (!file) { setImgEl(null); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setImgEl(img);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file, kind]);

  useEffect(() => {
    if (!imgEl || !canvasRef.current) return;
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(imgEl.width, imgEl.height));
    const w = Math.max(1, Math.round(imgEl.width * scale));
    const h = Math.max(1, Math.round(imgEl.height * scale));
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext('2d');
    tctx.drawImage(imgEl, 0, 0, w, h);

    const imgData = tctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    if (cleanBg) {
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum >= threshold) {
          d[i + 3] = 0;
        } else {
          // Slightly deepen dark ink so signatures/stamps print crisply
          d[i] = Math.max(0, d[i] - 25);
          d[i + 1] = Math.max(0, d[i + 1] - 25);
          d[i + 2] = Math.max(0, d[i + 2] - 25);
        }
      }
      tctx.putImageData(imgData, 0, 0);
    }

    let minX = 0, minY = 0, maxX = w - 1, maxY = h - 1;
    if (trimEdges) {
      minX = w; minY = h; maxX = 0; maxY = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          const isOpaque = d[idx + 3] > 15;
          const isInk = d[idx] < 245 || d[idx + 1] < 245 || d[idx + 2] < 245;
          if (isOpaque && (cleanBg || isInk)) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) { minX = 0; minY = 0; maxX = w - 1; maxY = h - 1; }
    }
    const cw = Math.max(1, maxX - minX + 1);
    const ch = Math.max(1, maxY - minY + 1);
    const out = canvasRef.current;
    out.width = cw;
    out.height = ch;
    const octx = out.getContext('2d');
    octx.clearRect(0, 0, cw, ch);
    octx.drawImage(tmp, minX, minY, cw, ch, 0, 0, cw, ch);
  }, [imgEl, cleanBg, threshold, trimEdges]);

  if (!open || !file) return null;

  const save = () => {
    if (!canvasRef.current) return;
    onConfirm(canvasRef.current.toDataURL('image/png'));
  };

  return (
    <Modal open={open} onClose={onCancel} title={t('Prepare image')} width={520}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <div style={{
          minHeight: 160,
          maxHeight: 280,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1rem',
          borderRadius: 8,
          border: '1px solid var(--border-subtle)',
          backgroundImage: 'linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)',
          backgroundSize: '16px 16px',
          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
          overflow: 'hidden'
        }}>
          <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }} />
        </div>

        <div className="form-grid g2">
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', fontSize: '0.85rem' }}>
            <input type="checkbox" checked={cleanBg} onChange={e => setCleanBg(e.target.checked)} />
            {t('Clean white/grey background')}
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', fontSize: '0.85rem' }}>
            <input type="checkbox" checked={trimEdges} onChange={e => setTrimEdges(e.target.checked)} />
            {t('Auto-trim empty edges')}
          </label>
        </div>

        {cleanBg && (
          <div>
            <div className="form-label">{t('Background cleanup strength')} ({threshold})</div>
            <input type="range" min={160} max={245} value={threshold} onChange={e => setThreshold(Number(e.target.value))} style={{ width: '100%' }} />
          </div>
        )}

        <div className="toolbar-group" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn-action btn-light" onClick={onCancel}>{t('Cancel')}</button>
          <button type="button" className="btn-action btn-blue" onClick={save}>{t('Use this image')}</button>
        </div>
      </div>
    </Modal>
  );
}
