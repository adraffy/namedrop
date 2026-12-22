// Radix adds a few <style> tags of its own: to lock scrolling behind a dialog and to hide a
// menu's scrollbar. The page's CSP refuses them unless they carry this load's nonce.
export const nonce = document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')?.nonce ?? '';

// where react-remove-scroll looks for it
Object.assign(globalThis, { __webpack_nonce__: nonce });
