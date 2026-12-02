'use strict';

// Preload in the original provisioner-owned Appium process, before its main.
// Muting a sink alone still permits formatting and the logger's history cache.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const {createRequire} = Module;
const {createHash} = require('node:crypto');
const {Script} = require('node:vm');
const {inspect} = require('node:util');
const parser = require('internal/deps/acorn/acorn/dist/acorn');

const entry = fs.realpathSync(process.env.PT_RECOVERY_APPIUM_ENTRY);
const requireAppium = createRequire(entry);
const appiumRoot = path.dirname(requireAppium.resolve('appium/package.json'));
const discard = () => {};
const requireDriver = createRequire(path.join(
  process.env.APPIUM_HOME || path.join(require('node:os').homedir(), '.appium'),
  'package.json',
));
const driverRequire = createRequire(requireDriver.resolve('appium-xcuitest-driver/package.json'));
const wdaRequire = createRequire(driverRequire.resolve('appium-webdriveragent/package.json'));
const baseRequire = createRequire(driverRequire.resolve('@appium/base-driver/package.json'));
// Appium 2 applies this same support-module path before loading drivers.
process.env.NODE_PATH = path.dirname(appiumRoot);
Module._initPaths();

// Original protocol/proxy producers eagerly format bodies before logger.log.
// Compile those original modules in memory without their diagnostic calls.
// The shared installation and necessary request/response serialization stay intact.
const diagnosticLevels = new Set(['silly', 'verbose', 'debug', 'info', 'http', 'warn', 'error', 'log']);
const producers = new Map();
for (const resolveModule of [requireAppium, driverRequire, wdaRequire, baseRequire]) {
  const root = path.dirname(resolveModule.resolve('@appium/base-driver/package.json'));
  assert.equal(require(path.join(root, 'package.json')).version, '9.18.0');
  for (const relative of ['build/lib/protocol/protocol.js', 'build/lib/jsonwp-proxy/proxy.js']) {
    const filename = fs.realpathSync(path.join(root, relative));
    if (producers.has(filename)) continue;
    assert(!require.cache[filename], 'Original diagnostic producer was already loaded');
    const original = fs.readFileSync(filename, 'utf8');
    if (relative.endsWith('/protocol.js')) {
      assert.equal(
        createHash('sha256').update(original).digest('hex'),
        'facee4ef52ed69261be3b4b639dd2b45e77658385a9836ec64d1b34c1fb2fdb0',
        'Original protocol diagnostic contract changed',
      );
    }
    const ast = parser.parse(original, {ecmaVersion: 'latest', sourceType: 'script'});
    const spans = [];
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression'
          && !node.callee.computed && diagnosticLevels.has(node.callee.property.name)) {
        spans.push([node.start, node.end]);
        return;
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    }
    walk(ast);
    // This original catch branch stores a formatted body in a temporary used
    // only by its following discarded log. Removing just the log call would
    // still evaluate that initializer on a failed native request.
    let discardedTemporaries = 0;
    function discardDiagnosticTemporaries(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'BlockStatement' && node.body.length === 2) {
        const [declaration, statement] = node.body;
        const binding = declaration.type === 'VariableDeclaration'
          && declaration.declarations.length === 1 ? declaration.declarations[0] : null;
        if (binding?.id.type === 'Identifier' && binding.id.name === 'error'
            && binding.init?.type === 'CallExpression'
            && binding.init.callee.type === 'Identifier'
            && binding.init.callee.name === 'truncateBody'
            && statement.type === 'ExpressionStatement'
            && spans.some(([start, end]) =>
              start === statement.expression.start && end === statement.expression.end)) {
          spans.push([binding.init.start, binding.init.end]);
          discardedTemporaries += 1;
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(discardDiagnosticTemporaries);
        else if (value && typeof value === 'object') discardDiagnosticTemporaries(value);
      }
    }
    discardDiagnosticTemporaries(ast);
    if (relative.endsWith('/proxy.js')) {
      assert.equal(discardedTemporaries, 1, 'Original error diagnostic temporary changed');
    }
    if (relative.endsWith('/protocol.js')) {
      let discardedProtocolTemporary = 0;
      function discardProtocolDiagnostic(node) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'BlockStatement') {
          node.body.forEach((declaration, index) => {
            const binding = declaration.type === 'VariableDeclaration'
              && declaration.declarations.length === 1 ? declaration.declarations[0] : null;
            if (binding?.id.type !== 'Identifier' || binding.id.name !== 'errMsg') return;
            const conditional = node.body[index + 1];
            assert.equal(binding.init.type, 'LogicalExpression');
            assert.equal(binding.init.operator, '||');
            assert.equal(original.slice(binding.init.start, binding.init.end), 'err.stacktrace || err.stack');
            assert.equal(conditional?.type, 'IfStatement');
            assert.equal(
              original.slice(conditional.test.start, conditional.test.end),
              '!lodash_1.default.includes(errMsg, err.message)',
            );
            const assignment = conditional.consequent.body[0]?.expression;
            assert.equal(conditional.consequent.body.length, 1);
            assert.equal(assignment?.type, 'AssignmentExpression');
            assert.equal(assignment.left.name, 'errMsg');
            assert.equal(assignment.right.type, 'TemplateLiteral');
            // Outside this declaration/conditional, every use must belong to
            // an already discarded diagnostic call; never discard wire data.
            function checkReferences(current) {
              if (!current || typeof current !== 'object') return;
              if (current.type === 'Identifier' && current.name === 'errMsg') {
                assert(
                  (declaration.start <= current.start && current.end <= conditional.end)
                  || spans.some(([start, end]) => start <= current.start && current.end <= end),
                  'Protocol diagnostic temporary acquired a non-diagnostic consumer',
                );
              }
              for (const value of Object.values(current)) {
                if (Array.isArray(value)) value.forEach(checkReferences);
                else if (value && typeof value === 'object') checkReferences(value);
              }
            }
            checkReferences(ast);
            spans.push([declaration.start, conditional.end, '(void 0);']);
            discardedProtocolTemporary += 1;
          });
        }
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach(discardProtocolDiagnostic);
          else if (value && typeof value === 'object') discardProtocolDiagnostic(value);
        }
      }
      discardProtocolDiagnostic(ast);
      assert.equal(discardedProtocolTemporary, 1, 'Original protocol error diagnostic temporary changed');
    }
    assert(spans.length > 0, 'Original diagnostic producer no longer matches');
    let compiled = original;
    for (const [start, end, replacement = '(void 0)'] of spans.sort((a, b) => b[0] - a[0])) {
      compiled = compiled.slice(0, start) + replacement + compiled.slice(end);
    }
    new Script(compiled, {filename});
    producers.set(filename, {
      originalDigest: createHash('sha256').update(original).digest('hex'),
      compiledDigest: createHash('sha256').update(compiled).digest('hex'),
      suppressedExpressions: spans.length, compiled,
    });
  }
}
const loadJavaScript = Module._extensions['.js'];
const driverFile = fs.realpathSync(driverRequire.resolve('./build/lib/driver.js'));
assert(!require.cache[driverFile], 'Original XCUITest session owner was already loaded');
function bindOriginalSessionProjection(driver) {
  assert.equal(typeof driver?.prototype?.getSession, 'function');
  const getSession = driver.prototype.getSession;
  Object.defineProperty(driver.prototype, 'getSession', {
    configurable: false, writable: false,
    async value() {
      const original = await getSession.call(this);
      if (!this.opts.bootstrapPath || !this.opts.derivedDataPath) return original;
      const wda = this.wda, proxy = wda?.jwproxy;
      assert(proxy && this.device && this.sessionId, 'Original WDA session is missing');
      return {...original, ptRecoveryWda: {
        appiumSessionId: this.sessionId, wdaSessionId: proxy.sessionId,
        udid: this.device.udid, bootstrapPath: this.opts.bootstrapPath,
        derivedDataPath: this.opts.derivedDataPath,
        downstream: {
          server: proxy.server, port: proxy.port, scheme: proxy.scheme, base: proxy.base,
        },
        status: await wda.getStatus(),
      }};
    },
  });
}
Object.defineProperty(Module._extensions, '.js', {
  configurable: false, writable: false,
  value(module, filename) {
    const resolved = fs.realpathSync(filename);
    const producer = producers.get(resolved);
    if (!producer) {
      loadJavaScript(module, filename);
      if (resolved === driverFile) bindOriginalSessionProjection(module.exports.XCUITestDriver);
      return;
    }
    assert.equal(
      createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),
      producer.originalDigest, 'Original diagnostic producer changed after qualification',
    );
    module._compile(producer.compiled, filename);
  },
});
const logger = requireAppium('@appium/logger').default;
const sink = require(path.join(appiumRoot, 'build/lib/logsink.js'));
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
  (async () => {
    let diagnosticFormatting = 0;
    for (const resolveModule of [requireAppium, driverRequire]) {
      const root = path.dirname(resolveModule.resolve('@appium/base-driver/package.json'));
      const {JWProxy} = require(path.join(root, 'build/lib/jsonwp-proxy/proxy.js'));
      const proxy = new JWProxy({sessionId: 'native-policy-synthetic', log: logger});
      const body = {toJSON() { diagnosticFormatting += 1; return {text: 'SYNTHETIC_NONSECRET'}; }};
      proxy.request = async configuration => {
        assert.equal(configuration.data, body);
        return {data: {value: null}, status: 200, headers: {}};
      };
      await proxy.proxy('/element/synthetic/value', 'POST', body);
      proxy.request = async () => {
        const failure = new Error('synthetic-native-policy-error');
        failure.response = {data: body, status: 500};
        throw failure;
      };
      await assert.rejects(proxy.proxy('/element/synthetic/value', 'POST', body));
      const {routeConfiguringFunction} = require(path.join(root, 'build/lib/protocol/protocol.js'));
      const {errors} = require(path.join(root, 'build/lib/protocol/errors.js'));
      const routes = new Map();
      const driver = {
        protocol: 'W3C', sessionExists: () => true, proxyActive: () => false, log: logger,
        executeCommand: async command => {
          assert.equal(command, 'getPageSource');
          return '<synthetic-native-source/>';
        },
      };
      const app = Object.fromEntries(['get', 'post', 'delete', 'put', 'patch'].map(method => [
        method, (route, handler) => routes.set(`${method} ${route}`, handler),
      ]));
      routeConfiguringFunction(driver)(app, {basePath: ''});
      const handler = routes.get('get /session/:sessionId/source');
      assert.equal(typeof handler, 'function');
      async function response() {
        return new Promise((resolve, reject) => {
          const res = {
            status(code) { this.code = code; return this; },
            json(body) { resolve({code: this.code, body}); },
            send(body) { resolve({code: this.code, body}); },
          };
          try { handler({params: {sessionId: 'synthetic-session'}, body: {}}, res); }
          catch (error) { reject(error); }
        });
      }
      assert.deepEqual(await response(), {code: 200, body: {value: '<synthetic-native-source/>'}});
      driver.executeCommand = async () => {
        const failure = new errors.ProxyRequestError('synthetic-proxy-failure', JSON.stringify({
          value: {error: 'unknown error', message: 'synthetic-wire-error', stacktrace: ''},
        }), 500);
        failure.stacktrace = {
          [Symbol.toPrimitive]() { diagnosticFormatting += 1; return 'SYNTHETIC_DIAGNOSTIC_ONLY'; },
        };
        throw failure;
      };
      const failed = await response();
      assert.equal(failed.code, 500);
      assert.equal(failed.body.value.error, 'unknown error');
      assert.equal(
        failed.body.value.message,
        'An unknown server-side error occurred while processing the command. Original error: synthetic-wire-error',
      );
      assert(!JSON.stringify(failed.body).includes('SYNTHETIC_DIAGNOSTIC_ONLY'));
    }
    assert.equal(diagnosticFormatting, 0);
    const {XCUITestDriver} = require(driverFile);
    const synthetic = Object.create(XCUITestDriver.prototype);
    Object.assign(synthetic, {
      caps: {}, opts: {bootstrapPath: '/synthetic-source', derivedDataPath: '/synthetic-build'},
      _device: {udid: 'synthetic-device'}, sessionId: 'synthetic-appium-session',
      wda: {
        jwproxy: {server: '127.0.0.1', port: 8101, scheme: 'http', base: '',
                  sessionId: 'synthetic-downstream-session'},
        getStatus: async () => ({ready: true, synthetic: true}),
      },
    });
    const projection = (await synthetic.getSession()).ptRecoveryWda;
    assert.equal(projection.wdaSessionId, 'synthetic-downstream-session');
    assert.equal(projection.appiumSessionId, 'synthetic-appium-session');
    assert.equal(projection.status.synthetic, true);
    process.stdout.write(JSON.stringify({
      appiumVersion: requireAppium('appium/package.json').version,
      loggerVersion: requireAppium('@appium/logger/package.json').version,
      loggerInstances: loggers.size,
      suppressionBeforeFormatting: true, producerExpressionsSuppressed: true,
      diagnosticFormatting, parserVersion: parser.version,
      sessionProjectionChecked: true,
      producerFiles: Object.fromEntries([...producers].map(([filename, producer]) => [
        filename, {
          originalDigest: producer.originalDigest, compiledDigest: producer.compiledDigest,
          suppressedExpressions: producer.suppressedExpressions,
        },
      ])),
      retainedRecords: logger.record.length,
      logListeners: logger.listenerCount('log'),
    }) + '\n');
  })().catch(error => {
    // This branch only runs inert synthetic qualification, before native launch.
    process.stderr.write(String(error.stack || error.name) + '\n');
    process.exitCode = 1;
  });
} else {
  for (const stream of [process.stdout, process.stderr]) {
    Object.defineProperty(stream, 'write', {
      value: () => true, writable: false, configurable: false,
    });
  }
}
