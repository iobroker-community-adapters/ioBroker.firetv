import { checkManifest } from '@iobroker/web-components';
import type { Plugin, UserConfig } from 'vite';

// with the extension: Vite may load its config natively, without a bundler that would add it
import { MANIFEST_FILE, MODULE_FILE } from './src/constants.ts';
import { buildManifest } from './src/manifest.ts';

/**
 * The web component `<iob-firetv-remote>`: one ES module, `firetv-remote.js`, and its manifest `firetv-remote.json`
 * next to it. `tasks.ts` copies both into `admin/webcomponents/` (`common.webComponents`), which every host reads as
 * `/adapter/firetv/webcomponents/`. Plain DOM: no framework, nothing shared with the host but the socket.
 */

/** Writes `firetv-remote.json` next to the module, checked like a host checks it */
function manifestFile(): Plugin {
    return {
        name: 'firetv-web-component-manifest',
        generateBundle() {
            const manifest = buildManifest();
            const problem = checkManifest(manifest);
            if (problem) {
                this.error(`${MANIFEST_FILE}: ${problem}`);
            }
            this.emitFile({
                type: 'asset',
                fileName: MANIFEST_FILE,
                source: `${JSON.stringify(manifest, null, 4)}\n`,
            });
        },
    };
}

export default {
    plugins: [manifestFile()],
    build: {
        target: 'es2022',
        outDir: './build',
        emptyOutDir: true,
        lib: {
            entry: './src/index.ts',
            formats: ['es'],
            fileName: (): string => MODULE_FILE,
        },
        rollupOptions: {
            output: {
                // library mode keeps whitespace for the bundler of a consumer; this module is loaded as it is
                minify: true,
            },
        },
    },
} satisfies UserConfig;
