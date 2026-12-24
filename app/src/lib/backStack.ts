// LIFO back-handler stack shared by modals, bottom sheets, action sheets, and popovers
// so hardware/gesture Back (and Escape) dismiss only the topmost active layer.

export interface BackRegistration {
  unregister: () => void;
  isTop: () => boolean;
}

let nextId = 0;
const stack: { id: number; onBack: () => boolean | void }[] = [];

export function registerBackHandler(onBack: () => boolean | void): BackRegistration {
  const id = ++nextId;
  stack.push({ id, onBack });
  return {
    unregister: () => {
      const idx = stack.findIndex((entry) => entry.id === id);
      if (idx !== -1) stack.splice(idx, 1);
    },
    isTop: () => stack.length > 0 && stack[stack.length - 1].id === id,
  };
}

export function dispatchBackStack(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const res = stack[i].onBack();
    if (res !== false) return true;
  }
  return false;
}

export function resetBackStackForTests() {
  stack.length = 0;
}
