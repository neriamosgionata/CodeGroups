const MAX_HISTORY_OPS = 256;
const MAX_HISTORY_BYTES = 1024 * 1024;
const MAX_OP_TEXT = 64 * 1024;

class SyncError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SyncError';
  }
}

function createState(text = '') {
  return {
    text,
    version: 0,
    history: [],
    floor: 0,
    applied: new Map(),
    appliedOrder: []
  };
}

function isInsert(op) {
  return op.text.length > 0;
}

function lengthOf(op) {
  return op.end - op.start;
}

function transformInsert(incoming, against) {
  const result = { ...incoming };
  if (isInsert(against)) {
    if (against.start <= result.start) {
      result.start += against.text.length;
      result.end += against.text.length;
    }
    return result;
  }
  const deleteLength = lengthOf(against);
  if (against.end <= result.start) {
    result.start -= deleteLength;
    result.end -= deleteLength;
  } else if (against.start < result.start && result.start < against.end) {
    result.start = against.start;
    result.end = against.start;
  }
  return result;
}

function transformDelete(incoming, against) {
  const result = { ...incoming };
  if (isInsert(against)) {
    if (against.start <= result.start) {
      result.start += against.text.length;
      result.end += against.text.length;
    } else if (against.start < result.end) {
      result.end += against.text.length;
    }
    return result;
  }

  const q = against.start;
  const m = lengthOf(against);
  const aStart = result.start;
  const aEnd = result.end;

  if (aEnd <= q) {
    return result;
  }
  if (aStart >= q + m) {
    result.start -= m;
    result.end -= m;
    return result;
  }
  if (q <= aStart && aEnd <= q + m) {
    result.start = 0;
    result.end = 0;
    return result;
  }
  if (aStart <= q && q + m <= aEnd) {
    result.end -= m;
    return result;
  }
  if (aStart < q && q < aEnd && aEnd <= q + m) {
    result.end = q;
    return result;
  }
  if (q <= aStart && aStart < q + m && q + m < aEnd) {
    result.start = q;
    result.end = aEnd - m;
    return result;
  }
  return result;
}

function transform(op, against) {
  return isInsert(op) ? transformInsert(op, against) : transformDelete(op, against);
}

function applyToText(text, op) {
  if (isInsert(op)) {
    return text.slice(0, op.start) + op.text + text.slice(op.end);
  }
  return text.slice(0, op.start) + text.slice(op.end);
}

function snapshot(state) {
  return { text: state.text, version: state.version };
}

function trim(state) {
  while (state.history.length > MAX_HISTORY_OPS) {
    state.history.shift();
  }
  let bytes = state.history.reduce((total, entry) => total + entry.op.text.length + 32, 0);
  while (state.history.length > 1 && bytes > MAX_HISTORY_BYTES) {
    const removed = state.history.shift();
    bytes -= removed.op.text.length + 32;
  }
  state.floor = state.history.length > 0 ? state.history[0].version - 1 : state.version;
}

function remember(state, opId, version) {
  state.applied.set(opId, version);
  state.appliedOrder.push(opId);
  while (state.appliedOrder.length > MAX_HISTORY_OPS * 4) {
    const oldest = state.appliedOrder.shift();
    state.applied.delete(oldest);
  }
}

function applyOp(state, op) {
  if (!op || typeof op.opId !== 'string' || op.opId.length === 0) {
    throw new SyncError('Operation has no id.');
  }
  for (const field of ['baseVersion', 'start', 'end']) {
    if (!Number.isInteger(op[field]) || op[field] < 0) {
      throw new SyncError(`Operation ${field} is invalid.`);
    }
  }
  if (typeof op.text !== 'string') {
    throw new SyncError('Operation text is invalid.');
  }
  if (op.end < op.start) {
    throw new SyncError('Operation range is inverted.');
  }
  if (op.end === op.start && op.text.length === 0) {
    throw new SyncError('Operation is empty.');
  }
  if (op.text.length > 0 && op.end !== op.start) {
    throw new SyncError('Replace operations must be sent as a delete followed by an insert.');
  }
  if (op.baseVersion > state.version) {
    throw new SyncError('Operation is based on a newer version.');
  }
  if (state.applied.has(op.opId)) {
    return { duplicate: true, version: state.applied.get(op.opId) };
  }
  if (op.baseVersion < state.floor) {
    return { snapshot: snapshot(state) };
  }

  let transformed = { start: op.start, end: op.end, text: op.text };
  if (op.baseVersion < state.version) {
    for (const entry of state.history) {
      if (entry.version > op.baseVersion) {
        transformed = transform(transformed, entry.op);
      }
    }
  }
  if (transformed.end < transformed.start) {
    transformed.end = transformed.start;
  }
  if (transformed.end === transformed.start && transformed.text.length === 0) {
    const version = state.version;
    remember(state, op.opId, version);
    return { noop: true, version, op: { ...transformed, opId: op.opId } };
  }
  if (transformed.start > state.text.length || transformed.end > state.text.length) {
    throw new SyncError('Operation is outside the document.');
  }

  state.text = applyToText(state.text, transformed);
  state.version += 1;
  const canonical = {
    opId: op.opId,
    baseVersion: op.baseVersion,
    start: transformed.start,
    end: transformed.end,
    text: transformed.text,
    version: state.version
  };
  state.history.push({ version: state.version, op: transformed });
  trim(state);
  remember(state, op.opId, state.version);
  return { op: canonical, version: state.version, text: state.text };
}

function diff(oldText, newText) {
  if (oldText === newText) {
    return null;
  }
  let prefix = 0;
  const max = Math.min(oldText.length, newText.length);
  while (prefix < max && oldText[prefix] === newText[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < max - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    start: prefix,
    end: oldText.length - suffix,
    text: newText.slice(prefix, newText.length - suffix)
  };
}

function recordLocal(state, nextText, opId) {
  if (nextText === state.text) {
    return null;
  }
  const change = diff(state.text, nextText);
  if (!change) {
    return null;
  }
  const ops = [];
  let base = state.version;
  let remaining = change.end - change.start;
  while (remaining > 0) {
    const size = Math.min(remaining, MAX_OP_TEXT);
    state.version += 1;
    const remove = {
      start: change.start,
      end: change.start + size,
      text: '',
      opId: `${opId}:d${ops.length}`,
      baseVersion: base,
      version: state.version
    };
    state.history.push({ version: state.version, op: { start: remove.start, end: remove.end, text: '' } });
    remember(state, remove.opId, state.version);
    ops.push(remove);
    base = state.version;
    remaining -= size;
  }
  for (let offset = 0; offset < change.text.length; offset += MAX_OP_TEXT) {
    const text = change.text.slice(offset, offset + MAX_OP_TEXT);
    state.version += 1;
    const insert = {
      start: change.start + offset,
      end: change.start + offset,
      text,
      opId: `${opId}:i${offset}`,
      baseVersion: base,
      version: state.version
    };
    state.history.push({ version: state.version, op: { start: insert.start, end: insert.start, text } });
    remember(state, insert.opId, state.version);
    ops.push(insert);
    base = state.version;
  }
  state.text = nextText;
  trim(state);
  return ops;
}

function applyContentChanges(base, changes) {
  let text = base;
  const ordered = changes.length > 1
    ? [...changes].sort((left, right) => right.rangeOffset - left.rangeOffset)
    : changes;
  for (const change of ordered) {
    text = text.slice(0, change.rangeOffset) + change.text + text.slice(change.rangeOffset + change.rangeLength);
  }
  return text;
}

function applySnapshot(state, next) {
  state.text = next.text;
  state.version = next.version;
  state.history = [];
  state.floor = next.version;
  state.applied.clear();
  state.appliedOrder = [];
}

module.exports = {
  applyContentChanges,
  applyOp,
  applySnapshot,
  createState,
  diff,
  recordLocal,
  snapshot
};
