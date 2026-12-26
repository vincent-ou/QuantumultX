/* 阿里云盘 — 首页净化/去推广 + 解锁本地会员功能（倍速、码率）
原作者：ddgksf2013（净化与本地会员逻辑）、fmz200（首页上方广告规则）
适配版本：未注明（原版 2023-08-05）
清理整理：Muse — 2026-12-26
命名沿用原作者 alicloud，与签到版 AliYunPan.snippet/aliyunpan.js 区分。

[rewrite_local]
^https?:\/\/member\.(aliyundrive|alipan)\.com\/v2\/activity\/sign_in_info url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/api\.(aliyundrive|alipan)\.com\/business\/v1\.1\/users\/me\/vip\/info url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/api\.(aliyundrive|alipan)\.com\/business\/v1\.0\/users\/vip\/info url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/api\.(aliyundrive|alipan)\.com\/business\/v1\.0\/users\/feature\/list url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/api\.(aliyundrive|alipan)\.com\/apps\/v2\/users\/home\/widgets url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/member\.(aliyundrive|alipan)\.com\/v1\/users\/tools url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/member\.(aliyundrive|alipan)\.com\/v1\/users\/me url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/member\.(aliyundrive|alipan)\.com\/v1\/users\/onboard_list url reject
^https?:\/\/user\.(aliyundrive|alipan)\.com\/v2\/user\/get url script-response-body https://raw.githubusercontent.com/vincent-ou/QuantumultX/refs/heads/main/alicloud.js
^https?:\/\/api\.(aliyundrive|alipan)\.com\/adrive\/v2\/backup\/device url reject

[mitm]
hostname = api.alipan.com, api.aliyundrive.com, member.alipan.com, member.aliyundrive.com, user.alipan.com, user.aliyundrive.com
*/

function handlePurify() {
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
      console.log('alicloud purify: ' + e);
    }
    $done({ body });
  } else {
    $done({});
  }
}

handlePurify();
