// The demo server's room rule (SPEC.md section 13), apart from demo.ts so it can be tested on its own.

/**
 * What the room rule does, given the counts (a pure function, so it can be tested): past 80% of the demos the
 * server allows or of the database's size, delete the oldest demos, back to 70%.
 *
 * Deleting rows doesn't make a SQLite file smaller: the freed space is reused first. So the size only tells about new
 * growth. The rule acts when the size passes 80%, remembers that size (`mark`), and acts again only once the file grew
 * past it, which means the freed space is used up. If the file does get smaller (D1 compacts it), it starts over.
 */
export function roomPlan({ demos, maxDemos, size, maxSize, mark }: { demos: number; maxDemos: number; size: number; maxSize: number; mark: number }): { remove: number; mark: number } {
  let remove = demos > 0.8 * maxDemos ? demos - Math.floor(0.7 * maxDemos) : 0;
  let next = size < 0.7 * maxSize ? 0 : mark;
  if (size > 0.8 * maxSize && size > next + 0.005 * maxSize && demos > 0) {
    // Assume the data is spread over the demos: removing this share brings it back to 70%.
    remove = Math.max(remove, Math.ceil((demos * (size - 0.7 * maxSize)) / size));
    next = size;
  }
  return { remove, mark: next };
}
