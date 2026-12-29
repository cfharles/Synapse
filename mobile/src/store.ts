import storage from 'expo-sqlite/kv-store';

const key = 'synapse-v1';
export const read = () => storage.getItemAsync(key);
export const write = (value: string) => storage.setItemAsync(key, value);
export const clear = async () => {
  await storage.removeItemAsync(key);
};
