export const config = {
  appName: 'Vesper',
  // 当前前端构建版本；与根目录 version.json 中的 v 保持一致。
  // 每次部署更新网站后，请同步修改这里和 version.json，APK 内的 WebView 会自动检测并刷新到最新版。
  appVersion: '20261205a',
  versionUrl: './version.json',
  apkUrl: 'https://www.webintoapp.com/download/apk/1834957/app-release.apk',
  webUrl: 'https://vesper.hxgnet.workers.dev/',
  supabase: {
    url: 'https://zkxvxayjzxbxvmhwmnmy.supabase.co',
    // publishable key 可以放在前端；secret key 绝对不能
    publishableKey: 'sb_publishable_j0XxMF7qJSCfhZZPGrQqvg_Fmbhl3P3',
  },
};
