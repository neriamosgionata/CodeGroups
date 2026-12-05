const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_GUESTS, Room } = require('../relay/room');

function fake(id) {
  const sent = [];
  return {
    id,
    sent,
    send(message) {
      sent.push(message);
    },
    close() {
      this.closed = true;
    }
  };
}

test('a room accepts one host and caps guests', () => {
  const host = fake('host');
  const room = new Room('r1', host);
  assert.equal(room.attachHost(fake('other')), false);
  for (let i = 0; i < MAX_GUESTS; i += 1) {
    assert.equal(room.addGuest(fake(`g${i}`)), true);
  }
  assert.equal(room.addGuest(fake('overflow')), false);
  assert.equal(room.guestCount(), MAX_GUESTS);
});

test('guest data goes to the host and host data to one guest', () => {
  const host = fake('host');
  const guest = fake('g1');
  const other = fake('g2');
  const room = new Room('r1', host);
  room.addGuest(guest);
  room.addGuest(other);

  assert.equal(room.sendToHost({ t: 'data', payload: 'x', from: 'g1' }), true);
  assert.deepEqual(host.sent, [{ t: 'data', payload: 'x', from: 'g1' }]);

  assert.equal(room.sendToGuest('g2', { t: 'data', payload: 'y' }), true);
  assert.equal(guest.sent.length, 0);
  assert.deepEqual(other.sent, [{ t: 'data', payload: 'y' }]);
});

test('removing a guest frees the slot and closing notifies everyone', () => {
  const host = fake('host');
  const guest = fake('g1');
  const room = new Room('r1', host);
  room.addGuest(guest);
  room.removeGuest('g1');
  assert.equal(room.guestCount(), 0);

  const remaining = fake('g2');
  room.addGuest(remaining);
  room.closeAll('host-ended');
  assert.deepEqual(remaining.sent, [{ t: 'bye', code: 'host-ended' }]);
  assert.equal(remaining.closed, true);
  assert.equal(room.guestCount(), 0);
  assert.equal(host.closed, true);
});
