/** @type {import('electron-builder').Configuration} */
export default {
  appId: 'com.imagecomparator.app',
  productName: 'Image Comparator',
  directories: {
    output: 'dist',
    buildResources: 'build'
  },
  files: ['out/**/*'],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }]
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true
  }
}
