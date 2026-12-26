/* 阿里云盘净化 — 首页去广告/去推广 + 解锁本地会员功能（倍速、码率）
   清理整理：Muse — 去作者推广/链接，逻辑按原版还原重写
   原作者：ddgksf2013（净化与本地会员逻辑）、fmz200（首页上方广告 reject 规则）
   适配版本：未注明（原版 2023-08-05）
   [rewrite_local]
   ^https?:\/\/(api|member|user)\.(aliyundrive|alipan)\.com\/.* url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/aliyunpanjinghua.js
   [mitm]
   hostname = api.alipan.com, api.aliyundrive.com, member.alipan.com, member.aliyundrive.com, user.alipan.com, user.aliyundrive.com
*/

let body = $response.body;
const url = $request.url;

if (body) {
  try {
    if (/users\/feature\/list/.test(url)) {
      // 功能列表：关拦截、名称改 vip，解锁倍速/码率等本地功能
      body = body.replace(/intercept":true/g, 'intercept":false')
                 .replace(/name":"[^"]+"/g, 'name":"vip"');
    } else if (/v2\/databox\/get_personal_info/.test(url)) {
      let obj = JSON.parse(body);
      if (obj.personal_rights_info) {
        obj.personal_rights_info.spu_id = 'vip';
        obj.personal_rights_info.name = 'SVIP';
      }
      body = JSON.stringify(obj);
    } else if (/activity\/sign_in_info/.test(url)) {
      // 首页签到活动：只保留每日签到，去掉其他推广奖励
      let obj = JSON.parse(body);
      if (obj.result && obj.result.rewards) {
        obj.result.rewards = obj.result.rewards.filter(r => r.type === 'dailySignIn');
      }
      body = JSON.stringify(obj);
    } else if (/users\/me\/vip\/info/.test(url)) {
      body = JSON.stringify({
        description: '',
        titleNotice: null,
        activityAction: '',
        rightButtonText: 'SVIP',
        activityText: '已解锁会员倍速权益',
        identity: 'svip',
        backgroundImage: 'https://gw.alicdn.com/imgextra/i4/O1CN016gCjSb1TrHHKgzILI_!!6000000002435-2-tps-654-212.png',
        titleImage: 'https://gw.alicdn.com/imgextra/i1/O1CN01Z2Yv4u1jrJ5S5TYpo_!!6000000004601-2-tps-216-60.png',
        backgroudImage: null
      });
    } else if (/users\/vip\/info/.test(url)) {
      let obj = JSON.parse(body);
      obj.identity = 'svip';
      obj.vipList = [{ name: '8TB超级会员', code: 'svip.8t', promotedAt: 1677423437, expire: 4102444799 }];
      obj.level = '8t';
      obj.icon = 'https://gw.alicdn.com/imgextra/i3/O1CN01iPKCuZ1urjDgiry5c_!!6000000006091-2-tps-60-60.png';
      obj.mediumIcon = 'https://gw.alicdn.com/imgextra/i4/O1CN01Mk916Y1c99aVBrgxM_!!6000000003557-2-tps-222-60.png';
      body = JSON.stringify(obj);
    } else if (/home\/widgets/.test(url)) {
      // 首页组件：删备份推广、横幅、签到入口
      let obj = JSON.parse(body);
      delete obj.mainBackup;
      delete obj.minorBackup;
      delete obj.banners;
      delete obj.signIn;
      body = JSON.stringify(obj);
    } else if (/users\/apps\/welcome/.test(url)) {
      body = JSON.stringify({ title: '祝你心明眼亮！', emojis: [], description: '' });
    } else if (/users\/me$/.test(url)) {
      let obj = JSON.parse(body);
      obj.membershipIdentity = 'svip';
      obj.subTitle = '有效期至:2099-12-31';
      if (obj.badges && obj.badges[0]) {
        obj.badges[0].defaultIcon = 'https://gw.alicdn.com/imgextra/i3/O1CN01iPKCuZ1urjDgiry5c_!!6000000006091-2-tps-60-60.png';
      }
      obj.membershipIcon = 'https://gw.alicdn.com/imgextra/i3/O1CN01iPKCuZ1urjDgiry5c_!!6000000006091-2-tps-60-60.png';
      body = JSON.stringify(obj);
    } else if (/user\/get/.test(url)) {
      let obj = JSON.parse(body);
      obj.vip_identity = 'svip';
      obj.expire_at = 4102444799;
      body = JSON.stringify(obj);
    } else if (/users\/tools/.test(url)) {
      // 工具页：去掉保险箱入口和引导信息
      let obj = JSON.parse(body);
      if (obj.result && obj.result.commonTools) {
        obj.result.commonTools = obj.result.commonTools.filter(t => t.id !== 'safeBox');
      }
      if (obj.result) obj.result.guideInfo = null;
      body = JSON.stringify(obj);
    }
  } catch (e) {
    console.log('aliyunpanjinghua: ' + e);
  }
  $done({ body });
} else {
  $done({});
}
