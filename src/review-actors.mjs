// Keep the destination with the heartbeat. A follower need not own a review tab.
export function listenerCursor(outDir, { agentId, tool }) {
  return 'listen:' + JSON.stringify([outDir, agentId, tool]);
}

export function listeners(db, outDir, opener, now = Date.now()) {
  const candidates = new Map();
  if (opener && opener.tool !== 'user') candidates.set(opener.agentId, opener.tool);
  if (db) {
    const rows = db.prepare(
      "SELECT substr(consumer, 8) AS id FROM cursors WHERE consumer LIKE 'listen:%' AND seen_at > ?",
    ).all(now - 10_000);
    for (const { id } of rows) {
      let cursor;
      try { cursor = JSON.parse(id); } catch { /* Older cursors contain just the session identity. */ }
      if (Array.isArray(cursor) && cursor.length === 3) {
        if (cursor[0] === outDir) candidates.set(cursor[1], cursor[2]);
      } else if (!candidates.has(id)) {
        const session = db.prepare(
          'SELECT tool FROM sessions WHERE agent_id = ? ORDER BY started_at DESC LIMIT 1',
        ).get(id);
        candidates.set(id, session?.tool ?? null);
      }
    }
  }
  return {
    status: candidates.size ? 'listening' : db ? 'none' : 'unknown',
    tool: candidates.size === 1 ? [...candidates.values()][0] : null,
  };
}

// A lease names its worker only while the task is still claimed.
export function activeWorkers(db, now = Date.now()) {
  if (!db) return [];
  return db.prepare(`
    SELECT t.id, t.comment, t.status, t.claimed_by AS owner,
      COALESCE(json_extract(t.extra, '$.claimedTool'), s.tool) AS tool
    FROM tasks t LEFT JOIN sessions s ON s.id = t.claimed_by
    WHERE t.claimed_by IS NOT NULL AND (t.claim_expires_at IS NULL OR t.claim_expires_at >= ?)
  `).all(now);
}
