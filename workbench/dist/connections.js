'use strict';

async function refreshPolicyList() {
  const {rows} = await gateway('policy', {});
  act('检查内蒙古税务局最新文件，取得 '+rows.length+' 篇目录', '', s => {
    const known = new Map((s.policySources || []).map(p => [p.url, p]));
    for (const row of rows) {
      known.set(row.url, {...known.get(row.url), ...row, id:known.get(row.url)?.id || uid()});
    }
    s.policySources = [...new Set([...rows.map(r => r.url), ...known.keys()])].map(url => known.get(url));
    s.lastPolicySync = now();
  });
}
cmd.fetchPolicy = async () => {
  try { await refreshPolicyList(); }
  catch (error) { say(error.message); }
};
cmd.preparePolicy = id => {
  const item = (db.policySources || []).find(p => p.id === id);
  cmd.policy();
  $('form').elements.name.value = item.name;
  $('form').elements.url.value = item.url;
};
const policyView = views.policy;
views.policy = () => moreTools(btn('检查官网更新', 'fetchPolicy')) + panel('内蒙古税务局最新文件',
  fmt('上次检查 '+(db.lastPolicySync || '尚未同步')+' · 核读原文后登记适用条件和生效日期。') +
  (db.policySources || []).map(item => row(
    '<a target="_blank" rel="noopener noreferrer" href="'+E(item.url)+'">'+E(item.name)+'</a>',
    db.policy.some(p => p.url === item.url) ? tag('已登记') : btn('起草政策登记', 'preparePolicy', item.id)
  )).join('')) + policyView();

cmd.wecomAlert = async () => {
  try {
    const state = await gateway('wecom-status', {});
    if (!state.configured) {
      return dialog('企业微信内部提醒', note('当前未配置应用。管理员在 workbench/private/wecom.json 填入自建应用信息和岗位成员映射后，可在这里预览并发送一条内部提醒。具体字段见工作台使用说明。'));
    }
    const risks = getRows('risks').filter(r => r.active && state.members.includes(r.owner));
    if (!risks.length) return dialog('企业微信内部提醒', note('当前筛选范围没有已绑定企微成员的待提醒风险。'));
    dialog('选择要提醒的经办人', sel('risk','待办事项',risks.map(r => [r.id,un(r.unit)+' · '+r.kind+' · '+r.owner])), '预览提醒', v => {
      const r = find('risks', v.risk);
      const message = '一方财务工作提醒\n'+un(r.unit)+' · '+r.kind+'\n'+r.why+'\n请到工作台核对原始依据。';
      dialog('确认发给 '+r.owner, '<pre class="doc">'+E(message)+'</pre>', '发送企微内部提醒', async () => {
        const {msgid} = await gateway('wecom-send', {employee:r.owner, text:message});
        act('企微已接收内部提醒 · '+r.owner+' · '+(msgid || r.kind), r.unit, () => {});
      });
    });
  } catch (error) { say(error.message); }
};
const riskView = views.risks;
views.risks = () => moreTools(btn('发送企微内部提醒','wecomAlert')) + riskView();
