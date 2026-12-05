const COLORS = [
  '#e06c75',
  '#61afef',
  '#98c379',
  '#e5c07b',
  '#c678dd',
  '#56b6c2',
  '#d19a66',
  '#7f9cf5',
  '#f472b6'
];

function uniqueName(candidate, used) {
  const base = String(candidate || 'guest').slice(0, 64).trim() || 'guest';
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base} (${suffix})`)) {
    suffix += 1;
  }
  const name = `${base} (${suffix})`;
  used.add(name);
  return name;
}

function createRoster(hostName, guests) {
  const used = new Set();
  const host = {
    id: 'host',
    name: uniqueName(hostName || 'host', used),
    color: COLORS[0]
  };
  const participants = [host];
  for (const guest of guests) {
    participants.push({
      id: guest.id,
      name: uniqueName(guest.name || 'guest', used),
      color: guest.color || COLORS[participants.length % COLORS.length]
    });
  }
  return participants;
}

module.exports = { COLORS, createRoster, uniqueName };
