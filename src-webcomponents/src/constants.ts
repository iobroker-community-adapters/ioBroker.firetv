/** The custom element */
export const TAG = 'iob-firetv-remote';
/** The module and its manifest in `admin/webcomponents/` (`common.webComponents` in io-package.json) */
export const MODULE_FILE = 'firetv-remote.js';
export const MANIFEST_FILE = 'firetv-remote.json';
/** Where the module lies in the admin folder, as `getReactImportPath` and the host see it */
export const MODULE_PATH = `webcomponents/${MODULE_FILE}`;
export const ADAPTER = 'firetv';

/** Android key codes of the keys that have no state of their own and are sent through `sendKeyCode` */
export const KEY_CODES = {
    VOLUME_UP: 24,
    VOLUME_DOWN: 25,
    MEDIA_PLAY_PAUSE: 85,
    MEDIA_REWIND: 89,
    MEDIA_FAST_FORWARD: 90,
    VOLUME_MUTE: 164,
} as const;
