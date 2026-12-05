function createThrottle(fn, ms = 50) {
  let timer = null;
  let args = null;
  return {
    run(...next) {
      args = next;
      if (timer) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        const pending = args;
        args = null;
        if (pending) {
          fn(...pending);
        }
      }, ms);
      timer.unref?.();
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
      }
      timer = null;
      args = null;
    }
  };
}

module.exports = { createThrottle };
