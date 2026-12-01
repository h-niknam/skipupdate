// A stand-in for @react-native-async-storage/async-storage, in memory.
const items = new Map();
export default {
  items,
  getItem: async (key) => (items.has(key) ? items.get(key) : null),
  setItem: async (key, value) => void items.set(key, String(value)),
  removeItem: async (key) => void items.delete(key),
};
