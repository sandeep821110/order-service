const logger = {
  info: (msg, ...args) => console.log(`[ORDER] ${msg}`, ...args),
  warn: (msg, ...args) => console.warn(`[ORDER] ${msg}`, ...args),
  error: (msg, ...args) => console.error(`[ORDER] ${msg}`, ...args),
  debug: (msg, ...args) => process.env.NODE_ENV === 'development' && console.debug(`[ORDER] ${msg}`, ...args),
};

export default logger;
