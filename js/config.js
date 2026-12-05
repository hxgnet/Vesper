export const config = {
  appName: 'ChatFrame',
  botName: '助手',
  // 本地演示回复的延迟（毫秒），接入真实模型后不再使用
  replyDelay: 500,
  supabase: {
    url: 'https://zkxvxayjzxbxvmhwmnmy.supabase.co',
    // publishable key 可以放在前端；secret key 绝对不能
    publishableKey: 'sb_publishable_j0XxMF7qJSCfhZZPGrQqvg_Fmbhl3P3',
  },
};
