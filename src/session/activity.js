const EDITING_TTL_MS = 2000;

class ActivityTracker {
  constructor({ ttlMs = EDITING_TTL_MS, onChange } = {}) {
    this.ttlMs = ttlMs;
    this.onChange = onChange;
    this.editing = new Map();
    this.timer = null;
  }

  mark(id, path, now = Date.now()) {
    if (!id || !path) {
      return;
    }
    this.editing.set(id, { path, until: now + this.ttlMs });
    this.schedule(now);
  }

  forget(id) {
    if (this.editing.delete(id)) {
      this.schedule();
    }
  }

  prune(now = Date.now()) {
    let changed = false;
    for (const [id, entry] of this.editing) {
      if (entry.until <= now) {
        this.editing.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  schedule(now = Date.now()) {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    let earliest = Infinity;
    for (const entry of this.editing.values()) {
      if (entry.until < earliest) {
        earliest = entry.until;
      }
    }
    if (!Number.isFinite(earliest)) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      const changed = this.prune();
      if (changed && this.onChange) {
        this.onChange();
      }
      this.schedule();
    }, Math.max(0, earliest - now));
    this.timer.unref?.();
  }

  clear() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.editing.clear();
  }
}

function buildParticipants({ roster, presencePaths, editing, selfId, now = Date.now() }) {
  const list = Array.isArray(roster) ? roster : [];
  return list.map((participant) => {
    const edit = editing instanceof Map ? editing.get(participant.id) : null;
    const editingNow = Boolean(edit && edit.until > now);
    const path = editingNow ? edit.path : (presencePaths?.get(participant.id) || null);
    return {
      id: participant.id,
      name: participant.name || 'guest',
      color: participant.color || null,
      self: participant.id === selfId,
      path,
      editing: editingNow
    };
  });
}

module.exports = { ActivityTracker, buildParticipants, EDITING_TTL_MS };
