'use strict';

// Preload in the original provisioner-owned Appium process, before its main.
// Muting a sink alone still permits formatting and the logger's history cache.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {inspect} = require('node:util');

const entry = fs.realpathSync(process.env.PT_RECOVERY_APPIUM_ENTRY);
const requireAppium = createRequire(entry);
const appiumRoot = path.dirname(requireAppium.resolve('appium/package.json'));
const logger = requireAppium('@appium/logger').default;
const sink = require(path.join(appiumRoot, 'build/lib/logsink.js'));
const discard = () => {};
const requireDriver = createRequire(path.join(
  process.env.APPIUM_HOME || path.join(require('node:os').homedir(), '.appium'),
  'package.json',
));
const driverRequire = createRequire(requireDriver.resolve('appium-xcuitest-driver/package.json'));
const wdaRequire = createRequire(driverRequire.resolve('appium-webdriveragent/package.json'));
const baseRequire = createRequire(driverRequire.resolve('@appium/base-driver/package.json'));
const loggers = new Set([logger, ...[driverRequire, wdaRequire, baseRequire].map(
  requireModule => requireModule('@appium/logger').default,
)]);

sink.clear();
for (const current of loggers) {
  assert(current._history && typeof current._history.clear === 'function');
  current._history.clear();
  current._buffer.length = 0;
  current.stream = null;
  current.removeAllListeners('log');
  for (const target of [current, Object.getPrototypeOf(current)]) {
    const descriptor = Object.getOwnPropertyDescriptor(target, 'log');
    if (descriptor && !descriptor.configurable) {
      assert.equal(descriptor.value, discard);
      continue;
    }
    Object.defineProperty(target, 'log', {
      value: discard, writable: false, configurable: false,
    });
  }
}
// Original main calls init; it must not recreate a file/console/error sink.
Object.defineProperty(sink, 'init', {
  value: async () => {}, writable: false, configurable: false,
});
for (const name of ['log', 'info', 'warn', 'error', 'debug', 'dir', 'trace']) {
  Object.defineProperty(console, name, {
    value: discard, writable: false, configurable: false,
  });
}

let formatted = 0;
const sentinel = {[inspect.custom]() { formatted += 1; throw new Error('formatted'); }};
for (const current of loggers) {
  for (const level of ['silly', 'verbose', 'debug', 'info', 'http', 'warn', 'error']) {
    current[level]('native-input-policy-probe', sentinel);
  }
  assert.equal(current.record.length, 0);
  assert.equal(current._buffer.length, 0);
  assert.equal(current.listenerCount('log'), 0);
  assert.equal(current.stream, null);
}
assert.equal(formatted, 0);

if (process.env.PT_RECOVERY_APPIUM_PROBE === '1') {
  process.stdout.write(JSON.stringify({
    appiumVersion: requireAppium('appium/package.json').version,
    loggerVersion: requireAppium('@appium/logger/package.json').version,
    loggerInstances: loggers.size,
    suppressionBeforeFormatting: true,
    retainedRecords: logger.record.length,
    logListeners: logger.listenerCount('log'),
  }) + '\n');
} else {
  for (const stream of [process.stdout, process.stderr]) {
    Object.defineProperty(stream, 'write', {
      value: () => true, writable: false, configurable: false,
    });
  }
}
