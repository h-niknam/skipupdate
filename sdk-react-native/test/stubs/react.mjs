// A stand-in for React's useSyncExternalStore: records what the hook subscribes with, returns the snapshot.
export const calls = [];

export function useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
  calls.push({ subscribe, getSnapshot, getServerSnapshot });
  return getSnapshot();
}
