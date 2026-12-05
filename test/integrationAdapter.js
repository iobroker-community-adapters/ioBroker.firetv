'use strict';

const path = require('node:path');
const assert = require('node:assert');
const { tests } = require('@iobroker/testing');

/** A device that does not exist (TEST-NET-1), so connecting fails, but the objects are created */
const DEVICE = { enabled: true, name: 'Test TV', ip: '192.0.2.1' };
const DEVICE_ID = 'firetv.0.192_0_2_1';

function getObject(harness, id) {
    return new Promise((resolve, reject) =>
        harness.objects.getObject(id, (err, obj) => (err ? reject(err) : resolve(obj))),
    );
}

function getState(harness, id) {
    return new Promise((resolve, reject) =>
        harness.states.getState(id, (err, state) => (err ? reject(err) : resolve(state))),
    );
}

function setState(harness, id, state) {
    return new Promise((resolve, reject) => harness.states.setState(id, state, err => (err ? reject(err) : resolve())));
}

function sendTo(harness, command, message) {
    return new Promise(resolve => harness.sendTo('firetv.0', command, message, resolve));
}

async function waitFor(check, timeout = 10000) {
    const start = Date.now();
    for (;;) {
        const result = await check();
        if (result) {
            return result;
        }
        if (Date.now() - start > timeout) {
            throw new Error('Timeout');
        }
        await new Promise(resolve => setTimeout(resolve, 200));
    }
}

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Test sendTo()', getHarness => {
            it('Should answer unknown commands with the message', function () {
                // the start of the adapter alone may take longer than the default 2 s of mocha
                this.timeout(15000);
                return new Promise(resolve => {
                    // Create a fresh harness instance each test!
                    const harness = getHarness();
                    // Start the adapter and wait until it has started
                    harness.startAdapterAndWait().then(() => {
                        harness.sendTo('firetv.0', 'test', 'message', resp => {
                            assert.strictEqual(resp, 'message');
                            resolve();
                        });
                    });
                });
            });
        });

        suite('Test objects of a configured device', getHarness => {
            let harness;
            before(async function () {
                this.timeout(30000);
                harness = getHarness();
                await harness.changeAdapterConfig('firetv', { native: { devices: [DEVICE] } });
                await harness.startAdapterAndWait();
            });

            it('Should create the device, the channel and the states', async function () {
                // the adb server is tried 4 times (2 s apart) before the devices are started
                this.timeout(30000);
                const last = await waitFor(() => getObject(harness, `${DEVICE_ID}.keys.escape`), 25000);
                assert.strictEqual(last.type, 'state');

                const device = await getObject(harness, DEVICE_ID);
                assert.strictEqual(device.type, 'device');
                assert.strictEqual(device.common.name, DEVICE.name);

                const channel = await getObject(harness, `${DEVICE_ID}.keys`);
                assert.strictEqual(channel.type, 'channel');

                const online = await getObject(harness, `${DEVICE_ID}.online`);
                assert.strictEqual(online.common.type, 'boolean');
                assert.strictEqual(online.common.write, false);
                assert.strictEqual(online.common.min, undefined);
                assert.strictEqual(online.common.max, undefined);

                const sendKeyCode = await getObject(harness, `${DEVICE_ID}.sendKeyCode`);
                assert.strictEqual(sendKeyCode.common.type, 'number');
                assert.strictEqual(sendKeyCode.common.states['66'], 'ENTER');

                const updatePower = await getObject(harness, `${DEVICE_ID}.updatePower`);
                assert.strictEqual(updatePower.common.role, 'button');
                assert.strictEqual(updatePower.common.read, false);

                const state = await getState(harness, `${DEVICE_ID}.startApp`);
                assert.strictEqual(state.val, '');
                assert.strictEqual(state.ack, true);
            });

            it('Should not be connected to the non-existing device', async function () {
                this.timeout(15000);
                const obj = await getObject(harness, 'firetv.0.info.connection');
                assert.strictEqual(obj.common.role, 'indicator.connected');
                const online = await waitFor(async () => {
                    const st = await getState(harness, `${DEVICE_ID}.online`);
                    return st && st.ack ? st : null;
                });
                assert.strictEqual(online.val, false);
                const connection = await getState(harness, 'firetv.0.info.connection');
                assert.strictEqual(connection.val, false);
                assert.strictEqual(connection.ack, true);
            });

            it('Should list the devices for the web component', async function () {
                this.timeout(10000);
                const options = await sendTo(harness, 'getDevices', null);
                assert.deepStrictEqual(options, [{ value: '192_0_2_1', label: 'Test TV (192.0.2.1)' }]);
            });

            it('Should answer the device manager', async function () {
                this.timeout(10000);
                const info = await sendTo(harness, 'dm:instanceInfo', null);
                assert.strictEqual(info.apiVersion, 'v3');
                assert.deepStrictEqual(
                    info.actions.map(action => action.id),
                    ['discover', 'add'],
                );

                const devices = await sendTo(harness, 'dm:loadDevices', null);
                assert.strictEqual(devices.total, 1);
                const [device] = devices.add;
                assert.strictEqual(device.id, '192_0_2_1');
                assert.strictEqual(device.name, 'Test TV');
                assert.strictEqual(device.enabled, true);
                assert.deepStrictEqual(
                    device.controls.map(control => control.id),
                    ['on', 'playPause', 'rewind', 'forward', 'back', 'home'],
                );
                assert.ok(device.actions.some(action => action.id === 'disable'));

                const details = await sendTo(harness, 'dm:deviceDetails', '192_0_2_1');
                assert.strictEqual(details.id, '192_0_2_1');
                assert.strictEqual(details.schema.items.ip.data, '192.0.2.1');
            });

            it('Should reset a pressed key', async function () {
                this.timeout(15000);
                const id = `${DEVICE_ID}.keys.enter`;
                await setState(harness, id, { val: true, ack: false });
                const state = await waitFor(async () => {
                    const st = await getState(harness, id);
                    return st && st.ack ? st : null;
                });
                assert.strictEqual(state.val, false);
                // the JS version wrote the reset into "<device>.<device>"
                assert.strictEqual(await getObject(harness, `${DEVICE_ID}.192_0_2_1`), null);
            });
        });
    },
});
