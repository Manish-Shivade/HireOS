'use strict';

const crypto = require('node:crypto');
const pino = require('pino');
const pinoHttp = require('pino-http');

function isSafeRequestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(value);
}

function createLogger(options = {}) {
  const isTest =
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.includes('--test');
  const level = options.level || process.env.LOG_LEVEL || (isTest ? 'silent' : 'info');

  return pino({
    name: 'hireos',
    level,
    base: { app: 'HireOS' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-hireos-token"]',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'token',
        'apiKey',
      ],
      censor: '[REDACTED]',
    },
  });
}

function createHttpLogger(logger) {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id = isSafeRequestId(incoming) ? incoming : crypto.randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    autoLogging: {
      ignore(req) {
        return req.url === '/live' || req.url === '/ready' || req.url === '/health';
      },
    },
    customLogLevel(req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url,
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  });
}

module.exports = {
  createLogger,
  createHttpLogger,
};
