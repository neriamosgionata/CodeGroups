class Session {
  constructor(context) {
    this.context = context;
    this.state = 'idle';
    this.role = null;
  }

  setState(state, detail) {
    this.state = state;
    const status = this.status;
    if (status) {
      status.set(state, detail);
    }
  }

  async start() {
    throw new Error('Start Session is not available until the session layer is enabled.');
  }

  async join() {
    throw new Error('Join Session is not available until the session layer is enabled.');
  }

  async leave() {
    this.setState('idle');
  }

  async toggleFollow() {
    throw new Error('No active session.');
  }

  dispose() {}
}

module.exports = { Session };
