/** One row of the device table in the configuration (`native.devices`) */
export interface FireTvDeviceConfig {
    enabled: boolean;
    /** Name of the device object */
    name: string;
    /** IP address or host name of the Fire TV. Its normalized form is the id of the device object */
    ip: string;
}

/** A state that is created under every device */
export interface FireTvStateDefinition {
    /** Id relative to the device, e.g. `online` or `keys.enter` */
    id: string;
    /** Initial value. Its type is `common.type` */
    val: string | number | boolean;
    /** Additional attributes of `common`; `name`, `type` and `role` are filled in by `buildStateObject()` */
    common: Partial<ioBroker.StateCommon> & {
        /** Key code that is sent when a state in the channel `keys` is written */
        code?: number;
    };
}
