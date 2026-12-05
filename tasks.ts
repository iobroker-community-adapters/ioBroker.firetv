/*!
 * ioBroker tasks
 *
 * Builds the web component <iob-firetv-remote> (src-webcomponents -> admin/webcomponents) and writes the short form of
 * its manifest into `common.webComponents` of io-package.json. The backend is compiled by tsc before
 * (`npm run build`).
 *
 * Executed with `tsx` (see the scripts in package.json); a step alone: `--0-clean`, `--1-build`, `--2-copy`,
 * `--3-sync`.
 */
import { execFileSync } from 'node:child_process';
import { copyFiles, deleteFoldersRecursive } from '@iobroker/build-tools';

const SRC_WC = 'src-webcomponents/';
/** Served as `/adapter/firetv/webcomponents/`; must match `common.webComponents` in io-package.json */
const WC_DEST = 'admin/webcomponents';

function clean(): void {
    deleteFoldersRecursive(`${__dirname}/${SRC_WC}build`);
    deleteFoldersRecursive(`${__dirname}/${WC_DEST}`);
}

/** The Vite build fails if the manifest does not pass `checkManifest` */
function build(): void {
    execFileSync(process.execPath, [`${__dirname}/node_modules/vite/bin/vite.js`, 'build'], {
        cwd: `${__dirname}/${SRC_WC}`,
        stdio: 'inherit',
    });
}

/** The module and its manifest */
function copy(): void {
    copyFiles([`${SRC_WC}build/*.js`, `${SRC_WC}build/*.json`], WC_DEST);
}

/** `common.webComponents` from the manifests in the admin folder; the rest of io-package.json stays as it is */
function sync(): void {
    execFileSync(
        process.execPath,
        [`${__dirname}/node_modules/@iobroker/web-components/build/bin.js`, 'sync-io-package', __dirname],
        { stdio: 'inherit' },
    );
}

try {
    if (process.argv.includes('--0-clean')) {
        clean();
    } else if (process.argv.includes('--1-build')) {
        build();
    } else if (process.argv.includes('--2-copy')) {
        copy();
    } else if (process.argv.includes('--3-sync')) {
        sync();
    } else {
        clean();
        build();
        copy();
        sync();
    }
} catch (e) {
    console.error(`Cannot build the web component: ${(e as Error).message}`);
    process.exit(1);
}
