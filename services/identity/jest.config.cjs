const base = require('../../jest.config.cjs');
const [transformer, options] = base.transform['^.+\\.tsx?$'];

module.exports = {
  ...base,
  transform: {
    ...base.transform,
    '^.+\\.tsx?$': [
      transformer,
      {
        ...options,
        tsconfig: {
          ...options.tsconfig,
          module: 'Node16',
          moduleResolution: 'Node16',
          isolatedModules: true,
        },
      },
    ],
  },
};
