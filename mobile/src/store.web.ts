const key = 'synapse-phone-preview-v1';
export const read = async () => localStorage.getItem(key);
export const write = async (value: string) => localStorage.setItem(key, value);
export const clear = async () => localStorage.removeItem(key);
