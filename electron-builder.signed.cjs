// Отдельный профиль не позволяет унаследовать ad-hoc identity или отключённую подпись EXE.
module.exports = {
  extends: './electron-builder.yml',
  forceCodeSigning: true,
  mac: {
    identity: process.env.CSC_NAME?.trim() || 'MISSING_DEVELOPER_ID',
    hardenedRuntime: true,
    notarize: true,
    forceCodeSigning: true
  },
  dmg: { sign: true },
  win: { signAndEditExecutable: true, forceCodeSigning: true }
}
