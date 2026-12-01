// The app uses the SDK straight from ../sdk-react-native (package.json: "file:../sdk-react-native", a symlink).
// Metro watches that folder too, and finds the SDK's imports (react, react-native) in this app's node_modules, so
// there is only one React. Apps that install skipupdate-react-native from npm need none of this.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../sdk-react-native")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
