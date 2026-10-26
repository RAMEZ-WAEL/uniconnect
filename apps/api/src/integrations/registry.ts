import type { AppConfig } from '../config.js';
import { createHrAdapter } from './hr-adapter.js';
import type { Sleep } from './http-client.js';
import { createSisAdapter } from './sis-adapter.js';
import type { IntegrationSettings, SourceAdapter } from './types.js';

export type AdapterFactory = (key: string, settings: IntegrationSettings) => SourceAdapter;

/** Builds adapters from DB settings plus secrets that only exist in configuration. */
export function createAdapterFactory(config: AppConfig, sleep?: Sleep): AdapterFactory {
  return (key, settings) => {
    switch (key) {
      case 'sis':
        return createSisAdapter(settings, config.sources.sis.apiKey, sleep);
      case 'hr':
        return createHrAdapter(settings, config.sources.hr.apiKey, sleep);
      default:
        throw new Error(`No adapter registered for source system "${key}"`);
    }
  };
}
