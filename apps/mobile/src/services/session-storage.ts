import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearAuthImageHeadersCache } from "../lib/auth-image-headers";
import { deleteSecure, readSecure, writeSecure } from "../lib/secure-storage";
import {
  AUTH_TOKEN_KEY,
  DEVICE_EMAIL_KEY,
  DEVICE_PHONE_KEY,
  DEVICE_TOKEN_KEY,
  PUSH_TOKEN_KEY,
} from "../constants/storage-keys";

export type StoredDeviceSession = {
  deviceToken: string;
  phone: string | null;
  email: string | null;
};

let memoryAccessToken: string | null | undefined;

export const sessionStorage = {
  async getAccessToken(): Promise<string | null> {
    if (memoryAccessToken !== undefined) {
      return memoryAccessToken;
    }
    memoryAccessToken = await readSecure(AUTH_TOKEN_KEY);
    return memoryAccessToken;
  },

  async setAccessToken(token: string): Promise<void> {
    memoryAccessToken = token;
    await writeSecure(AUTH_TOKEN_KEY, token);
  },

  async clearAccessToken(): Promise<void> {
    memoryAccessToken = null;
    clearAuthImageHeadersCache();
    await deleteSecure(AUTH_TOKEN_KEY);
  },

  async getDeviceSession(): Promise<StoredDeviceSession | null> {
    const [deviceToken, phone, email] = await Promise.all([
      readSecure(DEVICE_TOKEN_KEY),
      readSecure(DEVICE_PHONE_KEY),
      readSecure(DEVICE_EMAIL_KEY),
    ]);
    if (!deviceToken || (!phone && !email)) return null;
    return { deviceToken, phone, email };
  },

  async setDeviceSession(
    deviceToken: string,
    identity: { phone?: string | null; email?: string | null },
  ): Promise<void> {
    const phone = identity.phone?.trim() || null;
    const email = identity.email?.trim() || null;
    await Promise.all([
      writeSecure(DEVICE_TOKEN_KEY, deviceToken),
      phone ? writeSecure(DEVICE_PHONE_KEY, phone) : deleteSecure(DEVICE_PHONE_KEY),
      email ? writeSecure(DEVICE_EMAIL_KEY, email) : deleteSecure(DEVICE_EMAIL_KEY),
    ]);
  },

  async clearDeviceSession(): Promise<void> {
    await Promise.all([
      deleteSecure(DEVICE_TOKEN_KEY),
      deleteSecure(DEVICE_PHONE_KEY),
      deleteSecure(DEVICE_EMAIL_KEY),
    ]);
  },

  async getPushToken(): Promise<string | null> {
    return AsyncStorage.getItem(PUSH_TOKEN_KEY);
  },

  async setPushToken(token: string): Promise<void> {
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
  },

  async clearAll(): Promise<void> {
    memoryAccessToken = null;
    clearAuthImageHeadersCache();
    await Promise.all([
      deleteSecure(AUTH_TOKEN_KEY),
      deleteSecure(DEVICE_TOKEN_KEY),
      deleteSecure(DEVICE_PHONE_KEY),
      deleteSecure(DEVICE_EMAIL_KEY),
    ]);
  },
};
