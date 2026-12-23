import 'fake-indexeddb/auto';

// Node does not implement these browser APIs used by auxiliary UI code.
if (typeof globalThis.URL.createObjectURL !== 'function') {
  // @ts-expect-error test polyfill
  globalThis.URL.createObjectURL = () => 'blob:test';
}
if (typeof globalThis.URL.revokeObjectURL !== 'function') {
  // @ts-expect-error test polyfill
  globalThis.URL.revokeObjectURL = () => undefined;
}

// jsdom polyfills: media elements and matchMedia are not implemented.
if (typeof window !== 'undefined') {
  if (!window.matchMedia) {
    // @ts-expect-error test polyfill
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    });
  }

  const mediaProto = window.HTMLMediaElement?.prototype;
  if (mediaProto) {
    Object.defineProperty(mediaProto, 'play', {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    });
    Object.defineProperty(mediaProto, 'pause', { configurable: true, writable: true, value: () => undefined });
    Object.defineProperty(mediaProto, 'load', { configurable: true, writable: true, value: () => undefined });
  }

  if (!Element.prototype.scrollTo) {
    // @ts-expect-error test polyfill
    Element.prototype.scrollTo = () => undefined;
  }
  if (!window.scrollTo) {
    // @ts-expect-error test polyfill
    window.scrollTo = () => undefined;
  }
}
