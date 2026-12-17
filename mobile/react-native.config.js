module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
    android: {
      // Must match android.package in app.json and the Play Console package.
      packageName: 'com.riadchat.app',
    },
  },
  dependencies: {
    'react-native-vector-icons': {
      platforms: {
        ios: null,
      },
    },
  },
  // NOTE: no `assets` entry — ./src/assets/fonts/ does not exist in the repo.
  // Re-add it only when real font files are committed under mobile/src/assets/fonts/.
};
