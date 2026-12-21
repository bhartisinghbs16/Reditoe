/**
 * What counts as a native change when working out this app's runtime version.
 *
 * An over-the-air update only reaches installs with the same runtime version.
 * The version name and versionCode are left out, so raising them for a Play
 * upload does not cut the phones already out there off from updates. Native
 * modules, plugins, permissions and icons still count.
 *
 * @type {import('@expo/fingerprint').Config}
 */
module.exports = {
  sourceSkips: ['ExpoConfigVersions'],
};
