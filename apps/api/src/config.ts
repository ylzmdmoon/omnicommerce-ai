import { loadApiConfig, type ApiConfig } from "@omnicommerce/config";

export const API_CONFIG = Symbol("API_CONFIG");

export function apiConfigFactory(): ApiConfig {
  return loadApiConfig();
}
