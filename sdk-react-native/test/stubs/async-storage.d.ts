// The part of @react-native-async-storage/async-storage the generated file uses, for type-checking it.
declare const AsyncStorage: {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};
export default AsyncStorage;
