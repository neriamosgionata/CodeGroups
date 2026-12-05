function initialFollowState() {
  return { active: false, held: false, path: null, selection: null, reason: null };
}

function reduceFollow(state, action) {
  switch (action.type) {
    case 'activate':
      if (!action.path || !action.selection) {
        return state;
      }
      return { active: true, held: true, path: action.path, selection: action.selection, reason: null };
    case 'update':
      if (!state.active) {
        return state;
      }
      return { ...state, path: action.path || state.path, selection: action.selection || state.selection };
    case 'release':
      return initialFollowState();
    case 'target-missing':
      return { ...initialFollowState(), reason: 'missing' };
    default:
      return state;
  }
}

module.exports = { initialFollowState, reduceFollow };
