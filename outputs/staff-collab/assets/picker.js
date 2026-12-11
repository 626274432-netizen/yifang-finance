'use strict';
const MAX_FILE = 20 * 1024 * 1024;
async function registerPicker(ctx, post) {
  if (ctx.sdk) {
    await new Promise((ok, fail) => {
      const script = document.createElement('script');
      script.src = ctx.sdk;
      script.onload = ok;
      script.onerror = () => fail(new Error('企微 JS-SDK 未加载，请重新打开页面。'));
      document.head.append(script);
    });
  }
  const sdk = window.ww;
  if (!sdk) return null;
  const sign = kind => url => post('/api/sign', {kind, url: url.split('#')[0]});
  await sdk.register({
    corpId: ctx.corpId, agentId: ctx.agentId,
    jsApiList: ['chooseMessageFile', 'getLocalFileData', 'getContext', 'getCurExternalChat'],
    getConfigSignature: sign('corp'), getAgentConfigSignature: sign('agent')
  });
  return sdk;
}
async function conversationFiles(sdk, type) {
  const result = await sdk.chooseMessageFile({count: 100, type});
  return result.tempFiles.map(item => ({
    name: item.name, size: item.size, source: '企微员工选件', messageTime: Number(item.time) || null,
    read: async () => {
      if (!item.localId) throw new Error('文件标识已失效，请从会话重新选件。');
      const {localData} = await sdk.getLocalFileData({localId: item.localId});
      if (typeof localData !== 'string' || !localData) throw new Error('未读到原件，请重新选择。');
      const binary = atob(localData);
      if (binary.length !== item.size) throw new Error('读取的原件大小与选件信息不一致。');
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      return new Blob([bytes]);
    }
  }));
}
