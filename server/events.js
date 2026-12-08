const clients = new Map(); // businessKey -> Set<res>

function keyFor(req) {
  return String(req.actor?.businessId || req.query?.storeId || 'global');
}

function addStream(req, res) {
  const key = keyFor(req);
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);

  if (!clients.has(key)) clients.set(key, new Set());
  clients.get(key).add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = clients.get(key);
    if (set) {
      set.delete(res);
      if (set.size === 0) clients.delete(key);
    }
  });
}

function broadcastChange(key, payload) {
  const set = clients.get(String(key || 'global'));
  if (!set || set.size === 0) return;
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try {
      res.write(frame);
    } catch {
      // Closed socket cleaned up on 'close'
    }
  }
}

module.exports = { addStream, broadcastChange, keyFor };
