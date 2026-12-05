const MAX_GUESTS = 8;

class Room {
  constructor(id, host) {
    this.id = id;
    this.host = host || null;
    this.guests = new Map();
    this.createdAt = Date.now();
  }

  attachHost(connection) {
    if (this.host) {
      return false;
    }
    this.host = connection;
    return true;
  }

  detachHost() {
    this.host = null;
  }

  addGuest(connection) {
    if (this.guests.size >= MAX_GUESTS) {
      return false;
    }
    this.guests.set(connection.id, connection);
    return true;
  }

  removeGuest(id) {
    this.guests.delete(id);
  }

  hasGuest(id) {
    return this.guests.has(id);
  }

  guestIds() {
    return [...this.guests.keys()];
  }

  guestCount() {
    return this.guests.size;
  }

  sendToHost(message) {
    if (!this.host) {
      return false;
    }
    this.host.send(message);
    return true;
  }

  sendToGuest(id, message) {
    const guest = this.guests.get(id);
    if (!guest) {
      return false;
    }
    guest.send(message);
    return true;
  }

  sendToAllGuests(message) {
    let sent = 0;
    for (const guest of this.guests.values()) {
      guest.send(message);
      sent += 1;
    }
    return sent;
  }

  closeGuests(code) {
    for (const guest of this.guests.values()) {
      guest.send({ t: 'bye', code });
      guest.close();
    }
    this.guests.clear();
  }

  closeAll(code) {
    this.closeGuests(code);
    if (this.host) {
      this.host.send({ t: 'bye', code });
      this.host.close();
      this.host = null;
    }
  }
}

module.exports = { MAX_GUESTS, Room };
