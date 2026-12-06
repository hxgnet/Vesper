export const config = {
  appName: 'Vesper',
  // 当前前端构建版本；与根目录 version.json 中的 v 保持一致。
  // 每次部署更新网站后，请同步修改这里和 version.json，APK 内的 WebView 会自动检测并刷新到最新版。
  appVersion: '20261206b',
  versionUrl: './version.json',
  apkUrl: 'https://www.webintoapp.com/download/apk/1834957/app-release.apk',
  // 国内入口：workers.dev / pages.dev 被墙，统一用 GitHub Pages（国内可达，Supabase 直连也通）
  webUrl: 'https://hxgnet.github.io/Vesper/',
  supabase: {
    url: 'https://zkxvxayjzxbxvmhwmnmy.supabase.co',
    // publishable key 可以放在前端；secret key 绝对不能
    publishableKey: 'sb_publishable_j0XxMF7qJSCfhZZPGrQqvg_Fmbhl3P3',
  },
};
