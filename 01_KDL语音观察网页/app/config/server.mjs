// M008 只允许本机健康检查；本文件不读取环境变量、密钥或云端配置。
export const SERVER_DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 4174,
  headersTimeoutMs: 5000,
  requestTimeoutMs: 5000,
  socketTimeoutMs: 5000,
  keepAliveTimeoutMs: 1000,
  maxHeaderSize: 8192,
  maxHeadersCount: 32,
});

/** @param {unknown} options */
export function serverConfiguration(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Server options must be an object.');
  }
  if (Object.keys(options).some((key) => key !== 'port')) {
    throw new TypeError('Only a local port may be configured in M008.');
  }
  const port = Object.hasOwn(options, 'port') ? /** @type {{port: unknown}} */ (options).port : SERVER_DEFAULTS.port;
  // 0 仅供本机自动测试申请临时端口，命令行不能选择 0。
  if (!Number.isInteger(port) || /** @type {number} */ (port) < 0 || /** @type {number} */ (port) > 65535) {
    throw new RangeError('Port must be an integer between 0 and 65535.');
  }
  return Object.freeze({ ...SERVER_DEFAULTS, port: /** @type {number} */ (port) });
}

/** @param {string[]} args */
export function parseServerArguments(args = []) {
  if (args.length === 0) return serverConfiguration();
  let value;
  if (args.length === 2 && args[0] === '--port') value = args[1];
  else if (args.length === 1 && args[0].startsWith('--port=')) value = args[0].slice(7);
  else throw new TypeError('Usage: node backend/local-server.mjs [--port 4174]');
  if (!/^[1-9][0-9]{0,4}$/.test(value)) throw new RangeError('Invalid local port.');
  return serverConfiguration({ port: Number(value) });
}
