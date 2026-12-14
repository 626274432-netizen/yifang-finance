'use strict';
// Browser-only walkthrough. Neither attachment step accepts a local file.
function contractTrial({node,role,unit,page,contracts,save,show,esc,units,roles}){
  const approval=page==='approvals';
  const all=contracts.filter(c=>!unit||unit===c.unit);
  const pending=all.filter(c=>c.status==='待总经理审批');
  const list=approval?[...pending,...all.filter(c=>c.status!=='待总经理审批')]:all;
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
  const link=(who,target,label,scope=unit)=>'<a class="quick-link" href="#'+esc([who,scope,target].join('/'))+'">'+esc(label)+'</a>';
  const event=action=>({at:new Date().toISOString(),actorName:roles[role],action});
  const button=(op,text)=>'<button type="button" data-contract-trial="'+op+'" class="primary">'+text+'</button>';
  const next=c=>{
    switch(c.status){
      case '已退回': return [c.actor,'revise','修订合同','切换拟定人修订'];
      case '待补拟签稿': return [c.actor,'draft','补传拟签稿','切换拟定人补件'];
      case '待总经理审批': return ['liu','decide','审批合同','切换总经理审批'];
      case '待签署': return ['zhou','sign','手动登记签署','切换主管会计签署'];
      case '待补签署原件': return ['zhou','original','补传签署原件','切换主管会计补件'];
      default:return [];
    }
  };
  const details=c=>'<div class="manual-description"><strong>'+esc(units[c.unit]+' · '+c.code)+'</strong>'+
    '<p>'+esc(c.template+' · '+c.start+' 起 · '+c.rate)+'</p><p>服务范围　'+esc(c.scope)+'</p>'+
    '<p>拟签稿线索　'+esc(c.draftLocation)+'</p>'+
    (c.signed?'<p>'+esc(c.method+' · '+c.signed+' · '+c.ref)+'</p>':'')+'</div>';
  function card(c,i){
    const [who,op,text,hint]=next(c);
    const action=!who?'':role===who?button(op,text):link(who,who==='liu'?'approvals':'contracts',hint,c.unit);
    const last=c.events.at(-1);
    return '<article class="card" data-contract-index="'+i+'">'+
      '<div class="file-head"><strong>'+esc(units[c.unit]+' · '+c.code)+'</strong><span class="label '+(who?'pending':'')+'">'+esc(c.status)+'</span></div>'+
      '<p>'+esc([c.template,c.start+' 起','拟定人 '+roles[c.actor]].join(' · '))+'</p>'+
      '<small>'+esc(last.actorName+' · '+last.action)+'</small>'+
      (c.status==='已退回'?'<p class="check-missing">退回原因　'+esc(c.review)+'</p>':'')+
      '<div class="actions">'+action+'<button type="button" data-contract-trial="details">查看办理记录</button></div></article>';
  }
  const create=role==='liu'?link('lin','contracts','切换辅助会计录入合同'):button('new','手动录入合同');
  node.innerHTML='<div class="page-head"><div><p class="eyebrow">合同试用</p><h1>'+(approval?'协同与审批':'客户与合同')+'</h1></div>'+
    (approval?link(role,'contracts','查看服务合同'):create)+'</div>'+
    '<section class="ledger" style="overflow-wrap:anywhere"><div class="file-head"><h2>'+(approval?'合同审批 · 待审 '+pending.length:'服务合同 · '+all.length)+'</h2>'+
    '<small>仅限虚构信息 · 无真实上传、计费或发送</small></div>'+
    '<p class="muted">经办人手填要点并补拟签稿 → 总经理审批 → 主管会计登记签署并补原件。补件使用内置样张。</p>'+
    (list.length?list.map(card).join(''):approval?'<p>当前范围暂无合同。先切换到辅助会计试填一份。</p>'+link('lin','contracts','切换辅助会计录入合同'):
    '<p class="empty">当前范围暂无合同。点击上方按钮即可开始。</p>')+'</section>';

  function update(c,changes,action,message){
    const updated={...c,...changes,events:[...c.events,event(action)]};
    save(contracts.map(r=>r.id===c.id?updated:r),message);
  }
  function draft(c){
    const box=(key,label,example,max=120)=>'<label>'+label+'<input required name="'+key+'" maxlength="'+max+'" placeholder="'+example+'" value="'+esc(c?.[key]||'')+'"'+(c&&key==='code'?' readonly':'')+'></label>';
    const target=c?.unit||unit;
    const options=Object.entries(units).filter(([id])=>id&&(!target||id===target));
    const form=show(c?'修订合同':'手动录入合同',
      (c?'<p class="ownership-warning">退回原因　'+esc(c.review)+'</p>':'')+
      '<div class="file-head"><small>只填虚构信息。补拟签稿后再送审。</small>'+
      (c?'':'<button type="button" data-contract-example>填入虚构示例</button>')+'</div>',
      '<div class="manual-pair"><label>签约单位<select required name="unit">'+
      (target?'':'<option value="">请选择单位</option>')+options.map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join('')+
      '</select></label>'+box('code','合同编号','如 QA-001',60)+'</div>'+
      '<div class="manual-pair"><label>合同起算日<input type="date" name="start" required value="'+esc(c?.start||today)+'"></label>'+
      '<label>计费方式<select name="template"><option>固定计费</option><option'+(c?.template==='标准计费'?' selected':'')+'>标准计费</option></select></label></div>'+
      box('rate','费用及折扣约定','如有业务每月 500 元，零申报每月 100 元')+
      '<label>服务范围及双方责任<textarea name="scope" rows="2" maxlength="400" required>'+esc(c?.scope||'')+'</textarea></label>'+
      box('draftLocation','拟签稿来源或存放线索','如档案柜 A-01，待扫描'),
      '保存要点，待补拟签稿',p=>{
        if(!p.code||!p.rate||!p.scope||!p.draftLocation)throw Error('请补齐合同编号、收费约定、服务范围和拟签稿线索。');
        if(contracts.some(r=>r.id!==c?.id&&r.unit===p.unit&&r.code===p.code))throw Error('这家单位已有相同合同编号，请核对。');
        const data={...p,status:'待补拟签稿'};
        const hint='要点已保存。请由拟定人补传拟签稿，再提交总经理审批。';
        if(c)return update(c,data,'手动登记修订',hint);
        save([{...data,id:crypto.randomUUID(),actor:role,events:[event('手动登记拟签要点')]},...contracts],hint);
      });
    if(!c)form.closest('dialog').querySelector('[data-contract-example]').onclick=()=>{
      const f=form.elements;
      if(!f.unit.value)f.unit.value='a';
      let n=1;
      while(contracts.some(r=>r.unit===f.unit.value&&r.code==='QA-'+String(n).padStart(3,'0')))n++;
      f.code.value='QA-'+String(n).padStart(3,'0');
      f.template.value='固定计费';
      f.rate.value='有业务每月 500 元，零申报每月 100 元';
      f.scope.value='【虚构演练】客户按月提供票据，受托方整理账务并交付月报。';
      f.draftLocation.value='演练档案柜 A-01，待扫描';
    };
  }
  function handle(op,c){
    if(op==='new'&&role!=='liu')return draft();
    if(!c)return;
    const header=details(c);
    if(op==='details')return show('合同与办理记录',header+'<h3>办理记录（北京时间）</h3><ol>'+
      c.events.map(e=>'<li>'+esc(new Date(e.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' · '+e.actorName+' · '+e.action)+'</li>').join('')+'</ol>');
    const [who,step]=next(c);
    if(role!==who||op!==step)return;
    if(op==='revise')return draft(c);
    if(op==='decide')return show('审批合同',header+'<small>拟签稿 · 内置演练样张</small>',
      '<label>审批决定<select name="decision"><option>通过</option><option>退回</option></select></label>'+
      '<label>审批意见<textarea name="review" rows="2" maxlength="300" required placeholder="如已核对虚构合同要点"></textarea></label>',
      '提交审批决定',p=>{
        if(!p.review)throw Error('请填写审批意见。');
        const ok=p.decision==='通过';
        update(c,{review:p.review,status:ok?'待签署':'已退回'},p.decision+' · '+p.review,ok?'审批已通过，请切换到主管会计登记签署信息。':'已退回，请由拟定人修订并重新补件。');
      });
    if(op==='sign')return show('手动登记签署',header,
      '<div class="manual-pair"><label>签署方式<select name="method"><option>纸质签署</option><option>电子签署</option></select></label>'+
      '<label>实际签署日<input type="date" required name="signed" max="'+today+'" value="'+today+'"></label></div>'+
      '<label>原件位置或签署流水号<input name="ref" required maxlength="200" placeholder="如演练档案柜 A-02"></label>'+
      '<small>保存后还需补传签署原件。</small>','保存签署信息，待补原件',p=>{
        if(!p.ref)throw Error('请填写虚构原件位置或签署流水号。');
        update(c,{...p,status:'待补签署原件'},'手动登记签署信息','签署信息已登记。请继续补传签署原件。');
      });
    const signed=op==='original';
    show(signed?'补传签署原件':'补传拟签稿',header,
      '<p>仅模拟使用内置样张 '+(signed?'YF-QA-SIGNED.pdf':'YF-QA-DRAFT.pdf')+'，不会读取或上传设备文件。</p>',
      signed?'模拟补传并归档':'模拟补传并送审',()=>update(c,{status:signed?'已签归档':'待总经理审批'},
        signed?'模拟补签署原件并归档':'模拟补拟签稿并提交',signed?'试用归档完成。可查看办理记录，未触发实际计费。':'拟签稿已模拟补齐。请切换总经理审批。'));
  }
  node.querySelectorAll('[data-contract-trial]').forEach(btn=>{
    btn.onclick=()=>handle(btn.dataset.contractTrial,list[btn.closest('[data-contract-index]')?.dataset.contractIndex]);
  });
}
