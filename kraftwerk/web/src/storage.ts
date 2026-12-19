/**
 * What this browser remembers of how you left the interface — a fold, a width, a choice (`kept`: localStorage) —
 * and what this tab does until it closes (`keptInTab`: sessionStorage). The one way to both: a store that is off,
 * full or private never breaks the page — a read finds nothing, a write is dropped — so no caller guards it.
 */
function store(area: () => Storage) {
  return {
    /** The value under `key`, or null: nothing kept, or no store. */
    get(key: string): string | null {
      try {
        return area().getItem(key);
      } catch {
        return null;
      }
    },
    /** Keeps `value` under `key`; null forgets it. */
    set(key: string, value: string | null): void {
      try {
        if (value === null) area().removeItem(key);
        else area().setItem(key, value);
      } catch {
        /* not remembered */
      }
    },
    /** What was kept as JSON, or `fallback`: nothing kept, or not JSON. As `JSON.parse`, it does not check the shape. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json(key: string, fallback: unknown): any {
      try {
        const raw = area().getItem(key);
        return raw === null || raw === "" ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    setJson(key: string, value: unknown): void {
      this.set(key, JSON.stringify(value));
    },
    /** Every key kept. */
    keys(): string[] {
      try {
        const s = area();
        return Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => k !== null);
      } catch {
        return [];
      }
    },
  };
}

export const kept = store(() => localStorage);
export const keptInTab = store(() => sessionStorage);
