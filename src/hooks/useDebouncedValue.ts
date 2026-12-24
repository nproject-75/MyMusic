import { useEffect, useState } from 'react';

/**
 * Returns `value` after it stops changing for `delayMs`. Used to keep
 * search filtering (and any future cloud-backed search) from running —
 * and re-rendering — on every keystroke.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (Object.is(debounced, value)) return;
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, delayMs]);

  return debounced;
}
