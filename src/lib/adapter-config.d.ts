// Augments the globally declared ioBroker types with everything this adapter adds.
// Keep in sync with `native` in io-package.json and with admin/jsonConfig.json.
import type { FireTvDeviceConfig } from './types';

declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /**
             * Path to the adb executable (or to its directory). Empty: searched on start, the result is written back
             * into the configuration.
             */
            adbPath: string;
            /** Fire TVs to control */
            devices: FireTvDeviceConfig[];
        }
    }
}

export {};
