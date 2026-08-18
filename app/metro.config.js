const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, '../shared');

/**
 * The crypto/protocol code is shared verbatim with the relay and the test
 * suite, so Metro has to watch and transpile it from source.
 */
const config = {
  watchFolders: [sharedRoot],
  resolver: {
    unstable_enableSymlinks: true,
    nodeModulesPaths: [path.resolve(projectRoot, 'node_modules')],
    extraNodeModules: {
      '@locshare/protocol': sharedRoot,
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(projectRoot), config);
