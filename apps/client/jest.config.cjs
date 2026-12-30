const base = require('../../jest.config.cjs');

module.exports = {
  ...base,
  rootDir: __dirname,
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};
