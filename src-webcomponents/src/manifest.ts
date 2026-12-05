/**
 * The manifest of `<iob-firetv-remote>`. Run by the build only (`vite.config.ts`), which writes it as
 * `firetv-remote.json` next to the module: a host reads that file for its palette and its settings without loading
 * the module.
 */
import type { WebComponentManifest } from '@iobroker/web-components';

// with the extension: `vite.config.ts` imports this file
import { ADAPTER, MODULE_FILE, TAG } from './constants.ts';
import { WORDS } from './i18n.ts';

export function buildManifest(): WebComponentManifest {
    return {
        $schema: 'https://raw.githubusercontent.com/ioBroker/web-components/main/schemas/manifest.json',
        manifestVersion: 1,
        tag: TAG,
        name: WORDS.name,
        description: WORDS.description,
        // admin/firetv.png, relative to admin/webcomponents/
        icon: '../firetv.png',
        module: MODULE_FILE,
        size: { width: 260, height: 460 },
        settings: {
            type: 'panel',
            items: {
                instance: { type: 'instance', adapter: ADAPTER, label: WORDS.instance, default: `${ADAPTER}.0` },
                device: {
                    type: 'selectSendTo',
                    label: WORDS.device,
                    help: WORDS.deviceHelp,
                    command: 'getDevices',
                    instance: '${data.instance}',
                    alsoDependsOn: ['instance'],
                },
                showStatus: { type: 'checkbox', label: WORDS.showStatus, default: true },
            },
        },
    };
}
